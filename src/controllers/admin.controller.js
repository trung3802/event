const ExcelJS = require('exceljs');
const crypto = require('crypto');
const pool = require('../config/db');
const { MANAGER_TO_GROUP, PRIZE_META, getSettings, saveSettings } = require('../config/draw.config');
const { appendAuditLog, verifyIntegrity, deterministicSample } = require('../services/security.service');
const { getDashboardSnapshot, broadcastRealtime } = require('../services/realtime.service');
const { getClientIp } = require('../middleware/auth.middleware');

const previewCache = new Map();
const VALID_GROUPS = ['PRO_A', 'PRO_B', 'CCD_IDL', 'NE'];
const PRO_GROUPS = ['PRO_A', 'PRO_B'];

// Don dep cache preview het han (> 20 phut)
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of previewCache.entries()) {
    if (now - v.createdAt > 20 * 60 * 1000) previewCache.delete(k);
  }
}, 5 * 60 * 1000);

function normalizeHeader(str) {
  return String(str || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function getCellText(cell) {
  if (!cell || cell.value === null || cell.value === undefined) return '';
  if (typeof cell.value === 'object') {
    if (cell.value.text !== undefined) return String(cell.value.text).trim();
    if (cell.value.result !== undefined) return String(cell.value.result).trim();
  }
  return String(cell.text ?? cell.value).trim();
}

function splitByShift(totalTarget, hcC1, hcC2) {
  const totalHC = hcC1 + hcC2;
  if (totalTarget <= 0 || totalHC <= 0) return { C1: 0, C2: 0 };
  if (hcC1 === 0) return { C1: 0, C2: totalTarget };
  if (hcC2 === 0) return { C1: totalTarget, C2: 0 };

  const exactC1 = (totalTarget * hcC1) / totalHC;
  let qC1 = Math.floor(exactC1);
  let qC2 = Math.floor(totalTarget - exactC1);
  const rem = totalTarget - (qC1 + qC2);
  if (rem > 0) {
    if (exactC1 - qC1 >= (totalTarget - exactC1) - qC2) qC1 += rem;
    else qC2 += rem;
  }
  return { C1: qC1, C2: qC2 };
}

exports.getDashboardData = async (req, res) => {
  try {
    const snapshot = await getDashboardSnapshot();
    res.json(snapshot);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.downloadTemplateExcel = async (req, res) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Employees_Template');
  ws.columns = [
    { header: 'Employee ID', key: 'emp_id', width: 15 },
    { header: 'Full Name', key: 'full_name', width: 25 },
    { header: 'Group', key: 'group', width: 12 },
    { header: 'Quản đốc', key: 'manager', width: 16 },
    { header: 'Section', key: 'section', width: 14 },
    { header: 'Thâm niên', key: 'seniority', width: 12 },
    { header: 'Ca làm việc', key: 'shift', width: 14 },
    { header: 'Nghỉ sinh', key: 'is_ml', width: 12 },
    { header: 'Đã trúng giải', key: 'last_year', width: 15 }
  ];
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };

  const examples = [
    ['080232', 'Hoàng Văn Sơn', 'PRO_A', 'Khởi', 'AC2-1', 19.0, 'C1', 0, 0],
    ['081453', 'Mai Thị Huyền', 'PRO_B', 'Mến', 'L4-2', 18.0, 'C2', 0, 4],
    ['091607', 'Vũ Thị Huế', 'CCD_IDL', 'CCD, IDL', 'WH-1', 18.0, 'WH2', 0, 0],
    ['102462', 'Bùi Thị Nhung', 'NE', '', 'HR', 17.0, 'C1', 0, 1]
  ];
  examples.forEach((row) => {
    const r = ws.addRow(row);
    r.getCell(1).numFmt = '@';
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="LuckyDraw_Template_2027.xlsx"');
  await wb.xlsx.write(res);
  res.end();
};

exports.previewUpload = async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'Vui lòng chọn file Excel (.xlsx)' });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(req.file.buffer);
    const sheet = wb.worksheets[0];
    if (!sheet) return res.status(400).json({ message: 'File Excel không có sheet dữ liệu' });

    const colMap = {};
    sheet.getRow(1).eachCell((cell, colNumber) => {
      const h = normalizeHeader(getCellText(cell));
      if (h.includes('employee') || h === 'mã nv' || h === 'emp_id') colMap.emp_id = colNumber;
      else if (h.includes('full name') || h.includes('họ tên')) colMap.full_name = colNumber;
      else if (h === 'group' || h === 'nhóm') colMap.group = colNumber;
      else if (h.includes('quản đốc') || h === 'qd' || h === 'manager') colMap.manager = colNumber;
      else if (h.includes('section') || h.includes('chuyền')) colMap.section = colNumber;
      else if (h.includes('thâm niên') || h.includes('seniority')) colMap.seniority = colNumber;
      else if (h.includes('ca làm') || h === 'shift') colMap.shift = colNumber;
      else if (h.includes('nghỉ sinh') || h === 'ml') colMap.is_ml = colNumber;
      else if (h.includes('đã trúng') || h.includes('last_year')) colMap.last_year = colNumber;
    });

    if (!colMap.emp_id || !colMap.full_name) {
      return res.status(400).json({ message: 'File thiếu cột bắt buộc "Employee ID" hoặc "Full Name"' });
    }

    const rows = [];
    const seenIds = new Set();
    const summary = {
      total: 0, valid: 0, errors: 0, ml: 0,
      lastYearBig: 0, lastYearKK: 0, autoFilledGroup: 0,
      byGroup: {},
      weirdProShifts: {}
    };

    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber === 1) return;
      const empId = getCellText(row.getCell(colMap.emp_id));
      const fullName = getCellText(row.getCell(colMap.full_name));
      if (!empId && !fullName) return;

      summary.total++;
      let group = colMap.group ? getCellText(row.getCell(colMap.group)).toUpperCase().replace(/\s+/g, '_') : '';
      const manager = colMap.manager ? getCellText(row.getCell(colMap.manager)) : '';
      const section = colMap.section ? getCellText(row.getCell(colMap.section)) : '';
      const seniorityRaw = colMap.seniority ? getCellText(row.getCell(colMap.seniority)).replace(',', '.') : '0';
      const seniority = Number(seniorityRaw || 0);
      const shiftRaw = colMap.shift ? getCellText(row.getCell(colMap.shift)).toUpperCase() : '';
      const isMl = colMap.is_ml ? (Number(getCellText(row.getCell(colMap.is_ml))) === 1 ? 1 : 0) : 0;
      const lastYearRaw = colMap.last_year ? getCellText(row.getCell(colMap.last_year)) : '0';
      const lastYearPrize = lastYearRaw === '' ? 0 : Number(lastYearRaw);

      // Tu dong suy ra Group neu bo trong nhung co Quan doc thuoc PRO_A / PRO_B / CCD_IDL
      if (!group && manager) {
        const key = manager.toLowerCase().trim();
        if (MANAGER_TO_GROUP[key]) {
          group = MANAGER_TO_GROUP[key];
          summary.autoFilledGroup++;
        } else if (key.includes('ccd') || key.includes('idl')) {
          group = 'CCD_IDL';
          summary.autoFilledGroup++;
        }
      }

      const errors = [];
      if (!empId) errors.push('Thiếu Employee ID');
      else if (seenIds.has(empId)) errors.push('Trùng Employee ID trong file');
      seenIds.add(empId);

      if (!fullName) errors.push('Thiếu Họ tên');
      if (!VALID_GROUPS.includes(group)) errors.push(`Group không hợp lệ ("${group || 'trống'}")`);
      if (Number.isNaN(seniority) || seniority < 0) errors.push('Thâm niên không hợp lệ');
      if (![0, 1, 2, 3, 4].includes(lastYearPrize)) errors.push('Đã trúng giải phải là 0..4');

      let shiftBucket = 'ALL';
      if (PRO_GROUPS.includes(group)) {
        if (!manager) errors.push('PRO_A / PRO_B bắt buộc có Quản đốc');
        if (shiftRaw === 'C1' || shiftRaw === 'C2') {
          shiftBucket = shiftRaw;
        } else {
          shiftBucket = 'OTHER';
          const key = shiftRaw || '(TRỐNG)';
          summary.weirdProShifts[key] = (summary.weirdProShifts[key] || 0) + 1;
        }
      }

      const record = {
        rowNumber, empId, fullName, group, manager, section,
        seniority: Number.isNaN(seniority) ? 0 : seniority,
        shiftRaw, shiftBucket, isMl, lastYearPrize, errors
      };
      rows.push(record);

      if (errors.length > 0) {
        summary.errors++;
      } else {
        summary.valid++;
        if (isMl === 1) summary.ml++;
        if ([1, 2, 3].includes(lastYearPrize)) summary.lastYearBig++;
        if (lastYearPrize === 4) summary.lastYearKK++;

        if (!summary.byGroup[group]) {
          summary.byGroup[group] = { total: 0, C1: 0, C2: 0, other: 0, managers: {} };
        }
        const gStat = summary.byGroup[group];
        gStat.total++;
        if (shiftBucket === 'C1') gStat.C1++;
        else if (shiftBucket === 'C2') gStat.C2++;
        else gStat.other++;

        if (PRO_GROUPS.includes(group)) {
          if (!gStat.managers[manager]) gStat.managers[manager] = { total: 0, C1: 0, C2: 0, other: 0 };
          gStat.managers[manager].total++;
          if (shiftBucket === 'C1') gStat.managers[manager].C1++;
          else if (shiftBucket === 'C2') gStat.managers[manager].C2++;
          else gStat.managers[manager].other++;
        }
      }
    });

    const uploadToken = crypto.randomUUID();
    previewCache.set(uploadToken, {
      fileName: req.file.originalname,
      rows,
      createdAt: Date.now()
    });

    res.json({
      uploadToken,
      fileName: req.file.originalname,
      missingManagerColumn: !colMap.manager,
      summary,
      errorRows: rows.filter((r) => r.errors.length > 0).slice(0, 150),
      sampleRows: rows.slice(0, 60)
    });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi đọc file Excel: ' + err.message });
  }
};

