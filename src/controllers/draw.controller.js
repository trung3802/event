const crypto = require('crypto');
const ExcelJS = require('exceljs');
const pool = require('../config/db');
const { PRIZE_META, getSettings } = require('../config/draw.config');
const { signWinnerRow, appendAuditLog } = require('../services/security.service');
const { getKKStockSummary, broadcastRealtime } = require('../services/realtime.service');
const { getClientIp } = require('../middleware/auth.middleware');

function secureShuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function buildEligibleQuery(session, settings, extraManager = null) {
  const where = [
    'is_active = 1',
    'is_ml = 0',
    'won_prize_code IS NULL',
    'group_code = ?',
    'last_year_prize NOT IN (1, 2, 3)'
  ];
  const params = [session.group_code];

  const managerFilter = session.manager_name || extraManager || null;
  if (managerFilter) {
    where.push('manager_name = ?');
    params.push(managerFilter);
  }
  if (session.shift_bucket !== 'ALL') {
    where.push('shift_bucket = ?');
    params.push(session.shift_bucket);
  }

  if (Number(session.prize_code) === 4) {
    where.push('kk_eligible = 1');
  } else {
    where.push('seniority >= ?');
    params.push(session.min_seniority);
    if (settings.blockKKFromBig) {
      where.push('last_year_prize <> 4');
    }
  }
  return { whereSql: where.join(' AND '), params };
}

async function pickKKGifts(conn, drawCount, mode = 'PER_PERSON') {
  const stocks = await getKKStockSummary(conn);
  const availList = stocks.map((s) => ({ name: s.name, avail: s.remaining }));
  const totalAvail = availList.reduce((sum, x) => sum + x.avail, 0);
  if (totalAvail < drawCount) {
    throw new Error(`Kho quà KK chỉ còn ${totalAvail} suất, không đủ để quay ${drawCount} người.`);
  }

  const assigned = [];
  if (mode === 'PER_BATCH') {
    const eligible = availList.filter((x) => x.avail >= drawCount);
    if (eligible.length > 0) {
      const weight = eligible.reduce((s, x) => s + x.avail, 0);
      let r = crypto.randomInt(0, weight);
      let chosen = eligible[0];
      for (const item of eligible) {
        r -= item.avail;
        if (r < 0) { chosen = item; break; }
      }
      for (let i = 0; i < drawCount; i++) assigned.push(chosen.name);
      return assigned;
    }
  }

  for (let i = 0; i < drawCount; i++) {
    const remTotal = availList.reduce((s, x) => s + x.avail, 0);
    let r = crypto.randomInt(0, remTotal);
    for (const item of availList) {
      if (item.avail <= 0) continue;
      r -= item.avail;
      if (r < 0) {
        assigned.push(item.name);
        item.avail -= 1;
        break;
      }
    }
  }
  return assigned;
}

async function findNextAutoSession(conn, currentSession) {
  const currCode = Number(currentSession.prize_code);
  if (![3, 2].includes(currCode)) return null;

  const targetOrder = currCode === 3 ? [2, 1] : [1];
  for (const nextPrizeCode of targetOrder) {
    const [rows] = await conn.query(
      `SELECT id, session_code, event_date, group_code, manager_name, shift_bucket,
              prize_code, prize_name, target_qty, drawn_qty, status
       FROM draw_sessions
       WHERE event_date = ?
         AND group_code = ?
         AND shift_bucket = ?
         AND (manager_name <=> ?)
         AND prize_code = ?
         AND status <> 'LOCKED'
         AND drawn_qty < target_qty
       LIMIT 1`,
      [
        currentSession.event_date,
        currentSession.group_code,
        currentSession.shift_bucket,
        currentSession.manager_name || null,
        nextPrizeCode
      ]
    );
    if (rows.length > 0) return rows[0];
  }
  return null;
}

