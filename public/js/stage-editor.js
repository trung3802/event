/**
 * DIRECT INTERACTIVE LED STAGE VISUAL EDITOR (/draw)
 * - Locked by default during live Gala show (zero accidental clicks/drags).
 * - When unlocked ("Chế độ Thiết kế LED"):
 *   + Click & drag ANY stage image or custom sticker directly on the 16:9 LED screen.
 *   + Drag 4 corner handles OR scroll Mouse Wheel to resize proportionally at 60FPS.
 *   + Drop image files from computer, paste Ctrl+V, upload, or pick from Media Library directly onto LED.
 *   + Toggle Show/Hide, Clear Empty, Reset Transform, Layer Front/Back, or Delete Stickers on the spot.
 */
(() => {
  const canDesign = document.body?.dataset?.canDesign === '1';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (min, max, v) => Math.max(min, Math.min(max, v));
  const round2 = (n) => Math.round(Number(n) * 100) / 100;

  const SLOT_META = [
    { key: 'company_logo',       label: 'Logo Công Ty (Đỉnh màn)' },
    { key: 'title_banner',       label: 'Ảnh Biển Hiệu Chính' },
    { key: 'mascot',             label: 'Linh Vật Tết' },
    { key: 'decor_top_left',     label: 'Hoa Mai & Đèn Lồng Trên Trái' },
    { key: 'decor_top_right',    label: 'Hoa Mai & Đèn Lồng Trên Phải' },
    { key: 'decor_bottom_left',  label: 'Mây Vàng Góc Dưới Trái' },
    { key: 'decor_bottom_right', label: 'Mây Vàng Góc Dưới Phải' },
    { key: 'banner_cloud',       label: 'Mây Vàng Hai Bên Biển Hiệu' },
    { key: 'wheel_halo',         label: 'Hào Quang Trống Đồng' },
    { key: 'prize_1',            label: 'Ảnh Giải ĐẠI CÁT' },
    { key: 'prize_2',            label: 'Ảnh Giải PHÚC' },
    { key: 'prize_3',            label: 'Ảnh Giải LỘC' },
    { key: 'prize_4_group',      label: 'Ảnh Giải THỌ (Combo)' },
    { key: 'gift_noodle',        label: 'Ảnh Thùng Mỳ Hảo Hảo' },
    { key: 'gift_rice',          label: 'Ảnh Túi Gạo 5kg' },
    { key: 'stage_bg',           label: 'Nền Sân Khấu 16:9 Toàn Cảnh' }
  ];
  const SLOT_NAME_MAP = Object.fromEntries(SLOT_META.map((s) => [s.key, s.label]));

  let isEditMode = false;
  let selectedTarget = null; // { kind: 'slot', slot: string } | { kind: 'sticker', id: string }
  let hoveredTarget = null;
  let activeDrag = null;     // { mode: 'move' | 'resize', ... }
  let dockTop = false;
  let replaceTargetSlot = null;
  let libraryCache = null;
  let rafBoxLoopId = null;
  const saveTimers = {};

  function bridge() {
    return window.TetStageBridge;
  }

  function toast(msg, ms = 2800) {
    bridge()?.showToast?.(msg, ms);
  }

  function getRootRemPx() {
    return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  }

  function getSlotCfg(slot) {
    const st = bridge()?.getState?.() || {};
    const c = st.mediaConfig?.[slot] || {};
    return {
      visible: c.visible !== false,
      scale: Number.isFinite(Number(c.scale)) ? Number(c.scale) : 1,
      offsetX: Number.isFinite(Number(c.offsetX)) ? Number(c.offsetX) : 0,
      offsetY: Number.isFinite(Number(c.offsetY)) ? Number(c.offsetY) : 0,
      opacity: Number.isFinite(Number(c.opacity)) ? Number(c.opacity) : 1
    };
  }

  function getStickerById(id) {
    const list = bridge()?.getState?.()?.customStickers || [];
    return list.find((s) => s.id === id) || null;
  }

  function isRectVisible(el) {
    if (!el || el.classList.contains('slot-is-hidden') || el.classList.contains('hidden')) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 4 && r.height > 4;
  }

  // Resolve primary visible DOM element for a target (slot or sticker)
  function resolveTargetElement(target) {
    if (!target) return null;
    if (target.kind === 'sticker') {
      const sel = `[data-sticker-id="${CSS.escape ? CSS.escape(target.id) : target.id}"]`;
      const el = document.querySelector(sel);
      return isRectVisible(el) ? el : null;
    }
    const slot = target.slot;
    if (slot === 'company_logo') {
      const el = $('stageTopLogoDock');
      return isRectVisible(el) ? el : null;
    }
    if (slot === 'mascot') {
      const el = $('mascotStageAnchor');
      return isRectVisible(el) ? el : null;
    }
    if (slot === 'stage_bg') {
      const el = $('customBgLayer');
      return isRectVisible(el) ? el : null;
    }
    const candidates = Array.from(document.querySelectorAll(`[data-media="${slot}"]`));
    for (const el of candidates) {
      if (isRectVisible(el)) return el;
    }
    return null;
  }

  // Ordered front-to-back hit-testing list of interactive items on screen
  function getInteractiveList() {
    const list = [];

    // 1. Front Custom Stickers
    document.querySelectorAll('#customStickersFrontLayer [data-sticker-id]').forEach((el) => {
      if (!isRectVisible(el)) return;
      const id = el.dataset.stickerId;
      const st = getStickerById(id);
      list.push({ kind: 'sticker', id, label: `✨ ${st?.label || 'Sticker'}`, el });
    });

    // 2. Top Logo Dock & Mascot
    if (isRectVisible($('stageTopLogoDock'))) {
      list.push({ kind: 'slot', slot: 'company_logo', label: `🎯 ${SLOT_NAME_MAP.company_logo}`, el: $('stageTopLogoDock') });
    }
    if (isRectVisible($('mascotStageAnchor'))) {
      list.push({ kind: 'slot', slot: 'mascot', label: `🎯 ${SLOT_NAME_MAP.mascot}`, el: $('mascotStageAnchor') });
    }

    // 3. Banner, Banner Clouds & Visible Prize Images
    const fgSlots = ['title_banner', 'banner_cloud', 'prize_1', 'prize_2', 'prize_3', 'prize_4_group'];
    fgSlots.forEach((slot) => {
      document.querySelectorAll(`[data-media="${slot}"]`).forEach((el) => {
        if (isRectVisible(el)) {
          list.push({ kind: 'slot', slot, label: `🎯 ${SLOT_NAME_MAP[slot]}`, el });
        }
      });
    });

    // 4. Corner Blossoms & Bottom Clouds
    ['decor_top_left', 'decor_top_right', 'decor_bottom_left', 'decor_bottom_right'].forEach((slot) => {
      const el = document.querySelector(`[data-media="${slot}"]`);
      if (isRectVisible(el)) {
        list.push({ kind: 'slot', slot, label: `🎯 ${SLOT_NAME_MAP[slot]}`, el });
      }
    });

    // 5. Behind-layer Custom Stickers
    document.querySelectorAll('#customStickersBackLayer [data-sticker-id]').forEach((el) => {
      if (!isRectVisible(el)) return;
      const id = el.dataset.stickerId;
      const st = getStickerById(id);
      list.push({ kind: 'sticker', id, label: `🌌 ${st?.label || 'Sticker nền'}`, el });
    });

    // 6. Wheel Halo (outer ring behind wheel — avoid stealing clicks on wheel inner center)
    const haloEl = document.querySelector('[data-media="wheel_halo"]');
    if (isRectVisible(haloEl)) {
      list.push({ kind: 'slot', slot: 'wheel_halo', label: `🎯 ${SLOT_NAME_MAP.wheel_halo}`, el: haloEl, ringOnly: true });
    }

    return list;
  }

  function hitTestAt(clientX, clientY) {
    const items = getInteractiveList();
    for (const item of items) {
      const r = item.el.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        if (item.ringOnly) {
          const centerMachine = $('slotMachineFrame');
          if (centerMachine && isRectVisible(centerMachine)) {
            const mr = centerMachine.getBoundingClientRect();
            if (clientX >= mr.left && clientX <= mr.right && clientY >= mr.top && clientY <= mr.bottom) {
              continue;
            }
          }
        }
        return item;
      }
    }
    return null;
  }

  function isSameTarget(a, b) {
    if (!a || !b || a.kind !== b.kind) return false;
    return a.kind === 'sticker' ? a.id === b.id : a.slot === b.slot;
  }

  function isEditorUiEvent(e) {
    return Boolean(
      e.target.closest('#ledDesignToolbar') ||
      e.target.closest('#ledSlotsPopover') ||
      e.target.closest('#ledLibraryDrawer') ||
      e.target.closest('#ledQuickHud') ||
      e.target.closest('#mcDock') ||
      e.target.closest('#ledSelQuickActions')
    );
  }

  // ==================== API PERSISTENCE (NO SERVER RESTART!) ====================
  async function persistSlotConfig(slot, cfg) {
    try {
      const res = await fetch(`/api/admin/media/slot/${encodeURIComponent(slot)}/config`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg)
      });
      const data = await res.json();
      if (!res.ok) toast('⚠ ' + (data.message || 'Lỗi lưu vị trí'), 3000);
    } catch {}
  }

  async function persistStickerPatch(id, patch) {
    try {
      const res = await fetch(`/api/admin/media/stickers/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      const data = await res.json();
      if (!res.ok) toast('⚠ ' + (data.message || 'Lỗi lưu Sticker'), 3000);
    } catch {}
  }

  function debouncedSave(key, fn, delay = 220) {
    clearTimeout(saveTimers[key]);
    saveTimers[key] = setTimeout(fn, delay);
  }

  // ==================== SELECTION & HOVER OVERLAY BOXES ====================
  function formatTargetBadge(target) {
    if (!target) return '';
    if (target.kind === 'sticker') {
      const s = getStickerById(target.id);
      if (!s) return 'Sticker';
      return `✨ ${s.label || 'Sticker'} • Cỡ ${round2(s.widthRem || 10)} rem`;
    }
    const cfg = getSlotCfg(target.slot);
    const name = SLOT_NAME_MAP[target.slot] || target.slot;
    return `🎯 ${name} • ${Math.round(cfg.scale * 100)}% (X:${cfg.offsetX > 0 ? '+' : ''}${round2(cfg.offsetX)}, Y:${cfg.offsetY > 0 ? '+' : ''}${round2(cfg.offsetY)})`;
  }

  function renderQuickActionsHtml(target) {
    if (!target) return '';
    if (target.kind === 'sticker') {
      const s = getStickerById(target.id);
      const isFront = (s?.layer || 'front') === 'front';
      return `
        <button type="button" class="led-sel-qbtn" data-qact="zoom-out" title="Thu nhỏ (hoặc lăn chuột xuống)">−</button>
        <button type="button" class="led-sel-qbtn" data-qact="zoom-in" title="Phóng to (hoặc lăn chuột lên)">+</button>
        <button type="button" class="led-sel-qbtn" data-qact="toggle-layer" title="Đổi lớp Nổi phía trước / Nằm phía sau">${isFront ? '🌟 Nổi trước' : '🌌 Nằm sau'}</button>
        <button type="button" class="led-sel-qbtn" data-qact="cycle-anim" title="Đổi hiệu ứng chuyển động">🎐 Hiệu ứng</button>
        <button type="button" class="led-sel-qbtn danger" data-qact="delete-sticker" title="Gỡ ảnh phụ này khỏi màn LED">🗑️ Xóa</button>
      `;
    }
    return `
      <button type="button" class="led-sel-qbtn" data-qact="zoom-out" title="Thu nhỏ 8% (hoặc lăn chuột)">−</button>
      <button type="button" class="led-sel-qbtn" data-qact="zoom-in" title="Phóng to 8% (hoặc lăn chuột)">+</button>
      <button type="button" class="led-sel-qbtn" data-qact="replace-slot" title="Tải ảnh khác thay vào vị trí này">🔄 Đổi ảnh</button>
      <button type="button" class="led-sel-qbtn" data-qact="reset-slot-pos" title="Đặt lại cỡ 100% & vị trí gốc">↺ Gốc</button>
      <button type="button" class="led-sel-qbtn" data-qact="hide-slot" title="Tạm ẩn hình này khỏi màn LED">🙈 Ẩn</button>
      <button type="button" class="led-sel-qbtn danger" data-qact="empty-slot" title="Để trống (không để ảnh gì)">🚫 Trống</button>
    `;
  }

  function selectTarget(target) {
    selectedTarget = target;
    const box = $('ledEditSelectionBox');
    const qBar = $('ledSelQuickActions');
    if (!box || !qBar) return;

    if (!isEditMode || !selectedTarget) {
      box.classList.add('hidden');
      updateLibSubHint();
      return;
    }

    const el = resolveTargetElement(selectedTarget);
    if (!el) {
      selectedTarget = null;
      box.classList.add('hidden');
      updateLibSubHint();
      return;
    }

    qBar.innerHTML = renderQuickActionsHtml(selectedTarget);
    box.classList.remove('hidden');
    syncOverlayBoxes();
    updateLibSubHint();
    if (!$('ledSlotsPopover')?.classList.contains('hidden')) renderSlotsPopoverList();
  }

  function syncOverlayBoxes() {
    const hoverBox = $('ledEditHoverBox');
    const selBox = $('ledEditSelectionBox');
    if (!isEditMode) {
      hoverBox?.classList.add('hidden');
      selBox?.classList.add('hidden');
      return;
    }

    if (hoveredTarget && !isSameTarget(hoveredTarget, selectedTarget) && !activeDrag) {
      const hEl = hoveredTarget.el || resolveTargetElement(hoveredTarget);
      if (hEl && isRectVisible(hEl)) {
        const r = hEl.getBoundingClientRect();
        hoverBox.style.left = `${Math.round(r.left - 4)}px`;
        hoverBox.style.top = `${Math.round(r.top - 4)}px`;
        hoverBox.style.width = `${Math.round(r.width + 8)}px`;
        hoverBox.style.height = `${Math.round(r.height + 8)}px`;
        $('ledEditHoverTag').textContent = hoveredTarget.label || '';
        hoverBox.classList.remove('hidden');
      } else {
        hoverBox.classList.add('hidden');
      }
    } else {
      hoverBox?.classList.add('hidden');
    }

    if (selectedTarget) {
      const sEl = resolveTargetElement(selectedTarget);
      if (sEl) {
        const r = sEl.getBoundingClientRect();
        const pad = selectedTarget.slot === 'stage_bg' ? -14 : 6;
        selBox.style.left = `${Math.round(r.left - pad)}px`;
        selBox.style.top = `${Math.round(r.top - pad)}px`;
        selBox.style.width = `${Math.round(r.width + pad * 2)}px`;
        selBox.style.height = `${Math.round(r.height + pad * 2)}px`;
        $('ledSelBadge').textContent = formatTargetBadge(selectedTarget);
        const qBar = $('ledSelQuickActions');
        if (qBar) {
          qBar.classList.toggle('flip-top', r.bottom > window.innerHeight - 95);
        }
        selBox.classList.remove('hidden');
      } else {
        selBox.classList.add('hidden');
      }
    }
  }

  function startOverlayTrackingLoop() {
    if (rafBoxLoopId) cancelAnimationFrame(rafBoxLoopId);
    const tick = () => {
      if (!isEditMode) {
        rafBoxLoopId = null;
        return;
      }
      syncOverlayBoxes();
      rafBoxLoopId = requestAnimationFrame(tick);
    };
    rafBoxLoopId = requestAnimationFrame(tick);
  }

  // ==================== LOCK / UNLOCK DESIGN MODE ====================
  function setEditMode(nextOpen) {
    if (!canDesign) return;
    if (nextOpen && bridge()?.getState?.()?.isBusy) {
      toast('⏳ Đang trong lượt quay thưởng — vui lòng chờ quay xong rồi mở Thiết kế!', 3000);
      return;
    }
    isEditMode = Boolean(nextOpen);
    document.body.classList.toggle('led-design-mode-active', isEditMode);
    $('ledDesignToolbar')?.classList.toggle('hidden', !isEditMode);

    const hudBtn = $('btnHudDesignMode');
    if (hudBtn) {
      hudBtn.textContent = isEditMode ? '🔒 Khóa LED' : '🛠️ Thiết kế LED';
    }

    if (isEditMode) {
      const vm = bridge()?.getState?.()?.viewMode || 'wheel';
      const swBtn = $('btnLedSwitchStageView');
      if (swBtn) swBtn.innerHTML = vm === 'overview' ? '<span>🎡 Sang Vòng Quay</span>' : '<span>🏆 Sang Cơ Cấu Giải</span>';
      startOverlayTrackingLoop();
      toast('🛠️ Đã MỞ Chế độ Thiết kế LED: Bấm vào hình bất kỳ để kéo thả, kéo 4 góc hoặc lăn chuột để chỉnh to nhỏ!', 4200);
    } else {
      activeDrag = null;
      hoveredTarget = null;
      selectedTarget = null;
      $('ledEditHoverBox')?.classList.add('hidden');
      $('ledEditSelectionBox')?.classList.add('hidden');
      $('ledSlotsPopover')?.classList.add('hidden');
      $('ledLibraryDrawer')?.classList.add('hidden');
      $('ledDropFileOverlay')?.classList.add('hidden');
    }
  }

  // ==================== POINTER DRAG & 4-CORNER RESIZE ====================
  function beginDragOperation(e, mode, target) {
    const el = resolveTargetElement(target);
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = el.getBoundingClientRect();
    const center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };

    if (target.kind === 'sticker') {
      const s = getStickerById(target.id);
      if (!s) return;
      const vw = window.innerWidth || 1;
      const vh = window.innerHeight || 1;
      // Seamless conversion from any preset position to exact screen-matched custom_xy!
      const startX = s.position === 'custom_xy'
        ? Number(s.x ?? 50)
        : round2(((rect.left + rect.width / 2) / vw) * 100);
      const startY = s.position === 'custom_xy'
        ? Number(s.y ?? 50)
        : round2((rect.top / vh) * 100);
      const startWidthRem = Number(s.widthRem || 10);

      if (s.position !== 'custom_xy') {
        bridge().updateStickerLocal(s.id, { position: 'custom_xy', x: startX, y: startY });
      }

      activeDrag = {
        mode,
        target,
        startClientX: e.clientX,
        startClientY: e.clientY,
        center,
        startDist: Math.max(20, Math.hypot(e.clientX - center.x, e.clientY - center.y)),
        startRectHeight: rect.height,
        startX,
        startY,
        startWidthRem,
        moved: false
      };
    } else {
      const startCfg = getSlotCfg(target.slot);
      activeDrag = {
        mode,
        target,
        startClientX: e.clientX,
        startClientY: e.clientY,
        center,
        startDist: Math.max(20, Math.hypot(e.clientX - center.x, e.clientY - center.y)),
        startCfg,
        moved: false
      };
    }
  }

  window.addEventListener('pointerdown', (e) => {
    if (!isEditMode || e.button !== 0) return;
    if (isEditorUiEvent(e)) return;

    // 1. Check if grabbing one of the 4 resize handles on #ledEditSelectionBox
    const handleEl = e.target.closest('[data-resize-dir]');
    if (handleEl && selectedTarget) {
      beginDragOperation(e, 'resize', selectedTarget);
      return;
    }

    // 2. Check if clicking inside the currently selected box to move it
    if (e.target.closest('#ledEditSelectionBox') && selectedTarget) {
      // Allow clicking through to a smaller foreground item inside a large selected item (like halo/bg)
      if (selectedTarget.slot === 'stage_bg' || selectedTarget.slot === 'wheel_halo') {
        const fgHit = hitTestAt(e.clientX, e.clientY);
        if (fgHit && !isSameTarget(fgHit, selectedTarget)) {
          selectTarget(fgHit);
          beginDragOperation(e, 'move', fgHit);
          return;
        }
      }
      beginDragOperation(e, 'move', selectedTarget);
      return;
    }

    // 3. Geometric hit-test across all visible stage images & stickers
    const hit = hitTestAt(e.clientX, e.clientY);
    if (hit) {
      selectTarget({ kind: hit.kind, slot: hit.slot, id: hit.id });
      beginDragOperation(e, 'move', selectedTarget);
    } else {
      selectTarget(null);
    }
  }, true);

  window.addEventListener('pointermove', (e) => {
    if (!isEditMode) return;

    if (!activeDrag) {
      if (isEditorUiEvent(e) || e.target.closest('#ledEditSelectionBox')) {
        hoveredTarget = null;
        return;
      }
      hoveredTarget = hitTestAt(e.clientX, e.clientY);
      return;
    }

    e.preventDefault();
    const dx = e.clientX - activeDrag.startClientX;
    const dy = e.clientY - activeDrag.startClientY;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) activeDrag.moved = true;

    const t = activeDrag.target;
    if (t.kind === 'sticker') {
      const vw = window.innerWidth || 1;
      const vh = window.innerHeight || 1;
      if (activeDrag.mode === 'move') {
        const nextX = clamp(-20, 120, round2(activeDrag.startX + (dx / vw) * 100));
        const nextY = clamp(-20, 120, round2(activeDrag.startY + (dy / vh) * 100));
        bridge().updateStickerLocal(t.id, { position: 'custom_xy', x: nextX, y: nextY });
      } else {
        const currDist = Math.max(10, Math.hypot(e.clientX - activeDrag.center.x, e.clientY - activeDrag.center.y));
        const ratio = currDist / activeDrag.startDist;
        const nextWidthRem = clamp(2, 65, round2(activeDrag.startWidthRem * ratio));
        const appliedRatio = nextWidthRem / activeDrag.startWidthRem;
        const deltaH = activeDrag.startRectHeight * (appliedRatio - 1);
        const nextY = clamp(-20, 120, round2(activeDrag.startY - (deltaH / 2 / vh) * 100));
        bridge().updateStickerLocal(t.id, { position: 'custom_xy', widthRem: nextWidthRem, y: nextY });
      }
    } else {
      if (activeDrag.mode === 'move') {
        const remPx = getRootRemPx();
        const nextOffsetX = clamp(-80, 80, round2(activeDrag.startCfg.offsetX + dx / remPx));
        const nextOffsetY = clamp(-80, 80, round2(activeDrag.startCfg.offsetY + dy / remPx));
        bridge().updateSlotLocal(t.slot, { ...activeDrag.startCfg, offsetX: nextOffsetX, offsetY: nextOffsetY });
      } else {
        const currDist = Math.max(10, Math.hypot(e.clientX - activeDrag.center.x, e.clientY - activeDrag.center.y));
        const ratio = currDist / activeDrag.startDist;
        const nextScale = clamp(0.15, 3.5, round2(activeDrag.startCfg.scale * ratio));
        bridge().updateSlotLocal(t.slot, { ...activeDrag.startCfg, scale: nextScale });
      }
    }
    syncOverlayBoxes();
  }, { passive: false });

  window.addEventListener('pointerup', () => {
    if (!activeDrag) return;
    const finished = activeDrag;
    activeDrag = null;
    if (!finished.moved) return;

    const t = finished.target;
    if (t.kind === 'sticker') {
      const s = getStickerById(t.id);
      if (s) {
        persistStickerPatch(t.id, {
          position: 'custom_xy',
          x: s.x,
          y: s.y,
          widthRem: s.widthRem
        });
      }
    } else {
      const cfg = getSlotCfg(t.slot);
      persistSlotConfig(t.slot, cfg);
    }
  });

  // Mouse Wheel Zoom on Selected Item
  window.addEventListener('wheel', (e) => {
    if (!isEditMode || !selectedTarget) return;
    if (isEditorUiEvent(e)) return;
    const onSelBox = e.target.closest('#ledEditSelectionBox');
    const hit = hitTestAt(e.clientX, e.clientY);
    if (!onSelBox && !isSameTarget(hit, selectedTarget)) return;

    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.06 : 0.94;
    scaleSelectedByFactor(factor);
  }, { passive: false });

  function scaleSelectedByFactor(factor) {
    if (!selectedTarget) return;
    if (selectedTarget.kind === 'sticker') {
      const s = getStickerById(selectedTarget.id);
      if (!s) return;
      const nextW = clamp(2, 65, round2(Number(s.widthRem || 10) * factor));
      bridge().updateStickerLocal(s.id, { widthRem: nextW });
      debouncedSave(`stk_${s.id}`, () => persistStickerPatch(s.id, { widthRem: nextW }));
    } else {
      const cfg = getSlotCfg(selectedTarget.slot);
      const nextScale = clamp(0.15, 3.5, round2(cfg.scale * factor));
      const nextCfg = { ...cfg, scale: nextScale };
      bridge().updateSlotLocal(selectedTarget.slot, nextCfg);
      debouncedSave(`slot_${selectedTarget.slot}`, () => persistSlotConfig(selectedTarget.slot, nextCfg));
    }
    syncOverlayBoxes();
  }

  // ==================== QUICK ACTIONS ON SELECTED BOX ====================
  $('ledSelQuickActions')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-qact]');
    if (!btn || !selectedTarget) return;
    e.stopPropagation();
    const act = btn.dataset.qact;

    if (act === 'zoom-in') {
      scaleSelectedByFactor(1.1);
    } else if (act === 'zoom-out') {
      scaleSelectedByFactor(0.9);
    } else if (act === 'toggle-layer' && selectedTarget.kind === 'sticker') {
      const s = getStickerById(selectedTarget.id);
      if (!s) return;
      const nextLayer = (s.layer || 'front') === 'front' ? 'behind' : 'front';
      bridge().updateStickerLocal(s.id, { layer: nextLayer });
      selectTarget(selectedTarget);
      await persistStickerPatch(s.id, { layer: nextLayer });
      toast(nextLayer === 'front' ? '🌟 Đã đưa ảnh nổi lên phía trước!' : '🌌 Đã chuyển ảnh xuống làm nền phía sau!');
    } else if (act === 'cycle-anim' && selectedTarget.kind === 'sticker') {
      const s = getStickerById(selectedTarget.id);
      if (!s) return;
      const order = ['none', 'float', 'sway', 'pulse', 'spin'];
      const names = { none: 'Đứng yên', float: 'Bay nhẹ', sway: 'Đung đưa', pulse: 'Hào quang', spin: 'Xoay chậm' };
      const nextAnim = order[(order.indexOf(s.animation || 'float') + 1) % order.length];
      bridge().updateStickerLocal(s.id, { animation: nextAnim });
      await persistStickerPatch(s.id, { animation: nextAnim });
      toast(`🎐 Hiệu ứng: ${names[nextAnim]} (sẽ chạy khi Khóa Thiết kế)`);
    } else if (act === 'delete-sticker' && selectedTarget.kind === 'sticker') {
      const id = selectedTarget.id;
      selectTarget(null);
      const res = await fetch(`/api/admin/media/stickers/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) {
        bridge().applyServerMedia({ customStickers: data.customStickers });
        toast('🗑️ Đã gỡ ảnh phụ khỏi màn LED!');
      }
    } else if (act === 'reset-slot-pos' && selectedTarget.kind === 'slot') {
      const slot = selectedTarget.slot;
      const nextCfg = { visible: true, scale: 1, offsetX: 0, offsetY: 0, opacity: 1 };
      bridge().updateSlotLocal(slot, nextCfg);
      await persistSlotConfig(slot, { resetTransform: true, visible: true });
      toast('↺ Đã đặt lại cỡ 100% & vị trí chuẩn ban đầu!');
    } else if (act === 'hide-slot' && selectedTarget.kind === 'slot') {
      const slot = selectedTarget.slot;
      const cfg = { ...getSlotCfg(slot), visible: false };
      bridge().updateSlotLocal(slot, cfg);
      selectTarget(null);
      await persistSlotConfig(slot, { visible: false });
      renderSlotsPopoverList();
      toast('🙈 Đã tạm ẩn hình (mở "👁️ 16 Vị Trí & Nền" để bật lại bất cứ lúc nào)!');
    } else if (act === 'empty-slot' && selectedTarget.kind === 'slot') {
      const slot = selectedTarget.slot;
      selectTarget(null);
      const res = await fetch(`/api/admin/media/slot/${encodeURIComponent(slot)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: '' })
      });
      const data = await res.json();
      if (res.ok) {
        bridge().applyServerMedia(data);
        renderSlotsPopoverList();
        toast('🚫 Đã để trống vị trí ảnh này!');
      }
    } else if (act === 'replace-slot' && selectedTarget.kind === 'slot') {
      replaceTargetSlot = selectedTarget.slot;
      $('inpLedReplaceSlotFile')?.click();
    }
  });

  // ==================== ADDING IMAGES DIRECTLY TO LED SCREEN ====================
  async function uploadAndPlaceSticker(file, dropPosPct = null) {
    if (!file) return;
    const xPct = dropPosPct ? clamp(2, 98, round2(dropPosPct.x)) : 50;
    const yPct = dropPosPct ? clamp(2, 92, round2(dropPosPct.y)) : 38;
    const fd = new FormData();
    fd.append('file', file);
    fd.append('label', (file.name || 'Ảnh LED').replace(/\.[^.]+$/, '').slice(0, 50) || 'Ảnh Tết');
    fd.append('position', 'custom_xy');
    fd.append('x', String(xPct));
    fd.append('y', String(yPct));
    fd.append('widthRem', '13');
    fd.append('animation', 'none');
    fd.append('layer', 'front');

    const res = await fetch('/api/admin/media/stickers', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) {
      toast('⚠ ' + (data.message || 'Không thể tải ảnh lên màn LED'), 3500);
      return;
    }
    libraryCache = data.library || libraryCache;
    bridge().applyServerMedia({ customStickers: data.customStickers });
    if (data.sticker?.id) {
      setTimeout(() => selectTarget({ kind: 'sticker', id: data.sticker.id }), 50);
    }
    toast('✨ Đã thêm ảnh lên màn LED — kéo để đặt vị trí, kéo 4 góc để chỉnh to nhỏ!');
  }

  async function placeStickerFromUrl(url, labelText) {
    const res = await fetch('/api/admin/media/stickers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url,
        label: (labelText || 'Trang trí LED').replace(/\.[^.]+$/, '').slice(0, 50),
        position: 'custom_xy',
        x: 50,
        y: 38,
        widthRem: 13,
        animation: 'none',
        layer: 'front'
      })
    });
    const data = await res.json();
    if (!res.ok) {
      toast('⚠ ' + (data.message || 'Lỗi thêm Sticker'), 3200);
      return;
    }
    bridge().applyServerMedia({ customStickers: data.customStickers });
    if (data.sticker?.id) {
      setTimeout(() => selectTarget({ kind: 'sticker', id: data.sticker.id }), 50);
    }
    toast('✨ Đã thả ảnh từ Kho lên màn LED!');
  }

  $('inpLedAddStickerFile')?.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    for (let i = 0; i < files.length; i++) {
      await uploadAndPlaceSticker(files[i], { x: 46 + i * 4, y: 36 + i * 4 });
    }
  });

  $('inpLedReplaceSlotFile')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const slot = replaceTargetSlot;
    replaceTargetSlot = null;
    if (!file || !slot) return;

    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch(`/api/admin/media/upload/${encodeURIComponent(slot)}`, { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) {
      toast('⚠ ' + (data.message || 'Tải ảnh thất bại'), 3200);
      return;
    }
    libraryCache = data.library || libraryCache;
    bridge().applyServerMedia(data);
    setTimeout(() => selectTarget({ kind: 'slot', slot }), 60);
    toast(`✅ Đã cập nhật ảnh cho "${SLOT_NAME_MAP[slot] || slot}"!`);
  });

  // Drag & Drop Image Files from Desktop Directly onto LED Stage (ONLY when Design Mode is ON!)
  window.addEventListener('dragover', (e) => {
    if (!isEditMode) return;
    if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files')) {
      e.preventDefault();
      $('ledDropFileOverlay')?.classList.remove('hidden');
    }
  });
  window.addEventListener('dragleave', (e) => {
    if (!isEditMode) return;
    if (e.relatedTarget === null || e.clientX <= 0 || e.clientY <= 0) {
      $('ledDropFileOverlay')?.classList.add('hidden');
    }
  });
  window.addEventListener('drop', async (e) => {
    if (!isEditMode) return;
    $('ledDropFileOverlay')?.classList.add('hidden');
    const files = Array.from(e.dataTransfer?.files || []).filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    e.preventDefault();
    const baseX = (e.clientX / (window.innerWidth || 1)) * 100;
    const baseY = (e.clientY / (window.innerHeight || 1)) * 100;
    for (let i = 0; i < files.length; i++) {
      await uploadAndPlaceSticker(files[i], { x: baseX + i * 3, y: baseY - 4 + i * 3 });
    }
  });

  // Paste Image from Clipboard (Ctrl+V) Directly onto LED Stage (ONLY when Design Mode is ON!)
  document.addEventListener('paste', async (e) => {
    if (!isEditMode) return;
    const item = Array.from(e.clipboardData?.items || []).find((it) => it.type.startsWith('image/'));
    if (!item) return;
    const blob = item.getAsFile();
    if (blob) {
      e.preventDefault();
      await uploadAndPlaceSticker(blob, { x: 50, y: 40 });
    }
  });

  // ==================== 16 SLOTS POPOVER & MEDIA LIBRARY DRAWER ====================
  function renderSlotsPopoverList() {
    const container = $('ledSlotsPopoverList');
    if (!container) return;
    const st = bridge()?.getState?.() || {};

    container.innerHTML = SLOT_META.map((s) => {
      const url = st.media?.[s.key] || '';
      const cfg = getSlotCfg(s.key);
      const isVis = Boolean(url) && cfg.visible;
      const isSel = selectedTarget?.kind === 'slot' && selectedTarget?.slot === s.key;
      return `
        <div class="flex items-center justify-between gap-1.5 p-2 rounded-xl border ${isSel ? 'border-amber-300 bg-amber-500/20' : 'border-slate-700/80 bg-slate-900/70'}">
          <button type="button" data-pop-select="${s.key}" class="text-left font-bold truncate flex-1 hover:text-amber-300 transition ${!isVis ? 'opacity-55 line-through' : ''}">
            ${esc(s.label)}
          </button>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" data-pop-toggle="${s.key}" class="px-2 py-1 rounded-lg font-extrabold text-[11px] ${cfg.visible && url ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/40' : 'bg-slate-700/60 text-slate-300'}" title="Bật / Tắt hiển thị">
              ${cfg.visible && url ? '👁️' : '🙈'}
            </button>
            <button type="button" data-pop-reset="${s.key}" class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-amber-500/25 text-amber-200 font-bold text-[11px]" title="Khôi phục ảnh & vị trí mặc định">
              ↺
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  $('ledSlotsPopoverList')?.addEventListener('click', async (e) => {
    const selBtn = e.target.closest('[data-pop-select]');
    const togBtn = e.target.closest('[data-pop-toggle]');
    const rstBtn = e.target.closest('[data-pop-reset]');

    if (selBtn) {
      const slot = selBtn.dataset.popSelect;
      const st = bridge()?.getState?.() || {};
      if (!st.media?.[slot]) {
        toast('⚠ Vị trí này đang để trống — bấm nút ↺ bên cạnh để khôi phục ảnh hoặc chọn từ Kho ảnh!');
        return;
      }
      if (getSlotCfg(slot).visible === false) {
        const nextCfg = { ...getSlotCfg(slot), visible: true };
        bridge().updateSlotLocal(slot, nextCfg);
        await persistSlotConfig(slot, { visible: true });
      }
      selectTarget({ kind: 'slot', slot });
      renderSlotsPopoverList();
    } else if (togBtn) {
      const slot = togBtn.dataset.popToggle;
      const st = bridge()?.getState?.() || {};
      if (!st.media?.[slot]) {
        // Restore default image if slot was empty and user clicks show
        const res = await fetch(`/api/admin/media/${encodeURIComponent(slot)}`, { method: 'DELETE' });
        const data = await res.json();
        if (res.ok) bridge().applyServerMedia(data);
      } else {
        const curr = getSlotCfg(slot);
        const nextVis = !curr.visible;
        bridge().updateSlotLocal(slot, { ...curr, visible: nextVis });
        if (!nextVis && selectedTarget?.slot === slot) selectTarget(null);
        await persistSlotConfig(slot, { visible: nextVis });
      }
      renderSlotsPopoverList();
    } else if (rstBtn) {
      const slot = rstBtn.dataset.popReset;
      const res = await fetch(`/api/admin/media/${encodeURIComponent(slot)}?resetTransform=1`, { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) {
        bridge().applyServerMedia(data);
        renderSlotsPopoverList();
        toast(`↺ Đã khôi phục mặc định cho "${SLOT_NAME_MAP[slot]}"!`);
      }
    }
  });

  function updateLibSubHint() {
    const hint = $('ledLibSubHint');
    if (!hint) return;
    if (selectedTarget?.kind === 'slot') {
      hint.innerHTML = `Đang chọn <b class="text-amber-300">${esc(SLOT_NAME_MAP[selectedTarget.slot])}</b>: bấm <b>Thay vị trí</b> hoặc <b>+ Sticker</b>`;
    } else {
      hint.textContent = 'Bấm vào ảnh bất kỳ để thả làm Sticker mới lên sân khấu LED';
    }
    if (!$('ledLibraryDrawer')?.classList.contains('hidden') && libraryCache) {
      renderLibraryDrawerItems();
    }
  }

  async function openLibraryDrawer() {
    const drawer = $('ledLibraryDrawer');
    if (!drawer) return;
    const willOpen = drawer.classList.contains('hidden');
    drawer.classList.toggle('hidden', !willOpen);
    if (!willOpen) return;

    $('ledSlotsPopover')?.classList.add('hidden');
    const res = await fetch('/api/admin/media-library');
    const data = await res.json();
    if (res.ok && data.library) {
      libraryCache = data.library;
      renderLibraryDrawerItems();
    }
  }

  function renderLibraryDrawerItems() {
    const grid = $('ledLibraryDrawerGrid');
    if (!grid || !libraryCache) return;
    const all = [...(libraryCache.uploaded || []), ...(libraryCache.builtins || [])];
    const hasSlotSel = selectedTarget?.kind === 'slot';

    grid.innerHTML = all.map((it) => `
      <div class="p-1.5 rounded-xl bg-slate-900/85 border border-slate-700/80 hover:border-amber-400 transition flex flex-col justify-between gap-1.5">
        <div class="h-16 rounded-lg bg-red-950/70 flex items-center justify-center p-1 overflow-hidden cursor-pointer"
             data-lib-add-sticker="${esc(it.url)}" data-lib-name="${esc(it.filename)}"
             title="Bấm để thả ảnh này lên màn LED làm Sticker">
          <img src="${esc(it.url)}" alt="" class="max-h-full max-w-full object-contain" />
        </div>
        <div class="flex gap-1">
          <button type="button" data-lib-add-sticker="${esc(it.url)}" data-lib-name="${esc(it.filename)}"
                  class="flex-1 py-1 rounded bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 text-[10px] font-extrabold">
            ➕ Sticker
          </button>
          ${hasSlotSel ? `
            <button type="button" data-lib-set-slot="${esc(it.url)}"
                    class="flex-1 py-1 rounded bg-sky-500/25 hover:bg-sky-500/40 text-sky-200 text-[10px] font-extrabold"
                    title="Gán vào vị trí đang chọn">
              🔄 Thay
            </button>` : ''}
        </div>
      </div>
    `).join('');
  }

  $('ledLibraryDrawerGrid')?.addEventListener('click', async (e) => {
    const addBtn = e.target.closest('[data-lib-add-sticker]');
    const setBtn = e.target.closest('[data-lib-set-slot]');
    if (addBtn) {
      await placeStickerFromUrl(addBtn.dataset.libAddSticker, addBtn.dataset.libName);
    } else if (setBtn && selectedTarget?.kind === 'slot') {
      const slot = selectedTarget.slot;
      const res = await fetch(`/api/admin/media/slot/${encodeURIComponent(slot)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: setBtn.dataset.libSetSlot })
      });
      const data = await res.json();
      if (res.ok) {
        bridge().applyServerMedia(data);
        toast(`✅ Đã gán ảnh mới cho "${SLOT_NAME_MAP[slot]}"!`);
      }
    }
  });

  // ==================== TOOLBAR & KEYBOARD SHORTCUTS ====================
  $('btnHudDesignMode')?.addEventListener('click', () => setEditMode(!isEditMode));
  $('btnLedLockMode')?.addEventListener('click', () => {
    setEditMode(false);
    toast('🔒 Đã KHÓA chế độ thiết kế — an toàn tuyệt đối khi trình chiếu & quay thưởng!');
  });

  $('btnLedOpenLibrary')?.addEventListener('click', openLibraryDrawer);
  $('btnCloseLibDrawer')?.addEventListener('click', () => $('ledLibraryDrawer')?.classList.add('hidden'));

  $('btnLedToggleSlotsMenu')?.addEventListener('click', () => {
    const pop = $('ledSlotsPopover');
    if (!pop) return;
    const willOpen = pop.classList.contains('hidden');
    pop.classList.toggle('hidden', !willOpen);
    if (willOpen) {
      $('ledLibraryDrawer')?.classList.add('hidden');
      renderSlotsPopoverList();
    }
  });
  $('btnCloseSlotsPopover')?.addEventListener('click', () => $('ledSlotsPopover')?.classList.add('hidden'));

  $('btnLedSwitchStageView')?.addEventListener('click', () => {
    const curr = bridge()?.getState?.()?.viewMode || 'wheel';
    const next = curr === 'overview' ? 'wheel' : 'overview';
    selectTarget(null);
    bridge()?.setViewMode?.(next);
    $('btnLedSwitchStageView').innerHTML = next === 'overview' ? '<span>🎡 Sang Vòng Quay</span>' : '<span>🏆 Sang Cơ Cấu Giải</span>';
  });

  $('btnLedDockFlip')?.addEventListener('click', () => {
    dockTop = !dockTop;
    $('ledDesignToolbar')?.classList.toggle('dock-top', dockTop);
    $('btnLedDockFlip').innerHTML = dockTop ? '<span>⬇ Xuống đáy</span>' : '<span>⬆ Lên đỉnh</span>';
  });

  document.addEventListener('keydown', (e) => {
    if (!canDesign) return;
    const inInput = ['SELECT', 'INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);

    // Ctrl + Shift + E toggles Direct LED Design Mode
    if (e.ctrlKey && e.shiftKey && e.key.toUpperCase() === 'E') {
      e.preventDefault();
      setEditMode(!isEditMode);
      return;
    }

    if (!isEditMode || inInput) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      if (selectedTarget) {
        selectTarget(null);
      } else {
        setEditMode(false);
        toast('🔒 Đã KHÓA chế độ thiết kế LED!');
      }
      return;
    }

    // Arrow key precision nudging when an element is selected
    if (selectedTarget && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      const step = e.shiftKey ? 1.0 : 0.25;
      const dx = e.key === 'ArrowLeft' ? -step : (e.key === 'ArrowRight' ? step : 0);
      const dy = e.key === 'ArrowUp' ? -step : (e.key === 'ArrowDown' ? step : 0);

      if (selectedTarget.kind === 'sticker') {
        const s = getStickerById(selectedTarget.id);
        if (!s) return;
        const el = resolveTargetElement(selectedTarget);
        const r = el?.getBoundingClientRect();
        const vw = window.innerWidth || 1;
        const vh = window.innerHeight || 1;
        const baseX = s.position === 'custom_xy' ? Number(s.x ?? 50) : (r ? ((r.left + r.width / 2) / vw) * 100 : 50);
        const baseY = s.position === 'custom_xy' ? Number(s.y ?? 50) : (r ? (r.top / vh) * 100 : 50);
        const nextX = clamp(-20, 120, round2(baseX + dx * 1.2));
        const nextY = clamp(-20, 120, round2(baseY + dy * 1.2));
        bridge().updateStickerLocal(s.id, { position: 'custom_xy', x: nextX, y: nextY });
        debouncedSave(`stk_${s.id}`, () => persistStickerPatch(s.id, { position: 'custom_xy', x: nextX, y: nextY }));
      } else {
        const cfg = getSlotCfg(selectedTarget.slot);
        const nextCfg = {
          ...cfg,
          offsetX: clamp(-80, 80, round2(cfg.offsetX + dx)),
          offsetY: clamp(-80, 80, round2(cfg.offsetY + dy))
        };
        bridge().updateSlotLocal(selectedTarget.slot, nextCfg);
        debouncedSave(`slot_${selectedTarget.slot}`, () => persistSlotConfig(selectedTarget.slot, nextCfg));
      }
      syncOverlayBoxes();
    }
  });

  window.TetStageEditor = {
    isUnlocked: () => isEditMode,
    lockMode: () => setEditMode(false),
    unlockMode: () => setEditMode(true),
    onStageReady: () => {
      const params = new URLSearchParams(window.location.search);
      if (canDesign && params.get('edit') === '1') {
        setEditMode(true);
      }
    },
    onMediaSynced: () => {
      if (!isEditMode) return;
      syncOverlayBoxes();
      if (!$('ledSlotsPopover')?.classList.contains('hidden')) renderSlotsPopoverList();
    }
  };
})();