exports.confirmUpload = async (req, res) => {
  const { uploadToken, mode = 'replace', skipErrors = false, shiftMapping = {} } = req.body;
  const cached = previewCache.get(uploadToken);
  if (!cached) return res.status(400).json({ message: 'Phiên preview đã hết hạn, vui lòng tải lại file.' });

  const validRows = cached.rows.filter((r) => r.errors.length === 0);
  if (!skipErrors && validRows.length !== cached.rows.length) {
    return res.status(400).json({ message: 'Còn dòng lỗi trong file, hãy sửa file hoặc bật "Bỏ qua dòng lỗi".' });
  }
  if (validRows.length === 0) {
    return res.status(400).json({ message: 'Không có dòng hợp lệ nào để nạp.' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (mode === 'replace') {
      const [[{ wonCnt }]] = await conn.query(`SELECT COUNT(*) AS wonCnt FROM employees WHERE won_prize_code IS NOT NULL`);
      if (wonCnt > 0) throw new Error('Đã có kết quả trúng giải, không được phép ghi đè toàn bộ danh sách!');
      await conn.query(`DELETE FROM employees`);
    }

    const chunkSize = 500;
    for (let i = 0; i < validRows.length; i += chunkSize) {
      const chunk = validRows.slice(i, i + chunkSize).map((r) => {
        let finalShift = r.shiftBucket;
        if (PRO_GROUPS.includes(r.group) && finalShift === 'OTHER') {
          const mapKey = r.shiftRaw || '(TRỐNG)';
          finalShift = ['C1', 'C2', 'ALL'].includes(shiftMapping[mapKey]) ? shiftMapping[mapKey] : 'ALL';
        }
        return [
          r.empId, r.fullName, r.group, r.manager || null, r.section || null,
          r.seniority, r.shiftRaw || null, finalShift, r.isMl, r.lastYearPrize
        ];
      });

      await conn.query(
        `INSERT INTO employees
          (emp_id, full_name, group_code, manager_name, section, seniority, shift_raw, shift_bucket, is_ml, last_year_prize)
         VALUES ?
         ON DUPLICATE KEY UPDATE
          full_name = VALUES(full_name), group_code = VALUES(group_code),
          manager_name = VALUES(manager_name), section = VALUES(section),
          seniority = VALUES(seniority), shift_raw = VALUES(shift_raw),
          shift_bucket = VALUES(shift_bucket), is_ml = VALUES(is_ml),
          last_year_prize = VALUES(last_year_prize)`,
        [chunk]
      );
    }

    saveSettings({ poolFrozen: false, poolSnapshotHash: null });
    await appendAuditLog(conn, {
      action: 'IMPORT',
      actor: req.user?.role || 'ADMIN',
      ip_address: getClientIp(req),
      note: `Import ${validRows.length} nhân viên từ ${cached.fileName}`,
      payload: { fileName: cached.fileName, mode, imported: validRows.length, skipped: cached.rows.length - validRows.length }
    });

    await conn.commit();
    previewCache.delete(uploadToken);
    await broadcastRealtime('IMPORT', { imported: validRows.length });

    res.json({ imported: validRows.length, message: `Đã nạp thành công ${validRows.length} nhân viên vào MySQL.` });
  } catch (err) {
    await conn.rollback();
    res.status(400).json({ message: err.message });
  } finally {
    conn.release();
  }
};

exports.freezePool = async (req, res) => {
  const settings = getSettings();
  const seed = String(req.body.randomSeed || settings.randomSeed || 'TET-2027-OFFICIAL').trim();
  const ratio = Number(req.body.keepLastYearKKRatio ?? settings.keepLastYearKKRatio ?? 0.30);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[{ wonCnt }]] = await conn.query(`SELECT COUNT(*) AS wonCnt FROM employees WHERE won_prize_code IS NOT NULL`);
    if (wonCnt > 0) throw new Error('Đã bắt đầu quay số, không thể chốt lại pool 30%!');

    const [emps] = await conn.query(
      `SELECT emp_id, group_code, manager_name, is_active, is_ml, last_year_prize
       FROM employees ORDER BY emp_id ASC`
    );
    if (emps.length === 0) throw new Error('Chưa có nhân viên nào trong DB. Hãy upload Excel trước.');

    // Reset trang thai loc
    await conn.query(`UPDATE employees SET kk_eligible = 0, exclude_reason = NULL`);

    const mlIds = [];
    const inactiveIds = [];
    const bigLastYearIds = [];
    const neverWonIds = [];
    const lastYearKKByBucket = new Map();

    for (const e of emps) {
      if (e.is_active !== 1) {
        inactiveIds.push(e.emp_id);
      } else if (e.is_ml === 1) {
        mlIds.push(e.emp_id);
      } else if ([1, 2, 3].includes(Number(e.last_year_prize))) {
        bigLastYearIds.push(e.emp_id);
      } else if (Number(e.last_year_prize) === 4) {
        const bucketKey = `${e.group_code}|${e.manager_name || 'ALL'}`;
        if (!lastYearKKByBucket.has(bucketKey)) lastYearKKByBucket.set(bucketKey, []);
        lastYearKKByBucket.get(bucketKey).push(e);
      } else {
        neverWonIds.push(e.emp_id);
      }
    }

    const keptKKIds = [];
    const droppedKKIds = [];
    for (const [, bucketEmps] of lastYearKKByBucket.entries()) {
      const { selected, dropped } = deterministicSample(bucketEmps, ratio, seed);
      selected.forEach((x) => keptKKIds.push(x.emp_id));
      dropped.forEach((x) => droppedKKIds.push(x.emp_id));
    }

    const batchUpdate = async (ids, sql) => {
      for (let i = 0; i < ids.length; i += 500) {
        await conn.query(sql, [ids.slice(i, i + 500)]);
      }
    };

    if (inactiveIds.length) await batchUpdate(inactiveIds, `UPDATE employees SET kk_eligible = 0, exclude_reason = 'INACTIVE' WHERE emp_id IN (?)`);
    if (mlIds.length) await batchUpdate(mlIds, `UPDATE employees SET kk_eligible = 0, exclude_reason = 'ML' WHERE emp_id IN (?)`);
    if (bigLastYearIds.length) await batchUpdate(bigLastYearIds, `UPDATE employees SET kk_eligible = 0, exclude_reason = 'BIG_LAST_YEAR' WHERE emp_id IN (?)`);
    if (droppedKKIds.length) await batchUpdate(droppedKKIds, `UPDATE employees SET kk_eligible = 0, exclude_reason = 'KK_70_DROPPED' WHERE emp_id IN (?)`);

    const eligibleKKIds = [...neverWonIds, ...keptKKIds].sort();
    if (eligibleKKIds.length) await batchUpdate(eligibleKKIds, `UPDATE employees SET kk_eligible = 1, exclude_reason = NULL WHERE emp_id IN (?)`);

    // Tao ma SHA-256 chot toan bo danh sach hop le
    const poolSnapshotHash = crypto
      .createHash('sha256')
      .update(`${seed}|${eligibleKKIds.join(',')}`)
      .digest('hex');

    saveSettings({
      randomSeed: seed,
      keepLastYearKKRatio: ratio,
      poolFrozen: true,
      poolSnapshotHash
    });

    const stats = {
      seed,
      ratio,
      total: emps.length,
      ml_excluded: mlIds.length,
      big_last_year_excluded: bigLastYearIds.length,
      kk_last_year_kept: keptKKIds.length,
      kk_last_year_dropped: droppedKKIds.length,
      total_kk_eligible: eligibleKKIds.length,
      poolSnapshotHash
    };

    await appendAuditLog(conn, {
      action: 'FREEZE_POOL',
      actor: req.user?.role || 'ADMIN',
      ip_address: getClientIp(req),
      note: `Chốt pool 30% KK với seed="${seed}"`,
      payload: stats
    });

    await conn.commit();
    await broadcastRealtime('FREEZE_POOL', stats);

    res.json({ message: 'Đã chốt danh sách 30% KK và khóa snapshot chống gian lận.', stats });
  } catch (err) {
    await conn.rollback();
    res.status(400).json({ message: err.message });
  } finally {
    conn.release();
  }
};

