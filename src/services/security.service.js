const crypto = require('crypto');

const APP_SECRET = process.env.APP_SECRET || 'default_dev_secret_change_in_env';

function canonicalJson(obj) {
  if (obj === null || obj === undefined) return 'null';
  if (typeof obj === 'string') return obj;
  return JSON.stringify(obj);
}

/**
 * Tinh HMAC-SHA256 cho tung dong nhan vien da trung giai.
 * Neu ai mo phpMyAdmin/MySQL Workbench sua tay won_prize_code hoac won_gift_name,
 * verifyIntegrity() se phat hien ngay lap tuc.
 */
function signWinnerRow({ emp_id, won_prize_code, won_gift_name, won_session_id, won_batch_no }) {
  const raw = [
    String(emp_id || ''),
    String(won_prize_code ?? ''),
    String(won_gift_name || ''),
    String(won_session_id ?? ''),
    String(won_batch_no ?? '')
  ].join('|');
  return crypto.createHmac('sha256', APP_SECRET).update(raw).digest('hex');
}

function computeLogHash({ prev_hash, action, session_id, emp_id, actor, note, payloadStr }) {
  const raw = [
    String(prev_hash || 'GENESIS'),
    String(action || ''),
    String(session_id ?? ''),
    String(emp_id || ''),
    String(actor || ''),
    String(note || ''),
    String(payloadStr || 'null')
  ].join('|');
  return crypto.createHmac('sha256', APP_SECRET).update(raw).digest('hex');
}

/**
 * Ghi log vao bang draw_logs theo chuoi Hash Chain (khoa bang doc prev_hash gan nhat).
 */
async function appendAuditLog(conn, { action, session_id = null, emp_id = null, actor = 'SYSTEM', ip_address = null, note = null, payload = null }) {
  const [lastRows] = await conn.query(
    `SELECT curr_hash FROM draw_logs ORDER BY id DESC LIMIT 1 FOR UPDATE`
  );
  const prev_hash = lastRows.length ? lastRows[0].curr_hash : 'GENESIS';
  const payloadStr = payload === null || payload === undefined ? null : JSON.stringify(payload);
  const curr_hash = computeLogHash({
    prev_hash,
    action,
    session_id,
    emp_id,
    actor,
    note,
    payloadStr
  });

  const [result] = await conn.query(
    `INSERT INTO draw_logs (action, session_id, emp_id, actor, ip_address, note, payload, prev_hash, curr_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [action, session_id, emp_id, actor, ip_address, note, payloadStr, prev_hash, curr_hash]
  );

  return { id: result.insertId, action, session_id, emp_id, actor, note, curr_hash };
}

/**
 * Kiem tra toan ven toan bo Hash Chain cua draw_logs va row_hash cua employees da trung.
 */
async function verifyIntegrity(conn) {
  const issues = [];

  // 1. Kiem tra chuoi Hash Chain tren draw_logs
  const [logs] = await conn.query(
    `SELECT id, action, session_id, emp_id, actor, note, CAST(payload AS CHAR) AS payload_raw, prev_hash, curr_hash
     FROM draw_logs ORDER BY id ASC`
  );

  let expectedPrev = 'GENESIS';
  for (const log of logs) {
    if (log.prev_hash !== expectedPrev) {
      issues.push({
        type: 'LOG_CHAIN_BROKEN',
        ref_id: log.id,
        detail: `Log #${log.id} (${log.action}) đứt chuỗi prev_hash (có dấu hiệu xóa/chèn log)`
      });
    }
    // Chuan hoa JSON tu MySQL khi tinh lai hash
    let payloadStr = null;
    if (log.payload_raw !== null && log.payload_raw !== undefined) {
      try {
        payloadStr = JSON.stringify(JSON.parse(log.payload_raw));
      } catch {
        payloadStr = log.payload_raw;
      }
    }
    const recomputed = computeLogHash({
      prev_hash: log.prev_hash,
      action: log.action,
      session_id: log.session_id,
      emp_id: log.emp_id,
      actor: log.actor,
      note: log.note,
      payloadStr
    });
    if (recomputed !== log.curr_hash) {
      issues.push({
        type: 'LOG_TAMPERED',
        ref_id: log.id,
        detail: `Log #${log.id} (${log.action}) bị sửa nội dung sai lệch chữ ký SHA-256`
      });
    }
    expectedPrev = log.curr_hash;
  }

  // 2. Kiem tra chu ky row_hash cua tat ca nhan vien dang trung giai
  const [winners] = await conn.query(
    `SELECT emp_id, full_name, won_prize_code, won_gift_name, won_session_id, won_batch_no, row_hash
     FROM employees WHERE won_prize_code IS NOT NULL`
  );

  for (const w of winners) {
    const expectedHash = signWinnerRow(w);
    if (!w.row_hash || w.row_hash !== expectedHash) {
      issues.push({
        type: 'WINNER_ROW_TAMPERED',
        ref_id: w.emp_id,
        detail: `Nhân viên ${w.emp_id} (${w.full_name}) có chữ ký kết quả không khớp (nghi vấn sửa tay DB)`
      });
    }
  }

  // 3. Kiem tra dong bo drawn_qty giua draw_sessions va employees
  const [sessionDiffs] = await conn.query(`
    SELECT s.id, s.session_code, s.drawn_qty, COUNT(e.emp_id) AS actual_cnt
    FROM draw_sessions s
    LEFT JOIN employees e ON e.won_session_id = s.id AND e.won_prize_code IS NOT NULL
    GROUP BY s.id
    HAVING s.drawn_qty <> actual_cnt
  `);

  for (const d of sessionDiffs) {
    issues.push({
      type: 'SESSION_COUNT_MISMATCH',
      ref_id: d.session_code,
      detail: `Phiên ${d.session_code} ghi drawn_qty=${d.drawn_qty} nhưng thực tế có ${d.actual_cnt} nhân viên`
    });
  }

  return {
    ok: issues.length === 0,
    checked_at: new Date().toISOString(),
    total_logs_checked: logs.length,
    total_winners_checked: winners.length,
    issues
  };
}

