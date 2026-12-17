/**
 * 《双面神谕 · Two Faced Oracle》真实物理 Foley 采样音效引擎
 * - 12 个 CC0 真实物理录音采样（assets/sfx/*.mp3），彻底替代纯波形合成音
 * - 支持 ±5% 随机音高微调（playbackRate jitter），防止高频交互听觉疲劳
 * - 兼容在线网页、file:// 本地打开、单文件离线 HTML（__ARCANA_INLINE_SFX__）、Android WebView 及 Node 无头环境
 */
(function (root) {
  const STORAGE_KEY = 'arcana_duel_sfx_enabled';

  const SFX_BASE_PATH = 'assets/sfx/';
  const SFX_FILES = {
    card_hover: 'card_hover.mp3',
    card_play: 'card_play.mp3',
    card_reverse: 'card_reverse.mp3',
    coin_chime: 'coin_chime.mp3',
    shield_up: 'shield_up.mp3',
    secret_set: 'secret_set.mp3',
    secret_reveal: 'secret_reveal.mp3',
    lightning_hit: 'lightning_hit.mp3',
    sword_clash: 'sword_clash.mp3',
    heart_break: 'heart_break.mp3',
    world_invert: 'world_invert.mp3',
    sanctuary_bell: 'sanctuary_bell.mp3'
  };

  let ctx = null;
  let masterGain = null;
  let compressor = null;
  let reverbNode = null;
  let reverbGain = null;
  let enabled = loadInitialEnabled();
  let hostSuspended = false;

  const decodedBuffers = Object.create(null);
  const pendingLoads = Object.create(null);
  let preloadStarted = false;

  function loadInitialEnabled() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const val = window.localStorage.getItem(STORAGE_KEY);
        if (val === '0' || val === 'false') return false;
        if (val === '1' || val === 'true') return true;
      }
    } catch (_) {
      // 忽略受限存储环境异常
    }
    return true;
  }

  function persistEnabled(flag) {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(STORAGE_KEY, flag ? '1' : '0');
      }
    } catch (_) {
      // 忽略受限存储环境异常
    }
  }

  function getAudioContextCtor() {
    if (typeof window === 'undefined') return null;
    return window.AudioContext || window.webkitAudioContext || null;
  }

  function buildReverbImpulse(ac) {
    try {
      const length = Math.floor(ac.sampleRate * 0.9);
      const impulse = ac.createBuffer(2, length, ac.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const data = impulse.getChannelData(ch);
        for (let i = 0; i < length; i++) {
          const t = i / length;
          const env = Math.pow(1 - t, 3.0);
          data[i] = (Math.random() * 2 - 1) * env;
        }
      }
      return impulse;
    } catch (_) {
      return null;
    }
  }

  const HEAVY_DUCK_KEYS = {
    heart_break: 880,
    world_invert: 1050,
    sanctuary_bell: 1050,
    lightning_hit: 820
  };

  function isAnyAudioEnabled() {
    const bgmOn = !!(root.ArcanaBGM && typeof root.ArcanaBGM.isEnabled === 'function' && root.ArcanaBGM.isEnabled());
    return enabled || bgmOn;
  }

  function ensureSharedContext(forceForBgm = false) {
    if (hostSuspended) return null;
    if (!forceForBgm && !enabled && !isAnyAudioEnabled()) return null;
    if (!ctx) {
      const AudioCtx = getAudioContextCtor();
      if (!AudioCtx) return null;
      try {
        ctx = new AudioCtx();
        masterGain = ctx.createGain();
        masterGain.gain.value = enabled ? 0.92 : 0.0001;

        if (typeof ctx.createDynamicsCompressor === 'function') {
          compressor = ctx.createDynamicsCompressor();
          compressor.threshold.value = -10;
          compressor.knee.value = 14;
          compressor.ratio.value = 4;
          compressor.attack.value = 0.003;
          compressor.release.value = 0.12;
          masterGain.connect(compressor);
          compressor.connect(ctx.destination);
        } else {
          masterGain.connect(ctx.destination);
        }

        if (typeof ctx.createConvolver === 'function') {
          const impulse = buildReverbImpulse(ctx);
          if (impulse) {
            reverbNode = ctx.createConvolver();
            reverbNode.buffer = impulse;
            reverbGain = ctx.createGain();
            reverbGain.gain.value = 0.14;
            reverbNode.connect(reverbGain);
            reverbGain.connect(masterGain);
          }
        }
      } catch (_) {
        ctx = null;
        return null;
      }
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    if (ctx && enabled && !preloadStarted) {
      preloadStarted = true;
      preloadAllSamples();
    }
    return ctx;
  }

  function ensureContext() {
    if (!enabled || hostSuspended) return null;
    return ensureSharedContext(false);
  }

  function getSampleSrc(key) {
    const file = SFX_FILES[key];
    if (!file) return null;
    const inlineMap = (typeof root !== 'undefined' && root.__ARCANA_INLINE_SFX__) || null;
    if (inlineMap && typeof inlineMap[key] === 'string' && inlineMap[key].length > 0) {
      return inlineMap[key];
    }
    return SFX_BASE_PATH + file;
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

  function loadSampleBuffer(key) {
    if (decodedBuffers[key]) {
      return Promise.resolve(decodedBuffers[key]);
    }
    if (pendingLoads[key]) {
      return pendingLoads[key];
    }
    const ac = ensureContext();
    const src = getSampleSrc(key);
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
        return null;
      } finally {
        delete pendingLoads[key];
      }
    })();

    pendingLoads[key] = task;
    return task;
  }

  function preloadAllSamples() {
    if (typeof window === 'undefined') return;
    Object.keys(SFX_FILES).forEach((key) => {
      loadSampleBuffer(key);
    });
  }

  function routeNode(node, wetAmount = 0.06) {
    if (!masterGain) return;
    node.connect(masterGain);
    if (reverbNode && wetAmount > 0 && ctx) {
      try {
        const send = ctx.createGain();
        send.gain.value = wetAmount;
        node.connect(send);
        send.connect(reverbNode);
      } catch (_) {}
    }
  }

  function playHtmlAudioFallback(key, volume) {
    try {
      if (typeof Audio !== 'function') return;
      const src = getSampleSrc(key);
      if (!src) return;
      const el = new Audio(src);
      el.volume = Math.max(0, Math.min(1, volume));
      const p = el.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    } catch (_) {}
  }

  function scheduleDecodedBuffer(ac, buffer, {
    volume = 0.88,
    rate = 1.0,
    jitter = 0.05,
    delay = 0,
    wet = 0.06
  } = {}) {
    try {
      const now = ac.currentTime + Math.max(0, delay);
      const src = ac.createBufferSource();
      src.buffer = buffer;

      const jitterFactor = jitter > 0 ? (1 + (Math.random() * 2 - 1) * jitter) : 1;
      src.playbackRate.setValueAtTime(Math.max(0.45, Math.min(2.2, rate * jitterFactor)), now);

      const gain = ac.createGain();
      gain.gain.setValueAtTime(Math.max(0.001, Math.min(1.4, volume)), now);

      src.connect(gain);
      routeNode(gain, wet);
      src.start(now);
    } catch (_) {}
  }

  function triggerDuckIfHeavy(key, delaySec = 0) {
    const duckMs = HEAVY_DUCK_KEYS[key];
    if (!duckMs || !root.ArcanaBGM || typeof root.ArcanaBGM.duck !== 'function') return;
    if (delaySec > 0 && typeof setTimeout === 'function') {
      setTimeout(() => {
        if (!hostSuspended && root.ArcanaBGM && typeof root.ArcanaBGM.duck === 'function') {
          root.ArcanaBGM.duck(duckMs);
        }
      }, Math.round(delaySec * 1000));
    } else {
      root.ArcanaBGM.duck(duckMs);
    }
  }

  /**
   * 播放物理采样音效（默认携带 ±5% 随机音高微调，避免连击机械重复感）
   */
  function playSample(key, opts = {}) {
    if (!enabled || hostSuspended) return;
    triggerDuckIfHeavy(key, opts.delay || 0);
    const ac = ensureContext();
    if (!ac) return;
    const buf = decodedBuffers[key];
    if (buf) {
      scheduleDecodedBuffer(ac, buf, opts);
      return;
    }
    loadSampleBuffer(key).then((loaded) => {
      if (!enabled || hostSuspended) return;
      if (loaded) {
        scheduleDecodedBuffer(ac, loaded, opts);
      } else {
        const delayMs = Math.max(0, (opts.delay || 0) * 1000);
        if (delayMs > 0 && typeof setTimeout === 'function') {
          setTimeout(() => playHtmlAudioFallback(key, opts.volume ?? 0.85), delayMs);
        } else {
          playHtmlAudioFallback(key, opts.volume ?? 0.85);
        }
      }
    });
  }

  // 移动端 WebView / 浏览器首次触摸自动解锁 Web Audio API 并预解码全部采样
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const unlockAudio = () => {
      const ac = ensureSharedContext(false);
      if (root.ArcanaBGM && typeof root.ArcanaBGM.onUserUnlock === 'function') {
        root.ArcanaBGM.onUserUnlock();
      }
      if (ac && ac.state === 'running') {
        document.removeEventListener('touchstart', unlockAudio, true);
        document.removeEventListener('pointerdown', unlockAudio, true);
        document.removeEventListener('mousedown', unlockAudio, true);
        document.removeEventListener('keydown', unlockAudio, true);
      }
    };
    document.addEventListener('touchstart', unlockAudio, { capture: true, passive: true });
    document.addEventListener('pointerdown', unlockAudio, { capture: true, passive: true });
    document.addEventListener('mousedown', unlockAudio, { capture: true, passive: true });
    document.addEventListener('keydown', unlockAudio, { capture: true, passive: true });
  }

  function setEnabled(flag) {
    enabled = !!flag;
    persistEnabled(enabled);
    if (masterGain && ctx) {
      try {
        masterGain.gain.setTargetAtTime(enabled ? 0.92 : 0.0001, ctx.currentTime, 0.02);
      } catch (_) {}
    }
    if (enabled && !hostSuspended) {
      ensureContext();
    }
  }

  function isEnabled() {
    return enabled;
  }

  function setSuspended(flag) {
    hostSuspended = !!flag;
    if (ctx) {
      if (hostSuspended) {
        if (ctx.state === 'running') ctx.suspend().catch(() => {});
      } else if (isAnyAudioEnabled()) {
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      }
    }
    if (root.ArcanaBGM && typeof root.ArcanaBGM.setSuspended === 'function') {
      root.ArcanaBGM.setSuspended(hostSuspended);
    }
  }

  // ==================== 一、基础手感音效 ====================

  /** 轻脆点牌/悬停选中声 */
  function playCardSelect() {
    playSample('card_hover', { volume: 0.78, rate: 1.0, jitter: 0.05, wet: 0.04 });
  }

  /** 真实纸牌抽出滑动声 */
  function playCardDraw() {
    playSample('card_hover', { volume: 0.82, rate: 0.94, jitter: 0.05, wet: 0.05 });
  }

  /**
   * 正/逆位翻牌音效
   * @param {boolean} isReversed - true 为暗黑神秘逆位翻牌，false 为干脆正位翻牌
   */
  function playCardFlip(isReversed = false) {
    if (isReversed) {
      playSample('card_reverse', { volume: 0.90, rate: 1.0, jitter: 0.05, wet: 0.12 });
    } else {
      playSample('card_play', { volume: 0.82, rate: 1.08, jitter: 0.05, wet: 0.06 });
    }
  }

  /** 清亮星辰筹码获得音 */
  function playFateGain() {
    playSample('coin_chime', { volume: 0.86, rate: 1.03, jitter: 0.05, wet: 0.10 });
  }

  /** 命数消耗下沉轻响 */
  function playFateSpend() {
    playSample('coin_chime', { volume: 0.72, rate: 0.86, jitter: 0.05, wet: 0.06 });
  }

  /**
   * 音高随天平值 -4 ~ +4 动态映射
   */
  function playBalanceShift(newBalance = 0) {
    const b = Math.max(-4, Math.min(4, Number(newBalance) || 0));
    if (b > 0) {
      playSample('coin_chime', { volume: 0.82, rate: 0.96 + b * 0.04, jitter: 0.04, wet: 0.12 });
    } else if (b < 0) {
      playSample('secret_set', { volume: 0.76, rate: 0.96 - Math.abs(b) * 0.03, jitter: 0.04, wet: 0.12 });
    } else {
      playSample('coin_chime', { volume: 0.70, rate: 0.94, jitter: 0.04, wet: 0.08 });
    }
  }

  // ==================== 二、战术与攻防音效 ====================

  /** 神圣护盾展开 */
  function playShieldUp() {
    playSample('shield_up', { volume: 0.90, rate: 1.0, jitter: 0.05, wet: 0.10 });
  }

  /** 金属护盾弹反 */
  function playShieldBlock() {
    playSample('sword_clash', { volume: 0.82, rate: 1.12, jitter: 0.05, wet: 0.08 });
  }

  /** 石板扣桌盖牌声 */
  function playSecretSet() {
    playSample('secret_set', { volume: 0.92, rate: 1.0, jitter: 0.05, wet: 0.08 });
  }

  /** 利刃出鞘掀牌破空声 */
  function playSecretReveal() {
    playSample('secret_reveal', { volume: 0.92, rate: 1.0, jitter: 0.05, wet: 0.10 });
  }

  /** 空灵侦查扫视音 */
  function playSpyScan() {
    playSample('coin_chime', { volume: 0.78, rate: 1.16, jitter: 0.05, wet: 0.14 });
  }

  /**
   * 秘仪共鸣音效
   * @param {'ladder_ascend'|'twin_harmony'|'judgment_chain'} type
   */
  function playResonance(type) {
    if (type === 'judgment_chain') {
      playJudgmentChain();
      return;
    }
    if (type === 'twin_harmony') {
      playSample('coin_chime', { volume: 0.84, rate: 1.04, jitter: 0.04, wet: 0.12 });
      playSample('shield_up', { volume: 0.72, rate: 1.08, delay: 0.09, jitter: 0.04, wet: 0.14 });
      return;
    }
    playSample('coin_chime', { volume: 0.82, rate: 1.0, jitter: 0.04, wet: 0.12 });
    playSample('coin_chime', { volume: 0.78, rate: 1.14, delay: 0.11, jitter: 0.04, wet: 0.14 });
  }

  // ==================== 三、重击与高光音效 ====================

  /** 审判链破防雷霆爆裂 */
  function playJudgmentChain() {
    playSample('lightning_hit', { volume: 0.98, rate: 1.0, jitter: 0.05, wet: 0.08 });
  }

  /**
   * 尖锐荆棘反噬（重反噬触发雷霆爆裂）
   * @param {boolean} isHeavy
   */
  function playThornsReflect(isHeavy = false) {
    if (isHeavy) {
      playSample('lightning_hit', { volume: 0.94, rate: 0.95, jitter: 0.05, wet: 0.08 });
    } else {
      playSample('sword_clash', { volume: 0.86, rate: 1.10, jitter: 0.05, wet: 0.08 });
    }
  }

  /**
   * 骑士决斗金属交击 + 胜负余韵
   * @param {'left'|'right'|'win'|'lose'|'draw'} result
   */
  function playDuelClash(result = 'draw') {
    playSample('sword_clash', { volume: 0.94, rate: 1.0, jitter: 0.05, wet: 0.08 });
    if (result === 'left' || result === 'win') {
      playSample('coin_chime', { volume: 0.68, rate: 1.06, delay: 0.16, jitter: 0.04, wet: 0.12 });
    } else if (result === 'right' || result === 'lose') {
      playSample('secret_set', { volume: 0.68, rate: 0.88, delay: 0.16, jitter: 0.04, wet: 0.10 });
    }
  }

  /** 圣心碎裂（低频重击 + 水晶炸裂） */
  function playHeartShatter(delaySec = 0) {
    playSample('heart_break', { volume: 0.98, rate: 1.0, delay: delaySec, jitter: 0.05, wet: 0.08 });
  }

  /** -4 颠倒世界：电影级低频下潜与暗黑混响 */
  function playWorldInvert() {
    playSample('world_invert', { volume: 1.0, rate: 1.0, jitter: 0.05, wet: 0.10 });
  }

  /** +4 白昼圣域：庄严教堂钟声 */
  function playSanctuary() {
    playSample('sanctuary_bell', { volume: 0.96, rate: 1.0, jitter: 0.05, wet: 0.12 });
  }

  /** 10·逆 堕天圣裁：深渊低鸣 + 雷霆穿刺 */
  function playFallenJudgment() {
    playSample('world_invert', { volume: 0.86, rate: 1.06, jitter: 0.05, wet: 0.08 });
    playSample('lightning_hit', { volume: 0.94, rate: 1.02, delay: 0.08, jitter: 0.05, wet: 0.08 });
  }

  /**
   * 胜负结算音效
   * @param {boolean|null} isWin - true 胜利圣钟，false 战败沉钟，null 平局
   */
  function playGameEnd(isWin) {
    if (isWin === true) {
      playSample('sanctuary_bell', { volume: 0.94, rate: 1.02, jitter: 0.04, wet: 0.14 });
      playSample('coin_chime', { volume: 0.72, rate: 1.08, delay: 0.22, jitter: 0.04, wet: 0.14 });
    } else if (isWin === false) {
      playSample('world_invert', { volume: 0.88, rate: 0.94, jitter: 0.04, wet: 0.12 });
    } else {
      playSample('shield_up', { volume: 0.82, rate: 1.0, jitter: 0.04, wet: 0.10 });
    }
  }

  // ==================== 兼容旧调用别名 ====================
  function hover() {
    playSample('card_hover', { volume: 0.45, rate: 1.06, jitter: 0.05, wet: 0.03 });
  }
  function click() {
    playCardSelect();
  }
  function draw() {
    playCardDraw();
  }
  function shuffle() {
    for (let i = 0; i < 4; i++) {
      playSample('card_hover', { volume: 0.64, rate: 0.94 + i * 0.04, delay: i * 0.065, jitter: 0.05, wet: 0.04 });
    }
  }
  function playCard() {
    playSample('card_play', { volume: 0.88, rate: 1.0, jitter: 0.05, wet: 0.05 });
  }
  function diceRoll() {
    for (let i = 0; i < 4; i++) {
      playSample('coin_chime', { volume: 0.46, rate: 1.18 + i * 0.04, delay: i * 0.08, jitter: 0.05, wet: 0.06 });
    }
  }
  function diceWin() {
    playSample('coin_chime', { volume: 0.86, rate: 1.06, jitter: 0.05, wet: 0.10 });
  }
  function shield() {
    playShieldUp();
  }
  function blocked() {
    playShieldBlock();
  }
  function guardStrike() {
    playSample('secret_reveal', { volume: 0.86, rate: 1.02, jitter: 0.05, wet: 0.08 });
    playSample('sword_clash', { volume: 0.78, rate: 1.08, delay: 0.05, jitter: 0.05, wet: 0.08 });
  }
  function plague() {
    playSample('card_reverse', { volume: 0.88, rate: 0.90, jitter: 0.05, wet: 0.10 });
  }
  function demon() {
    playSample('secret_set', { volume: 0.88, rate: 0.86, jitter: 0.05, wet: 0.08 });
    playSample('card_reverse', { volume: 0.76, rate: 0.92, delay: 0.06, jitter: 0.05, wet: 0.10 });
  }
  function knightClash() {
    playDuelClash('draw');
  }
  function sage() {
    playSpyScan();
  }
  function elfSwap() {
    playSample('card_reverse', { volume: 0.80, rate: 1.16, jitter: 0.05, wet: 0.10 });
  }
  function emperor() {
    playSample('secret_reveal', { volume: 0.86, rate: 0.94, jitter: 0.05, wet: 0.10 });
    playSample('sanctuary_bell', { volume: 0.74, rate: 1.0, delay: 0.08, jitter: 0.04, wet: 0.12 });
  }
  function emperorNullify() {
    playHeartShatter();
  }
  function angelRevive() {
    playSanctuary();
  }
  function victory() {
    playGameEnd(true);
  }
  function defeat() {
    playGameEnd(false);
  }

  root.ArcanaAudio = {
    SFX_FILES,
    getSharedContext: ensureSharedContext,
    setEnabled,
    isEnabled,
    setSuspended,
    preloadAllSamples,
    // 新语义化音效 API
    playCardSelect,
    playCardDraw,
    playCardFlip,
    playFateGain,
    playFateSpend,
    playBalanceShift,
    playShieldUp,
    playShieldBlock,
    playSecretSet,
    playSecretReveal,
    playSpyScan,
    playResonance,
    playJudgmentChain,
    playThornsReflect,
    playDuelClash,
    playHeartShatter,
    playWorldInvert,
    playSanctuary,
    playFallenJudgment,
    playGameEnd,
    // 旧版兼容别名
    hover,
    click,
    draw,
    shuffle,
    playCard,
    diceRoll,
    diceWin,
    shield,
    blocked,
    guardStrike,
    plague,
    demon,
    knightClash,
    sage,
    elfSwap,
    emperor,
    emperorNullify,
    angelRevive,
    victory,
    defeat
  };
})(typeof window !== 'undefined' ? window : globalThis);