exports.generateSessions = async (req, res) => {
  const settings = getSettings();
  const splitKKByShift = req.body.splitKKByShift !== undefined ? Boolean(req.body.splitKKByShift) : settings.splitKKByShift;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[{ wonCnt }]] = await conn.query(`SELECT COUNT(*) AS wonCnt FROM employees WHERE won_prize_code IS NOT NULL`);
    if (wonCnt > 0) throw new Error('Đã có người trúng giải, không thể sinh lại phiên quay!');

    const [hcRows] = await conn.query(`
      SELECT group_code, manager_name, shift_bucket, COUNT(*) AS hc
      FROM employees
      WHERE is_active = 1 AND is_ml = 0
      GROUP BY group_code, manager_name, shift_bucket
    `);

    const getHC = (group, manager, shift) =>
      hcRows
        .filter(
          (r) =>
            r.group_code === group &&
            (manager === null || r.manager_name === manager) &&
            (shift === null || r.shift_bucket === shift)
        )
        .reduce((sum, r) => sum + Number(r.hc), 0);

    await conn.query(`DELETE FROM draw_sessions`);

    const sessions = [];
    let order = 1;
    const pushSession = (code, date, venue, group, manager, shift, prizeCode, targetQty) => {
      if (targetQty <= 0) return;
      const meta = PRIZE_META[prizeCode];
      sessions.push([
        code, date, venue, group, manager, shift,
        prizeCode, meta.name, meta.minSeniority,
        targetQty, meta.batchSize, meta.gift, order++
      ]);
    };

    // 1. NGAY 19/01 - XUONG: KHUYEN KHICH (PRO_B, PRO_A theo Quan doc x Ca; CCD_IDL khong chia)
    for (const group of ['PRO_B', 'PRO_A']) {
      const managersCfg = settings.kkTargetsByManager[group] || {};
      for (const [manager, totalKK] of Object.entries(managersCfg)) {
        const slug = manager
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/đ/g, 'd')
          .replace(/Đ/g, 'D')
          .replace(/\s+/g, '_')
          .toUpperCase();

        if (splitKKByShift) {
          const hcC1 = getHC(group, manager, 'C1');
          const hcC2 = getHC(group, manager, 'C2');
          if (hcC1 === 0 && hcC2 === 0) {
            pushSession(`1901_${group}_${slug}_ALL_KK`, '2027-01-19', 'Xưởng', group, manager, 'ALL', 4, totalKK);
          } else {
            const { C1, C2 } = splitByShift(totalKK, hcC1, hcC2);
            pushSession(`1901_${group}_${slug}_C1_KK`, '2027-01-19', 'Xưởng', group, manager, 'C1', 4, C1);
            pushSession(`1901_${group}_${slug}_C2_KK`, '2027-01-19', 'Xưởng', group, manager, 'C2', 4, C2);
          }
        } else {
          pushSession(`1901_${group}_${slug}_ALL_KK`, '2027-01-19', 'Xưởng', group, manager, 'ALL', 4, totalKK);
        }
      }
    }
    pushSession('1901_CCD_IDL_ALL_KK', '2027-01-19', 'Xưởng', 'CCD_IDL', null, 'ALL', 4, settings.kkTargetCCD);

    // 2. NGAY 20/01 - NHA HANG: NE CHI QUAY BA, NHI, NHAT (LOAI BO 60 KK)
    for (const pCode of [3, 2, 1]) {
      pushSession(`2001_NE_P${pCode}`, '2027-01-20', 'Nhà hàng', 'NE', null, 'ALL', pCode, settings.majorTargets.NE[pCode]);
    }

    // 3. NGAY 21/01 - CANTEEN: NHAT, NHI, BA (PRO_A & PRO_B CHIA CA C1/C2; CCD_IDL KHONG CHIA)
    for (const group of ['PRO_A', 'PRO_B']) {
      const hcC1 = getHC(group, null, 'C1');
      const hcC2 = getHC(group, null, 'C2');
      for (const pCode of [3, 2, 1]) {
        const target = settings.majorTargets[group][pCode];
        if (hcC1 === 0 && hcC2 === 0) {
          pushSession(`2101_${group}_ALL_P${pCode}`, '2027-01-21', 'Canteen', group, null, 'ALL', pCode, target);
        } else {
          const { C1, C2 } = splitByShift(target, hcC1, hcC2);
          pushSession(`2101_${group}_C1_P${pCode}`, '2027-01-21', 'Canteen', group, null, 'C1', pCode, C1);
          pushSession(`2101_${group}_C2_P${pCode}`, '2027-01-21', 'Canteen', group, null, 'C2', pCode, C2);
        }
      }
    }
    for (const pCode of [3, 2, 1]) {
      pushSession(`2101_CCD_IDL_P${pCode}`, '2027-01-21', 'Canteen', 'CCD_IDL', null, 'ALL', pCode, settings.majorTargets.CCD_IDL[pCode]);
    }

    await conn.query(
      `INSERT INTO draw_sessions
        (session_code, event_date, venue, group_code, manager_name, shift_bucket,
         prize_code, prize_name, min_seniority, target_qty, batch_size, fixed_gift_name, sort_order)
       VALUES ?`,
      [sessions]
    );

    saveSettings({ splitKKByShift });
    await appendAuditLog(conn, {
      action: 'GENERATE_SESSIONS',
      actor: req.user?.role || 'ADMIN',
      ip_address: getClientIp(req),
      note: `Sinh tự động ${sessions.length} phiên quay`,
      payload: { splitKKByShift, totalSessions: sessions.length }
    });

    await conn.commit();
    await broadcastRealtime('GENERATE_SESSIONS', { totalSessions: sessions.length });

    res.json({ totalSessions: sessions.length, message: `Đã tạo thành công ${sessions.length} phiên quay.` });
  } catch (err) {
    await conn.rollback();
    res.status(400).json({ message: err.message });
  } finally {
    conn.release();
  }
};

