const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const pool = require('../config/db');
const { DEFAULT_MEDIA, PRIZE_META, getSettings, saveSettings } = require('../config/draw.config');
const { appendAuditLog } = require('../services/security.service');
const { broadcastRealtime } = require('../services/realtime.service');
const { getClientIp } = require('../middleware/auth.middleware');

const ALLOWED_SLOTS = new Set(Object.keys(DEFAULT_MEDIA));
const PUBLIC_DIR = path.join(__dirname, '../../public');
const UPLOAD_DIR = path.join(PUBLIC_DIR, 'uploads/media');
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg)$/i;

const VALID_STICKER_POSITIONS = new Set([
  'top_left',
  'top_right',
  'bottom_left',
  'bottom_right',
  'wheel_left',
  'wheel_right',
  'banner_top',
  'custom_xy'
]);
const VALID_STICKER_ANIMS = new Set(['float', 'sway', 'pulse', 'spin', 'none']);

function isSafeImageUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/uploads/media/') || trimmed.startsWith('/images/')) {
    return !trimmed.includes('..');
  }
  return /^https?:\/\/[^\s"'<>]+$/i.test(trimmed);
}

async function logMediaAudit(req, note, payload) {
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();
    await appendAuditLog(conn, {
      action: 'CONFIG',
      actor: req.user?.role || 'ADMIN',
      ip_address: getClientIp(req),
      note,
      payload
    });
    await conn.commit();
  } catch {
    if (conn) try { await conn.rollback(); } catch { }
  } finally {
    if (conn) conn.release();
  }
}

async function broadcastMediaState(updated, extra = {}) {
  await broadcastRealtime('MEDIA_UPDATED', {
    ...extra,
    media: updated.media,
    mediaConfig: updated.mediaConfig || {},
    customStickers: updated.customStickers || [],
    stageUi: updated.stageUi
  });
}

function sanitizeSlotConfig(patch = {}, currentCfg = {}) {
  const numOr = (val, fb) => {
    const n = Number(val);
    return Number.isFinite(n) ? n : fb;
  };
  return {
    visible: patch.visible !== undefined
      ? Boolean(patch.visible === true || patch.visible === 'true')
      : (currentCfg.visible ?? true),
    scale: Math.round(Math.max(0.15, Math.min(3.5, numOr(patch.scale, currentCfg.scale ?? 1))) * 100) / 100,
    offsetX: Math.round(Math.max(-80, Math.min(80, numOr(patch.offsetX, currentCfg.offsetX ?? 0))) * 100) / 100,
    offsetY: Math.round(Math.max(-80, Math.min(80, numOr(patch.offsetY, currentCfg.offsetY ?? 0))) * 100) / 100,
    opacity: Math.round(Math.max(0.15, Math.min(1, numOr(patch.opacity, currentCfg.opacity ?? 1))) * 100) / 100
  };
}

function scanAssetFolder(relDir, sourceType) {
  const fullDir = path.join(PUBLIC_DIR, relDir);
  if (!fs.existsSync(fullDir)) return [];
  const entries = fs.readdirSync(fullDir, { withFileTypes: true });
  const out = [];
  for (const ent of entries) {
    if (!ent.isFile() || !IMAGE_EXT_RE.test(ent.name)) continue;
    const filePath = path.join(fullDir, ent.name);
    let stat;
    try { stat = fs.statSync(filePath); } catch { continue; }
    const url = `/${relDir.replace(/\\/g, '/')}/${ent.name}`;
    out.push({
      filename: ent.name,
      url,
      source: sourceType,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      isGif: ent.name.toLowerCase().endsWith('.gif'),
      isSvg: ent.name.toLowerCase().endsWith('.svg')
    });
  }
  return out;
}

