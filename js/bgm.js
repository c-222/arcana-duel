/**
 * 《双面神谕 · Two Faced Oracle》动态自适应暗黑塔罗 BGM 引擎
 * - 基于 Web Audio API AudioBufferSourceNode (loop=true) 实现手机端零缝无缝循环
 * - 双轨平滑交叉淡化（1.2s Crossfade）：常规对局（bgm_main）↔ 深渊决胜（bgm_abyss）
 * - 场景动态音量：大厅 65% 柔和待机 ↔ 对局 1s 平滑升至 100%
 * - 白昼圣域滤镜提亮（+4 圣域触发柔和温暖高频提亮与 1.5s 微幅推高）
 * - 智能闪避（Auto Ducking）：重击 SFX 触发时 40ms 压低至 45%，维持 700–1100ms 后平滑恢复
 * - 兼容离线单文件内联（__ARCANA_INLINE_BGM__）、Android WebView、file:// 双击回退及 Node 无头环境
 */
(function (root) {
  const STORAGE_ENABLED_KEY = 'arcana_duel_bgm_enabled';
  const STORAGE_VOLUME_KEY = 'arcana_duel_bgm_volume';
  const DEFAULT_VOLUME = 0.32;
  const LOBBY_SCENE_SCALE = 0.65;

  const BGM_FILES = {
    main: 'assets/bgm/bgm_main.mp3',
    abyss: 'assets/bgm/bgm_abyss.mp3'
  };
  const DECIDER_BGM_FILE = 'assets/bgm/bgm_decider.mp3';
  const ALL_TRACK_FILES = {
    main: BGM_FILES.main,
    abyss: BGM_FILES.abyss,
    decider: DECIDER_BGM_FILE
  };
  const TRACK_KEYS = ['main', 'abyss', 'decider'];

  let enabled = loadInitialEnabled();
  let volume = loadInitialVolume();
  let scene = 'lobby'; // 'lobby' | 'match'
  let targetTrack = 'main'; // 'main' | 'abyss'
  let hostSuspended = false;
  let unlocked = false;
  let startedOnce = false;
  let useHtmlFallback = false;

  // Web Audio 节点图
  let ctx = null;
  let mainTrackGain = null;
  let abyssTrackGain = null;
  let deciderTrackGain = null;
  let sanctuaryFilter = null;
  let sanctuaryGain = null;
  let cutinFilter = null;
  let duckGain = null;
  let sceneGain = null;
  let bgmMasterGain = null;

  const decodedBuffers = { main: null, abyss: null, decider: null };
  const pendingLoads = { main: null, abyss: null, decider: null };
  const activeSources = { main: null, abyss: null, decider: null };
  const stopTimers = { main: null, abyss: null, decider: null };

  // file:// CORS 回退用 <audio loop> 通道
  const fallbackEls = { main: null, abyss: null, decider: null };
  const fallbackTrackLevel = { main: 0, abyss: 0, decider: 0 };
  let fallbackSceneScale = LOBBY_SCENE_SCALE;
  let fallbackDuckScale = 1.0;
  let fallbackSanctuaryScale = 1.0;
  let fallbackRaf = null;
  let fallbackDuckTimer = null;

  function loadInitialEnabled() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const val = window.localStorage.getItem(STORAGE_ENABLED_KEY);
        if (val === '0' || val === 'false') return false;
        if (val === '1' || val === 'true') return true;
      }
    } catch (_) {}
    return true;
  }

  function loadInitialVolume() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(STORAGE_VOLUME_KEY);
        if (raw !== null && raw !== '') {
          const num = Number(raw);
          if (!Number.isNaN(num) && Number.isFinite(num)) {
            return Math.max(0, Math.min(1, num));
          }
        }
      }
    } catch (_) {}
    return DEFAULT_VOLUME;
  }

  function persistEnabled(flag) {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(STORAGE_ENABLED_KEY, flag ? '1' : '0');
      }
    } catch (_) {}
  }

  function persistVolume(val) {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(STORAGE_VOLUME_KEY, String(val));
      }
    } catch (_) {}
  }

  function getTrackSrc(key) {
    const inlineMap = (typeof root !== 'undefined' && root.__ARCANA_INLINE_BGM__) || null;
    if (inlineMap && typeof inlineMap[key] === 'string' && inlineMap[key].length > 0) {
      return inlineMap[key];
    }
    return ALL_TRACK_FILES[key] || null;
  }

  function normalizeTrackKey(name) {
    if (name === 'abyss' || name === 'decider') return name;
    return 'main';
  }

  function getTrackGainNode(key) {
    if (key === 'abyss') return abyssTrackGain;
    if (key === 'decider') return deciderTrackGain;
    return mainTrackGain;
  }

  function decodeDataUriToArrayBuffer(dataUri) {
    const commaIdx = dataUri.indexOf(',');
    if (commaIdx === -1) return null;
    const b64 = dataUri.slice(commaIdx + 1);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes.buffer;
  }

  function ensureGraph() {
    if (typeof window === 'undefined' || hostSuspended) return null;
    if (!ctx) {
      if (root.ArcanaAudio && typeof root.ArcanaAudio.getSharedContext === 'function') {
        ctx = root.ArcanaAudio.getSharedContext(true);
      }
      if (!ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext || null;
        if (!AudioCtx) return null;
        try {
          ctx = new AudioCtx();
        } catch (_) {
          return null;
        }
      }
      if (!ctx) return null;

      try {
        mainTrackGain = ctx.createGain();
        abyssTrackGain = ctx.createGain();
        deciderTrackGain = ctx.createGain();
        mainTrackGain.gain.value = targetTrack === 'main' ? 1 : 0;
        abyssTrackGain.gain.value = targetTrack === 'abyss' ? 1 : 0;
        deciderTrackGain.gain.value = targetTrack === 'decider' ? 1 : 0;

        sanctuaryFilter = ctx.createBiquadFilter();
        sanctuaryFilter.type = 'highshelf';
        sanctuaryFilter.frequency.value = 2400;
        sanctuaryFilter.gain.value = 0;

        sanctuaryGain = ctx.createGain();
        sanctuaryGain.gain.value = 1.0;

        if (typeof ctx.createBiquadFilter === 'function') {
          cutinFilter = ctx.createBiquadFilter();
          cutinFilter.type = 'lowpass';
          cutinFilter.frequency.value = 20000;
          cutinFilter.Q.value = 1.1;
        }

        duckGain = ctx.createGain();
        duckGain.gain.value = 1.0;

        sceneGain = ctx.createGain();
        sceneGain.gain.value = scene === 'match' ? 1.0 : LOBBY_SCENE_SCALE;

        bgmMasterGain = ctx.createGain();
        bgmMasterGain.gain.value = 0.0001;

        mainTrackGain.connect(sanctuaryFilter);
        abyssTrackGain.connect(sanctuaryFilter);
        deciderTrackGain.connect(sanctuaryFilter);
        sanctuaryFilter.connect(sanctuaryGain);
        if (cutinFilter) {
          sanctuaryGain.connect(cutinFilter);
          cutinFilter.connect(duckGain);
        } else {
          sanctuaryGain.connect(duckGain);
        }
        duckGain.connect(sceneGain);
        sceneGain.connect(bgmMasterGain);
        bgmMasterGain.connect(ctx.destination);
      } catch (_) {
        return null;
      }
    }
    if (ctx && ctx.state === 'suspended' && enabled && !hostSuspended) {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function loadTrackBuffer(key) {
    if (decodedBuffers[key]) return Promise.resolve(decodedBuffers[key]);
    if (pendingLoads[key]) return pendingLoads[key];
    const ac = ensureGraph();
    const src = getTrackSrc(key);
    if (!ac || !src) return Promise.resolve(null);

    const task = (async () => {
      try {
        let arrayBuf = null;
        if (src.startsWith('data:')) {
          arrayBuf = decodeDataUriToArrayBuffer(src);
        } else if (typeof fetch === 'function') {
          const resp = await fetch(src);
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          arrayBuf = await resp.arrayBuffer();
        }
        if (!arrayBuf) return null;
        const decoded = await ac.decodeAudioData(arrayBuf.slice(0));
        decodedBuffers[key] = decoded;
        return decoded;
      } catch (_) {
        // file:// 下 fetch 可能触发跨域限制，自动标记回退 <audio> 模式
        if (typeof window !== 'undefined' && window.location && window.location.protocol === 'file:') {
          useHtmlFallback = true;
        }
        return null;
      } finally {
        delete pendingLoads[key];
      }
    })();

    pendingLoads[key] = task;
    return task;
  }

  function stopSourceAfter(key, delaySec) {
    if (stopTimers[key]) {
      clearTimeout(stopTimers[key]);
      stopTimers[key] = null;
    }
    const ms = Math.max(0, Math.round(delaySec * 1000));
    stopTimers[key] = setTimeout(() => {
      stopTimers[key] = null;
      if (targetTrack === key) return;
      const src = activeSources[key];
      if (src) {
        try {
          src.stop();
          src.disconnect();
        } catch (_) {}
        activeSources[key] = null;
      }
    }, ms);
  }

  function startWebAudioSource(key) {
    if (!enabled || hostSuspended || !unlocked || useHtmlFallback) return;
    const ac = ensureGraph();
    if (!ac) return;

    const begin = (buf) => {
      if (!buf || !enabled || hostSuspended || targetTrack !== key) return;
      if (stopTimers[key]) {
        clearTimeout(stopTimers[key]);
        stopTimers[key] = null;
      }
      if (!activeSources[key]) {
        try {
          const node = ac.createBufferSource();
          node.buffer = buf;
          node.loop = true;
          const destGain = getTrackGainNode(key);
          if (!destGain) return;
          node.connect(destGain);
          node.start(0);
          activeSources[key] = node;
        } catch (_) {
          return;
        }
      }
      applyMasterFadeIfNeeded();
    };

    if (decodedBuffers[key]) {
      begin(decodedBuffers[key]);
    } else {
      loadTrackBuffer(key).then((buf) => {
        if (buf) {
          begin(buf);
        } else if (useHtmlFallback) {
          ensureHtmlFallbackStarted();
        }
      });
    }
  }

  function applyMasterFadeIfNeeded() {
    if (!bgmMasterGain || !ctx) return;
    const now = ctx.currentTime;
    const targetVal = enabled && !hostSuspended ? Math.max(0.0001, volume) : 0.0001;
    try {
      bgmMasterGain.gain.cancelScheduledValues(now);
      bgmMasterGain.gain.setValueAtTime(Math.max(0.0001, bgmMasterGain.gain.value), now);
      const dur = !startedOnce && enabled && !hostSuspended ? 1.2 : 0.25;
      if (enabled && !hostSuspended) startedOnce = true;
      bgmMasterGain.gain.linearRampToValueAtTime(targetVal, now + dur);
    } catch (_) {}
  }

  function crossfadeTo(nextTrack, customFadeSec) {
    const prev = targetTrack;
    targetTrack = normalizeTrackKey(nextTrack);

    if (useHtmlFallback) {
      ensureHtmlFallbackStarted();
      return;
    }
    if (!enabled || hostSuspended || !unlocked) return;

    const ac = ensureGraph();
    if (!ac || !mainTrackGain || !abyssTrackGain || !deciderTrackGain) return;

    const now = ac.currentTime;
    const defaultFade = (targetTrack === 'decider' || prev === 'decider') ? 0.8 : 1.2;
    const fadeSec = prev === targetTrack
      ? 0.25
      : (typeof customFadeSec === 'number' && customFadeSec > 0 ? customFadeSec : defaultFade);
    const inGain = getTrackGainNode(targetTrack);

    try {
      if (inGain) {
        inGain.gain.cancelScheduledValues(now);
        inGain.gain.setValueAtTime(Math.max(0.0001, inGain.gain.value), now);
        inGain.gain.linearRampToValueAtTime(1.0, now + fadeSec);
      }
      TRACK_KEYS.forEach((k) => {
        if (k === targetTrack) return;
        const g = getTrackGainNode(k);
        if (!g) return;
        g.gain.cancelScheduledValues(now);
        g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), now);
        g.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
      });
    } catch (_) {}

    startWebAudioSource(targetTrack);
    TRACK_KEYS.forEach((k) => {
      if (k !== targetTrack && activeSources[k]) {
        stopSourceAfter(k, fadeSec + 0.12);
      }
    });
  }

  // ==================== file:// <audio> 兜底驱动 ====================
  function ensureHtmlFallbackEl(key) {
    if (fallbackEls[key] || typeof Audio !== 'function') return fallbackEls[key];
    const src = getTrackSrc(key);
    if (!src) return null;
    try {
      const el = new Audio(src);
      el.loop = true;
      el.preload = 'auto';
      el.volume = 0;
      fallbackEls[key] = el;
      return el;
    } catch (_) {
      return null;
    }
  }

  function syncHtmlFallbackVolumes() {
    if (!useHtmlFallback) return;
    const targetScene = scene === 'match' ? 1.0 : LOBBY_SCENE_SCALE;
    fallbackSceneScale += (targetScene - fallbackSceneScale) * 0.08;
    const mainTarget = targetTrack === 'main' && enabled && !hostSuspended ? 1 : 0;
    const abyssTarget = targetTrack === 'abyss' && enabled && !hostSuspended ? 1 : 0;
    const deciderTarget = targetTrack === 'decider' && enabled && !hostSuspended ? 1 : 0;
    fallbackTrackLevel.main += (mainTarget - fallbackTrackLevel.main) * 0.08;
    fallbackTrackLevel.abyss += (abyssTarget - fallbackTrackLevel.abyss) * 0.08;
    fallbackTrackLevel.decider += (deciderTarget - fallbackTrackLevel.decider) * 0.08;

    TRACK_KEYS.forEach((k) => {
      const el = fallbackEls[k];
      if (!el) return;
      const v = Math.max(0, Math.min(1, volume * fallbackSceneScale * fallbackDuckScale * fallbackSanctuaryScale * fallbackTrackLevel[k]));
      el.volume = v;
      if (v > 0.002 && enabled && !hostSuspended && unlocked) {
        if (el.paused) {
          const p = el.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } else if (v <= 0.002 && !el.paused) {
        el.pause();
      }
    });

    if (enabled && !hostSuspended && unlocked && typeof requestAnimationFrame === 'function') {
      fallbackRaf = requestAnimationFrame(syncHtmlFallbackVolumes);
    } else {
      fallbackRaf = null;
    }
  }

  function ensureHtmlFallbackStarted() {
    if (!useHtmlFallback || typeof Audio !== 'function' || !enabled || hostSuspended || !unlocked) return;
    ensureHtmlFallbackEl('main');
    ensureHtmlFallbackEl('abyss');
    if (targetTrack === 'decider') ensureHtmlFallbackEl('decider');
    if (!fallbackRaf && typeof requestAnimationFrame === 'function') {
      fallbackRaf = requestAnimationFrame(syncHtmlFallbackVolumes);
    }
  }

  function preloadTrack(name) {
    const key = normalizeTrackKey(name);
    if (typeof window === 'undefined' || hostSuspended) return Promise.resolve(null);
    if (useHtmlFallback) {
      ensureHtmlFallbackEl(key);
      return Promise.resolve(null);
    }
    return loadTrackBuffer(key);
  }

  function registerTrackSrc(name, customSrc) {
    const key = normalizeTrackKey(name);
    if (!customSrc) return;
    ALL_TRACK_FILES[key] = customSrc;
    decodedBuffers[key] = null;
    delete pendingLoads[key];
    if (activeSources[key]) {
      try {
        activeSources[key].stop();
        activeSources[key].disconnect();
      } catch (_) {}
      activeSources[key] = null;
    }
    if (fallbackEls[key]) {
      try { fallbackEls[key].pause(); } catch (_) {}
      fallbackEls[key] = null;
    }
  }

  // ==================== 公开控制 API ====================

  function onUserUnlock() {
    if (unlocked) return;
    unlocked = true;
    if (!enabled || hostSuspended) return;
    const ac = ensureGraph();
    if (ac) {
      startWebAudioSource(targetTrack);
      // 预解码另一条轨道，确保切入深渊世界时瞬时 1.2s 淡入零卡顿
      loadTrackBuffer('main');
      loadTrackBuffer('abyss');
    } else {
      useHtmlFallback = true;
      ensureHtmlFallbackStarted();
    }
  }

  function setEnabled(flag) {
    enabled = !!flag;
    persistEnabled(enabled);
    if (useHtmlFallback) {
      if (!enabled) {
        TRACK_KEYS.forEach((k) => {
          if (fallbackEls[k]) fallbackEls[k].pause();
        });
      } else if (unlocked && !hostSuspended) {
        ensureHtmlFallbackStarted();
      }
      return;
    }
    if (!enabled) {
      applyMasterFadeIfNeeded();
      return;
    }
    if (!hostSuspended && unlocked) {
      const ac = ensureGraph();
      if (ac) {
        startWebAudioSource(targetTrack);
        applyMasterFadeIfNeeded();
      }
    }
  }

  function isEnabled() {
    return enabled;
  }

  function setVolume(val) {
    const num = Number(val);
    if (Number.isNaN(num) || !Number.isFinite(num)) return;
    volume = Math.max(0, Math.min(1, num));
    persistVolume(volume);
    if (bgmMasterGain && ctx && enabled && !hostSuspended) {
      try {
        const now = ctx.currentTime;
        bgmMasterGain.gain.cancelScheduledValues(now);
        bgmMasterGain.gain.setTargetAtTime(Math.max(0.0001, volume), now, 0.04);
      } catch (_) {}
    }
  }

  function getVolume() {
    return volume;
  }

  function setScene(nextScene) {
    const normalized = nextScene === 'match' ? 'match' : 'lobby';
    if (scene === normalized) return;
    scene = normalized;

    const targetScale = scene === 'match' ? 1.0 : LOBBY_SCENE_SCALE;
    if (sceneGain && ctx) {
      try {
        const now = ctx.currentTime;
        sceneGain.gain.cancelScheduledValues(now);
        sceneGain.gain.setValueAtTime(Math.max(0.0001, sceneGain.gain.value), now);
        sceneGain.gain.linearRampToValueAtTime(targetScale, now + 1.0);
      } catch (_) {}
    }
    if (scene === 'lobby' && targetTrack !== 'main') {
      crossfadeTo('main');
    }
  }

  function setBattleState({ inMatch = false, invertedWorld = false, doubleLowHeart = false, deciderRound = false } = {}) {
    if (!inMatch) {
      setScene('lobby');
      if (targetTrack !== 'main') crossfadeTo('main', 0.8);
      return;
    }
    setScene('match');
    const desired = deciderRound ? 'decider' : ((invertedWorld || doubleLowHeart) ? 'abyss' : 'main');
    if (desired !== targetTrack) {
      crossfadeTo(desired);
    }
  }

  function setTrack(name, fadeSec) {
    const desired = normalizeTrackKey(name);
    if (desired !== targetTrack || (!activeSources[desired] && enabled && unlocked && !hostSuspended)) {
      crossfadeTo(desired, fadeSec);
    }
  }

  function triggerSanctuaryPulse() {
    if (!enabled || hostSuspended || !unlocked) return;
    if (useHtmlFallback) {
      fallbackSanctuaryScale = 1.15;
      setTimeout(() => {
        fallbackSanctuaryScale = 1.0;
      }, 1500);
      return;
    }
    if (!ctx || !sanctuaryFilter || !sanctuaryGain) return;
    try {
      const now = ctx.currentTime;
      sanctuaryFilter.gain.cancelScheduledValues(now);
      sanctuaryFilter.gain.setValueAtTime(sanctuaryFilter.gain.value, now);
      sanctuaryFilter.gain.linearRampToValueAtTime(4.5, now + 0.35);
      sanctuaryFilter.gain.linearRampToValueAtTime(0, now + 1.85);

      sanctuaryGain.gain.cancelScheduledValues(now);
      sanctuaryGain.gain.setValueAtTime(sanctuaryGain.gain.value, now);
      sanctuaryGain.gain.linearRampToValueAtTime(1.16, now + 0.35);
      sanctuaryGain.gain.linearRampToValueAtTime(1.0, now + 1.85);
    } catch (_) {}
  }

  function duck(holdMs = 850) {
    if (!enabled || hostSuspended || !unlocked) return;
    const clampedHoldMs = Math.max(700, Math.min(1100, Number(holdMs) || 850));
    if (useHtmlFallback) {
      fallbackDuckScale = 0.45;
      if (fallbackDuckTimer) clearTimeout(fallbackDuckTimer);
      fallbackDuckTimer = setTimeout(() => {
        fallbackDuckScale = 1.0;
      }, clampedHoldMs);
      return;
    }
    if (!ctx || !duckGain) return;
    try {
      const now = ctx.currentTime;
      const holdSec = clampedHoldMs / 1000;
      duckGain.gain.cancelScheduledValues(now);
      duckGain.gain.setValueAtTime(Math.max(0.05, duckGain.gain.value), now);
      duckGain.gain.linearRampToValueAtTime(0.45, now + 0.04);
      duckGain.gain.setValueAtTime(0.45, now + 0.04 + holdSec);
      duckGain.gain.linearRampToValueAtTime(1.0, now + 0.04 + holdSec + 0.42);
    } catch (_) {}
  }

  function setSuspended(flag) {
    hostSuspended = !!flag;
    if (useHtmlFallback) {
      TRACK_KEYS.forEach((k) => {
        if (fallbackEls[k]) {
          if (hostSuspended) fallbackEls[k].pause();
        }
      });
      if (!hostSuspended && enabled && unlocked) ensureHtmlFallbackStarted();
      return;
    }
    if (!ctx) return;
    if (hostSuspended) {
      if (bgmMasterGain) {
        try {
          const now = ctx.currentTime;
          bgmMasterGain.gain.cancelScheduledValues(now);
          bgmMasterGain.gain.setTargetAtTime(0.0001, now, 0.015);
        } catch (_) {}
      }
      if (ctx.state === 'running') ctx.suspend().catch(() => {});
    } else if (enabled && unlocked) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      startWebAudioSource(targetTrack);
      applyMasterFadeIfNeeded();
    }
  }

  /**
   * T3 Cut-in 顿帧瞬间触发 350ms BiquadFilterNode 低通扫频（瞬降至 650Hz 再平滑回弹全频）
   */
  function triggerCutinSweep(durationMs = 350, cutoffHz = 650) {
    if (!enabled || hostSuspended || !unlocked) return;
    duck(Math.max(750, durationMs + 420));
    if (useHtmlFallback || !ctx || !cutinFilter) return;
    try {
      const now = ctx.currentTime;
      const totalSec = Math.max(0.2, Math.min(0.8, (Number(durationMs) || 350) / 1000));
      const targetHz = Math.max(300, Math.min(2000, Number(cutoffHz) || 650));
      cutinFilter.frequency.cancelScheduledValues(now);
      cutinFilter.frequency.setValueAtTime(Math.max(targetHz, cutinFilter.frequency.value || 20000), now);
      cutinFilter.frequency.exponentialRampToValueAtTime(targetHz, now + 0.025);
      cutinFilter.frequency.setValueAtTime(targetHz, now + 0.065);
      cutinFilter.frequency.exponentialRampToValueAtTime(20000, now + totalSec);
    } catch (_) {}
  }

  root.ArcanaBGM = {
    BGM_FILES,
    DECIDER_BGM_FILE,
    ALL_TRACK_FILES,
    DEFAULT_VOLUME,
    onUserUnlock,
    setEnabled,
    isEnabled,
    setVolume,
    getVolume,
    setScene,
    setBattleState,
    setTrack,
    preloadTrack,
    registerTrackSrc,
    triggerSanctuaryPulse,
    triggerCutinSweep,
    duck,
    setSuspended
  };
})(typeof window !== 'undefined' ? window : globalThis);