exports.updateSession = async (req, res) => {
  const id = Number(req.params.id);
  const { target_qty, batch_size, status } = req.body;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[old]] = await conn.query(`SELECT * FROM draw_sessions WHERE id = ? FOR UPDATE`, [id]);
    if (!old) throw new Error('Không tìm thấy phiên quay');

    const newTarget = target_qty !== undefined ? Number(target_qty) : old.target_qty;
    const newBatch = batch_size !== undefined ? Number(batch_size) : old.batch_size;
    const newStatus = status || (newTarget <= old.drawn_qty ? 'COMPLETED' : old.status === 'COMPLETED' ? 'IN_PROGRESS' : old.status);

    if (newTarget < old.drawn_qty) {
      throw new Error(`Hạn mức mới (${newTarget}) không được nhỏ hơn số đã quay (${old.drawn_qty})`);
    }

    await conn.query(
      `UPDATE draw_sessions SET target_qty = ?, batch_size = ?, status = ? WHERE id = ?`,
      [newTarget, newBatch, newStatus, id]
    );
    await appendAuditLog(conn, {
      action: 'CONFIG',
      session_id: id,
      actor: req.user?.role || 'ADMIN',
      ip_address: getClientIp(req),
      note: `Cập nhật phiên ${old.session_code}`,
      payload: { before: { target_qty: old.target_qty, batch_size: old.batch_size, status: old.status }, after: { target_qty: newTarget, batch_size: newBatch, status: newStatus } }
    });

    await conn.commit();
    await broadcastRealtime('CONFIG', { session_id: id });
    res.json({ message: 'Đã cập nhật phiên quay thành công.' });
  } catch (err) {
    await conn.rollback();
    res.status(400).json({ message: err.message });
  } finally {
    conn.release();
  }
};

