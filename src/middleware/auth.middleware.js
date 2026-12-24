const { verifySessionToken } = require('../services/security.service');

const ROLE_WEIGHT = { CLAIM: 1, MC: 2, ADMIN: 3 };

function attachUser(req, res, next) {
  const token = req.cookies?.ld_token;
  const session = verifySessionToken(token);
  req.user = session ? { role: session.role } : null;
  res.locals.user = req.user;
  next();
}

function requireRole(minRole, isApi = false) {
  return (req, res, next) => {
    const userRole = req.user?.role;
    if (!userRole || (ROLE_WEIGHT[userRole] || 0) < (ROLE_WEIGHT[minRole] || 99)) {
      if (isApi) {
        return res.status(401).json({ message: `Yêu cầu quyền ${minRole} để thực hiện thao tác này.` });
      }
      return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
    }
    next();
  };
}

function getClientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
}

module.exports = { attachUser, requireRole, getClientIp };