function buildLibraryPayload(settings) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const uploaded = scanAssetFolder('uploads/media', 'uploaded').sort((a, b) => b.mtimeMs - a.mtimeMs);
  const builtins = [
    ...scanAssetFolder('images/stage', 'stage'),
    ...scanAssetFolder('images/defaults', 'defaults'),
    ...scanAssetFolder('images/decor', 'decor')
  ];

  const usageMap = {};
  Object.entries(settings.media || {}).forEach(([slot, url]) => {
    if (!url) return;
    if (!usageMap[url]) usageMap[url] = [];
    usageMap[url].push(`Slot: ${slot}`);
  });
  (settings.customStickers || []).forEach((st) => {
    if (!st?.url) return;
    if (!usageMap[st.url]) usageMap[st.url] = [];
    usageMap[st.url].push(`Sticker: ${st.label || st.id}`);
  });

  const enrich = (item) => ({ ...item, usedBy: usageMap[item.url] || [] });
  return {
    uploaded: uploaded.map(enrich),
    builtins: builtins.map(enrich)
  };
}

exports.getMediaConfig = (req, res) => {
  const settings = getSettings();
  res.json({
    media: settings.media,
    mediaConfig: settings.mediaConfig || {},
    customStickers: settings.customStickers || [],
    stageUi: settings.stageUi,
    prizeMeta: PRIZE_META,
    defaults: DEFAULT_MEDIA,
    library: buildLibraryPayload(settings)
  });
};

exports.listMediaLibrary = (req, res) => {
  const settings = getSettings();
  res.json({
    library: buildLibraryPayload(settings),
    media: settings.media,
    mediaConfig: settings.mediaConfig || {},
    customStickers: settings.customStickers || []
  });
};

exports.uploadLibraryFiles = async (req, res) => {
  const files = req.files || (req.file ? [req.file] : []);
  if (!files.length) {
    return res.status(400).json({ message: 'Vui lòng chọn ít nhất 1 tệp ảnh hoặc GIF để tải lên Kho ảnh.' });
  }

  const uploadedUrls = files.map((f) => `/uploads/media/${f.filename}`);
  await logMediaAudit(req, `Tải ${files.length} ảnh/GIF mới vào Kho thư viện ảnh`, { files: uploadedUrls });

  const settings = getSettings();
  res.json({
    message: `Đã tải ${files.length} ảnh/GIF vào Kho thư viện thành công!`,
    uploadedUrls,
    library: buildLibraryPayload(settings)
  });
};

exports.deleteLibraryFile = async (req, res) => {
  const safeName = path.basename(String(req.params.filename || '').trim());
  if (!safeName || !IMAGE_EXT_RE.test(safeName)) {
    return res.status(400).json({ message: 'Tên tệp ảnh không hợp lệ.' });
  }

  const fullPath = path.join(UPLOAD_DIR, safeName);
  const targetUrl = `/uploads/media/${safeName}`;
  if (fs.existsSync(fullPath)) {
    try { fs.unlinkSync(fullPath); } catch { }
  }

  // Neu file dang duoc gan o slot hoac sticker -> tra slot ve mac dinh & go sticker
  const current = getSettings();
  const mediaPatch = {};
  let changed = false;
  Object.entries(current.media || {}).forEach(([slot, url]) => {
    if (url === targetUrl) {
      mediaPatch[slot] = DEFAULT_MEDIA[slot] || '';
      changed = true;
    }
  });

  const nextStickers = (current.customStickers || []).filter((s) => s.url !== targetUrl);
  if (nextStickers.length !== (current.customStickers || []).length) changed = true;

  const updated = changed
    ? saveSettings({ media: mediaPatch, customStickers: nextStickers })
    : current;

  await logMediaAudit(req, `Xóa tệp "${safeName}" khỏi Kho thư viện ảnh`, { file: targetUrl });
  if (changed) await broadcastMediaState(updated);

  res.json({
    message: `Đã xóa "${safeName}" khỏi Kho thư viện ảnh.`,
    media: updated.media,
    customStickers: updated.customStickers,
    library: buildLibraryPayload(updated)
  });
};

