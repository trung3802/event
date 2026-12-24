(() => {
  const urlParams = new URLSearchParams(window.location.search);
  const SCREEN_ID = (urlParams.get('screen') || 'LED_1').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'LED_1';

  let allSessions = [];
  let prizeTotals = [];
  let prizeMeta = {};
  let media = {};
  let mediaConfig = {};
  let customStickers = [];
  let stageUi = {};
  const EMPTY_PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  function isSlotActive(key) {
    return Boolean(media && media[key]) && mediaConfig?.[key]?.visible !== false;
  }

  function applySlotVars(el, key) {
    if (!el) return;
    const cfg = mediaConfig?.[key] || {};
    const sc = Number(cfg.scale ?? 1);
    const ox = Number(cfg.offsetX ?? 0);
    const oy = Number(cfg.offsetY ?? 0);
    const op = Number(cfg.opacity ?? 1);
    el.style.setProperty('--slot-scale', String(Number.isFinite(sc) ? sc : 1));
    el.style.setProperty('--slot-tx', `${Number.isFinite(ox) ? ox : 0}rem`);
    el.style.setProperty('--slot-ty', `${Number.isFinite(oy) ? oy : 0}rem`);
    el.style.setProperty('--slot-opacity', String(Number.isFinite(op) ? op : 1));
  }

  function getSlotInlineStyle(key) {
    const cfg = mediaConfig?.[key] || {};
    const sc = Number.isFinite(Number(cfg.scale)) ? Number(cfg.scale) : 1;
    const ox = Number.isFinite(Number(cfg.offsetX)) ? Number(cfg.offsetX) : 0;
    const oy = Number.isFinite(Number(cfg.offsetY)) ? Number(cfg.offsetY) : 0;
    const op = Number.isFinite(Number(cfg.opacity)) ? Number(cfg.opacity) : 1;
    const parts = [];
    if (sc !== 1) parts.push(`scale:${sc}`);
    if (ox || oy) parts.push(`translate:${ox}rem ${oy}rem`);
    if (op !== 1) parts.push(`opacity:${op}`);
    return parts.join(';');
  }
  let currentSession = null;
  let sessionWinners = [];
  let lastKkBatch = [];
  let isSpinning = false;
  let isRevealingChests = false;
  let fastRevealRequested = false;
  let autoAdvanceTimer = null;
  let pendingNextSession = null;
  let currentViewMode = 'wheel';

  const NUM_REELS = 6;
  const reelPos = [8, 8, 8, 8, 8, 8];
  let bulbPhase = 0;

  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));

  document.title = `[${SCREEN_ID}] Xuân Rộn Ràng — Lộc Ngập Tràn`;
  if ($('mcDockScreenTag')) $('mcDockScreenTag').textContent = SCREEN_ID;

  // ==================== 0. LED PROPORTIONAL UI SCALE & FULLSCREEN HUD ====================
  const SCALE_KEY = `tet_led_scale_${SCREEN_ID}`;
  let stageScale = Math.max(0.8, Math.min(1.35, Number(localStorage.getItem(SCALE_KEY)) || 1));

  function applyStageScale(nextScale, peekHud = false) {
    stageScale = Math.round(Math.max(0.8, Math.min(1.35, nextScale)) * 20) / 20;
    document.documentElement.style.setProperty('--stage-scale', String(stageScale));
    localStorage.setItem(SCALE_KEY, String(stageScale));
    if ($('lblStageScale')) $('lblStageScale').textContent = `${Math.round(stageScale * 100)}%`;
    if (peekHud && $('ledQuickHud')) {
      $('ledQuickHud').classList.add('is-peek');
      clearTimeout($('ledQuickHud')._peekT);
      $('ledQuickHud')._peekT = setTimeout(() => $('ledQuickHud').classList.remove('is-peek'), 2200);
    }
  }
  applyStageScale(stageScale, false);

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  if ($('btnFullscreenLed')) $('btnFullscreenLed').addEventListener('click', toggleFullscreen);
  if ($('btnScaleDown')) $('btnScaleDown').addEventListener('click', () => applyStageScale(stageScale - 0.05, true));
  if ($('btnScaleUp')) $('btnScaleUp').addEventListener('click', () => applyStageScale(stageScale + 0.05, true));
  if ($('btnScaleReset')) $('btnScaleReset').addEventListener('click', () => applyStageScale(1, true));
  if ($('btnHudFireworks')) {
    $('btnHudFireworks').addEventListener('click', () => {
      if (window.TetEffects) window.TetEffects.burstFireworks(8);
    });
  }

  const socket = io();

  function reportStageStatus(statusPatch = {}) {
    socket.emit('stage:status', {
      screenId: SCREEN_ID,
      activeSessionId: currentSession ? Number(currentSession.id) : null,
      viewMode: currentViewMode,
      ...statusPatch
    });
  }

  function randomDigits(len = 6) {
    let out = '';
    for (let i = 0; i < len; i++) out += Math.floor(Math.random() * 10);
    return out;
  }

  function showToast(msg, duration = 4000) {
    const el = $('stageToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), duration);
  }

  function fillSelect(el, items, selectedVal) {
    if (!el) return;
    el.innerHTML = items.map(({ value, label }) => `<option value="${esc(value)}">${esc(label)}</option>`).join('');
    if (selectedVal !== undefined && selectedVal !== null && items.some((i) => String(i.value) === String(selectedVal))) {
      el.value = String(selectedVal);
    }
  }

  // ==================== 1. 3D ROYAL 6-DIGIT SLOT MACHINE ENGINE ("QUAY SỐ MAY MẮN") ====================
  function resetReelGlyphsToStandard() {
    for (let i = 0; i < NUM_REELS; i++) {
      const strip = $(`slotStrip-${i}`);
      if (!strip) continue;
      const glyphs = strip.querySelectorAll('.slot-digit-glyph');
      glyphs.forEach((g, idx) => {
        g.textContent = idx <= 9 ? String(idx) : '0';
      });
    }
  }

  function setReelPosition(reelIdx, posFloat) {
    reelPos[reelIdx] = posFloat;
    const strip = $(`slotStrip-${reelIdx}`);
    if (strip) {
      const wrapped = ((posFloat % 10) + 10) % 10;
      strip.style.transform = `translate3d(0, ${-(wrapped * 100).toFixed(3)}%, 0)`;
    }
  }

  function clearSlotMachineHighlights() {
    $('slotMachineFrame')?.classList.remove('is-jackpot-boom');
    for (let i = 0; i < NUM_REELS; i++) {
      $(`slotReel-${i}`)?.classList.remove('is-spinning', 'is-locked');
    }
  }

  // Idle & Active Chasing Marquee Bulbs Loop
  let lastBulbTs = 0;
  function slotBulbsLoop(ts) {
    requestAnimationFrame(slotBulbsLoop);
    const interval = isSpinning ? 75 : 460;
    if (ts - lastBulbTs >= interval) {
      lastBulbTs = ts;
      bulbPhase = (bulbPhase + 1) % 6;
      document.querySelectorAll('#slotMachineFrame [data-bulb-idx]').forEach((b) => {
        const idx = Number(b.dataset.bulbIdx || 0);
        const lit = isSpinning ? ((idx + bulbPhase) % 2 === 0) : ((idx + bulbPhase) % 3 !== 0);
        b.classList.toggle('is-dim', !lit);
      });
    }
  }
  requestAnimationFrame(slotBulbsLoop);

  function triggerLeverPullAnimation() {
    const lever = $('slotPullLever');
    if (lever) {
      lever.classList.remove('is-pulled');
      void lever.offsetWidth;
      lever.classList.add('is-pulled');
      clearTimeout(lever._pullT);
      lever._pullT = setTimeout(() => lever.classList.remove('is-pulled'), 650);
    }
    if (window.TetEffects?.playLeverPull) window.TetEffects.playLeverPull();
  }

  function normalizeEmpIdToSixChars(empId) {
    const clean = String(empId ?? '888888').trim();
    if (!clean) return ['8', '8', '8', '8', '8', '8'];
    const six = clean.length >= 6 ? clean.slice(-6) : clean.padStart(6, '0');
    return six.split('');
  }

  function prepareReelTargetIndex(reelIdx, ch) {
    if (/^[0-9]$/.test(ch)) return Number(ch);
    const strip = $(`slotStrip-${reelIdx}`);
    const glyphs = strip?.querySelectorAll('.slot-digit-glyph');
    if (glyphs && glyphs[5]) glyphs[5].textContent = ch;
    return 5;
  }

  /**
   * Spins all 6 cylindrical reels simultaneously while awaiting draw API,
   * then locks each digit sequentially (1 -> 2 -> 3 -> 4 -> 5 -> 6) for Major Prizes
   * or rapid-locks lucky 8-8-8-8-8-8 for KK Batch Prizes!
   */
  function runSlotMachineDraw({ apiPromise, isKK, durationMs = 5800 }) {
    return new Promise((resolve, reject) => {
      resetReelGlyphsToStandard();
      clearSlotMachineHighlights();
      triggerLeverPullAnimation();

      if ($('wheelSpinAura')) $('wheelSpinAura').classList.add('is-active');
      for (let i = 0; i < NUM_REELS; i++) {
        $(`slotReel-${i}`)?.classList.add('is-spinning');
      }

      const startTs = performance.now();
      let lastFrameTs = startTs;
      let lastTickSoundTs = 0;
      let apiResult = null;
      let apiError = null;
      let lockScheduleReady = false;

      // Base speeds in digits/sec per reel (slightly varied for authentic mechanical feel)
      const speeds = [22.5, 24.0, 25.2, 26.5, 27.8, 29.2];
      const reels = Array.from({ length: NUM_REELS }, (_, i) => ({
        state: 'free', // 'free' | 'decel' | 'locked'
        decelStartTs: 0,
        decelDurMs: 780,
        decelStartPos: 0,
        decelTotalTravel: 0,
        targetIdx: 8
      }));

      apiPromise
        .then((res) => { apiResult = res; })
        .catch((err) => { apiError = err; });

      function buildLockSchedule(now) {
        lockScheduleReady = true;
        const targetChars = isKK
          ? ['8', '8', '8', '8', '8', '8']
          : normalizeEmpIdToSixChars(apiResult?.winners?.[0]?.emp_id);

        const elapsed = now - startTs;
        const remainingBudget = Math.max(isKK ? 1100 : 3400, durationMs - elapsed);

        if (isKK) {
          // KK Batch: spin energetically, then rapid-cascade lock 8-8-8-8-8-8
          const freeHold = Math.max(400, remainingBudget - 950);
          for (let i = 0; i < NUM_REELS; i++) {
            reels[i].targetIdx = prepareReelTargetIndex(i, targetChars[i]);
            reels[i].decelStartTs = now + freeHold + i * 85;
            reels[i].decelDurMs = 520;
          }
        } else {
          // Major Prize (ĐẠI CÁT / PHÚC / LỘC): dramatic one-by-one digit lock 1 -> 2 -> 3 -> 4 -> 5 -> 6!
          const weights = [0.0, 0.16, 0.32, 0.49, 0.67, 0.87];
          const decelBase = Math.min(820, Math.max(540, remainingBudget * 0.2));
          const span = Math.max(1800, remainingBudget - decelBase * 1.25);

          for (let i = 0; i < NUM_REELS; i++) {
            reels[i].targetIdx = prepareReelTargetIndex(i, targetChars[i]);
            reels[i].decelStartTs = now + weights[i] * span;
            reels[i].decelDurMs = i === NUM_REELS - 1 ? decelBase * 1.32 : decelBase;
          }
        }
      }

      function frame(now) {
        if (apiError) {
          clearSlotMachineHighlights();
          if ($('wheelSpinAura')) $('wheelSpinAura').classList.remove('is-active');
          for (let i = 0; i < NUM_REELS; i++) setReelPosition(i, 8);
          reject(apiError);
          return;
        }

        const dtSec = Math.min(0.06, Math.max(0.001, (now - lastFrameTs) / 1000));
        lastFrameTs = now;

        const minFreeSpinMs = isKK ? 1150 : 1050;
        if (!lockScheduleReady && apiResult && (now - startTs >= minFreeSpinMs)) {
          buildLockSchedule(now);
        }

        let lockedCount = 0;
        let activeSpinCount = 0;

        for (let i = 0; i < NUM_REELS; i++) {
          const r = reels[i];
          if (r.state === 'locked') {
            lockedCount++;
            continue;
          }

          if (lockScheduleReady && r.state === 'free' && now >= r.decelStartTs) {
            r.state = 'decel';
            r.decelStartPos = ((reelPos[i] % 10) + 10) % 10;
            let forward = (r.targetIdx - r.decelStartPos + 10) % 10;
            if (forward < 3.5) forward += 10;
            r.decelTotalTravel = 10 + forward;
          }

          if (r.state === 'free') {
            activeSpinCount++;
            setReelPosition(i, (reelPos[i] + speeds[i] * dtSec) % 10);
          } else if (r.state === 'decel') {
            activeSpinCount++;
            const t = Math.min(1, (now - r.decelStartTs) / r.decelDurMs);
            // Smooth quintic deceleration into exact digit center
            const eased = 1 - Math.pow(1 - t, 3.4);
            const curr = r.decelStartPos + r.decelTotalTravel * eased;
            setReelPosition(i, curr % 10);

            if (t >= 1) {
              r.state = 'locked';
              lockedCount++;
              setReelPosition(i, r.targetIdx);
              const reelCol = $(`slotReel-${i}`);
              if (reelCol) {
                reelCol.classList.remove('is-spinning');
                reelCol.classList.add('is-locked');
                const rect = reelCol.getBoundingClientRect();
                if (window.TetEffects && (!isKK || i === NUM_REELS - 1 || i % 2 === 0)) {
                  window.TetEffects.burstAt(rect.left + rect.width / 2, rect.top + rect.height / 2, 'gold');
                }
              }
              if (window.TetEffects?.playReelLock) {
                window.TetEffects.playReelLock(i, i === NUM_REELS - 1);
              }
            }
          }
        }

        // Rolling mechanical tick sound while any reel is still spinning
        const tickGap = lockScheduleReady ? (70 + lockedCount * 16) : 64;
        if (activeSpinCount > 0 && now - lastTickSoundTs >= tickGap) {
          lastTickSoundTs = now;
          if (window.TetEffects) window.TetEffects.playWheelTick(540 + lockedCount * 45);
        }

        if (lockedCount < NUM_REELS) {
          requestAnimationFrame(frame);
        } else {
          if ($('wheelSpinAura')) $('wheelSpinAura').classList.remove('is-active');
          $('slotMachineFrame')?.classList.add('is-jackpot-boom');
          resolve(apiResult);
        }
      }

      requestAnimationFrame(frame);
    });
  }

  // ==================== 2. APPLY MEDIA, VIEW MODE & STAGE UI ====================
  function setViewMode(mode) {
    currentViewMode = mode === 'overview' ? 'overview' : 'wheel';
    $('overviewView').classList.toggle('hidden', currentViewMode !== 'overview');
    $('wheelView').classList.toggle('hidden', currentViewMode === 'overview');
    if ($('btnHudToggleView')) {
      $('btnHudToggleView').textContent = currentViewMode === 'overview' ? '🎰 Quay số' : '🏆 Cơ cấu';
    }
    reportStageStatus({ viewMode: currentViewMode });
  }

  if ($('btnHudToggleView')) {
    $('btnHudToggleView').addEventListener('click', () => {
      setViewMode(currentViewMode === 'overview' ? 'wheel' : 'overview');
    });
  }

  // Tự động cắt phần viền trong suốt thừa quanh Logo PNG để logo hiển thị to, cân đối và sắc nét
  function loadAutoTrimmedLogo(srcUrl) {
    if (!srcUrl) return;
    const targets = document.querySelectorAll('[data-media="company_logo"][data-auto-trim="true"]');
    if (!targets.length) return;

    const probe = new Image();
    probe.crossOrigin = 'anonymous';
    probe.onload = () => {
      try {
        const w = probe.naturalWidth;
        const h = probe.naturalHeight;
        if (!w || !h || w > 4096 || h > 4096) {
          targets.forEach((img) => { img.src = srcUrl; });
          return;
        }
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(probe, 0, 0);
        const data = ctx.getImageData(0, 0, w, h).data;

        let minX = w, minY = h, maxX = -1, maxY = -1;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const alpha = data[(y * w + x) * 4 + 3];
            if (alpha > 14) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }

        if (maxX > minX && maxY > minY) {
          const pad = Math.round(Math.max(w, h) * 0.015);
          const sx = Math.max(0, minX - pad);
          const sy = Math.max(0, minY - pad);
          const sw = Math.min(w - sx, maxX - minX + 1 + pad * 2);
          const sh = Math.min(h - sy, maxY - minY + 1 + pad * 2);

          const out = document.createElement('canvas');
          out.width = sw;
          out.height = sh;
          out.getContext('2d').drawImage(c, sx, sy, sw, sh, 0, 0, sw, sh);
          const trimmedDataUrl = out.toDataURL('image/png');
          targets.forEach((img) => { img.src = trimmedDataUrl; });
          return;
        }
      } catch {}
      targets.forEach((img) => { img.src = srcUrl; });
    };
    probe.onerror = () => targets.forEach((img) => { img.src = srcUrl; });
    probe.src = srcUrl;
  }

  let lastTrimmedLogoSrc = '';
  function applyMediaAndUi() {
    const bust = `?t=${Date.now()}`;
    document.querySelectorAll('[data-media]').forEach((img) => {
      const key = img.dataset.media;
      const active = isSlotActive(key);
      if (key === 'company_logo') {
        if (!active) {
          img.src = EMPTY_PX;
          img.dataset.rawUrl = '';
        }
        return;
      }
      if (key === 'mascot') {
        if (active) {
          if (img.dataset.rawUrl !== media[key]) {
            img.src = media[key] + bust;
            img.dataset.rawUrl = media[key];
          }
        } else {
          img.src = EMPTY_PX;
          img.dataset.rawUrl = '';
        }
        return;
      }
      img.classList.toggle('slot-is-hidden', !active);
      if (active) {
        if (img.dataset.rawUrl !== media[key]) {
          img.src = media[key] + bust;
          img.dataset.rawUrl = media[key];
        }
        applySlotVars(img, key);
      } else {
        img.src = EMPTY_PX;
        img.dataset.rawUrl = '';
      }
    });

    // Prize thumb boxes on Left Cabinet: hide empty white box when prize image is hidden/empty
    document.querySelectorAll('[data-thumb-box]').forEach((box) => {
      const key = box.dataset.thumbBox;
      box.classList.toggle('slot-is-hidden', !isSlotActive(key));
    });

    // Company Logo (Top Dock + Overlay Pills)
    const logoActive = isSlotActive('company_logo');
    const topLogoDock = $('stageTopLogoDock');
    if (topLogoDock) {
      topLogoDock.classList.toggle('slot-is-hidden', !logoActive);
      applySlotVars(topLogoDock, 'company_logo');
    }
    document.querySelectorAll('[data-logo-pill]').forEach((pill) => {
      pill.classList.toggle('slot-is-hidden', !logoActive);
    });
    if (logoActive) {
      if (lastTrimmedLogoSrc !== media.company_logo) {
        lastTrimmedLogoSrc = media.company_logo;
        loadAutoTrimmedLogo(media.company_logo + bust);
      }
    } else {
      lastTrimmedLogoSrc = '';
    }

    // Mascot Anchor (Mascot + Floor Shadow together)
    const mascotActive = isSlotActive('mascot');
    const mascotAnchor = $('mascotStageAnchor');
    if (mascotAnchor) {
      mascotAnchor.classList.toggle('slot-is-hidden', !mascotActive);
      applySlotVars(mascotAnchor, 'mascot');
    }

    // Stage Background (Full 16:9 LED Backdrop)
    const bgActive = isSlotActive('stage_bg');
    const defBgEl = $('defaultBgLayer');
    const bgEl = $('customBgLayer');
    if (defBgEl) defBgEl.classList.add('slot-is-hidden');
    if (bgEl) {
      bgEl.classList.toggle('slot-is-hidden', !bgActive);
      if (bgActive) {
        if (bgEl.dataset.rawUrl !== media.stage_bg) {
          bgEl.style.backgroundImage = `url('${media.stage_bg}${bust}')`;
          bgEl.dataset.rawUrl = media.stage_bg;
        }
      } else {
        bgEl.style.backgroundImage = '';
        bgEl.dataset.rawUrl = '';
      }
      applySlotVars(bgEl, 'stage_bg');
    }

    // Update Major Winner Overlay Prize Image live if currently open
    if (currentSession && !$('majorWinnerOverlay')?.classList.contains('hidden')) {
      const mjKey = `prize_${Number(currentSession.prize_code)}`;
      const mjActive = isSlotActive(mjKey);
      const mjImg = $('mjPrizeImg');
      if (mjImg) {
        mjImg.classList.toggle('slot-is-hidden', !mjActive);
        if (mjActive) {
          mjImg.src = media[mjKey] + bust;
          applySlotVars(mjImg, mjKey);
        } else {
          mjImg.src = EMPTY_PX;
        }
      }
    }

    const mainTitle = stageUi.titleMain || 'LỘC NGẬP TRÀN';
    document.querySelectorAll('[data-ui="titleTop"]').forEach((el) => (el.textContent = stageUi.titleTop || 'Xuân rộn ràng'));
    document.querySelectorAll('[data-ui="titleMain"]').forEach((el) => {
      el.textContent = mainTitle;
      el.setAttribute('data-text', mainTitle);
    });
    document.querySelectorAll('[data-ui="titleSub"]').forEach((el) => (el.textContent = stageUi.titleSub || 'Bốc thăm may mắn'));

    // Toggle 2 Banner Modes: Image Banner vs Redesigned Default Imperial Text Plaque
    const isImgBannerMode = stageUi.bannerMode === 'image';
    const showImgBanner = isImgBannerMode && isSlotActive('title_banner');
    const showDefaultBanner = !isImgBannerMode;
    document.querySelectorAll('[data-banner-image]').forEach((el) => el.classList.toggle('hidden', !showImgBanner));
    document.querySelectorAll('[data-banner-default]').forEach((el) => el.classList.toggle('hidden', !showDefaultBanner));

    $('activeSessionChip').classList.toggle('hidden', stageUi.showStageSessionBadge !== true);
    if ($('floatingDecorLayer')) {
      $('floatingDecorLayer').classList.toggle('hidden', stageUi.enableFloatingDecor === false);
    }
    if ($('stageMascotImg')) {
      $('stageMascotImg').classList.toggle('mascot-gold-circle', stageUi.mascotFrame === 'gold_circle');
    }

    if (window.TetEffects) {
      window.TetEffects.configure({
        enableFireworks: stageUi.enableFireworks,
        enablePetals: stageUi.enablePetals,
        enableSound: stageUi.enableSound
      });
    }

    renderCustomStickers();
    renderScrollLists();
  }

  function renderCustomStickers() {
    const backLayer = $('customStickersBackLayer');
    const frontLayer = $('customStickersFrontLayer');
    if (!backLayer || !frontLayer) return;

    const posCss = (s) => {
      const presets = {
        top_left: 'top:2.5vh;left:2vw;',
        top_right: 'top:2.5vh;right:2vw;',
        bottom_left: 'bottom:2.5vh;left:2.2vw;',
        bottom_right: 'bottom:2.5vh;right:2.2vw;',
        wheel_left: 'top:54%;left:24.5vw;',
        wheel_right: 'top:54%;right:24.5vw;',
        banner_top: 'top:1.5vh;left:50%;margin-left:' + (-Number(s.widthRem || 10) / 2) + 'rem;'
      };
      if (s.position === 'custom_xy') {
        const wHalf = Number(s.widthRem || 10) / 2;
        return `left:calc(${Number(s.x ?? 15)}% - ${wHalf}rem);top:${Number(s.y ?? 75)}%;`;
      }
      return presets[s.position] || presets.bottom_left;
    };

    const animMap = {
      float: 'stk-anim-float',
      sway: 'stk-anim-sway',
      pulse: 'stk-anim-pulse',
      spin: 'stk-anim-spin',
      none: ''
    };

    const active = (customStickers || []).filter((s) => s && s.visible !== false && s.url);
    const buildHtml = (layerName) => active
      .filter((s) => (s.layer || 'front') === layerName)
      .map((s) => {
        const animCls = animMap[s.animation] || '';
        const w = Math.max(2, Math.min(65, Number(s.widthRem || 10)));
        const op = Math.max(0.15, Math.min(1, Number(s.opacity ?? 1)));
        return `<img data-sticker-id="${esc(s.id)}" src="${esc(s.url)}" alt="${esc(s.label || '')}" class="stage-custom-sticker ${animCls}" style="${posCss(s)}width:${w}rem;opacity:${op};" />`;
      }).join('');

    backLayer.innerHTML = buildHtml('behind');
    frontLayer.innerHTML = buildHtml('front');
  }

  function updatePrizeTotalsUI() {
    const map = {};
    prizeTotals.forEach((p) => { map[Number(p.prize_code)] = p; });
    [1, 2, 3, 4].forEach((code) => {
      const info = map[code];
      const rem = info ? Math.max(0, Number(info.total_target) - Number(info.total_drawn)) : 0;
      const tot = info ? Number(info.total_target) : (prizeMeta[code]?.totalOverview || 0);
      const ovEl = $(`ovQty-${code}`);
      if (ovEl) ovEl.textContent = tot;
      const leftEl = $(`leftTierCount-${code}`);
      if (leftEl) leftEl.textContent = info ? `Còn ${rem}/${tot}` : '0';
      const barEl = $(`leftTierBar-${code}`);
      if (barEl) {
        const pct = tot > 0 ? Math.max(0, Math.min(100, Math.round((rem / tot) * 100))) : 0;
        barEl.style.width = `${pct}%`;
      }
    });
  }

  // ==================== 3. LOAD SESSIONS & SELECTION ====================
  let pendingRemoteSessionId = null;

  async function init(keepSessionId = null) {
    const res = await fetch('/api/sessions');
    const data = await res.json();
    allSessions = data.sessions || [];
    prizeTotals = data.prizeTotals || [];
    prizeMeta = data.prizeMeta || {};
    media = data.media || {};
    mediaConfig = data.mediaConfig || {};
    customStickers = data.customStickers || [];
    stageUi = data.stageUi || {};

    applyMediaAndUi();
    updatePrizeTotalsUI();

    if (!allSessions.length) return;

    const targetId = keepSessionId || pendingRemoteSessionId;
    if (targetId) {
      const target = allSessions.find((s) => Number(s.id) === Number(targetId));
      if (target) {
        pendingRemoteSessionId = null;
        selectSessionDirectly(target);
        return;
      }
    }

    const dates = [...new Set(allSessions.map((s) => s.event_date.slice(0, 10)))];
    fillSelect($('selDate'), dates.map((d) => ({ value: d, label: d })));
    onDateChange();
  }

  async function softSyncCounts() {
    try {
      const res = await fetch('/api/sessions');
      const data = await res.json();
      allSessions = data.sessions || allSessions;
      prizeTotals = data.prizeTotals || prizeTotals;
      updatePrizeTotalsUI();
      if (currentSession) {
        const refreshed = allSessions.find((x) => Number(x.id) === Number(currentSession.id));
        if (refreshed) {
          currentSession.drawn_qty = refreshed.drawn_qty;
          currentSession.target_qty = refreshed.target_qty;
          currentSession.status = refreshed.status;
          if (!isSpinning && !isRevealingChests) renderActiveSession();
        }
      }
    } catch {}
  }

  function selectSessionDirectly(s) {
    const dates = [...new Set(allSessions.map((x) => x.event_date.slice(0, 10)))];
    fillSelect($('selDate'), dates.map((d) => ({ value: d, label: d })), s.event_date.slice(0, 10));

    const byDate = allSessions.filter((x) => x.event_date.slice(0, 10) === s.event_date.slice(0, 10));
    fillSelect($('selGroup'), [...new Set(byDate.map((x) => x.group_code))].map((g) => ({ value: g, label: g })), s.group_code);

    const byGroup = byDate.filter((x) => x.group_code === s.group_code);
    const pCodes = [...new Set(byGroup.map((x) => Number(x.prize_code)))].sort((a, b) => b - a);
    fillSelect($('selPrize'), pCodes.map((c) => ({ value: c, label: prizeMeta[c]?.name || `Giải ${c}` })), s.prize_code);

    const byPrize = byGroup.filter((x) => Number(x.prize_code) === Number(s.prize_code));
    const managers = [...new Set(byPrize.map((x) => x.manager_name).filter(Boolean))];
    if (managers.length) {
      $('selManager').classList.remove('hidden');
      fillSelect($('selManager'), managers.map((m) => ({ value: m, label: `QĐ: ${m}` })), s.manager_name);
    } else {
      $('selManager').classList.add('hidden');
      $('selManager').innerHTML = '';
    }

    const byMgr = byPrize.filter((x) => (x.manager_name || null) === (s.manager_name || null));
    const shifts = [...new Set(byMgr.map((x) => x.shift_bucket).filter((sh) => sh !== 'ALL'))];
    if (shifts.length) {
      $('selShift').classList.remove('hidden');
      fillSelect($('selShift'), shifts.map((sh) => ({ value: sh, label: `Ca ${sh}` })), s.shift_bucket);
    } else {
      $('selShift').classList.add('hidden');
      $('selShift').innerHTML = '';
    }

    resolveSession();
  }

  function onDateChange() {
    const date = $('selDate').value;
    const list = allSessions.filter((s) => s.event_date.slice(0, 10) === date);
    fillSelect($('selGroup'), [...new Set(list.map((s) => s.group_code))].map((g) => ({ value: g, label: g })));
    onGroupChange();
  }
  function onGroupChange() {
    const date = $('selDate').value;
    const group = $('selGroup').value;
    const list = allSessions.filter((s) => s.event_date.slice(0, 10) === date && s.group_code === group);
    const pCodes = [...new Set(list.map((s) => Number(s.prize_code)))].sort((a, b) => b - a);
    fillSelect($('selPrize'), pCodes.map((c) => ({ value: c, label: prizeMeta[c]?.name || `Giải ${c}` })));
    onPrizeChange();
  }
  function onPrizeChange() {
    const date = $('selDate').value;
    const group = $('selGroup').value;
    const prizeCode = Number($('selPrize').value);
    const list = allSessions.filter((s) => s.event_date.slice(0, 10) === date && s.group_code === group && Number(s.prize_code) === prizeCode);
    const managers = [...new Set(list.map((s) => s.manager_name).filter(Boolean))];
    if (managers.length) {
      $('selManager').classList.remove('hidden');
      fillSelect($('selManager'), managers.map((m) => ({ value: m, label: `QĐ: ${m}` })));
    } else {
      $('selManager').classList.add('hidden');
      $('selManager').innerHTML = '';
    }
    onManagerChange();
  }
  function onManagerChange() {
    const date = $('selDate').value;
    const group = $('selGroup').value;
    const prizeCode = Number($('selPrize').value);
    const manager = $('selManager').classList.contains('hidden') ? null : $('selManager').value;
    const list = allSessions.filter((s) => s.event_date.slice(0, 10) === date && s.group_code === group && Number(s.prize_code) === prizeCode && (manager === null || s.manager_name === manager));
    const shifts = [...new Set(list.map((s) => s.shift_bucket).filter((sh) => sh !== 'ALL'))];
    if (shifts.length) {
      $('selShift').classList.remove('hidden');
      fillSelect($('selShift'), shifts.map((sh) => ({ value: sh, label: `Ca ${sh}` })));
    } else {
      $('selShift').classList.add('hidden');
      $('selShift').innerHTML = '';
    }
    resolveSession();
  }

  async function resolveSession() {
    const date = $('selDate').value;
    const group = $('selGroup').value;
    const prizeCode = Number($('selPrize').value);
    const manager = $('selManager').classList.contains('hidden') ? null : $('selManager').value;
    const shift = $('selShift').classList.contains('hidden') ? 'ALL' : $('selShift').value;

    currentSession = allSessions.find(
      (s) =>
        s.event_date.slice(0, 10) === date &&
        s.group_code === group &&
        Number(s.prize_code) === prizeCode &&
        (s.manager_name || null) === manager &&
        s.shift_bucket === shift
    );
    if (!currentSession) return;

    renderActiveSession();
    reportStageStatus({ stageStatus: 'IDLE' });
    await Promise.all([refreshEligibleCount(currentSession.id), loadSessionWinners(currentSession.id)]);
  }

  function renderActiveSession() {
    const s = currentSession;
    const pCode = Number(s.prize_code);
    const isKK = pCode === 4;
    const remaining = Math.max(0, s.target_qty - s.drawn_qty);
    const nextQty = Math.min(s.batch_size, remaining);
    const meta = prizeMeta[pCode] || {};

    const parts = [`🏆 ${meta.shortName || s.prize_name}`, s.group_code.replace('_', ' ')];
    if (s.manager_name) parts.push(`QĐ ${s.manager_name}`);
    parts.push(`ĐÃ QUAY ${s.drawn_qty}/${s.target_qty}`);

    $('activeSessionChip').textContent = parts.join('  •  ');
    $('scrollSubtitle').textContent = [meta.shortName || s.prize_name, s.group_code.replace('_', ' '), s.manager_name ? `QĐ ${s.manager_name}` : ''].filter(Boolean).join(' • ');
    $('lblProgress').textContent = `${s.drawn_qty}/${s.target_qty}`;

    document.querySelectorAll('[data-prize-tier]').forEach((el) => {
      el.classList.toggle('active-tier', Number(el.dataset.prizeTier) === pCode);
    });

    if (remaining <= 0) {
      if ($('btnSpinLabel')) $('btnSpinLabel').textContent = '✓ HOÀN THÀNH';
      if ($('btnSpinIcon')) $('btnSpinIcon').classList.add('hidden');
      $('btnSpin').disabled = true;
      if ($('slotPullLever')) $('slotPullLever').disabled = true;
    } else {
      if ($('btnSpinLabel')) $('btnSpinLabel').textContent = 'QUAY THƯỞNG';
      if ($('btnSpinIcon')) $('btnSpinIcon').classList.remove('hidden');
      const locked = s.status === 'LOCKED';
      $('btnSpin').disabled = locked;
      if ($('slotPullLever')) $('slotPullLever').disabled = locked;
    }
  }

  async function refreshEligibleCount(sessionId) {
    const res = await fetch(`/api/sessions/${sessionId}/eligible-count`);
    const data = await res.json();
    const cnt = data.eligible_count ?? 0;
    $('lblPool').textContent = cnt;
  }

  async function loadSessionWinners(sessionId) {
    const res = await fetch(`/api/sessions/${sessionId}/winners`);
    const data = await res.json();
    sessionWinners = data.winners || [];
    renderScrollLists();
  }

  function resolveWinnerPrizeAsset(w) {
    const pCode = Number(w.won_prize_code || currentSession?.prize_code || 0);
    const giftText = (w.won_gift_name || w.gift_name || '').toLowerCase();
    if (pCode === 1) return isSlotActive('prize_1') ? { url: media.prize_1, key: 'prize_1' } : null;
    if (pCode === 2) return isSlotActive('prize_2') ? { url: media.prize_2, key: 'prize_2' } : null;
    if (pCode === 3) return isSlotActive('prize_3') ? { url: media.prize_3, key: 'prize_3' } : null;
    if (giftText.includes('mỳ')) {
      if (isSlotActive('gift_noodle')) return { url: media.gift_noodle, key: 'gift_noodle' };
      if (isSlotActive('prize_4_group')) return { url: media.prize_4_group, key: 'prize_4_group' };
      return null;
    }
    if (giftText.includes('gạo')) {
      if (isSlotActive('gift_rice')) return { url: media.gift_rice, key: 'gift_rice' };
      if (isSlotActive('prize_4_group')) return { url: media.prize_4_group, key: 'prize_4_group' };
      return null;
    }
    if (pCode === 4) return isSlotActive('prize_4_group') ? { url: media.prize_4_group, key: 'prize_4_group' } : null;
    return isSlotActive('prize_1') ? { url: media.prize_1, key: 'prize_1' } : null;
  }

  function renderScrollLists() {
    const html = sessionWinners.length
      ? sessionWinners.map((w, idx) => {
          const giftLabel = w.won_gift_name || w.gift_name || '';
          const prizeAsset = resolveWinnerPrizeAsset(w);
          const num = sessionWinners.length - idx;
          const isNewest = idx === 0;
          return `
            <div class="winner-scroll-item ${isNewest ? 'is-newest' : ''} px-2 py-1.5 flex items-center justify-between gap-1.5">
              <div class="flex items-center gap-1.5 min-w-0">
                <span class="w-5 h-5 rounded-full bg-gradient-to-b from-red-600 to-red-900 border border-amber-300 text-amber-200 font-black text-[0.65rem] flex items-center justify-center shrink-0 shadow">${num}</span>
                <div class="min-w-0">
                  <div class="font-black text-xs text-red-950 truncate leading-snug">
                    <span class="font-mono text-red-700 bg-amber-200/75 px-1 py-0.5 rounded mr-1 text-[0.64rem]">${esc(w.emp_id)}</span>${esc(w.full_name)}
                  </div>
                  <div class="text-[0.64rem] font-bold text-amber-900/80 truncate mt-0.5">${esc(w.section || (w.group_code ? w.group_code.replace('_', ' ') : ''))}</div>
                </div>
              </div>
              ${prizeAsset ? `
              <div class="w-8 h-8 rounded-lg bg-white/95 border border-amber-400/80 p-0.5 flex items-center justify-center shrink-0 shadow-sm" title="${esc(giftLabel)}">
                <img src="${esc(prizeAsset.url)}" alt="${esc(giftLabel)}" class="max-h-full max-w-full object-contain drop-shadow-sm" />
              </div>` : ''}
            </div>`;
        }).join('')
      : '<div class="text-center text-amber-900/55 py-10 font-bold text-xs italic">✨ Chờ vinh danh chủ nhân may mắn ✨</div>';

    ['scrollWinnersList', 'mjScrollList', 'kkScrollList'].forEach((id) => {
      if ($(id)) $(id).innerHTML = html;
    });
  }

  // ==================== 4. SPIN + SEQUENTIAL EXPLODING GIFT CHESTS ====================
  function clearAutoAdvance() {
    if (autoAdvanceTimer) { clearInterval(autoAdvanceTimer); autoAdvanceTimer = null; }
    pendingNextSession = null;
    $('autoAdvanceBar').classList.add('hidden');
  }

  function closeOverlays() {
    clearAutoAdvance();
    isRevealingChests = false;
    fastRevealRequested = false;
    $('majorWinnerOverlay').classList.add('hidden');
    $('kkWinnerOverlay').classList.add('hidden');
    reportStageStatus({ stageStatus: 'IDLE' });
  }

  async function executeSpin(fromRemote = false) {
    if (window.TetStageEditor?.isUnlocked?.()) {
      if (fromRemote) {
        window.TetStageEditor.lockMode();
      } else {
        showToast('🔒 Đang mở Chế độ Thiết kế LED — hãy bấm "Khóa Thiết Kế" trước khi Quay thưởng!', 3600);
        return;
      }
    }
    if (!currentSession || isSpinning || isRevealingChests || $('btnSpin').disabled) return;
    if (currentViewMode !== 'wheel') setViewMode('wheel');
    closeOverlays();

    isSpinning = true;
    $('btnSpin').disabled = true;
    if ($('slotPullLever')) $('slotPullLever').disabled = true;
    reportStageStatus({ stageStatus: 'SPINNING' });

    const isKK = Number(currentSession.prize_code) === 4;
    const spinDuration = isKK ? Number(stageUi.kkSpinMs || 4200) : Number(stageUi.majorSpinMs || 6000);

    try {
      const apiPromise = fetch(`/api/sessions/${currentSession.id}/draw`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kkGiftMode: 'PER_PERSON', screenId: SCREEN_ID })
      }).then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.message || 'Lỗi quay số');
        return json;
      });

      const data = await runSlotMachineDraw({ apiPromise, isKK, durationMs: spinDuration });

      currentSession.drawn_qty = data.drawn_qty;
      currentSession.status = data.status;
      const inList = allSessions.find((x) => Number(x.id) === Number(currentSession.id));
      if (inList) { inList.drawn_qty = data.drawn_qty; inList.status = data.status; }

      const pt = prizeTotals.find((p) => Number(p.prize_code) === Number(currentSession.prize_code));
      if (pt) pt.total_drawn = Number(pt.total_drawn) + data.winners.length;
      updatePrizeTotalsUI();

      renderActiveSession();
      refreshEligibleCount(currentSession.id);

      if (isKK) {
        if (window.TetEffects) window.TetEffects.burstFireworks(6);
        await sleep(380);
        await showKKExplodingChests(data);
      } else {
        sessionWinners = [...data.winners.map((w) => ({ ...w, won_prize_code: Number(currentSession.prize_code), won_gift_name: w.gift_name })), ...sessionWinners];
        renderScrollLists();
        // BÙM CHỐT SỔ! Pháo hoa nổ rực rỡ khi vừa khóa đủ 6 con số trên máy quay, dừng ~0.95s cho hội trường reo hò rồi bung Modal Vinh Danh Quà!
        if (window.TetEffects) {
          window.TetEffects.playWinFanfare(true);
          window.TetEffects.burstFireworks(Number(currentSession.prize_code) === 1 ? 14 : 9);
        }
        await sleep(950);
        await showMajorWinnerOverlay(data);
      }
    } catch (err) {
      showToast('⚠ ' + err.message, 4500);
      renderActiveSession();
      reportStageStatus({ stageStatus: 'IDLE' });
    } finally {
      isSpinning = false;
    }
  }

  async function showMajorWinnerOverlay(data) {
    const w = data.winners[0];
    const pCode = Number(currentSession.prize_code);
    const meta = prizeMeta[pCode] || {};
    const mediaKey = `prize_${pCode}`;

    const mjActive = isSlotActive(mediaKey);
    const mjImg = $('mjPrizeImg');
    $('mjBannerTitle').textContent = meta.bannerTitle || currentSession.prize_name;
    $('mjBannerSub').textContent = (w.gift_name || meta.subtitle || '').toUpperCase();
    if (mjImg) {
      mjImg.classList.toggle('slot-is-hidden', !mjActive);
      if (mjActive) {
        mjImg.src = `${media[mediaKey]}?t=${Date.now()}`;
        applySlotVars(mjImg, mediaKey);
      } else {
        mjImg.src = EMPTY_PX;
      }
    }

    const targetId = String(w.emp_id);
    $('mjEmpId').textContent = targetId;
    $('mjEmpName').textContent = `${w.full_name}${w.section ? ' — ' + w.section : ''}`;
    $('mjEmpMeta').textContent = [
      w.group_code.replace('_', ' '),
      w.manager_name ? `QĐ ${w.manager_name}` : ''
    ].filter(Boolean).join('  •  ');

    $('majorWinnerOverlay').classList.remove('hidden');
    reportStageStatus({ stageStatus: 'OVERLAY_OPEN' });

    if (window.TetEffects) window.TetEffects.burstConfetti?.(95);

    if (data.remaining <= 0 && data.next_auto_session && stageUi.autoAdvanceMajor) {
      startAutoAdvanceCountdown(data.next_auto_session);
    }
  }

  function startAutoAdvanceCountdown(nextSession) {
    clearAutoAdvance();
    pendingNextSession = nextSession;
    const currName = prizeMeta[currentSession.prize_code]?.shortName || currentSession.prize_name;
    const nextMeta = prizeMeta[nextSession.prize_code] || {};
    let sec = Number(stageUi.autoAdvanceDelaySec || 5);

    const updateText = () => {
      $('autoAdvanceText').textContent = `🎉 Đã hết giải ${currName}! Chuẩn bị vinh danh ${nextMeta.name || nextSession.prize_name} sau ${sec}s...`;
    };
    updateText();
    $('autoAdvanceBar').classList.remove('hidden');

    autoAdvanceTimer = setInterval(() => {
      sec--;
      if (sec <= 0) performAutoAdvance();
      else updateText();
    }, 1000);
  }

  function performAutoAdvance() {
    const next = pendingNextSession;
    closeOverlays();
    if (!next) return;
    const fullObj = allSessions.find((x) => Number(x.id) === Number(next.id)) || next;
    selectSessionDirectly(fullObj);
    const meta = prizeMeta[fullObj.prize_code] || {};
    showToast(`🏆 CHUYỂN LÊN ${meta.name || fullObj.prize_name}`, 4200);
    if (window.TetEffects) window.TetEffects.burstFireworks(7);
  }

  // ==================== 5. 3D HÒM LỘC HOÀNG KIM NỔ TUNG (GIẢI THỌ - 10 NGƯỜI) ====================
  function buildSealedChestHtml(index, isCompactRow, slotWidthCls = '') {
    const chestSvg = `
      <svg viewBox="0 0 132 106" class="${isCompactRow ? 'w-14 h-12 shrink-0' : 'w-24 h-20 mx-auto'} drop-shadow-lg">
        <defs>
          <linearGradient id="cBody${index}" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#ef233c"/>
            <stop offset="55%" stop-color="#b91c1c"/>
            <stop offset="100%" stop-color="#5c0606"/>
          </linearGradient>
          <linearGradient id="cGold${index}" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#b45309"/>
            <stop offset="50%" stop-color="#fffbeb"/>
            <stop offset="100%" stop-color="#b45309"/>
          </linearGradient>
        </defs>
        <g class="chest-lid">
          <path d="M12 40 C12 16, 120 16, 120 40 Z" fill="url(#cBody${index})" stroke="#fde047" stroke-width="4"/>
          <rect x="28" y="21" width="12" height="19" rx="2" fill="url(#cGold${index})"/>
          <rect x="92" y="21" width="12" height="19" rx="2" fill="url(#cGold${index})"/>
          <rect x="52" y="17" width="28" height="23" rx="5" fill="url(#cGold${index})"/>
          <circle cx="66" cy="28" r="6" fill="#991b1b" stroke="#fef08a" stroke-width="1.5"/>
        </g>
        <rect x="14" y="42" width="104" height="54" rx="11" fill="url(#cBody${index})" stroke="#fde047" stroke-width="4"/>
        <rect x="28" y="42" width="12" height="54" fill="url(#cGold${index})" opacity="0.88"/>
        <rect x="92" y="42" width="12" height="54" fill="url(#cGold${index})" opacity="0.88"/>
        <rect x="57" y="42" width="18" height="54" fill="url(#cGold${index})"/>
        <circle cx="66" cy="61" r="12" fill="#fef08a" stroke="#92400e" stroke-width="2.5"/>
        <text x="66" y="66" text-anchor="middle" font-size="13" font-weight="900" fill="#880808">${index + 1}</text>
      </svg>`;

    if (isCompactRow) {
      return `
        <div id="chest-slot-${index}" class="chest-slot min-h-[4.6rem] h-full ${slotWidthCls}">
          <div class="burst-ring"></div>
          <div class="chest-sealed-box px-4 py-2.5 flex items-center justify-between gap-3 h-full">
            <div class="flex items-center gap-3.5">
              ${chestSvg}
              <div>
                <div class="font-black text-amber-200 text-base tracking-wide">HÒM LỘC #${index + 1}</div>
                <div class="text-xs text-amber-100/80 font-bold">Đang chờ mở khóa...</div>
              </div>
            </div>
            <span class="text-2xl">✨</span>
          </div>
        </div>`;
    }

    return `
      <div id="chest-slot-${index}" class="chest-slot min-h-[12.8rem] h-full ${slotWidthCls}">
        <div class="burst-ring"></div>
        <div class="chest-sealed-box p-4 h-full flex flex-col items-center justify-center gap-2.5 text-center">
          ${chestSvg}
          <div class="font-black text-amber-200 text-base tracking-wider">HÒM LỘC #${index + 1}</div>
          <div class="text-xs text-amber-100/80 font-bold uppercase tracking-widest">Chờ khai mở...</div>
        </div>
      </div>`;
  }

  function buildRevealedWinnerHtml(w, index, isCompactRow) {
    const isNoodle = (w.gift_name || '').toLowerCase().includes('mỳ');
    const gCls = isNoodle ? 'kk-gift-noodle' : 'kk-gift-rice';
    const gIcon = isNoodle ? '🍜' : '🌾';
    const gShort = isNoodle ? 'Mỳ Hảo Hảo' : 'Gạo 5kg';
    const thumbKey = isNoodle ? 'gift_noodle' : 'gift_rice';
    const gThumb = isSlotActive(thumbKey) ? media[thumbKey] : '';
    const gStyle = getSlotInlineStyle(thumbKey);
    const showThumb = stageUi.kkShowGiftThumb !== false;

    if (isCompactRow) {
      return `
        <div class="kk-revealed-card h-full px-3.5 py-2.5 flex items-center justify-between gap-3 min-h-[4.6rem]">
          <div class="flex items-center gap-3 min-w-0">
            <span class="w-8 h-8 rounded-full bg-gradient-to-b from-red-600 to-red-900 border-2 border-amber-300 text-amber-200 font-black text-sm flex items-center justify-center shrink-0 shadow">${index + 1}</span>
            <div class="min-w-0">
              <div class="font-black text-base sm:text-lg text-red-950 truncate">
                <span class="font-mono text-red-700 bg-amber-200/80 px-1.5 py-0.5 rounded mr-1.5 text-sm">${esc(w.emp_id)}</span>${esc(w.full_name)}${w.section ? ` <span class="text-amber-800 font-extrabold">— ${esc(w.section)}</span>` : ''}
              </div>
              <div class="text-xs font-bold text-amber-900/85 truncate mt-0.5">
                ${esc(w.manager_name ? 'QĐ ' + w.manager_name : (w.group_code ? w.group_code.replace('_', ' ') : ''))}
              </div>
            </div>
          </div>
          <div class="shrink-0 flex items-center gap-2 px-3 py-1.5 rounded-xl font-black text-sm whitespace-nowrap ${gCls}">
            ${showThumb && gThumb ? `<img src="${gThumb}" alt="${gShort}" style="${gStyle}" class="w-8 h-8 object-contain" />` : `<span>${gIcon}</span>`}
            <span>${gShort}</span>
          </div>
        </div>`;
    }

    return `
      <div class="kk-revealed-card h-full p-3.5 min-h-[12.8rem] flex flex-col items-center justify-between text-center gap-1.5">
        <div class="w-full flex items-center justify-between">
          <span class="w-7 h-7 rounded-full bg-gradient-to-b from-red-600 to-red-900 border border-amber-300 text-amber-200 font-black text-xs flex items-center justify-center shadow">${index + 1}</span>
          <span class="font-mono font-black text-red-800 bg-amber-200/85 px-2 py-0.5 rounded-md text-base tracking-wider">${esc(w.emp_id)}</span>
        </div>
        <div class="my-0.5 w-full">
          <div class="font-black text-base sm:text-lg text-red-950 leading-snug line-clamp-2">${esc(w.full_name)}</div>
          <div class="text-xs font-extrabold text-amber-900/85 mt-0.5 truncate">${esc(w.section || (w.group_code ? w.group_code.replace('_', ' ') : ''))}</div>
        </div>
        ${showThumb && gThumb ? `<img src="${gThumb}" alt="${gShort}" style="${gStyle}" class="h-14 sm:h-16 object-contain drop-shadow-md" />` : ''}
        <div class="w-full py-1.5 px-2 rounded-xl text-[0.72rem] sm:text-xs font-black whitespace-nowrap truncate ${gCls}">${gIcon} ${esc(w.gift_name)}</div>
      </div>`;
  }

  function getKkBalancedLayout(count) {
    if (count <= 1) return { wrapCls: 'flex justify-center', slotCls: 'w-full max-w-[19rem]' };
    if (count === 2) return { wrapCls: 'flex flex-wrap justify-center gap-6 items-stretch', slotCls: 'w-[calc(50%-0.75rem)] md:w-[17.5rem]' };
    if (count === 3) return { wrapCls: 'flex flex-wrap justify-center gap-5 items-stretch', slotCls: 'w-[calc(50%-0.75rem)] md:w-[17rem]' };
    if (count === 4) return { wrapCls: 'grid grid-cols-2 md:grid-cols-4 gap-4 max-w-5xl mx-auto items-stretch', slotCls: '' };
    if (count === 5) return { wrapCls: 'grid grid-cols-2 md:grid-cols-5 gap-4 items-stretch', slotCls: '' };
    if (count === 6) return { wrapCls: 'grid grid-cols-2 md:grid-cols-3 gap-5 max-w-4xl mx-auto items-stretch', slotCls: '' };
    if (count === 7 || count === 8) return { wrapCls: 'flex flex-wrap justify-center gap-4 items-stretch', slotCls: 'w-[calc(50%-0.5rem)] md:w-[calc(25%-0.75rem)]' };
    if (count === 9) return { wrapCls: 'flex flex-wrap justify-center gap-4 items-stretch', slotCls: 'w-[calc(50%-0.5rem)] md:w-[calc(20%-0.8rem)]' };
    return { wrapCls: 'grid grid-cols-2 md:grid-cols-5 gap-4 items-stretch', slotCls: '' };
  }

  async function showKKExplodingChests(data) {
    lastKkBatch = data.winners || [];
    const s = currentSession;
    const isCompactRow = (stageUi.kkLayout || 'cards_2x5') === 'scroll_2col';
    const baseDelay = Number(stageUi.kkChestRevealDelayMs || 680);

    $('kkSessionTag').textContent = [s.group_code.replace('_', ' '), s.manager_name ? 'QĐ ' + s.manager_name : ''].filter(Boolean).join(' • ');
    $('kkBatchSummary').textContent = `🎁 Đang khai mở ${lastKkBatch.length} Hòm Lộc Hoàng Kim...`;

    const container = $('kkWinnersContainer');
    if (isCompactRow) {
      const half = Math.ceil(lastKkBatch.length / 2);
      container.innerHTML = `
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 md:gap-5 items-stretch">
          <div class="space-y-2.5 flex flex-col justify-center">${lastKkBatch.slice(0, half).map((_, i) => buildSealedChestHtml(i, true)).join('')}</div>
          <div class="space-y-2.5 flex flex-col justify-center md:border-l-2 md:border-amber-500/45 md:pl-5">${lastKkBatch.slice(half).map((_, i) => buildSealedChestHtml(half + i, true)).join('')}</div>
        </div>`;
    } else {
      const layout = getKkBalancedLayout(lastKkBatch.length);
      container.innerHTML = `
        <div class="${layout.wrapCls}">
          ${lastKkBatch.map((_, i) => buildSealedChestHtml(i, false, layout.slotCls)).join('')}
        </div>`;
    }

    $('kkWinnerOverlay').classList.remove('hidden');
    isRevealingChests = true;
    fastRevealRequested = false;
    reportStageStatus({ stageStatus: 'REVEALING_CHESTS' });

    await sleep(320);

    for (let i = 0; i < lastKkBatch.length; i++) {
      if (!isRevealingChests) break;
      const w = lastKkBatch[i];
      const slotEl = $(`chest-slot-${i}`);
      if (!slotEl) continue;

      const shakeMs = fastRevealRequested ? 70 : Math.max(220, Math.round(baseDelay * 0.52));
      const burstMs = fastRevealRequested ? 80 : Math.max(200, Math.round(baseDelay * 0.42));

      slotEl.classList.add('is-shaking');
      if (!fastRevealRequested && window.TetEffects) window.TetEffects.playChestShakeTick();
      await sleep(shakeMs);

      if (!isRevealingChests) break;

      slotEl.classList.remove('is-shaking');
      slotEl.classList.add('is-exploding');
      const rect = slotEl.getBoundingClientRect();
      const isRice = (w.gift_name || '').toLowerCase().includes('gạo');
      if (window.TetEffects) {
        window.TetEffects.burstAt(rect.left + rect.width / 2, rect.top + rect.height / 2, isRice ? 'rice' : 'gold');
        window.TetEffects.playChestExplodePop(i);
      }
      await sleep(burstMs);

      if (!isRevealingChests) break;

      slotEl.classList.remove('is-exploding');
      slotEl.innerHTML = buildRevealedWinnerHtml(w, i, isCompactRow);

      sessionWinners = [{ ...w, won_prize_code: Number(currentSession.prize_code), won_gift_name: w.gift_name }, ...sessionWinners];
      renderScrollLists();
    }

    isRevealingChests = false;
    const noodleCnt = lastKkBatch.filter((w) => (w.gift_name || '').toLowerCase().includes('mỳ')).length;
    const riceCnt = lastKkBatch.length - noodleCnt;
    $('kkBatchSummary').textContent = `🎉 CHÚC MỪNG ${lastKkBatch.length} NHÂN VIÊN TRÚNG GIẢI THỌ  •  🍜 ${noodleCnt} Mỳ Hảo Hảo  •  🌾 ${riceCnt} Gạo 5kg`;

    if (window.TetEffects) {
      window.TetEffects.playWinFanfare(false);
      window.TetEffects.burstFireworks(7);
    }
    reportStageStatus({ stageStatus: 'OVERLAY_OPEN' });
  }

  // ==================== 6. ISOLATED MULTI-SCREEN REMOTE CONTROL & SHORTCUTS ====================
  $('selDate').addEventListener('change', onDateChange);
  $('selGroup').addEventListener('change', onGroupChange);
  $('selPrize').addEventListener('change', onPrizeChange);
  $('selManager').addEventListener('change', onManagerChange);
  $('selShift').addEventListener('change', resolveSession);
  $('btnSpin').addEventListener('click', executeSpin);
  $('btnToggleOverview').addEventListener('click', () => setViewMode(currentViewMode === 'overview' ? 'wheel' : 'overview'));

  document.addEventListener('keydown', (e) => {
    const inInput = ['SELECT', 'INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
    if (e.ctrlKey && e.shiftKey && e.key.toUpperCase() === 'M') {
      e.preventDefault();
      $('mcDock').classList.toggle('hidden');
      return;
    }
    if (!inInput && !e.ctrlKey && !e.altKey && !e.metaKey && e.key.toUpperCase() === 'F') {
      e.preventDefault();
      toggleFullscreen();
      return;
    }
    if (!inInput && (e.key === '+' || e.key === '=')) {
      e.preventDefault();
      applyStageScale(stageScale + 0.05, true);
      return;
    }
    if (!inInput && e.key === '-') {
      e.preventDefault();
      applyStageScale(stageScale - 0.05, true);
      return;
    }
    if (e.code === 'Space' && !inInput) {
      e.preventDefault();
      if (isRevealingChests) fastRevealRequested = true;
      else if (pendingNextSession) performAutoAdvance();
      else if (!$('majorWinnerOverlay').classList.contains('hidden') || !$('kkWinnerOverlay').classList.contains('hidden')) {
        if (!$('btnSpin').disabled) executeSpin();
        else closeOverlays();
      } else {
        executeSpin();
      }
    } else if (e.key === 'Enter' && isRevealingChests) {
      e.preventDefault();
      fastRevealRequested = true;
    } else if (e.key === 'Escape') {
      closeOverlays();
    }
  });

  socket.on('connect', () => {
    socket.emit('stage:register', { screenId: SCREEN_ID });
  });

  let initialSynced = false;
  socket.on('remote:state', (allScreens) => {
    const myState = allScreens?.[SCREEN_ID];
    if (!initialSynced && myState) {
      initialSynced = true;
      if (myState.viewMode) setViewMode(myState.viewMode);
      if (myState.activeSessionId) {
        if (allSessions.length) {
          const s = allSessions.find((x) => Number(x.id) === Number(myState.activeSessionId));
          if (s) selectSessionDirectly(s);
        } else {
          pendingRemoteSessionId = myState.activeSessionId;
        }
      }
    }
  });

  socket.on('stage:command', ({ screenId: cmdScreenId, command, payload }) => {
    if (cmdScreenId && cmdScreenId !== SCREEN_ID) return;

    if (command === 'SET_SESSION' && payload?.sessionId) {
      if (isSpinning || isRevealingChests) return;
      closeOverlays();
      setViewMode('wheel');
      const target = allSessions.find((x) => Number(x.id) === Number(payload.sessionId));
      if (target) {
        selectSessionDirectly(target);
        const meta = prizeMeta[target.prize_code] || {};
        showToast(`🎯 ${meta.shortName || target.prize_name} — ${target.group_code.replace('_', ' ')}${target.manager_name ? ' • QĐ ' + target.manager_name : ''}`, 2800);
      } else {
        init(payload.sessionId);
      }
    } else if (command === 'SET_VIEW') {
      closeOverlays();
      setViewMode(payload?.viewMode || 'wheel');
    } else if (command === 'TRIGGER_SPIN') {
      if (pendingNextSession) performAutoAdvance();
      else executeSpin(true);
    } else if (command === 'CLOSE_OVERLAY') {
      closeOverlays();
    } else if (command === 'FAST_OPEN_CHESTS') {
      fastRevealRequested = true;
    } else if (command === 'BURST_FIREWORKS') {
      if (window.TetEffects) window.TetEffects.burstFireworks(10);
    }
  });

  socket.on('realtime:update', ({ eventType, meta }) => {
    if (eventType === 'MEDIA_UPDATED' && meta) {
      if (meta.media) media = meta.media;
      if (meta.mediaConfig) mediaConfig = meta.mediaConfig;
      if (Array.isArray(meta.customStickers)) customStickers = meta.customStickers;
      if (meta.stageUi) stageUi = meta.stageUi;
      applyMediaAndUi();
      window.TetStageEditor?.onMediaSynced?.();
    } else if (eventType === 'DRAW' && meta?.screenId !== SCREEN_ID) {
      softSyncCounts();
    } else if (eventType === 'VOID' || eventType === 'GENERATE_SESSIONS') {
      init(currentSession?.id);
    }
  });

  // Bridge for Direct Interactive LED Stage Visual Editor (/js/stage-editor.js)
  window.TetStageBridge = {
    getState: () => ({
      media,
      mediaConfig,
      customStickers,
      stageUi,
      viewMode: currentViewMode,
      isBusy: isSpinning || isRevealingChests
    }),
    setViewMode,
    showToast,
    updateSlotLocal: (slot, nextCfg) => {
      mediaConfig[slot] = { ...(mediaConfig[slot] || {}), ...nextCfg };
      if (slot === 'company_logo') {
        const active = isSlotActive('company_logo');
        const dock = $('stageTopLogoDock');
        if (dock) {
          dock.classList.toggle('slot-is-hidden', !active);
          applySlotVars(dock, 'company_logo');
        }
        document.querySelectorAll('[data-logo-pill]').forEach((p) => p.classList.toggle('slot-is-hidden', !active));
        if (active && lastTrimmedLogoSrc !== media.company_logo) {
          lastTrimmedLogoSrc = media.company_logo;
          loadAutoTrimmedLogo(media.company_logo);
        }
        return;
      }
      if (slot === 'mascot') {
        const active = isSlotActive('mascot');
        const anc = $('mascotStageAnchor');
        const mImg = $('stageMascotImg');
        if (mImg && active && mImg.dataset.rawUrl !== media.mascot) {
          mImg.src = media.mascot;
          mImg.dataset.rawUrl = media.mascot;
        }
        if (anc) {
          anc.classList.toggle('slot-is-hidden', !active);
          applySlotVars(anc, 'mascot');
        }
        return;
      }
      if (slot === 'stage_bg') {
        const active = isSlotActive('stage_bg');
        const bgEl = $('customBgLayer');
        if (bgEl) {
          bgEl.classList.toggle('slot-is-hidden', !active);
          if (active && bgEl.dataset.rawUrl !== media.stage_bg) {
            bgEl.style.backgroundImage = `url('${media.stage_bg}')`;
            bgEl.dataset.rawUrl = media.stage_bg;
          }
          applySlotVars(bgEl, 'stage_bg');
        }
        return;
      }
      document.querySelectorAll(`[data-media="${slot}"]`).forEach((img) => {
        const active = isSlotActive(slot);
        img.classList.toggle('slot-is-hidden', !active);
        if (active) {
          if (img.dataset.rawUrl !== media[slot]) {
            img.src = media[slot];
            img.dataset.rawUrl = media[slot];
          }
          applySlotVars(img, slot);
        }
      });
      document.querySelectorAll(`[data-thumb-box="${slot}"]`).forEach((box) => {
        box.classList.toggle('slot-is-hidden', !isSlotActive(slot));
      });
      if (slot === 'title_banner') {
        const isImgMode = stageUi.bannerMode === 'image';
        document.querySelectorAll('[data-banner-image]').forEach((el) => el.classList.toggle('hidden', !(isImgMode && isSlotActive('title_banner'))));
      }
    },
    updateStickerLocal: (id, patch) => {
      const idx = (customStickers || []).findIndex((s) => s.id === id);
      if (idx === -1) return;
      const prev = customStickers[idx];
      const next = { ...prev, ...patch };
      customStickers[idx] = next;
      if (patch.layer !== undefined || patch.visible !== undefined || patch.animation !== undefined) {
        renderCustomStickers();
        return;
      }
      const el = document.querySelector(`[data-sticker-id="${CSS.escape ? CSS.escape(id) : id}"]`);
      if (!el) {
        renderCustomStickers();
        return;
      }
      const w = Math.max(2, Math.min(65, Number(next.widthRem || 10)));
      const op = Math.max(0.15, Math.min(1, Number(next.opacity ?? 1)));
      if (next.position === 'custom_xy') {
        el.style.top = `${Number(next.y ?? 50)}%`;
        el.style.left = `calc(${Number(next.x ?? 50)}% - ${w / 2}rem)`;
        el.style.right = 'auto';
        el.style.bottom = 'auto';
        el.style.marginLeft = '0';
      }
      el.style.width = `${w}rem`;
      el.style.opacity = String(op);
    },
    applyServerMedia: (payload = {}) => {
      if (payload.media) media = payload.media;
      if (payload.mediaConfig) mediaConfig = payload.mediaConfig;
      if (Array.isArray(payload.customStickers)) customStickers = payload.customStickers;
      if (payload.stageUi) stageUi = payload.stageUi;
      applyMediaAndUi();
    }
  };

  init().then(() => {
    window.TetStageEditor?.onStageReady?.();
  });
})();
