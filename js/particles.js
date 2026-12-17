/**
 * 《双面神谕 · Two Faced Oracle》Canvas 魔法星尘与法术爆发粒子系统
 * - 采用离屏径向柔光精灵 + globalCompositeOperation = 'lighter'
 * - 严禁使用 ctx.arc 绘制实心圆点或撒彩纸粒子
 */
window.ArcanaParticles = (function () {
  let canvas = null;
  let ctx = null;
  let width = 0;
  let height = 0;
  let ambient = [];
  let bursts = [];
  let rings = [];
  let running = false;
  let rafId = 0;
  let themeState = {
    balance: 0,
    invertedWorld: false,
    reducedMotion: false,
    paused: false
  };

  const sprites = Object.create(null);

  function initSprites() {
    if (sprites.gold || typeof document === 'undefined') return;
    const defs = {
      gold: { core: '#fff9e6', mid: 'rgba(255, 217, 125, 0.72)' },
      violet: { core: '#f6e6ff', mid: 'rgba(178, 102, 255, 0.74)' },
      crimson: { core: '#ffe8ed', mid: 'rgba(255, 77, 109, 0.74)' },
      white: { core: '#ffffff', mid: 'rgba(220, 240, 255, 0.7)' }
    };
    const size = 48;
    const half = size / 2;
    Object.keys(defs).forEach((k) => {
      try {
        const off = document.createElement('canvas');
        off.width = size;
        off.height = size;
        const octx = off.getContext && off.getContext('2d');
        if (!octx) return;
        const g = octx.createRadialGradient(half, half, 0, half, half, half);
        g.addColorStop(0, defs[k].core);
        g.addColorStop(0.28, defs[k].mid);
        g.addColorStop(1, 'rgba(0, 0, 0, 0)');
        octx.fillStyle = g;
        octx.fillRect(0, 0, size, size);
        sprites[k] = off;
      } catch (_) {}
    });
  }

  function pickSpriteByColor(color) {
    const c = String(color || '').toLowerCase();
    if (c.includes('ff4') || c.includes('ff5') || c.includes('ff6')) return 'crimson';
    if (c.includes('e0') || c.includes('d8') || c.includes('c3') || c.includes('a9') || c.includes('b2')) return 'violet';
    if (c.includes('9e') || c.includes('7b') || c.includes('4e') || c.includes('ff')) return 'white';
    return 'gold';
  }

  function init(canvasEl) {
    canvas = canvasEl;
    if (!canvas) return;
    ctx = canvas.getContext('2d');
    initSprites();
    resize();
    window.addEventListener('resize', resize);

    ambient = [];
    for (let i = 0; i < 36; i++) {
      ambient.push(makeAmbientParticle(true));
    }

    if (!running && !themeState.reducedMotion && !themeState.paused) {
      running = true;
      rafId = requestAnimationFrame(tick);
    }
  }

  function setTheme({ balance = 0, invertedWorld = false, reducedMotion = false } = {}) {
    const prevReduced = themeState.reducedMotion;
    themeState.balance = Math.max(-4, Math.min(4, Number(balance) || 0));
    themeState.invertedWorld = !!invertedWorld;
    themeState.reducedMotion = !!reducedMotion;

    if (themeState.reducedMotion) {
      bursts.length = 0;
      rings.length = 0;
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
      y: randomY ? Math.random() * (height || 720) : (height || 720) + 12,
      r: 3.5 + Math.random() * 5.5,
      vy: -(0.12 + Math.random() * 0.34),
      vx: (Math.random() - 0.5) * 0.22,
      alpha: 0.14 + Math.random() * 0.26,
      phase: Math.random() * Math.PI * 2,
      gold: Math.random() > 0.35
    };
  }

  /**
   * 在指定屏幕坐标爆发光丝粒子（不再使用圆点）
   */
  function burst(x, y, color = '#ffd97d', count = 14, spread = 5.2) {
    if (themeState.reducedMotion) return;
    const safeCount = Math.min(18, Math.max(6, Math.round(count * 0.45)));
    const sprite = pickSpriteByColor(color);
    for (let i = 0; i < safeCount; i++) {
      const angle = (Math.PI * 2 * i) / safeCount + (Math.random() - 0.5) * 0.4;
      const speed = (0.45 + Math.random() * 0.85) * spread;
      bursts.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.4,
        len: 10 + Math.random() * 10,
        life: 1,
        decay: 0.032 + Math.random() * 0.018,
        color,
        sprite
      });
    }
  }

  function burstAtElement(el, color = '#ffd97d', count = 16) {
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
    const abyssRatio = (bal < 0 ? -bal / 4 : 0) || (themeState.invertedWorld ? 1 : 0);
    const speedScale = holyRatio > 0 ? (1 + holyRatio * 1.45) : (abyssRatio > 0 ? (1 + abyssRatio * 0.45) : 1);
    const activeCount = holyRatio > 0 ? Math.min(ambient.length, 24 + Math.round(holyRatio * 10)) : 26;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // 1. 柔光精灵驱动的常驻微尘（仅在白昼/深渊余韵增强）
    for (let i = 0; i < activeCount; i++) {
      const p = ambient[i];
      p.phase += 0.015 * (1 + abyssRatio * 0.6);
      const jitter = abyssRatio > 0.25 && Math.sin(p.phase * 7.3) > 0.92 ? (Math.random() - 0.5) * 2.0 * abyssRatio : 0;
      p.x += p.vx + Math.sin(p.phase) * 0.14 + jitter;
      p.y += p.vy * speedScale;
      if (p.y < -15 || p.x < -20 || p.x > width + 20) {
        ambient[i] = makeAmbientParticle(false);
        continue;
      }
      const twinkle = 0.6 + 0.4 * Math.sin(p.phase * 2.1);
      const alpha = Math.min(0.65, p.alpha * twinkle * (1 + holyRatio * 0.65 + abyssRatio * 0.45));
      const spKey = abyssRatio > 0.15 ? 'violet' : (p.gold ? 'gold' : 'white');
      const sp = sprites[spKey];
      if (sp) {
        const rad = p.r * (1 + holyRatio * 0.25);
        ctx.globalAlpha = alpha;
        ctx.drawImage(sp, p.x - rad, p.y - rad, rad * 2, rad * 2);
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
      const len = b.len * (0.4 + 0.6 * b.life);
      const w = Math.max(0.7, 1.5 * b.life);

      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(ang);
      const sp = sprites[b.sprite] || sprites.gold;
      if (sp) {
        ctx.globalAlpha = b.life * 0.5;
        ctx.drawImage(sp, -8, -8, 16, 16);
      }
      ctx.globalAlpha = b.life * 0.9;
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.moveTo(len * 0.3, 0);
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

  return {
    init,
    setTheme,
    setPaused,
    burst,
    burstAtElement
  };
})();
