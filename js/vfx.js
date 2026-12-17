/**
 * 《双面神谕 · Two Faced Oracle》高级视听特效与物理打击感引擎 (v2.0)
 * - 离屏柔光精灵预渲染（暖金 / 深渊紫 / 猩红 / 圣白）+ globalCompositeOperation = 'lighter'
 * - 严格限定 3 种粒子形态：运动拖尾光丝（Spark Streak）、锐角多边形晶屑（Crystal Shard）、缓升星尘（Ambient Dust）
 * - 精致 SVG 几何演出层（pointer-events: none）：塔罗双环星盘法阵、锋利弯月斩击光刃、六边形能量护盾
 * - 舞台聚光压暗（Spotlight Dim）、物理阻尼弹簧震屏（amp *= 0.80 + ±0.5deg 微旋）、瞬时微顿帧（Hitstop 55–65ms）
 * - 完整兼容慢动作审片（setTimeScale）、精简动效开关及 Node / headless-sim.js 无头环境
 */
(function (root) {
  const VFX_STORAGE_KEY = 'arcana_duel_vfx_mode';
  const LEGACY_MOTION_KEY = 'arcana_reduced_motion';
  const MAX_PARTICLES = 180;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  let canvas = null;
  let ctx = null;
  let svgLayer = null;
  let dimEl = null;
  let flashEl = null;
  let crimsonVigEl = null;

  let width = 1280;
  let height = 720;
  let rafId = 0;
  let running = false;
  let lastTime = 0;
  let paused = false;
  let timeScale = 1.0;
  let vfxMode = loadInitialVfxMode();

  const particles = [];
  const shockwaves = [];
  const ribbons = [];
  const whips = [];
  const pillars = [];

  // 离屏柔光精灵贴图缓存
  const glowSprites = Object.create(null);
  const SPRITE_COLORS = {
    gold: { core: '#fff9e6', mid: 'rgba(255, 217, 125, 0.72)', outer: 'rgba(255, 196, 72, 0)' },
    violet: { core: '#f6e6ff', mid: 'rgba(178, 102, 255, 0.74)', outer: 'rgba(142, 54, 255, 0)' },
    crimson: { core: '#ffe8ed', mid: 'rgba(255, 77, 109, 0.76)', outer: 'rgba(235, 36, 76, 0)' },
    white: { core: '#ffffff', mid: 'rgba(255, 255, 255, 0.72)', outer: 'rgba(220, 238, 255, 0)' }
  };

  // 物理阻尼弹簧震屏状态
  const shakeState = {
    active: false,
    amp: 0,
    angleAmp: 0,
    phase: 0,
    rafId: 0,
    lastTs: 0,
    board: null
  };

  let hitstopTimer = null;
  let dimTimer = null;
  let crimsonVigTimer = null;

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
    return vfxMode === 'reduced';
  }

  function getMode() {
    return vfxMode;
  }

  function setMode(mode) {
    vfxMode = mode === 'reduced' ? 'reduced' : 'full';
    persistVfxMode(vfxMode);
    if (isReduced()) {
      clearAllEffects();
    }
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
      shockwaves.length > 0 ||
      ribbons.length > 0 ||
      whips.length > 0 ||
      pillars.length > 0
    );
  }

  function clearAllEffects() {
    particles.length = 0;
    shockwaves.length = 0;
    ribbons.length = 0;
    whips.length = 0;
    pillars.length = 0;
    stopLoop();
    stopShake();
    if (dimTimer) {
      clearTimeout(dimTimer);
      dimTimer = null;
    }
    if (dimEl) {
      dimEl.classList.remove('is-active');
    }
    if (crimsonVigTimer) {
      clearTimeout(crimsonVigTimer);
      crimsonVigTimer = null;
    }
    if (crimsonVigEl) {
      crimsonVigEl.classList.remove('is-active');
    }
    if (hitstopTimer) {
      clearTimeout(hitstopTimer);
      hitstopTimer = null;
    }
    if (flashEl) {
      flashEl.classList.remove('is-active');
    }
    if (typeof document !== 'undefined') {
      const ts = document.getElementById('table-screen');
      if (ts) ts.classList.remove('is-vfx-hitstop');
    }
    if (svgLayer) {
      svgLayer.innerHTML = '';
    }
    if (ctx) {
      try {
        ctx.clearRect(0, 0, width, height);
      } catch (_) {}
    }
  }

  function stopLoop() {
    if (rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
    rafId = 0;
    running = false;
  }

  function initGlowSprites() {
    if (typeof document === 'undefined') return;
    if (glowSprites.gold) return;
    const size = 64;
    const half = size / 2;
    Object.keys(SPRITE_COLORS).forEach((key) => {
      try {
        const off = document.createElement('canvas');
        off.width = size;
        off.height = size;
        const octx = off.getContext && off.getContext('2d');
        if (!octx) return;
        const pal = SPRITE_COLORS[key];
        const grad = octx.createRadialGradient(half, half, 0, half, half, half);
        grad.addColorStop(0, pal.core);
        grad.addColorStop(0.24, pal.mid);
        grad.addColorStop(0.65, pal.mid.replace(/[\d.]+\)$/, '0.18)'));
        grad.addColorStop(1, pal.outer);
        octx.fillStyle = grad;
        octx.fillRect(0, 0, size, size);
        glowSprites[key] = off;
      } catch (_) {}
    });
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
        canvas.style.zIndex = '950';
        if (document.body) {
          document.body.appendChild(canvas);
        }
      }
    }
    if (!ctx && canvas && typeof canvas.getContext === 'function') {
      ctx = canvas.getContext('2d');
      resize();
      initGlowSprites();
      if (typeof window.addEventListener === 'function') {
        window.addEventListener('resize', resize);
      }
    }
    return !!(canvas && ctx);
  }

  function ensureSvgLayer() {
    if (typeof document === 'undefined' || typeof document.createElementNS !== 'function') return null;
    if (!svgLayer) {
      svgLayer = document.getElementById('vfx-svg-layer');
      if (!svgLayer && document.body) {
        svgLayer = document.createElement('div');
        svgLayer.id = 'vfx-svg-layer';
        svgLayer.className = 'vfx-svg-layer';
        svgLayer.setAttribute('aria-hidden', 'true');
        document.body.appendChild(svgLayer);
      }
    }
    return svgLayer;
  }

  function init() {
    ensureCanvas();
    ensureSvgLayer();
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
        return {
          x: r.left + r.width / 2,
          y: r.top + r.height / 2,
          rect: r
        };
      }
    }
    return { x: fallbackX, y: fallbackY, rect: null };
  }

  function pushParticle(p) {
    if (isReduced()) return;
    if (particles.length >= MAX_PARTICLES) {
      particles.shift();
    }
    particles.push(p);
  }

  function resolveSpriteKey(tone) {
    if (tone === 'violet' || tone === 'abyss' || tone === 'purple') return 'violet';
    if (tone === 'crimson' || tone === 'danger' || tone === 'red') return 'crimson';
    if (tone === 'white' || tone === 'cyan' || tone === 'holy') return 'white';
    return 'gold';
  }

  // ==================== 物理阻尼震屏 / 压暗 / 顿帧 ====================

  function vibrate(pattern) {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch (_) {}
  }

  function stopShake() {
    if (shakeState.rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(shakeState.rafId);
    }
    shakeState.rafId = 0;
    shakeState.active = false;
    shakeState.amp = 0;
    shakeState.angleAmp = 0;
    if (shakeState.board && shakeState.board.style) {
      shakeState.board.style.transform = '';
    }
    shakeState.board = null;
  }

  /**
   * 物理阻尼弹簧震屏（仅作用于 .table-board，严禁改动 body）
   * - light: 4px, medium: 7.5px, heavy: 11px
   * - 指数衰减 amp *= 0.80，附带 ±0.5deg 极微旋转
   */
  function shake(level = 'light') {
    if (isReduced() || typeof document === 'undefined' || typeof requestAnimationFrame !== 'function') return;
    const board = document.querySelector('#table-screen .table-board') || document.querySelector('.table-board');
    if (!board) return;

    const cfg = {
      light: { amp: 4, rot: 0.22 },
      medium: { amp: 7.5, rot: 0.36 },
      heavy: { amp: 11, rot: 0.5 }
    }[level] || { amp: 4, rot: 0.22 };

    shakeState.board = board;
    shakeState.amp = Math.max(shakeState.amp, cfg.amp);
    shakeState.angleAmp = Math.max(shakeState.angleAmp, cfg.rot);
    shakeState.phase = Math.random() * Math.PI * 2;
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

      shakeState.phase += 1.85 * frameScale;
      const ox = Math.cos(shakeState.phase * 1.15) * shakeState.amp;
      const oy = Math.sin(shakeState.phase * 1.62) * shakeState.amp * 0.72;
      const rot = Math.sin(shakeState.phase * 0.92) * shakeState.angleAmp;

      shakeState.board.style.transform = `translate3d(${ox.toFixed(2)}px, ${oy.toFixed(2)}px, 0) rotate(${rot.toFixed(3)}deg)`;

      const decay = Math.pow(0.80, frameScale);
      shakeState.amp *= decay;
      shakeState.angleAmp *= decay;

      if (shakeState.amp < 0.18) {
        stopShake();
        return;
      }
      shakeState.rafId = requestAnimationFrame(step);
    };

    shakeState.rafId = requestAnimationFrame(step);
  }

  /**
   * 舞台聚光压暗（Spotlight Dim）：rgba(5, 3, 12, 0.42) 短暂压暗 220ms 后淡出
   */
  function spotlightDim(durationMs = 220, tone = 'abyss') {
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

  /**
   * 圣心破碎专属：180ms 四边猩红暗角脉冲
   */
  function crimsonVignette(durationMs = 180) {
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

  /**
   * 瞬时微顿帧（Hitstop 55–65ms）：局部目标高亮闪白 + 画面微顿感
   */
  function hitstop(durationMs = 60, tone = 'white', targetEl = null) {
    if (isReduced() || typeof document === 'undefined') return;
    const clampedMs = Math.max(55, Math.min(68, durationMs));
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
    if (targetEl && targetEl.classList) {
      targetEl.classList.add('is-vfx-target-flash');
    }
    const scaled = scaleMs(clampedMs);
    if (hitstopTimer) clearTimeout(hitstopTimer);
    hitstopTimer = setTimeout(() => {
      if (tableScreen) tableScreen.classList.remove('is-vfx-hitstop');
      if (flashEl) flashEl.classList.remove('is-active');
      if (targetEl && targetEl.classList) {
        targetEl.classList.remove('is-vfx-target-flash');
      }
    }, scaled);
  }

  // ==================== 精致 SVG 几何演出层 ====================

  function createSvgNode(tag, attrs = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs).forEach((k) => node.setAttribute(k, String(attrs[k])));
    return node;
  }

  function mountSvgEffect(svgEl, x, y, size, durationMs) {
    const layer = ensureSvgLayer();
    if (!layer || !svgEl) return null;
    svgEl.style.position = 'fixed';
    svgEl.style.left = `${x}px`;
    svgEl.style.top = `${y}px`;
    svgEl.style.width = `${size}px`;
    svgEl.style.height = `${size}px`;
    svgEl.style.transform = 'translate(-50%, -50%)';
    svgEl.style.overflow = 'visible';
    svgEl.style.pointerEvents = 'none';
    layer.appendChild(svgEl);
    setTimeout(() => {
      if (svgEl.parentNode) svgEl.parentNode.removeChild(svgEl);
    }, scaleMs(durationMs) + 40);
    return svgEl;
  }

  /**
   * SVG 1：塔罗双环星盘法阵（外圈刻度环与内圈六/八芒星反向旋转展开淡出）
   */
  function spawnTarotAstrolabe(x, y, {
    theme = 'gold',
    size = 240,
    duration = 680,
    points = 8,
    doubleForbidden = false
  } = {}) {
    if (isReduced() || typeof document === 'undefined' || typeof document.createElementNS !== 'function') return;
    const isViolet = theme === 'violet' || theme === 'abyss';
    const isCrimson = theme === 'crimson';
    const primary = isCrimson ? '#ff4d6d' : isViolet ? '#c978ff' : '#ffd97d';
    const secondary = isCrimson ? '#ffd97d' : isViolet ? '#f2c8ff' : '#fff4d1';

    const svg = createSvgNode('svg', {
      viewBox: '-120 -120 240 240',
      class: `vfx-svg-astrolabe theme-${isViolet ? 'violet' : isCrimson ? 'crimson' : 'gold'}`
    });

    const outerG = createSvgNode('g', { class: 'vfx-astro-outer' });
    outerG.appendChild(createSvgNode('circle', {
      cx: 0, cy: 0, r: 98,
      fill: 'none', stroke: primary, 'stroke-width': 1.4, 'stroke-opacity': 0.88
    }));
    outerG.appendChild(createSvgNode('circle', {
      cx: 0, cy: 0, r: 88,
      fill: 'none', stroke: secondary, 'stroke-width': 0.9, 'stroke-dasharray': '4 5', 'stroke-opacity': 0.72
    }));

    // 刻度环（24 刻度）
    for (let i = 0; i < 24; i++) {
      const a = (Math.PI * 2 * i) / 24;
      const rIn = i % 3 === 0 ? 84 : 90;
      const rOut = 98;
      outerG.appendChild(createSvgNode('line', {
        x1: (Math.cos(a) * rIn).toFixed(2),
        y1: (Math.sin(a) * rIn).toFixed(2),
        x2: (Math.cos(a) * rOut).toFixed(2),
        y2: (Math.sin(a) * rOut).toFixed(2),
        stroke: i % 3 === 0 ? secondary : primary,
        'stroke-width': i % 3 === 0 ? 1.5 : 0.85,
        'stroke-opacity': i % 3 === 0 ? 0.9 : 0.55
      }));
    }

    // 4 个罗盘菱形基准点
    for (let i = 0; i < 4; i++) {
      const a = (Math.PI * 2 * i) / 4;
      const cx = Math.cos(a) * 104;
      const cy = Math.sin(a) * 104;
      outerG.appendChild(createSvgNode('circle', {
        cx: cx.toFixed(2), cy: cy.toFixed(2), r: 2.3, fill: secondary
      }));
    }

    const innerG = createSvgNode('g', { class: 'vfx-astro-inner' });
    innerG.appendChild(createSvgNode('circle', {
      cx: 0, cy: 0, r: 66,
      fill: 'none', stroke: primary, 'stroke-width': 1.2, 'stroke-opacity': 0.78
    }));

    // 内圈六芒/八芒交错多边形
    const polys = points === 6 ? 2 : 2;
    const step = points === 6 ? 3 : 4;
    for (let p = 0; p < polys; p++) {
      const pts = [];
      const offset = (p * Math.PI) / step;
      for (let i = 0; i < step; i++) {
        const a = offset + (Math.PI * 2 * i) / step;
        pts.push(`${(Math.cos(a) * 66).toFixed(2)},${(Math.sin(a) * 66).toFixed(2)}`);
      }
      innerG.appendChild(createSvgNode('polygon', {
        points: pts.join(' '),
        fill: 'none',
        stroke: p === 0 ? primary : secondary,
        'stroke-width': doubleForbidden ? 1.6 : 1.15,
        'stroke-opacity': 0.85
      }));
    }

    // 中心星芒
    innerG.appendChild(createSvgNode('path', {
      d: 'M0 -24 L4.5 -4.5 L24 0 L4.5 4.5 L0 24 L-4.5 4.5 L-24 0 L-4.5 -4.5 Z',
      fill: 'none',
      stroke: secondary,
      'stroke-width': 1.2,
      'stroke-opacity': 0.9
    }));

    if (doubleForbidden) {
      innerG.appendChild(createSvgNode('circle', {
        cx: 0, cy: 0, r: 44,
        fill: 'none', stroke: '#ffd97d', 'stroke-width': 1.1, 'stroke-dasharray': '10 4', 'stroke-opacity': 0.8
      }));
    }

    svg.appendChild(outerG);
    svg.appendChild(innerG);

    const dur = scaleMs(duration);
    svg.style.setProperty('--astro-dur', `${dur}ms`);
    mountSvgEffect(svg, x, y, size, duration);
  }

  /**
   * SVG 2：锋利弯月斩击光刃（Tapered Slash Arc）
   * - 中段宽、两端极细尖锐的弧形光刃 + stroke-dashoffset 在 160ms 内极速劈过目标
   */
  function spawnTaperedSlash(x, y, {
    angleDeg = -28,
    radius = 120,
    theme = 'gold',
    duration = 160,
    mirror = false,
    emberCount = 10,
    emberLength = 14,
    emberDecay = 0.042,
    emberColor = null,
    emberSprite = null
  } = {}) {
    if (isReduced() || typeof document === 'undefined' || typeof document.createElementNS !== 'function') return;
    const isViolet = theme === 'violet' || theme === 'abyss';
    const isCrimson = theme === 'crimson';
    const glowColor = isCrimson ? '#ff4d6d' : isViolet ? '#c96bff' : '#ffd97d';
    const coreColor = '#ffffff';
    const vb = Math.max(160, Math.ceil(radius * 1.18));

    const svg = createSvgNode('svg', {
      viewBox: `-${vb} -${vb} ${vb * 2} ${vb * 2}`,
      class: 'vfx-svg-slash'
    });

    const rotG = createSvgNode('g', {
      transform: `rotate(${angleDeg}) scale(${mirror ? -1 : 1}, 1)`
    });

    const r = radius;
    const outerBlade = `M ${-r} 18 Q 0 ${-r * 0.54} ${r} 18 Q 0 ${-r * 0.34} ${-r} 18 Z`;
    const coreLine = `M ${-r * 0.96} 16 Q 0 ${-r * 0.44} ${r * 0.96} 16`;

    const bladeEl = createSvgNode('path', {
      d: outerBlade,
      fill: glowColor,
      'fill-opacity': 0.9,
      class: 'vfx-slash-blade'
    });
    const coreEl = createSvgNode('path', {
      d: coreLine,
      pathLength: 400,
      fill: 'none',
      stroke: coreColor,
      'stroke-width': Math.max(3.2, radius * 0.024),
      'stroke-linecap': 'round',
      class: 'vfx-slash-core'
    });

    rotG.appendChild(bladeEl);
    rotG.appendChild(coreEl);
    svg.appendChild(rotG);

    const dur = scaleMs(duration);
    svg.style.setProperty('--slash-dur', `${dur}ms`);
    mountSvgEffect(svg, x, y, Math.max(220, radius * 2.2), duration + 140);

    // 沿斩击弧线散落余烬细光丝
    if (ensureCanvas() && emberCount > 0) {
      const rad = (angleDeg * Math.PI) / 180;
      const spkSprite = emberSprite || (isCrimson ? 'crimson' : isViolet ? 'violet' : 'gold');
      const spkColor = emberColor || glowColor;
      for (let i = 0; i < emberCount; i++) {
        const t = emberCount > 1 ? (i / (emberCount - 1)) * 2 - 1 : 0;
        const px = x + Math.cos(rad) * (t * radius * 0.74);
        const py = y + Math.sin(rad) * (t * radius * 0.74) - (1 - t * t) * radius * 0.18;
        const tangent = rad + (Math.random() - 0.5) * 0.45;
        const spd = 2.2 + Math.random() * 4.2;
        pushParticle({
          kind: 'streak',
          x: px,
          y: py,
          vx: Math.cos(tangent) * spd * (mirror ? -1 : 1),
          vy: Math.sin(tangent) * spd,
          gravity: 0.025,
          drag: 0.92,
          length: emberLength + Math.random() * 14,
          thickness: 1.8,
          sprite: spkSprite,
          color: spkColor,
          life: 1,
          decay: emberDecay * (0.88 + Math.random() * 0.24)
        });
      }
      ensureLoop();
    }
  }

  /**
   * SVG 4：圣心破碎虚影（短暂放大 1.0 -> 1.7 并左右裂开消散的红金发光碎心）
   */
  function spawnShatteredHeartGhost(x, y, duration = 420) {
    if (isReduced() || typeof document === 'undefined' || typeof document.createElementNS !== 'function') return;
    const svg = createSvgNode('svg', {
      viewBox: '-60 -60 120 120',
      class: 'vfx-svg-heart-ghost'
    });
    const wrapG = createSvgNode('g', { class: 'vfx-heart-ghost-wrap' });
    const leftG = createSvgNode('g', { class: 'vfx-heart-half-left' });
    const rightG = createSvgNode('g', { class: 'vfx-heart-half-right' });

    leftG.appendChild(createSvgNode('path', {
      d: 'M 0 -10 C -10 -24 -30 -18 -26 2 C -24 14 -8 24 0 30 L -3 10 L 3 0 L -2 -10 Z',
      fill: 'rgba(255, 77, 109, 0.72)',
      stroke: '#ffd97d',
      'stroke-width': 1.8,
      'stroke-linejoin': 'round'
    }));
    rightG.appendChild(createSvgNode('path', {
      d: 'M 0 -10 C 10 -24 30 -18 26 2 C 24 14 8 24 0 30 L -3 10 L 3 0 L -2 -10 Z',
      fill: 'rgba(255, 77, 109, 0.72)',
      stroke: '#ffd97d',
      'stroke-width': 1.8,
      'stroke-linejoin': 'round'
    }));
    // 中央碎裂电光裂隙
    wrapG.appendChild(createSvgNode('path', {
      d: 'M -2 -16 L 4 -2 L -4 10 L 1 32',
      fill: 'none',
      stroke: '#fff7d6',
      'stroke-width': 2.0,
      'stroke-linecap': 'round'
    }));

    wrapG.appendChild(leftG);
    wrapG.appendChild(rightG);
    svg.appendChild(wrapG);

    svg.style.setProperty('--heart-dur', `${scaleMs(duration)}ms`);
    mountSvgEffect(svg, x, y, 128, duration);
  }

  /**
   * SVG 3：六边形能量护盾波纹（圣盾展开 / 弹反格挡）
   */
  function spawnHexShield(x, y, {
    mode = 'up',
    size = 176,
    duration = 560
  } = {}) {
    if (isReduced() || typeof document === 'undefined' || typeof document.createElementNS !== 'function') return;
    const isBlock = mode === 'block';
    const strokeMain = isBlock ? '#ffd97d' : '#9ee8ff';
    const strokeSub = isBlock ? '#fff4cc' : '#ffd97d';

    const svg = createSvgNode('svg', {
      viewBox: '-100 -100 200 200',
      class: `vfx-svg-hex-shield ${isBlock ? 'is-block' : 'is-up'}`
    });

    const hexPoints = (r) => {
      const pts = [];
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i - Math.PI / 6;
        pts.push(`${(Math.cos(a) * r).toFixed(2)},${(Math.sin(a) * r).toFixed(2)}`);
      }
      return pts.join(' ');
    };

    svg.appendChild(createSvgNode('polygon', {
      points: hexPoints(76),
      fill: isBlock ? 'rgba(255, 217, 125, 0.14)' : 'rgba(158, 232, 255, 0.11)',
      stroke: strokeMain,
      'stroke-width': isBlock ? 2.6 : 2.0,
      class: 'vfx-hex-outer'
    }));
    svg.appendChild(createSvgNode('polygon', {
      points: hexPoints(58),
      fill: 'none',
      stroke: strokeSub,
      'stroke-width': 1.1,
      'stroke-dasharray': '8 4',
      'stroke-opacity': 0.85,
      class: 'vfx-hex-inner'
    }));

    // 内接微光扫描线
    svg.appendChild(createSvgNode('line', {
      x1: -64, y1: 0, x2: 64, y2: 0,
      stroke: '#ffffff',
      'stroke-width': 1.8,
      'stroke-opacity': 0.72,
      class: 'vfx-hex-scan'
    }));

    const dur = scaleMs(duration);
    svg.style.setProperty('--hex-dur', `${dur}ms`);
    mountSvgEffect(svg, x, y, size, duration);
  }

  // ==================== 粒子生成辅助 ====================

  /**
   * 生成不规则 3–5 边形晶屑顶点（极坐标预生成，保证尖锐多边形切面）
   */
  function buildShardPolygon(size, sides) {
    const pts = [];
    for (let i = 0; i < sides; i++) {
      const a = (Math.PI * 2 * i) / sides + (Math.random() - 0.5) * 0.42;
      const r = size * (0.62 + Math.random() * 0.56);
      pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
    }
    return pts;
  }

  function spawnSparkBurst(x, y, {
    count = 16,
    sprite = 'gold',
    color = '#ffd97d',
    minSpeed = 3.2,
    maxSpeed = 8.5,
    length = 16,
    gravity = 0.04,
    decay = 0.036,
    inward = false,
    spawnRadius = 0
  } = {}) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35;
      const spd = minSpeed + Math.random() * (maxSpeed - minSpeed);
      const r0 = spawnRadius > 0 ? spawnRadius * (0.75 + Math.random() * 0.4) : 0;
      const px = x + Math.cos(ang) * r0;
      const py = y + Math.sin(ang) * r0;
      const dir = inward ? ang + Math.PI : ang;
      pushParticle({
        kind: 'streak',
        x: px,
        y: py,
        vx: Math.cos(dir) * spd,
        vy: Math.sin(dir) * spd,
        gravity,
        drag: 0.90,
        length: length * (0.75 + Math.random() * 0.65),
        thickness: 1.5 + Math.random() * 1.3,
        sprite,
        color,
        life: 1,
        decay: decay * (0.85 + Math.random() * 0.35)
      });
    }
  }

  function buildDiamondPolygon(size) {
    const h = size * (1.1 + Math.random() * 0.3);
    const w = size * (0.48 + Math.random() * 0.22);
    return [
      { x: 0, y: -h },
      { x: w, y: 0 },
      { x: 0, y: h },
      { x: -w, y: 0 }
    ];
  }

  function spawnShardBurst(x, y, {
    count = 28,
    sprites = ['crimson', 'gold'],
    colors = ['#ff4d6d', '#ffd97d', '#ff8aa1'],
    minSpeed = 3.2,
    maxSpeed = 8.8,
    minSize = 4.2,
    maxSize = 9.2,
    gravity = 0.25,
    drag = 0.94,
    upBias = -2.2,
    decayMin = 0.016,
    decaySpread = 0.012,
    diamond = false
  } = {}) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.36;
      const spd = minSpeed + Math.random() * (maxSpeed - minSpeed);
      const sides = 3 + (i % 3); // 3, 4, 5 边形
      const sz = minSize + Math.random() * (maxSize - minSize);
      pushParticle({
        kind: 'shard',
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd + upBias,
        gravity,
        drag,
        size: sz,
        vertices: diamond ? buildDiamondPolygon(sz) : buildShardPolygon(sz, sides),
        angle: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 0.28,
        tumblePhase: Math.random() * Math.PI * 2,
        tumbleSpeed: 0.14 + Math.random() * 0.16,
        sprite: sprites[i % sprites.length],
        color: colors[i % colors.length],
        life: 1,
        decay: decayMin + Math.random() * decaySpread
      });
    }
  }

  function spawnAmbientDust(count, {
    sprite = 'gold',
    minY = height * 0.35,
    maxY = height * 0.95,
    vyRange = [-1.4, -0.55]
  } = {}) {
    for (let i = 0; i < count; i++) {
      pushParticle({
        kind: 'dust',
        x: width * (0.08 + Math.random() * 0.84),
        y: minY + Math.random() * Math.max(20, maxY - minY),
        vx: (Math.random() - 0.5) * 0.45,
        vy: vyRange[0] + Math.random() * (vyRange[1] - vyRange[0]),
        gravity: -0.006,
        drag: 0.985,
        size: 6 + Math.random() * 10,
        twinklePhase: Math.random() * Math.PI * 2,
        sprite,
        life: 1,
        decay: 0.011 + Math.random() * 0.008
      });
    }
  }

  // ==================== 10 大核心场景特效 ====================

  /**
   * 场景 1：手牌切逆位 3D 翻牌 + 过 90° 瞬间牌缘紫/金细光丝炸开
   */
  function cardReverseFlip(cardEl, toReversed = true) {
    vibrate(10);
    if (isReduced() || !cardEl) return;

    const inner = cardEl.querySelector ? cardEl.querySelector('.card-inner') : null;
    const animDur = scaleMs(300);
    if (inner && typeof inner.animate === 'function') {
      inner.animate(
        [
          { transform: 'rotateY(-180deg) scale(0.96)' },
          { transform: 'rotateY(-90deg) scale(1.09)', offset: 0.48 },
          { transform: 'rotateY(0deg) scale(1)' }
        ],
        { duration: animDur, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    }

    // 翻转过 90° 瞬间（~45% 处）在牌缘炸出一圈细光丝
    setTimeout(() => {
      if (isReduced() || !ensureCanvas()) return;
      const { x, y, rect } = getCenterOfElement(cardEl, width * 0.5, height * 0.72);
      const rx = rect ? rect.width * 0.48 : 54;
      const ry = rect ? rect.height * 0.48 : 78;
      const sprite = toReversed ? 'violet' : 'gold';
      const color = toReversed ? '#d682ff' : '#ffd97d';
      const count = 14;
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count;
        const px = x + Math.cos(ang) * rx;
        const py = y + Math.sin(ang) * ry;
        const spd = 2.4 + Math.random() * 2.8;
        pushParticle({
          kind: 'streak',
          x: px,
          y: py,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          gravity: 0.02,
          drag: 0.90,
          length: 11 + Math.random() * 8,
          thickness: 1.6,
          sprite,
          color,
          life: 1,
          decay: 0.052
        });
      }
      ensureLoop();
    }, Math.round(animDur * 0.45));
  }

  /**
   * 场景 2：出牌重砸落桌（Slam & Elliptical Shockwave）
   * - 强化缩放弹性过冲（1.22 -> 0.95 -> 1.0）与 0ms 瞬时外扩高亮双层椭圆冲击波
   */
  function cardSlam(slotEl, tone = 'gold') {
    vibrate(16);
    if (isReduced() || !ensureCanvas()) return;
    const isAbyss = tone === 'abyss' || tone === 'violet' || tone === 'purple';
    const { x, y } = getCenterOfElement(slotEl, width * 0.5, height * 0.52);
    const outerColor = isAbyss ? '#d984ff' : '#ffe38f';
    const innerColor = isAbyss ? '#f5d4ff' : '#fff8db';
    const sprite = isAbyss ? 'violet' : 'gold';

    // 外层高亮度暗金/暗紫椭圆冲击波（0ms 瞬时外扩）
    shockwaves.push({
      kind: 'ellipse',
      x,
      y: y + 16,
      rx: 38,
      ry: 22,
      maxRx: 178,
      maxRy: 92,
      color: outerColor,
      sprite,
      lineWidth: 4.4,
      alphaBoost: 1.0,
      lerpRate: 0.24,
      life: 1,
      decay: 0.045
    });
    // 内层炽亮核心椭圆波纹
    shockwaves.push({
      kind: 'ellipse',
      x,
      y: y + 16,
      rx: 26,
      ry: 15,
      maxRx: 136,
      maxRy: 68,
      color: innerColor,
      sprite: 'white',
      lineWidth: 2.3,
      alphaBoost: 0.96,
      lerpRate: 0.22,
      life: 1,
      decay: 0.056
    });

    // 牌缘贴桌扩散光丝
    for (let i = 0; i < 14; i++) {
      const ang = (Math.PI * 2 * i) / 14 + (Math.random() - 0.5) * 0.22;
      const spd = 4.2 + Math.random() * 4.4;
      pushParticle({
        kind: 'streak',
        x,
        y: y + 14,
        vx: Math.cos(ang) * spd * 1.32,
        vy: Math.sin(ang) * spd * 0.68,
        gravity: 0,
        drag: 0.90,
        length: 17 + Math.random() * 11,
        thickness: 2.1,
        sprite,
        color: outerColor,
        life: 1,
        decay: 0.045
      });
    }

    if (slotEl && slotEl.classList) {
      slotEl.classList.remove('is-vfx-slam');
      void slotEl.offsetWidth;
      slotEl.classList.add('is-vfx-slam');
      setTimeout(() => slotEl.classList && slotEl.classList.remove('is-vfx-slam'), scaleMs(290));
    }

    shake('light');
    ensureLoop();
  }

  /**
   * 场景 3a：星辰筹码凝聚（2–3 道流光弧线飞向筹码槽并炸开细小金星）
   */
  function fateSpark(targetEl, sourceEl = null) {
    if (isReduced() || !ensureCanvas()) return;
    const dst = getCenterOfElement(targetEl, width * 0.28, height * 0.78);
    const src = sourceEl
      ? getCenterOfElement(sourceEl, width * 0.5, height * 0.5)
      : { x: width * 0.5, y: height * 0.52 };

    const streamCount = 3;
    for (let i = 0; i < streamCount; i++) {
      const spread = (i - 1) * 58;
      const midX = (src.x + dst.x) * 0.5 + spread;
      const midY = Math.min(src.y, dst.y) - 42 - i * 16;
      ribbons.push({
        x0: src.x + (i - 1) * 10,
        y0: src.y,
        cx: midX,
        cy: midY,
        x1: dst.x,
        y1: dst.y,
        elapsed: 0,
        duration: 280 + i * 45,
        color: i === 1 ? '#fff4c8' : '#ffd97d',
        sprite: 'gold',
        onArrive: i === 0
          ? () => {
              spawnSparkBurst(dst.x, dst.y, {
                count: 10,
                sprite: 'gold',
                color: '#ffd97d',
                minSpeed: 2.0,
                maxSpeed: 4.8,
                length: 12,
                gravity: 0.02,
                decay: 0.045
              });
            }
          : null
      });
    }
    ensureLoop();
  }

  /**
   * 场景 3b：三大共鸣爆发（升起纤细垂直光柱 + 底部塔罗星环纹章展开）
   */
  function resonanceBurst(targetEl, type = 'ladder_ascend') {
    if (isReduced() || !ensureCanvas()) return;
    const { x, y } = getCenterOfElement(targetEl, width * 0.5, height * 0.5);
    const isTwin = type === 'twin_harmony';
    const theme = isTwin ? 'violet' : 'gold';
    const color = isTwin ? '#d682ff' : '#ffd97d';
    const sprite = isTwin ? 'violet' : 'gold';

    // 纤细垂直光柱
    pillars.push({
      x,
      y: y + 26,
      width: 34,
      height: 220,
      color,
      coreColor: '#ffffff',
      elapsed: 0,
      duration: 440
    });

    // 底部塔罗星盘展开
    spawnTarotAstrolabe(x, y + 8, {
      theme,
      size: 168,
      duration: 540,
      points: 6
    });

    spawnSparkBurst(x, y, {
      count: 12,
      sprite,
      color,
      minSpeed: 2.2,
      maxSpeed: 5.2,
      length: 14,
      gravity: -0.05,
      decay: 0.038
    });
    ensureLoop();
  }

  /**
   * 场景 4a：圣盾展开（目标状态栏浮现金色/圣白六边形护罩微光扫描）
   */
  function shieldUp(targetEl) {
    vibrate(12);
    if (isReduced() || !ensureCanvas()) return;
    const { x, y } = getCenterOfElement(targetEl, width * 0.5, height * 0.65);

    spawnHexShield(x, y, { mode: 'up', size: 164, duration: 540 });
    spawnSparkBurst(x, y, {
      count: 12,
      sprite: 'gold',
      color: '#ffe89c',
      minSpeed: 1.8,
      maxSpeed: 3.8,
      length: 12,
      gravity: -0.04,
      decay: 0.04,
      spawnRadius: 28
    });
    ensureLoop();
  }

  /**
   * 场景 4b：圣盾弹反格挡（护罩高亮膨胀 + 金色细线塔罗星环闪现 + 12–16 根金色短光丝）
   */
  function shieldBlock(targetEl) {
    vibrate(25);
    if (isReduced() || !ensureCanvas()) return;
    const { x, y } = getCenterOfElement(targetEl, width * 0.5, height * 0.35);

    spawnHexShield(x, y, { mode: 'block', size: 196, duration: 480 });
    spawnTarotAstrolabe(x, y, {
      theme: 'gold',
      size: 186,
      duration: 460,
      points: 6
    });

    shockwaves.push({
      kind: 'ellipse',
      x,
      y,
      rx: 22,
      ry: 22,
      maxRx: 126,
      maxRy: 126,
      color: '#ffd97d',
      sprite: 'gold',
      lineWidth: 2.8,
      life: 1,
      decay: 0.046
    });

    spawnSparkBurst(x, y, {
      count: 15,
      sprite: 'gold',
      color: '#ffd97d',
      minSpeed: 3.8,
      maxSpeed: 7.4,
      length: 15,
      gravity: 0.03,
      decay: 0.045
    });
    ensureLoop();
  }

  /**
   * 场景 5a：深渊密仪盖置（内吸式暗紫雾环 + 沉重落位压印波纹）
   */
  function secretSet(slotEl) {
    vibrate(12);
    if (isReduced() || !ensureCanvas()) return;
    const { x, y } = getCenterOfElement(slotEl, width * 0.5, height * 0.5);

    // 内吸式暗紫冲击波
    shockwaves.push({
      kind: 'ellipse',
      x,
      y,
      rx: 84,
      ry: 84,
      maxRx: 14,
      maxRy: 14,
      shrink: true,
      color: '#b266ff',
      sprite: 'violet',
      lineWidth: 2.6,
      life: 1,
      decay: 0.042
    });
    // 沉重落位压印扩散波纹
    shockwaves.push({
      kind: 'ellipse',
      x,
      y,
      rx: 20,
      ry: 28,
      maxRx: 94,
      maxRy: 112,
      color: '#d89bff',
      sprite: 'violet',
      lineWidth: 2.0,
      life: 1,
      decay: 0.038
    });

    spawnSparkBurst(x, y, {
      count: 14,
      sprite: 'violet',
      color: '#c472ff',
      minSpeed: 2.2,
      maxSpeed: 3.8,
      length: 12,
      gravity: 0,
      decay: 0.044,
      inward: true,
      spawnRadius: 68
    });
    ensureLoop();
  }

  /**
   * 场景 5b：深渊密仪利刃掀牌揭晓（暗紫冷冽横向刀光 + 紫色逆星盘绽放）
   */
  function secretReveal(slotEl, tone = 'abyss') {
    vibrate(14);
    if (isReduced() || !ensureCanvas()) return;
    const { x, y } = getCenterOfElement(slotEl, width * 0.5, height * 0.5);
    const theme = tone === 'cyan' ? 'gold' : 'violet';
    const color = tone === 'cyan' ? '#ffd97d' : '#c978ff';

    spawnTarotAstrolabe(x, y, {
      theme,
      size: 184,
      duration: 540,
      points: 8
    });
    spawnTaperedSlash(x, y, {
      angleDeg: -8,
      radius: 96,
      theme,
      duration: 160
    });

    shockwaves.push({
      kind: 'ellipse',
      x,
      y,
      rx: 18,
      ry: 18,
      maxRx: 108,
      maxRy: 108,
      color,
      sprite: theme === 'gold' ? 'gold' : 'violet',
      lineWidth: 2.4,
      life: 1,
      decay: 0.042
    });
    shake('light');
    ensureLoop();
  }

  /**
   * 场景 6a：⚡ 审判链破防（压暗背景 + 金紫弯月光刃 + 电流光丝 + 碎盾晶屑 + 60ms 顿帧 + 中震）
   */
  function judgmentChain(fromEl, toEl) {
    vibrate([40, 30, 75]);
    if (isReduced() || !ensureCanvas()) return;

    const start = getCenterOfElement(fromEl, width * 0.5, height * 0.55);
    const end = getCenterOfElement(toEl, width * 0.5, height * 0.22);

    spotlightDim(220, 'abyss');

    // 金紫流光弧线从出牌区高速劈向目标
    ribbons.push({
      x0: start.x,
      y0: start.y,
      cx: (start.x + end.x) * 0.5 - 64,
      cy: (start.y + end.y) * 0.5,
      x1: end.x,
      y1: end.y,
      elapsed: 0,
      duration: 160,
      color: '#ffd97d',
      sprite: 'gold'
    });
    ribbons.push({
      x0: start.x,
      y0: start.y,
      cx: (start.x + end.x) * 0.5 + 52,
      cy: (start.y + end.y) * 0.5,
      x1: end.x,
      y1: end.y,
      elapsed: 0,
      duration: 170,
      color: '#b266ff',
      sprite: 'violet'
    });

    // 目标处：高亮金紫弯月斩击光刃（160ms）+ 护盾炸裂金紫晶屑
    spawnTaperedSlash(end.x, end.y, {
      angleDeg: -34,
      radius: 118,
      theme: 'gold',
      duration: 160
    });
    spawnTaperedSlash(end.x, end.y, {
      angleDeg: 22,
      radius: 92,
      theme: 'violet',
      duration: 160,
      mirror: true
    });
    spawnHexShield(end.x, end.y, { mode: 'block', size: 170, duration: 380 });

    spawnShardBurst(end.x, end.y, {
      count: 20,
      sprites: ['gold', 'violet', 'white'],
      colors: ['#ffd97d', '#c978ff', '#ffffff'],
      minSpeed: 3.0,
      maxSpeed: 8.2,
      minSize: 4,
      maxSize: 8.5,
      gravity: 0.16,
      upBias: -0.6
    });
    spawnSparkBurst(end.x, end.y, {
      count: 16,
      sprite: 'white',
      color: '#fff4cc',
      minSpeed: 4.5,
      maxSpeed: 10.2,
      length: 20,
      gravity: 0.03,
      decay: 0.042
    });

    hitstop(60, 'gold', toEl);
    shake('medium');
    ensureLoop();
  }

  /**
   * 场景 6b：🌹 荆棘反甲反噬（统一保留重反噬高燃效果：1.8x 猩红/紫黑双层鞭弧 + 7 尖刺 + 猩红菱形碎屑 + 冲击环 + 顿帧）
   */
  function thornsReflect(defenderEl, attackerEl, _isHeavy = true) {
    vibrate([30, 20, 45]);
    if (isReduced() || !ensureCanvas()) return;

    const from = getCenterOfElement(defenderEl, width * 0.5, height * 0.25);
    const to = getCenterOfElement(attackerEl, width * 0.5, height * 0.75);

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = -dy / dist;
    const ny = dx / dist;
    const sideSign = from.x <= to.x ? 1 : -1;
    const bend = 128 * sideSign;

    whips.push({
      x0: from.x,
      y0: from.y,
      cx: (from.x + to.x) * 0.5 + nx * bend,
      cy: (from.y + to.y) * 0.5 + ny * bend,
      x1: to.x,
      y1: to.y,
      isHeavy: true,
      barbCount: 7,
      lineWidth: 5.4,
      elapsed: 0,
      shootDuration: 150,
      totalDuration: 420
    });

    shockwaves.push({
      kind: 'ellipse',
      x: to.x,
      y: to.y,
      rx: 14,
      ry: 14,
      maxRx: 138,
      maxRy: 138,
      color: '#ff4d6d',
      sprite: 'crimson',
      lineWidth: 3.4,
      alphaBoost: 0.96,
      life: 1,
      decay: 0.040
    });
    spawnShardBurst(to.x, to.y, {
      count: 20,
      sprites: ['crimson', 'violet'],
      colors: ['#ff4d6d', '#ff6e88', '#b266ff'],
      minSpeed: 3.8,
      maxSpeed: 8.8,
      minSize: 4.5,
      maxSize: 8.6,
      gravity: 0.16,
      upBias: -0.6,
      diamond: true
    });
    spawnSparkBurst(to.x, to.y, {
      count: 14,
      sprite: 'crimson',
      color: '#ff4d6d',
      minSpeed: 3.2,
      maxSpeed: 7.4,
      length: 16,
      gravity: 0.04,
      decay: 0.042
    });
    hitstop(60, 'crimson', attackerEl);
    shake('medium');
    ensureLoop();
  }

  /**
   * 场景 7：⚔ 骑士决斗中场对撞（炽白金色光丝火星 + 十字弯月斩击 + 60ms 顿帧 + 中震）
   */
  function duelClash(centerEl, targetFlashEl = null) {
    vibrate([25, 20, 45]);
    if (isReduced() || !ensureCanvas()) return;
    const { x, y } = getCenterOfElement(centerEl, width * 0.5, height * 0.5);

    spawnTaperedSlash(x, y, { angleDeg: -38, radius: 112, theme: 'gold', duration: 160 });
    spawnTaperedSlash(x, y, { angleDeg: 38, radius: 112, theme: 'gold', duration: 160, mirror: true });

    shockwaves.push({
      kind: 'ellipse',
      x,
      y,
      rx: 14,
      ry: 14,
      maxRx: 146,
      maxRy: 146,
      color: '#ffffff',
      sprite: 'white',
      lineWidth: 3.2,
      life: 1,
      decay: 0.044
    });

    spawnSparkBurst(x, y, {
      count: 24,
      sprite: 'white',
      color: '#fff6d6',
      minSpeed: 4.0,
      maxSpeed: 10.5,
      length: 22,
      gravity: 0.05,
      decay: 0.040
    });
    spawnSparkBurst(x, y, {
      count: 14,
      sprite: 'gold',
      color: '#ffd97d',
      minSpeed: 2.5,
      maxSpeed: 7.5,
      length: 16,
      gravity: 0.08,
      decay: 0.036
    });

    hitstop(60, 'gold', targetFlashEl || centerEl);
    shake('medium');
    ensureLoop();
  }

  /**
   * 场景 8：💔 圣心破碎（50ms 局部暗红收缩 -> 0ms 对齐炸出 1.6x 半径红金晶屑 + 碎心裂开虚影 + 180ms 猩红暗角脉冲）
   */
  function heartShatter(targetEl) {
    vibrate([40, 30, 75]);
    if (isReduced() || !ensureCanvas()) return;

    let anchor = targetEl;
    if (targetEl && typeof targetEl.querySelectorAll === 'function') {
      const alive = targetEl.querySelectorAll('.heart-pip.is-alive');
      if (alive.length > 0) {
        anchor = alive[alive.length - 1];
      }
    }
    const { x, y } = getCenterOfElement(anchor, width * 0.5, height * 0.3);

    // 0–50ms：局部暗红收缩蓄力
    if (anchor && anchor.classList) {
      anchor.classList.remove('is-heart-contracting');
      void anchor.offsetWidth;
      anchor.classList.add('is-heart-contracting');
      setTimeout(() => anchor.classList && anchor.classList.remove('is-heart-contracting'), scaleMs(120));
    }
    shockwaves.push({
      kind: 'ellipse',
      x,
      y,
      rx: 34,
      ry: 34,
      maxRx: 6,
      maxRy: 6,
      shrink: true,
      color: '#ff4d6d',
      sprite: 'crimson',
      lineWidth: 2.2,
      life: 1,
      decay: 0.14
    });
    ensureLoop();

    // 50ms 瞬间：0ms 对齐 heart_break 音效爆发碎晶、碎心虚影与全屏猩红暗角脉冲
    setTimeout(() => {
      if (isReduced() || !ensureCanvas()) return;
      if (targetEl && targetEl.classList) {
        targetEl.classList.remove('is-heart-shattering');
        void targetEl.offsetWidth;
        targetEl.classList.add('is-heart-shattering');
        setTimeout(() => targetEl.classList && targetEl.classList.remove('is-heart-shattering'), scaleMs(440));
      }

      // 1.0 -> 1.7 左右裂开消散的红金碎心 SVG 虚影
      spawnShatteredHeartGhost(x, y, 420);
      // 180ms 全屏四边猩红暗角脉冲
      crimsonVignette(180);

      // 晶屑爆发半径扩大至 1.6x，滞留与重力下落时长约 550ms–650ms
      spawnShardBurst(x, y, {
        count: 32,
        sprites: ['crimson', 'gold', 'crimson'],
        colors: ['#ff4d6d', '#ffd97d', '#ff8aa1', '#ffb347'],
        minSpeed: 5.4,
        maxSpeed: 14.4,
        minSize: 5.4,
        maxSize: 11.0,
        gravity: 0.24,
        drag: 0.955,
        upBias: -2.8,
        decayMin: 0.025,
        decaySpread: 0.004
      });
      spawnSparkBurst(x, y, {
        count: 16,
        sprite: 'gold',
        color: '#ffd97d',
        minSpeed: 5.8,
        maxSpeed: 13.5,
        length: 20,
        gravity: 0.05,
        decay: 0.036
      });

      shockwaves.push({
        kind: 'ellipse',
        x,
        y,
        rx: 14,
        ry: 14,
        maxRx: 210,
        maxRy: 210,
        color: '#ff4d6d',
        sprite: 'crimson',
        lineWidth: 3.8,
        alphaBoost: 0.96,
        life: 1,
        decay: 0.034
      });

      hitstop(65, 'crimson', anchor);
      shake('medium');
      ensureLoop();
    }, scaleMs(50));
  }

  /**
   * 场景 9a：🌀 -4 颠倒世界降临（聚光压暗 + 中心巨型暗紫塔罗星盘 + 全屏扭曲冲击环 + 重震）
   */
  function worldInvert() {
    vibrate([40, 30, 75]);
    if (isReduced() || !ensureCanvas()) return;
    const cx = width * 0.5;
    const cy = height * 0.5;
    const maxR = Math.hypot(width, height) * 0.58;

    spotlightDim(260, 'abyss');
    spawnTarotAstrolabe(cx, cy, {
      theme: 'violet',
      size: Math.min(width, height) * 0.56,
      duration: 780,
      points: 8,
      doubleForbidden: true
    });

    shockwaves.push({
      kind: 'ellipse',
      x: cx,
      y: cy,
      rx: 28,
      ry: 28,
      maxRx: maxR,
      maxRy: maxR,
      color: '#b266ff',
      sprite: 'violet',
      lineWidth: 4.2,
      life: 1,
      decay: 0.025
    });
    shockwaves.push({
      kind: 'ellipse',
      x: cx,
      y: cy,
      rx: 14,
      ry: 14,
      maxRx: maxR * 0.72,
      maxRy: maxR * 0.72,
      color: '#e5b3ff',
      sprite: 'white',
      lineWidth: 2.2,
      life: 1,
      decay: 0.030
    });

    spawnSparkBurst(cx, cy, {
      count: 26,
      sprite: 'violet',
      color: '#c978ff',
      minSpeed: 4.5,
      maxSpeed: 10.5,
      length: 22,
      gravity: 0,
      decay: 0.026
    });
    spawnAmbientDust(24, {
      sprite: 'violet',
      minY: height * 0.15,
      maxY: height * 0.85,
      vyRange: [-0.9, -0.35]
    });

    shake('heavy');
    ensureLoop();
  }

  /**
   * 场景 9b：☀ +4 白昼圣域降临（顶部金色圣光柱 + 金色大法阵缓缓旋转展开 + 缓升星尘）
   */
  function sanctuary() {
    vibrate([20, 30, 40]);
    if (isReduced() || !ensureCanvas()) return;
    const cx = width * 0.5;

    // 顶部倾泻三道柔和金色圣光柱
    [-120, 0, 120].forEach((offset, idx) => {
      pillars.push({
        x: cx + offset,
        y: height * 0.58,
        width: idx === 1 ? 150 : 88,
        height: height * 0.72,
        color: '#ffd97d',
        coreColor: '#fff9e6',
        elapsed: 0,
        duration: 840 - idx * 60
      });
    });

    spawnTarotAstrolabe(cx, height * 0.44, {
      theme: 'gold',
      size: Math.min(width, height) * 0.52,
      duration: 920,
      points: 8
    });

    shockwaves.push({
      kind: 'ellipse',
      x: cx,
      y: height * 0.44,
      rx: 24,
      ry: 24,
      maxRx: Math.max(width, height) * 0.44,
      maxRy: Math.max(width, height) * 0.44,
      color: '#ffd97d',
      sprite: 'gold',
      lineWidth: 2.6,
      life: 1,
      decay: 0.022
    });

    spawnAmbientDust(32, {
      sprite: 'gold',
      minY: height * 0.25,
      maxY: height * 0.92,
      vyRange: [-1.45, -0.55]
    });

    ensureLoop();
  }

  /**
   * 场景 10：💀 10·逆 堕天圣裁 / 👑 9·逆 暴君诏令 终极演出
   * - 禁咒双环法阵在牌桌中央大尺度展开（颠倒世界法阵的 80% 尺度）
   * - 堕天圣裁：交叉双弯月斩击横跨目标 1.8x 宽度，两刀错开 75ms，保留 380ms 暗金/紫红余烬光丝
   */
  function ultimateCast(variant = 'fallen', targetEl = null, originEl = null) {
    vibrate([40, 30, 75]);
    if (isReduced() || !ensureCanvas()) return;

    const isFallen = variant === 'fallen';
    const boardEl = (typeof document !== 'undefined')
      ? (document.querySelector('#table-screen .table-board') || document.querySelector('.table-board'))
      : null;
    const center = getCenterOfElement(boardEl, width * 0.5, height * 0.48);
    const target = targetEl ? getCenterOfElement(targetEl, center.x, height * 0.24) : { x: center.x, y: center.y };

    // 聚光压暗
    spotlightDim(240, isFallen ? 'crimson' : 'abyss');

    // 牌桌中央大尺度禁咒双环法阵（接近颠倒世界法阵的 75%-85%，取 82%）
    const astrolabeSize = Math.round(Math.min(width, height) * 0.56 * 0.82);
    spawnTarotAstrolabe(center.x, center.y, {
      theme: 'violet',
      size: astrolabeSize,
      duration: 780,
      points: 8,
      doubleForbidden: true
    });

    if (isFallen) {
      // 计算目标卡片宽度以使交叉双弯月斩击横跨 1.8x
      const stageCard = (originEl && originEl.querySelector && originEl.querySelector('.arcana-card'))
        || (typeof document !== 'undefined' && document.querySelector('.arcana-card'));
      const cardRect = stageCard && typeof stageCard.getBoundingClientRect === 'function'
        ? stageCard.getBoundingClientRect()
        : null;
      const cardW = cardRect && cardRect.width > 40 ? cardRect.width : 136;
      const slashRadius = Math.max(180, Math.round(cardW * 0.96)); // 直径 >= 2.1x 卡片宽

      // 第一刀（80ms 对齐 lightning_hit）：暗金/紫红余烬光丝缓慢消散 380ms
      setTimeout(() => {
        if (isReduced() || !ensureCanvas()) return;
        spawnTaperedSlash(target.x, target.y, {
          angleDeg: -34,
          radius: slashRadius,
          theme: 'crimson',
          duration: 160,
          emberCount: 18,
          emberLength: 22,
          emberDecay: 0.043,
          emberColor: '#ffd97d',
          emberSprite: 'gold'
        });
        spawnShardBurst(target.x, target.y, {
          count: 22,
          sprites: ['crimson', 'violet', 'gold'],
          colors: ['#ff4d6d', '#b266ff', '#ffd97d'],
          minSpeed: 3.8,
          maxSpeed: 9.6,
          minSize: 4.5,
          maxSize: 9.0,
          gravity: 0.16,
          upBias: -0.8
        });
        hitstop(65, 'violet', targetEl);
        shake('heavy');
        ensureLoop();
      }, scaleMs(80));

      // 第二刀（错开 75ms -> 155ms 劈出）
      setTimeout(() => {
        if (isReduced() || !ensureCanvas()) return;
        spawnTaperedSlash(target.x, target.y, {
          angleDeg: 34,
          radius: slashRadius,
          theme: 'violet',
          duration: 160,
          mirror: true,
          emberCount: 18,
          emberLength: 22,
          emberDecay: 0.043,
          emberColor: '#ff4d88',
          emberSprite: 'crimson'
        });
        spawnSparkBurst(target.x, target.y, {
          count: 14,
          sprite: 'white',
          color: '#fff2f7',
          minSpeed: 4.8,
          maxSpeed: 10.5,
          length: 22,
          gravity: 0.03,
          decay: 0.043
        });
        ensureLoop();
      }, scaleMs(155));
    } else {
      // 暴君诏令：中央全屏紫黑冲击波横扫掀桌 + 重震
      const maxR = Math.hypot(width, height) * 0.64;
      shockwaves.push({
        kind: 'ellipse',
        x: center.x,
        y: center.y,
        rx: 28,
        ry: 28,
        maxRx: maxR,
        maxRy: maxR,
        color: '#b266ff',
        sprite: 'violet',
        lineWidth: 5.0,
        alphaBoost: 0.96,
        life: 1,
        decay: 0.024
      });
      shockwaves.push({
        kind: 'ellipse',
        x: center.x,
        y: center.y,
        rx: 16,
        ry: 16,
        maxRx: maxR * 0.78,
        maxRy: maxR * 0.78,
        color: '#ffd97d',
        sprite: 'gold',
        lineWidth: 2.5,
        alphaBoost: 0.92,
        life: 1,
        decay: 0.029
      });
      spawnSparkBurst(center.x, center.y, {
        count: 26,
        sprite: 'violet',
        color: '#c978ff',
        minSpeed: 4.6,
        maxSpeed: 10.8,
        length: 24,
        gravity: 0,
        decay: 0.027
      });
      shake('heavy');
    }

    ensureLoop();
  }

  /**
   * 胜利祝贺星辰礼花（严格使用光丝 + 星尘，无圆点）
   */
  function victoryBurst() {
    vibrate([30, 40, 60]);
    if (isReduced() || !ensureCanvas()) return;
    const cx = width * 0.5;
    const cy = height * 0.38;

    spawnTarotAstrolabe(cx, cy, { theme: 'gold', size: 240, duration: 860, points: 8 });
    spawnSparkBurst(cx, cy, {
      count: 24,
      sprite: 'gold',
      color: '#ffd97d',
      minSpeed: 3.4,
      maxSpeed: 8.8,
      length: 18,
      gravity: 0.06,
      decay: 0.024
    });
    spawnAmbientDust(24, {
      sprite: 'gold',
      minY: height * 0.2,
      maxY: height * 0.75,
      vyRange: [-1.2, -0.4]
    });
    ensureLoop();
  }

  // ==================== Canvas 绘制函数（全柔光精灵 + lighter） ====================

  function drawGlowSprite(spriteKey, x, y, radius, alpha) {
    const sp = glowSprites[spriteKey] || glowSprites.gold;
    if (!sp || alpha <= 0.01) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = Math.min(1, Math.max(0, alpha));
    ctx.drawImage(sp, x - radius, y - radius, radius * 2, radius * 2);
    ctx.restore();
  }

  function drawSparkStreak(p) {
    const speed = Math.hypot(p.vx, p.vy);
    const angle = speed > 0.05 ? Math.atan2(p.vy, p.vx) : 0;
    const len = Math.max(4, p.length * (0.45 + 0.55 * p.life) * Math.min(1.6, 0.7 + speed * 0.14));
    const halfW = Math.max(0.7, p.thickness * p.life);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.translate(p.x, p.y);
    ctx.rotate(angle);

    // 柔光精灵头部光晕
    const sp = glowSprites[p.sprite] || glowSprites.gold;
    if (sp) {
      const r = halfW * 6.5;
      ctx.globalAlpha = Math.max(0, p.life * 0.65);
      ctx.drawImage(sp, -r, -r, r * 2, r * 2);
    }

    // 细长尖锐菱形光丝（拖尾在 -len，尖端在 +len*0.3）
    ctx.globalAlpha = Math.max(0, p.life * 0.95);
    ctx.fillStyle = p.color || '#ffd97d';
    ctx.beginPath();
    ctx.moveTo(len * 0.35, 0);
    ctx.lineTo(0, halfW);
    ctx.lineTo(-len, 0);
    ctx.lineTo(0, -halfW);
    ctx.closePath();
    ctx.fill();

    // 炽白细核心
    ctx.globalAlpha = Math.max(0, p.life * 0.85);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(len * 0.25, 0);
    ctx.lineTo(0, halfW * 0.42);
    ctx.lineTo(-len * 0.55, 0);
    ctx.lineTo(0, -halfW * 0.42);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  function drawCrystalShard(p) {
    const scaleY = 0.28 + 0.72 * Math.abs(Math.cos(p.tumblePhase || 0));
    const alpha = Math.max(0, p.life);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.scale(1, scaleY);

    // 柔光光晕底图
    const sp = glowSprites[p.sprite] || glowSprites.crimson;
    if (sp) {
      const r = p.size * 2.4;
      ctx.globalAlpha = alpha * 0.42;
      ctx.drawImage(sp, -r, -r, r * 2, r * 2);
    }

    const verts = p.vertices;
    if (verts && verts.length >= 3) {
      ctx.beginPath();
      ctx.moveTo(verts[0].x, verts[0].y);
      for (let i = 1; i < verts.length; i++) {
        ctx.lineTo(verts[i].x, verts[i].y);
      }
      ctx.closePath();

      ctx.globalAlpha = alpha * 0.78;
      ctx.fillStyle = p.color;
      ctx.fill();

      // 锐利高光亮边
      ctx.globalAlpha = alpha * 0.96;
      ctx.strokeStyle = '#fff6e0';
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawAmbientDust(p) {
    const twinkle = 0.55 + 0.45 * Math.sin(p.twinklePhase || 0);
    const alpha = Math.max(0, p.life * twinkle * 0.78);
    drawGlowSprite(p.sprite || 'gold', p.x, p.y, p.size * (0.65 + 0.35 * p.life), alpha);
  }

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

    // 1. 垂直光柱（三大共鸣 / 白昼圣域）
    for (let i = pillars.length - 1; i >= 0; i--) {
      const pl = pillars[i];
      pl.elapsed += dt;
      const t = Math.min(1, pl.elapsed / pl.duration);
      const alpha = Math.sin(t * Math.PI);
      const w = pl.width * (0.7 + 0.4 * Math.sin(t * Math.PI));

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.max(0, alpha * 0.65);
      const grad = ctx.createLinearGradient(pl.x - w * 0.5, 0, pl.x + w * 0.5, 0);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0)');
      grad.addColorStop(0.35, pl.color);
      grad.addColorStop(0.5, pl.coreColor || '#ffffff');
      grad.addColorStop(0.65, pl.color);
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(pl.x - w * 0.5, Math.max(0, pl.y - pl.height), w, pl.height);
      ctx.restore();

      if (pl.elapsed >= pl.duration) {
        pillars.splice(i, 1);
      }
    }

    // 2. 椭圆/圆形柔光冲击波
    for (let i = shockwaves.length - 1; i >= 0; i--) {
      const sw = shockwaves[i];
      const lerpRate = Math.min(0.48, (sw.lerpRate || 0.16) * frameScale);
      sw.rx += (sw.maxRx - sw.rx) * lerpRate;
      sw.ry += (sw.maxRy - sw.ry) * lerpRate;
      sw.life -= sw.decay * frameScale;
      if (sw.life <= 0) {
        shockwaves.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.min(1, Math.max(0, sw.life * (sw.alphaBoost || 0.85)));
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = Math.max(0.8, (sw.lineWidth || 2.4) * sw.life);
      ctx.beginPath();
      if (typeof ctx.ellipse === 'function') {
        ctx.ellipse(sw.x, sw.y, Math.max(1, sw.rx), Math.max(1, sw.ry), 0, 0, Math.PI * 2);
      } else {
        ctx.arc(sw.x, sw.y, Math.max(1, sw.rx), 0, Math.PI * 2);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 3. 荆棘带刺弯曲鞭弧（5–7 个尖刺光点；重反噬 1.8x 线宽 + 猩红/紫黑双层光弧）
    for (let i = whips.length - 1; i >= 0; i--) {
      const wp = whips[i];
      wp.elapsed += dt;
      const shootT = Math.min(1, wp.elapsed / wp.shootDuration);
      const fadeT = wp.elapsed <= wp.shootDuration
        ? 1
        : Math.max(0, 1 - (wp.elapsed - wp.shootDuration) / (wp.totalDuration - wp.shootDuration));

      const pt = (u) => {
        const inv = 1 - u;
        return {
          x: inv * inv * wp.x0 + 2 * inv * u * wp.cx + u * u * wp.x1,
          y: inv * inv * wp.y0 + 2 * inv * u * wp.cy + u * u * wp.y1
        };
      };
      const deriv = (u) => ({
        x: 2 * (1 - u) * (wp.cx - wp.x0) + 2 * u * (wp.x1 - wp.cx),
        y: 2 * (1 - u) * (wp.cy - wp.y0) + 2 * u * (wp.y1 - wp.cy)
      });

      const steps = 16;
      const traceSubCurve = () => {
        ctx.beginPath();
        const p0 = pt(0);
        ctx.moveTo(p0.x, p0.y);
        for (let s = 1; s <= steps; s++) {
          const p = pt((s / steps) * shootT);
          ctx.lineTo(p.x, p.y);
        }
      };

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (wp.isHeavy) {
        // 重反噬底层紫黑暗影外弧
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = fadeT * 0.85;
        ctx.strokeStyle = '#380942';
        ctx.lineWidth = wp.lineWidth * 1.9;
        traceSubCurve();
        ctx.stroke();

        // 紫光中层
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = fadeT * 0.72;
        ctx.strokeStyle = '#a038ff';
        ctx.lineWidth = wp.lineWidth * 1.35;
        traceSubCurve();
        ctx.stroke();

        // 高亮猩红主弧
        ctx.globalAlpha = fadeT * 0.96;
        ctx.strokeStyle = '#ff4d6d';
        ctx.lineWidth = wp.lineWidth;
        traceSubCurve();
        ctx.stroke();

        // 炽白内芯
        ctx.globalAlpha = fadeT * 0.82;
        ctx.strokeStyle = '#fff0f4';
        ctx.lineWidth = Math.max(1.2, wp.lineWidth * 0.34);
        traceSubCurve();
        ctx.stroke();
      } else {
        // 轻反噬暗紫单层弯曲鞭弧
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = fadeT * 0.88;
        ctx.strokeStyle = '#b266ff';
        ctx.lineWidth = wp.lineWidth;
        traceSubCurve();
        ctx.stroke();

        ctx.globalAlpha = fadeT * 0.7;
        ctx.strokeStyle = '#f2ccff';
        ctx.lineWidth = Math.max(1.0, wp.lineWidth * 0.36);
        traceSubCurve();
        ctx.stroke();
      }

      // 沿弧线附带 5–7 个尖刺光点（尖锐倒刺菱形 + 柔光节点，绝不用圆点）
      ctx.globalCompositeOperation = 'lighter';
      const totalBarbs = wp.barbCount || 5;
      for (let b = 0; b < totalBarbs; b++) {
        const u = 0.16 + (0.68 * b) / Math.max(1, totalBarbs - 1);
        if (u > shootT) continue;
        const pos = pt(u);
        const dv = deriv(u);
        const dLen = Math.hypot(dv.x, dv.y) || 1;
        const tx = dv.x / dLen;
        const ty = dv.y / dLen;
        const side = b % 2 === 0 ? 1 : -1;
        const nx = -ty * side;
        const ny = tx * side;
        const barbLen = wp.isHeavy ? 14 : 9.5;
        const barbW = wp.isHeavy ? 3.2 : 2.2;

        // 倒刺三角（略微后掠）
        const tipX = pos.x + (nx * 0.85 - tx * 0.42) * barbLen;
        const tipY = pos.y + (ny * 0.85 - ty * 0.42) * barbLen;
        ctx.globalAlpha = fadeT * 0.94;
        ctx.fillStyle = wp.isHeavy ? '#ff4d6d' : '#d28eff';
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(pos.x + tx * barbW, pos.y + ty * barbW);
        ctx.lineTo(pos.x - tx * barbW, pos.y - ty * barbW);
        ctx.closePath();
        ctx.fill();

        drawGlowSprite(wp.isHeavy ? 'crimson' : 'violet', pos.x, pos.y, wp.isHeavy ? 11 : 7.5, fadeT * 0.68);
      }

      ctx.restore();

      const head = pt(shootT);
      if (shootT < 1) {
        drawGlowSprite(wp.isHeavy ? 'crimson' : 'violet', head.x, head.y, wp.isHeavy ? 20 : 14, 0.92);
      }

      if (wp.elapsed >= wp.totalDuration) {
        whips.splice(i, 1);
      }
    }

    // 3. 流光弧线（筹码飞弧 / 审判链流光 / 荆棘反甲光束）
    for (let i = ribbons.length - 1; i >= 0; i--) {
      const rb = ribbons[i];
      rb.elapsed += dt;
      const t = Math.min(1, rb.elapsed / rb.duration);
      const tTail = Math.max(0, t - 0.34);

      const pt = (u) => {
        const inv = 1 - u;
        return {
          x: inv * inv * rb.x0 + 2 * inv * u * rb.cx + u * u * rb.x1,
          y: inv * inv * rb.y0 + 2 * inv * u * rb.cy + u * u * rb.y1
        };
      };

      const head = pt(t);
      const mid = pt((t + tTail) * 0.5);
      const tail = pt(tTail);

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.globalAlpha = Math.max(0, 1 - t * 0.25);
      ctx.strokeStyle = rb.color;
      ctx.lineWidth = 3.2 * (1 - t * 0.4);
      ctx.beginPath();
      ctx.moveTo(tail.x, tail.y);
      ctx.quadraticCurveTo(mid.x, mid.y, head.x, head.y);
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2 * (1 - t * 0.4);
      ctx.stroke();
      ctx.restore();

      drawGlowSprite(rb.sprite || 'gold', head.x, head.y, 18 * (1 - t * 0.3), 0.9);

      if (rb.elapsed >= rb.duration) {
        if (typeof rb.onArrive === 'function') {
          try { rb.onArrive(); } catch (_) {}
        }
        ribbons.splice(i, 1);
      }
    }

    // 4. 严格三类粒子：光丝 / 锐角晶屑 / 缓升星尘
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * frameScale;
      p.y += p.vy * frameScale;
      const dragPow = Math.pow(p.drag || 0.90, frameScale);
      p.vx *= dragPow;
      p.vy = p.vy * dragPow + (p.gravity || 0) * frameScale;
      if (p.rotSpeed) p.angle += p.rotSpeed * frameScale;
      if (p.tumbleSpeed) p.tumblePhase = (p.tumblePhase || 0) + p.tumbleSpeed * frameScale;
      if (p.kind === 'dust') p.twinklePhase = (p.twinklePhase || 0) + 0.08 * frameScale;
      p.life -= (p.decay || 0.03) * frameScale;

      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }

      if (p.kind === 'shard') {
        drawCrystalShard(p);
      } else if (p.kind === 'dust') {
        drawAmbientDust(p);
      } else {
        drawSparkStreak(p);
      }
    }

    if (hasActiveEffects()) {
      rafId = requestAnimationFrame(tick);
    } else {
      running = false;
      rafId = 0;
    }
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
    hitstop,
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
    resonanceBurst,
    victoryBurst
  };
})(typeof window !== 'undefined' ? window : globalThis);
