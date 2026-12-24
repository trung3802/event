const pool = require('../config/db');
const { getSettings } = require('../config/draw.config');

let ioInstance = null;

const DEFAULT_SCREENS = ['LED_1', 'LED_2', 'LED_3'];
const screenStates = new Map();
const socketToScreen = new Map();

function normalizeScreenId(raw) {
  const clean = String(raw || 'LED_1').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return clean || 'LED_1';
}

function ensureScreen(rawScreenId) {
  const screenId = normalizeScreenId(rawScreenId);
  if (!screenStates.has(screenId)) {
    screenStates.set(screenId, {
      screenId,
      activeSessionId: null,
      queuedSessionId: null,
      viewMode: 'wheel',       // 'overview' | 'wheel'
      stageStatus: 'IDLE',     // 'IDLE' | 'SPINNING' | 'REVEALING_CHESTS' | 'OVERLAY_OPEN'
      sockets: new Set(),
      lastSyncAt: null
    });
  }
  return screenStates.get(screenId);
}

DEFAULT_SCREENS.forEach((id) => ensureScreen(id));

function serializeScreen(st) {
  return {
    screenId: st.screenId,
    activeSessionId: st.activeSessionId,
    queuedSessionId: st.queuedSessionId,
    viewMode: st.viewMode,
    stageStatus: st.stageStatus,
    connectedStages: st.sockets.size,
    lastSyncAt: st.lastSyncAt
  };
}

function setIO(io) {
  ioInstance = io;
}

function getAllRemoteStates() {
  const out = {};
  for (const [id, st] of screenStates.entries()) {
    out[id] = serializeScreen(st);
  }
  return out;
}

function getRemoteState(rawScreenId = 'LED_1') {
  return serializeScreen(ensureScreen(rawScreenId));
}

function registerStageSocket(socketId, rawScreenId = 'LED_1') {
  // Neu socket nay tung dang ky kenh khac, go bo truoc
  const prevScreenId = socketToScreen.get(socketId);
  if (prevScreenId && screenStates.has(prevScreenId)) {
    screenStates.get(prevScreenId).sockets.delete(socketId);
  }

  const st = ensureScreen(rawScreenId);
  st.sockets.add(socketId);
  st.lastSyncAt = new Date().toISOString();
  socketToScreen.set(socketId, st.screenId);
  emitRemoteState();
  return st.screenId;
}

function unregisterStageSocket(socketId) {
  const screenId = socketToScreen.get(socketId);
  if (!screenId) return;
  socketToScreen.delete(socketId);
  const st = screenStates.get(screenId);
  if (st) {
    st.sockets.delete(socketId);
    st.lastSyncAt = new Date().toISOString();
    emitRemoteState();
  }
}

function updateRemoteState(rawScreenId, patch) {
  const st = ensureScreen(rawScreenId);
  Object.assign(st, patch, { lastSyncAt: new Date().toISOString() });
  emitRemoteState();
  return serializeScreen(st);
}

function emitRemoteState() {
  if (!ioInstance) return;
  ioInstance.emit('remote:state', getAllRemoteStates());
}

function emitStageCommand(rawScreenId, command, payload = {}) {
  if (!ioInstance) return;
  const screenId = normalizeScreenId(rawScreenId);
  ioInstance.to(`stage-screen:${screenId}`).emit('stage:command', {
    screenId,
    command,
    payload,
    issuedAt: new Date().toISOString()
  });
}

async function getKKStockSummary(connOrPool = pool) {
  const settings = getSettings();
  const [rows] = await connOrPool.query(`
    SELECT won_gift_name, COUNT(*) AS used
    FROM employees
    WHERE won_prize_code = 4 AND won_gift_name IS NOT NULL
    GROUP BY won_gift_name
  `);
  const usedMap = Object.fromEntries(rows.map((r) => [r.won_gift_name, Number(r.used)]));
  return settings.kkGiftCaps.map((item) => ({
    name: item.name,
    cap: Number(item.cap),
    used: usedMap[item.name] || 0,
    remaining: Math.max(0, Number(item.cap) - (usedMap[item.name] || 0))
  }));
}

