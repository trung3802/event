const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const authCtrl = require('../controllers/auth.controller');
const adminCtrl = require('../controllers/admin.controller');
const drawCtrl = require('../controllers/draw.controller');
const mediaCtrl = require('../controllers/media.controller');
const trackingCtrl = require('../controllers/tracking.controller');
const { requireRole } = require('../middleware/auth.middleware');

const router = express.Router();

const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }
});

const ALLOWED_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/svg+xml'
]);

const MIME_TO_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg'
};

const mediaStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.mkdirSync(mediaCtrl.UPLOAD_DIR, { recursive: true });
    cb(null, mediaCtrl.UPLOAD_DIR);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || MIME_TO_EXT[file.mimetype] || '.png';
    const prefix = String(req.params.slot || 'library').replace(/[^a-z0-9_]/gi, '').slice(0, 24) || 'asset';
    const rand = crypto.randomBytes(2).toString('hex');
    cb(null, `${prefix}_${Date.now()}_${rand}${ext}`);
  }
});

const mediaUpload = multer({
  storage: mediaStorage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_MIME.has(file.mimetype)) return cb(null, true);
    cb(new Error('Chỉ hỗ trợ ảnh tĩnh (PNG, JPG, WEBP, SVG) và tệp GIF động (.gif)!'));
  }
});

// Auth
router.post('/auth/login', authCtrl.login);
router.post('/auth/logout', authCtrl.logout);

// Security Alert tu client (Anti-DevTools)
router.post('/security/alert', adminCtrl.logSecurityAlert);

// Media Studio, Library & Custom Stage Stickers APIs
router.get('/media', mediaCtrl.getMediaConfig);
router.get('/admin/media-library', requireRole('ADMIN', true), mediaCtrl.listMediaLibrary);
router.post('/admin/media-library/upload', requireRole('ADMIN', true), (req, res, next) => {
  mediaUpload.array('files', 12)(req, res, (err) => {
    if (err) return res.status(400).json({ message: err.message });
    next();
  });
}, mediaCtrl.uploadLibraryFiles);
router.delete('/admin/media-library/:filename', requireRole('ADMIN', true), mediaCtrl.deleteLibraryFile);

router.post('/admin/media/upload/:slot', requireRole('ADMIN', true), (req, res, next) => {
  mediaUpload.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ message: err.message });
    next();
  });
}, mediaCtrl.uploadSlotMedia);
router.put('/admin/media/slot/:slot', requireRole('ADMIN', true), mediaCtrl.setSlotMediaUrl);
router.patch('/admin/media/slot/:slot/config', requireRole('ADMIN', true), mediaCtrl.updateSlotConfig);
router.delete('/admin/media/:slot', requireRole('ADMIN', true), mediaCtrl.resetSlotMedia);

router.post('/admin/media/stickers', requireRole('ADMIN', true), (req, res, next) => {
  mediaUpload.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ message: err.message });
    next();
  });
}, mediaCtrl.createCustomSticker);
router.patch('/admin/media/stickers/:id', requireRole('ADMIN', true), mediaCtrl.updateCustomSticker);
router.delete('/admin/media/stickers/:id', requireRole('ADMIN', true), mediaCtrl.deleteCustomSticker);

router.put('/admin/stage-ui', requireRole('ADMIN', true), mediaCtrl.updateStageUi);

// Tracking Overview & Full Employee List APIs
router.get('/admin/tracking/overview', requireRole('ADMIN', true), trackingCtrl.getTrackingOverview);
router.get('/admin/tracking/employees', requireRole('ADMIN', true), trackingCtrl.listTrackingEmployees);
router.get('/admin/tracking/export', requireRole('ADMIN', true), trackingCtrl.exportTrackingExcel);

// Remote Control Console APIs (Setup & Dieu khien vong quay LED tu xa)
router.get('/admin/remote/state', requireRole('MC', true), trackingCtrl.getRemoteControlState);
router.post('/admin/remote/command', requireRole('MC', true), trackingCtrl.sendRemoteCommand);

// Admin APIs
router.get('/admin/dashboard', requireRole('ADMIN', true), adminCtrl.getDashboardData);
router.get('/admin/template-excel', requireRole('ADMIN', true), adminCtrl.downloadTemplateExcel);
router.post('/admin/upload/preview', requireRole('ADMIN', true), excelUpload.single('file'), adminCtrl.previewUpload);
router.post('/admin/upload/confirm', requireRole('ADMIN', true), adminCtrl.confirmUpload);
router.post('/admin/freeze-pool', requireRole('ADMIN', true), adminCtrl.freezePool);
router.post('/admin/generate-sessions', requireRole('ADMIN', true), adminCtrl.generateSessions);
router.patch('/admin/sessions/:id', requireRole('ADMIN', true), adminCtrl.updateSession);
router.put('/admin/settings', requireRole('ADMIN', true), adminCtrl.updateSettings);
router.post('/admin/verify-integrity', requireRole('ADMIN', true), adminCtrl.runIntegrityCheck);
router.post('/employees/:empId/void', requireRole('ADMIN', true), drawCtrl.voidWinner);
router.get('/export/excel', requireRole('ADMIN', true), drawCtrl.exportExcel);

// Draw Stage APIs (MC hoac ADMIN)
router.get('/sessions', requireRole('MC', true), drawCtrl.listSessions);
router.get('/sessions/:id/winners', requireRole('MC', true), drawCtrl.getSessionWinners);
router.get('/sessions/:id/eligible-count', requireRole('MC', true), drawCtrl.getEligibleCount);
router.post('/sessions/:id/draw', requireRole('MC', true), drawCtrl.executeDraw);

// Claim Desk APIs (CLAIM, MC hoac ADMIN)
router.get('/claim/search', requireRole('CLAIM', true), drawCtrl.searchClaim);
router.post('/employees/:empId/claim', requireRole('CLAIM', true), drawCtrl.confirmClaim);

module.exports = router;