exports.updateSettings = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const allowed = {};
    if (req.body.blockKKFromBig !== undefined) allowed.blockKKFromBig = Boolean(req.body.blockKKFromBig);
    if (req.body.kkGiftMode && ['PER_PERSON', 'PER_BATCH'].includes(req.body.kkGiftMode)) allowed.kkGiftMode = req.body.kkGiftMode;
    if (Array.isArray(req.body.kkGiftCaps)) allowed.kkGiftCaps = req.body.kkGiftCaps;

    const updated = saveSettings(allowed);
    await conn.beginTransaction();
    await appendAuditLog(conn, {
      action: 'CONFIG',
      actor: req.user?.role || 'ADMIN',
      ip_address: getClientIp(req),
      note: 'Cập nhật cấu hình hệ thống',
      payload: allowed
    });
    await conn.commit();
    await broadcastRealtime('CONFIG', allowed);
    res.json({ message: 'Đã lưu cấu hình.', settings: updated });
  } catch (err) {
    await conn.rollback();
    res.status(400).json({ message: err.message });
  } finally {
    conn.release();
  }
};

exports.runIntegrityCheck = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const report = await verifyIntegrity(conn);
    await appendAuditLog(conn, {
      action: 'INTEGRITY_CHECK',
      actor: req.user?.role || 'ADMIN',
      ip_address: getClientIp(req),
      note: report.ok ? 'Kiểm tra toàn vẹn: AN TOÀN 100%' : `Phát hiện ${report.issues.length} bất thường`,
      payload: { ok: report.ok, issues_count: report.issues.length }
    });
    await conn.commit();
    await broadcastRealtime('INTEGRITY_CHECK', { ok: report.ok, issues_count: report.issues.length });
    res.json(report);
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ message: err.message });
  } finally {
    conn.release();
  }
};

exports.logSecurityAlert = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const detail = String(req.body.detail || 'Phát hiện mở DevTools / Inspect trên màn hình quay').slice(0, 200);
    await appendAuditLog(conn, {
      action: 'SECURITY_ALERT',
      actor: req.user?.role || 'CLIENT',
      ip_address: getClientIp(req),
      note: detail,
      payload: { path: req.body.path || '/draw', ua: req.headers['user-agent'] || '' }
    });
    await conn.commit();
    await broadcastRealtime('SECURITY_ALERT', { detail, ip: getClientIp(req) });
    res.json({ logged: true });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ message: err.message });
  } finally {
    conn.release();
  }
};
