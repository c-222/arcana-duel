/**
 * 《双面神谕 · Two Faced Oracle》Canvas 魔法星尘与常驻氛围粒子系统 (v3.0)
 * - 采用离屏柔光球 + 十字星芒精灵与 globalCompositeOperation = 'lighter' 混合
 * - 大幅强化天平正/逆位光尘、-4 颠倒世界两侧边缘升腾余烬与爆发拖尾光丝的视觉存在感
 */
window.ArcanaParticles = (function () {
  let canvas = null;
  let ctx = null;
  let width = 0;
  let height = 0;
  let ambient = [];
  let bursts = [];
  let edgeEmbers = [];
  let running = false;
  let rafId = 0;
  let themeState = {
    balance: 0,
    invertedWorld: false,
    reducedMotion: false,
    paused: false
  };

  function prefersSystemReducedMotion() {
    try {
      return !!(typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_) {
      return false;
    }
  }

  const sprites = Object.create(null);
  const flares = Object.create(null);

  function initSprites() {
    if (sprites.gold || typeof document === 'undefined') return;
    const defs = {
      gold: { core: '#fffdf2', mid: 'rgba(255, 217, 110, 0.85)', hex: '#ffd97d' },
      violet: { core: '#faf0ff', mid: 'rgba(186, 102, 255, 0.88)', hex: '#c875ff' },
      crimson: { core: '#fff0f3', mid: 'rgba(255, 74, 108, 0.88)', hex: '#ff4d6d' },
      white: { core: '#ffffff', mid: 'rgba(218, 240, 255, 0.82)', hex: '#a8dcff' }
    };
    const size = 64;
    const half = size / 2;
    Object.keys(defs).forEach((k) => {
      try {
        const off = document.createElement('canvas');
        off.width = size;
        off.height = size;
        const octx = off.getContext && off.getContext('2d');
        if (octx) {
          const g = octx.createRadialGradient(half, half, 0, half, half, half);
          g.addColorStop(0, defs[k].core);
          g.addColorStop(0.24, defs[k].mid);
          g.addColorStop(1, 'rgba(0, 0, 0, 0)');
          octx.fillStyle = g;
          octx.fillRect(0, 0, size, size);
          sprites[k] = off;
        }

        const fOff = document.createElement('canvas');
        fOff.width = size;
        fOff.height = size;
        const fo = fOff.getContext && fOff.getContext('2d');
        if (fo) {
          const g = fo.createRadialGradient(half, half, 0, half, half, half * 0.65);
          g.addColorStop(0, '#ffffff');
          g.addColorStop(0.25, defs[k].mid);
          g.addColorStop(1, 'rgba(0,0,0,0)');
          fo.fillStyle = g;
          fo.fillRect(0, 0, size, size);

          const drawSpike = (rx, ry, col) => {
            fo.fillStyle = col;
            fo.beginPath();
            fo.moveTo(half, half - ry);
            fo.lineTo(half + rx, half);
            fo.lineTo(half, half + ry);
            fo.lineTo(half - rx, half);
            fo.closePath();
            fo.fill();
          };
          drawSpike(2.6, 28, defs[k].hex);
          drawSpike(28, 2.6, defs[k].hex);
          drawSpike(1.3, 18, '#ffffff');
          drawSpike(18, 1.3, '#ffffff');
          flares[k] = fOff;
        }
      } catch (_) {}
    });
  }

  function pickSpriteByColor(color) {
    const c = String(color || '').toLowerCase();
    if (c.includes('ff4') || c.includes('ff5') || c.includes('ff6')) return 'crimson';
    if (c.includes('e0') || c.includes('d8') || c.includes('c3') || c.includes('a9') || c.includes('b2')) return 'violet';
    if (c.includes('9e') || c.includes('7b') || c.includes('4e')) return 'white';
    return 'gold';
  }

  function init(canvasEl) {
    canvas = canvasEl || (typeof document !== 'undefined' ? document.getElementById('fx-canvas') : null);
    if (!canvas) return;
    ctx = canvas.getContext('2d');
    initSprites();
    resize();
    window.addEventListener('resize', resize);

    if (prefersSystemReducedMotion()) {
      themeState.reducedMotion = true;
    }

    ambient = [];
    for (let i = 0; i < 48; i++) {
      ambient.push(makeAmbientParticle(true));
    }
    edgeEmbers = [];
    for (let i = 0; i < 32; i++) {
      edgeEmbers.push(makeEdgeEmber(true));
    }

    if (!running && !themeState.reducedMotion && !themeState.paused) {
      running = true;
      rafId = requestAnimationFrame(tick);
    }
  }

  function setTheme(arg1, arg2, arg3) {
    let opts = arg1;
    if (typeof arg1 === 'number') {
      opts = { balance: arg1, invertedWorld: arg1 <= -4, reducedMotion: false };
    } else if (!opts || typeof opts !== 'object') {
      opts = { balance: 0, invertedWorld: false, reducedMotion: false };
    }
    if (typeof arg2 === 'boolean') opts.invertedWorld = arg2;
    if (typeof arg3 === 'boolean') opts.reducedMotion = arg3;

    const prevReduced = themeState.reducedMotion;
    themeState.balance = Math.max(-4, Math.min(4, Number(opts.balance) || 0));
    themeState.invertedWorld = !!opts.invertedWorld || themeState.balance <= -4;
    themeState.reducedMotion = !!opts.reducedMotion || prefersSystemReducedMotion();

    if (themeState.reducedMotion) {
      bursts.length = 0;
      if (ctx) ctx.clearRect(0, 0, width, height);
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      running = false;
    } else if ((prevReduced || !running) && !themeState.paused) {
      if (canvas && ctx) {
        running = true;
        rafId = requestAnimationFrame(tick);
      }
    }
  }

  function setPaused(flag) {
    const next = !!flag;
    if (themeState.paused === next) return;
    themeState.paused = next;
    if (themeState.paused) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      running = false;
    } else if (!themeState.reducedMotion && canvas && ctx && !running) {
      running = true;
      rafId = requestAnimationFrame(tick);
    }
  }

  function resize() {
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function makeAmbientParticle(randomY = false) {
    return {
      x: Math.random() * (width || 1280),
      y: randomY ? Math.random() * (height || 720) : (height || 720) + 18,
      r: 6 + Math.random() * 10,
      vy: -(0.22 + Math.random() * 0.48),
      vx: (Math.random() - 0.5) * 0.34,
      alpha: 0.28 + Math.random() * 0.36,
      phase: Math.random() * Math.PI * 2,
      gold: Math.random() > 0.32,
      isFlare: Math.random() > 0.68
    };
  }

  function makeEdgeEmber(randomY = false) {
    const onLeft = Math.random() < 0.5;
    const edgeSpan = Math.min(180, (width || 1280) * 0.16);
    return {
      x: onLeft ? Math.random() * edgeSpan : (width || 1280) - Math.random() * edgeSpan,
      y: randomY ? Math.random() * (height || 720) : (height || 720) + 16,
      r: 8 + Math.random() * 12,
      vy: -(0.65 + Math.random() * 0.95),
      vx: (onLeft ? 1 : -1) * (0.08 + Math.random() * 0.26),
      alpha: 0.45 + Math.random() * 0.42,
      phase: Math.random() * Math.PI * 2,
      crimson: Math.random() > 0.48
    };
  }

  function burst(x, y, color = '#ffd97d', count = 16, spread = 6.2) {
    if (themeState.reducedMotion) return;
    const safeCount = Math.min(24, Math.max(8, Math.round(count * 0.55)));
    const sprite = pickSpriteByColor(color);
    for (let i = 0; i < safeCount; i++) {
      const angle = (Math.PI * 2 * i) / safeCount + (Math.random() - 0.5) * 0.4;
      const speed = (0.5 + Math.random() * 0.9) * spread;
      bursts.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.4,
        len: 14 + Math.random() * 14,
        life: 1,
        decay: 0.03 + Math.random() * 0.016,
        color,
        sprite
      });
    }
  }

  function burstAtElement(el, color = '#ffd97d', count = 18) {
    if (themeState.reducedMotion) return;
    if (!el) {
      burst(width / 2, height / 2, color, count);
      return;
    }
    const rect = el.getBoundingClientRect();
    burst(rect.left + rect.width / 2, rect.top + rect.height / 2, color, count);
  }

  function tick() {
    if (!ctx || themeState.reducedMotion || themeState.paused) {
      running = false;
      return;
    }
    ctx.clearRect(0, 0, width, height);

    const bal = themeState.balance;
    const holyRatio = bal > 0 ? bal / 4 : 0;
    const abyssRatio = Math.max(bal < 0 ? -bal / 4 : 0, themeState.invertedWorld ? 1 : 0);
    const speedScale = holyRatio > 0 ? (1 + holyRatio * 1.55) : (abyssRatio > 0 ? (1 + abyssRatio * 0.85) : 1);
    const activeCount = (holyRatio > 0 || abyssRatio > 0)
      ? Math.min(ambient.length, 32 + Math.round(Math.max(holyRatio, abyssRatio) * 16))
      : 28;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // 1. 高可视度常驻天平光尘（柔光球 + 十字星芒混合）
    for (let i = 0; i < activeCount; i++) {
      const p = ambient[i];
      p.phase += 0.024 * (1 + abyssRatio * 0.7);
      const jitter = abyssRatio > 0.25 && Math.sin(p.phase * 6.8) > 0.9 ? (Math.random() - 0.5) * 2.4 * abyssRatio : 0;
      p.x += p.vx + Math.sin(p.phase) * 0.24 + jitter;
      p.y += p.vy * speedScale;
      if (p.y < -20 || p.x < -24 || p.x > width + 24) {
        ambient[i] = makeAmbientParticle(false);
        continue;
      }
      const twinkle = 0.58 + 0.42 * Math.sin(p.phase * 2.2);
      const boost = 1 + holyRatio * 0.9 + abyssRatio * 0.85;
      const alpha = Math.min(0.88, p.alpha * twinkle * boost);
      const spKey = abyssRatio > 0.15
        ? (abyssRatio > 0.5 && !p.gold ? 'crimson' : 'violet')
        : (holyRatio > 0.15 ? 'gold' : (p.gold ? 'gold' : 'white'));
      const img = p.isFlare ? (flares[spKey] || sprites[spKey]) : sprites[spKey];
      if (img) {
        const rad = p.r * (p.isFlare ? 1.35 : 1.0) * (1 + Math.max(holyRatio, abyssRatio) * 0.42);
        ctx.globalAlpha = alpha;
        ctx.drawImage(img, p.x - rad, p.y - rad, rad * 2, rad * 2);
      }
    }

    // 1b. -4 颠倒世界：牌桌两侧明显上浮的紫红深渊余烬烈焰微粒
    if (themeState.invertedWorld || abyssRatio >= 0.95) {
      for (let i = 0; i < edgeEmbers.length; i++) {
        const e = edgeEmbers[i];
        e.phase += 0.042;
        e.x += e.vx + Math.sin(e.phase) * 0.55;
        e.y += e.vy;
        if (e.y < -22) {
          edgeEmbers[i] = makeEdgeEmber(false);
          continue;
        }
        const key = e.crimson ? 'crimson' : 'violet';
        const sp = sprites[key];
        const fl = i % 3 === 0 ? flares[key] : null;
        const pulse = 0.62 + 0.38 * Math.sin(e.phase * 2.1);
        const a = Math.min(0.92, e.alpha * pulse);
        if (sp) {
          ctx.globalAlpha = a;
          ctx.drawImage(sp, e.x - e.r, e.y - e.r, e.r * 2, e.r * 2);
        }
        if (fl) {
          ctx.globalAlpha = a * 0.78;
          ctx.drawImage(fl, e.x - e.r * 1.15, e.y - e.r * 1.15, e.r * 2.3, e.r * 2.3);
        }
      }
    }

    // 2. 爆发拖尾光丝
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.x += b.vx;
      b.y += b.vy;
      b.vx *= 0.90;
      b.vy = b.vy * 0.90 + 0.03;
      b.life -= b.decay;
      if (b.life <= 0) {
        bursts.splice(i, 1);
        continue;
      }
      const ang = Math.atan2(b.vy, b.vx);
      const len = b.len * (0.45 + 0.65 * b.life);
      const w = Math.max(0.9, 2.2 * b.life);

      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(ang);
      const sp = sprites[b.sprite] || sprites.gold;
      if (sp) {
        ctx.globalAlpha = b.life * 0.68;
        ctx.drawImage(sp, -12, -12, 24, 24);
      }
      ctx.globalAlpha = b.life * 0.95;
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.moveTo(len * 0.35, 0);
      ctx.lineTo(0, w);
      ctx.lineTo(-len, 0);
      ctx.lineTo(0, -w);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
    rafId = requestAnimationFrame(tick);
  }

  function getStats() {
    const embers = (themeState.invertedWorld || themeState.balance <= -4) ? edgeEmbers.length : 0;
    const total = ambient.length + bursts.length + embers;
    return {
      ambientCount: ambient.length,
      burstCount: bursts.length,
      edgeEmberCount: embers,
      totalCount: total,
      total
    };
  }

  return {
    init,
    setTheme,
    setPaused,
    burst,
    burstAtElement,
    getStats
  };
})();