/**
 * Deterministic Seeded PRNG (SHA-256 hash ranking) de chon 30% KK nam ngoai co the kiem chung lai.
 */
function deterministicSample(items, ratio, seed) {
  const count = Math.round(items.length * ratio);
  const scored = items.map((item) => {
    const score = crypto
      .createHash('sha256')
      .update(`${seed}|${item.emp_id}`)
      .digest('hex');
    return { item, score };
  });
  scored.sort((a, b) => (a.score < b.score ? -1 : a.score > b.score ? 1 : 0));
  return {
    selected: scored.slice(0, count).map((x) => x.item),
    dropped: scored.slice(count).map((x) => x.item)
  };
}

/**
 * Ky cookie dang nhap theo role (ADMIN | MC | CLAIM)
 */
function signSessionToken(role) {
  const payload = `${role}|${Date.now()}`;
  const sig = crypto.createHmac('sha256', APP_SECRET).update(payload).digest('hex');
  return Buffer.from(`${payload}|${sig}`).toString('base64url');
}

function verifySessionToken(token) {
  if (!token) return null;
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf8');
    const [role, ts, sig] = decoded.split('|');
    if (!role || !ts || !sig) return null;
    const expected = crypto.createHmac('sha256', APP_SECRET).update(`${role}|${ts}`).digest('hex');
    const sigBuf = Buffer.from(sig, 'hex');
    const expBuf = Buffer.from(expected, 'hex');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
    return { role, issuedAt: Number(ts) };
  } catch {
    return null;
  }
}

module.exports = {
  signWinnerRow,
  appendAuditLog,
  verifyIntegrity,
  deterministicSample,
  signSessionToken,
  verifySessionToken
};
