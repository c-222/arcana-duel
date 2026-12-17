/**
 * 《双面神谕 · Two Faced Oracle》商业级视听特效引擎 (v3.0)
 * - 全面启用 globalCompositeOperation = 'lighter' + 5 类离屏高光图集预渲染：
 *   softGlow（柔光球）/ starFlare（十字星芒）/ sparkStreak（尖锐火花）/ feather（黑金羽毛）/ shard（破碎晶刃）
 * - 强制三层堆叠发光笔触（外晕 16–26px / 主题主体 6–10px / 纯白炽核 2–3.5px），零 shadowBlur 稳跑 60fps
 * - 三段式节奏编排（0–180ms 蓄力吸光 -> 180–250ms Impact Frame 反差冲击帧+顿帧 -> 250–1100ms 爆发余韵）
 * - 全面重构 T1/T2/T3 与六大 T3 独立奇观（零圆环复用）+ 兼容 801×364 横屏与 Node 无头压测
 */
(function (root) {
  const VFX_STORAGE_KEY = 'arcana_duel_vfx_mode';
  const LEGACY_MOTION_KEY = 'arcana_reduced_motion';
  const MAX_PARTICLES = 240;

  let canvas = null;
  let ctx = null;
  let fgCanvas = null;
  let fgCtx = null;
  let fgDirty = false;
  let dimEl = null;
  let impactEl = null;
  let flashEl = null;
  let crimsonVigEl = null;
  let chromaticEl = null;
  let cutinEl = null;

  let width = 1280;
  let height = 720;
  let rafId = 0;
  let running = false;
  let lastTime = 0;
  let paused = false;
  let timeScale = 1.0;
  let vfxMode = loadInitialVfxMode();

  // 各独立渲染实体队列
  const particles = [];
  const fgParticles = [];
  const shockwaves = [];
  const cometRibbons = [];
  const curtains = [];
  const slashBlades = [];
  const hexWalls = [];
  const whips = [];
  const clawMarks = [];
  const crossLocks = [];
  const fogClouds = [];
  const tendrils = [];
  const bolts = [];
  const cracks = [];
  const glassShards = [];
  const pillars = [];
  const rifts = [];

  // 5 类离屏图集缓存：atlas[kind][theme]
  const atlas = {
    softGlow: Object.create(null),
    starFlare: Object.create(null),
    sparkStreak: Object.create(null),
    feather: Object.create(null),
    shard: Object.create(null)
  };
  let atlasReady = false;

  const THEMES = {
    gold: { hex: '#ffd97d', mid: 'rgba(255, 206, 86, 0.85)', outer: 'rgba(255, 168, 36, 0.34)', core: '#fffdf2', dark: '#3d2406' },
    violet: { hex: '#c875ff', mid: 'rgba(182, 92, 255, 0.86)', outer: 'rgba(130, 38, 235, 0.36)', core: '#fbf0ff', dark: '#1e0836' },
    crimson: { hex: '#ff4d6d', mid: 'rgba(255, 62, 102, 0.88)', outer: 'rgba(220, 18, 62, 0.36)', core: '#fff2f5', dark: '#320412' },
    cyan: { hex: '#7ceeff', mid: 'rgba(102, 224, 255, 0.86)', outer: 'rgba(32, 174, 240, 0.34)', core: '#f2fdff', dark: '#082636' },
    emerald: { hex: '#a8ff78', mid: 'rgba(132, 240, 128, 0.82)', outer: 'rgba(116, 42, 198, 0.38)', core: '#f6ffe8', dark: '#142610' },
    white: { hex: '#ffffff', mid: 'rgba(232, 244, 255, 0.88)', outer: 'rgba(184, 222, 255, 0.34)', core: '#ffffff', dark: '#242b38' }
  };

  // 物理阻尼弹簧震屏状态
  const shakeState = {
    active: false,
    amp: 0,
    angleAmp: 0,
    phase: 0,
    rafId: 0,
    lastTs: 0,
    dirX: 0,
    dirY: 0,
    circular: false,
    board: null
  };

  let hitstopTimer = null;
  let impactTimer = null;
  let dimTimer = null;
  let crimsonVigTimer = null;
  let chromaticTimer = null;
  let cutinTimer = null;
  let hueInvertTimer = null;
  const activeTimers = new Set();

  function scheduleTimer(fn, delayMs) {
    const id = setTimeout(() => {
      activeTimers.delete(id);
      fn();
    }, scaleMs(delayMs));
    activeTimers.add(id);
    return id;
  }

  function loadInitialVfxMode() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const saved = window.localStorage.getItem(VFX_STORAGE_KEY);
        if (saved === 'reduced' || saved === 'full') return saved;
        const legacy = window.localStorage.getItem(LEGACY_MOTION_KEY);
        if (legacy === '1') return 'reduced';
        if (legacy === '0') return 'full';
      }
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'reduced';
      }
    } catch (_) {}
    return 'full';
  }

  function persistVfxMode(mode) {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(VFX_STORAGE_KEY, mode);
        window.localStorage.setItem(LEGACY_MOTION_KEY, mode === 'reduced' ? '1' : '0');
      }
    } catch (_) {}
  }

  function isReduced() {
    if (vfxMode === 'reduced') return true;
    try {
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return true;
      }
    } catch (_) {}
    return false;
  }

  function getMode() {
    return vfxMode;
  }

  function setMode(mode) {
    vfxMode = mode === 'reduced' ? 'reduced' : 'full';
    persistVfxMode(vfxMode);
    if (isReduced()) clearAllEffects();
  }

  function setReducedMotion(flag) {
    setMode(flag ? 'reduced' : 'full');
  }

  function setTimeScale(scale) {
    const n = Number(scale);
    timeScale = Number.isFinite(n) && n > 0.05 && n <= 3 ? n : 1.0;
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.style.setProperty('--vfx-time-scale', String(timeScale));
    }
  }

  function getTimeScale() {
    return timeScale;
  }

  function scaleMs(ms) {
    return Math.max(12, Math.round(ms / timeScale));
  }

  function setPaused(flag) {
    paused = !!flag;
    if (paused) {
      stopLoop();
    } else if (hasActiveEffects()) {
      ensureLoop();
    }
  }

  function hasActiveEffects() {
    return (
      particles.length > 0 ||
      fgParticles.length > 0 ||
      shockwaves.length > 0 ||
      cometRibbons.length > 0 ||
      curtains.length > 0 ||
      slashBlades.length > 0 ||
      hexWalls.length > 0 ||
      whips.length > 0 ||
      clawMarks.length > 0 ||
      crossLocks.length > 0 ||
      fogClouds.length > 0 ||
      tendrils.length > 0 ||
      bolts.length > 0 ||
      cracks.length > 0 ||
      glassShards.length > 0 ||
      pillars.length > 0 ||
      rifts.length > 0
    );
  }

  function clearAllEffects() {
    particles.length = 0;
    fgParticles.length = 0;
    shockwaves.length = 0;
    cometRibbons.length = 0;
    curtains.length = 0;
    slashBlades.length = 0;
    hexWalls.length = 0;
    whips.length = 0;
    clawMarks.length = 0;
    crossLocks.length = 0;
    fogClouds.length = 0;
    tendrils.length = 0;
    bolts.length = 0;
    cracks.length = 0;
    glassShards.length = 0;
    pillars.length = 0;
    rifts.length = 0;
    if (fgCtx) {
      try { fgCtx.clearRect(0, 0, width, height); } catch (_) {}
      fgDirty = false;
    }
    activeTimers.forEach((id) => clearTimeout(id));
    activeTimers.clear();
    stopLoop();
    stopShake();
    [dimTimer, impactTimer, hitstopTimer, crimsonVigTimer, chromaticTimer, cutinTimer, hueInvertTimer].forEach((t) => {
      if (t) clearTimeout(t);
    });
    dimTimer = impactTimer = hitstopTimer = crimsonVigTimer = chromaticTimer = cutinTimer = hueInvertTimer = null;
    if (dimEl) dimEl.classList.remove('is-active');
    if (impactEl) impactEl.classList.remove('is-active');
    if (flashEl) flashEl.classList.remove('is-active');
    if (crimsonVigEl) crimsonVigEl.classList.remove('is-active');
    if (chromaticEl) chromaticEl.classList.remove('is-active');
    if (cutinEl) {
      cutinEl.classList.add('hidden');
      cutinEl.classList.remove('is-active');
      cutinEl.innerHTML = '';
    }
    if (typeof document !== 'undefined') {
      const ts = document.getElementById('table-screen');
      if (ts) ts.classList.remove('is-vfx-hitstop', 'is-vfx-chromatic', 'is-vfx-hue-invert', 'is-vfx-impact');
    }
    if (ctx) {
      try {
        ctx.clearRect(0, 0, width, height);
      } catch (_) {}
    }
  }

  function stopLoop() {
    if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    rafId = 0;
    running = false;
  }

  // ==================== 五大离屏柔光贴图预渲染（零 shadowBlur） ====================

  function createOffscreen(w, h, drawFn) {
    try {
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const octx = off.getContext && off.getContext('2d');
      if (!octx) return null;
      drawFn(octx, w, h);
      return off;
    } catch (_) {
      return null;
    }
  }

  function initGlowAtlas() {
    if (atlasReady || typeof document === 'undefined') return;
    atlasReady = true;

    Object.keys(THEMES).forEach((key) => {
      const th = THEMES[key];

      // 1. softGlow（柔和径向光球 72x72）
      atlas.softGlow[key] = createOffscreen(72, 72, (o, w, h) => {
        const half = w / 2;
        const g = o.createRadialGradient(half, half, 0, half, half, half);
        g.addColorStop(0, th.core);
        g.addColorStop(0.18, th.mid);
        g.addColorStop(0.55, th.outer);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        o.fillStyle = g;
        o.fillRect(0, 0, w, h);
      });

      // 2. starFlare（十字锋锐星芒 96x96）
      atlas.starFlare[key] = createOffscreen(96, 96, (o, w, h) => {
        const cx = w / 2;
        const cy = h / 2;
        const g = o.createRadialGradient(cx, cy, 0, cx, cy, cx * 0.65);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.24, th.mid);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        o.fillStyle = g;
        o.fillRect(0, 0, w, h);

        const drawSpike = (rx, ry, col, a) => {
          o.save();
          o.globalAlpha = a;
          o.fillStyle = col;
          o.beginPath();
          o.moveTo(cx, cy - ry);
          o.lineTo(cx + rx, cy);
          o.lineTo(cx, cy + ry);
          o.lineTo(cx - rx, cy);
          o.closePath();
          o.fill();
          o.restore();
        };
        drawSpike(4.5, 45, th.hex, 0.85);
        drawSpike(45, 4.5, th.hex, 0.85);
        drawSpike(2.2, 34, '#ffffff', 0.96);
        drawSpike(34, 2.2, '#ffffff', 0.96);
        // 斜向短芒
        o.save();
        o.translate(cx, cy);
        o.rotate(Math.PI / 4);
        o.translate(-cx, -cy);
        drawSpike(2.4, 22, th.hex, 0.65);
        drawSpike(22, 2.4, th.hex, 0.65);
        o.restore();
      });

      // 3. sparkStreak（尖锐飞火光针 72x24，头朝 +X）
      atlas.sparkStreak[key] = createOffscreen(72, 24, (o, w, h) => {
        const cy = h / 2;
        const halo = o.createRadialGradient(w * 0.72, cy, 0, w * 0.56, cy, w * 0.48);
        halo.addColorStop(0, th.mid);
        halo.addColorStop(1, 'rgba(0,0,0,0)');
        o.fillStyle = halo;
        o.fillRect(0, 0, w, h);

        o.fillStyle = th.hex;
        o.beginPath();
        o.moveTo(w - 4, cy);
        o.lineTo(w * 0.65, cy + 4.8);
        o.lineTo(2, cy);
        o.lineTo(w * 0.65, cy - 4.8);
        o.closePath();
        o.fill();

        o.fillStyle = '#ffffff';
        o.beginPath();
        o.moveTo(w - 6, cy);
        o.lineTo(w * 0.68, cy + 2.0);
        o.lineTo(14, cy);
        o.lineTo(w * 0.68, cy - 2.0);
        o.closePath();
        o.fill();
      });

      // 4. feather（黑金/堕天剑羽 64x36）
      atlas.feather[key] = createOffscreen(64, 36, (o, w, h) => {
        const cy = h / 2;
        const halo = o.createRadialGradient(w * 0.5, cy, 2, w * 0.5, cy, 30);
        halo.addColorStop(0, th.outer);
        halo.addColorStop(1, 'rgba(0,0,0,0)');
        o.fillStyle = halo;
        o.fillRect(0, 0, w, h);

        // 暗羽主体+金/主题发光描边羽刃
        o.fillStyle = th.dark;
        o.strokeStyle = th.hex;
        o.lineWidth = 2.0;
        o.beginPath();
        o.moveTo(6, cy + 2);
        o.quadraticCurveTo(w * 0.34, cy - 13, w - 4, cy - 2);
        o.quadraticCurveTo(w * 0.62, cy + 12, 18, cy + 6);
        o.lineTo(24, cy + 2);
        o.closePath();
        o.fill();
        o.stroke();

        // 羽轴炽白高光
        o.strokeStyle = '#ffffff';
        o.lineWidth = 1.4;
        o.beginPath();
        o.moveTo(8, cy + 1);
        o.quadraticCurveTo(w * 0.52, cy - 3, w - 6, cy - 1.5);
        o.stroke();
      });

      // 5. shard（多面折光破碎晶体 48x48）
      atlas.shard[key] = createOffscreen(48, 48, (o, w, h) => {
        const cx = w / 2;
        const cy = h / 2;
        const halo = o.createRadialGradient(cx, cy, 0, cx, cy, 22);
        halo.addColorStop(0, th.mid);
        halo.addColorStop(1, 'rgba(0,0,0,0)');
        o.fillStyle = halo;
        o.fillRect(0, 0, w, h);

        o.fillStyle = th.hex;
        o.beginPath();
        o.moveTo(cx, 5);
        o.lineTo(w - 9, cy - 4);
        o.lineTo(cx + 5, h - 5);
        o.lineTo(9, cy + 6);
        o.closePath();
        o.fill();

        // 晶面切分高光
        o.fillStyle = '#ffffff';
        o.globalAlpha = 0.85;
        o.beginPath();
        o.moveTo(cx, 6);
        o.lineTo(w - 11, cy - 4);
        o.lineTo(cx, cy + 2);
        o.closePath();
        o.fill();

        o.globalAlpha = 0.96;
        o.strokeStyle = '#ffffff';
        o.lineWidth = 1.6;
        o.beginPath();
        o.moveTo(cx, 5);
        o.lineTo(w - 9, cy - 4);
        o.lineTo(cx + 5, h - 5);
        o.lineTo(9, cy + 6);
        o.closePath();
        o.stroke();
      });
    });
  }

  function resolveTheme(tone) {
    if (tone === 'violet' || tone === 'abyss' || tone === 'purple' || tone === 'fallen') return 'violet';
    if (tone === 'crimson' || tone === 'danger' || tone === 'red') return 'crimson';
    if (tone === 'cyan' || tone === 'blue' || tone === 'thunder') return 'cyan';
    if (tone === 'emerald' || tone === 'poison') return 'emerald';
    if (tone === 'white') return 'white';
    return 'gold';
  }

  /**
   * 强制三层堆叠发光笔触：
   * 底层宽晕（16–26px, 0.22） -> 中层主题（6–10px, 0.78） -> 顶层纯白炽热核心（2–3.5px, 1.0）
   */
  function strokeGlowPath(drawPathFn, themeKey = 'gold', {
    outerW = 20,
    midW = 7.5,
    coreW = 2.6,
    alpha = 1
  } = {}) {
    if (!ctx || alpha <= 0.01) return;
    const th = THEMES[themeKey] || THEMES.gold;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    drawPathFn(ctx);
    ctx.globalAlpha = Math.min(1, 0.24 * alpha);
    ctx.strokeStyle = th.hex;
    ctx.lineWidth = outerW;
    ctx.stroke();

    ctx.globalAlpha = Math.min(1, 0.78 * alpha);
    ctx.strokeStyle = th.hex;
    ctx.lineWidth = midW;
    ctx.stroke();

    ctx.globalAlpha = Math.min(1, alpha);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = coreW;
    ctx.stroke();
    ctx.restore();
  }

  function drawAtlasSprite(kind, themeKey, x, y, drawW, drawH, alpha = 1, angle = 0, targetCtx = ctx) {
    const bank = atlas[kind] || atlas.softGlow;
    const img = bank[themeKey] || bank.gold;
    if (!img || !targetCtx || alpha <= 0.01) return;
    targetCtx.save();
    targetCtx.globalCompositeOperation = 'lighter';
    targetCtx.globalAlpha = Math.min(1, Math.max(0, alpha));
    if (angle !== 0) {
      targetCtx.translate(x, y);
      targetCtx.rotate(angle);
      targetCtx.drawImage(img, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    } else {
      targetCtx.drawImage(img, x - drawW * 0.5, y - drawH * 0.5, drawW, drawH);
    }
    targetCtx.restore();
  }

  function ensureCanvas() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return false;
    if (!canvas) {
      canvas = document.getElementById('vfx-canvas');
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.id = 'vfx-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.style.position = 'fixed';
        canvas.style.inset = '0';
        canvas.style.pointerEvents = 'none';
        canvas.style.zIndex = '940';
        if (document.body) document.body.appendChild(canvas);
      } else {
        canvas.style.zIndex = '940';
      }
    }
    if (!fgCanvas) {
      fgCanvas = document.getElementById('vfx-fg-canvas');
      if (!fgCanvas && document.body) {
        fgCanvas = document.createElement('canvas');
        fgCanvas.id = 'vfx-fg-canvas';
        fgCanvas.setAttribute('aria-hidden', 'true');
        fgCanvas.style.position = 'fixed';
        fgCanvas.style.inset = '0';
        fgCanvas.style.pointerEvents = 'none';
        fgCanvas.style.zIndex = '952';
        document.body.appendChild(fgCanvas);
      }
    }
    if (!ctx && canvas && typeof canvas.getContext === 'function') {
      ctx = canvas.getContext('2d');
      fgCtx = fgCanvas && typeof fgCanvas.getContext === 'function' ? fgCanvas.getContext('2d') : null;
      resize();
      initGlowAtlas();
      if (typeof window.addEventListener === 'function') {
        window.addEventListener('resize', resize);
      }
    }
    return !!(canvas && ctx);
  }

  function init() {
    ensureCanvas();
  }

  function resize() {
    if (!canvas || !ctx || typeof window === 'undefined') return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(1, window.innerWidth || 1280);
    height = Math.max(1, window.innerHeight || 720);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    if (typeof ctx.setTransform === 'function') {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    if (fgCanvas && fgCtx) {
      fgCanvas.width = Math.floor(width * dpr);
      fgCanvas.height = Math.floor(height * dpr);
      fgCanvas.style.width = `${width}px`;
      fgCanvas.style.height = `${height}px`;
      if (typeof fgCtx.setTransform === 'function') {
        fgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    }
  }

  function ensureLoop() {
    if (running || paused || isReduced()) return;
    if (!ensureCanvas()) return;
    if (typeof requestAnimationFrame !== 'function') return;
    running = true;
    lastTime = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    rafId = requestAnimationFrame(tick);
  }

  function getCenterOfElement(el, fallbackX = width * 0.5, fallbackY = height * 0.5) {
    if (el && typeof el.getBoundingClientRect === 'function') {
      const r = el.getBoundingClientRect();
      if (r && (r.width > 0 || r.height > 0)) {
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, rect: r };
      }
    }
    return { x: fallbackX, y: fallbackY, rect: null };
  }

  function pushParticle(p, isForeground = false) {
    if (isReduced()) return;
    if (isForeground) {
      if (fgParticles.length >= 28) fgParticles.shift();
      fgParticles.push(p);
      return;
    }
    if (particles.length >= MAX_PARTICLES) particles.shift();
    particles.push(p);
  }

  // ==================== 打击感：震屏 / 压暗 / 影响帧 / 顿帧 / 色差 / 三档震感 ====================

  function vibrate(patternOrTier = 'light') {
    try {
      if (root.ArcanaAudio && typeof root.ArcanaAudio.isEnabled === 'function' && !root.ArcanaAudio.isEnabled()) {
        return;
      }
      if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
      let pattern = patternOrTier;
      if (patternOrTier === 'light') pattern = 10;
      else if (patternOrTier === 'medium' || patternOrTier === 'clash') pattern = [20, 25, 35];
      else if (patternOrTier === 'heavy' || patternOrTier === 'finisher') pattern = [45, 35, 70];
      navigator.vibrate(pattern);
    } catch (_) {}
  }

  function stopShake() {
    if (shakeState.rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(shakeState.rafId);
    shakeState.rafId = 0;
    shakeState.active = false;
    shakeState.amp = 0;
    shakeState.angleAmp = 0;
    shakeState.dirX = 0;
    shakeState.dirY = 0;
    shakeState.circular = false;
    if (shakeState.board && shakeState.board.style) shakeState.board.style.transform = '';
    shakeState.board = null;
  }

  function shake(level = 'light', dir = null) {
    if (isReduced() || typeof document === 'undefined' || typeof requestAnimationFrame !== 'function') return;
    const board = document.querySelector('#table-screen .table-board') || document.querySelector('.table-board');
    if (!board) return;

    const cfg = {
      light: { amp: 5, rot: 0.28 },
      medium: { amp: 10.5, rot: 0.48 },
      heavy: { amp: 17.5, rot: 0.78 }
    }[level] || { amp: 5, rot: 0.28 };

    shakeState.board = board;
    shakeState.amp = Math.max(shakeState.amp, cfg.amp);
    shakeState.angleAmp = Math.max(shakeState.angleAmp, cfg.rot);
    shakeState.phase = Math.random() * Math.PI * 2;
    shakeState.dirX = dir && typeof dir.x === 'number' ? dir.x : 0;
    shakeState.dirY = dir && typeof dir.y === 'number' ? dir.y : 0;
    shakeState.circular = !!(dir && dir.circular);
    if (shakeState.active) return;

    shakeState.active = true;
    shakeState.lastTs = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();

    const step = (now) => {
      if (!shakeState.active || isReduced() || !shakeState.board) {
        stopShake();
        return;
      }
      const rawDt = Math.min(48, Math.max(8, now - shakeState.lastTs));
      shakeState.lastTs = now;
      const frameScale = (rawDt * timeScale) / 16.6667;

      shakeState.phase += (shakeState.circular ? 0.92 : 1.95) * frameScale;
      const ox = shakeState.circular
        ? Math.cos(shakeState.phase) * shakeState.amp
        : Math.cos(shakeState.phase * 1.15) * shakeState.amp + shakeState.dirX * (shakeState.amp * 0.6);
      const oy = shakeState.circular
        ? Math.sin(shakeState.phase) * shakeState.amp
        : Math.sin(shakeState.phase * 1.65) * shakeState.amp * 0.75 + shakeState.dirY * (shakeState.amp * 0.6);
      const rot = Math.sin(shakeState.phase * 0.92) * shakeState.angleAmp;

      shakeState.board.style.transform = `translate3d(${ox.toFixed(2)}px, ${oy.toFixed(2)}px, 0) rotate(${rot.toFixed(3)}deg)`;

      const decay = Math.pow(0.80, frameScale);
      shakeState.amp *= decay;
      shakeState.angleAmp *= decay;
      shakeState.dirX *= decay;
      shakeState.dirY *= decay;

      if (shakeState.amp < 0.18) {
        stopShake();
        return;
      }
      shakeState.rafId = requestAnimationFrame(step);
    };

    shakeState.rafId = requestAnimationFrame(step);
  }

  /**
   * 影响帧（Impact Frame）：2–3 帧极高反差闪白 / 黑白反色 / 黑金强反差脉冲
   */
  function triggerImpactFrame(style = 'white', durationMs = 52) {
    if (isReduced() || typeof document === 'undefined' || !document.body) return;
    if (!impactEl) {
      impactEl = document.getElementById('vfx-impact-frame');
      if (!impactEl) {
        impactEl = document.createElement('div');
        impactEl.id = 'vfx-impact-frame';
        impactEl.className = 'vfx-impact-frame';
        impactEl.setAttribute('aria-hidden', 'true');
        document.body.appendChild(impactEl);
      }
    }
    const ts = document.getElementById('table-screen');
    impactEl.dataset.style = style;
    impactEl.classList.remove('is-active');
    void impactEl.offsetWidth;
    impactEl.classList.add('is-active');
    if (ts) {
      ts.dataset.impactStyle = style;
      ts.classList.add('is-vfx-impact');
    }
    if (impactTimer) clearTimeout(impactTimer);
    impactTimer = setTimeout(() => {
      if (impactEl) impactEl.classList.remove('is-active');
      if (ts) ts.classList.remove('is-vfx-impact');
    }, scaleMs(durationMs));
  }

  function chromaticPulse(durationMs = 130, tone = 'crimson') {
    if (isReduced() || typeof document === 'undefined' || !document.body) return;
    const clampedMs = Math.max(90, Math.min(150, Number(durationMs) || 130));
    if (!chromaticEl) {
      chromaticEl = document.getElementById('vfx-chromatic-split');
      if (!chromaticEl) {
        chromaticEl = document.createElement('div');
        chromaticEl.id = 'vfx-chromatic-split';
        chromaticEl.className = 'vfx-chromatic-split';
        chromaticEl.setAttribute('aria-hidden', 'true');
        document.body.appendChild(chromaticEl);
      }
    }
    const ts = document.getElementById('table-screen');
    if (ts) ts.classList.add('is-vfx-chromatic');
    chromaticEl.dataset.tone = tone;
    chromaticEl.style.setProperty('--chroma-dur', `${scaleMs(clampedMs)}ms`);
    chromaticEl.classList.remove('is-active');
    void chromaticEl.offsetWidth;
    chromaticEl.classList.add('is-active');
    if (chromaticTimer) clearTimeout(chromaticTimer);
    chromaticTimer = setTimeout(() => {
      if (chromaticEl) chromaticEl.classList.remove('is-active');
      if (ts) ts.classList.remove('is-vfx-chromatic');
    }, scaleMs(clampedMs) + 10);
  }

  function hueInvertPulse(durationMs = 260) {
    if (isReduced() || typeof document === 'undefined') return;
    const ts = document.getElementById('table-screen');
    if (!ts) return;
    ts.classList.remove('is-vfx-hue-invert');
    void ts.offsetWidth;
    ts.classList.add('is-vfx-hue-invert');
    if (hueInvertTimer) clearTimeout(hueInvertTimer);
    hueInvertTimer = setTimeout(() => {
      ts.classList.remove('is-vfx-hue-invert');
    }, scaleMs(durationMs));
  }

  function spotlightDim(durationMs = 420, tone = 'abyss') {
    if (isReduced() || typeof document === 'undefined' || !document.body) return;
    if (!dimEl) {
      dimEl = document.getElementById('vfx-spotlight-dim');
      if (!dimEl) {
        dimEl = document.createElement('div');
        dimEl.id = 'vfx-spotlight-dim';
        dimEl.className = 'vfx-spotlight-dim';
        dimEl.setAttribute('aria-hidden', 'true');
        document.body.appendChild(dimEl);
      }
    }
    dimEl.dataset.tone = tone;
    dimEl.classList.add('is-active');
    if (dimTimer) clearTimeout(dimTimer);
    dimTimer = setTimeout(() => {
      if (dimEl) dimEl.classList.remove('is-active');
    }, scaleMs(durationMs));
  }

  function crimsonVignette(durationMs = 220) {
    if (isReduced() || typeof document === 'undefined' || !document.body) return;
    if (!crimsonVigEl) {
      crimsonVigEl = document.getElementById('vfx-crimson-vignette');
      if (!crimsonVigEl) {
        crimsonVigEl = document.createElement('div');
        crimsonVigEl.id = 'vfx-crimson-vignette';
        crimsonVigEl.className = 'vfx-crimson-vignette';
        crimsonVigEl.setAttribute('aria-hidden', 'true');
        document.body.appendChild(crimsonVigEl);
      }
    }
    crimsonVigEl.classList.remove('is-active');
    void crimsonVigEl.offsetWidth;
    crimsonVigEl.classList.add('is-active');
    if (crimsonVigTimer) clearTimeout(crimsonVigTimer);
    crimsonVigTimer = setTimeout(() => {
      if (crimsonVigEl) crimsonVigEl.classList.remove('is-active');
    }, scaleMs(durationMs) + 20);
  }

  function hitstop(durationMs = 70, tone = 'white', targetEl = null) {
    if (isReduced() || typeof document === 'undefined') return;
    const clampedMs = Math.max(55, Math.min(85, durationMs));
    if (!flashEl && document.body) {
      flashEl = document.createElement('div');
      flashEl.id = 'vfx-hit-flash';
      flashEl.className = 'vfx-hit-flash';
      flashEl.setAttribute('aria-hidden', 'true');
      document.body.appendChild(flashEl);
    }
    const tableScreen = document.getElementById('table-screen');
    if (tableScreen) tableScreen.classList.add('is-vfx-hitstop');
    if (flashEl) {
      flashEl.dataset.tone = tone;
      flashEl.classList.add('is-active');
    }
    if (tone === 'crimson' || tone === 'violet' || tone === 'gold') {
      chromaticPulse(130, tone);
    }
    if (targetEl && targetEl.classList) {
      targetEl.classList.add('is-vfx-target-flash');
    }
    const scaled = scaleMs(clampedMs);
    if (hitstopTimer) clearTimeout(hitstopTimer);
    hitstopTimer = setTimeout(() => {
      if (tableScreen) tableScreen.classList.remove('is-vfx-hitstop');
      if (flashEl) flashEl.classList.remove('is-active');
      if (targetEl && targetEl.classList) targetEl.classList.remove('is-vfx-target-flash');
    }, scaled);
  }

  // ==================== 粒子生成辅助函数（基于 5 类离屏图集） ====================

  function spawnImplosion(cx, cy, themeKey = 'gold', count = 20, radius = 175) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.25;
      const dist = radius * (0.72 + Math.random() * 0.45);
      const x = cx + Math.cos(ang) * dist;
      const y = cy + Math.sin(ang) * dist;
      const spd = dist / 10.5;
      pushParticle({
        atlas: 'sparkStreak',
        theme: themeKey,
        x,
        y,
        vx: -Math.cos(ang) * spd,
        vy: -Math.sin(ang) * spd,
        gravity: 0,
        drag: 0.96,
        size: 32 + Math.random() * 20,
        aspect: 0.34,
        life: 1,
        decay: 0.088
      });
    }
  }

  function spawnSparks(x, y, {
    theme = 'gold',
    count = 24,
    minSpeed = 4.2,
    maxSpeed = 12.5,
    size = 34,
    gravity = 0.16,
    drag = 0.92,
    decay = 0.032,
    upBias = -1.2
  } = {}) {
    const tk = resolveTheme(theme);
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.42;
      const spd = minSpeed + Math.random() * (maxSpeed - minSpeed);
      pushParticle({
        atlas: 'sparkStreak',
        theme: tk,
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd + upBias,
        gravity,
        drag,
        size: size * (0.7 + Math.random() * 0.65),
        aspect: 0.34,
        life: 1,
        decay: decay * (0.8 + Math.random() * 0.4)
      });
    }
  }

  function spawnShards(x, y, {
    themes = ['crimson', 'gold'],
    count = 18,
    minSpeed = 4.5,
    maxSpeed = 13.5,
    size = 24,
    gravity = 0.24,
    drag = 0.945,
    upBias = -2.6,
    decay = 0.018
  } = {}) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.48;
      const spd = minSpeed + Math.random() * (maxSpeed - minSpeed);
      pushParticle({
        atlas: 'shard',
        theme: resolveTheme(themes[i % themes.length]),
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd + upBias,
        gravity,
        drag,
        size: size * (0.68 + Math.random() * 0.72),
        aspect: 1.0,
        spin: Math.random() * Math.PI * 2,
        spinSpeed: (Math.random() - 0.5) * 0.26,
        life: 1,
        decay: decay * (0.8 + Math.random() * 0.38)
      });
    }
  }

  function spawnFeathers(x, y, {
    themes = ['gold', 'violet'],
    count = 36,
    minSpeed = 3.2,
    maxSpeed = 11.4,
    size = 38,
    gravity = 0.06,
    drag = 0.955,
    decay = 0.014,
    fgRatio = 0.24
  } = {}) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const spd = minSpeed + Math.random() * (maxSpeed - minSpeed);
      const toFg = fgRatio > 0 && i % Math.max(2, Math.round(1 / fgRatio)) === 0;
      pushParticle({
        atlas: 'feather',
        theme: resolveTheme(themes[i % themes.length]),
        x: x + (Math.random() - 0.5) * 44,
        y: y + (Math.random() - 0.5) * 32,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 1.2,
        gravity,
        drag,
        size: size * (0.7 + Math.random() * 0.65),
        aspect: 0.56,
        spin: ang,
        spinSpeed: (Math.random() - 0.5) * 0.14,
        flutterPhase: Math.random() * Math.PI * 2,
        life: 1,
        decay: decay * (0.8 + Math.random() * 0.4)
      }, toFg);
    }
  }

  function spawnFlares(x, y, {
    theme = 'gold',
    count = 4,
    spread = 36,
    size = 84,
    decay = 0.042
  } = {}) {
    const tk = resolveTheme(theme);
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const d = i === 0 ? 0 : Math.random() * spread;
      pushParticle({
        atlas: 'starFlare',
        theme: tk,
        x: x + Math.cos(ang) * d,
        y: y + Math.sin(ang) * d,
        vx: Math.cos(ang) * 0.4,
        vy: Math.sin(ang) * 0.4,
        gravity: 0,
        drag: 0.96,
        size: i === 0 ? size : size * (0.45 + Math.random() * 0.4),
        aspect: 1.0,
        spin: (i % 2) * (Math.PI / 4),
        spinSpeed: 0.015,
        life: 1,
        decay
      });
    }
  }

  // ==================== T1：彗星渐细光带、梯度扫幕、折射换牌 ====================

  function cardReverseFlip(cardEl, toReversed = true) {
    vibrate('light');
    if (isReduced() || !cardEl) return;

    const inner = cardEl.querySelector ? cardEl.querySelector('.card-inner') : null;
    const animDur = scaleMs(300);
    if (cardEl.classList) {
      cardEl.classList.remove('is-vfx-flip-sheen', 'is-vfx-refract');
      void cardEl.offsetWidth;
      cardEl.classList.add('is-vfx-flip-sheen', 'is-vfx-refract');
      scheduleTimer(() => {
        if (cardEl.classList) cardEl.classList.remove('is-vfx-flip-sheen', 'is-vfx-refract');
      }, 440);
    }
    if (inner && typeof inner.animate === 'function') {
      inner.animate(
        [
          { transform: 'rotateY(-180deg) scale(0.95)' },
          { transform: 'rotateY(-90deg) scale(1.12)', offset: 0.48 },
          { transform: 'rotateY(0deg) scale(1)' }
        ],
        { duration: animDur, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    }

    scheduleTimer(() => {
      if (isReduced() || !ensureCanvas()) return;
      const { x, y, rect } = getCenterOfElement(cardEl, width * 0.5, height * 0.72);
      const rx = rect ? rect.width * 0.5 : 54;
      const ry = rect ? rect.height * 0.5 : 78;
      const tk = toReversed ? 'violet' : 'gold';
      shockwaves.push({ x, y, rx: rx * 0.7, ry: ry * 0.7, maxRx: rx * 1.65, maxRy: ry * 1.45, theme: tk, outerW: 16, midW: 6, coreW: 2, life: 1, decay: 0.06 });
      spawnFlares(x, y, { theme: tk, count: 2, size: 74, decay: 0.06 });
      spawnSparks(x, y, { theme: tk, count: 16, minSpeed: 3.0, maxSpeed: 6.8, size: 28, gravity: 0.02, decay: 0.048, upBias: 0 });
      ensureLoop();
    }, Math.round(animDur * 0.45));
  }

  function cardSlam(slotEl, tone = 'gold') {
    vibrate('light');
    if (isReduced() || !ensureCanvas()) return;
    const tk = resolveTheme(tone);
    const { x, y } = getCenterOfElement(slotEl, width * 0.5, height * 0.52);

    if (slotEl && slotEl.classList) {
      slotEl.classList.remove('is-vfx-slam');
      void slotEl.offsetWidth;
      slotEl.classList.add('is-vfx-slam');
      scheduleTimer(() => slotEl.classList && slotEl.classList.remove('is-vfx-slam'), 300);
    }

    shockwaves.push({ x, y, rx: 22, ry: 14, maxRx: 148, maxRy: 92, theme: tk, outerW: 20, midW: 7, coreW: 2.5, life: 1, decay: 0.05 });
    spawnFlares(x, y, { theme: tk, count: 2, size: 86, decay: 0.055 });
    spawnSparks(x, y, { theme: tk, count: 18, minSpeed: 3.8, maxSpeed: 8.8, size: 30, gravity: 0.06, decay: 0.042, upBias: -0.6 });
    shake('light', { x: 0, y: 1 });
    ensureLoop();
  }

  /**
   * T1：星辰筹码彗星光带（前端粗亮、尾部渐细多边形 + 沿途星尘 + 落点十字星芒炸裂）
   */
  function fateSpark(targetEl, sourceEl = null, mode = 'gain') {
    if (isReduced() || !ensureCanvas()) return;
    const isSpend = mode === 'spend';
    const centerPt = { x: width * 0.5, y: height * 0.52 };
    const trackPt = getCenterOfElement(targetEl, width * 0.28, height * 0.78);
    const src = isSpend ? trackPt : (sourceEl ? getCenterOfElement(sourceEl, width * 0.5, height * 0.5) : centerPt);
    const dst = isSpend ? (sourceEl ? getCenterOfElement(sourceEl, width * 0.5, height * 0.52) : centerPt) : trackPt;
    const tk = isSpend ? 'violet' : 'gold';

    const bounceOrbTrack = () => {
      if (!targetEl || !targetEl.classList) return;
      targetEl.classList.remove('is-vfx-orb-bounce');
      void targetEl.offsetWidth;
      targetEl.classList.add('is-vfx-orb-bounce');
      scheduleTimer(() => targetEl.classList && targetEl.classList.remove('is-vfx-orb-bounce'), 300);
    };
    if (isSpend) bounceOrbTrack();

    for (let i = 0; i < 2; i++) {
      const spread = (i === 0 ? -1 : 1) * 52;
      cometRibbons.push({
        x0: src.x,
        y0: src.y,
        cx: (src.x + dst.x) * 0.5 + spread,
        cy: Math.min(src.y, dst.y) - 48 - i * 20,
        x1: dst.x,
        y1: dst.y,
        headWidth: i === 0 ? 11 : 7,
        theme: tk,
        elapsed: 0,
        duration: 280 + i * 50,
        sparkAccumulator: 0,
        onArrive: i === 0
          ? () => {
              if (!isSpend) bounceOrbTrack();
              spawnFlares(dst.x, dst.y, { theme: tk, count: 3, spread: 18, size: 88, decay: 0.048 });
              shockwaves.push({ x: dst.x, y: dst.y, rx: 10, ry: 10, maxRx: 64, maxRy: 64, theme: tk, outerW: 16, midW: 6, coreW: 2, life: 1, decay: 0.055 });
              spawnSparks(dst.x, dst.y, { theme: tk, count: 14, minSpeed: 2.5, maxSpeed: 6.2, size: 26, gravity: 0.03, decay: 0.045, upBias: -0.3 });
            }
          : null
      });
    }
    ensureLoop();
  }

  /**
   * T1：情报扫描（宽幅发光渐变扫描光幕 + 漂浮符文星芒 + 彗星指向流光）
   */
  function intelProbe(fromEl, toEl, tone = 'gold') {
    vibrate('light');
    if (isReduced() || !ensureCanvas()) return;
    const tk = resolveTheme(tone);
    const src = getCenterOfElement(fromEl, width * 0.5, height * 0.55);
    const dst = getCenterOfElement(toEl, width * 0.5, height * 0.25);
    const w = dst.rect ? Math.max(120, dst.rect.width + 34) : 168;
    const h = dst.rect ? Math.max(96, dst.rect.height + 24) : 128;

    cometRibbons.push({
      x0: src.x,
      y0: src.y,
      cx: (src.x + dst.x) * 0.5 + (src.x <= dst.x ? -56 : 56),
      cy: Math.min(src.y, dst.y) - 38,
      x1: dst.x,
      y1: dst.y,
      headWidth: 10,
      theme: tk,
      elapsed: 0,
      duration: 210,
      sparkAccumulator: 0,
      onArrive: () => {
        curtains.push({
          x: dst.x,
          y: dst.y,
          w,
          h,
          theme: tk,
          elapsed: 0,
          duration: 360
        });
        spawnFlares(dst.x, dst.y, { theme: tk, count: 5, spread: w * 0.36, size: 58, decay: 0.046 });
        spawnSparks(dst.x, dst.y, { theme: tk, count: 14, minSpeed: 2.0, maxSpeed: 5.5, size: 24, gravity: -0.02, decay: 0.048, upBias: 0 });
      }
    });
    ensureLoop();
  }

  /**
   * T1：虚空换牌（双螺旋粗彗星光带对流 + 落点星芒爆裂）
   */
  function swapArc(elA, elB, tone = 'cyan') {
    vibrate('light');
    if (isReduced() || !ensureCanvas()) return;
    const tk = resolveTheme(tone);
    const ptA = getCenterOfElement(elA, width * 0.35, height * 0.65);
    const ptB = getCenterOfElement(elB, width * 0.65, height * 0.35);

    [elA, elB].forEach((el) => {
      if (el && el.classList) {
        el.classList.remove('is-vfx-refract', 'is-vfx-flip-sheen');
        void el.offsetWidth;
        el.classList.add('is-vfx-refract', 'is-vfx-flip-sheen');
        scheduleTimer(() => el.classList && el.classList.remove('is-vfx-refract', 'is-vfx-flip-sheen'), 400);
      }
    });

    const dx = ptB.x - ptA.x;
    const dy = ptB.y - ptA.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = -dy / dist;
    const ny = dx / dist;

    cometRibbons.push({
      x0: ptA.x, y0: ptA.y, cx: (ptA.x + ptB.x) * 0.5 + nx * 72, cy: (ptA.y + ptB.y) * 0.5 + ny * 72,
      x1: ptB.x, y1: ptB.y, headWidth: 11, theme: tk, elapsed: 0, duration: 290, sparkAccumulator: 0
    });
    cometRibbons.push({
      x0: ptB.x, y0: ptB.y, cx: (ptA.x + ptB.x) * 0.5 - nx * 72, cy: (ptA.y + ptB.y) * 0.5 - ny * 72,
      x1: ptA.x, y1: ptA.y, headWidth: 11, theme: 'gold', elapsed: 0, duration: 290, sparkAccumulator: 0,
      onArrive: () => {
        [ptA, ptB].forEach((pt, idx) => {
          const t = idx === 0 ? 'gold' : tk;
          spawnFlares(pt.x, pt.y, { theme: t, count: 3, spread: 24, size: 76, decay: 0.05 });
          shockwaves.push({ x: pt.x, y: pt.y, rx: 12, ry: 12, maxRx: 78, maxRy: 78, theme: t, outerW: 16, midW: 6, coreW: 2, life: 1, decay: 0.055 });
        });
      }
    });
    ensureLoop();
  }

  function resonanceBurst(targetEl, type = 'ladder_ascend') {
    vibrate('medium');
    if (isReduced() || !ensureCanvas()) return;
    const { x, y } = getCenterOfElement(targetEl, width * 0.5, height * 0.45);
    const tk = type === 'judgment_chain' ? 'violet' : (type === 'twin_harmony' ? 'cyan' : 'gold');
    pillars.push({ x, y: height * 0.9, w: 92, h: height * 0.85, theme: tk, elapsed: 0, duration: 540, sweeps: true });
    spawnFlares(x, y, { theme: tk, count: 5, spread: 42, size: 96, decay: 0.04 });
    spawnSparks(x, y, { theme: tk, count: 22, minSpeed: 3.5, maxSpeed: 9.5, size: 32, gravity: 0.04, decay: 0.036 });
    ensureLoop();
  }

  // ==================== T2：物理碰撞 / 蜂巢穹壁 / 三条荆棘长鞭 / 剧毒雾团 / 碎心宝石 ====================

  /**
   * #4·正 圣盾展开：立体球面渐变反光与流光扫面的鎏金六边形蜂巢能量壁
   */
  function shieldUp(targetEl) {
    vibrate('light');
    if (isReduced() || !ensureCanvas()) return;
    const { x, y } = getCenterOfElement(targetEl, width * 0.5, height * 0.65);
    hexWalls.push({ x, y, radius: 92, mode: 'up', theme: 'gold', elapsed: 0, duration: 640 });
    spawnFlares(x, y, { theme: 'gold', count: 3, spread: 36, size: 78, decay: 0.046 });
    spawnSparks(x, y, { theme: 'gold', count: 16, minSpeed: 2.0, maxSpeed: 5.5, size: 28, gravity: -0.04, decay: 0.04 });
    ensureLoop();
  }

  function shieldBlock(targetEl) {
    vibrate('medium');
    if (isReduced() || !ensureCanvas()) return;
    const { x, y } = getCenterOfElement(targetEl, width * 0.5, height * 0.35);
    hexWalls.push({ x, y, radius: 112, mode: 'block', theme: 'gold', elapsed: 0, duration: 560 });
    // 多层高频折射涟漪
    for (let i = 0; i < 3; i++) {
      shockwaves.push({
        x, y, rx: 16 + i * 10, ry: 16 + i * 10, maxRx: 145 + i * 24, maxRy: 145 + i * 24,
        theme: i === 1 ? 'cyan' : 'gold', outerW: 18 - i * 3, midW: 7 - i, coreW: 2.4, life: 1, decay: 0.052 - i * 0.006
      });
    }
    spawnFlares(x, y, { theme: 'gold', count: 4, spread: 24, size: 110, decay: 0.048 });
    spawnShards(x, y, { themes: ['gold', 'white'], count: 18, minSpeed: 4.0, maxSpeed: 10.5, size: 20, gravity: 0.14, upBias: -1.5, decay: 0.026 });
    shake('light', { x: 0, y: -1 });
    ensureLoop();
  }

  /**
   * 密仪盖置 & 密仪翻牌揭晓（#2·逆 巨型猩红锁定刑架十字 / #3·逆 翻涌毒雾团+气泡+蛇形卷须）
   */
  function secretSet(slotEl) {
    vibrate('light');
    if (isReduced() || !ensureCanvas()) return;
    const { x, y } = getCenterOfElement(slotEl, width * 0.5, height * 0.5);
    spawnImplosion(x, y, 'violet', 14, 110);
    shockwaves.push({ x, y, rx: 16, ry: 22, maxRx: 108, maxRy: 126, theme: 'violet', outerW: 18, midW: 7, coreW: 2.2, life: 1, decay: 0.045 });
    spawnFlares(x, y, { theme: 'violet', count: 2, size: 78, decay: 0.052 });
    ensureLoop();
  }

  function secretReveal(slotEl, tone = 'abyss', kind = '') {
    vibrate('medium');
    if (isReduced() || !ensureCanvas()) return;
    const { x, y } = getCenterOfElement(slotEl, width * 0.5, height * 0.5);

    if (kind === 'bounty') {
      // #2·逆 巨型猩红狙击/刑架十字光锁从外圈高速收紧绞杀目标
      crossLocks.push({ x, y, startRadius: 230, endRadius: 42, theme: 'crimson', elapsed: 0, duration: 540 });
      slashBlades.push({ x, y, length: 240, thickness: 28, angleDeg: -36, theme: 'crimson', elapsed: 0, duration: 280 });
      slashBlades.push({ x, y, length: 240, thickness: 28, angleDeg: 36, theme: 'crimson', elapsed: 0, duration: 280 });
      spawnFlares(x, y, { theme: 'crimson', count: 4, spread: 24, size: 112, decay: 0.042 });
      spawnSparks(x, y, { theme: 'crimson', count: 24, minSpeed: 4.0, maxSpeed: 10.5, size: 32, gravity: 0.08, decay: 0.036 });
      chromaticPulse(120, 'crimson');
      shake('medium');
    } else if (kind === 'poison') {
      // #3·逆 多层幽绿/深紫腐蚀毒雾团 + 升腾气泡与裂解暗粒 + 蛇形毒须
      for (let i = 0; i < 16; i++) {
        const ang = (Math.PI * 2 * i) / 16 + Math.random() * 0.3;
        const spd = 1.4 + Math.random() * 3.4;
        fogClouds.push({
          x: x + (Math.random() - 0.5) * 28,
          y: y + (Math.random() - 0.5) * 28,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 0.55,
          radius: 46 + Math.random() * 44,
          theme: i % 2 === 0 ? 'violet' : 'emerald',
          elapsed: 0,
          duration: 620 + Math.random() * 240
        });
      }
      for (let t = 0; t < 6; t++) {
        tendrils.push({
          x,
          y,
          angle: (Math.PI * 2 * t) / 6 + (Math.random() - 0.5) * 0.25,
          len: 110 + Math.random() * 54,
          amp: 18 + Math.random() * 12,
          freq: 2.5 + Math.random(),
          phase: Math.random() * Math.PI * 2,
          theme: t % 2 === 0 ? 'emerald' : 'violet',
          elapsed: 0,
          duration: 640
        });
      }
      // 升腾毒泡火花
      spawnSparks(x, y, { theme: 'emerald', count: 22, minSpeed: 2.0, maxSpeed: 6.5, size: 28, gravity: -0.09, decay: 0.028, upBias: -1.4 });
      spawnShards(x, y, { themes: ['violet', 'emerald'], count: 14, minSpeed: 2.8, maxSpeed: 7.0, size: 18, gravity: -0.05, upBias: -1.0, decay: 0.025 });
      shake('light');
    } else {
      const tk = tone === 'cyan' ? 'cyan' : 'violet';
      slashBlades.push({ x, y, length: 210, thickness: 24, angleDeg: -16, theme: tk, elapsed: 0, duration: 240 });
      shockwaves.push({ x, y, rx: 18, ry: 18, maxRx: 132, maxRy: 132, theme: tk, outerW: 18, midW: 7, coreW: 2.4, life: 1, decay: 0.045 });
      spawnFlares(x, y, { theme: tk, count: 3, spread: 24, size: 96, decay: 0.045 });
      shake('light');
    }
    ensureLoop();
  }

  /**
   * #6 骑士拼点对决：加宽双向冲撞剑气与中场超大 X 型交叉斩击（覆盖中央约 35% 区域）
   */
  function duelClash(centerEl, targetFlashEl = null, loserEl = null) {
    vibrate('medium');
    if (isReduced() || !ensureCanvas()) return;
    const { x, y } = getCenterOfElement(centerEl, width * 0.5, height * 0.5);
    const spanX = Math.min(340, width * 0.32);
    const clashLen = Math.max(400, Math.round(Math.min(width, height) * 0.64));

    // 先由两侧高速滑入加宽对撞剑影（110ms 撞击）
    cometRibbons.push({
      x0: x - spanX, y0: y - 48, cx: x - spanX * 0.45, cy: y - 14, x1: x, y1: y,
      headWidth: 22, theme: 'gold', elapsed: 0, duration: 110, sparkAccumulator: 0
    });
    cometRibbons.push({
      x0: x + spanX, y0: y + 48, cx: x + spanX * 0.45, cy: y + 14, x1: x, y1: y,
      headWidth: 22, theme: 'crimson', elapsed: 0, duration: 110, sparkAccumulator: 0,
      onArrive: () => {
        triggerImpactFrame('white', 42);
        slashBlades.push({ x, y, length: clashLen, thickness: 58, angleDeg: -36, theme: 'gold', elapsed: 0, duration: 310 });
        slashBlades.push({ x, y, length: clashLen, thickness: 58, angleDeg: 36, theme: 'crimson', elapsed: 0, duration: 310 });
        shockwaves.push({ x, y, rx: 22, ry: 12, maxRx: Math.max(240, clashLen * 0.62), maxRy: Math.max(120, clashLen * 0.28), theme: 'gold', outerW: 26, midW: 10, coreW: 3.2, life: 1, decay: 0.04 });
        spawnFlares(x, y, { theme: 'white', count: 5, spread: 38, size: 148, decay: 0.042 });
        spawnSparks(x, y, { theme: 'gold', count: 26, minSpeed: 5.5, maxSpeed: 16.5, size: 42, gravity: 0.22, drag: 0.94, decay: 0.024, upBias: -3.0 });
        spawnSparks(x, y, { theme: 'crimson', count: 18, minSpeed: 5.0, maxSpeed: 15.0, size: 38, gravity: 0.24, drag: 0.94, decay: 0.025, upBias: -2.4 });
        if (loserEl && loserEl.classList) {
          loserEl.classList.remove('is-vfx-duel-recoil');
          void loserEl.offsetWidth;
          loserEl.classList.add('is-vfx-duel-recoil');
          scheduleTimer(() => loserEl.classList && loserEl.classList.remove('is-vfx-duel-recoil'), 360);
        }
        hitstop(70, 'gold', targetFlashEl || centerEl);
        shake('medium', { x: 0, y: 1 });
      }
    });
    ensureLoop();
  }

  /**
   * #4·逆 荆棘反甲：3 条错落交错、曲率与到达时间相差 35–60ms 的非对称渐细鞭影 + 顺势倾斜倒刺 + 斜向抓痕
   */
  function thornsReflect(defenderEl, attackerEl, _isHeavy = true) {
    vibrate('medium');
    if (isReduced() || !ensureCanvas()) return;

    const attackerHeartsEl = (attackerEl && attackerEl.querySelector && attackerEl.querySelector('.hearts-track')) || attackerEl;
    const from = getCenterOfElement(defenderEl, width * 0.5, height * 0.25);
    const to = getCenterOfElement(attackerHeartsEl, width * 0.5, height * 0.78);

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = -dy / dist;
    const ny = dx / dist;

    // 3 条错落到达（相差 45ms）的非对称三次贝塞尔 S/J 形鞭影（不再是上下对称橄榄球）
    const whipConfigs = [
      {
        x0: from.x - 16, y0: from.y + 8,
        c1x: from.x + dx * 0.24 + nx * 165, c1y: from.y + dy * 0.18 + ny * 165,
        c2x: from.x + dx * 0.72 - nx * 70,  c2y: from.y + dy * 0.76 - ny * 70,
        x1: to.x - 8, y1: to.y - 4,
        baseW: 13.5, tipW: 1.8, barbCount: 9, theme: 'crimson', delay: 0, shootDur: 130, totalDur: 540
      },
      {
        x0: from.x + 22, y0: from.y - 6,
        c1x: from.x + dx * 0.30 - nx * 130, c1y: from.y + dy * 0.22 - ny * 130,
        c2x: from.x + dx * 0.78 - nx * 185, c2y: from.y + dy * 0.74 - ny * 185,
        x1: to.x + 14, y1: to.y + 6,
        baseW: 10.5, tipW: 1.6, barbCount: 8, theme: 'violet', delay: 45, shootDur: 135, totalDur: 540
      },
      {
        x0: from.x + 4, y0: from.y + 14,
        c1x: from.x + dx * 0.38 + nx * 75,  c1y: from.y + dy * 0.35 + ny * 75,
        c2x: from.x + dx * 0.68 + nx * 135, c2y: from.y + dy * 0.65 + ny * 135,
        x1: to.x + 2, y1: to.y + 2,
        baseW: 9.0, tipW: 1.4, barbCount: 7, theme: 'crimson', delay: 90, shootDur: 125, totalDur: 520
      }
    ];

    whipConfigs.forEach((cfg) => {
      whips.push({
        x0: cfg.x0, y0: cfg.y0,
        c1x: cfg.c1x, c1y: cfg.c1y,
        c2x: cfg.c2x, c2y: cfg.c2y,
        x1: cfg.x1, y1: cfg.y1,
        baseW: cfg.baseW, tipW: cfg.tipW,
        barbCount: cfg.barbCount, theme: cfg.theme,
        delay: cfg.delay, elapsed: 0,
        shootDuration: cfg.shootDur, totalDuration: cfg.totalDur
      });
    });

    // 首鞭撞击 & 三鞭交汇连击爆发
    scheduleTimer(() => {
      if (isReduced() || !ensureCanvas()) return;
      triggerImpactFrame('white', 40);
      clawMarks.push({ x: to.x, y: to.y, size: 136, angleDeg: -34, elapsed: 0, duration: 560 });
      shockwaves.push({ x: to.x, y: to.y, rx: 18, ry: 8, maxRx: 195, maxRy: 84, theme: 'crimson', outerW: 24, midW: 9, coreW: 3, life: 1, decay: 0.038 });
      spawnFlares(to.x, to.y, { theme: 'crimson', count: 4, spread: 26, size: 112, decay: 0.042 });
      spawnSparks(to.x, to.y, { theme: 'crimson', count: 24, minSpeed: 4.5, maxSpeed: 12.2, size: 36, gravity: 0.14, decay: 0.032 });
      spawnShards(to.x, to.y, { themes: ['crimson', 'violet'], count: 18, minSpeed: 4.2, maxSpeed: 10.6, size: 22, gravity: 0.18, decay: 0.022 });
      hitstop(70, 'crimson', attackerHeartsEl);
      shake('heavy', { x: 0, y: to.y >= from.y ? 1 : -1 });
      ensureLoop();
    }, 155);

    ensureLoop();
  }

  /**
   * 圣心破碎：蓄力坍缩 -> 1 帧白炽影响帧 + 18+ 块红宝石自转碎片 + 强径向气浪
   */
  function heartShatter(targetEl) {
    vibrate('heavy');
    if (isReduced() || !ensureCanvas()) return;

    let anchor = targetEl;
    if (targetEl && typeof targetEl.querySelectorAll === 'function') {
      const alive = targetEl.querySelectorAll('.heart-pip.is-alive');
      if (alive.length > 0) anchor = alive[alive.length - 1];
    }
    const { x, y } = getCenterOfElement(anchor, width * 0.5, height * 0.3);

    if (anchor && anchor.classList) {
      anchor.classList.remove('is-heart-contracting');
      void anchor.offsetWidth;
      anchor.classList.add('is-heart-contracting');
      scheduleTimer(() => anchor.classList && anchor.classList.remove('is-heart-contracting'), 140);
    }
    spawnImplosion(x, y, 'crimson', 16, 125);
    ensureLoop();

    scheduleTimer(() => {
      if (isReduced() || !ensureCanvas()) return;
      if (targetEl && targetEl.classList) {
        targetEl.classList.remove('is-heart-shattering');
        void targetEl.offsetWidth;
        targetEl.classList.add('is-heart-shattering');
        scheduleTimer(() => targetEl.classList && targetEl.classList.remove('is-heart-shattering'), 460);
      }

      triggerImpactFrame('white', 42);
      crimsonVignette(240);
      clawMarks.push({ x, y, size: 110, angleDeg: 18, elapsed: 0, duration: 480 });
      shockwaves.push({ x, y, rx: 14, ry: 14, maxRx: 250, maxRy: 250, theme: 'crimson', outerW: 26, midW: 10, coreW: 3.2, life: 1, decay: 0.032 });
      spawnFlares(x, y, { theme: 'crimson', count: 5, spread: 34, size: 120, decay: 0.038 });
      spawnShards(x, y, { themes: ['crimson', 'gold'], count: 22, minSpeed: 5.5, maxSpeed: 15.0, size: 28, gravity: 0.25, upBias: -3.2, decay: 0.017 });
      spawnSparks(x, y, { theme: 'gold', count: 22, minSpeed: 5.5, maxSpeed: 14.0, size: 36, gravity: 0.08, decay: 0.03 });
      hitstop(74, 'crimson', anchor);
      shake('heavy', { x: 0, y: y > height * 0.5 ? 1 : -1 });
      ensureLoop();
    }, 95);
  }

  // ==================== T3 重构全宽 Cut-in（废弃小圆头像，斜切战术光带 + 240% 特写平移） ====================

  const CUTIN_THEMES = {
    emperor_exec: {
      cn: '皇权裁决',
      en: 'IMPERIAL VERDICT',
      tag: '#09 · THE EMPEROR',
      tone: 'gold',
      art: 'images/09_emperor.png'
    },
    tyrant_decree: {
      cn: '暴君诏令',
      en: "TYRANT'S EDICT",
      tag: '#09 · REVERSED EMPEROR',
      tone: 'crimson',
      art: 'images/09_emperor.png'
    },
    fallen_judgment: {
      cn: '堕天圣裁',
      en: 'FALLEN JUDGMENT',
      tag: '#10 · FALLEN ANGEL',
      tone: 'fallen',
      art: 'images/10_angel.png'
    },
    judgment_chain: {
      cn: '审判链',
      en: 'JUDGEMENT CHAIN',
      tag: 'ARCANA SYNERGY · LIGHTNING',
      tone: 'thunder',
      art: 'images/05_demon.png'
    },
    world_invert: {
      cn: '颠倒世界',
      en: 'INVERTED WORLD',
      tag: 'WORLD SHIFT · BALANCE -4',
      tone: 'abyss',
      art: 'images/08_artifact_spirit.png'
    },
    sanctuary: {
      cn: '白昼圣域',
      en: 'DAYLIGHT SANCTUARY',
      tag: 'WORLD SHIFT · BALANCE +4',
      tone: 'sanctuary',
      art: 'images/10_angel.png'
    }
  };

  function playCutin(variant = 'fallen_judgment', _opts = {}) {
    if (isReduced() || typeof document === 'undefined' || !document.body) return;
    const cfg = CUTIN_THEMES[variant] || CUTIN_THEMES.fallen_judgment;

    if (!cutinEl) {
      cutinEl = document.getElementById('vfx-cutin-layer');
      if (!cutinEl) {
        cutinEl = document.createElement('div');
        cutinEl.id = 'vfx-cutin-layer';
        cutinEl.className = 'vfx-cutin-layer hidden';
        cutinEl.setAttribute('aria-hidden', 'true');
        document.body.appendChild(cutinEl);
      }
    }

    const dur = scaleMs(920);
    cutinEl.dataset.tone = cfg.tone;
    cutinEl.dataset.variant = variant;
    cutinEl.style.setProperty('--cutin-dur', `${dur}ms`);

    cutinEl.innerHTML = `
      <div class="cutin-slash-band">
        <div class="cutin-speedlines"></div>
        <div class="cutin-laser-edge top"></div>
        <div class="cutin-laser-edge bottom"></div>
        <div class="cutin-safe-inner">
          <div class="cutin-portrait-wrap">
            <img class="cutin-portrait" src="${cfg.art}" alt="" onerror="this.style.display='none'" />
            <div class="cutin-portrait-rim"></div>
          </div>
          <div class="cutin-titles">
            <div class="cutin-tag">${cfg.tag}</div>
            <div class="cutin-cn" data-text="${cfg.cn}">${cfg.cn}</div>
            <div class="cutin-en">${cfg.en}</div>
          </div>
        </div>
      </div>
    `;

    cutinEl.classList.remove('hidden', 'is-active');
    void cutinEl.offsetWidth;
    cutinEl.classList.add('is-active');

    if (cutinTimer) clearTimeout(cutinTimer);
    cutinTimer = setTimeout(() => {
      if (cutinEl) {
        cutinEl.classList.remove('is-active');
        cutinEl.classList.add('hidden');
        cutinEl.innerHTML = '';
      }
    }, dur + 40);
  }

  // ==================== T3 六大独立视觉奇观（三段式：蓄力吸光 -> 影响帧冲击 -> 爆发余韵） ====================

  function spawnLightningBolt(x0, y0, x1, y1, theme = 'cyan', branches = 2, duration = 420) {
    const segs = [];
    const steps = 11;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = -dy / dist;
    const ny = dx / dist;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const jitter = (i === 0 || i === steps) ? 0 : (Math.random() - 0.5) * 58;
      segs.push({ x: x0 + dx * u + nx * jitter, y: y0 + dy * u + ny * jitter });
    }
    const subBranches = [];
    for (let b = 0; b < branches; b++) {
      const idx = 2 + Math.floor(Math.random() * (steps - 4));
      const rootPt = segs[idx];
      const ang = Math.atan2(dy, dx) + (b % 2 === 0 ? 0.65 : -0.65) + (Math.random() - 0.5) * 0.4;
      const bLen = dist * (0.28 + Math.random() * 0.25);
      const bPts = [rootPt];
      for (let s = 1; s <= 4; s++) {
        const u = s / 4;
        bPts.push({
          x: rootPt.x + Math.cos(ang) * bLen * u + (Math.random() - 0.5) * 24,
          y: rootPt.y + Math.sin(ang) * bLen * u + (Math.random() - 0.5) * 24
        });
      }
      subBranches.push(bPts);
    }
    bolts.push({ segs, subBranches, theme: resolveTheme(theme), elapsed: 0, duration });
  }

  /**
   * 暴君诏令真实变宽锥形玻璃裂纹（中心撞击点 6–8px -> 向外逐段分叉收窄至 0.8px 锐利发丝末端）
   */
  function spawnTaperedGlassCracks(cx, cy, mainCount = 10, duration = 880) {
    for (let i = 0; i < mainCount; i++) {
      const baseA = (Math.PI * 2 * i) / mainCount + (Math.random() - 0.5) * 0.28;
      const maxLen = Math.hypot(width, height) * (0.42 + Math.random() * 0.22);
      const steps = 7;
      const pts = [{ x: cx, y: cy, w: 7.4 }];
      let curA = baseA;
      for (let s = 1; s <= steps; s++) {
        const u = s / steps;
        curA += (Math.random() - 0.5) * 0.34;
        const r = maxLen * u;
        pts.push({
          x: cx + Math.cos(curA) * r,
          y: cy + Math.sin(curA) * r,
          w: Math.max(0.8, 7.4 * Math.pow(1 - u, 1.35))
        });

        // 中段随机分叉裂纹
        if (s >= 2 && s <= 5 && Math.random() < 0.72) {
          const forkA = curA + (Math.random() < 0.5 ? 0.52 : -0.52) + (Math.random() - 0.5) * 0.2;
          const forkLen = maxLen * (0.22 + Math.random() * 0.16);
          const fPts = [{ x: pts[s].x, y: pts[s].y, w: pts[s].w * 0.8 }];
          let fA = forkA;
          for (let fs = 1; fs <= 3; fs++) {
            const fu = fs / 3;
            fA += (Math.random() - 0.5) * 0.25;
            fPts.push({
              x: pts[s].x + Math.cos(fA) * forkLen * fu,
              y: pts[s].y + Math.sin(fA) * forkLen * fu,
              w: Math.max(0.75, pts[s].w * 0.8 * (1 - fu * 0.82))
            });
          }
          cracks.push({
            pts: fPts,
            rimColor: i % 2 === 0 ? '#ff4d6d' : '#ffd97d',
            elapsed: 0,
            duration: duration * 0.86
          });
        }
      }
      cracks.push({
        pts,
        rimColor: i % 2 === 0 ? '#ff4d6d' : '#ffd97d',
        elapsed: 0,
        duration
      });

      // 裂缝交界处多边形微光玻璃反光碎片
      if (i % 2 === 0 && pts[2]) {
        const jx = pts[2].x + (Math.random() - 0.5) * 26;
        const jy = pts[2].y + (Math.random() - 0.5) * 26;
        const sz = 22 + Math.random() * 20;
        const a0 = Math.random() * Math.PI * 2;
        glassShards.push({
          x: jx,
          y: jy,
          vx: Math.cos(baseA) * (1.2 + Math.random() * 2.2),
          vy: Math.sin(baseA) * (1.2 + Math.random() * 2.2),
          rot: a0,
          vRot: (Math.random() - 0.5) * 0.04,
          poly: [
            { x: 0, y: -sz },
            { x: sz * 0.85, y: sz * 0.15 },
            { x: -sz * 0.45, y: sz * 0.72 }
          ],
          tint: i % 4 === 0 ? 'rgba(255, 196, 120, 0.34)' : 'rgba(255, 108, 138, 0.32)',
          elapsed: 0,
          duration: duration * 0.92
        });
      }
    }
  }

  /**
   * T3-4：⚡ 审判链（删掉顶部细蓝圆圈 -> 画布最顶端 y=0 直劈目标的全屏贯通紫金主雷枪 + 4-6 条锐利分叉 + 扁平透视冲击波）
   */
  function judgmentChain(fromEl, toEl) {
    vibrate('heavy');
    if (isReduced() || !ensureCanvas()) return;

    const end = getCenterOfElement(toEl, width * 0.5, height * 0.24);
    const topX = end.x + (Math.random() - 0.5) * 36;

    // Stage 1: 0-165ms
    playCutin('judgment_chain', { targetEl: toEl });
    spotlightDim(960, 'abyss');
    spawnImplosion(end.x, end.y, 'cyan', 16, 140);

    // Stage 2 & 3: 165ms 从 y=0 笔直狂暴劈落贯穿至目标的全屏主雷枪 + 5 条左右撕裂分叉电弧
    scheduleTimer(() => {
      if (isReduced() || !ensureCanvas()) return;
      triggerImpactFrame('white', 52);
      // 紫金双主雷枪从屏幕最顶端 y=0 贯通劈入目标（无顶部圆圈！）
      spawnLightningBolt(topX, 0, end.x, Math.min(height, end.y + 42), 'violet', 5, 560);
      spawnLightningBolt(topX + 8, 0, end.x - 6, end.y + 24, 'gold', 3, 520);
      // 落点只炸开 4:1 扁平透视雷暴冲击波（绝非平面圆圈）与电火花
      shockwaves.push({
        x: end.x, y: end.y + 10, rx: 24, ry: 8, maxRx: 268, maxRy: 64,
        theme: 'gold', outerW: 24, midW: 9, coreW: 3.2, life: 1, decay: 0.036
      });
      shockwaves.push({
        x: end.x, y: end.y + 10, rx: 14, ry: 4, maxRx: 190, maxRy: 44,
        theme: 'violet', outerW: 18, midW: 6, coreW: 2.2, life: 1, decay: 0.044
      });
      spawnSparks(end.x, end.y, { theme: 'gold', count: 30, minSpeed: 5.5, maxSpeed: 16.0, size: 40, gravity: 0.1, decay: 0.026 });
      spawnSparks(end.x, end.y, { theme: 'cyan', count: 16, minSpeed: 4.5, maxSpeed: 13.5, size: 34, gravity: 0.08, decay: 0.028 });
      spawnShards(end.x, end.y, { themes: ['gold', 'violet', 'cyan'], count: 22, minSpeed: 4.8, maxSpeed: 13.0, size: 22, gravity: 0.16, decay: 0.02 });
      hitstop(74, 'gold', toEl);
      shake('heavy', { x: 0, y: 1 });
      ensureLoop();
    }, 165);

    ensureLoop();
  }

  /**
   * T3-5：🌀 -4 颠倒世界（重力空间裂缝撕裂 + 180° 色相反转影响帧 + 逆流暗紫羽翼与余烬喷涌）
   */
  function worldInvert() {
    vibrate('heavy');
    if (isReduced() || !ensureCanvas()) return;
    const cx = width * 0.5;
    const cy = height * 0.5;

    // Stage 1: 0-175ms
    playCutin('world_invert');
    spotlightDim(1020, 'abyss');
    spawnImplosion(cx, cy, 'violet', 26, 260);

    // Stage 2 & 3: 175ms 180° 色相反转 + 空间水平裂隙撕开 + 逆向飞羽喷发
    scheduleTimer(() => {
      if (isReduced() || !ensureCanvas()) return;
      triggerImpactFrame('bw_invert', 56);
      hueInvertPulse(280);
      chromaticPulse(145, 'violet');
      rifts.push({ x: cx, y: cy, span: width * 0.96, angleDeg: -7, theme: 'violet', elapsed: 0, duration: 820 });
      shockwaves.push({ x: cx, y: cy, rx: 32, ry: 20, maxRx: Math.hypot(width, height) * 0.65, maxRy: height * 0.58, theme: 'violet', outerW: 26, midW: 10, coreW: 3.5, life: 1, decay: 0.022 });
      spawnFlares(cx, cy, { theme: 'violet', count: 6, spread: 90, size: 150, decay: 0.024 });
      spawnFeathers(cx, cy, { themes: ['violet', 'crimson'], count: 38, minSpeed: 4.0, maxSpeed: 12.8, size: 40, gravity: -0.04, decay: 0.014 });
      spawnShards(cx, cy, { themes: ['violet', 'cyan'], count: 22, minSpeed: 4.5, maxSpeed: 13.0, size: 24, gravity: -0.03, decay: 0.018 });
      hitstop(72, 'violet');
      shake('heavy', { circular: true });
      ensureLoop();
    }, 175);

    ensureLoop();
  }

  /**
   * T3-6：☀ +4 白昼圣域（4–5 道倾斜 14°–18°、纯透明羽化无硬边的暖金圣殿体积光束 God-rays + 缓慢上浮光羽尘埃）
   */
  function sanctuary() {
    vibrate('heavy');
    if (isReduced() || !ensureCanvas()) return;
    const cx = width * 0.5;
    const cy = height * 0.48;

    // Stage 1: 0-165ms
    playCutin('sanctuary');
    spotlightDim(980, 'gold');
    spawnImplosion(cx, cy, 'gold', 20, 200);

    // Stage 2 & 3: 165ms 黄金强反差闪帧 -> 5 道 15°–17° 倾斜柔和圣殿体积光束 + 大片缓慢上浮光羽
    scheduleTimer(() => {
      if (isReduced() || !ensureCanvas()) return;
      triggerImpactFrame('gold_contrast', 48);
      [
        { rx: -0.34, tilt: 15, w: 155, delay: 0 },
        { rx: -0.14, tilt: 16.5, w: 210, delay: 30 },
        { rx: 0.04,  tilt: 16, w: 240, delay: 15 },
        { rx: 0.22,  tilt: 17.5, w: 185, delay: 45 },
        { rx: 0.40,  tilt: 15.5, w: 145, delay: 65 }
      ].forEach((ray) => {
        pillars.push({
          x: cx + width * ray.rx,
          y: height * 0.5,
          w: ray.w,
          h: Math.hypot(width, height) * 1.18,
          tiltDeg: ray.tilt,
          theme: 'gold',
          softRay: true,
          elapsed: -ray.delay,
          duration: 940
        });
      });
      shockwaves.push({ x: cx, y: height * 0.72, rx: 40, ry: 12, maxRx: width * 0.55, maxRy: height * 0.14, theme: 'gold', outerW: 20, midW: 7, coreW: 2.2, life: 1, decay: 0.024 });
      spawnFeathers(cx, height * 0.74, { themes: ['gold', 'white'], count: 40, minSpeed: 2.2, maxSpeed: 7.4, size: 42, gravity: -0.09, decay: 0.011, fgRatio: 0.25 });
      spawnSparks(cx, height * 0.80, { theme: 'gold', count: 28, minSpeed: 3.2, maxSpeed: 9.5, size: 32, gravity: -0.11, decay: 0.02, upBias: -2.8 });
      hitstop(68, 'gold');
      shake('medium', { x: 0, y: -1 });
      ensureLoop();
    }, 165);

    ensureLoop();
  }

  /**
   * T3-1 / T3-2 / T3-3：
   * - emperor_exec (#9·正 皇权裁决)：轰然贯通天地的 136px+ 炽金天罚圣柱 + 落点十字星芒 + 裂地光波
   * - tyrant (#9·逆 暴君诏令)：全屏猩红/暗金玻璃碎裂纹 + 24+ 反射光芒的空间碎晶炸飞 + 扭曲气浪
   * - fallen (#10·逆 堕天圣裁)：深渊全黑 -> 2 帧黑白反色 Impact Frame -> 贯穿对角线空间巨斩 -> 44+ 黑金剑羽与紫金雷弧
   */
  function ultimateCast(variant = 'fallen', targetEl = null, originEl = null) {
    vibrate('heavy');
    if (isReduced() || !ensureCanvas()) return;

    const boardEl = (typeof document !== 'undefined')
      ? (document.querySelector('#table-screen .table-board') || document.querySelector('.table-board'))
      : null;
    const center = getCenterOfElement(boardEl, width * 0.5, height * 0.48);
    const target = targetEl ? getCenterOfElement(targetEl, center.x, height * 0.24) : { x: center.x, y: center.y };

    if (variant === 'emperor_exec') {
      // Stage 1: 0-180ms
      playCutin('emperor_exec', { targetEl });
      spotlightDim(1020, 'gold');
      spawnImplosion(target.x, target.y, 'gold', 24, 210);

      // Stage 2 & 3: 180ms 天罚圣柱轰击（羽化边界+耀眼中心+落点裂地波）
      scheduleTimer(() => {
        if (isReduced() || !ensureCanvas()) return;
        triggerImpactFrame('gold_contrast', 54);
        pillars.push({
          x: target.x,
          y: height * 0.5,
          w: 210,
          h: height * 1.15,
          tiltDeg: 4,
          theme: 'gold',
          softRay: true,
          intense: true,
          elapsed: 0,
          duration: 860
        });
        spawnLightningBolt(target.x - 32, 0, target.x - 16, target.y + 36, 'gold', 2, 480);
        spawnLightningBolt(target.x + 32, 0, target.x + 16, target.y + 36, 'white', 2, 480);
        shockwaves.push({ x: target.x, y: target.y, rx: 20, ry: 8, maxRx: Math.max(width, height) * 0.44, maxRy: 88, theme: 'gold', outerW: 24, midW: 9, coreW: 3.2, life: 1, decay: 0.026 });
        spawnFlares(target.x, target.y, { theme: 'gold', count: 4, spread: 36, size: 165, decay: 0.026 });
        spawnShards(target.x, target.y, { themes: ['gold', 'white'], count: 26, minSpeed: 4.5, maxSpeed: 14.0, size: 26, gravity: 0.2, decay: 0.016 });
        spawnSparks(target.x, target.y, { theme: 'gold', count: 30, minSpeed: 5.5, maxSpeed: 16.0, size: 40, gravity: 0.12, decay: 0.024 });
        hitstop(74, 'gold', targetEl);
        shake('heavy', { x: 0, y: 1 });
        ensureLoop();
      }, 180);

      ensureLoop();
      return;
    }

    if (variant !== 'fallen') {
      // #9·逆 暴君诏令：真实变宽锥形玻璃碎裂纹 + 玻璃反光三角片 + 空间碎晶炸飞
      playCutin('tyrant_decree', { targetEl });
      spotlightDim(1060, 'crimson');
      spawnImplosion(center.x, center.y, 'crimson', 24, 240);

      scheduleTimer(() => {
        if (isReduced() || !ensureCanvas()) return;
        triggerImpactFrame('white', 54);
        chromaticPulse(145, 'crimson');
        spawnTaperedGlassCracks(center.x, center.y, 11, 900);
        shockwaves.push({ x: center.x, y: center.y, rx: 24, ry: 24, maxRx: Math.hypot(width, height) * 0.68, maxRy: Math.hypot(width, height) * 0.68, theme: 'crimson', outerW: 22, midW: 8, coreW: 2.8, life: 1, decay: 0.024 });
        spawnFlares(center.x, center.y, { theme: 'crimson', count: 4, spread: 42, size: 145, decay: 0.028 });
        spawnShards(center.x, center.y, { themes: ['crimson', 'gold', 'white'], count: 28, minSpeed: 5.5, maxSpeed: 16.5, size: 30, gravity: 0.16, upBias: -1.6, decay: 0.015 });
        spawnSparks(center.x, center.y, { theme: 'gold', count: 26, minSpeed: 5.0, maxSpeed: 14.5, size: 38, gravity: 0.06, decay: 0.024 });
        hitstop(74, 'crimson', originEl);
        shake('heavy', { circular: true });
        ensureLoop();
      }, 180);

      ensureLoop();
      return;
    }

    // ==================== #10·逆 堕天圣裁（最高规格 Boss 级三段式演出 ~1.12s） ====================
    playCutin('fallen_judgment', { targetEl });
    spotlightDim(1120, 'abyss');
    spawnImplosion(center.x, center.y, 'crimson', 28, 280);
    spawnImplosion(target.x, target.y, 'gold', 16, 170);

    scheduleTimer(() => {
      if (isReduced() || !ensureCanvas()) return;
      triggerImpactFrame('bw_invert', 58);
      chromaticPulse(150, 'violet');

      const diagLen = Math.hypot(width, height) * 1.05;
      const diagDeg = -(Math.atan2(height, width) * 180) / Math.PI;
      slashBlades.push({ x: center.x, y: center.y, length: diagLen, thickness: 64, angleDeg: diagDeg, theme: 'crimson', elapsed: 0, duration: 420 });
      rifts.push({ x: center.x, y: center.y, span: diagLen, angleDeg: diagDeg, theme: 'gold', elapsed: 0, duration: 920 });
      spawnTaperedGlassCracks(target.x, target.y, 7, 860);

      shockwaves.push({ x: target.x, y: target.y, rx: 22, ry: 22, maxRx: Math.hypot(width, height) * 0.68, maxRy: Math.hypot(width, height) * 0.68, theme: 'crimson', outerW: 26, midW: 10, coreW: 3.6, life: 1, decay: 0.022 });
      spawnFlares(target.x, target.y, { theme: 'gold', count: 5, spread: 50, size: 170, decay: 0.022 });

      spawnFeathers(center.x, center.y, { themes: ['gold', 'violet', 'crimson'], count: 46, minSpeed: 4.2, maxSpeed: 14.5, size: 42, gravity: 0.07, decay: 0.012, fgRatio: 0.25 });
      spawnShards(target.x, target.y, { themes: ['crimson', 'gold', 'violet'], count: 24, minSpeed: 5.0, maxSpeed: 15.0, size: 28, gravity: 0.16, decay: 0.016 });
      spawnLightningBolt(0, height * 0.9, target.x, target.y, 'violet', 3, 560);
      spawnLightningBolt(width, height * 0.1, target.x, target.y, 'gold', 3, 560);

      hitstop(78, 'violet', targetEl);
      shake('heavy', { x: 0, y: target.y >= center.y ? 1 : -1 });
      ensureLoop();
    }, 185);

    // Stage 3 余波第二斩（310ms）：反手交叉紫炎斩击收割
    scheduleTimer(() => {
      if (isReduced() || !ensureCanvas()) return;
      const diagLen = Math.hypot(width, height) * 0.88;
      const diagDeg = (Math.atan2(height, width) * 180) / Math.PI;
      slashBlades.push({ x: target.x, y: target.y, length: diagLen * 0.72, thickness: 46, angleDeg: diagDeg, theme: 'violet', elapsed: 0, duration: 360 });
      spawnSparks(target.x, target.y, { theme: 'gold', count: 24, minSpeed: 5.0, maxSpeed: 14.0, size: 38, gravity: 0.1, decay: 0.025 });
      ensureLoop();
    }, 310);

    ensureLoop();
  }

  function victoryBurst() {
    vibrate('medium');
    if (isReduced() || !ensureCanvas()) return;
    const cx = width * 0.5;
    const cy = height * 0.36;
    spawnFlares(cx, cy, { theme: 'gold', count: 7, spread: 90, size: 130, decay: 0.024 });
    spawnFeathers(cx, cy, { themes: ['gold', 'white'], count: 28, minSpeed: 3.5, maxSpeed: 10.5, size: 36, gravity: 0.08, decay: 0.015 });
    spawnSparks(cx, cy, { theme: 'gold', count: 32, minSpeed: 4.0, maxSpeed: 11.5, size: 34, gravity: 0.09, decay: 0.022 });
    ensureLoop();
  }

  // ==================== Canvas 主绘制循环（100% lighter + 离屏图集 + 三层发光笔触） ====================

  function tick(now) {
    if (!ctx || paused || isReduced()) {
      running = false;
      rafId = 0;
      return;
    }

    const rawDt = Math.min(48, Math.max(8, now - lastTime));
    lastTime = now;
    const dt = rawDt * timeScale;
    const frameScale = dt / 16.6667;

    ctx.clearRect(0, 0, width, height);

    // 1. 体积金色圣殿光束（God-rays：倾斜 14°–18°，两侧完全透明渐变羽化无硬白边）
    for (let i = pillars.length - 1; i >= 0; i--) {
      const pl = pillars[i];
      pl.elapsed += dt;
      if (pl.elapsed < 0) continue;
      const t = Math.min(1, pl.elapsed / pl.duration);
      const alpha = Math.sin(t * Math.PI);
      const w = pl.w * (t < 0.18 ? 0.65 + (t / 0.18) * 0.45 : 1.08 - t * 0.15);
      const th = THEMES[pl.theme] || THEMES.gold;
      const tiltRad = ((pl.tiltDeg || 0) * Math.PI) / 180;
      const len = pl.h;

      ctx.save();
      ctx.translate(pl.x, pl.y);
      ctx.rotate(tiltRad);
      ctx.globalCompositeOperation = 'lighter';

      // 纯透明线性渐变羽化光束（无硬白边）
      const hGrad = ctx.createLinearGradient(-w * 0.5, 0, w * 0.5, 0);
      hGrad.addColorStop(0, 'rgba(255, 240, 180, 0)');
      hGrad.addColorStop(0.28, pl.intense ? 'rgba(255, 224, 130, 0.34)' : 'rgba(255, 224, 130, 0.18)');
      hGrad.addColorStop(0.5, pl.intense ? 'rgba(255, 250, 224, 0.72)' : 'rgba(255, 246, 206, 0.38)');
      hGrad.addColorStop(0.72, pl.intense ? 'rgba(255, 224, 130, 0.34)' : 'rgba(255, 224, 130, 0.18)');
      hGrad.addColorStop(1, 'rgba(255, 240, 180, 0)');

      ctx.globalAlpha = Math.max(0, alpha * 0.92);
      ctx.fillStyle = hGrad;
      ctx.beginPath();
      ctx.moveTo(-w * 0.32, -len * 0.52);
      ctx.lineTo(w * 0.32, -len * 0.52);
      ctx.lineTo(w * 0.62, len * 0.52);
      ctx.lineTo(-w * 0.62, len * 0.52);
      ctx.closePath();
      ctx.fill();

      // 柔光中心高光轴（仍保持两端透明羽化，无硬边界）
      const coreW = w * (pl.intense ? 0.32 : 0.24);
      const cGrad = ctx.createLinearGradient(-coreW, 0, coreW, 0);
      cGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
      cGrad.addColorStop(0.5, pl.intense ? 'rgba(255, 252, 232, 0.72)' : th.outer);
      cGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.globalAlpha = Math.max(0, alpha * 0.76);
      ctx.fillStyle = cGrad;
      ctx.fillRect(-coreW, -len * 0.52, coreW * 2, len);
      ctx.restore();

      if (pl.elapsed >= pl.duration) pillars.splice(i, 1);
    }

    // 2. 3D 球面渐变六边形蜂巢护盾墙（#4·正 圣盾展开 & 弹反）
    for (let i = hexWalls.length - 1; i >= 0; i--) {
      const hw = hexWalls[i];
      hw.elapsed += dt;
      const t = Math.min(1, hw.elapsed / hw.duration);
      const scale = hw.mode === 'block' ? (0.86 + Math.sin(Math.min(1, t * 2) * Math.PI * 0.5) * 0.28) : (0.72 + Math.min(1, t * 3) * 0.28);
      const fade = t < 0.2 ? t / 0.2 : Math.max(0, (1 - t) / 0.8);
      const r = hw.radius * scale;
      const th = THEMES[hw.theme] || THEMES.gold;

      ctx.save();
      ctx.translate(hw.x, hw.y);
      ctx.globalCompositeOperation = 'lighter';

      // 六边形外框轨迹
      const traceHex = (rad, ox = 0, oy = 0) => {
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (Math.PI / 3) * k - Math.PI / 6;
          const px = ox + Math.cos(a) * rad;
          const py = oy + Math.sin(a) * rad;
          if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
      };

      // 立体球面穹壁渐变填色
      traceHex(r);
      const dome = ctx.createRadialGradient(-r * 0.22, -r * 0.28, r * 0.08, 0, 0, r);
      dome.addColorStop(0, 'rgba(255, 252, 232, 0.52)');
      dome.addColorStop(0.45, th.outer);
      dome.addColorStop(0.88, th.mid);
      dome.addColorStop(1, 'rgba(255, 217, 125, 0.06)');
      ctx.globalAlpha = fade * 0.78;
      ctx.fillStyle = dome;
      ctx.fill();

      // 内部蜂巢网格 + 流光斜向扫面
      ctx.save();
      ctx.clip();
      const cellR = r * 0.31;
      for (let gx = -1; gx <= 1; gx++) {
        for (let gy = -1; gy <= 1; gy++) {
          const cx = gx * cellR * 1.56;
          const cy = gy * cellR * 1.72 + (Math.abs(gx) % 2) * cellR * 0.86;
          traceHex(cellR * 0.9, cx, cy);
          ctx.globalAlpha = fade * 0.36;
          ctx.strokeStyle = th.hex;
          ctx.lineWidth = 2.2;
          ctx.stroke();
        }
      }
      const sweepPos = -r * 1.4 + t * r * 2.8;
      const sweepG = ctx.createLinearGradient(sweepPos - 36, -r, sweepPos + 36, r);
      sweepG.addColorStop(0, 'rgba(255,255,255,0)');
      sweepG.addColorStop(0.5, 'rgba(255,255,255,0.68)');
      sweepG.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalAlpha = fade;
      ctx.fillStyle = sweepG;
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.restore();

      // 三层堆叠外框亮线
      strokeGlowPath(() => traceHex(r), hw.theme, { outerW: 18, midW: 6.5, coreW: 2.2, alpha: fade });
      ctx.restore();

      if (hw.elapsed >= hw.duration) hexWalls.splice(i, 1);
    }

    // 3. 腐蚀毒雾团（#3·逆 剧毒蔓延）
    for (let i = fogClouds.length - 1; i >= 0; i--) {
      const fg = fogClouds[i];
      fg.elapsed += dt;
      const t = Math.min(1, fg.elapsed / fg.duration);
      fg.x += fg.vx * frameScale;
      fg.y += fg.vy * frameScale;
      fg.vx *= Math.pow(0.95, frameScale);
      fg.vy *= Math.pow(0.95, frameScale);
      const alpha = Math.sin(t * Math.PI) * 0.65;
      const rad = fg.radius * (0.65 + t * 0.72);
      drawAtlasSprite('softGlow', fg.theme, fg.x, fg.y, rad * 2, rad * 2, alpha);
      if (fg.elapsed >= fg.duration) fogClouds.splice(i, 1);
    }

    // 4. 空间裂隙（-4 颠倒 / #10·逆 堕天空间撕裂）
    for (let i = rifts.length - 1; i >= 0; i--) {
      const rf = rifts[i];
      rf.elapsed += dt;
      const t = Math.min(1, rf.elapsed / rf.duration);
      const expand = Math.min(1, t / 0.14);
      const fade = t < 0.7 ? 1 : Math.max(0, (1 - t) / 0.3);
      const half = rf.span * 0.5 * expand;

      ctx.save();
      ctx.translate(rf.x, rf.y);
      ctx.rotate((rf.angleDeg * Math.PI) / 180);
      // 撕裂暗黑隙核
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = fade * 0.92;
      ctx.fillStyle = '#07020f';
      ctx.beginPath();
      ctx.moveTo(-half, 0);
      ctx.quadraticCurveTo(0, -18 * fade, half, 0);
      ctx.quadraticCurveTo(0, 18 * fade, -half, 0);
      ctx.closePath();
      ctx.fill();

      // 三层发光裂隙上下边线
      strokeGlowPath((c) => {
        c.moveTo(-half, 0);
        c.quadraticCurveTo(0, -18 * fade, half, 0);
        c.moveTo(-half, 0);
        c.quadraticCurveTo(0, 18 * fade, half, 0);
      }, rf.theme, { outerW: 24, midW: 8.5, coreW: 2.8, alpha: fade });
      ctx.restore();

      if (rf.elapsed >= rf.duration) rifts.splice(i, 1);
    }

    // 5. T1/T2 宽幅发光扫描光幕（情报探查 & 占星控顶）
    for (let i = curtains.length - 1; i >= 0; i--) {
      const ct = curtains[i];
      ct.elapsed += dt;
      const t = Math.min(1, ct.elapsed / ct.duration);
      const alpha = Math.sin(t * Math.PI);
      const th = THEMES[ct.theme] || THEMES.gold;
      const scanY = ct.y - ct.h * 0.48 + t * ct.h * 0.96;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const boxG = ctx.createLinearGradient(0, scanY - 44, 0, scanY + 18);
      boxG.addColorStop(0, 'rgba(255,255,255,0)');
      boxG.addColorStop(0.55, th.outer);
      boxG.addColorStop(0.88, th.mid);
      boxG.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalAlpha = alpha * 0.86;
      ctx.fillStyle = boxG;
      ctx.fillRect(ct.x - ct.w * 0.5, ct.y - ct.h * 0.5, ct.w, ct.h);

      strokeGlowPath((c) => {
        c.moveTo(ct.x - ct.w * 0.52, scanY);
        c.lineTo(ct.x + ct.w * 0.52, scanY);
      }, ct.theme, { outerW: 18, midW: 6.5, coreW: 2.5, alpha });
      ctx.restore();

      if (ct.elapsed >= ct.duration) curtains.splice(i, 1);
    }

    // 6. 气浪冲击波（三层堆叠发光笔触）
    for (let i = shockwaves.length - 1; i >= 0; i--) {
      const sw = shockwaves[i];
      const lerpRate = Math.min(0.45, 0.16 * frameScale);
      sw.rx += (sw.maxRx - sw.rx) * lerpRate;
      sw.ry += (sw.maxRy - sw.ry) * lerpRate;
      sw.life -= sw.decay * frameScale;
      if (sw.life <= 0) {
        shockwaves.splice(i, 1);
        continue;
      }
      strokeGlowPath((c) => {
        if (typeof c.ellipse === 'function') {
          c.ellipse(sw.x, sw.y, Math.max(2, sw.rx), Math.max(2, sw.ry), 0, 0, Math.PI * 2);
        } else {
          c.arc(sw.x, sw.y, Math.max(2, sw.rx), 0, Math.PI * 2);
        }
      }, sw.theme, {
        outerW: Math.max(10, (sw.outerW || 20) * sw.life),
        midW: Math.max(4, (sw.midW || 7.5) * sw.life),
        coreW: Math.max(1.5, (sw.coreW || 2.5) * sw.life),
        alpha: sw.life
      });
    }

    // 7. 彗星渐细多边形光带（T1 筹码/换牌/剑影对撞前冲）
    for (let i = cometRibbons.length - 1; i >= 0; i--) {
      const rb = cometRibbons[i];
      rb.elapsed += dt;
      const t = Math.min(1, rb.elapsed / rb.duration);
      const pt = (u) => {
        const inv = 1 - u;
        return {
          x: inv * inv * rb.x0 + 2 * inv * u * rb.cx + u * u * rb.x1,
          y: inv * inv * rb.y0 + 2 * inv * u * rb.cy + u * u * rb.y1
        };
      };

      // 沿途洒出微小星尘火花
      rb.sparkAccumulator += dt;
      if (rb.sparkAccumulator >= 16) {
        rb.sparkAccumulator = 0;
        const hp = pt(t);
        pushParticle({
          atlas: 'sparkStreak',
          theme: rb.theme,
          x: hp.x + (Math.random() - 0.5) * 8,
          y: hp.y + (Math.random() - 0.5) * 8,
          vx: (Math.random() - 0.5) * 1.4,
          vy: (Math.random() - 0.5) * 1.4,
          gravity: 0.02,
          drag: 0.9,
          size: 18 + Math.random() * 10,
          aspect: 0.36,
          life: 1,
          decay: 0.075
        });
      }

      // 构建前端粗、尾部渐细的彗星多边形轮廓
      const segs = 12;
      const tailT = Math.max(0, t - 0.42);
      const leftPts = [];
      const rightPts = [];
      for (let s = 0; s <= segs; s++) {
        const f = s / segs;
        const u = tailT + (t - tailT) * f;
        const p = pt(u);
        const nxt = pt(Math.min(1, u + 0.02));
        const ang = Math.atan2(nxt.y - p.y, nxt.x - p.x);
        const nx = -Math.sin(ang);
        const ny = Math.cos(ang);
        const w = rb.headWidth * Math.pow(f, 1.35);
        leftPts.push({ x: p.x + nx * w, y: p.y + ny * w });
        rightPts.unshift({ x: p.x - nx * w, y: p.y - ny * w });
      }
      const th = THEMES[rb.theme] || THEMES.gold;
      const head = pt(t);

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = th.hex;
      ctx.beginPath();
      leftPts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      rightPts.forEach((p) => ctx.lineTo(p.x, p.y));
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // 纯白炽热脊线
      strokeGlowPath((c) => {
        const midPt = pt((tailT + t) * 0.5);
        const tailPt = pt(tailT);
        c.moveTo(tailPt.x, tailPt.y);
        c.quadraticCurveTo(midPt.x, midPt.y, head.x, head.y);
      }, rb.theme, { outerW: rb.headWidth * 1.8, midW: rb.headWidth * 0.72, coreW: 2.8, alpha: 1 });

      drawAtlasSprite('starFlare', rb.theme, head.x, head.y, rb.headWidth * 4.5, rb.headWidth * 4.5, 0.95);

      if (rb.elapsed >= rb.duration) {
        if (typeof rb.onArrive === 'function') {
          try { rb.onArrive(); } catch (_) {}
        }
        cometRibbons.splice(i, 1);
      }
    }

    // 8. 3 条错落非对称渐细荆棘鞭（#4·逆：前端粗、末尾细长，顺鞭势倾斜倒刺）
    for (let i = whips.length - 1; i >= 0; i--) {
      const wp = whips[i];
      wp.elapsed += dt;
      if (wp.elapsed < (wp.delay || 0)) continue;
      const activeElapsed = wp.elapsed - (wp.delay || 0);
      const shootT = Math.min(1, activeElapsed / wp.shootDuration);
      const fadeT = activeElapsed <= wp.shootDuration
        ? 1
        : Math.max(0, 1 - (activeElapsed - wp.shootDuration) / (wp.totalDuration - wp.shootDuration));

      const pt = (u) => {
        const inv = 1 - u;
        const inv2 = inv * inv;
        const u2 = u * u;
        return {
          x: inv2 * inv * wp.x0 + 3 * inv2 * u * wp.c1x + 3 * inv * u2 * wp.c2x + u2 * u * wp.x1,
          y: inv2 * inv * wp.y0 + 3 * inv2 * u * wp.c1y + 3 * inv * u2 * wp.c2y + u2 * u * wp.y1
        };
      };
      const deriv = (u) => {
        const inv = 1 - u;
        return {
          x: 3 * inv * inv * (wp.c1x - wp.x0) + 6 * inv * u * (wp.c2x - wp.c1x) + 3 * u * u * (wp.x1 - wp.c2x),
          y: 3 * inv * inv * (wp.c1y - wp.y0) + 6 * inv * u * (wp.c2y - wp.c1y) + 3 * u * u * (wp.y1 - wp.c2y)
        };
      };

      // 构造渐细鞭身多边形（根部 baseW -> 末梢 tipW）
      const steps = 18;
      const leftPts = [];
      const rightPts = [];
      const centerPts = [];
      for (let s = 0; s <= steps; s++) {
        const f = s / steps;
        const u = f * shootT;
        const p = pt(u);
        const dv = deriv(u);
        const dLen = Math.hypot(dv.x, dv.y) || 1;
        const nx = -dv.y / dLen;
        const ny = dv.x / dLen;
        const halfW = (wp.baseW + (wp.tipW - wp.baseW) * Math.pow(f, 0.85)) * 0.5;
        centerPts.push(p);
        leftPts.push({ x: p.x + nx * halfW, y: p.y + ny * halfW });
        rightPts.unshift({ x: p.x - nx * halfW, y: p.y - ny * halfW });
      }

      const th = THEMES[wp.theme] || THEMES.crimson;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fadeT * 0.86;
      ctx.fillStyle = th.hex;
      ctx.beginPath();
      leftPts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      rightPts.forEach((p) => ctx.lineTo(p.x, p.y));
      ctx.closePath();
      ctx.fill();

      // 外晕 + 炽白鞭芯
      strokeGlowPath((c) => {
        centerPts.forEach((p, idx) => (idx === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
      }, wp.theme, { outerW: wp.baseW * 1.9, midW: Math.max(3.5, wp.baseW * 0.52), coreW: 2.0, alpha: fadeT });

      // 顺着挥击切线方向向前倾掠的尖锐倒刺
      for (let b = 0; b < wp.barbCount; b++) {
        const u = 0.14 + (0.74 * b) / Math.max(1, wp.barbCount - 1);
        if (u > shootT) continue;
        const pos = pt(u);
        const dv = deriv(u);
        const dLen = Math.hypot(dv.x, dv.y) || 1;
        const tx = dv.x / dLen;
        const ty = dv.y / dLen;
        const side = b % 2 === 0 ? 1 : -1;
        const nx = -ty * side;
        const ny = tx * side;
        const scale = 1 - u * 0.45;
        const barbLen = 20 * scale;
        const barbW = 4.0 * scale;
        // 顺势前倾（+tx * 0.58）
        const tipX = pos.x + (nx * 0.78 + tx * 0.58) * barbLen;
        const tipY = pos.y + (ny * 0.78 + ty * 0.58) * barbLen;

        ctx.globalAlpha = fadeT * 0.94;
        ctx.fillStyle = th.hex;
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(pos.x + tx * barbW, pos.y + ty * barbW);
        ctx.lineTo(pos.x - tx * barbW, pos.y - ty * barbW);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      if (activeElapsed >= wp.totalDuration) whips.splice(i, 1);
    }

    // 9. 巨幅斩击剑气（#6 骑士交叉刃 / #10·逆 对角空间斩）
    for (let i = slashBlades.length - 1; i >= 0; i--) {
      const sb = slashBlades[i];
      sb.elapsed += dt;
      const t = Math.min(1, sb.elapsed / sb.duration);
      const extend = Math.min(1, t / 0.24);
      const fade = t < 0.35 ? 1 : Math.max(0, (1 - t) / 0.65);
      const half = sb.length * 0.5 * extend;
      const th = THEMES[sb.theme] || THEMES.gold;

      ctx.save();
      ctx.translate(sb.x, sb.y);
      ctx.rotate((sb.angleDeg * Math.PI) / 180);
      ctx.globalCompositeOperation = 'lighter';

      // 新月形剑气实体外刃 + 纯白内刃
      ctx.globalAlpha = fade * 0.88;
      ctx.fillStyle = th.hex;
      ctx.beginPath();
      ctx.moveTo(-half, 8);
      ctx.quadraticCurveTo(0, -sb.thickness, half, 8);
      ctx.quadraticCurveTo(0, -sb.thickness * 0.38, -half, 8);
      ctx.closePath();
      ctx.fill();

      strokeGlowPath((c) => {
        c.moveTo(-half * 0.96, 6);
        c.quadraticCurveTo(0, -sb.thickness * 0.68, half * 0.96, 6);
      }, sb.theme, { outerW: Math.max(18, sb.thickness * 0.65), midW: Math.max(7, sb.thickness * 0.26), coreW: 3.2, alpha: fade });
      ctx.restore();

      if (sb.elapsed >= sb.duration) slashBlades.splice(i, 1);
    }

    // 10. 圣心爪痕撕裂口（#4·逆 / 碎心）
    for (let i = clawMarks.length - 1; i >= 0; i--) {
      const cm = clawMarks[i];
      cm.elapsed += dt;
      const t = Math.min(1, cm.elapsed / cm.duration);
      const fade = t < 0.22 ? t / 0.22 : Math.max(0, (1 - t) / 0.78);
      const half = cm.size * 0.5;
      ctx.save();
      ctx.translate(cm.x, cm.y);
      ctx.rotate((cm.angleDeg * Math.PI) / 180);
      [-16, 0, 16].forEach((off, idx) => {
        const len = half * (idx === 1 ? 1.1 : 0.88);
        strokeGlowPath((c) => {
          c.moveTo(-len, off - 6);
          c.quadraticCurveTo(0, off + 8, len, off - 2);
        }, 'crimson', { outerW: 18, midW: 7, coreW: 2.5, alpha: fade });
      });
      ctx.restore();
      if (cm.elapsed >= cm.duration) clawMarks.splice(i, 1);
    }

    // 11. #2·逆 巨型猩红狙击/刑架十字光锁
    for (let i = crossLocks.length - 1; i >= 0; i--) {
      const cl = crossLocks[i];
      cl.elapsed += dt;
      const t = Math.min(1, cl.elapsed / cl.duration);
      const clampT = Math.min(1, t / 0.34);
      const r = cl.startRadius + (cl.endRadius - cl.startRadius) * clampT;
      const fade = t < 0.75 ? 1 : Math.max(0, (1 - t) / 0.25);
      const rot = (1 - clampT) * 0.75;

      ctx.save();
      ctx.translate(cl.x, cl.y);
      ctx.rotate(rot);
      strokeGlowPath((c) => {
        c.moveTo(-r * 1.3, 0); c.lineTo(-r * 0.35, 0);
        c.moveTo(r * 0.35, 0); c.lineTo(r * 1.3, 0);
        c.moveTo(0, -r * 1.3); c.lineTo(0, -r * 0.35);
        c.moveTo(0, r * 0.35); c.lineTo(0, r * 1.3);
        c.moveTo(0, -r * 0.85); c.lineTo(r * 0.85, 0); c.lineTo(0, r * 0.85); c.lineTo(-r * 0.85, 0); c.closePath();
      }, cl.theme, { outerW: 20, midW: 7.5, coreW: 2.8, alpha: fade });
      ctx.restore();

      if (cl.elapsed >= cl.duration) crossLocks.splice(i, 1);
    }

    // 12. 幽紫/幽绿毒雾蛇形卷须（三层堆叠发光）
    for (let i = tendrils.length - 1; i >= 0; i--) {
      const td = tendrils[i];
      td.elapsed += dt;
      const t = Math.min(1, td.elapsed / td.duration);
      const fade = t < 0.7 ? 1 : Math.max(0, (1 - t) / 0.3);
      const cos = Math.cos(td.angle);
      const sin = Math.sin(td.angle);
      const nx = -sin;
      const ny = cos;
      const maxLen = td.len * Math.min(1, t * 1.45);
      strokeGlowPath((c) => {
        c.moveTo(td.x, td.y);
        for (let s = 1; s <= 14; s++) {
          const u = s / 14;
          const wave = Math.sin(u * Math.PI * td.freq + td.phase + t * 5.2) * td.amp * u;
          c.lineTo(td.x + cos * maxLen * u + nx * wave, td.y + sin * maxLen * u + ny * wave);
        }
      }, td.theme, { outerW: 18, midW: 6.5, coreW: 2.2, alpha: fade });
      if (td.elapsed >= td.duration) tendrils.splice(i, 1);
    }

    // 13. 高压分支闪电 / 雷枪（审判链 / 堕天圣裁 / 皇权）
    for (let i = bolts.length - 1; i >= 0; i--) {
      const bt = bolts[i];
      bt.elapsed += dt;
      const t = Math.min(1, bt.elapsed / bt.duration);
      const flicker = Math.sin(bt.elapsed * 0.14) > -0.35 ? 1 : 0.45;
      const fade = Math.max(0, (1 - t)) * flicker;
      strokeGlowPath((c) => {
        bt.segs.forEach((p, idx) => (idx === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
      }, bt.theme, { outerW: 26, midW: 9.5, coreW: 3.4, alpha: fade });

      bt.subBranches.forEach((bp) => {
        strokeGlowPath((c) => {
          bp.forEach((p, idx) => (idx === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
        }, bt.theme, { outerW: 16, midW: 5.5, coreW: 2.0, alpha: fade * 0.85 });
      });

      if (bt.elapsed >= bt.duration) bolts.splice(i, 1);
    }

    // 14. 真实变宽锥形玻璃碎裂纹 + 玻璃反光三角片（#9·逆 暴君诏令 / #10·逆）
    for (let i = cracks.length - 1; i >= 0; i--) {
      const ck = cracks[i];
      ck.elapsed += dt;
      const t = Math.min(1, ck.elapsed / ck.duration);
      const spread = Math.min(1, t / 0.10);
      const fade = t < 0.65 ? 1 : Math.max(0, (1 - t) / 0.35);
      const maxIdx = Math.max(1, Math.floor((ck.pts.length - 1) * spread));

      const leftSide = [];
      const rightSide = [];
      for (let k = 0; k <= maxIdx; k++) {
        const p = ck.pts[k];
        const nextP = ck.pts[Math.min(ck.pts.length - 1, k + 1)];
        const prevP = ck.pts[Math.max(0, k - 1)];
        const dx = nextP.x - prevP.x;
        const dy = nextP.y - prevP.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        const halfW = (p.w || 1) * 0.5;
        leftSide.push({ x: p.x + nx * halfW, y: p.y + ny * halfW });
        rightSide.unshift({ x: p.x - nx * halfW, y: p.y - ny * halfW });
      }

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      // 暗红/暗金边缘细反光层（紧贴裂缝，绝非粗氖灯管）
      ctx.globalAlpha = fade * 0.78;
      ctx.strokeStyle = ck.rimColor || '#ff4d6d';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      leftSide.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      rightSide.forEach((p) => ctx.lineTo(p.x, p.y));
      ctx.closePath();
      ctx.stroke();

      // 锐利白炽碎裂核心
      ctx.globalAlpha = fade * 0.96;
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.restore();

      if (ck.elapsed >= ck.duration) cracks.splice(i, 1);
    }

    // 14b. 裂缝交界带微弱玻璃反光的多边形碎片
    for (let i = glassShards.length - 1; i >= 0; i--) {
      const gs = glassShards[i];
      gs.elapsed += dt;
      gs.x += gs.vx * frameScale;
      gs.y += gs.vy * frameScale;
      gs.rot += gs.vRot * frameScale;
      const t = Math.min(1, gs.elapsed / gs.duration);
      const fade = t < 0.65 ? 1 : Math.max(0, (1 - t) / 0.35);

      ctx.save();
      ctx.translate(gs.x, gs.y);
      ctx.rotate(gs.rot);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fade;
      ctx.beginPath();
      gs.poly.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = gs.tint;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.restore();

      if (gs.elapsed >= gs.duration) glassShards.splice(i, 1);
    }

    // 15. 离屏图集粒子主队列（sparkStreak / shard / feather / starFlare / softGlow）
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * frameScale;
      p.y += p.vy * frameScale;
      const dragPow = Math.pow(p.drag || 0.92, frameScale);
      p.vx *= dragPow;
      p.vy = p.vy * dragPow + (p.gravity || 0) * frameScale;
      if (p.spinSpeed) p.spin = (p.spin || 0) + p.spinSpeed * frameScale;
      if (p.flutterPhase !== undefined) {
        p.flutterPhase += 0.14 * frameScale;
        p.x += Math.sin(p.flutterPhase) * 0.85 * frameScale;
      }
      p.life -= (p.decay || 0.03) * frameScale;

      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }

      const angle = p.atlas === 'sparkStreak'
        ? Math.atan2(p.vy, p.vx)
        : (p.spin || 0);
      const drawW = p.size * (p.atlas === 'starFlare' ? (1.2 - 0.25 * p.life) : (0.65 + 0.35 * p.life));
      const drawH = drawW * (p.aspect || 1);
      const alpha = p.atlas === 'starFlare'
        ? Math.sin(Math.min(1, 1 - p.life) * Math.PI) * 1.1
        : Math.min(1, p.life * 1.15);
      drawAtlasSprite(p.atlas, p.theme, p.x, p.y, drawW, drawH, alpha, angle, ctx);
    }

    // 16. Cut-in 前景少量星芒/羽毛漂浮（保证光柱/裂纹不割裂文字，仅允许轻碎星羽掠过）
    if (fgCtx && (fgParticles.length > 0 || fgDirty)) {
      fgCtx.clearRect(0, 0, width, height);
      fgDirty = fgParticles.length > 0;
      for (let i = fgParticles.length - 1; i >= 0; i--) {
        const p = fgParticles[i];
        p.x += p.vx * frameScale;
        p.y += p.vy * frameScale;
        const dragPow = Math.pow(p.drag || 0.92, frameScale);
        p.vx *= dragPow;
        p.vy = p.vy * dragPow + (p.gravity || 0) * frameScale;
        if (p.spinSpeed) p.spin = (p.spin || 0) + p.spinSpeed * frameScale;
        if (p.flutterPhase !== undefined) {
          p.flutterPhase += 0.14 * frameScale;
          p.x += Math.sin(p.flutterPhase) * 0.85 * frameScale;
        }
        p.life -= (p.decay || 0.03) * frameScale;
        if (p.life <= 0) {
          fgParticles.splice(i, 1);
          continue;
        }
        const angle = p.atlas === 'sparkStreak' ? Math.atan2(p.vy, p.vx) : (p.spin || 0);
        const drawW = p.size * (0.65 + 0.35 * p.life);
        const drawH = drawW * (p.aspect || 1);
        drawAtlasSprite(p.atlas, p.theme, p.x, p.y, drawW, drawH, Math.min(1, p.life * 0.9), angle, fgCtx);
      }
    }

    if (hasActiveEffects()) {
      rafId = requestAnimationFrame(tick);
    } else {
      running = false;
      rafId = 0;
    }
  }

  function getParticleCount() {
    return (
      particles.length +
      fgParticles.length +
      shockwaves.length +
      cometRibbons.length +
      curtains.length +
      slashBlades.length +
      hexWalls.length +
      whips.length +
      clawMarks.length +
      crossLocks.length +
      fogClouds.length +
      tendrils.length +
      bolts.length +
      cracks.length +
      glassShards.length +
      pillars.length +
      rifts.length
    );
  }

  root.ArcanaVFX = {
    init,
    setMode,
    getMode,
    setReducedMotion,
    setTimeScale,
    getTimeScale,
    setPaused,
    vibrate,
    shake,
    spotlightDim,
    triggerImpactFrame,
    hitstop,
    chromaticPulse,
    hueInvertPulse,
    playCutin,
    cardReverseFlip,
    cardSlam,
    heartShatter,
    judgmentChain,
    shieldUp,
    shieldBlock,
    thornsReflect,
    duelClash,
    secretSet,
    secretReveal,
    worldInvert,
    sanctuary,
    ultimateCast,
    fateSpark,
    intelProbe,
    swapArc,
    resonanceBurst,
    victoryBurst,
    getParticleCount
  };
})(typeof window !== 'undefined' ? window : globalThis);