async function getDashboardSnapshot() {
  const settings = getSettings();

  const [[empStats]] = await pool.query(`
    SELECT
      COUNT(*) AS total_employees,
      SUM(is_ml = 1) AS total_ml,
      SUM(last_year_prize IN (1, 2, 3)) AS total_last_year_big,
      SUM(last_year_prize = 4) AS total_last_year_kk,
      SUM(is_active = 1 AND is_ml = 0 AND kk_eligible = 1 AND won_prize_code IS NULL) AS kk_pool_remaining,
      SUM(won_prize_code IS NOT NULL) AS total_won,
      SUM(claim_status = 'CLAIMED') AS total_claimed,
      SUM(won_prize_code = 1) AS won_p1,
      SUM(won_prize_code = 2) AS won_p2,
      SUM(won_prize_code = 3) AS won_p3,
      SUM(won_prize_code = 4) AS won_p4
    FROM employees
  `);

  const [[sessionTotals]] = await pool.query(`
    SELECT
      COUNT(*) AS total_sessions,
      COALESCE(SUM(target_qty), 0) AS total_target,
      COALESCE(SUM(drawn_qty), 0) AS total_drawn,
      SUM(status = 'COMPLETED') AS completed_sessions
    FROM draw_sessions
  `);

  const [groupProgress] = await pool.query(`
    SELECT
      group_code,
      SUM(target_qty) AS target_qty,
      SUM(drawn_qty) AS drawn_qty,
      SUM(CASE WHEN prize_code = 4 THEN target_qty ELSE 0 END) AS kk_target,
      SUM(CASE WHEN prize_code = 4 THEN drawn_qty ELSE 0 END) AS kk_drawn,
      SUM(CASE WHEN prize_code IN (1,2,3) THEN target_qty ELSE 0 END) AS major_target,
      SUM(CASE WHEN prize_code IN (1,2,3) THEN drawn_qty ELSE 0 END) AS major_drawn
    FROM draw_sessions
    GROUP BY group_code
    ORDER BY FIELD(group_code, 'PRO_A', 'PRO_B', 'CCD_IDL', 'NE')
  `);

  const [recentWinners] = await pool.query(`
    SELECT emp_id, full_name, group_code, manager_name, section, shift_raw,
           won_prize_code, won_gift_name, won_at, claim_status, claimed_at
    FROM employees
    WHERE won_prize_code IS NOT NULL
    ORDER BY won_at DESC
    LIMIT 30
  `);

  const [recentLogs] = await pool.query(`
    SELECT id, action, session_id, emp_id, actor, ip_address, note, created_at, LEFT(curr_hash, 12) AS short_hash
    FROM draw_logs
    ORDER BY id DESC
    LIMIT 25
  `);

  const kk_stock = await getKKStockSummary(pool);

  return {
    timestamp: new Date().toISOString(),
    settings: {
      poolFrozen: settings.poolFrozen,
      poolSnapshotHash: settings.poolSnapshotHash,
      randomSeed: settings.randomSeed,
      kkGiftMode: settings.kkGiftMode,
      blockKKFromBig: settings.blockKKFromBig
    },
    remoteStates: getAllRemoteStates(),
    empStats,
    sessionTotals,
    groupProgress,
    kk_stock,
    recentWinners,
    recentLogs
  };
}

async function broadcastRealtime(eventType, meta = {}) {
  if (!ioInstance) return;
  try {
    const snapshot = await getDashboardSnapshot();
    ioInstance.emit('realtime:update', { eventType, meta, snapshot });
  } catch (err) {
    console.error('Realtime broadcast error:', err.message);
  }
}

module.exports = {
  normalizeScreenId,
  setIO,
  registerStageSocket,
  unregisterStageSocket,
  getRemoteState,
  getAllRemoteStates,
  updateRemoteState,
  emitRemoteState,
  emitStageCommand,
  getKKStockSummary,
  getDashboardSnapshot,
  broadcastRealtime
};
