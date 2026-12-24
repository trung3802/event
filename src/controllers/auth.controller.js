const pool = require('../config/db');
const { signSessionToken, appendAuditLog } = require('../services/security.service');
const { getClientIp } = require('../middleware/auth.middleware');

const PINS = () => ({
  ADMIN: process.env.ADMIN_PIN || 'admin2027',
  MC: process.env.MC_PIN || 'mc2027',
  CLAIM: process.env.CLAIM_PIN || 'claim2027'
});

exports.login = async (req, res) => {
  const role = String(req.body.role || 'ADMIN').toUpperCase();
  const pin = String(req.body.pin || '').trim();
  const validPin = PINS()[role];

  if (!validPin || pin !== validPin) {
    try {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        await appendAuditLog(conn, {
          action: 'AUTH_FAIL',
          actor: role,
          ip_address: getClientIp(req),
          note: `Sai mã PIN đăng nhập quyền ${role}`
        });
        await conn.commit();
      } finally {
        conn.release();
      }
    } catch {}
    return res.status(401).json({ message: 'Mã PIN không đúng!' });
  }

  const token = signSessionToken(role);
  res.cookie('ld_token', token, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 24 * 60 * 60 * 1000
  });

  const redirectMap = { ADMIN: '/admin', MC: '/draw', CLAIM: '/claim' };
  res.json({ role, redirect: req.body.next || redirectMap[role] || '/admin' });
};

exports.logout = (req, res) => {
  res.clearCookie('ld_token');
  res.redirect('/login');
};