exports.uploadSlotMedia = async (req, res) => {
  const slot = String(req.params.slot || '').trim();
  if (!ALLOWED_SLOTS.has(slot)) {
    if (req.file) try { fs.unlinkSync(req.file.path); } catch { }
    return res.status(400).json({ message: `Slot media không hợp lệ: ${slot}` });
  }
  if (!req.file) {
    return res.status(400).json({ message: 'Vui lòng chọn ảnh hoặc tệp GIF động để tải lên.' });
  }

  const publicUrl = `/uploads/media/${req.file.filename}`;
  const current = getSettings();
  const prevCfg = current.mediaConfig?.[slot] || {};
  const nextSlotCfg = sanitizeSlotConfig({ visible: true }, prevCfg);
  const updated = saveSettings({
    media: { [slot]: publicUrl },
    mediaConfig: { [slot]: nextSlotCfg }
  });

  await logMediaAudit(req, `Upload ảnh/GIF cho vị trí "${slot}" (${req.file.originalname})`, {
    slot,
    file: publicUrl,
    mime: req.file.mimetype,
    size: req.file.size
  });

  await broadcastMediaState(updated, { slot, url: publicUrl });
  res.json({
    message: `Đã cập nhật ảnh/GIF cho "${slot}" thành công!`,
    slot,
    url: publicUrl,
    media: updated.media,
    mediaConfig: updated.mediaConfig || {},
    library: buildLibraryPayload(updated)
  });
};

exports.setSlotMediaUrl = async (req, res) => {
  const slot = String(req.params.slot || '').trim();
  if (!ALLOWED_SLOTS.has(slot)) {
    return res.status(400).json({ message: `Slot media không hợp lệ: ${slot}` });
  }
  const rawUrl = String(req.body?.url ?? '').trim();
  if (rawUrl !== '' && !isSafeImageUrl(rawUrl)) {
    return res.status(400).json({ message: 'Đường dẫn ảnh không hợp lệ. Chỉ chấp nhận ảnh trong Kho hoặc URL http(s).' });
  }

  const current = getSettings();
  const prevCfg = current.mediaConfig?.[slot] || {};
  const nextSlotCfg = rawUrl !== '' ? sanitizeSlotConfig({ visible: true }, prevCfg) : sanitizeSlotConfig({}, prevCfg);

  const updated = saveSettings({
    media: { [slot]: rawUrl },
    mediaConfig: { [slot]: nextSlotCfg }
  });
  await logMediaAudit(
    req,
    rawUrl === '' ? `Để trống không dùng ảnh cho vị trí "${slot}"` : `Gán ảnh từ Kho/URL cho vị trí "${slot}"`,
    { slot, url: rawUrl }
  );
  await broadcastMediaState(updated, { slot, url: rawUrl });

  res.json({
    message: rawUrl === ''
      ? 'Đã để trống vị trí ảnh (không hiển thị ảnh) trên màn LED!'
      : `Đã áp dụng ảnh cho "${slot}" lên màn LED!`,
    slot,
    url: rawUrl,
    media: updated.media,
    mediaConfig: updated.mediaConfig || {},
    library: buildLibraryPayload(updated)
  });
};

exports.resetSlotMedia = async (req, res) => {
  const slot = String(req.params.slot || '').trim();
  if (!ALLOWED_SLOTS.has(slot)) return res.status(400).json({ message: 'Slot media không hợp lệ' });

  const qPreset = typeof req.query.preset === 'string' ? req.query.preset.trim() : '';
  const presetUrl = qPreset && isSafeImageUrl(qPreset) ? qPreset : DEFAULT_MEDIA[slot];
  const resetTransform = req.query.resetTransform === '1';

  const current = getSettings();
  const prevCfg = current.mediaConfig?.[slot] || {};
  const nextSlotCfg = resetTransform
    ? { visible: true, scale: 1, offsetX: 0, offsetY: 0, opacity: 1 }
    : sanitizeSlotConfig({ visible: true }, prevCfg);

  const updated = saveSettings({
    media: { [slot]: presetUrl },
    mediaConfig: { [slot]: nextSlotCfg }
  });
  await logMediaAudit(req, `Đặt lại ảnh mặc định/preset cho "${slot}"`, { slot, url: presetUrl });
  await broadcastMediaState(updated, { slot, url: presetUrl });

  res.json({
    message: 'Đã cập nhật ảnh mặc định & đồng bộ LED!',
    slot,
    url: presetUrl,
    media: updated.media,
    mediaConfig: updated.mediaConfig || {},
    library: buildLibraryPayload(updated)
  });
};