exports.listSessions = async (req, res) => {
  try {
    const settings = getSettings();
    const [sessions] = await pool.query(
      `SELECT * FROM draw_sessions ORDER BY event_date ASC, sort_order ASC, id ASC`
    );
    const kk_stock = await getKKStockSummary(pool);
    const [prizeTotals] = await pool.query(`
      SELECT prize_code, SUM(target_qty) AS total_target, SUM(drawn_qty) AS total_drawn
      FROM draw_sessions
      GROUP BY prize_code
    `);
    res.json({
      sessions,
      kk_stock,
      prizeTotals,
      prizeMeta: PRIZE_META,
      media: settings.media,
      mediaConfig: settings.mediaConfig || {},
      customStickers: settings.customStickers || [],
      stageUi: settings.stageUi
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.getSessionWinners = async (req, res) => {
  try {
    const sessionId = Number(req.params.id);
    const [rows] = await pool.query(
      `SELECT emp_id, full_name, group_code, manager_name, section, shift_raw, seniority,
              won_prize_code, won_gift_name, won_batch_no, won_at
       FROM employees
       WHERE won_session_id = ? AND won_prize_code IS NOT NULL
       ORDER BY won_at DESC, emp_id ASC`,
      [sessionId]
    );
    res.json({ winners: rows });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.getEligibleCount = async (req, res) => {
  try {
    const sessionId = Number(req.params.id);
    const extraManager = req.query.manager_name || null;
    const [[session]] = await pool.query(`SELECT * FROM draw_sessions WHERE id = ?`, [sessionId]);
    if (!session) return res.status(404).json({ message: 'Không tìm thấy phiên quay' });

    const settings = getSettings();
    const { whereSql, params } = buildEligibleQuery(session, settings, extraManager);
    const [[{ cnt }]] = await pool.query(`SELECT COUNT(*) AS cnt FROM employees WHERE ${whereSql}`, params);
    res.json({ eligible_count: Number(cnt) });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.executeDraw = async (req, res) => {
  const sessionId = Number(req.params.id);
  const settings = getSettings();
  const extraManager = req.body.manager_name || null;
  const kkGiftMode = req.body.kkGiftMode || settings.kkGiftMode || 'PER_PERSON';
  const screenTag = req.body.screenId ? ` (${String(req.body.screenId).toUpperCase().slice(0, 16)})` : '';
  const operator = req.body.operator || `${req.user?.role || 'MC'}${screenTag}`;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Doc nhanh prize_code (khong khoa) de xac dinh thu tu khoa chong Deadlock khi 3 tram KK bam cung luc
    const [[peek]] = await conn.query(`SELECT prize_code FROM draw_sessions WHERE id = ?`, [sessionId]);
    if (!peek) throw new Error('Không tìm thấy phiên quay');

    if (Number(peek.prize_code) === 4) {
      // Khoa tuan tu theo thu tu id tang dan truoc khi doc phien -> tuyet doi khong deadlock MySQL
      await conn.query(`SELECT id FROM draw_sessions WHERE prize_code = 4 ORDER BY id ASC FOR UPDATE`);
    }

    const [[s]] = await conn.query(`SELECT * FROM draw_sessions WHERE id = ? FOR UPDATE`, [sessionId]);
    if (!s) throw new Error('Không tìm thấy phiên quay');
    if (s.status === 'LOCKED') throw new Error('Phiên quay đang bị khóa');

    const remaining = s.target_qty - s.drawn_qty;
    if (remaining <= 0) throw new Error('Phiên quay này đã đủ số lượng giải');

    const drawCount = Math.min(Number(req.body.qty) || s.batch_size, s.batch_size, remaining);
    const { whereSql, params } = buildEligibleQuery(s, settings, extraManager);

    const [candidates] = await conn.query(
      `SELECT emp_id, full_name, group_code, manager_name, section, shift_raw, shift_bucket, seniority
       FROM employees WHERE ${whereSql}`,
      params
    );
    if (candidates.length < drawCount) {
      throw new Error(`Pool hợp lệ chỉ còn ${candidates.length} người, không đủ quay ${drawCount} suất.`);
    }

    const winners = secureShuffle(candidates).slice(0, drawCount);
    const giftList =
      Number(s.prize_code) === 4
        ? await pickKKGifts(conn, drawCount, kkGiftMode)
        : Array(drawCount).fill(s.fixed_gift_name);

    const batchNo = Math.floor(s.drawn_qty / Math.max(1, s.batch_size)) + 1;
    const enriched = [];

    for (let i = 0; i < winners.length; i++) {
      const w = winners[i];
      const giftName = giftList[i];
      const rowHash = signWinnerRow({
        emp_id: w.emp_id,
        won_prize_code: s.prize_code,
        won_gift_name: giftName,
        won_session_id: sessionId,
        won_batch_no: batchNo
      });

      const [upd] = await conn.query(
        `UPDATE employees
         SET won_prize_code = ?, won_gift_name = ?, won_session_id = ?,
             won_batch_no = ?, won_at = NOW(), claim_status = 'UNCLAIMED', row_hash = ?
         WHERE emp_id = ? AND won_prize_code IS NULL`,
        [s.prize_code, giftName, sessionId, batchNo, rowHash, w.emp_id]
      );
      if (upd.affectedRows !== 1) throw new Error(`Xung đột dữ liệu nhân viên ${w.emp_id}`);

      enriched.push({
        ...w,
        prize_code: Number(s.prize_code),
        prize_name: s.prize_name,
        gift_name: giftName,
        batch_no: batchNo
      });
    }

    const newDrawn = s.drawn_qty + drawCount;
    const newRemaining = s.target_qty - newDrawn;
    const newStatus = newRemaining <= 0 ? 'COMPLETED' : 'IN_PROGRESS';
    await conn.query(`UPDATE draw_sessions SET drawn_qty = ?, status = ? WHERE id = ?`, [newDrawn, newStatus, sessionId]);

    await appendAuditLog(conn, {
      action: 'DRAW',
      session_id: sessionId,
      actor: operator,
      ip_address: getClientIp(req),
      note: `${s.session_code} | Lượt #${batchNo} (${drawCount} người)`,
      payload: {
        session_code: s.session_code,
        screenId: req.body.screenId || null,
        batchNo,
        kkGiftMode: Number(s.prize_code) === 4 ? kkGiftMode : null,
        winners: enriched.map((x) => ({ emp_id: x.emp_id, gift: x.gift_name }))
      }
    });

    let next_auto_session = null;
    if (newRemaining <= 0 && settings.stageUi?.autoAdvanceMajor) {
      next_auto_session = await findNextAutoSession(conn, s);
    }

    const kk_stock = await getKKStockSummary(conn);
    await conn.commit();

    await broadcastRealtime('DRAW', {
      session_id: sessionId,
      session_code: s.session_code,
      screenId: req.body.screenId || null,
      prize_code: Number(s.prize_code),
      prize_name: s.prize_name,
      count: enriched.length,
      winners: enriched
    });

    res.json({
      session_id: sessionId,
      batch_no: batchNo,
      drawn_qty: newDrawn,
      remaining: newRemaining,
      status: newStatus,
      kk_stock,
      winners: enriched,
      next_auto_session
    });
  } catch (err) {
    await conn.rollback();
    res.status(400).json({ message: err.message });
  } finally {
    conn.release();
  }
};

exports.voidWinner = async (req, res) => {
  const empId = String(req.params.empId || '').trim();
  const reason = String(req.body.reason || '').trim();
  const deactivate = req.body.deactivate !== false;
  if (!reason) return res.status(400).json({ message: 'Vui lòng nhập lý do hủy giải để lưu kiểm toán.' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[emp]] = await conn.query(`SELECT * FROM employees WHERE emp_id = ? FOR UPDATE`, [empId]);
    if (!emp || emp.won_prize_code === null) throw new Error('Nhân viên này hiện không có kết quả trúng giải.');

    const [[s]] = await conn.query(`SELECT * FROM draw_sessions WHERE id = ? FOR UPDATE`, [emp.won_session_id]);

    await conn.query(
      `UPDATE employees
       SET won_prize_code = NULL, won_gift_name = NULL, won_session_id = NULL,
           won_batch_no = NULL, won_at = NULL, claim_status = NULL,
           claimed_at = NULL, claimed_by = NULL, row_hash = NULL,
           is_active = IF(? = 1, 0, is_active),
           exclude_reason = IF(? = 1, 'INACTIVE', exclude_reason)
       WHERE emp_id = ?`,
      [deactivate ? 1 : 0, deactivate ? 1 : 0, empId]
    );

    if (s) {
      await conn.query(
        `UPDATE draw_sessions SET drawn_qty = GREATEST(drawn_qty - 1, 0), status = 'IN_PROGRESS' WHERE id = ?`,
        [s.id]
      );
    }

    await appendAuditLog(conn, {
      action: 'VOID',
      session_id: emp.won_session_id,
      emp_id: empId,
      actor: req.user?.role || 'ADMIN',
      ip_address: getClientIp(req),
      note: reason,
      payload: {
        full_name: emp.full_name,
        old_prize_code: emp.won_prize_code,
        old_gift_name: emp.won_gift_name,
        deactivate
      }
    });

    await conn.commit();
    await broadcastRealtime('VOID', { emp_id: empId, full_name: emp.full_name, reason });

    res.json({ message: `Đã hủy giải của ${emp.full_name} (${empId}) và mở lại 1 suất quay bù.` });
  } catch (err) {
    await conn.rollback();
    res.status(400).json({ message: err.message });
  } finally {
    conn.release();
  }
};

exports.searchClaim = async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ results: [] });

    const [rows] = await pool.query(
      `SELECT emp_id, full_name, group_code, manager_name, section, shift_raw, seniority,
              won_prize_code, won_gift_name, won_at, claim_status, claimed_at, claimed_by
       FROM employees
       WHERE emp_id = ? OR emp_id LIKE ? OR full_name LIKE ?
       ORDER BY (won_prize_code IS NOT NULL) DESC, emp_id ASC
       LIMIT 20`,
      [q, `%${q}%`, `%${q}%`]
    );
    res.json({ results: rows });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.confirmClaim = async (req, res) => {
  const empId = String(req.params.empId || '').trim();
  const claimedBy = String(req.body.claimed_by || req.user?.role || 'CLAIM_DESK').trim();

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[emp]] = await conn.query(`SELECT * FROM employees WHERE emp_id = ? FOR UPDATE`, [empId]);
    if (!emp || emp.won_prize_code === null) throw new Error('Nhân viên này không có trong danh sách trúng giải.');
    if (emp.claim_status === 'CLAIMED') throw new Error(`Nhân viên này đã nhận quà lúc ${emp.claimed_at}.`);

    await conn.query(
      `UPDATE employees SET claim_status = 'CLAIMED', claimed_at = NOW(), claimed_by = ? WHERE emp_id = ?`,
      [claimedBy, empId]
    );
    await appendAuditLog(conn, {
      action: 'CLAIM',
      session_id: emp.won_session_id,
      emp_id: empId,
      actor: claimedBy,
      ip_address: getClientIp(req),
      note: `Đã phát quà: ${emp.won_gift_name}`,
      payload: { full_name: emp.full_name, gift: emp.won_gift_name }
    });

    await conn.commit();
    await broadcastRealtime('CLAIM', { emp_id: empId, full_name: emp.full_name, gift: emp.won_gift_name });

    res.json({ message: `Đã xác nhận trao "${emp.won_gift_name}" cho ${emp.full_name} (${empId}).` });
  } catch (err) {
    await conn.rollback();
    res.status(400).json({ message: err.message });
  } finally {
    conn.release();
  }
};

exports.exportExcel = async (req, res) => {
  try {
    const onlyNE = req.query.group === 'NE';
    const wb = new ExcelJS.Workbook();

    const wsWin = wb.addWorksheet(onlyNE ? 'NE_Trung_Giai_Lon' : 'Danh_Sach_Trung_Giai');
    wsWin.columns = [
      { header: 'STT', key: 'stt', width: 6 },
      { header: 'Employee ID', key: 'emp_id', width: 14 },
      { header: 'Full Name', key: 'full_name', width: 25 },
      { header: 'Group', key: 'group_code', width: 12 },
      { header: 'Quản đốc', key: 'manager_name', width: 15 },
      { header: 'Section', key: 'section', width: 14 },
      { header: 'Ca làm việc', key: 'shift_raw', width: 12 },
      { header: 'Thâm niên', key: 'seniority', width: 11 },
      { header: 'Hạng giải', key: 'prize_label', width: 22 },
      { header: 'Tên quà cụ thể', key: 'won_gift_name', width: 22 },
      { header: 'Thời gian quay', key: 'won_at', width: 20 },
      { header: 'Trạng thái phát', key: 'claim_status', width: 15 },
      { header: 'Ký nhận quà', key: 'sign', width: 18 }
    ];
    wsWin.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    wsWin.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF991B1B' } };

    const [winners] = await pool.query(
      `SELECT * FROM employees
       WHERE won_prize_code IS NOT NULL ${onlyNE ? "AND group_code = 'NE'" : ''}
       ORDER BY won_prize_code ASC, group_code ASC, manager_name ASC, won_at ASC`
    );

    winners.forEach((w, idx) => {
      const r = wsWin.addRow({
        stt: idx + 1,
        emp_id: w.emp_id,
        full_name: w.full_name,
        group_code: w.group_code,
        manager_name: w.manager_name || '',
        section: w.section || '',
        shift_raw: w.shift_raw || '',
        seniority: Number(w.seniority),
        prize_label: PRIZE_META[w.won_prize_code]?.name || w.won_prize_code,
        won_gift_name: w.won_gift_name,
        won_at: w.won_at,
        claim_status: w.claim_status === 'CLAIMED' ? 'Đã nhận' : 'Chưa nhận',
        sign: ''
      });
      r.getCell(2).numFmt = '@';
    });

    if (!onlyNE) {
      const wsAudit = wb.addWorksheet('Audit_Loai_Tru');
      wsAudit.columns = [
        { header: 'Employee ID', key: 'emp_id', width: 14 },
        { header: 'Full Name', key: 'full_name', width: 25 },
        { header: 'Group', key: 'group_code', width: 12 },
        { header: 'Quản đốc', key: 'manager_name', width: 15 },
        { header: 'Nghỉ sinh (ML)', key: 'is_ml', width: 14 },
        { header: 'Trúng năm ngoái', key: 'last_year_prize', width: 16 },
        { header: 'Lý do loại trừ', key: 'exclude_reason', width: 24 }
      ];
      wsAudit.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      wsAudit.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF7C2D12' } };

      const [excluded] = await pool.query(
        `SELECT emp_id, full_name, group_code, manager_name, is_ml, last_year_prize, exclude_reason
         FROM employees WHERE exclude_reason IS NOT NULL ORDER BY exclude_reason, group_code, emp_id`
      );
      excluded.forEach((e) => {
        const r = wsAudit.addRow(e);
        r.getCell(1).numFmt = '@';
      });

      const wsLogs = wb.addWorksheet('Audit_Logs_HashChain');
      wsLogs.columns = [
        { header: 'ID', key: 'id', width: 8 },
        { header: 'Thời gian', key: 'created_at', width: 20 },
        { header: 'Hành động', key: 'action', width: 18 },
        { header: 'Người thao tác', key: 'actor', width: 14 },
        { header: 'IP', key: 'ip_address', width: 16 },
        { header: 'Mã NV', key: 'emp_id', width: 14 },
        { header: 'Ghi chú', key: 'note', width: 35 },
        { header: 'SHA-256 Hash', key: 'curr_hash', width: 42 }
      ];
      wsLogs.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      wsLogs.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF312E81' } };

      const [logs] = await pool.query(`SELECT id, created_at, action, actor, ip_address, emp_id, note, curr_hash FROM draw_logs ORDER BY id ASC`);
      logs.forEach((l) => wsLogs.addRow(l));
    }

    const fileName = onlyNE ? 'NE_Trung_Giai_Lon_2001.xlsx' : 'LuckyDraw_KetQua_Audit_2027.xlsx';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
