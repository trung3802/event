(() => {
  let fwEnabled = true;
  let petalsEnabled = true;
  let soundEnabled = true;

  // ==================== 1. WEB AUDIO API GALA SOUND ENGINE (100% OFFLINE) ====================
  let audioCtx = null;
  function getAudio() {
    if (!soundEnabled) return null;
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function playWheelTick(pitch = 720) {
    const ctx = getAudio();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Wooden/metallic peg click + warm harmonic overtone
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(165, now + 0.042);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.048);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.052);

    const bell = ctx.createOscillator();
    const bGain = ctx.createGain();
    bell.type = 'sine';
    bell.frequency.setValueAtTime(pitch * 1.9, now);
    bGain.gain.setValueAtTime(0.04, now);
    bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
    bell.connect(bGain);
    bGain.connect(ctx.destination);
    bell.start(now);
    bell.stop(now + 0.035);
  }

  function playSlotRollTick(step = 0) {
    const ctx = getAudio();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(480 + step * 34, now);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  function playLeverPull() {
    const ctx = getAudio();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Mechanical ratchet pull down + spring clack
    [0, 0.045, 0.09, 0.14].forEach((offset, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(320 - idx * 38, now + offset);
      osc.frequency.exponentialRampToValueAtTime(110, now + offset + 0.038);
      gain.gain.setValueAtTime(0.12, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.042);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.046);
    });

    const spring = ctx.createOscillator();
    const sGain = ctx.createGain();
    spring.type = 'triangle';
    spring.frequency.setValueAtTime(220, now + 0.2);
    spring.frequency.exponentialRampToValueAtTime(580, now + 0.34);
    sGain.gain.setValueAtTime(0.14, now + 0.2);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    spring.connect(sGain);
    sGain.connect(ctx.destination);
    spring.start(now + 0.2);
    spring.stop(now + 0.38);
  }

  function playReelLock(reelIndex = 0, isFinal = false) {
    const ctx = getAudio();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1. Deep mechanical drum lock thud
    const thud = ctx.createOscillator();
    const tGain = ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(175, now);
    thud.frequency.exponentialRampToValueAtTime(48, now + 0.11);
    tGain.gain.setValueAtTime(isFinal ? 0.32 : 0.22, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    thud.connect(tGain);
    tGain.connect(ctx.destination);
    thud.start(now);
    thud.stop(now + 0.14);

    // 2. Ascending pentatonic golden chime across reels 1 -> 6
    const notes = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
    const baseFreq = notes[Math.max(0, Math.min(notes.length - 1, reelIndex))];
    const chord = isFinal ? [baseFreq, baseFreq * 1.25, baseFreq * 1.5, baseFreq * 2] : [baseFreq, baseFreq * 1.5];

    chord.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now);
      const dur = isFinal ? 0.55 : 0.24;
      g.gain.setValueAtTime((isFinal ? 0.18 : 0.13) / (idx + 1), now);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    });
  }

  function playChestShakeTick() {
    const ctx = getAudio();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.15);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  function playChestExplodePop(index = 0) {
    const ctx = getAudio();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1. Crisp celebratory burst
    const bufSize = Math.floor(ctx.sampleRate * 0.12);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufSize * 0.22));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1150;
    const nGain = ctx.createGain();
    nGain.gain.value = 0.2;
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(ctx.destination);
    noise.start(now);

    // 2. Ascending golden chime chord per box (1..10)
    const scale = [523.25, 587.33, 659.25, 698.46, 783.99, 880.0, 987.77, 1046.5, 1174.66, 1318.5];
    const freq = scale[index % scale.length];
    [freq, freq * 1.5].forEach((f, k) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = k === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, now);
      g.gain.setValueAtTime(k === 0 ? 0.15 : 0.06, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.32);
    });
  }

  function playWinFanfare(isMajor = true) {
    const ctx = getAudio();
    if (!ctx) return;
    const melody = isMajor
      ? [
          { f: [523.25, 659.25], t: 0,    d: 0.14 },
          { f: [659.25, 783.99], t: 0.13, d: 0.14 },
          { f: [783.99, 987.77], t: 0.26, d: 0.16 },
          { f: [1046.5, 1318.5], t: 0.41, d: 0.26 },
          { f: [783.99, 1046.5], t: 0.66, d: 0.16 },
          { f: [1046.5, 1318.5, 1567.98], t: 0.82, d: 0.95 }
        ]
      : [
          { f: [523.25], t: 0,    d: 0.12 },
          { f: [659.25], t: 0.11, d: 0.12 },
          { f: [783.99], t: 0.22, d: 0.14 },
          { f: [1046.5, 1318.5], t: 0.35, d: 0.72 }
        ];

    melody.forEach((step, idx) => {
      const start = ctx.currentTime + step.t;
      const isLast = idx === melody.length - 1;
      step.f.forEach((freq, hIdx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = isLast && hIdx === 0 ? 'sawtooth' : 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        const peak = (isLast ? 0.14 : 0.13) / (hIdx + 1);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(peak, start + 0.022);
        gain.gain.exponentialRampToValueAtTime(0.001, start + step.d);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + step.d + 0.04);
      });
    });
  }

  function playFireworkPop() {
    const ctx = getAudio();
    if (!ctx) return;
    const bufSize = Math.floor(ctx.sampleRate * 0.11);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufSize * 0.25));
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 920;
    const gain = ctx.createGain();
    gain.gain.value = 0.075;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start();
  }

  // ==================== 2. 60FPS ROYAL FIREWORKS, CONFETTI & BLOSSOM ENGINE ====================
  const fwCanvas = document.getElementById('fireworksCanvas');
  const fwCtx = fwCanvas ? fwCanvas.getContext('2d', { alpha: true }) : null;
  const petalCanvas = document.getElementById('petalsCanvas');
  const petalCtx = petalCanvas ? petalCanvas.getContext('2d', { alpha: true }) : null;

  const rockets = [];
  const sparks = [];
  const confetti = [];
  const petals = [];
  const embers = [];

  const MAX_SPARKS = 420;
  const MAX_CONFETTI = 160;
  const FW_COLORS = ['#fde047', '#fbbf24', '#fb7185', '#f472b6', '#38bdf8', '#34d399', '#fffbeb', '#f97316'];

  function resizeCanvases() {
    if (fwCanvas) { fwCanvas.width = window.innerWidth; fwCanvas.height = window.innerHeight; }
    if (petalCanvas) { petalCanvas.width = window.innerWidth; petalCanvas.height = window.innerHeight; }
  }

  function launchRocket(xRatio, targetYRatio, withSound = false) {
    if (!fwCanvas || rockets.length > 14) return;
    const x = (xRatio ?? (0.1 + Math.random() * 0.8)) * fwCanvas.width;
    const targetY = (targetYRatio ?? (0.1 + Math.random() * 0.34)) * fwCanvas.height;
    const dist = (fwCanvas.height + 10) - targetY;
    const vy = -Math.max(10.5, Math.min(18, Math.sqrt(dist * 0.34)));
    rockets.push({
      x,
      y: fwCanvas.height + 10,
      vx: (Math.random() - 0.5) * 2.2,
      vy,
      targetY,
      color: FW_COLORS[Math.floor(Math.random() * FW_COLORS.length)],
      withSound
    });
  }

  function pushSpark(s) {
    if (sparks.length >= MAX_SPARKS) sparks.shift();
    sparks.push(s);
  }

  function explodeRocket(r) {
    const count = 46 + Math.floor(Math.random() * 24);
    const secondColor = FW_COLORS[Math.floor(Math.random() * FW_COLORS.length)];
    const scale = Math.max(1, Math.min(2.1, fwCanvas.width / 1600));
    if (r.withSound) playFireworkPop();

    // Outer chrysanthemum burst
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.14;
      const speed = (2.2 + Math.random() * 5.6) * scale;
      pushSpark({
        x: r.x,
        y: r.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        alpha: 1,
        decay: 0.015 + Math.random() * 0.014,
        size: (2.2 + Math.random() * 2.4) * scale,
        color: i % 3 === 0 ? secondColor : r.color,
        shard: false,
        strobe: i % 5 === 0
      });
    }

    // Inner bright golden pistil core
    for (let j = 0; j < 16; j++) {
      const angle = (Math.PI * 2 * j) / 16;
      const speed = (1.1 + Math.random() * 2.0) * scale;
      pushSpark({
        x: r.x,
        y: r.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        alpha: 1,
        decay: 0.024,
        size: 2.0 * scale,
        color: '#fffef0',
        shard: false,
        strobe: true
      });
    }
  }

  function burstAt(x, y, theme = 'gold') {
    if (!fwCanvas) return;
    const scale = Math.max(1, Math.min(2.0, fwCanvas.width / 1600));
    const palette = theme === 'rice'
      ? ['#34d399', '#fde047', '#a7f3d0', '#fbbf24', '#ffffff']
      : ['#fde047', '#f59e0b', '#ef4444', '#fb923c', '#ffffff'];

    for (let i = 0; i < 40; i++) {
      const angle = (Math.PI * 2 * i) / 40 + (Math.random() - 0.5) * 0.25;
      const speed = (2.6 + Math.random() * 7.2) * scale;
      pushSpark({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.6 * scale,
        alpha: 1,
        decay: 0.02 + Math.random() * 0.015,
        size: (3.0 + Math.random() * 3.5) * scale,
        color: palette[i % palette.length],
        shard: i % 2 === 0,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.3
      });
    }
  }

  function burstConfetti(amount = 95) {
    if (!fwCanvas || !fwEnabled) return;
    const scale = Math.max(1, Math.min(2.0, fwCanvas.width / 1600));
    const colors = ['#fde047', '#f59e0b', '#ef4444', '#fffbeb', '#fb7185', '#34d399'];
    for (let i = 0; i < amount; i++) {
      if (confetti.length >= MAX_CONFETTI) confetti.shift();
      const fromLeft = i % 2 === 0;
      confetti.push({
        x: fromLeft ? fwCanvas.width * (0.12 + Math.random() * 0.25) : fwCanvas.width * (0.63 + Math.random() * 0.25),
        y: fwCanvas.height * (0.18 + Math.random() * 0.25),
        vx: ((fromLeft ? 1 : -1) * (1.5 + Math.random() * 5.5) + (Math.random() - 0.5) * 3) * scale,
        vy: -(3.5 + Math.random() * 6.5) * scale,
        w: (7 + Math.random() * 6) * scale,
        h: (4 + Math.random() * 4) * scale,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.18,
        flip: Math.random() * Math.PI * 2,
        vflip: 0.09 + Math.random() * 0.14,
        alpha: 1,
        color: colors[i % colors.length]
      });
    }
  }

  function burstFireworks(count = 6) {
    if (!fwEnabled) return;
    if (count >= 8) burstConfetti(110);
    else if (count >= 5) burstConfetti(60);

    for (let i = 0; i < count; i++) {
      setTimeout(() => {
        launchRocket(0.1 + Math.random() * 0.8, 0.1 + Math.random() * 0.32, i < 4);
      }, i * 200);
    }
  }

  function initPetalsAndEmbers() {
    if (!petalCanvas) return;
    const scale = Math.max(1, Math.min(2.0, window.innerWidth / 1600));
    petals.length = 0;
    for (let i = 0; i < 32; i++) {
      petals.push({
        x: Math.random() * window.innerWidth,
        y: Math.random() * window.innerHeight,
        r: (5.5 + Math.random() * 5.5) * scale,
        vx: (-0.35 + Math.random() * 0.9) * scale,
        vy: (0.65 + Math.random() * 1.15) * scale,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.032,
        spin: Math.random() * Math.PI * 2,
        kind: i % 7 === 0 ? 'coin' : (i % 2 === 0 ? 'peach' : 'apricot')
      });
    }

    embers.length = 0;
    for (let i = 0; i < 26; i++) {
      embers.push({
        x: Math.random() * window.innerWidth,
        y: Math.random() * window.innerHeight,
        r: (1.5 + Math.random() * 2.8) * scale,
        vy: -(0.3 + Math.random() * 0.75) * scale,
        phase: Math.random() * Math.PI * 2
      });
    }
  }

  function drawFivePetalFlower(ctx, r, isPeach) {
    ctx.fillStyle = isPeach ? 'rgba(253, 164, 175, 0.88)' : 'rgba(253, 224, 71, 0.9)';
    for (let k = 0; k < 5; k++) {
      const a = (Math.PI * 2 * k) / 5;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r * 0.56, Math.sin(a) * r * 0.56, r * 0.48, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = isPeach ? '#fef08a' : '#dc2626';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.24, 0, Math.PI * 2);
    ctx.fill();
  }

  let lastTs = 0;
  let lastAmbientFw = 0;

  function animateEffects(ts) {
    requestAnimationFrame(animateEffects);
    if (document.hidden) { lastTs = ts; return; }
    const dt = lastTs ? Math.min(2.2, (ts - lastTs) / 16.667) : 1;
    lastTs = ts;

    if (fwCtx && fwCanvas) {
      if (rockets.length || sparks.length || confetti.length) {
        fwCtx.globalCompositeOperation = 'destination-out';
        fwCtx.fillStyle = 'rgba(0, 0, 0, 0.24)';
        fwCtx.fillRect(0, 0, fwCanvas.width, fwCanvas.height);
        fwCtx.globalCompositeOperation = 'lighter';
      } else {
        fwCtx.clearRect(0, 0, fwCanvas.width, fwCanvas.height);
      }

      if (fwEnabled && ts - lastAmbientFw > 2100) {
        lastAmbientFw = ts;
        launchRocket(Math.random() < 0.5 ? 0.06 + Math.random() * 0.17 : 0.77 + Math.random() * 0.17, 0.1 + Math.random() * 0.28, false);
      }

      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i];
        r.x += r.vx * dt;
        r.y += r.vy * dt;
        r.vy += 0.13 * dt;
        fwCtx.fillStyle = r.color;
        fwCtx.beginPath();
        fwCtx.arc(r.x, r.y, 2.6, 0, Math.PI * 2);
        fwCtx.fill();
        if (r.y <= r.targetY || r.vy >= -1) {
          explodeRocket(r);
          rockets.splice(i, 1);
        }
      }

      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.vy += 0.085 * dt;
        s.vx *= Math.pow(0.985, dt);
        s.alpha -= s.decay * dt;
        if (s.alpha <= 0) { sparks.splice(i, 1); continue; }
        const flicker = s.strobe ? (0.55 + 0.45 * Math.sin(ts * 0.04 + i)) : 1;
        fwCtx.globalAlpha = s.alpha * flicker;
        fwCtx.fillStyle = s.color;
        if (s.shard) {
          s.rot += s.vrot * dt;
          fwCtx.save();
          fwCtx.translate(s.x, s.y);
          fwCtx.rotate(s.rot);
          fwCtx.fillRect(-s.size, -s.size * 0.55, s.size * 2, s.size * 1.1);
          fwCtx.restore();
        } else {
          fwCtx.beginPath();
          fwCtx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
          fwCtx.fill();
        }
      }

      // 3D Metallic Confetti Streamers
      fwCtx.globalCompositeOperation = 'source-over';
      for (let i = confetti.length - 1; i >= 0; i--) {
        const c = confetti[i];
        c.x += (c.vx + Math.sin(ts * 0.004 + i) * 0.5) * dt;
        c.y += c.vy * dt;
        c.vy = Math.min(4.2, c.vy + 0.14 * dt);
        c.vx *= Math.pow(0.985, dt);
        c.rot += c.vrot * dt;
        c.flip += c.vflip * dt;
        if (c.y > fwCanvas.height * 0.78) c.alpha -= 0.025 * dt;
        if (c.alpha <= 0 || c.y > fwCanvas.height + 30) { confetti.splice(i, 1); continue; }

        fwCtx.save();
        fwCtx.globalAlpha = Math.max(0, c.alpha);
        fwCtx.translate(c.x, c.y);
        fwCtx.rotate(c.rot);
        fwCtx.scale(1, Math.max(0.2, Math.abs(Math.cos(c.flip))));
        fwCtx.fillStyle = c.color;
        fwCtx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
        fwCtx.restore();
      }
      fwCtx.globalAlpha = 1;
    }

    if (petalCtx && petalCanvas) {
      petalCtx.clearRect(0, 0, petalCanvas.width, petalCanvas.height);

      // Subtle rising golden stage bokeh embers
      for (let i = 0; i < embers.length; i++) {
        const e = embers[i];
        e.y += e.vy * dt;
        e.x += Math.sin(ts * 0.0012 + e.phase) * 0.25 * dt;
        if (e.y < -12) { e.y = petalCanvas.height + 12; e.x = Math.random() * petalCanvas.width; }
        const glowAlpha = 0.22 + 0.28 * Math.sin(ts * 0.003 + e.phase);
        petalCtx.fillStyle = `rgba(254, 240, 138, ${glowAlpha.toFixed(2)})`;
        petalCtx.beginPath();
        petalCtx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
        petalCtx.fill();
      }

      if (petalsEnabled) {
        for (let i = 0; i < petals.length; i++) {
          const p = petals[i];
          p.x += (p.vx + Math.sin(ts * 0.001 + p.y * 0.01) * 0.38) * dt;
          p.y += p.vy * dt;
          p.rot += p.vrot * dt;
          p.spin += 0.045 * dt;
          if (p.y > petalCanvas.height + 20) { p.y = -20; p.x = Math.random() * petalCanvas.width; }
          if (p.x > petalCanvas.width + 20) p.x = -20;
          if (p.x < -20) p.x = petalCanvas.width + 20;

          petalCtx.save();
          petalCtx.translate(p.x, p.y);
          petalCtx.rotate(p.rot);
          if (p.kind === 'coin') {
            petalCtx.scale(Math.max(0.28, Math.abs(Math.cos(p.spin))), 1);
            petalCtx.fillStyle = '#fbbf24';
            petalCtx.beginPath();
            petalCtx.arc(0, 0, p.r, 0, Math.PI * 2);
            petalCtx.fill();
            petalCtx.strokeStyle = '#fef08a';
            petalCtx.lineWidth = 1.4;
            petalCtx.stroke();
            petalCtx.fillStyle = '#991b1b';
            petalCtx.fillRect(-p.r * 0.28, -p.r * 0.28, p.r * 0.56, p.r * 0.56);
          } else {
            drawFivePetalFlower(petalCtx, p.r, p.kind === 'peach');
          }
          petalCtx.restore();
        }
      }
    }
  }

  window.addEventListener('resize', () => {
    resizeCanvases();
    initPetalsAndEmbers();
  });
  resizeCanvases();
  initPetalsAndEmbers();
  requestAnimationFrame(animateEffects);

  window.TetEffects = {
    configure({ enableFireworks, enablePetals, enableSound }) {
      if (enableFireworks !== undefined) fwEnabled = Boolean(enableFireworks);
      if (enablePetals !== undefined) petalsEnabled = Boolean(enablePetals);
      if (enableSound !== undefined) soundEnabled = Boolean(enableSound);
    },
    burstFireworks,
    burstConfetti,
    burstAt,
    playWheelTick,
    playSlotRollTick,
    playLeverPull,
    playReelLock,
    playChestShakeTick,
    playChestExplodePop,
    playWinFanfare
  };
})();
