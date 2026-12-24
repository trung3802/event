const ExcelJS = require('exceljs');
const pool = require('../config/db');
const { PRIZE_META, getSettings, saveSettings } = require('../config/draw.config');
const {
  normalizeScreenId,
  getKKStockSummary,
  getRemoteState,
  getAllRemoteStates,
  updateRemoteState,
  emitStageCommand,
  broadcastRealtime
} = require('../services/realtime.service');

exports.getTrackingOverview = async (req, res) => {
  try {
    const settings = getSettings();

    const [[empSummary]] = await pool.query(`
      SELECT
        COUNT(*) AS total_hc,
        SUM(is_active = 1 AND is_ml = 0) AS active_working,
        SUM(is_ml = 1) AS total_ml,
        SUM(is_active = 0) AS total_inactive,
        SUM(last_year_prize IN (1, 2, 3)) AS last_year_big,
        SUM(last_year_prize = 4) AS last_year_kk,
        SUM(exclude_reason = 'KK_70_DROPPED') AS kk_70_dropped,
        SUM(won_prize_code IS NOT NULL) AS total_won,
        SUM(won_prize_code IS NULL AND is_active = 1 AND is_ml = 0 AND last_year_prize NOT IN (1, 2, 3)) AS unwon_eligible_any,
        SUM(won_prize_code IS NULL AND is_active = 1 AND is_ml = 0 AND kk_eligible = 1) AS unwon_kk_eligible,
        SUM(won_prize_code IS NULL AND (is_active = 0 OR is_ml = 1 OR last_year_prize IN (1, 2, 3) OR exclude_reason IS NOT NULL)) AS excluded_count,
        SUM(claim_status = 'CLAIMED') AS total_claimed,
        SUM(claim_status = 'UNCLAIMED') AS total_unclaimed
      FROM employees
    `);

    const [byPrizeRows] = await pool.query(`
      SELECT
        s.prize_code,
        SUM(s.target_qty) AS target_qty,
        SUM(s.drawn_qty) AS drawn_qty,
        COUNT(s.id) AS session_count,
        SUM(s.status = 'COMPLETED') AS completed_sessions
      FROM draw_sessions s
      GROUP BY s.prize_code
      ORDER BY s.prize_code ASC
    `);

    const [claimedByPrizeRows] = await pool.query(`
      SELECT won_prize_code AS prize_code, COUNT(*) AS claimed_cnt
      FROM employees
      WHERE won_prize_code IS NOT NULL AND claim_status = 'CLAIMED'
      GROUP BY won_prize_code
    `);
    const claimedMap = Object.fromEntries(claimedByPrizeRows.map((r) => [Number(r.prize_code), Number(r.claimed_cnt)]));

    const byPrize = [1, 2, 3, 4].map((code) => {
      const row = byPrizeRows.find((r) => Number(r.prize_code) === code) || { target_qty: 0, drawn_qty: 0, session_count: 0, completed_sessions: 0 };
      const target = Number(row.target_qty || 0);
      const drawn = Number(row.drawn_qty || 0);
      return {
        prize_code: code,
        short_name: PRIZE_META[code].shortName,
        name: PRIZE_META[code].name,
        subtitle: PRIZE_META[code].subtitle,
        target_qty: target,
        drawn_qty: drawn,
        remaining_qty: Math.max(0, target - drawn),
        claimed_qty: claimedMap[code] || 0,
        session_count: Number(row.session_count || 0),
        completed_sessions: Number(row.completed_sessions || 0),
        pct: target > 0 ? Math.round((drawn / target) * 100) : 0
      };
    });

    const [sessions] = await pool.query(`
      SELECT s.*,
        (
          SELECT COUNT(*)
          FROM employees e
          WHERE e.is_active = 1
            AND e.is_ml = 0
            AND e.won_prize_code IS NULL
            AND e.group_code = s.group_code
            AND e.last_year_prize NOT IN (1, 2, 3)
            AND (s.manager_name IS NULL OR e.manager_name = s.manager_name)
            AND (s.shift_bucket = 'ALL' OR e.shift_bucket = s.shift_bucket)
            AND (
              (s.prize_code = 4 AND e.kk_eligible = 1)
              OR
              (s.prize_code IN (1, 2, 3) AND e.seniority >= s.min_seniority AND (? = 0 OR e.last_year_prize <> 4))
            )
        ) AS pool_remaining,
        (
          SELECT COUNT(*)
          FROM employees e2
          WHERE e2.won_session_id = s.id AND e2.claim_status = 'CLAIMED'
        ) AS claimed_qty
      FROM draw_sessions s
      ORDER BY s.event_date ASC, s.sort_order ASC, s.id ASC
    `, [settings.blockKKFromBig ? 1 : 0]);

    const [groupMatrix] = await pool.query(`
      SELECT
        group_code,
        SUM(target_qty) AS total_target,
        SUM(drawn_qty) AS total_drawn,
        SUM(CASE WHEN prize_code = 1 THEN target_qty ELSE 0 END) AS p1_target,
        SUM(CASE WHEN prize_code = 1 THEN drawn_qty ELSE 0 END) AS p1_drawn,
        SUM(CASE WHEN prize_code = 2 THEN target_qty ELSE 0 END) AS p2_target,
        SUM(CASE WHEN prize_code = 2 THEN drawn_qty ELSE 0 END) AS p2_drawn,
        SUM(CASE WHEN prize_code = 3 THEN target_qty ELSE 0 END) AS p3_target,
        SUM(CASE WHEN prize_code = 3 THEN drawn_qty ELSE 0 END) AS p3_drawn,
        SUM(CASE WHEN prize_code = 4 THEN target_qty ELSE 0 END) AS p4_target,
        SUM(CASE WHEN prize_code = 4 THEN drawn_qty ELSE 0 END) AS p4_drawn
      FROM draw_sessions
      GROUP BY group_code
      ORDER BY FIELD(group_code, 'PRO_A', 'PRO_B', 'CCD_IDL', 'NE')
    `);

    const [managerOpts] = await pool.query(`
      SELECT DISTINCT manager_name FROM employees
      WHERE manager_name IS NOT NULL AND manager_name <> ''
      ORDER BY manager_name ASC
    `);
    const [shiftOpts] = await pool.query(`
      SELECT DISTINCT shift_bucket FROM employees ORDER BY shift_bucket ASC
    `);

    const kk_stock = await getKKStockSummary(pool);
    const totalTarget = byPrize.reduce((s, p) => s + p.target_qty, 0);
    const totalDrawn = byPrize.reduce((s, p) => s + p.drawn_qty, 0);

    res.json({
      timestamp: new Date().toISOString(),
      empSummary,
      totals: {
        target: totalTarget,
        drawn: totalDrawn,
        remaining: Math.max(0, totalTarget - totalDrawn),
        pct: totalTarget > 0 ? Math.round((totalDrawn / totalTarget) * 100) : 0
      },
      byPrize,
      groupMatrix,
      sessionMatrix: sessions.map((s) => ({
        ...s,
        remaining_qty: Math.max(0, Number(s.target_qty) - Number(s.drawn_qty)),
        pct: s.target_qty > 0 ? Math.round((Number(s.drawn_qty) / Number(s.target_qty)) * 100) : 0
      })),
      kk_stock,
      filterOptions: {
        managers: managerOpts.map((m) => m.manager_name),
        shifts: shiftOpts.map((sh) => sh.shift_bucket)
      }
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.listTrackingEmployees = async (req, res) => {
  try {
    const status = String(req.query.status || 'all');
    const group = String(req.query.group || '').trim();
    const manager = String(req.query.manager || '').trim();
    const shift = String(req.query.shift || '').trim();
    const prizeCode = String(req.query.prize_code || '').trim();
    const claimStatus = String(req.query.claim_status || '').trim();
    const q = String(req.query.q || '').trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 50)));
    const offset = (page - 1) * limit;

    const baseWhere = [];
    const baseParams = [];

    if (group) { baseWhere.push('group_code = ?'); baseParams.push(group); }
    if (manager) { baseWhere.push('manager_name = ?'); baseParams.push(manager); }
    if (shift) { baseWhere.push('shift_bucket = ?'); baseParams.push(shift); }
    if (prizeCode) { baseWhere.push('won_prize_code = ?'); baseParams.push(Number(prizeCode)); }
    if (claimStatus) { baseWhere.push('claim_status = ?'); baseParams.push(claimStatus); }
    if (q) {
      baseWhere.push('(emp_id LIKE ? OR full_name LIKE ? OR section LIKE ? OR won_gift_name LIKE ?)');
      baseParams.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }

    const baseWhereSql = baseWhere.length ? baseWhere.join(' AND ') : '1=1';

    const [[counts]] = await pool.query(
      `SELECT
        COUNT(*) AS all_cnt,
        SUM(won_prize_code IS NOT NULL) AS won_cnt,
        SUM(won_prize_code IS NULL AND is_active = 1 AND is_ml = 0 AND last_year_prize NOT IN (1, 2, 3)) AS unwon_eligible_cnt,
        SUM(won_prize_code IS NULL AND (is_active = 0 OR is_ml = 1 OR last_year_prize IN (1, 2, 3) OR exclude_reason IS NOT NULL)) AS excluded_cnt
       FROM employees WHERE ${baseWhereSql}`,
      baseParams
    );

    const statusCond = [];
    if (status === 'won') {
      statusCond.push('won_prize_code IS NOT NULL');
    } else if (status === 'unwon_eligible') {
      statusCond.push('won_prize_code IS NULL AND is_active = 1 AND is_ml = 0 AND last_year_prize NOT IN (1, 2, 3)');
    } else if (status === 'excluded') {
      statusCond.push('won_prize_code IS NULL AND (is_active = 0 OR is_ml = 1 OR last_year_prize IN (1, 2, 3) OR exclude_reason IS NOT NULL)');
    }

    const fullWhereSql = statusCond.length ? `${baseWhereSql} AND ${statusCond.join(' AND ')}` : baseWhereSql;

    const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM employees WHERE ${fullWhereSql}`, baseParams);
    const [rows] = await pool.query(
      `SELECT emp_id, full_name, group_code, manager_name, section, seniority,
              shift_raw, shift_bucket, is_ml, is_active, last_year_prize,
              kk_eligible, exclude_reason,
              won_prize_code, won_gift_name, won_at, claim_status, claimed_at
       FROM employees
       WHERE ${fullWhereSql}
       ORDER BY (won_prize_code IS NOT NULL) DESC, won_prize_code ASC, won_at DESC, group_code ASC, emp_id ASC
       LIMIT ? OFFSET ?`,
      [...baseParams, limit, offset]
    );

    res.json({
      counts: {
        all: Number(counts.all_cnt || 0),
        won: Number(counts.won_cnt || 0),
        unwon_eligible: Number(counts.unwon_eligible_cnt || 0),
        excluded: Number(counts.excluded_cnt || 0)
      },
      pagination: {
        total: Number(total),
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(Number(total) / limit))
      },
      rows
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.exportTrackingExcel = async (req, res) => {
  try {
    const wb = new ExcelJS.Workbook();

    const ws1 = wb.addWorksheet('1_Target_vs_ThucTe');
    ws1.columns = [
      { header: 'Mã phiên', key: 'session_code', width: 28 },
      { header: 'Ngày', key: 'event_date', width: 13 },
      { header: 'Nhóm', key: 'group_code', width: 11 },
      { header: 'Quản đốc', key: 'manager_name', width: 15 },
      { header: 'Ca', key: 'shift_bucket', width: 8 },
      { header: 'Hạng giải', key: 'prize_name', width: 22 },
      { header: 'Target', key: 'target_qty', width: 10 },
      { header: 'Đã trúng', key: 'drawn_qty', width: 11 },
      { header: 'Còn thiếu', key: 'remaining_qty', width: 11 },
      { header: 'Trạng thái', key: 'status', width: 14 }
    ];
    ws1.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws1.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };

    const [sessions] = await pool.query(`SELECT * FROM draw_sessions ORDER BY event_date ASC, sort_order ASC`);
    sessions.forEach((s) => {
      ws1.addRow({
        ...s,
        event_date: String(s.event_date).slice(0, 10),
        manager_name: s.manager_name || '—',
        remaining_qty: Math.max(0, Number(s.target_qty) - Number(s.drawn_qty))
      });
    });

    const ws2 = wb.addWorksheet('2_Da_Trung_Giai');
    ws2.columns = [
      { header: 'STT', key: 'stt', width: 6 },
      { header: 'Employee ID', key: 'emp_id', width: 14 },
      { header: 'Full Name', key: 'full_name', width: 25 },
      { header: 'Group', key: 'group_code', width: 11 },
      { header: 'Quản đốc', key: 'manager_name', width: 15 },
      { header: 'Section', key: 'section', width: 14 },
      { header: 'Ca', key: 'shift_raw', width: 10 },
      { header: 'Thâm niên', key: 'seniority', width: 11 },
      { header: 'Hạng giải', key: 'prize_label', width: 22 },
      { header: 'Quà trúng', key: 'won_gift_name', width: 22 },
      { header: 'Phát quà', key: 'claim_status', width: 14 },
      { header: 'Thời gian quay', key: 'won_at', width: 20 }
    ];
    ws2.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws2.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF065F46' } };

    const [wonRows] = await pool.query(`SELECT * FROM employees WHERE won_prize_code IS NOT NULL ORDER BY won_prize_code ASC, group_code ASC, won_at ASC`);
    wonRows.forEach((w, idx) => {
      const r = ws2.addRow({
        stt: idx + 1,
        ...w,
        seniority: Number(w.seniority),
        prize_label: PRIZE_META[w.won_prize_code]?.name || w.won_prize_code,
        claim_status: w.claim_status === 'CLAIMED' ? 'Đã phát' : 'Chưa phát'
      });
      r.getCell(2).numFmt = '@';
    });

    const ws3 = wb.addWorksheet('3_Chua_Trung_DuDieuKien');
    ws3.columns = [
      { header: 'Employee ID', key: 'emp_id', width: 14 },
      { header: 'Full Name', key: 'full_name', width: 25 },
      { header: 'Group', key: 'group_code', width: 11 },
      { header: 'Quản đốc', key: 'manager_name', width: 15 },
      { header: 'Section', key: 'section', width: 14 },
      { header: 'Ca', key: 'shift_raw', width: 10 },
      { header: 'Thâm niên', key: 'seniority', width: 11 },
      { header: 'Đủ ĐK KK', key: 'kk_eligible', width: 12 },
      { header: 'Năm ngoái', key: 'last_year_prize', width: 12 }
    ];
    ws3.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws3.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };

    const [unwonRows] = await pool.query(`
      SELECT emp_id, full_name, group_code, manager_name, section, shift_raw, seniority, kk_eligible, last_year_prize
      FROM employees
      WHERE won_prize_code IS NULL AND is_active = 1 AND is_ml = 0 AND last_year_prize NOT IN (1, 2, 3)
      ORDER BY group_code ASC, manager_name ASC, emp_id ASC
    `);
    unwonRows.forEach((u) => {
      const r = ws3.addRow({ ...u, seniority: Number(u.seniority), kk_eligible: u.kk_eligible ? 'Có' : 'Không (70% KK cũ)' });
      r.getCell(1).numFmt = '@';
    });

    const ws4 = wb.addWorksheet('4_Bi_Loai_Tru');
    ws4.columns = [
      { header: 'Employee ID', key: 'emp_id', width: 14 },
      { header: 'Full Name', key: 'full_name', width: 25 },
      { header: 'Group', key: 'group_code', width: 11 },
      { header: 'Quản đốc', key: 'manager_name', width: 15 },
      { header: 'ML', key: 'is_ml', width: 8 },
      { header: 'Năm ngoái', key: 'last_year_prize', width: 12 },
      { header: 'Lý do loại trừ', key: 'exclude_reason', width: 22 }
    ];
    ws4.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws4.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF991B1B' } };

    const [exRows] = await pool.query(`
      SELECT emp_id, full_name, group_code, manager_name, is_ml, last_year_prize, exclude_reason
      FROM employees
      WHERE won_prize_code IS NULL AND (is_active = 0 OR is_ml = 1 OR last_year_prize IN (1, 2, 3) OR exclude_reason IS NOT NULL)
      ORDER BY exclude_reason, group_code, emp_id
    `);
    exRows.forEach((e) => {
      const r = ws4.addRow(e);
      r.getCell(1).numFmt = '@';
    });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="LuckyDraw_Tracking_TongQuan_2027.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

/**
 * GET /api/admin/remote/state
 * Tra ve trang thai tat ca cac kenh LED (LED_1, LED_2, LED_3...) + danh sach phien
 */
exports.getRemoteControlState = async (req, res) => {
  try {
    const settings = getSettings();
    const [sessions] = await pool.query(`SELECT * FROM draw_sessions ORDER BY event_date ASC, sort_order ASC, id ASC`);
    const kk_stock = await getKKStockSummary(pool);
    res.json({
      screens: getAllRemoteStates(),
      sessions,
      kk_stock,
      prizeMeta: PRIZE_META,
      stageUi: settings.stageUi
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

/**
 * POST /api/admin/remote/command
 * Gui lenh den DUNG kenh LED (screenId), khong anh huong 2 man hinh con lai + chan trung phien
 */
exports.sendRemoteCommand = async (req, res) => {
  try {
    const { screenId: rawScreenId = 'LED_1', command, payload = {} } = req.body || {};
    if (!command) return res.status(400).json({ message: 'Thiếu lệnh điều khiển từ xa' });
    const screenId = normalizeScreenId(rawScreenId);

    if (command === 'SET_SESSION') {
      const sessionId = Number(payload.sessionId);
      if (!sessionId) return res.status(400).json({ message: 'Thiếu sessionId' });
      const [[s]] = await pool.query(`SELECT id, session_code FROM draw_sessions WHERE id = ?`, [sessionId]);
      if (!s) return res.status(404).json({ message: 'Không tìm thấy phiên quay' });

      // Chan 2 kenh LED cung gan trung 1 phien quay
      const allStates = getAllRemoteStates();
      const conflict = Object.values(allStates).find(
        (st) => st.screenId !== screenId && Number(st.activeSessionId) === sessionId
      );
      if (conflict && !payload.force) {
        return res.status(409).json({
          message: `Phiên ${s.session_code} đang được gắn trên màn ${conflict.screenId}. Hãy chọn phiên khác hoặc chuyển phiên ở ${conflict.screenId} trước!`
        });
      }
      if (conflict && payload.force) {
        updateRemoteState(conflict.screenId, { activeSessionId: null });
      }

      const cur = getRemoteState(screenId);
      const nextQueued = Number(cur.queuedSessionId) === sessionId ? null : cur.queuedSessionId;
      updateRemoteState(screenId, { activeSessionId: sessionId, queuedSessionId: nextQueued, viewMode: 'wheel' });
      emitStageCommand(screenId, 'SET_SESSION', { sessionId });
      return res.json({
        message: `Đã đẩy phiên ${s.session_code} lên riêng màn ${screenId}!`,
        screenId,
        screens: getAllRemoteStates()
      });
    }

    if (command === 'CLEAR_SESSION') {
      updateRemoteState(screenId, { activeSessionId: null });
      return res.json({ message: `Đã giải phóng phiên trên màn ${screenId}.`, screenId, screens: getAllRemoteStates() });
    }

    if (command === 'QUEUE_SESSION') {
      const sessionId = payload.sessionId ? Number(payload.sessionId) : null;
      if (sessionId) {
        const allStates = getAllRemoteStates();
        const conflict = Object.values(allStates).find(
          (st) => st.screenId !== screenId && (Number(st.activeSessionId) === sessionId || Number(st.queuedSessionId) === sessionId)
        );
        if (conflict) {
          return res.status(409).json({
            message: `Phiên này đang được chọn/hẹn trên màn ${conflict.screenId}. Hãy chọn phiên khác để tránh quay trùng!`
          });
        }
      }
      updateRemoteState(screenId, { queuedSessionId: sessionId });
      return res.json({
        message: sessionId ? `Đã hẹn phiên kế tiếp cho ${screenId}.` : `Đã xóa hàng chờ của ${screenId}.`,
        screenId,
        screens: getAllRemoteStates()
      });
    }

    if (command === 'SET_VIEW') {
      const viewMode = payload.viewMode === 'overview' ? 'overview' : 'wheel';
      updateRemoteState(screenId, { viewMode });
      emitStageCommand(screenId, 'SET_VIEW', { viewMode });
      return res.json({
        message: `[${screenId}] Đã chuyển sang ${viewMode === 'overview' ? 'Cơ cấu giải' : 'Vòng quay'}.`,
        screenId,
        screens: getAllRemoteStates()
      });
    }

    if (['TRIGGER_SPIN', 'CLOSE_OVERLAY', 'FAST_OPEN_CHESTS', 'BURST_FIREWORKS'].includes(command)) {
      emitStageCommand(screenId, command, payload);
      return res.json({
        message: `Đã gửi lệnh ${command} tới riêng màn ${screenId}.`,
        screenId,
        screens: getAllRemoteStates()
      });
    }

    if (command === 'UPDATE_STAGE_CONFIG') {
      const patch = {};
      if (payload.majorSpinMs !== undefined) patch.majorSpinMs = Math.max(2500, Math.min(15000, Number(payload.majorSpinMs)));
      if (payload.kkSpinMs !== undefined) patch.kkSpinMs = Math.max(1800, Math.min(12000, Number(payload.kkSpinMs)));
      if (payload.kkChestRevealDelayMs !== undefined) patch.kkChestRevealDelayMs = Math.max(220, Math.min(2000, Number(payload.kkChestRevealDelayMs)));
      if (payload.autoAdvanceMajor !== undefined) patch.autoAdvanceMajor = Boolean(payload.autoAdvanceMajor);
      if (payload.autoAdvanceDelaySec !== undefined) patch.autoAdvanceDelaySec = Math.max(2, Math.min(20, Number(payload.autoAdvanceDelaySec)));
      if (payload.enableSound !== undefined) patch.enableSound = Boolean(payload.enableSound);
      if (payload.enableFireworks !== undefined) patch.enableFireworks = Boolean(payload.enableFireworks);
      if (payload.enablePetals !== undefined) patch.enablePetals = Boolean(payload.enablePetals);
      if (['cards_2x5', 'scroll_2col'].includes(payload.kkLayout)) patch.kkLayout = payload.kkLayout;
      if (payload.showStageSessionBadge !== undefined) patch.showStageSessionBadge = Boolean(payload.showStageSessionBadge);
      if (typeof payload.mcNotes === 'string') patch.mcNotes = payload.mcNotes;

      const updated = saveSettings({ stageUi: patch });
      await broadcastRealtime('MEDIA_UPDATED', { media: updated.media, stageUi: updated.stageUi });
      return res.json({ message: 'Đã đồng bộ cấu hình tới các màn LED!', stageUi: updated.stageUi });
    }

    return res.status(400).json({ message: `Lệnh không được hỗ trợ: ${command}` });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
