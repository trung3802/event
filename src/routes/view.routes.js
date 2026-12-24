const express = require('express');
const { requireRole } = require('../middleware/auth.middleware');
const { PRIZE_META, getSettings } = require('../config/draw.config');

const router = express.Router();

router.get('/', (req, res) => {
  if (!req.user) return res.redirect('/login');
  if (req.user.role === 'ADMIN') return res.redirect('/admin');
  if (req.user.role === 'MC') return res.redirect('/admin/remote');
  return res.redirect('/claim');
});

router.get('/login', (req, res) => {
  res.render('auth/login', { nextUrl: req.query.next || '' });
});

router.get('/logout', (req, res) => {
  res.clearCookie('ld_token');
  res.redirect('/login');
});

router.get('/admin', requireRole('ADMIN'), (req, res) => {
  res.render('admin/dashboard', { activePage: 'dashboard', settings: getSettings() });
});

router.get('/admin/tracking', requireRole('ADMIN'), (req, res) => {
  res.render('admin/tracking', { activePage: 'tracking', settings: getSettings(), prizeMeta: PRIZE_META });
});

router.get('/admin/remote', requireRole('MC'), (req, res) => {
  res.render('admin/remote', { activePage: 'remote', settings: getSettings(), prizeMeta: PRIZE_META });
});

router.get('/admin/upload', requireRole('ADMIN'), (req, res) => {
  res.render('admin/upload', { activePage: 'upload', settings: getSettings() });
});

router.get('/admin/sessions', requireRole('ADMIN'), (req, res) => {
  res.render('admin/sessions', { activePage: 'sessions', settings: getSettings() });
});

router.get('/admin/media', requireRole('ADMIN'), (req, res) => {
  res.render('admin/media', { activePage: 'media', settings: getSettings(), prizeMeta: PRIZE_META });
});

router.get('/draw', requireRole('MC'), (req, res) => {
  res.render('draw/stage', { activePage: 'draw', settings: getSettings(), prizeMeta: PRIZE_META });
});

router.get('/claim', requireRole('CLAIM'), (req, res) => {
  res.render('claim/index', { activePage: 'claim', settings: getSettings() });
});

module.exports = router;