exports.updateSlotConfig = async (req, res) => {
  const slot = String(req.params.slot || '').trim();
  if (!ALLOWED_SLOTS.has(slot)) {
    return res.status(400).json({ message: `Slot media không hợp lệ: ${slot}` });
  }

  const body = req.body || {};
  const current = getSettings();
  const prevCfg = current.mediaConfig?.[slot] || {};
  const nextCfg = body.resetTransform
    ? {
        visible: body.visible !== undefined ? Boolean(body.visible === true || body.visible === 'true') : (prevCfg.visible ?? true),
        scale: 1,
        offsetX: 0,
        offsetY: 0,
        opacity: 1
      }
    : sanitizeSlotConfig(body, prevCfg);

  const updated = saveSettings({ mediaConfig: { [slot]: nextCfg } });
  await broadcastMediaState(updated, { slot, slotConfig: nextCfg });

  res.json({
    message: 'Đã đồng bộ hiển thị & căn chỉnh vị trí ảnh lên màn LED!',
    slot,
    config: nextCfg,
    mediaConfig: updated.mediaConfig || {}
  });
};

// ==================== CUSTOM STAGE STICKERS (UNLIMITED EXTRA IMAGES ON LED) ====================
function sanitizeStickerInput(body = {}, fallback = {}) {
  const position = VALID_STICKER_POSITIONS.has(body.position) ? body.position : (fallback.position || 'bottom_left');
  const animation = VALID_STICKER_ANIMS.has(body.animation) ? body.animation : (fallback.animation || 'float');
  return {
    id: fallback.id || `stk_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    label: typeof body.label === 'string' ? (body.label.trim().slice(0, 60) || 'Ảnh trang trí Tết') : (fallback.label || 'Ảnh trang trí Tết'),
    url: typeof body.url === 'string' && isSafeImageUrl(body.url) ? body.url.trim() : (fallback.url || ''),
    position,
    x: Math.round(Math.max(-20, Math.min(120, Number(body.x ?? fallback.x ?? 50))) * 100) / 100,
    y: Math.round(Math.max(-20, Math.min(120, Number(body.y ?? fallback.y ?? 45))) * 100) / 100,
    widthRem: Math.round(Math.max(2, Math.min(65, Number(body.widthRem ?? fallback.widthRem ?? 10))) * 100) / 100,
    opacity: Math.round(Math.max(0.15, Math.min(1, Number(body.opacity ?? fallback.opacity ?? 1))) * 100) / 100,
    animation,
    layer: body.layer === 'behind' ? 'behind' : (body.layer === 'front' ? 'front' : (fallback.layer || 'front')),
    visible: body.visible !== undefined ? Boolean(body.visible === true || body.visible === 'true') : (fallback.visible ?? true)
  };
}

exports.createCustomSticker = async (req, res) => {
  const current = getSettings();
  const list = [...(current.customStickers || [])];
  if (list.length >= 40) {
    if (req.file) try { fs.unlinkSync(req.file.path); } catch { }
    return res.status(400).json({ message: 'Tối đa 40 ảnh trang trí bổ sung trên sân khấu để đảm bảo hiệu năng 60FPS.' });
  }

  const uploadedUrl = req.file ? `/uploads/media/${req.file.filename}` : '';
  const sticker = sanitizeStickerInput({
    ...req.body,
    url: uploadedUrl || req.body?.url
  });

  if (!sticker.url) {
    return res.status(400).json({ message: 'Vui lòng tải tệp ảnh/GIF hoặc chọn 1 ảnh từ Kho thư viện.' });
  }

  list.push(sticker);
  const updated = saveSettings({ customStickers: list });
  await logMediaAudit(req, `Thêm ảnh trang trí bổ sung lên sân khấu: "${sticker.label}"`, sticker);
  await broadcastMediaState(updated);

  res.json({
    message: `Đã thêm "${sticker.label}" lên màn hình sân khấu LED!`,
    sticker,
    customStickers: updated.customStickers,
    library: buildLibraryPayload(updated)
  });
};

exports.updateCustomSticker = async (req, res) => {
  const id = String(req.params.id || '').trim();
  const current = getSettings();
  const list = [...(current.customStickers || [])];
  const idx = list.findIndex((s) => s.id === id);
  if (idx === -1) return res.status(404).json({ message: 'Không tìm thấy ảnh trang trí này.' });

  list[idx] = sanitizeStickerInput(req.body || {}, list[idx]);
  const updated = saveSettings({ customStickers: list });
  await broadcastMediaState(updated);

  res.json({
    message: 'Đã cập nhật vị trí & hiệu ứng ảnh trên màn LED!',
    sticker: list[idx],
    customStickers: updated.customStickers
  });
};

exports.deleteCustomSticker = async (req, res) => {
  const id = String(req.params.id || '').trim();
  const current = getSettings();
  const list = (current.customStickers || []).filter((s) => s.id !== id);
  const updated = saveSettings({ customStickers: list });

  await logMediaAudit(req, `Gỡ ảnh trang trí bổ sung (${id}) khỏi sân khấu LED`, { id });
  await broadcastMediaState(updated);

  res.json({
    message: 'Đã gỡ ảnh trang trí khỏi sân khấu LED.',
    customStickers: updated.customStickers,
    library: buildLibraryPayload(updated)
  });
};

exports.updateStageUi = async (req, res) => {
  const body = req.body || {};
  const patch = {};
  if (['default', 'image'].includes(body.bannerMode)) patch.bannerMode = body.bannerMode;
  if (typeof body.titleTop === 'string') patch.titleTop = body.titleTop.trim() || 'Xuân rộn ràng';
  if (typeof body.titleMain === 'string') patch.titleMain = body.titleMain.trim() || 'LỘC NGẬP TRÀN';
  if (typeof body.titleSub === 'string') patch.titleSub = body.titleSub.trim() || 'Bốc thăm may mắn';
  if (body.autoAdvanceMajor !== undefined) patch.autoAdvanceMajor = Boolean(body.autoAdvanceMajor);
  if (body.autoAdvanceDelaySec !== undefined) patch.autoAdvanceDelaySec = Math.max(2, Math.min(20, Number(body.autoAdvanceDelaySec) || 5));
  if (body.majorSpinMs !== undefined) patch.majorSpinMs = Math.max(2500, Math.min(15000, Number(body.majorSpinMs) || 6000));
  if (body.kkSpinMs !== undefined) patch.kkSpinMs = Math.max(1800, Math.min(12000, Number(body.kkSpinMs) || 4200));
  if (body.kkChestRevealDelayMs !== undefined) patch.kkChestRevealDelayMs = Math.max(220, Math.min(2000, Number(body.kkChestRevealDelayMs) || 680));
  if (body.enableFireworks !== undefined) patch.enableFireworks = Boolean(body.enableFireworks);
  if (body.enablePetals !== undefined) patch.enablePetals = Boolean(body.enablePetals);
  if (body.enableSound !== undefined) patch.enableSound = Boolean(body.enableSound);
  if (body.enableFloatingDecor !== undefined) patch.enableFloatingDecor = Boolean(body.enableFloatingDecor);
  if (body.wheelShowPrizeIcons !== undefined) patch.wheelShowPrizeIcons = Boolean(body.wheelShowPrizeIcons);
  if (['none', 'gold_circle'].includes(body.mascotFrame)) patch.mascotFrame = body.mascotFrame;
  if (['scroll_2col', 'cards_2x5'].includes(body.kkLayout)) patch.kkLayout = body.kkLayout;
  if (body.kkShowGiftThumb !== undefined) patch.kkShowGiftThumb = Boolean(body.kkShowGiftThumb);
  if (body.showStageSessionBadge !== undefined) patch.showStageSessionBadge = Boolean(body.showStageSessionBadge);

  const updated = saveSettings({ stageUi: patch });
  await logMediaAudit(req, 'Cập nhật cấu hình giao diện Tết & hiệu ứng sân khấu LED', patch);
  await broadcastMediaState(updated);

  res.json({ message: 'Đã lưu & đồng bộ giao diện Tết lên toàn bộ màn LED!', stageUi: updated.stageUi });
};

exports.UPLOAD_DIR = UPLOAD_DIR;
