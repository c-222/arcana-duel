/**
 * 《双面神谕 · Two Faced Oracle》核心引擎
 * - 18 张牌全库流转：10 号天使正位不可打出（被正位 1/2 针对重摸牌库顶保命，空库败北；被正位 9 号皇帝处决失 1 心、失 1✧ 且 2 回合禁获筹码）
 * - 核心体系：
 *   1. 正位 / 180°逆位双态施法（1~9 号及 10 号天使逆位【堕天圣裁】皆可倒转施展异变秘仪）
 *   2. 命运天平（-4 深渊触发「🌑 颠倒世界：大小彻底反转！」；+4 圣光触发「☀ 白昼圣域：净化与回心/满心补筹！」）
 *   3. 10 号天使正位隐藏被动「神圣共鸣」（留手且天平<+3时每回合隐秘牵引天平 +1，催生高阶读牌心理战）
 *   4. 双重圣心（上限 2）+ 四大天象法则 + 三大秘仪共鸣 + 圣殿回响 + 星辰秘仪 + 双印对决败者祝福
 */
window.ArcanaGame = (function () {
  const { KEYWORDS, formatKeywordText, CARD_DEFS, createDeck, shuffle, createCardElement, createSecretBackElement, getCardBackSVG } = window.ArcanaCards;
  const {
    PACE_PROFILES,
    RESONANCES,
    DECREES,
    FATE_ARTS,
    detectResonance,
    pickRandomDecree,
    pickRandomBlessings
  } = window.ArcanaInnovations;
  const noopAudioFallback = new Proxy({ isEnabled: () => false }, { get: (t, p) => (p in t ? t[p] : () => {}) });
  const noopBgmFallback = new Proxy({ isEnabled: () => false, getVolume: () => 0.32 }, { get: (t, p) => (p in t ? t[p] : () => {}) });
  const noopParticlesFallback = new Proxy({}, { get: () => () => {} });
  const noopVfxFallback = new Proxy({ isReduced: () => true, getMode: () => 'reduced' }, { get: (t, p) => (p in t ? t[p] : () => {}) });
  const AudioFX = window.ArcanaAudio || noopAudioFallback;
  const BGM = window.ArcanaBGM || noopBgmFallback;
  const Particles = window.ArcanaParticles || noopParticlesFallback;
  const VFX = window.ArcanaVFX || noopVfxFallback;
  const AI = window.ArcanaAI;

  const state = {
    sessionId: 0,
    isTutorial: false,
    mode: 'ai-master',
    pace: '1',
    reducedMotion: false,
    deepMode: true, // true: 4.0 逆位神启史诗模式；false: 1.0 纯粹原版
    enableArcanaArts: true,
    targetSeals: 2,
    phase: 'lobby',
    decree: null,
    echoTriggered: false,
    // 4.0 命运天平（-4 深渊 ← 0 → +4 圣光）与颠倒世界状态
    balance: 0,
    invertedWorld: false,
    activeTwinHarmonyCleanup: null,
    // 玩家手牌的本地正/逆位预览切换映射 { [uid]: boolean }
    cardFlipState: {},
    deck: [],
    resolvingCard: null,
    actionHeartLostPlayers: null,
    players: [],
    activePlayer: 0,
    firstPlayer: 0,
    turnNumber: 0,
    selectedCardIndex: null,
    busy: false,
    logs: [],
    coreEvents: [],
    roundMetrics: null,
    unreadLogs: 0,
    battleLogOpen: false,
    floatNextAt: [0, 0],
    match: {
      roundNumber: 1,
      seals: [0, 0],
      pendingBlessingFor: -1,
      activeBlessings: [null, null]
    },
    stats: { p0Wins: 0, p1Wins: 0, draws: 0 },
    getPublicPeasantCount() {
      let count = 0;
      this.players.forEach((p) => {
        p.discards.forEach((c) => {
          if (c.id === 1) count++;
        });
      });
      return count;
    }
  };

  let hostPaused = false;
  let pageHidden = false;
  let windowBlurred = false;
  const pauseWaiters = [];

  function isBackgroundPaused() {
    const docHidden = typeof document !== 'undefined' && document.hidden === true;
    return hostPaused || pageHidden || windowBlurred || docHidden;
  }

  function isGamePaused() {
    if (state.phase === 'lobby' || state.phase === 'gameover' || state.phase === 'round_over') return false;
    const rulesOpen = !!(dom['rules-modal'] && !dom['rules-modal'].classList.contains('hidden'));
    const infoModalOpen = !!(
      dom['modal-backdrop'] &&
      !dom['modal-backdrop'].classList.contains('hidden') &&
      dom['modal-backdrop'].dataset.closable === '1'
    );
    return isBackgroundPaused() || rulesOpen || infoModalOpen;
  }

  function wakePauseWaiters(force = false) {
    if (!force && isGamePaused()) return;
    while (pauseWaiters.length > 0) {
      const fn = pauseWaiters.shift();
      fn();
    }
  }

  function syncPauseState() {
    const paused = isGamePaused();
    const backgrounded = state.phase !== 'lobby' && isBackgroundPaused();
    if (dom['hud-turn-badge'] && state.phase !== 'lobby') {
      if (paused) {
        dom['hud-turn-badge'].textContent = '⏸ 游戏已暂停';
      } else {
        const actName = (state.players[state.activePlayer] && state.players[state.activePlayer].name) || '';
        dom['hud-turn-badge'].textContent = state.turnNumber > 0
          ? `T${state.turnNumber} · ${actName}`
          : '开局仪典';
      }
    }
    if (Particles.setPaused) Particles.setPaused(paused || backgrounded);
    if (VFX.setPaused) VFX.setPaused(paused || backgrounded);
    if (AudioFX.setSuspended) AudioFX.setSuspended(backgrounded);
    if (BGM.setSuspended) BGM.setSuspended(backgrounded);
    if (!paused) {
      wakePauseWaiters(false);
    }
  }

  function setHostPaused(flag) {
    hostPaused = !!flag;
    syncPauseState();
  }

  function waitIfPaused(sid = state.sessionId) {
    if (!isGamePaused() || sid !== state.sessionId) return Promise.resolve();
    return new Promise((resolve) => {
      const check = () => {
        if (!isGamePaused() || sid !== state.sessionId) {
          resolve();
        } else {
          pauseWaiters.push(check);
        }
      };
      pauseWaiters.push(check);
    });
  }

  const pauseRaw = (rawMs) => {
    let remaining = Math.max(0, Math.round(rawMs));
    const sid = state.sessionId;
    return new Promise((resolve) => {
      const step = () => {
        if (sid !== state.sessionId) {
          resolve();
          return;
        }
        if (remaining <= 0) {
          waitIfPaused(sid).then(resolve);
          return;
        }
        if (isGamePaused()) {
          waitIfPaused(sid).then(step);
          return;
        }
        const chunk = Math.min(remaining, 80);
        setTimeout(() => {
          if (sid !== state.sessionId) {
            resolve();
            return;
          }
          if (!isGamePaused()) {
            remaining -= chunk;
          }
          step();
        }, chunk);
      };
      step();
    });
  };

  const pause = (ms) => {
    const scale = (PACE_PROFILES[state.pace] && PACE_PROFILES[state.pace].scale) || 1.75;
    return pauseRaw(ms * scale);
  };

  const dom = {};

  function cacheDom() {
    const ids = [
      'fx-canvas', 'lobby-screen', 'table-screen',
      'hud-mode-badge', 'hud-turn-badge', 'hud-deck-count', 'hud-deck-btn', 'hud-round-badge',
      'boot-preloader', 'boot-preloader-bar', 'boot-preloader-text',
      'decree-badge', 'decree-badge-text', 'world-invert-banner',
      'balance-bar-wrap', 'balance-marker', 'balance-value-label', 'balance-world-tag',
      'btn-pace', 'btn-sound', 'btn-rules', 'btn-restart', 'btn-home',
      'audio-popover', 'btn-toggle-sfx', 'btn-toggle-bgm', 'bgm-volume-slider', 'bgm-volume-val',
      'opp-panel', 'opp-name', 'opp-role-tag', 'opp-hearts', 'opp-seals', 'opp-fate-orbs',
      'opp-status-badges', 'opp-hand', 'opp-secret-slot', 'opp-discard-zone', 'opp-discards', 'opp-discard-count',
      'self-panel', 'self-name', 'self-role-tag', 'self-hearts', 'self-seals', 'self-fate-orbs',
      'self-status-badges', 'self-hand', 'self-secret-slot', 'self-discard-zone', 'self-discards', 'self-discard-count',
      'fate-arts-dock', 'btn-art-scry', 'btn-art-transmute', 'btn-art-aegis',
      'deck-stack', 'deck-count-label', 'deck-visual',
      'stage-arena', 'stage-card-slot', 'stage-banner', 'stage-subtext', 'stage-action-pill', 'twin-harmony-overlay', 'twin-harmony-bar',
      'world-invert-shock',
      'action-hint-bar', 'action-hint-text', 'btn-play-selected', 'btn-flip-selected',
      'peasant-meter', 'peasant-meter-text',
      'modal-backdrop', 'modal-box', 'modal-title', 'modal-subtitle', 'modal-body', 'modal-footer',
      'btn-minimize-modal', 'modal-restore-pill', 'modal-restore-text',
      'rules-modal', 'btn-close-rules', 'rules-keyword-grid', 'rules-resonance-grid', 'rules-card-catalog',
      'btn-toggle-battle-log', 'battle-log-badge', 'battle-log-backdrop', 'battle-log-drawer', 'btn-close-battle-log', 'core-battle-list', 'battle-log-list',
      'fly-layer', 'lobby-stats',
      'portrait-orient-banner', 'portrait-orient-text', 'btn-orient-fullscreen', 'btn-orient-dismiss'
    ];
    ids.forEach((id) => {
      dom[id] = document.getElementById(id);
    });
  }

  function getViewerIndex() {
    return 0;
  }

  function getInvertedCardDisplayInfo(cardId) {
    if (!state.deepMode || !state.invertedWorld || !cardId) return null;
    let power = 11 - cardId;
    let bonusTip = '';
    if (state.decree && state.decree.id === 'shadow_veil' && cardId <= 4) {
      power += 1;
      bonusTip = '含暗影帷幕+1';
    }
    return { power, bonusTip };
  }

  function makeCardEl(cardOrId, options = {}) {
    const opts = { ...options };
    if (!opts.faceDown && opts.invertedPower === undefined && state.phase !== 'lobby') {
      const id = typeof cardOrId === 'number' ? cardOrId : (cardOrId && cardOrId.id);
      const inv = getInvertedCardDisplayInfo(id);
      if (inv) {
        opts.invertedPower = inv.power;
        opts.invertedBonusTip = inv.bonusTip;
      }
    }
    return createCardElement(cardOrId, opts);
  }

  function queueResourceFloat(pIdx, kind, text, tone = 'gain') {
    if (state.phase === 'lobby' || state.phase === 'setup') return;
    const viewerIdx = getViewerIndex();
    const isSelf = pIdx === viewerIdx;
    const anchor = kind === 'heart'
      ? (isSelf ? dom['self-hearts'] : dom['opp-hearts'])
      : (isSelf ? dom['self-fate-orbs'] : dom['opp-fate-orbs']);
    if (!anchor) return;

    const now = Date.now();
    const scheduledAt = Math.max(now, state.floatNextAt[pIdx] || 0);
    state.floatNextAt[pIdx] = scheduledAt + 250;
    const delay = Math.max(0, scheduledAt - now);
    const sid = state.sessionId;

    setTimeout(() => {
      if (sid !== state.sessionId || state.phase === 'lobby') return;
      const rect = anchor.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) return;
      const layer = dom['fly-layer'] || document.body;
      const pill = document.createElement('div');
      pill.className = `resource-float-pill tone-${tone} kind-${kind}`;
      pill.textContent = text;
      const x = Math.min(window.innerWidth - 76, Math.max(76, rect.left + rect.width / 2));
      const y = Math.max(46, rect.top - 4);
      pill.style.left = `${x}px`;
      pill.style.top = `${y}px`;
      layer.appendChild(pill);
      setTimeout(() => pill.remove(), 1250);
    }, delay);
  }

  function gainFate(player, amount, reason = '', tone = 'gain') {
    if (!player || amount <= 0 || player.fateLockTurns > 0) return 0;
    const before = player.fate;
    player.fate = Math.min(3, player.fate + amount);
    const gained = player.fate - before;
    if (gained > 0 && state.phase !== 'lobby' && state.phase !== 'setup') {
      AudioFX.playFateGain();
      VFX.fateSpark(
        player.id === getViewerIndex() ? dom['self-fate-orbs'] : dom['opp-fate-orbs'],
        dom['stage-card-slot'] || dom['stage-arena'],
        'gain'
      );
      if (reason) {
        queueResourceFloat(player.id, 'fate', `+${gained}◇ ${reason}`, tone);
      }
    }
    return gained;
  }

  function loseFate(player, amount, reason = '', { clearAll = false } = {}) {
    if (!player || player.fate <= 0) return 0;
    const lost = clearAll ? player.fate : Math.min(player.fate, Math.max(0, amount));
    if (lost <= 0) return 0;
    player.fate -= lost;
    if (state.phase !== 'lobby' && state.phase !== 'setup') {
      AudioFX.playFateSpend();
      VFX.fateSpark(
        player.id === getViewerIndex() ? dom['self-fate-orbs'] : dom['opp-fate-orbs'],
        dom['stage-card-slot'] || dom['stage-arena'],
        'spend'
      );
      if (reason) {
        queueResourceFloat(player.id, 'fate', `-${lost}◇ ${reason}`, 'loss');
      }
    }
    return lost;
  }

  function createEmptyRoundMetrics() {
    return {
      invertCount: 0,
      sanctuaryCount: 0,
      judgmentChainCount: 0,
      ladderCount: 0,
      twinCount: 0,
      heartReigniteCount: 0,
      echoCount: 0,
      secretRevealCount: 0,
      finisherLabel: ''
    };
  }

  function ensureRoundMetrics() {
    if (!state.roundMetrics) state.roundMetrics = createEmptyRoundMetrics();
    return state.roundMetrics;
  }

  let currentActionEvent = null;

  function beginActionEvent(turn, actorIdx, actorName, cardLabel, isReversed, tone = 'play') {
    currentActionEvent = {
      turn,
      actorIdx,
      actorName,
      cardLabel,
      isReversed: !!isReversed,
      tags: [],
      summaryParts: [],
      tone
    };
  }

  function appendActionEventDetail(summaryText = '', tagText = '', toneOverride = null) {
    if (!currentActionEvent) return;
    if (tagText && !currentActionEvent.tags.includes(tagText)) {
      currentActionEvent.tags.push(tagText);
    }
    if (summaryText && !currentActionEvent.summaryParts.includes(summaryText)) {
      currentActionEvent.summaryParts.push(summaryText);
    }
    if (toneOverride) currentActionEvent.tone = toneOverride;
  }

  function flushActionEvent() {
    if (!currentActionEvent) return;
    const ev = currentActionEvent;
    currentActionEvent = null;
    pushCoreEvent({
      turn: ev.turn,
      actorIdx: ev.actorIdx,
      actorName: ev.actorName,
      cardLabel: ev.cardLabel,
      isReversed: ev.isReversed,
      summary: ev.summaryParts.join('；') || '结算完成',
      tags: ev.tags.slice(0, 4),
      tone: ev.tone
    });
  }

  function pushCoreEvent({ turn, actorIdx = -1, actorName = '', cardLabel = '', isReversed = false, summary = '', tags = [], tone = 'system' }) {
    if (!state.coreEvents) state.coreEvents = [];
    state.coreEvents.push({
      turn: turn ?? state.turnNumber,
      actorIdx,
      actorName,
      cardLabel,
      isReversed: !!isReversed,
      summary,
      tags: Array.isArray(tags) ? tags : [],
      tone
    });
    if (state.coreEvents.length > 15) state.coreEvents.shift();
    renderCoreBattleEvents();
  }

  function renderCoreBattleEvents() {
    const listEl = dom['core-battle-list'];
    if (!listEl) return;
    listEl.innerHTML = '';
    if (!state.coreEvents || state.coreEvents.length === 0) {
      listEl.innerHTML = '<div class="battle-log-empty">暂无核心战况，出牌后自动记录</div>';
      return;
    }
    state.coreEvents.forEach((ev) => {
      const card = document.createElement('div');
      card.className = `core-event-card tone-${ev.tone || 'system'}`;

      const top = document.createElement('div');
      top.className = 'cec-top';

      const turnEl = document.createElement('span');
      turnEl.className = 'cec-turn';
      turnEl.textContent = ev.turn > 0 ? `T${ev.turn}` : '开局';
      top.appendChild(turnEl);

      if (ev.actorName) {
        const actorEl = document.createElement('span');
        actorEl.className = `cec-actor ${ev.actorIdx === 0 ? 'is-self' : ev.actorIdx === 1 ? 'is-opp' : ''}`;
        actorEl.textContent = ev.actorName;
        top.appendChild(actorEl);
      }

      if (ev.cardLabel) {
        const pill = document.createElement('span');
        pill.className = `cec-card-pill ${ev.isReversed ? 'is-rev' : 'is-up'}`;
        pill.textContent = ev.cardLabel;
        top.appendChild(pill);
      }
      card.appendChild(top);

      if (ev.summary) {
        const sumEl = document.createElement('div');
        sumEl.className = 'cec-summary';
        sumEl.textContent = ev.summary;
        card.appendChild(sumEl);
      }

      if (ev.tags && ev.tags.length > 0) {
        const tagsRow = document.createElement('div');
        tagsRow.className = 'cec-tags';
        ev.tags.forEach((t) => {
          const tagEl = document.createElement('span');
          tagEl.className = 'cec-tag';
          tagEl.textContent = t;
          tagsRow.appendChild(tagEl);
        });
        card.appendChild(tagsRow);
      }

      listEl.appendChild(card);
    });
    listEl.scrollTop = listEl.scrollHeight;
  }

  function renderBattleLog() {
    const listEl = dom['battle-log-list'];
    const badgeEl = dom['battle-log-badge'];
    if (badgeEl) {
      const showBadge = !state.battleLogOpen && state.unreadLogs > 0;
      badgeEl.textContent = state.unreadLogs > 99 ? '99+' : String(state.unreadLogs);
      badgeEl.classList.toggle('hidden', !showBadge);
    }
    if (!listEl) return;
    listEl.innerHTML = '';
    if (!state.logs || state.logs.length === 0) {
      listEl.innerHTML = '<div class="battle-log-empty">暂无战报，开局后自动按回合记录</div>';
      return;
    }
    state.logs.forEach((entry) => {
      const item = document.createElement('div');
      item.className = `log-item log-${entry.tone || 'system'}`;
      const turnBadge = document.createElement('span');
      turnBadge.className = 'log-turn';
      turnBadge.textContent = entry.turn > 0 ? `T${entry.turn}` : '开局';
      const msg = document.createElement('span');
      msg.className = 'log-msg';
      msg.textContent = entry.text;
      item.appendChild(turnBadge);
      item.appendChild(msg);
      listEl.appendChild(item);
    });
    listEl.scrollTop = listEl.scrollHeight;
  }

  function setBattleLogDrawerOpen(open) {
    state.battleLogOpen = !!open;
    if (dom['battle-log-backdrop']) {
      dom['battle-log-backdrop'].classList.toggle('hidden', !state.battleLogOpen);
    }
    if (dom['battle-log-drawer']) {
      dom['battle-log-drawer'].classList.toggle('open', state.battleLogOpen);
      dom['battle-log-drawer'].setAttribute('aria-hidden', state.battleLogOpen ? 'false' : 'true');
    }
    if (dom['btn-toggle-battle-log']) {
      dom['btn-toggle-battle-log'].classList.toggle('is-active', state.battleLogOpen);
      dom['btn-toggle-battle-log'].setAttribute('aria-expanded', state.battleLogOpen ? 'true' : 'false');
    }
    if (state.battleLogOpen) {
      state.unreadLogs = 0;
    }
    renderCoreBattleEvents();
    renderBattleLog();
  }

  function addLog(text, tone = 'system', turnOverride = null) {
    if (!text) return;
    const turn = turnOverride !== null ? turnOverride : state.turnNumber;
    state.logs.push({ turn, text, tone });
    if (state.logs.length > 140) state.logs.shift();
    if (!state.battleLogOpen && state.phase !== 'lobby') {
      state.unreadLogs++;
    }
    renderBattleLog();
  }

  function setBanner(mainText, subText = '', tone = 'gold', actionPillText = '') {
    dom['stage-banner'].textContent = mainText;
    dom['stage-banner'].dataset.tone = tone;
    if (typeof dom['stage-banner'].closest === 'function') {
      const wrap = dom['stage-banner'].closest('.stage-banner-wrap');
      if (wrap && wrap.dataset) wrap.dataset.tone = tone;
    }
    dom['stage-subtext'].innerHTML = formatKeywordText(subText);
    if (actionPillText) {
      dom['stage-action-pill'].textContent = actionPillText;
      dom['stage-action-pill'].classList.remove('hidden');
    } else {
      dom['stage-action-pill'].classList.add('hidden');
    }
  }

  function setHint(
    text,
    {
      showPlay = false,
      playLabel = '☀ 正位打出',
      showFlip = false,
      flipLabel = '🌑 逆位打出',
      flipDisabled = false,
      flipTitle = ''
    } = {}
  ) {
    dom['action-hint-text'].textContent = text;
    dom['btn-play-selected'].textContent = playLabel;
    dom['btn-play-selected'].classList.toggle('hidden', !showPlay);
    dom['btn-flip-selected'].textContent = flipLabel;
    dom['btn-flip-selected'].classList.toggle('hidden', !showFlip);
    dom['btn-flip-selected'].disabled = !!flipDisabled;
    dom['btn-flip-selected'].title = flipTitle || '直接以逆位形态打出当前选中的卡牌';
  }

  async function animateFlyCard(fromEl, toEl, cardOrNull, options = {}) {
    if (!fromEl || !toEl || state.reducedMotion) return;
    const scalePace = (PACE_PROFILES[state.pace] && PACE_PROFILES[state.pace].scale) || 1.75;
    const {
      duration = 460,
      faceDown = false,
      backVariant = 'normal',
      reversed = false,
      scale = 0.85,
      arc = -35,
      easing = 'cubic-bezier(0.22, 1, 0.36, 1)'
    } = options;
    const animDur = Math.round(duration * Math.min(1.5, Math.max(0.45, scalePace * 0.85)));
    const r1 = fromEl.getBoundingClientRect();
    const r2 = toEl.getBoundingClientRect();

    const ghost = cardOrNull && !faceDown
      ? createCardElement(cardOrNull, { size: 'small', reversed })
      : createCardElement(1, { size: 'small', faceDown: true, backVariant });

    ghost.classList.add('fly-card-ghost');
    const startX = r1.left + r1.width / 2;
    const startY = r1.top + r1.height / 2;
    const endX = r2.left + r2.width / 2;
    const endY = r2.top + r2.height / 2;

    ghost.style.left = `${startX}px`;
    ghost.style.top = `${startY}px`;
    ghost.style.transform = `translate(-50%, -50%) scale(${scale})`;
    dom['fly-layer'].appendChild(ghost);

    const midX = (startX + endX) / 2;
    const midY = (startY + endY) / 2 + arc;
    const anim = ghost.animate(
      [
        { left: `${startX}px`, top: `${startY}px`, transform: `translate(-50%, -50%) scale(${scale}) rotate(-6deg)`, opacity: 0.95 },
        { left: `${midX}px`, top: `${midY}px`, transform: `translate(-50%, -50%) scale(${scale * 1.12}) rotate(4deg)`, opacity: 1, offset: 0.5 },
        { left: `${endX}px`, top: `${endY}px`, transform: `translate(-50%, -50%) scale(1) rotate(0deg)`, opacity: 1 }
      ],
      { duration: animDur, easing, fill: 'forwards' }
    );
    await anim.finished.catch(() => {});
    ghost.remove();
  }

  /**
   * 4.0 核心：驱动命运天平（-4 深渊颠倒世界 ↔ +4 圣光白昼圣域；回升至 0 自动退出颠倒世界）
   */
  async function shiftBalance(delta, actorIdx, reason, sid) {
    if (!state.deepMode || delta === 0) return;
    state.balance = Math.max(-4, Math.min(4, state.balance + delta));
    renderTable();

    if (reason) {
      addLog(reason, delta < 0 ? 'sage' : 'angel');
    }

    // 深渊极值 (-4)：触发「🌑 颠倒世界」或「🌑 深渊激荡（每人每局限 2 次）」
    if (delta < 0 && state.balance <= -4) {
      state.balance = -4;
      Particles.burstAtElement(dom['balance-bar-wrap'], '#d86eff', 52);

      if (!state.invertedWorld) {
        state.invertedWorld = true;
        ensureRoundMetrics().invertCount++;
        appendActionEventDetail('天平-4 触发【颠倒世界】', '🌑 天平临界', 'abyss');
        AudioFX.playWorldInvert();
        VFX.worldInvert();
        addLog('🌑 深渊极盛！【颠倒世界】降临——全牌桌点数大小反转（推回 0 点或暴君诏令可还原）！', 'danger');
        renderTable();
        triggerWorldInvertEffect(true);
        await showDramaticToast(
          '🌑 深渊极盛 · 颠倒世界降临！',
          '天地倒悬！1号市民(10战力)称王，天平回升至 0 或暴君诏令可自动净化还原！',
          'abyss',
          1850
        );
      } else if (actorIdx >= 0 && state.players[actorIdx]) {
        AudioFX.playBalanceShift(state.balance);
        const actP = state.players[actorIdx];
        const maxSurge = 2;
        if ((actP.abyssSurgeCount || 0) >= maxSurge) {
          const capMsg = `${actP.name} 本局「深渊激荡」已达 ${maxSurge}/${maxSurge} 次上限，无法继续获取额外筹码！`;
          addLog(`🌑 深渊激荡 (2/2)：${capMsg}`, 'system');
          renderTable();
          await showDramaticToast('🌑 深渊激荡 2/2（已达上限）', capMsg, 'abyss', 1250);
        } else if (actP.fateLockTurns > 0) {
          const lockMsg = `${actP.name} 受皇权禁筹制裁未能获取筹码（未消耗深渊激荡次数，剩余 ${maxSurge - (actP.abyssSurgeCount || 0)} 次）！`;
          addLog(`🌑 深渊共鸣：${lockMsg}`, 'sage');
          renderTable();
          await showDramaticToast('🌑 深渊共鸣 · 禁筹阻断', lockMsg, 'abyss', 1250);
        } else {
          actP.abyssSurgeCount = (actP.abyssSurgeCount || 0) + 1;
          const used = actP.abyssSurgeCount;
          const remain = maxSurge - used;
          const surgeTag = `深渊激荡 ${used}/${maxSurge}`;
          gainFate(actP, 1, surgeTag, 'abyss');
          const resMsg = `${actP.name} 触发「${surgeTag}」，额外凝聚 +1◇ 筹码（本局剩余 ${remain} 次）！`;
          addLog(`🌑 ${resMsg}`, 'sage');
          renderTable();
          await showDramaticToast(`🌑 ${surgeTag}`, resMsg, 'abyss', 1300);
        }
      }
      if (sid !== state.sessionId) return;
    } else if (delta > 0 && state.invertedWorld && state.balance >= 0 && state.balance < 4) {
      // 天平回升至 0（含以上）：自动净化颠倒世界恢复正常世界
      state.invertedWorld = false;
      AudioFX.playSanctuary();
      VFX.sanctuary();
      Particles.burstAtElement(dom['balance-bar-wrap'], '#fff0a8', 42);
      const balStr = state.balance > 0 ? `+${state.balance}` : `${state.balance}`;
      addLog(`☀ 天平回升至 ${balStr}！颠倒世界自动净化，恢复正常世界（大点为尊）！`, 'angel');
      renderTable();
      triggerWorldInvertEffect(false);
      await showDramaticToast(
        '☀ 天平归衡 · 颠倒世界解除！',
        `命运天平回升至 ${balStr}，牌桌已自动净化恢复正常世界（大点为尊）！`,
        'angel',
        1650
      );
      if (sid !== state.sessionId) return;
    } else if (delta > 0 && state.balance >= 4) {
      // 圣光极值 (+4)：触发「☀ 白昼圣域」！推动者回复 1 颗圣心（上限 2）；仅当圣心已满 2 颗时改为获得 +1✧ 筹码，净化恢复正常并重置天平回 0
      state.balance = 0;
      ensureRoundMetrics().sanctuaryCount++;
      appendActionEventDetail('天平+4 触发【白昼圣域】', '☀ 天平临界', 'angel');
      AudioFX.playSanctuary();
      if (BGM.triggerSanctuaryPulse) BGM.triggerSanctuaryPulse();
      VFX.sanctuary();
      Particles.burstAtElement(dom['balance-bar-wrap'], '#fff0a8', 52);

      const wasInverted = state.invertedWorld;
      state.invertedWorld = false;
      let boonText = '';
      if (actorIdx >= 0 && state.players[actorIdx]) {
        const p = state.players[actorIdx];
        p.maxHearts = Math.min(2, p.maxHearts);
        const beforeHearts = p.hearts;
        if (beforeHearts < p.maxHearts) {
          p.hearts = Math.min(p.maxHearts, beforeHearts + 1);
          queueResourceFloat(p.id, 'heart', '+1❤ 白昼圣域', 'angel');
          boonText = `${p.name} 沐浴圣光，回复 1 颗圣心（当前 ${p.hearts}/${p.maxHearts} ❤）！`;
        } else {
          let fateText = '！';
          if (state.enableArcanaArts) {
            if (p.fateLockTurns > 0) {
              fateText = '，因皇权禁筹制裁未能获取筹码！';
            } else {
              const gained = gainFate(p, 1, '白昼圣域', 'angel');
              fateText = gained > 0 ? '，改为凝聚 +1✧ 筹码！' : '（筹码已满 3✧）！';
            }
          }
          boonText = `${p.name} 圣心已满（${p.hearts}/${p.maxHearts} ❤）${fateText}`;
        }
      }
      const purifyText = wasInverted ? '颠倒世界已被圣光净化恢复正常，天平重置回 0！' : '白昼圣光普照牌桌，天平重置回 0！';
      addLog(`☀ 圣光极盛！【白昼圣域】降临——${purifyText} ${boonText}`, 'angel');
      renderTable();
      if (wasInverted) triggerWorldInvertEffect(false);
      await showDramaticToast('☀ 圣光极盛 · 白昼圣域！', `${purifyText} ${boonText}`, 'angel', 1750);
      if (sid !== state.sessionId) return;
    } else {
      AudioFX.playBalanceShift(state.balance);
    }
  }

  let audioPopoverOpen = false;

  function isDeciderMatchRound() {
    return !!(
      state.phase !== 'lobby' &&
      !state.isTutorial &&
      state.targetSeals > 1 &&
      state.match &&
      state.match.roundNumber >= 3 &&
      state.match.seals[0] === 1 &&
      state.match.seals[1] === 1
    );
  }

  function syncBgmState() {
    if (!BGM || typeof BGM.setBattleState !== 'function') return;
    const inMatch = state.phase !== 'lobby';
    const p0 = state.players && state.players[0];
    const p1 = state.players && state.players[1];
    const doubleLowHeart = !!(inMatch && state.deepMode && p0 && p1 && p0.hearts === 1 && p1.hearts === 1);
    BGM.setBattleState({
      inMatch,
      invertedWorld: !!(inMatch && state.deepMode && state.invertedWorld),
      doubleLowHeart,
      deciderRound: isDeciderMatchRound()
    });
  }

  function setAudioPopoverOpen(open) {
    audioPopoverOpen = !!open;
    const pop = dom['audio-popover'];
    const btn = dom['btn-sound'];
    if (pop) {
      pop.classList.toggle('hidden', !audioPopoverOpen);
      if (audioPopoverOpen && btn && typeof btn.getBoundingClientRect === 'function') {
        const rect = btn.getBoundingClientRect();
        const winW = typeof window !== 'undefined' ? window.innerWidth : 800;
        const winH = typeof window !== 'undefined' ? window.innerHeight : 400;
        const popW = pop.offsetWidth || 224;
        const top = Math.min(winH - 130, Math.max(8, rect.bottom + 6));
        const right = Math.max(8, Math.min(winW - popW - 8, winW - rect.right));
        pop.style.top = `${Math.round(top)}px`;
        pop.style.right = `${Math.round(right)}px`;
      }
    }
    if (btn) {
      btn.classList.toggle('is-active', audioPopoverOpen);
      btn.setAttribute('aria-expanded', audioPopoverOpen ? 'true' : 'false');
    }
  }

  function syncSoundUI() {
    const sfxOn = AudioFX.isEnabled ? AudioFX.isEnabled() : true;
    const bgmOn = BGM.isEnabled ? BGM.isEnabled() : true;
    const bgmVol = BGM.getVolume ? BGM.getVolume() : 0.32;
    const allMuted = !sfxOn && !bgmOn;

    if (dom['btn-sound']) {
      const icon = allMuted ? '🔇' : (sfxOn ? '🔊' : '🎵');
      const label = allMuted ? ' 静音' : ' 音频';
      dom['btn-sound'].innerHTML = `${icon}<span class="hud-btn-label">${label}</span>`;
      dom['btn-sound'].classList.toggle('is-muted', allMuted);
      dom['btn-sound'].title = allMuted
        ? '音效与背景音乐均已关闭，点击展开音频设置'
        : '点击展开音频设置（SFX 音效 / BGM 背景音乐与音量）';
    }
    if (dom['btn-toggle-sfx']) {
      dom['btn-toggle-sfx'].textContent = sfxOn ? '开启' : '关闭';
      dom['btn-toggle-sfx'].classList.toggle('is-on', sfxOn);
    }
    if (dom['btn-toggle-bgm']) {
      dom['btn-toggle-bgm'].textContent = bgmOn ? '开启' : '关闭';
      dom['btn-toggle-bgm'].classList.toggle('is-on', bgmOn);
    }
    if (dom['bgm-volume-slider']) {
      dom['bgm-volume-slider'].value = String(Math.round(bgmVol * 100));
    }
    if (dom['bgm-volume-val']) {
      dom['bgm-volume-val'].textContent = `${Math.round(bgmVol * 100)}%`;
    }
  }

  function syncMotionUI() {
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.toggle('is-reduced-motion', !!state.reducedMotion);
    }
    if (VFX && typeof VFX.setReducedMotion === 'function') {
      VFX.setReducedMotion(state.reducedMotion);
    }
    if (Particles && typeof Particles.setTheme === 'function') {
      Particles.setTheme({
        balance: state.balance,
        invertedWorld: state.invertedWorld,
        reducedMotion: state.reducedMotion
      });
    }
  }

  function triggerWorldInvertEffect(enteringInverted) {
    if (state.reducedMotion || !dom['table-screen']) return;
    const screen = dom['table-screen'];
    if (enteringInverted) {
      screen.classList.remove('is-entering-inverted');
      void screen.offsetWidth;
      screen.classList.add('is-entering-inverted');
      setTimeout(() => screen.classList.remove('is-entering-inverted'), 600);
    }
    const animClass = enteringInverted ? 'is-power-flipping' : 'is-power-flipping-back';
    const cards = screen.querySelectorAll('.arcana-card:not(.is-facedown):not(.is-abyss-secret)');
    cards.forEach((cardEl, idx) => {
      const delay = idx * 60;
      setTimeout(() => {
        cardEl.classList.remove('is-power-flipping', 'is-power-flipping-back');
        void cardEl.offsetWidth;
        cardEl.classList.add(animClass);
        const inner = cardEl.querySelector && cardEl.querySelector('.card-inner');
        if (inner && typeof inner.animate === 'function') {
          inner.animate(
            [
              { transform: 'rotateX(0deg) scale(1)' },
              { transform: 'rotateX(180deg) scale(1.06)', offset: 0.45 },
              { transform: 'rotateX(360deg) scale(1)' }
            ],
            { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          );
        }
      }, delay);
    });
    const totalDelay = Math.max(0, cards.length - 1) * 60 + 640;
    setTimeout(() => {
      cards.forEach((cardEl) => cardEl.classList.remove('is-power-flipping', 'is-power-flipping-back'));
    }, totalDelay);
  }

  function renderBalanceScale() {
    if (!state.deepMode) {
      dom['balance-bar-wrap'].classList.add('hidden');
      dom['table-screen'].classList.remove('is-inverted-world');
      dom['table-screen'].style.setProperty('--bal-holy', '0');
      dom['table-screen'].style.setProperty('--bal-abyss', '0');
      dom['table-screen'].dataset.balance = '0';
      dom['table-screen'].dataset.balanceSide = 'neutral';
      dom['world-invert-banner'].classList.add('hidden');
      return;
    }
    dom['balance-bar-wrap'].classList.remove('hidden');
    dom['table-screen'].classList.toggle('is-inverted-world', state.invertedWorld);
    dom['world-invert-banner'].classList.toggle('hidden', !state.invertedWorld);

    const holyRatio = (Math.max(0, state.balance) / 4).toFixed(3);
    const abyssRatio = (Math.max(0, -state.balance) / 4).toFixed(3);
    dom['table-screen'].style.setProperty('--bal-holy', holyRatio);
    dom['table-screen'].style.setProperty('--bal-abyss', abyssRatio);
    dom['table-screen'].dataset.balance = String(state.balance);
    dom['table-screen'].dataset.balanceSide = state.balance > 0 ? 'holy' : state.balance < 0 ? 'abyss' : 'neutral';

    if (Particles && typeof Particles.setTheme === 'function') {
      Particles.setTheme({
        balance: state.balance,
        invertedWorld: state.invertedWorld,
        reducedMotion: state.reducedMotion
      });
    }

    // -4 -> 0%, 0 -> 50%, +4 -> 100%
    const pct = ((state.balance + 4) / 8) * 100;
    dom['balance-marker'].style.left = `${pct}%`;
    dom['balance-marker'].dataset.side = state.balance < 0 ? 'abyss' : state.balance > 0 ? 'holy' : 'neutral';

    const sign = state.balance > 0 ? `+${state.balance}` : `${state.balance}`;
    dom['balance-value-label'].textContent = `命运天平 ${sign}`;
    dom['balance-world-tag'].textContent = state.invertedWorld ? '🌑 颠倒世界（小点称王）' : '☀ 正常世界（大点为尊）';
    dom['balance-world-tag'].classList.toggle('is-inverted', state.invertedWorld);
  }

  function renderHearts(container, hearts, maxHearts) {
    container.innerHTML = '';
    if (!state.deepMode) { container.classList.add('hidden'); return; }
    container.classList.remove('hidden');
    for (let i = 0; i < maxHearts; i++) {
      const h = document.createElement('span');
      h.className = `heart-pip ${i < hearts ? 'is-alive' : 'is-broken'}`;
      h.textContent = i < hearts ? '❤' : '♡';
      h.title = `圣殿圣心：${hearts} / ${maxHearts}`;
      container.appendChild(h);
    }
  }

  function getRoundLabel(roundNumber = state.match.roundNumber) {
    if (state.targetSeals <= 1) return '单局决胜';
    if (roundNumber === 1) return '上半场';
    if (roundNumber === 2) return '下半场';
    if (roundNumber === 3) return '决胜场';
    return '加时决胜';
  }

  function renderSeals(container, current, target) {
    container.innerHTML = '';
    if (target <= 1) { container.classList.add('hidden'); return; }
    container.classList.remove('hidden');
    for (let i = 0; i < target; i++) {
      const pip = document.createElement('span');
      pip.className = `seal-gem ${i < current ? 'is-lit' : ''}`;
      pip.textContent = i < current ? '✦' : '◇';
      container.appendChild(pip);
    }
  }

  function renderFateOrbs(container, fateCount) {
    container.innerHTML = '';
    if (!state.enableArcanaArts) { container.classList.add('hidden'); return; }
    container.classList.remove('hidden');
    for (let i = 0; i < 3; i++) {
      const orb = document.createElement('span');
      orb.className = `fate-orb ${i < fateCount ? 'is-charged' : ''}`;
      orb.title = `星辰筹码：${fateCount} / 3`;
      container.appendChild(orb);
    }
  }

  function renderTable() {
    if (state.phase === 'lobby') return;

    syncBgmState();

    const viewerIdx = getViewerIndex();
    const oppIdx = 1 - viewerIdx;
    const viewer = state.players[viewerIdx];
    const opp = state.players[oppIdx];
    const peasantCount = state.getPublicPeasantCount();
    const isEnded = state.phase === 'gameover' || state.phase === 'round_over';
    const hideSecretInSetup = false;

    renderBalanceScale();

    const modeNames = { 'ai-normal': '旅人学者', 'ai-master': '大师算牌师' };
    dom['hud-mode-badge'].textContent = state.isTutorial ? '实战教学' : (modeNames[state.mode] || '大师算牌师');
    const isDecider = isDeciderMatchRound();
    dom['hud-round-badge'].textContent = state.isTutorial
      ? '新手教学 · 4回合'
      : (isDecider ? '1:1 决胜局 · FINAL SEAL' : (state.targetSeals > 1 ? `${getRoundLabel()} · 双印对决` : '单局决胜'));
    if (dom['hud-round-badge'].dataset) {
      dom['hud-round-badge'].dataset.decider = isDecider ? '1' : '0';
    }
    dom['hud-turn-badge'].textContent = state.turnNumber > 0 ? `T${state.turnNumber} · ${state.players[state.activePlayer].name}` : '开局仪典';
    dom['hud-deck-count'].textContent = `${state.deck.length}`;

    const paceCfg = PACE_PROFILES[state.pace];
    dom['btn-pace'].textContent = `${paceCfg.icon} ${paceCfg.label}`;

    if (state.deepMode && state.decree) {
      dom['decree-badge'].classList.remove('hidden');
      dom['decree-badge-text'].textContent = `${state.decree.icon} ${state.decree.name}`;
      dom['decree-badge'].title = `本局天象法则【${state.decree.name}】：${state.decree.detailDesc}`;
    } else {
      dom['decree-badge'].classList.add('hidden');
    }

    if (peasantCount >= 1) {
      dom['peasant-meter'].classList.add('awakened');
      dom['peasant-meter-text'].textContent = '1号市民觉醒';
    } else {
      dom['peasant-meter'].classList.remove('awakened');
      dom['peasant-meter-text'].textContent = '1号市民:0/2';
    }

    dom['self-panel'].classList.toggle('is-active-turn', state.activePlayer === viewerIdx && !isEnded);
    dom['opp-panel'].classList.toggle('is-active-turn', state.activePlayer === oppIdx && !isEnded);
    if (dom['table-screen'] && dom['table-screen'].dataset) {
      dom['table-screen'].dataset.selfLowHeart = (!isEnded && state.deepMode && viewer.hearts === 1) ? '1' : '0';
      dom['table-screen'].dataset.oppLowHeart = (!isEnded && state.deepMode && opp.hearts === 1) ? '1' : '0';
    }

    dom['self-name'].textContent = viewer.name;
    dom['self-role-tag'].textContent = state.firstPlayer === viewerIdx ? '先手' : '后手';
    dom['opp-name'].textContent = opp.name;
    dom['opp-role-tag'].textContent = state.firstPlayer === oppIdx ? '先手' : '后手';

    renderHearts(dom['self-hearts'], viewer.hearts, viewer.maxHearts);
    renderHearts(dom['opp-hearts'], opp.hearts, opp.maxHearts);
    renderSeals(dom['self-seals'], state.match.seals[viewerIdx], state.targetSeals);
    renderSeals(dom['opp-seals'], state.match.seals[oppIdx], state.targetSeals);
    renderFateOrbs(dom['self-fate-orbs'], viewer.fate);
    renderFateOrbs(dom['opp-fate-orbs'], opp.fate);

    renderStatusBadges(dom['self-status-badges'], viewer);
    renderStatusBadges(dom['opp-status-badges'], opp);

    // 牌库叠层
    dom['deck-count-label'].textContent = `${state.deck.length}`;
    const layers = Math.min(6, Math.ceil(state.deck.length / 3));
    dom['deck-visual'].innerHTML = '';
    if (state.deck.length === 0) {
      dom['deck-visual'].innerHTML = `<div class="deck-empty-slot"><span>牌库已空</span></div>`;
    } else {
      for (let i = 0; i < layers; i++) {
        const layer = document.createElement('div');
        layer.className = 'deck-layer';
        layer.style.transform = `translate(${-i * 1.5}px, ${-i * 2.2}px)`;
        if (i === layers - 1) layer.innerHTML = getCardBackSVG('normal');
        dom['deck-visual'].appendChild(layer);
      }
    }

    // 对手手牌
    dom['opp-hand'].innerHTML = '';
    opp.hand.forEach((c) => {
      const isKnown = !isEnded && !hideSecretInSetup && viewer.knownOppCardUid === c.uid;
      const uncertainCard = !isEnded && !hideSecretInSetup && !isKnown && viewer.uncertainOppCard && viewer.uncertainOppCard.trackedUid === c.uid
        ? viewer.uncertainOppCard
        : null;
      const hasTier = !isEnded && !hideSecretInSetup && !isKnown && !uncertainCard && viewer.knownOppTier && viewer.knownOppTier.uid === c.uid;
      const uncertainTier = !isEnded && !hideSecretInSetup && !isKnown && !uncertainCard && !hasTier && viewer.uncertainOppTier && viewer.uncertainOppTier.trackedUid === c.uid
        ? viewer.uncertainOppTier
        : null;
      const cardEl = isEnded
        ? makeCardEl(c, { size: 'small', faceDown: false })
        : createCardElement(c, { size: 'small', faceDown: true });
      if (isKnown) {
        const intelPill = document.createElement('div');
        intelPill.className = 'opp-intel-pill';
        intelPill.innerHTML = `👁 ${c.id}·${CARD_DEFS[c.id].name}`;
        cardEl.appendChild(intelPill);
      } else if (uncertainCard) {
        const intelPill = document.createElement('div');
        intelPill.className = 'opp-intel-pill is-uncertain';
        intelPill.innerHTML = `👁 ${uncertainCard.cardId}·${CARD_DEFS[uncertainCard.cardId].name}?`;
        intelPill.title = '对手曾发动「深渊窃约」，此底牌可能已被秘密调包（待确认）';
        cardEl.appendChild(intelPill);
      } else if (hasTier) {
        const tierPill = document.createElement('div');
        tierPill.className = 'opp-intel-pill is-tier';
        tierPill.textContent = viewer.knownOppTier.isHigh ? '🔍 高阶 (6~10)' : '🔍 低阶 (1~5)';
        cardEl.appendChild(tierPill);
      } else if (uncertainTier) {
        const tierPill = document.createElement('div');
        tierPill.className = 'opp-intel-pill is-tier is-uncertain';
        tierPill.textContent = uncertainTier.isHigh ? '🔍 高阶 (6~10)?' : '🔍 低阶 (1~5)?';
        tierPill.title = '对手曾发动「深渊窃约」，原阶位情报待确认';
        cardEl.appendChild(tierPill);
      }
      dom['opp-hand'].appendChild(cardEl);
    });

    renderSecretSlot(dom['opp-secret-slot'], opp, false, isEnded);

    // 玩家手牌与操作逻辑
    dom['self-hand'].innerHTML = '';
    const canInteract =
      state.phase === 'awaiting_play' &&
      !state.busy &&
      state.activePlayer === viewerIdx &&
      !viewer.isAI;

    renderFateArtsDock(viewer, canInteract);

    const isPlagueLockedTurn = !!(canInteract && viewer.plagueLockActive);

    // 深渊密仪模式下 3·逆（剧毒）为盖牌暗毒，绝不在手牌界面提前加锁或泄露提示
    const cursedForcedUid = null;

    viewer.hand.forEach((c, idx) => {
      const isSelected = state.selectedCardIndex === idx;
      const canRevAngel = canUseReversedAngel(viewer);
      const canRevEmperor = canUseReversedEmperor(viewer);
      if (
        (c.id === 10 && !canRevAngel && state.cardFlipState[c.uid]) ||
        (c.id === 9 && !canRevEmperor && state.cardFlipState[c.uid]) ||
        (isPlagueLockedTurn && state.cardFlipState[c.uid])
      ) {
        state.cardFlipState[c.uid] = false;
      }
      const isRevPreview = !isPlagueLockedTurn && state.deepMode && !!(CARD_DEFS[c.id].reversed && state.cardFlipState[c.uid]);
      const isAngelUpright = c.id === 10 && !isRevPreview;
      const isUprightMaidCleanser = !!(cursedForcedUid && c.id === 4 && !isRevPreview);
      const isReversedMaidBlockedByCurse = !!(cursedForcedUid && c.uid !== cursedForcedUid && c.id === 4 && isRevPreview);
      const isLockedByCurse = !!(cursedForcedUid && c.uid !== cursedForcedUid && !isUprightMaidCleanser);
      const isCursedTarget = !!(cursedForcedUid && c.uid === cursedForcedUid);
      const canSelectCard = canInteract && (!isLockedByCurse || c.id === 4) && (c.id !== 10 || state.deepMode);
      const cardPlayable = canInteract && !isLockedByCurse && !isAngelUpright && (c.id !== 10 || (canRevAngel && !isPlagueLockedTurn));

      const cardEl = makeCardEl(c, {
        size: 'normal',
        interactive: canSelectCard,
        peasantAwakened: peasantCount >= 1,
        reversed: isRevPreview,
        disabled: !canSelectCard,
        faceDown: hideSecretInSetup
      });

      const cDef = CARD_DEFS[c.id];
      cardEl.title = isRevPreview && cDef.reversed
        ? `🌑 逆位 · ${cDef.reversed.name}：${cDef.reversed.shortDesc}`
        : `☀ 正位 · ${cDef.skillName}：${cDef.shortDesc}`;

      if (isSelected) cardEl.classList.add('is-selected');
      if (isCursedTarget) cardEl.classList.add('is-cursed-must');
      if (isLockedByCurse && !isReversedMaidBlockedByCurse) cardEl.classList.add('is-curse-blocked');

      if (isAngelUpright && !hideSecretInSetup) {
        cardEl.classList.add('is-angel-locked');
        const lockTag = document.createElement('div');
        lockTag.className = `card-angel-lock ${state.deepMode && canSelectCard ? 'is-left-pin' : ''}`;
        lockTag.textContent = state.deepMode
          ? (isPlagueLockedTurn
            ? '☠ 灾厄侵蚀禁逆位 (+1)'
            : (canUseReversedAngel(viewer) ? '✦ 正位禁出 (+1圣光)' : '✦ 需天平≤-1且2✧ (+1)'))
          : '✦ 圣印 · 不可打出';
        cardEl.appendChild(lockTag);
      } else if (isCursedTarget && !hideSecretInSetup) {
        const curseTag = document.createElement('div');
        curseTag.className = 'card-curse-tag';
        curseTag.textContent = '☠ 剧毒诅咒 · 必须打出';
        cardEl.appendChild(curseTag);
      } else if (isUprightMaidCleanser && !hideSecretInSetup) {
        const cleanseTag = document.createElement('div');
        cleanseTag.className = 'card-cleanse-tag';
        cleanseTag.textContent = '🛡 可正位解毒';
        cardEl.appendChild(cleanseTag);
      } else if (isReversedMaidBlockedByCurse && !hideSecretInSetup) {
        const lockTag = document.createElement('div');
        lockTag.className = 'card-curse-lock';
        lockTag.textContent = '须切正位解毒';
        cardEl.appendChild(lockTag);
      } else if (isLockedByCurse && !hideSecretInSetup) {
        const lockTag = document.createElement('div');
        lockTag.className = 'card-curse-lock';
        lockTag.textContent = '须先打出剧毒牌';
        cardEl.appendChild(lockTag);
      }

      // 4.0 卡面上方左右角操作按钮：左上方技能详情 + 右上方正/逆位切换
      if (canInteract && !hideSecretInSetup) {
        const infoCorner = document.createElement('button');
        infoCorner.type = 'button';
        infoCorner.className = 'card-info-btn';
        infoCorner.textContent = '📖 技能';
        infoCorner.title = '查看正位 / 逆位完整技能描述';
        infoCorner.addEventListener('click', (e) => {
          e.stopPropagation();
          AudioFX.click();
          showCardPreviewModal(c.id, '卡牌技能详情');
        });
        cardEl.appendChild(infoCorner);

        if (canSelectCard && state.deepMode && CARD_DEFS[c.id].reversed) {
          const flipCorner = document.createElement('button');
          flipCorner.type = 'button';
          const empLocked = c.id === 9 && !isRevPreview && !canRevEmperor;
          const plagueRevLocked = isPlagueLockedTurn;
          const revBtnDisabled = plagueRevLocked || empLocked;
          flipCorner.className = `card-flip-btn ${isRevPreview ? 'is-rev' : ''}${revBtnDisabled ? ' is-locked' : ''}`;
          flipCorner.textContent = isRevPreview ? '☀ 正' : '🌑 逆';
          flipCorner.disabled = revBtnDisabled;
          if (plagueRevLocked) {
            flipCorner.title = getPlagueReversedBlockedMsg();
          } else if (empLocked) {
            flipCorner.title = getReversedEmperorBlockedMsg();
          } else {
            flipCorner.title = isRevPreview
              ? '点击切回正位（10号正位不可打，其它牌天平 +1）'
              : (c.id === 10
                ? (canRevAngel ? '点击切换为【堕天圣裁】（天平 -2）' : '发动【堕天圣裁】须满足：命运天平 ≤ -1 且持有 ≥ 2✧')
                : (c.id === 9
                  ? '点击切换为【暴君诏令】（消耗 1✧，必定翻转世界）'
                  : (c.id === 1
                    ? '点击切换为【暴民起义】（天平 -2）'
                    : '点击切换为逆位异变效果（天平 -1）')));
          }
          flipCorner.addEventListener('click', (e) => {
            e.stopPropagation();
            if (revBtnDisabled) {
              AudioFX.blocked();
              setHint(plagueRevLocked ? getPlagueReversedBlockedMsg() : getReversedEmperorBlockedMsg());
              return;
            }
            toggleCardFlip(c.uid, idx, viewer);
          });
          cardEl.appendChild(flipCorner);
        }
      }

      // 秘仪共鸣预提示（注：暗藏双通缉令对被通缉方完全保密，手牌不展示警告标记）
      const resonance = state.deepMode && cardPlayable ? detectResonance(viewer.lastPlayedId, c.id, viewer.lastPlayedReversed) : null;
      if (resonance) {
        const resTag = document.createElement('div');
        resTag.className = 'card-resonance-tag';
        resTag.textContent = `${resonance.icon} ${resonance.name}`;
        resTag.title = resonance.desc;
        cardEl.appendChild(resTag);
      }

      if (canInteract && isLockedByCurse) {
        cardEl.addEventListener('click', () => {
          AudioFX.blocked();
          setHint('☠ 剧毒诅咒生效中：你本回合必须打出被诅咒的那张手牌！');
        });
      } else if (canSelectCard) {
        cardEl.addEventListener('mouseenter', () => AudioFX.hover());
        cardEl.addEventListener('click', () => {
          if (state.isTutorial && window.ArcanaTutorial && state.selectedCardIndex !== idx && !window.ArcanaTutorial.canSelectHandCard(idx, c)) {
            AudioFX.blocked();
            window.ArcanaTutorial.nudgeInvalidAction();
            return;
          }
          if (state.selectedCardIndex === idx) {
            AudioFX.playCardSelect();
            VFX.vibrate('light');
            confirmAndPlayCard(viewerIdx, idx);
          } else {
            clearPendingConfirm();
            AudioFX.playCardSelect();
            VFX.vibrate('light');
            state.selectedCardIndex = idx;
            renderTable();
            updateSelectionHint(viewer, idx);
          }
        });
      }

      dom['self-hand'].appendChild(cardEl);
    });

    renderSecretSlot(dom['self-secret-slot'], viewer, true, isEnded);
    renderDiscardPile(dom['opp-discards'], dom['opp-discard-count'], opp.discards, '对手弃牌区');
    renderDiscardPile(dom['self-discards'], dom['self-discard-count'], viewer.discards, '我方弃牌区');
    applyPendingConfirmVisuals();
    if (state.isTutorial && window.ArcanaTutorial) {
      window.ArcanaTutorial.onTableRendered();
    }
  }

  function formatSecretSlotDetail(secretData) {
    if (!secretData || !secretData.card) return { head: '深渊密仪', body: '' };
    const sDef = CARD_DEFS[secretData.card.id];
    let body = '';
    if (secretData.kind === 'bounty') {
      const targets = (secretData.bountyIds || []).map((id) => `#${id} ${CARD_DEFS[id].name}`).join(' / ');
      body = `秘密通缉：<strong>${targets}</strong>。对手下回合打出任一编号即翻牌碎心（若受圣盾保护则由圣盾抵挡）；期满未触发则移入弃牌堆。`;
    } else if (secretData.kind === 'poison') {
      body = '剧毒诅咒：已暗中染毒对手原手牌。对手下回合打出该牌（非正位4·修女）将翻牌失 1✧ 且跳过 +1✧（受圣盾保护则由圣盾抵挡）。';
    } else if (secretData.kind === 'thorns') {
      body = '荆棘反甲：待命中。敌非【破防】指向你时翻牌扣 1✧ 亮牌；若为直接进攻牌（2/6/9正、10逆）且未使你碎心，再反噬碎敌 1 心。';
    }
    return {
      head: `#${sDef.id}·逆 ${sDef.reversed.name}`,
      body
    };
  }

  function renderSecretSlot(slotEl, owner, isSelf, isEnded) {
    if (!slotEl) return;
    slotEl.innerHTML = '';
    slotEl.classList.remove('is-empty', 'has-secret', 'is-peek-open', 'is-revealing');
    if (!owner || !owner.secretSlot) {
      slotEl.classList.add('is-empty');
      slotEl.title = isSelf
        ? '己方深渊密仪槽：打出逆位 2/3/4 时暗置至此，悬浮可查真身'
        : '对手深渊密仪槽：盖置逆位 2/3/4 号密仪';
      return;
    }

    const secret = owner.secretSlot;
    slotEl.classList.add('has-secret');

    if (isEnded) {
      const revealed = makeCardEl(secret.card, { size: 'small', reversed: true });
      slotEl.appendChild(revealed);
      const tag = document.createElement('div');
      tag.className = 'secret-slot-tag';
      tag.textContent = '已公开';
      slotEl.appendChild(tag);
      return;
    }

    // 纯盲态背牌（对手视角 DOM 不含任何真实牌号/文本/属性）
    const backCard = createSecretBackElement('small');
    slotEl.appendChild(backCard);

    const tag = document.createElement('div');
    tag.className = 'secret-slot-tag';
    tag.textContent = isSelf ? '👁 己方密仪' : '🌑 深渊密仪';
    slotEl.appendChild(tag);

    if (!isSelf) {
      slotEl.title = '对手盖置的暗紫色深渊密仪（真身未知：可能为 2·逆通缉、3·逆剧毒或 4·逆反甲），持续至其下回合开始';
      return;
    }

    slotEl.title = '己方盖置的深渊密仪（悬浮或点击查看真实内容）';
    const detail = formatSecretSlotDetail(secret);
    const pop = document.createElement('div');
    pop.className = 'secret-hover-popover';
    const resNote = secret.pendingResonance
      ? `<div class="shp-res-note">✦ 翻牌揭晓后触发：${secret.pendingResonance.name}</div>`
      : '';
    pop.innerHTML = `
      <div class="shp-head">
        <span>${detail.head}</span>
        <span class="shp-badge">己方可见</span>
      </div>
      <div class="shp-detail">${detail.body}</div>
      ${resNote}
    `;
    slotEl.appendChild(pop);
    slotEl.onclick = (e) => {
      e.stopPropagation();
      slotEl.classList.toggle('is-peek-open');
    };
  }

  async function animateSecretFlipReveal(ownerIdx, secretData, pillLabel = '密仪揭晓！', tone = 'abyss', sid = state.sessionId) {
    if (!secretData || !secretData.card) return;
    const owner = state.players[ownerIdx];
    const isSelf = ownerIdx === getViewerIndex();
    const slotEl = isSelf ? dom['self-secret-slot'] : dom['opp-secret-slot'];
    const sDef = CARD_DEFS[secretData.card.id];

    if (slotEl) {
      slotEl.innerHTML = '';
      slotEl.classList.remove('is-empty', 'is-peek-open');
      slotEl.classList.add('has-secret', 'is-revealing');
      const cardEl = makeCardEl(secretData.card, {
        size: 'small',
        reversed: true,
        faceDown: !state.reducedMotion
      });
      slotEl.appendChild(cardEl);

      const pill = document.createElement('div');
      pill.className = `secret-reveal-pill ${tone === 'cyan' ? 'tone-cyan' : tone === 'muted' ? 'tone-muted' : ''}`;
      pill.textContent = pillLabel;
      slotEl.appendChild(pill);

      if (!state.reducedMotion) {
        void cardEl.offsetWidth;
        cardEl.classList.remove('is-facedown');
      }
      AudioFX.playSecretReveal();
      VFX.secretReveal(slotEl, tone, secretData.kind);
      Particles.burstAtElement(slotEl, tone === 'cyan' ? '#9ee8ff' : '#e072ff', 30);
    }

    await pauseRaw(state.reducedMotion ? 160 : 720);
    if (sid !== state.sessionId) return;

    if (owner) {
      owner.secretSlot = null;
      owner.discards.push(secretData.card);
      owner.lastPlayedId = sDef.id;
      owner.lastPlayedReversed = true;
    }
    ensureRoundMetrics().secretRevealCount++;
    appendActionEventDetail(`密仪翻开【${sDef.id}·逆 ${sDef.reversed.name}】`, '🔮 密仪翻开');
    if (slotEl) {
      slotEl.classList.remove('is-revealing');
    }
    renderTable();
  }

  function canUseReversedAngel(player) {
    return !!(state.deepMode && CARD_DEFS[10].reversed && player && player.fate >= 2 && state.balance <= -1);
  }

  function getReversedAngelBlockedMsg(player) {
    const needBal = state.balance > -1;
    const needFate = !player || player.fate < 2;
    if (needBal && needFate) return '【10 · 天使】逆位【堕天圣裁】须当前命运天平 ≤ -1 且持有 ≥ 2✧ 方可发动！';
    if (needBal) return '【10 · 天使】逆位【堕天圣裁】须当前命运天平 ≤ -1 方可解锁！';
    return '【10 · 天使】逆位【堕天圣裁】须持有至少 2✧ 星辰筹码方可发动！';
  }

  function canUseReversedEmperor(player) {
    return !!(state.deepMode && CARD_DEFS[9].reversed && player && player.fate >= 1);
  }

  function getReversedEmperorBlockedMsg() {
    return '【9 · 皇帝】逆位【暴君诏令】须持有至少 1✧ 星辰筹码方可切换打出！';
  }

  function getPlagueReversedBlockedMsg() {
    return '☠ 受正位【3·灾厄】侵蚀：本回合不可打出逆位牌，请以☀正位打出！';
  }

  function updateSelectionHint(viewer, idx) {
    const c = viewer.hand[idx];
    if (!c) return;
    const def = CARD_DEFS[c.id];
    const isRev = !viewer.plagueLockActive && state.deepMode && !!(def.reversed && state.cardFlipState[c.uid]);

    if (viewer.plagueLockActive) {
      if (c.id === 10) {
        setHint(
          '【10·天使】正位不可主动打出；且受【3·灾厄】侵蚀本回合不可切逆位',
          {
            showPlay: false,
            showFlip: state.deepMode && !!def.reversed,
            flipDisabled: true,
            flipTitle: getPlagueReversedBlockedMsg()
          }
        );
        return;
      }
      setHint(
        `已选中【${def.id}·☀正位·${def.name}】— 受【3·灾厄】侵蚀：本回合仅可☀正位打出（不可切逆位）`,
        {
          showPlay: true,
          playLabel: '☀ 正位打出',
          showFlip: state.deepMode && !!def.reversed,
          flipDisabled: true,
          flipTitle: getPlagueReversedBlockedMsg()
        }
      );
      return;
    }

    if (c.id === 10 && !isRev) {
      const canRev = canUseReversedAngel(viewer);
      setHint(
        canRev
          ? '【10·天使】正位不可主动出（留手天平<+3时每回合+1圣光），已满足条件可切换🌑逆位【堕天圣裁】'
          : getReversedAngelBlockedMsg(viewer),
        {
          showPlay: false,
          showFlip: state.deepMode && !!def.reversed,
          flipDisabled: !canRev,
          flipTitle: canRev ? '' : getReversedAngelBlockedMsg(viewer),
          flipLabel: '🌑 逆位打出'
        }
      );
      return;
    }

    const empLocked = c.id === 9 && !isRev && !canUseReversedEmperor(viewer);
    const nameStr = isRev ? `🌑逆位·${def.reversed.name}` : `☀正位·${def.name}（${def.skillName}）`;
    const balStr = c.id === 9 && isRev
      ? '消耗1✧ · 翻转世界'
      : (isRev ? ((c.id === 1 || c.id === 10) ? '天平-2' : '天平-1') : '天平+1');
    const hintText = empLocked
      ? `已选中【9·☀正位·皇帝】— 逆位【暴君诏令】须至少持有 1✧ 筹码才可打出`
      : `已选中【${def.id}·${nameStr}】— 可直接点击「正位打出」或「逆位打出」(${balStr})`;
    setHint(hintText, {
      showPlay: true,
      playLabel: '☀ 正位打出',
      showFlip: state.deepMode && !!def.reversed,
      flipDisabled: empLocked,
      flipTitle: empLocked ? getReversedEmperorBlockedMsg() : '',
      flipLabel: '🌑 逆位打出'
    });
  }

  function toggleCardFlip(uid, idx, viewer) {
    const card = viewer && viewer.hand[idx];
    if (state.isTutorial && window.ArcanaTutorial && card && !window.ArcanaTutorial.canFlipCard(card, !state.cardFlipState[uid])) {
      AudioFX.blocked();
      window.ArcanaTutorial.nudgeInvalidAction();
      return;
    }
    if (viewer && viewer.plagueLockActive) {
      AudioFX.blocked();
      state.selectedCardIndex = idx;
      renderTable();
      updateSelectionHint(viewer, idx);
      return;
    }
    if (card && card.id === 9 && !state.cardFlipState[uid] && !canUseReversedEmperor(viewer)) {
      AudioFX.blocked();
      state.selectedCardIndex = idx;
      renderTable();
      updateSelectionHint(viewer, idx);
      return;
    }
    if (card && card.id === 10 && !state.cardFlipState[uid] && !canUseReversedAngel(viewer)) {
      AudioFX.blocked();
      state.selectedCardIndex = idx;
      renderTable();
      updateSelectionHint(viewer, idx);
      return;
    }
    const nextRev = !state.cardFlipState[uid];
    state.cardFlipState[uid] = nextRev;
    clearPendingConfirm();
    AudioFX.playCardFlip(nextRev);
    VFX.vibrate('light');
    state.selectedCardIndex = idx;
    renderTable();
    updateSelectionHint(viewer, idx);
    if (!state.reducedMotion && dom['self-hand']) {
      const flippedEl = dom['self-hand'].querySelector(`[data-uid="${uid}"]`);
      if (flippedEl && typeof VFX.cardReverseFlip === 'function') {
        VFX.cardReverseFlip(flippedEl, nextRev);
      }
    }
  }

  function renderFateArtsDock(viewer, canInteract) {
    if (!state.enableArcanaArts) { dom['fate-arts-dock'].classList.add('hidden'); return; }
    dom['fate-arts-dock'].classList.remove('hidden');

    const plagueBlocked = !!(canInteract && viewer.plagueLockActive);
    const dockSmall = dom['fate-arts-dock'].querySelector('.arts-dock-title small');
    if (dockSmall) {
      dockSmall.textContent = plagueBlocked ? '☠ 受灾厄侵蚀本回合禁用' : '出牌前可用 1 次';
    }

    const baseReady = canInteract && !viewer.usedFateArtThisTurn && !viewer.plagueLockActive;
    const hasNonAngel = viewer.hand.some((c) => c.id !== 10 && c.uid !== viewer.cursedCardUid);

    const canScry = baseReady && viewer.fate >= FATE_ARTS.scry.cost && state.deck.length >= 1;
    const canTransmute = baseReady && viewer.fate >= FATE_ARTS.transmute.cost && state.deck.length >= 1 && hasNonAngel;
    const canAegis = baseReady && viewer.fate >= FATE_ARTS.aegis.cost && !viewer.shield;

    dom['btn-art-scry'].disabled = !canScry;
    dom['btn-art-transmute'].disabled = !canTransmute;
    dom['btn-art-aegis'].disabled = !canAegis;
    dom['btn-art-scry'].classList.toggle('is-ready', canScry);
    dom['btn-art-transmute'].classList.toggle('is-ready', canTransmute);
    dom['btn-art-aegis'].classList.toggle('is-ready', canAegis);
    dom['fate-arts-dock'].classList.toggle('is-used-turn', (viewer.usedFateArtThisTurn || plagueBlocked) && canInteract);
  }

  function renderStatusBadges(container, player) {
    container.innerHTML = '';
    if (player.shield) {
      const b = document.createElement('span');
      b.className = 'status-badge badge-shield';
      b.innerHTML = '🛡 圣盾';
      container.appendChild(b);
    }
    if (player.secretSlot) {
      const b = document.createElement('span');
      b.className = 'status-badge badge-thorns';
      b.innerHTML = '🔮 深渊密仪盖置中';
      b.title = player.id === getViewerIndex()
        ? '己方密仪槽已盖置深渊密仪，悬浮密仪槽可查看真身'
        : '对手密仪槽盖置了一张暗紫色深渊密仪（真身未知：2·逆 / 3·逆 / 4·逆）';
      container.appendChild(b);
    }
    if (player.thorns && !player.secretSlot) {
      const b = document.createElement('span');
      b.className = 'status-badge badge-thorns';
      b.innerHTML = '🌹 荆棘反甲';
      b.title = '持续至下回合初：对手非【破防】指向行动结算时扣1✧并暴露手牌，未直接令己方碎心则反噬碎敌1心！';
      container.appendChild(b);
    }
    if (player.bountyIds && player.bountyIds.length > 0 && !state.players[1 - player.id]?.secretSlot) {
      const b = document.createElement('span');
      b.className = 'status-badge badge-bounty';
      const qSvg = '<svg class="bounty-q-svg" viewBox="0 0 12 14" aria-hidden="true"><path d="M3.1 4.6C3.1 2.8 4.4 1.7 6.1 1.7c1.8 0 3 1 3 2.6 0 1.2-.7 2-1.7 2.6-.8.5-1.1.9-1.1 1.7v.5H4.9v-.7c0-1.2.5-1.9 1.5-2.6.8-.5 1.2-.9 1.2-1.5 0-.7-.6-1.2-1.5-1.2-.8 0-1.4.5-1.5 1.5H3.1zm2.3 6.2c.6 0 1.1.5 1.1 1.1S6 13 5.4 13s-1.1-.5-1.1-1.1.5-1.1 1.1-1.1z" fill="currentColor"/></svg>';
      b.innerHTML = `<span class="bounty-label">🎯 通缉</span><span class="bounty-q-group"><span class="bounty-q-chip">${qSvg}</span><span class="bounty-q-chip">${qSvg}</span></span>`;
      b.title = player.bountyBy === getViewerIndex()
        ? `你秘密发布的双通缉令：${player.bountyIds.map((id) => `#${id} ${CARD_DEFS[id].name}`).join(' / ')}（对对手隐藏为 [?][?]）`
        : '身背暗藏双通缉令 [?][?]！下回合若打出对手秘密指定的两个编号之一，将立刻碎裂 1 颗圣心！';
      container.appendChild(b);
    }
    if (player.plagueLockPending || player.plagueLockActive) {
      const b = document.createElement('span');
      b.className = 'status-badge badge-thorns';
      b.innerHTML = '☠ 灾厄侵蚀';
      b.title = '受正位【3·灾厄】侵蚀：下回合不可打出逆位牌、不可发动星辰秘仪，且已清空「上牌」共鸣记录（可正常摸牌与正位出牌）';
      container.appendChild(b);
    }
    if (player.fateLockTurns > 0) {
      const b = document.createElement('span');
      b.className = 'status-badge badge-fatelock';
      b.innerHTML = `⛓ 禁筹(${player.fateLockTurns}回合)`;
      b.title = `受正位【9·皇帝】处决天使制裁：剩余 ${player.fateLockTurns} 个己方回合不能获取任何星辰筹码！`;
      container.appendChild(b);
    }
    if (player.sagePending) {
      const b = document.createElement('span');
      b.className = 'status-badge badge-sage';
      b.innerHTML = '✦ 神谕预见';
      container.appendChild(b);
    }
    if (state.deepMode && player.lastPlayedId) {
      const lDef = CARD_DEFS[player.lastPlayedId];
      const b = document.createElement('span');
      b.className = 'status-badge badge-resonance';
      b.innerHTML = `⚡ 上牌:${player.lastPlayedReversed ? '🌑逆' : '☀正'}${lDef.id}·${lDef.name}`;
      container.appendChild(b);
    }
    if (player.activeBlessing) {
      const b = document.createElement('span');
      b.className = 'status-badge badge-blessing';
      b.innerHTML = `${player.activeBlessing.icon} ${player.activeBlessing.name}`;
      b.title = player.activeBlessing.desc;
      container.appendChild(b);
    }
  }

  function renderDiscardPile(container, countEl, discards, title) {
    countEl.textContent = `${discards.length}`;
    container.innerHTML = '';
    if (discards.length === 0) {
      container.innerHTML = `<div class="discard-empty">暂无弃牌</div>`;
      return;
    }
    discards.forEach((c) => {
      const def = CARD_DEFS[c.id];
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `discard-chip card-id-${c.id}`;
      chip.style.setProperty('--c-accent', def.palette.accent);
      chip.style.setProperty('--c-bg1', def.palette.bg1);
      chip.innerHTML = `<span class="chip-num">${def.id}</span><span class="chip-name">${def.name}</span>`;
      chip.addEventListener('click', () => showCardPreviewModal(c.id, `${title} · 卡牌详情`));
      container.appendChild(chip);
    });
  }

  function renderLogAndTracker() {
    // 已去除记牌器与编年史
  }

  function isModalMinimized() {
    return !!(dom['modal-restore-pill'] && !dom['modal-restore-pill'].classList.contains('hidden'));
  }

  function isPendingChoiceMinimized() {
    return isModalMinimized() && dom['modal-backdrop'] && dom['modal-backdrop'].dataset.closable === '0';
  }

  function minimizeModal() {
    if (!dom['modal-backdrop'] || dom['modal-backdrop'].classList.contains('hidden')) return;
    dom['modal-backdrop'].classList.add('hidden');
    if (dom['modal-restore-text']) {
      dom['modal-restore-text'].textContent = `📋 展开：${dom['modal-title'].textContent}`;
    }
    if (dom['modal-restore-pill']) {
      dom['modal-restore-pill'].classList.remove('hidden');
    }
    syncPauseState();
  }

  function restoreMinimizedModal() {
    if (!isModalMinimized()) return;
    dom['modal-restore-pill'].classList.add('hidden');
    dom['modal-backdrop'].classList.remove('hidden');
    syncPauseState();
  }

  function pulseRestorePill() {
    const pill = dom['modal-restore-pill'];
    if (!pill) return;
    pill.classList.remove('is-pulsing');
    void pill.offsetWidth;
    pill.classList.add('is-pulsing');
  }

  function openModal({ title, subtitle = '', bodyEl, buttons = [], closable = false, allowMinimize = true }) {
    if (dom['modal-restore-pill']) dom['modal-restore-pill'].classList.add('hidden');
    dom['modal-title'].textContent = title;
    dom['modal-subtitle'].textContent = subtitle;
    dom['modal-subtitle'].classList.toggle('hidden', !subtitle);
    if (dom['btn-minimize-modal']) dom['btn-minimize-modal'].classList.toggle('hidden', !allowMinimize);
    dom['modal-body'].innerHTML = '';
    if (typeof bodyEl === 'string') dom['modal-body'].innerHTML = bodyEl;
    else if (bodyEl) dom['modal-body'].appendChild(bodyEl);

    dom['modal-footer'].innerHTML = '';
    buttons.forEach((btn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn ${btn.variant || 'btn-gold'}`;
      b.textContent = btn.label;
      if (btn.id) b.id = btn.id;
      if (btn.attrs) {
        Object.entries(btn.attrs).forEach(([k, v]) => b.setAttribute(k, String(v)));
      }
      b.addEventListener('click', () => { AudioFX.click(); btn.onClick && btn.onClick(); });
      dom['modal-footer'].appendChild(b);
    });
    dom['modal-footer'].classList.toggle('hidden', buttons.length === 0);
    dom['modal-backdrop'].dataset.closable = closable ? '1' : '0';
    dom['modal-backdrop'].classList.remove('hidden');
    syncPauseState();
    if (closable && state.isTutorial && window.ArcanaTutorial && typeof window.ArcanaTutorial.onExternalModalChanged === 'function') {
      window.ArcanaTutorial.onExternalModalChanged();
    }
  }

  function closeModal() {
    dom['modal-backdrop'].classList.add('hidden');
    if (dom['modal-restore-pill']) dom['modal-restore-pill'].classList.add('hidden');
    syncPauseState();
    if (state.isTutorial && window.ArcanaTutorial && typeof window.ArcanaTutorial.onExternalModalChanged === 'function') {
      window.ArcanaTutorial.onExternalModalChanged();
    }
  }

  function showCardPreviewModal(cardId, heading = '卡牌详情') {
    if (isPendingChoiceMinimized()) {
      pulseRestorePill();
      return;
    }
    const def = CARD_DEFS[cardId];
    const inv = state.phase !== 'lobby' ? getInvertedCardDisplayInfo(cardId) : null;
    const wrap = document.createElement('div');
    wrap.className = 'preview-modal-content';

    const pair = document.createElement('div');
    pair.className = 'preview-dual-cards';
    pair.appendChild(makeCardEl(cardId, { size: 'normal', interactive: true, reversed: false }));
    if (def.reversed) {
      pair.appendChild(makeCardEl(cardId, { size: 'normal', interactive: true, reversed: true }));
    }
    wrap.appendChild(pair);

    const info = document.createElement('div');
    info.className = 'preview-detail-text';
    const invMeta = inv
      ? ` · <span class="preview-inv-pill">🌑 颠倒战力：<strong>${inv.power}</strong>${inv.bonusTip ? ` (${inv.bonusTip})` : ''}</span>`
      : '';
    info.innerHTML = `
      <div class="preview-meta">编号 <strong>#${def.id}</strong> · 牌组共 <strong>${def.count}</strong> 张${invMeta}</div>
      <p><strong class="up-skill-highlight">☀ 正 · ${def.skillName}：</strong>${formatKeywordText(def.detailDesc)}</p>
      ${def.reversed ? `<div class="preview-rev-box"><strong class="rev-skill-highlight">🌑 逆 · ${def.reversed.name}：</strong>${formatKeywordText(def.reversed.detailDesc)}</div>` : ''}
    `;
    wrap.appendChild(info);
    openModal({
      title: `${heading} — #${def.id} ${def.name}`,
      subtitle: def.reversed ? `☀ ${def.skillName} / 🌑 ${def.reversed.name}` : def.en,
      bodyEl: wrap,
      closable: true,
      buttons: [{ label: '关闭', variant: 'btn-ghost', onClick: closeModal }]
    });
  }

  function showDecreesModal() {
    if (isPendingChoiceMinimized()) {
      pulseRestorePill();
      return;
    }
    const grid = document.createElement('div');
    grid.className = 'decrees-modal-grid';
    DECREES.forEach((d) => {
      const isActive = state.decree && state.decree.id === d.id;
      const box = document.createElement('div');
      box.className = `decree-info-card ${isActive ? 'is-current' : ''}`;
      box.innerHTML = `
        <div class="dic-head">
          <span class="dic-icon">${d.icon}</span>
          <strong>${d.name}</strong>
          ${isActive ? '<span class="dic-active-tag">本局生效</span>' : ''}
        </div>
        <p>${d.detailDesc}</p>
      `;
      grid.appendChild(box);
    });
    openModal({
      title: '🌌 四大天象法则',
      subtitle: '每场开局随机降临 1 条天象，改变双方战术重心',
      bodyEl: grid,
      closable: true,
      buttons: [{ label: '关闭', variant: 'btn-ghost', onClick: closeModal }]
    });
  }

  function showCardCounterModal() {
    if (state.phase === 'lobby' || !state.players || state.players.length < 2) return;
    if (isPendingChoiceMinimized()) {
      pulseRestorePill();
      return;
    }

    const viewer = state.players[getViewerIndex()];
    const discardCounts = {};
    for (let id = 1; id <= 10; id++) discardCounts[id] = 0;

    let nonLegDiscards = 0;
    state.players.forEach((p) => {
      p.discards.forEach((c) => {
        if (discardCounts[c.id] !== undefined) discardCounts[c.id]++;
        if (c.id <= 8) nonLegDiscards++;
      });
    });

    // 仅统计己方视角合法已知的己方手牌与己方密仪槽，绝不读取对手暗牌/密仪
    const selfHoldCounts = {};
    for (let id = 1; id <= 10; id++) selfHoldCounts[id] = 0;
    if (viewer) {
      viewer.hand.forEach((c) => {
        if (selfHoldCounts[c.id] !== undefined) selfHoldCounts[c.id]++;
      });
      if (viewer.secretSlot && viewer.secretSlot.card && selfHoldCounts[viewer.secretSlot.card.id] !== undefined) {
        selfHoldCounts[viewer.secretSlot.card.id]++;
      }
    }

    const peasantCount = state.getPublicPeasantCount();
    const wrap = document.createElement('div');
    wrap.className = 'card-counter-wrap';

    const statusBar = document.createElement('div');
    statusBar.className = 'counter-status-pills';
    const peasantPill = document.createElement('div');
    peasantPill.className = `counter-pill ${peasantCount >= 1 ? 'is-active' : ''}`;
    peasantPill.textContent = peasantCount >= 1
      ? `🔥 1号市民觉醒状态：已觉醒（弃牌堆 ${peasantCount}/2 张）`
      : '○ 1号市民觉醒状态：未觉醒（弃牌堆 0/2 张）';
    statusBar.appendChild(peasantPill);

    const echoPill = document.createElement('div');
    echoPill.className = `counter-pill ${state.echoTriggered ? 'is-echo-ready' : (nonLegDiscards >= 4 && state.deck.length <= 4 ? 'is-active' : '')}`;
    echoPill.textContent = state.echoTriggered
      ? `⏳ 圣殿回响状态：已触发（余库 ${state.deck.length} 张）`
      : `⏳ 圣殿回响状态：未触发（非传说弃牌 ${nonLegDiscards}/4 · 余库 ${state.deck.length} 张）`;
    statusBar.appendChild(echoPill);
    wrap.appendChild(statusBar);

    const grid = document.createElement('div');
    grid.className = 'card-counter-grid';
    for (let id = 1; id <= 10; id++) {
      const def = CARD_DEFS[id];
      const disc = discardCounts[id];
      const unknown = Math.max(0, def.count - disc);
      const selfHeld = selfHoldCounts[id];

      const cell = document.createElement('div');
      cell.className = `counter-cell ${unknown === 0 ? 'is-exhausted' : ''}`;
      cell.style.setProperty('--c-accent', def.palette.accent);
      cell.style.setProperty('--c-bg1', def.palette.bg1);
      cell.innerHTML = `
        <div class="counter-cell-head">
          <span class="counter-num">${id}</span>
          <span class="counter-name">${def.name}</span>
          <span class="counter-total">×${def.count}</span>
        </div>
        <div class="counter-stats-row">
          <span>已弃 <strong>${disc}</strong></span>
          <span>未知 <strong>${unknown}</strong></span>
        </div>
        ${selfHeld > 0 ? `<div class="counter-self-tag">己方持有 ×${selfHeld}</div>` : ''}
      `;
      grid.appendChild(cell);
    }
    wrap.appendChild(grid);

    const note = document.createElement('div');
    note.className = 'counter-privacy-note';
    note.textContent = '统计口径：仅基于双方公开弃牌区与牌库余量计算未知数（手牌+牌库+未翻密仪），绝不泄密。';
    wrap.appendChild(note);

    openModal({
      title: '📊 牌局算牌面板（18 张全库追踪）',
      subtitle: `牌库剩余 ${state.deck.length} 张 · 公开弃置 ${18 - state.deck.length - state.players[0].hand.length - state.players[1].hand.length - (state.players[0].secretSlot ? 1 : 0) - (state.players[1].secretSlot ? 1 : 0)} 张`,
      bodyEl: wrap,
      closable: true,
      buttons: [{ label: '关闭', variant: 'btn-ghost', onClick: closeModal }]
    });
  }

  let pendingConfirm = null;

  function clearPendingConfirm() {
    if (pendingConfirm && pendingConfirm.timerId) {
      clearTimeout(pendingConfirm.timerId);
    }
    pendingConfirm = null;
    if (typeof document === 'undefined') return;
    ['btn-art-scry', 'btn-art-transmute', 'btn-art-aegis'].forEach((id) => {
      const btn = dom[id];
      if (!btn) return;
      btn.classList.remove('is-armed');
      const nameEl = btn.querySelector && btn.querySelector('.art-name');
      if (nameEl && btn.dataset && btn.dataset.origName) {
        nameEl.textContent = btn.dataset.origName;
      }
    });
    if (dom['btn-flip-selected']) {
      dom['btn-flip-selected'].classList.remove('is-armed');
      if (dom['btn-flip-selected'].dataset && dom['btn-flip-selected'].dataset.origLabel) {
        dom['btn-flip-selected'].textContent = dom['btn-flip-selected'].dataset.origLabel;
      }
    }
    if (dom['self-hand']) {
      dom['self-hand'].querySelectorAll('.arcana-card.is-armed').forEach((el) => el.classList.remove('is-armed'));
    }
  }

  function applyPendingConfirmVisuals() {
    if (!pendingConfirm) return;
    if (Date.now() > pendingConfirm.expiresAt) {
      clearPendingConfirm();
      return;
    }
    const key = pendingConfirm.key;
    if (key.startsWith('art:')) {
      const artId = key.slice(4);
      const btn = dom[`btn-art-${artId}`];
      if (btn && !btn.disabled) {
        btn.classList.add('is-armed');
        const nameEl = btn.querySelector && btn.querySelector('.art-name');
        if (nameEl) {
          if (!btn.dataset.origName) btn.dataset.origName = nameEl.textContent;
          nameEl.textContent = '确认发动';
        }
      }
    } else if (key.startsWith('play:')) {
      const uid = key.split(':')[1];
      if (dom['btn-flip-selected'] && !dom['btn-flip-selected'].classList.contains('hidden')) {
        if (!dom['btn-flip-selected'].dataset.origLabel) {
          dom['btn-flip-selected'].dataset.origLabel = dom['btn-flip-selected'].textContent;
        }
        dom['btn-flip-selected'].classList.add('is-armed');
        dom['btn-flip-selected'].textContent = '再次点击确认发动';
      }
      if (dom['self-hand']) {
        const cardEl = dom['self-hand'].querySelector(`[data-uid="${uid}"]`);
        if (cardEl) cardEl.classList.add('is-armed');
      }
    }
  }

  function armOrVerifyConfirm(key, label) {
    if (state.isTutorial) return true;
    if (pendingConfirm && pendingConfirm.key === key && Date.now() <= pendingConfirm.expiresAt) {
      clearPendingConfirm();
      return true;
    }
    clearPendingConfirm();
    const timerId = setTimeout(() => {
      if (pendingConfirm && pendingConfirm.key === key) {
        clearPendingConfirm();
        if (state.phase === 'awaiting_play' && !state.busy) {
          const viewer = state.players[getViewerIndex()];
          if (state.selectedCardIndex !== null && viewer && viewer.hand[state.selectedCardIndex]) {
            updateSelectionHint(viewer, state.selectedCardIndex);
          } else {
            setHint('点击选中手牌，再次点击打出；支持正/逆位双态施法');
          }
        }
      }
    }, 2500);
    pendingConfirm = { key, label, expiresAt: Date.now() + 2500, timerId };
    applyPendingConfirmVisuals();
    if (dom['action-hint-text']) {
      dom['action-hint-text'].textContent = `⚠ 再次点击「${label}」确认发动（2.5秒后自动取消）`;
    }
    return false;
  }

  function renderDiceDots(val) {
    const pipMap = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
    const active = pipMap[val] || [5];
    let html = '<div class="dice-grid">';
    for (let i = 1; i <= 9; i++) html += `<span class="dice-pip ${active.includes(i) ? 'on' : ''}"></span>`;
    return html + '</div>';
  }

  function runDiceRollCeremony(sid) {
    return new Promise(async (resolve) => {
      const p0 = state.players[0];
      const p1 = state.players[1];
      const wrap = document.createElement('div');
      wrap.className = 'dice-ceremony';
      wrap.innerHTML = `
        <div class="dice-contestants">
          <div class="dice-side" id="dice-side-0">
            <div class="dice-player-name">${p0.name}</div>
            <div class="dice-cube" id="dice-cube-0">${renderDiceDots(6)}</div>
            <div class="dice-val" id="dice-val-0">?</div>
          </div>
          <div class="dice-vs">VS</div>
          <div class="dice-side" id="dice-side-1">
            <div class="dice-player-name">${p1.name}</div>
            <div class="dice-cube" id="dice-cube-1">${renderDiceDots(6)}</div>
            <div class="dice-val" id="dice-val-1">?</div>
          </div>
        </div>
        <div class="dice-result-line" id="dice-result-line">双方掷出命运之骰，点数大者获得先手权！</div>
      `;

      openModal({
        title: `${getRoundLabel()} · 投掷命运之骰`,
        subtitle: '点数大者先手；平局自动重掷',
        bodyEl: wrap,
        closable: false,
        allowMinimize: false
      });

      const cube0 = wrap.querySelector('#dice-cube-0');
      const cube1 = wrap.querySelector('#dice-cube-1');
      const val0El = wrap.querySelector('#dice-val-0');
      const val1El = wrap.querySelector('#dice-val-1');
      const resLine = wrap.querySelector('#dice-result-line');
      const side0 = wrap.querySelector('#dice-side-0');
      const side1 = wrap.querySelector('#dice-side-1');

      let d0 = 0, d1 = 0, attempt = 0;
      while (d0 === d1) {
        attempt++;
        side0.classList.remove('is-winner');
        side1.classList.remove('is-winner');
        cube0.classList.add('is-rolling');
        cube1.classList.add('is-rolling');
        AudioFX.diceRoll();
        if (attempt > 1) resLine.textContent = `第 ${attempt} 轮重掷中……`;

        for (let step = 0; step < 9; step++) {
          if (sid !== state.sessionId) return resolve(-1);
          cube0.innerHTML = renderDiceDots(Math.floor(Math.random() * 6) + 1);
          cube1.innerHTML = renderDiceDots(Math.floor(Math.random() * 6) + 1);
          await pause(65);
        }
        if (sid !== state.sessionId) return resolve(-1);

        d0 = Math.floor(Math.random() * 6) + 1;
        d1 = Math.floor(Math.random() * 6) + 1;
        cube0.classList.remove('is-rolling');
        cube1.classList.remove('is-rolling');
        cube0.innerHTML = renderDiceDots(d0);
        cube1.innerHTML = renderDiceDots(d1);
        val0El.textContent = `${d0} 点`;
        val1El.textContent = `${d1} 点`;
        if (d0 === d1) {
          resLine.textContent = `双方皆掷出 ${d0} 点平局！正在自动重掷……`;
          await pause(780);
        }
      }

      const winner = d0 > d1 ? 0 : 1;
      (winner === 0 ? side0 : side1).classList.add('is-winner');
      AudioFX.diceWin();
      Particles.burstAtElement(winner === 0 ? cube0 : cube1, '#f7d674', 28);
      resLine.innerHTML = `<strong>${state.players[winner].name}</strong> 掷出 ${Math.max(d0, d1)} 点胜出，成为<strong>先手方</strong>！`;
      addLog(`投掷骰子：${p0.name} (${d0}点) vs ${p1.name} (${d1}点) → ${state.players[winner].name}先手`, 'system');

      await pause(1150);
      if (sid !== state.sessionId) return resolve(-1);
      closeModal();
      resolve(winner);
    });
  }

  async function startNewGame(mode = state.mode) {
    state.isTutorial = false;
    if (window.ArcanaTutorial) window.ArcanaTutorial.onExitTutorial();
    state.mode = mode === 'ai-normal' ? 'ai-normal' : 'ai-master';
    state.deepMode = true;
    state.enableArcanaArts = true;
    state.match = { roundNumber: 1, seals: [0, 0], pendingBlessingFor: -1, activeBlessings: [null, null] };
    state.logs = [];
    state.coreEvents = [];
    state.roundMetrics = createEmptyRoundMetrics();
    currentActionEvent = null;
    clearPendingConfirm();
    state.unreadLogs = 0;
    state.floatNextAt = [0, 0];
    setBattleLogDrawerOpen(false);
    await startRound();
  }

  async function startTutorialRound(tutorialDeck) {
    const sid = ++state.sessionId;
    state.isTutorial = true;
    state.mode = 'ai-normal';
    cleanupTwinHarmonyBar();
    wakePauseWaiters(true);
    closeModal();
    state.logs = [];
    state.coreEvents = [];
    state.roundMetrics = createEmptyRoundMetrics();
    currentActionEvent = null;
    clearPendingConfirm();
    state.unreadLogs = 0;
    state.floatNextAt = [0, 0];
    setBattleLogDrawerOpen(false);
    syncPauseState();
    state.deepMode = true;
    state.enableArcanaArts = true;
    state.match = { roundNumber: 1, seals: [0, 0], pendingBlessingFor: -1, activeBlessings: [null, null] };
    state.phase = 'setup';
    state.busy = true;
    clearPendingConfirm();
    state.selectedCardIndex = null;
    state.turnNumber = 0;
    state.resolvingCard = null;
    state.echoTriggered = false;
    state.balance = 0;
    state.invertedWorld = false;
    state.cardFlipState = {};
    state.decree = null;

    const createTutPlayer = (id, name, isAI) => ({
      id,
      name,
      isAI,
      hand: [],
      discards: [],
      secretSlot: null,
      hearts: 2,
      maxHearts: 2,
      lastPlayedId: null,
      lastPlayedReversed: false,
      shield: false,
      shieldFromDawn: false,
      thorns: false,
      bountyIds: [],
      bountyBy: -1,
      cursedCardUid: null,
      plagueLockPending: false,
      plagueLockActive: false,
      abyssSurgeCount: 0,
      sagePending: false,
      knownOppCardUid: null,
      knownOppTier: null,
      uncertainOppCard: null,
      uncertainOppTier: null,
      fate: 1,
      fateLockTurns: 0,
      usedFateArtThisTurn: false,
      activeBlessing: null
    });

    state.players = [
      createTutPlayer(0, '你（执牌者）', false),
      createTutPlayer(1, '教学导师 · AI', true)
    ];

    dom['lobby-screen'].classList.add('hidden');
    dom['table-screen'].classList.remove('hidden');
    dom['stage-card-slot'].innerHTML = '';

    state.deck = tutorialDeck.slice();
    state.firstPlayer = 0;
    state.activePlayer = 0;
    renderTable();

    setBanner('🎓 实战教学开启', '双方各 2 颗圣心、1✧ 筹码，天平归 0（标准中性规则）', 'gold', '新手教学 · 4回合');
    setHint('正在发取教学起手牌…');
    AudioFX.shuffle();
    addLog('=== 新手实战教学开始（4 回合引导） ===', 'system');
    await pause(750);
    if (sid !== state.sessionId) return;

    for (const pIdx of [0, 1]) {
      state.players[pIdx].hand.push(state.deck.pop());
      AudioFX.draw();
      await animateFlyCard(dom['deck-visual'], pIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'], null, { faceDown: true, duration: 420 });
      if (sid !== state.sessionId) return;
      renderTable();
      await pause(260);
      if (sid !== state.sessionId) return;
    }

    await beginTurn(sid);
  }

  async function runBlessingSelection(loserIdx, sid) {
    const loser = state.players[loserIdx];
    const options = pickRandomBlessings(3);

    if (loser.isAI) {
      const chosen = AI.chooseBlessing(state, loserIdx, options);
      state.match.activeBlessings[loserIdx] = chosen;
      AudioFX.diceWin();
      addLog(`✦ 败者恩典：${loser.name} 选择了圣殿祝福【${chosen.icon} ${chosen.name}】！`, 'angel');
      await showDramaticToast(`✦ 对手获得圣殿祝福 · ${chosen.name}`, `${loser.name} 领受败者恩典：${chosen.desc}`, 'angel', 1650);
      return;
    }

    const chosen = await new Promise((resolve) => {
      const grid = document.createElement('div');
      grid.className = 'blessing-grid';
      options.forEach((b) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'blessing-card';
        card.innerHTML = `
          <div class="bc-tag">${b.tag}</div>
          <div class="bc-icon">${b.icon}</div>
          <div class="bc-name">${b.name}</div>
          <p class="bc-desc">${b.desc}</p>
          <div class="bc-pick">领受此祝福</div>
        `;
        card.addEventListener('mouseenter', () => AudioFX.hover());
        card.addEventListener('click', () => { AudioFX.diceWin(); closeModal(); resolve(b); });
        grid.appendChild(card);
      });

      openModal({
        title: `✦ 败者恩典 · ${loser.name} 挑选圣殿祝福`,
        subtitle: `${getRoundLabel(state.match.roundNumber - 1)}惜败，3 选 1 秘仪祝福加持${getRoundLabel()}！`,
        bodyEl: grid,
        closable: false
      });
    });

    if (sid !== state.sessionId) return;
    state.match.activeBlessings[loserIdx] = chosen;
    addLog(`✦ 败者恩典：${loser.name} 领受了圣殿祝福【${chosen.icon} ${chosen.name}】！`, 'angel');
  }

  function cleanupTwinHarmonyBar() {
    if (typeof state.activeTwinHarmonyCleanup === 'function') {
      const fn = state.activeTwinHarmonyCleanup;
      state.activeTwinHarmonyCleanup = null;
      fn();
    }
    if (dom['twin-harmony-overlay']) {
      dom['twin-harmony-overlay'].classList.add('hidden');
    }
    if (dom['twin-harmony-bar']) {
      dom['twin-harmony-bar'].classList.add('hidden');
      dom['twin-harmony-bar'].innerHTML = '';
    }
  }

  async function startRound() {
    const sid = ++state.sessionId;
    cleanupTwinHarmonyBar();
    wakePauseWaiters(true);
    closeModal();
    // 每场独立记录战报，进入下半场或决胜场时不保留上半场记录
    state.logs = [];
    state.coreEvents = [];
    state.roundMetrics = createEmptyRoundMetrics();
    currentActionEvent = null;
    clearPendingConfirm();
    state.unreadLogs = 0;
    setBattleLogDrawerOpen(false);
    syncPauseState();
    state.deepMode = true;
    state.enableArcanaArts = true;
    state.phase = 'setup';
    state.busy = true;
    clearPendingConfirm();
    state.selectedCardIndex = null;
    state.turnNumber = 0;
    state.resolvingCard = null;
    state.echoTriggered = false;
    state.balance = 0;
    state.invertedWorld = false;
    state.cardFlipState = {};
    state.decree = pickRandomDecree();

    const p0Name = '你（执牌者）';
    const p1Name = state.mode === 'ai-master' ? '星穹算牌师 · AI' : '旅人学者 · AI';
    const initHearts = 2;
    const initFate = state.decree && state.decree.id === 'astral_tide' ? 2 : 1;

    const createPlayer = (id, name, isAI) => ({
      id,
      name,
      isAI,
      hand: [],
      discards: [],
      secretSlot: null,
      hearts: initHearts,
      maxHearts: initHearts,
      lastPlayedId: null,
      lastPlayedReversed: false,
      shield: false,
      shieldFromDawn: false,
      thorns: false,
      bountyIds: [],
      bountyBy: -1,
      cursedCardUid: null,
      plagueLockPending: false,
      plagueLockActive: false,
      abyssSurgeCount: 0,
      sagePending: false,
      knownOppCardUid: null,
      knownOppTier: null,
      uncertainOppCard: null,
      uncertainOppTier: null,
      fate: initFate,
      fateLockTurns: 0,
      usedFateArtThisTurn: false,
      activeBlessing: null
    });

    state.players = [createPlayer(0, p0Name, false), createPlayer(1, p1Name, true)];

    dom['lobby-screen'].classList.add('hidden');
    dom['table-screen'].classList.remove('hidden');
    dom['stage-card-slot'].innerHTML = '';

    state.match.activeBlessings = [null, null];
    if (state.match.pendingBlessingFor >= 0 && state.targetSeals > 1) {
      const loserIdx = state.match.pendingBlessingFor;
      state.match.pendingBlessingFor = -1;
      renderTable();
      await runBlessingSelection(loserIdx, sid);
      if (sid !== state.sessionId) return;
    }

    let forcedFirstPlayer = -1;
    state.match.activeBlessings.forEach((b, idx) => {
      if (!b) return;
      const p = state.players[idx];
      p.activeBlessing = b;
      if (b.id === 'fate_surge' && state.enableArcanaArts) p.fate = 3;
      else if (b.id === 'dawn_shield') { p.shield = true; p.shieldFromDawn = true; }
      else if (b.id === 'sage_omen') p.sagePending = true;
      else if (b.id === 'crown_initiative') forcedFirstPlayer = idx;
    });

    state.deck = shuffle(createDeck());
    renderTable();

    if (
      state.targetSeals > 1 &&
      !state.isTutorial &&
      (state.match.roundNumber >= 2 || state.match.seals[0] >= 1 || state.match.seals[1] >= 1) &&
      BGM &&
      typeof BGM.preloadTrack === 'function'
    ) {
      BGM.preloadTrack('decider');
    }

    const roundTitle = getRoundLabel();
    const isDecider = isDeciderMatchRound();
    setBanner(
      isDecider ? '终局决战 · 1:1 决胜局' : (state.targetSeals > 1 ? `${roundTitle} · 启封洗牌` : '双面神谕 · 启封洗牌'),
      state.decree
        ? `${isDecider ? '双方各执一枚圣印！' : ''}本场天象：【${state.decree.icon} ${state.decree.name}】— ${state.decree.shortDesc}`
        : (isDecider ? '双方各执一枚圣印，一战定鼎圣殿归属！' : '正在洗匀 18 张秘仪牌组……'),
      isDecider ? 'decider' : 'gold',
      isDecider ? 'FINAL SEAL' : (state.decree ? `${state.decree.icon} ${state.decree.name}` : '')
    );
    setHint(isDecider ? '1:1 终局决战启封中，请稍候…' : '正在进行开局仪典，请稍候…');
    AudioFX.shuffle();
    addLog(
      isDecider ? '=== ⚔ 终局决战 · 1:1 决胜局开启！洗匀 18 张秘仪牌 ===' : `=== ${roundTitle}开启！洗匀 18 张秘仪牌 ===`,
      isDecider ? 'win' : 'system'
    );
    if (state.decree) addLog(`🌌 本局天象：【${state.decree.icon} ${state.decree.name}】— ${state.decree.shortDesc}`, 'sage');
    await pause(780);
    if (sid !== state.sessionId) return;

    // 1. 投骰定先手（18 张牌全数入库流转）
    if (forcedFirstPlayer >= 0) {
      state.firstPlayer = forcedFirstPlayer;
      setBanner('👑 先手权柄生效', `${state.players[forcedFirstPlayer].name} 凭圣殿祝福直接执掌先手！`, 'angel');
      addLog(`👑 ${state.players[forcedFirstPlayer].name} 发动【先手权柄】，直接成为先手方！`, 'angel');
      await pause(1000);
      if (sid !== state.sessionId) return;
    } else {
      state.firstPlayer = await runDiceRollCeremony(sid);
      if (sid !== state.sessionId || state.firstPlayer < 0) return;
    }

    state.activePlayer = state.firstPlayer;
    renderTable();
    await pause(320);
    if (sid !== state.sessionId) return;

    // 3. 依次发起手牌
    const order = [state.firstPlayer, 1 - state.firstPlayer];
    setBanner('初始发牌', '先手方与后手方依次摸取 1 张起手牌');
    for (const pIdx of order) {
      state.players[pIdx].hand.push(state.deck.pop());
      AudioFX.draw();
      await animateFlyCard(dom['deck-visual'], pIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'], null, { faceDown: true, duration: 400 });
      if (sid !== state.sessionId) return;
      renderTable();
      await pause(240);
      if (sid !== state.sessionId) return;
    }
    addLog(`${state.players[order[0]].name} 与 ${state.players[order[1]].name} 依次摸取起手牌（牌库余 ${state.deck.length} 张）。`, 'system');

    await beginTurn(sid);
  }

  async function beginTurn(sid = state.sessionId) {
    if (sid !== state.sessionId || state.phase === 'gameover' || state.phase === 'round_over') return;
    clearPendingConfirm();
    state.turnNumber++;
    state.phase = 'turn_start';
    state.busy = true;
    clearPendingConfirm();
    state.selectedCardIndex = null;

    const pIdx = state.activePlayer;
    const oppIdx = 1 - pIdx;
    const player = state.players[pIdx];
    const opp = state.players[oppIdx];
    if (AudioFX.setActorSide) AudioFX.setActorSide(pIdx === getViewerIndex() ? 'self' : 'opp');
    player.usedFateArtThisTurn = false;

    // 解除上回合由自己开启的护盾/荆棘，并结算已期满未触发的己方深渊密仪（翻牌移入弃牌堆）
    if (player.shield) {
      if (player.shieldFromDawn) player.shieldFromDawn = false;
      else { player.shield = false; addLog(`${player.name} 的圣盾护体已结束。`, 'system'); }
    }
    if (player.thorns) {
      player.thorns = false;
      addLog(`${player.name} 的荆棘反甲已消散。`, 'system');
    }
    if (player.secretSlot) {
      const expSecret = player.secretSlot;
      const sDef = CARD_DEFS[expSecret.card.id];
      const pillTxt = expSecret.kind === 'bounty' ? '🎯 通缉落空' : '⏳ 期满消散';
      await animateSecretFlipReveal(pIdx, expSecret, pillTxt, 'muted', sid);
      if (sid !== state.sessionId) return;

      if (expSecret.kind === 'bounty') {
        const targetLabel = (expSecret.bountyIds || []).map((id) => `#${id} ${CARD_DEFS[id].name}`).join(' / ');
        addLog(`🎯 密仪翻开【2·逆 叛军通缉】（目标：${targetLabel}）：期满未触发，已移入弃牌堆。`, 'sage');
      } else if (expSecret.kind === 'poison') {
        addLog(`☠ 密仪翻开【${sDef.id}·逆 ${sDef.reversed.name}】：剧毒未触发，已消散移入弃牌堆。`, 'sage');
      } else if (expSecret.kind === 'thorns') {
        addLog(`🌹 密仪翻开【${sDef.id}·逆 ${sDef.reversed.name}】：荆棘反甲期满消散，已移入弃牌堆。`, 'sage');
      }
      await resolvePendingSecretResonance(pIdx, expSecret, sid);
      if (sid !== state.sessionId) return;
    }
    if (opp.bountyIds && opp.bountyIds.length > 0 && opp.bountyBy === pIdx) {
      opp.bountyIds = [];
      opp.bountyBy = -1;
      addLog(`🎯 通缉令落空：${opp.name} 躲过追捕，通缉已失效。`, 'sage');
    }

    const isPlagueLocked = !!player.plagueLockPending;
    player.plagueLockPending = false;
    player.plagueLockActive = isPlagueLocked;

    renderTable();
    setBanner(
      isPlagueLocked ? `${player.name} 受灾厄侵蚀` : `${player.name} 的回合`,
      isPlagueLocked
        ? `第 ${state.turnNumber} 回合 · 灾厄侵蚀（正常摸牌与☀正位出牌，禁用逆位与星辰秘仪）`
        : `第 ${state.turnNumber} 回合 · 摸牌阶段`,
      isPlagueLocked ? 'danger' : 'gold',
      isPlagueLocked ? '灾厄侵蚀 · 禁逆位/秘仪' : ''
    );

    if (state.deck.length === 0) {
      await resolveDeckEmptyShowdown(sid);
      return;
    }

    if (isPlagueLocked) {
      AudioFX.plague();
      addLog(`☠ 灾厄侵蚀生效：${player.name} 本回合不可打出逆位牌且不可发动星辰秘仪（可正常摸牌与正位出牌）。`, 'danger');
    }

    await pause(450);
    if (sid !== state.sessionId) return;

    if (player.sagePending) {
      player.sagePending = false;
      await handleSageDraw(pIdx, sid);
    } else {
      player.hand.push(state.deck.pop());
      AudioFX.draw();
      await animateFlyCard(dom['deck-visual'], pIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'], null, { faceDown: true, duration: 400 });
      if (sid !== state.sessionId) return;
      renderTable();
    }
    if (sid !== state.sessionId) return;

    // 5.0 深渊密仪剧毒特殊处理：若对手密仪槽中 3·逆 暗中染毒的恰好是不可打出的 10 号天使，翻牌揭晓并逼现扣 1✧（若仍处于圣盾保护中则由圣盾抵挡）！
    if (opp.secretSlot && opp.secretSlot.kind === 'poison' && opp.secretSlot.cursedCardUid) {
      const cursedCard = player.hand.find((c) => c.uid === opp.secretSlot.cursedCardUid);
      if (cursedCard && cursedCard.id === 10) {
        const trigSecret = opp.secretSlot;
        if (player.shield) {
          await animateSecretFlipReveal(oppIdx, trigSecret, '🛡 圣盾抵挡！', 'cyan', sid);
          if (sid !== state.sessionId) return;
          AudioFX.playShieldBlock();
          VFX.shieldBlock(pIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel']);
          const gained = state.enableArcanaArts ? gainFate(player, 1, '圣盾格挡') : 0;
          const gainStr = state.enableArcanaArts
            ? (player.fateLockTurns > 0 ? '（受皇权禁筹制裁未获 +1✧）！' : (gained > 0 ? '并凝聚 +1✧！' : '（筹码已满 3✧）！'))
            : '！';
          setBanner('🛡 圣盾抵挡剧毒密仪！', `${player.name} 的圣盾免疫了 ${opp.name} 翻开的【3·逆 剧毒诅咒】${gainStr}`, 'cyan', '圣盾抵挡剧毒');
          addLog(`🛡 ${player.name} 的圣盾抵挡了 ${opp.name} 密仪翻开【3·逆 剧毒诅咒】${gainStr}`, 'shield');
          renderTable();
          await resolvePendingSecretResonance(oppIdx, trigSecret, sid);
          if (sid !== state.sessionId) return;
          await pause(820);
          if (sid !== state.sessionId) return;
        } else {
          await animateSecretFlipReveal(oppIdx, trigSecret, '☠ 剧毒显圣！', 'abyss', sid);
          if (sid !== state.sessionId) return;
          opp.knownOppCardUid = cursedCard.uid;
          opp.uncertainOppCard = null;
          opp.uncertainOppTier = null;
          loseFate(player, 1, '剧毒显圣');
          AudioFX.plague();
          setBanner('☠ 剧毒密仪触发！逼现天使真身！', `${opp.name} 揭开【3·逆 剧毒诅咒】！${player.name} 手中的【10·天使】显形暴露并流失 1✧！`, 'danger', '剧毒显圣 · 天使暴露！');
          addLog(`☠ 剧毒密仪翻开【3·逆 剧毒诅咒】：${player.name} 被下毒的【10·天使】显形暴露并流失 1✧！`, 'danger');
          renderTable();
          await resolvePendingSecretResonance(oppIdx, trigSecret, sid);
          if (sid !== state.sessionId) return;
          await pause(1150);
          if (sid !== state.sessionId) return;
        }
      }
    }

    state.phase = 'awaiting_play';
    state.busy = false;
    renderTable();

    if (player.isAI) {
      setBanner(`${player.name} 审视战局中…`, player.plagueLockActive ? '受【3·灾厄】侵蚀，对手本回合仅可☀正位出牌' : '对手正在推演正/逆位施法、命运天平与秘仪共鸣');
      setHint('对手思考与行动中，请留意战台播报…');
      await pause(state.mode === 'ai-master' ? 920 : 740);
      if (sid !== state.sessionId || state.phase !== 'awaiting_play') return;
      await waitIfPaused(sid);
      if (sid !== state.sessionId || state.phase !== 'awaiting_play') return;

      if (state.isTutorial && window.ArcanaTutorial) {
        const tutAction = window.ArcanaTutorial.getTutorialAiAction(state, pIdx);
        if (tutAction) {
          await executePlayCard(pIdx, tutAction.cardIdx, sid, !!tutAction.reversed);
          return;
        }
      }

      const diff = state.mode === 'ai-master' ? 'master' : 'normal';
      const artPlan = AI.chooseFateArt(state, pIdx, diff);
      if (artPlan) {
        await executeFateArt(pIdx, artPlan.art, sid, artPlan.cardIdx);
        if (sid !== state.sessionId || state.phase !== 'awaiting_play') return;
        await pause(600);
        if (sid !== state.sessionId || state.phase !== 'awaiting_play') return;
        await waitIfPaused(sid);
        if (sid !== state.sessionId || state.phase !== 'awaiting_play') return;
      }

      const action = AI.chooseTurnAction(state, pIdx, diff);
      if (action) {
        await executePlayCard(pIdx, action.cardIdx, sid, !!action.reversed);
      }
    } else if (player.plagueLockActive) {
      setBanner(`☠ ${player.name} 受灾厄侵蚀`, '本回合可正常☀正位出牌（不可切逆位与发动星辰秘仪）', 'danger', '仅可☀正位出牌');
      setHint('☠ 灾厄侵蚀：请选中手牌以☀正位打出（不可切逆位与发动星辰秘仪）');
    } else {
      const tip = '点击选中手牌，可点卡面右上角「🌑 逆」切换逆位效果，或点击左下「星辰秘仪」';
      setBanner(`轮到 ${player.name} 行动`, tip);
      setHint('点击选中手牌，再次点击打出；支持正/逆位双态施法');
      if (state.isTutorial && window.ArcanaTutorial) {
        window.ArcanaTutorial.onPlayerTurnStart(state.turnNumber);
      }
    }
  }

  /**
   * 星辰秘仪（占星术 / 炼金换牌 / 秘银结界）
   */
  async function executeFateArt(pIdx, artId, sid = state.sessionId, aiCardIdx = null) {
    if (sid !== state.sessionId || state.phase !== 'awaiting_play' || state.busy || !state.enableArcanaArts) return;
    if (state.isTutorial && pIdx === 0 && window.ArcanaTutorial && !window.ArcanaTutorial.canUseFateArt(artId)) {
      AudioFX.blocked();
      window.ArcanaTutorial.nudgeInvalidAction();
      return;
    }
    if (state.isTutorial && pIdx === 0 && window.ArcanaTutorial && typeof window.ArcanaTutorial.onActionSubmitted === 'function') {
      window.ArcanaTutorial.onActionSubmitted('fate_art', { artId });
    }
    const player = state.players[pIdx];
    const opp = state.players[1 - pIdx];
    const art = FATE_ARTS[artId];
    if (!art || player.usedFateArtThisTurn || player.plagueLockActive || player.fate < art.cost) return;

    if (artId === 'scry' && state.deck.length < 1) return;
    if (artId === 'transmute' && (state.deck.length < 1 || !player.hand.some((c) => c.id !== 10 && c.uid !== player.cursedCardUid))) return;
    if (artId === 'aegis' && player.shield) return;

    state.busy = true;
    clearPendingConfirm();
    state.selectedCardIndex = null;
    loseFate(player, art.cost, art.name);
    player.usedFateArtThisTurn = true;
    renderTable();

    if (artId === 'scry') {
      AudioFX.sage();
      VFX.intelProbe(pIdx === getViewerIndex() ? (dom['btn-art-scry'] || dom['self-panel']) : dom['opp-panel'], dom['deck-visual'], 'blue');
      Particles.burstAtElement(dom['deck-visual'], '#a99cff', 24);
      const topCard = state.deck[state.deck.length - 1];
      let choice = 'top';
      if (player.isAI) {
        setBanner(`🔮 ${player.name} 发动【占星术】`, '对手窥视牌库顶并调整牌序……', 'purple', '星辰秘仪 · 占星术');
        await pause(820);
        if (sid !== state.sessionId) return;
        choice = AI.chooseScryDecision(state, pIdx, topCard);
      } else {
        choice = await promptScryChoice(topCard);
        if (sid !== state.sessionId) return;
      }
      if (choice === 'bottom' && state.deck.length > 1) state.deck.unshift(state.deck.pop());
      const posText = choice === 'bottom' ? '沉入牌库最底端' : '保留在牌库最顶端';
      setBanner('🔮 占星术完成', `${player.name} 将牌库顶牌${posText}！`, 'purple', `星辰秘仪 · ${posText}`);
      addLog(`🔮 ${player.name} 消耗 1✧ 发动【占星术】，将牌库顶牌${posText}。`, 'sage');
      renderTable();
      await pause(600);
    } else if (artId === 'transmute') {
      let swapIdx = aiCardIdx;
      if (!player.isAI) {
        swapIdx = await promptTransmuteChoice(pIdx);
        if (sid !== state.sessionId) return;
      }
      if (swapIdx === null || swapIdx === undefined || !player.hand[swapIdx] || player.hand[swapIdx].id === 10 || player.hand[swapIdx].uid === player.cursedCardUid) {
        player.fate += art.cost;
        player.usedFateArtThisTurn = false;
        state.busy = false;
        renderTable();
        return;
      }
      AudioFX.shuffle();
      const [oldCard] = player.hand.splice(swapIdx, 1);
      if (opp.knownOppCardUid === oldCard.uid) opp.knownOppCardUid = null;
      if (opp.uncertainOppCard && opp.uncertainOppCard.trackedUid === oldCard.uid) opp.uncertainOppCard = null;
      if (opp.uncertainOppTier && opp.uncertainOppTier.trackedUid === oldCard.uid) opp.uncertainOppTier = null;
      const newCard = state.deck.pop();
      state.deck.push(oldCard);
      state.deck = shuffle(state.deck);

      const handEl = pIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'];
      setBanner(`🔄 ${player.name} 发动【炼金换牌】`, '重铸 1 张手牌！', 'cyan', '星辰秘仪 · 炼金换牌');
      VFX.swapArc(handEl, dom['deck-visual'], 'cyan');
      await animateFlyCard(handEl, dom['deck-visual'], null, { faceDown: true, duration: 360, arc: -26 });
      if (sid !== state.sessionId) return;
      AudioFX.draw();
      await animateFlyCard(dom['deck-visual'], handEl, null, { faceDown: true, duration: 380, arc: 26 });
      if (sid !== state.sessionId) return;

      player.hand.push(newCard);
      Particles.burstAtElement(handEl, '#4ef2d2', 26);
      addLog(`🔄 ${player.name} 消耗 2✧ 发动【炼金换牌】，重铸了 1 张手牌！`, 'sage');
      renderTable();
      await pause(600);
    } else if (artId === 'aegis') {
      player.shield = true;
      player.shieldFromDawn = false;
      AudioFX.playShieldUp();
      VFX.shieldUp(pIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel']);
      Particles.burstAtElement(pIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel'], '#9ee8ff', 40);
      setBanner(`🛡 ${player.name} 发动【秘银结界】`, '展开圣盾护体！', 'cyan', '星辰秘仪 · 圣盾展开');
      addLog(`🛡 ${player.name} 消耗 3✧ 发动【秘银结界】，获得圣盾护体！`, 'shield');
      renderTable();
      await pause(780);
    }

    if (sid !== state.sessionId) return;
    state.busy = false;
    renderTable();
    if (!player.isAI) {
      setHint('星辰秘仪已施展！请继续选择手牌打出');
    }
  }

  function promptScryChoice(topCard, customTitle = '🔮 占星术 · 窥视牌库顶', customSub = '将此牌留在牌库顶，或沉放到牌库最底端') {
    const def = CARD_DEFS[topCard.id];
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'demon-peek-wrap';
      wrap.appendChild(makeCardEl(topCard, { size: 'large', interactive: true }));
      const note = document.createElement('div');
      note.className = 'demon-note';
      note.innerHTML = `牌库最顶端的卡牌是 <strong>【${def.id} · ${def.name}】</strong>，请决定其去向！`;
      wrap.appendChild(note);
      openModal({
        title: customTitle,
        subtitle: customSub,
        bodyEl: wrap,
        closable: false,
        buttons: [
          {
            label: '⬆ 留在牌库顶',
            variant: 'btn-gold',
            attrs: { 'data-scry-choice': 'top' },
            onClick: () => {
              closeModal();
              if (state.isTutorial && window.ArcanaTutorial && typeof window.ArcanaTutorial.onDivinationResolved === 'function') {
                window.ArcanaTutorial.onDivinationResolved('top');
              }
              resolve('top');
            }
          },
          {
            label: '⬇ 沉入牌库底',
            variant: 'btn-ghost',
            attrs: { 'data-scry-choice': 'bottom' },
            onClick: () => {
              closeModal();
              if (state.isTutorial && window.ArcanaTutorial && typeof window.ArcanaTutorial.onDivinationResolved === 'function') {
                window.ArcanaTutorial.onDivinationResolved('bottom');
              }
              resolve('bottom');
            }
          }
        ]
      });
      if (state.isTutorial && window.ArcanaTutorial) {
        window.ArcanaTutorial.onScryModalOpen();
      }
    });
  }

  function promptTransmuteChoice(pIdx) {
    const player = state.players[pIdx];
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'discard-choice-wrap';
      const row = document.createElement('div');
      row.className = 'choice-cards-row';

      player.hand.forEach((c, idx) => {
        const slot = document.createElement('div');
        slot.className = 'choice-card-slot';
        const locked = c.id === 10 || c.uid === player.cursedCardUid;
        const cardEl = makeCardEl(c, { size: 'normal', interactive: !locked, disabled: locked });
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `choice-pick-btn ${locked ? 'is-locked-btn' : ''}`;
        btn.disabled = locked;
        btn.textContent = c.id === 10 ? '✦ 天使不可置换' : (c.uid === player.cursedCardUid ? '☠ 诅咒牌不可换' : `换掉【${c.id}·${CARD_DEFS[c.id].name}】`);
        if (!locked) {
          const pick = () => { AudioFX.click(); closeModal(); resolve(idx); };
          cardEl.addEventListener('click', pick);
          btn.addEventListener('click', pick);
        }
        slot.appendChild(cardEl);
        slot.appendChild(btn);
        row.appendChild(slot);
      });
      wrap.appendChild(row);
      openModal({
        title: '🔄 炼金换牌 · 重铸命运',
        subtitle: '选择 1 张非天使、未受诅咒的手牌洗回牌堆并重摸 1 张',
        bodyEl: wrap,
        closable: false,
        buttons: [{ label: '取消（退还筹码）', variant: 'btn-ghost', onClick: () => { closeModal(); resolve(null); } }]
      });
    });
  }

  async function handleSageDraw(pIdx, sid) {
    const player = state.players[pIdx];
    const maxDraw = state.deepMode && state.decree && state.decree.id === 'astral_tide' ? 4 : 3;
    const drawCount = Math.min(maxDraw, state.deck.length);
    const drawnCards = [];
    for (let i = 0; i < drawCount; i++) drawnCards.push(state.deck.pop());

    AudioFX.sage();
    VFX.intelProbe(pIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel'], dom['deck-visual'], 'blue');
    Particles.burstAtElement(dom['deck-visual'], '#a99cff', 28);

    if (drawCount === 0) return;

    if (drawCount === 1) {
      player.hand.push(drawnCards[0]);
      addLog(`${player.name} 触发【7·祭司】，牌库仅余 1 张直接收入手牌。`, 'sage');
      renderTable();
      await pause(600);
      return;
    }

    let chosenIdx = 0;
    if (player.isAI) {
      setBanner(`${player.name} 发动神谕预见`, `正在检视牌堆顶的 ${drawCount} 张牌……`, 'purple', `祭司 · 摸${drawCount}选1`);
      await pause(920);
      if (sid !== state.sessionId) return;
      if (state.isTutorial && window.ArcanaTutorial) {
        chosenIdx = window.ArcanaTutorial.chooseTutorialSageKeep(drawnCards);
        const kept = drawnCards.splice(chosenIdx, 1)[0];
        player.hand.push(kept);
        for (let i = drawnCards.length - 1; i >= 0; i--) {
          state.deck.push(drawnCards[i]);
        }
        addLog(`${player.name} 发动【7·祭司】神谕预见：检视 ${drawCount} 张保留 1 张，其余 ${drawnCards.length} 张放回牌库。`, 'sage');
        renderTable();
        await pause(380);
        return;
      }
      chosenIdx = AI.chooseSageKeep(state, pIdx, drawnCards);
    } else {
      chosenIdx = await promptSageChoice(pIdx, drawnCards);
      if (sid !== state.sessionId) return;
    }

    player.hand.push(drawnCards.splice(chosenIdx, 1)[0]);
    drawnCards.forEach((c) => state.deck.push(c));
    state.deck = shuffle(state.deck);
    AudioFX.shuffle();
    addLog(`${player.name} 发动【7·祭司】神谕预见：检视 ${drawCount} 张保留 1 张，其余 ${drawnCards.length} 张随机洗回牌堆。`, 'sage');
    renderTable();
    await pause(380);
  }

  function promptSageChoice(pIdx, drawnCards) {
    const player = state.players[pIdx];
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'sage-choice-wrap';
      const cardsRow = document.createElement('div');
      cardsRow.className = 'choice-cards-row';
      let resolved = false;
      drawnCards.forEach((c, idx) => {
        const slot = document.createElement('div');
        slot.className = 'choice-card-slot';
        const cardEl = makeCardEl(c, { size: 'normal', interactive: true, peasantAwakened: state.getPublicPeasantCount() >= 1 });
        const pick = () => {
          if (resolved) return;
          resolved = true;
          AudioFX.click();
          closeModal();
          resolve(idx);
        };
        cardEl.addEventListener('click', pick);
        const label = document.createElement('button');
        label.type = 'button';
        label.className = 'choice-pick-btn';
        label.textContent = '选择保留此牌';
        label.addEventListener('click', pick);
        slot.appendChild(cardEl);
        slot.appendChild(label);
        cardsRow.appendChild(slot);
      });
      wrap.appendChild(cardsRow);
      if (player.hand.length > 0) {
        const cur = player.hand[0];
        const ref = document.createElement('div');
        ref.className = 'sage-current-ref';
        ref.innerHTML = `你当前手中已持有：<strong>【${cur.id} · ${CARD_DEFS[cur.id].name}】</strong>`;
        wrap.appendChild(ref);
      }
      openModal({
        title: `✦ 神谕预见 · 摸 ${drawnCards.length} 选 1`,
        subtitle: '挑选 1 张加入手牌，其余随机洗回牌堆',
        bodyEl: wrap,
        closable: false
      });
    });
  }

  async function inflictHeartLoss(victimIdx, attackerIdx, winTitle, winSummary, sid) {
    const victim = state.players[victimIdx];
    const attacker = state.players[attackerIdx];
    if (state.actionHeartLostPlayers) state.actionHeartLostPlayers.add(victimIdx);
    victim.hearts = Math.max(0, victim.hearts - 1);
    queueResourceFloat(victimIdx, 'heart', '-1❤ 圣心破碎', 'loss');
    AudioFX.playHeartShatter(state.reducedMotion ? 0 : 0.05);
    VFX.heartShatter(victimIdx === getViewerIndex() ? dom['self-hearts'] : dom['opp-hearts']);
    renderTable();

    if (victim.hearts <= 0 || state.deck.length === 0) {
      appendActionEventDetail(`${victim.name} 圣心耗尽`, '💔 绝杀', 'danger');
      await triggerRoundEnd(attackerIdx, winTitle, winSummary);
      return true;
    }
    ensureRoundMetrics().heartReigniteCount++;
    appendActionEventDetail(`${victim.name} 碎 1 心重抽（余 ${victim.hearts} ❤）`, '💔 圣心重燃', 'danger');
    if (victim.hand.length > 0) {
      const lostCard = victim.hand.pop();
      victim.discards.push(lostCard);
      if (attacker.knownOppCardUid === lostCard.uid) attacker.knownOppCardUid = null;
      if (attacker.uncertainOppCard && attacker.uncertainOppCard.trackedUid === lostCard.uid) attacker.uncertainOppCard = null;
      if (attacker.uncertainOppTier && attacker.uncertainOppTier.trackedUid === lostCard.uid) attacker.uncertainOppTier = null;
    }
    victim.hand.push(state.deck.pop());
    const lockedByEmperor = victim.fateLockTurns > 0;
    if (state.enableArcanaArts) gainFate(victim, 1, '破心重燃');
    const fateBonusMsg = lockedByEmperor ? '（受皇权禁筹制裁未获 +1✧）' : '并获 +1✧';
    addLog(`💔 破心重燃！${victim.name} 失去 1 颗圣心（余 ${victim.hearts} ❤），弃旧牌重抽新牌${fateBonusMsg}！`, 'danger');
    renderTable();

    await showDramaticToast('💔 圣心破碎 · 绝地重燃！', `${victim.name} 剩余 ${victim.hearts} ❤，已重抽新手牌${fateBonusMsg}再战！`, 'danger', 1550);
    return sid !== state.sessionId;
  }

  function confirmAndPlayCard(pIdx, cardIdx, forcedReversed = null) {
    if (state.phase !== 'awaiting_play' || state.busy) return;
    const player = state.players[pIdx];
    const card = player.hand[cardIdx];
    if (!card) return;
    const isRev = forcedReversed !== null
      ? !!forcedReversed
      : (state.deepMode && !!(CARD_DEFS[card.id].reversed && state.cardFlipState[card.uid]));
    if (state.isTutorial && pIdx === 0 && window.ArcanaTutorial && !window.ArcanaTutorial.canPlayCard(card, isRev)) {
      AudioFX.blocked();
      window.ArcanaTutorial.nudgeInvalidAction();
      return;
    }
    if (player.plagueLockActive && isRev) {
      AudioFX.blocked();
      setHint(getPlagueReversedBlockedMsg());
      return;
    }
    if (card.id === 9 && isRev && !canUseReversedEmperor(player)) {
      AudioFX.blocked();
      setHint(getReversedEmperorBlockedMsg());
      return;
    }
    if (card.id === 10 && !isRev) {
      AudioFX.blocked();
      setHint(state.deepMode ? getReversedAngelBlockedMsg(player) : '【10 · 天使】不可主动打出，请打出另一张手牌！');
      return;
    }
    if (card.id === 10 && isRev && !canUseReversedAngel(player)) {
      AudioFX.blocked();
      setHint(getReversedAngelBlockedMsg(player));
      return;
    }
    const canMaidBypassCurse = (card.id === 4 && !isRev);
    if (player.cursedCardUid && player.hand.some((c) => c.uid === player.cursedCardUid && c.id !== 10) && card.uid !== player.cursedCardUid && !canMaidBypassCurse) {
      AudioFX.blocked();
      setHint(card.id === 4 && isRev
        ? '☠ 剧毒诅咒生效：4号修女须切回☀正位方可无视锁定解毒，否则必须打出剧毒牌！'
        : '☠ 剧毒诅咒生效：必须打出被诅咒的那张牌！');
      return;
    }
    if (state.isTutorial && pIdx === 0 && window.ArcanaTutorial && typeof window.ArcanaTutorial.onActionSubmitted === 'function') {
      window.ArcanaTutorial.onActionSubmitted('play_card', { cardId: card.id, isReversed: isRev });
    }
    if (!state.isTutorial && pIdx === getViewerIndex() && isRev && (card.id === 9 || card.id === 10)) {
      const actionLabel = card.id === 9 ? '#9·逆 暴君诏令' : '#10·逆 堕天圣裁';
      if (!armOrVerifyConfirm(`play:${card.uid}:rev`, actionLabel)) {
        state.selectedCardIndex = cardIdx;
        if (dom['self-hand']) {
          const cardEl = dom['self-hand'].querySelector(`[data-uid="${card.uid}"]`);
          if (cardEl) cardEl.classList.add('is-armed');
        }
        return;
      }
    } else {
      clearPendingConfirm();
    }
    executePlayCard(pIdx, cardIdx, state.sessionId, isRev);
  }

  /**
   * 正式打出卡牌（支持 ☀ 正位 与 🌑 180° 逆位 双形态！）
   */
  async function executePlayCard(pIdx, cardIdx, sid = state.sessionId, isReversed = false) {
    if (sid !== state.sessionId || state.busy || state.phase === 'gameover' || state.phase === 'round_over') return;
    const player = state.players[pIdx];
    const targetCard = player && player.hand[cardIdx];
    if (!targetCard) return;

    const reversed = !!(state.deepMode && isReversed && CARD_DEFS[targetCard.id].reversed);
    if (player.plagueLockActive && reversed) return;
    if (targetCard.id === 9 && reversed && !canUseReversedEmperor(player)) return;
    if (targetCard.id === 10 && (!reversed || !canUseReversedAngel(player))) return;
    if (
      state.deepMode &&
      player.cursedCardUid &&
      player.hand.some((c) => c.uid === player.cursedCardUid && c.id !== 10) &&
      targetCard.uid !== player.cursedCardUid &&
      !(!reversed && targetCard.id === 4)
    ) {
      return;
    }

    state.busy = true;
    clearPendingConfirm();
    state.phase = 'resolving';
    state.selectedCardIndex = null;

    const oppIdx = 1 - pIdx;
    const opp = state.players[oppIdx];

    const wasCursedSuppressed = false;
    player.suppressEndFate = false;
    const [playedCard] = player.hand.splice(cardIdx, 1);
    const def = CARD_DEFS[playedCard.id];
    const isSecretCast = !!(state.deepMode && reversed && (playedCard.id === 2 || playedCard.id === 3 || playedCard.id === 4));
    const blindSecretForViewer = isSecretCast && pIdx !== getViewerIndex();
    const eventCardLabel = blindSecretForViewer
      ? '🌑 深渊密仪'
      : `#${def.id}·${reversed ? `逆 ${def.reversed.name}` : `正 ${def.skillName}`}`;
    beginActionEvent(state.turnNumber, pIdx, player.name, eventCardLabel, reversed, reversed ? 'sage' : 'play');
    if (blindSecretForViewer) {
      appendActionEventDetail('盖置暗置密仪至密仪槽（真身未知）', '🔮 密仪盖置');
    } else if (isSecretCast) {
      appendActionEventDetail('盖置至己方密仪槽', '🔮 密仪盖置');
    }
    if (opp.knownOppCardUid === playedCard.uid) opp.knownOppCardUid = null;
    if (opp.uncertainOppCard && opp.uncertainOppCard.trackedUid === playedCard.uid) opp.uncertainOppCard = null;
    if (opp.uncertainOppTier && opp.uncertainOppTier.trackedUid === playedCard.uid) opp.uncertainOppTier = null;
    if (player.cursedCardUid === playedCard.uid) player.cursedCardUid = null;
    delete state.cardFlipState[playedCard.uid];

    const peasantPreviouslySeen = state.getPublicPeasantCount();
    const isPeasantAwakened = !reversed && playedCard.id === 1 && peasantPreviouslySeen >= 1;
    state.resolvingCard = isSecretCast ? null : playedCard;

    const resonance = state.deepMode ? detectResonance(player.lastPlayedId, playedCard.id, player.lastPlayedReversed) : null;

    setHint('');
    renderTable();

    AudioFX.playCardDraw();
    VFX.vibrate('light');
    const fromEl = pIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'];
    if (isSecretCast) {
      await animateFlyCard(fromEl, dom['stage-card-slot'], null, {
        duration: 380,
        faceDown: true,
        backVariant: 'abyss',
        easing: 'cubic-bezier(0.18, 1.32, 0.32, 1)'
      });
      if (sid !== state.sessionId) return;

      AudioFX.playCard();
      dom['stage-card-slot'].innerHTML = '';
      const secretStageCard = createSecretBackElement('normal');
      dom['stage-card-slot'].appendChild(secretStageCard);
      VFX.cardSlam(dom['stage-card-slot'], 'abyss');

      if (pIdx === getViewerIndex()) {
        setBanner(
          `你打出了【${def.id} · 🌑 逆位 · ${def.reversed.name}】`,
          '将以统一暗紫色背面盖置入己方密仪槽（对对手完全保密）',
          'purple',
          '深渊密仪 · 暗置'
        );
        addLog(`🔮 你打出了【${def.id}·逆 ${def.reversed.name}】，盖置入己方密仪槽。`, 'sage');
      } else {
        setBanner(
          `${player.name} 盖置了一张【深渊密仪】`,
          '暗紫色密仪已潜入密仪槽，持续至其下回合开始（真身未知）',
          'purple',
          '深渊密仪 · 盖置'
        );
        addLog(`🔮 ${player.name} 打出并盖置了一张【深渊密仪】至密仪槽（真身未知）。`, 'sage');
      }
      await pause(760);
      if (sid !== state.sessionId) return;
    } else {
      await animateFlyCard(fromEl, dom['stage-card-slot'], playedCard, {
        duration: 400,
        reversed,
        easing: 'cubic-bezier(0.18, 1.32, 0.32, 1)'
      });
      if (sid !== state.sessionId) return;

      AudioFX.playCard();
      dom['stage-card-slot'].innerHTML = '';
      const stageCard = makeCardEl(playedCard, { size: 'normal', peasantAwakened: isPeasantAwakened, reversed });
      dom['stage-card-slot'].appendChild(stageCard);
      VFX.cardSlam(dom['stage-card-slot'], reversed ? 'abyss' : 'gold');

      const modeTitle = reversed ? `🌑 逆位 · ${def.reversed.name}` : `☀ 正位 · ${def.name}【${def.skillName}】`;
      const modeDesc = reversed ? def.reversed.shortDesc : def.shortDesc;
      const pillMsg = resonance
        ? `${resonance.icon} 秘仪共鸣 · ${resonance.name}`
        : (reversed
          ? (playedCard.id === 9
            ? '🌑 暴君诏令（消耗 1✧ · 翻转世界）'
            : ((playedCard.id === 1 || playedCard.id === 10) ? '🌑 逆位施法（天平 -2）' : '🌑 逆位施法（天平 -1）'))
          : (isPeasantAwakened ? '🔥 1号市民觉醒！' : '☀ 正位施法（天平 +1）'));

      setBanner(`${player.name} 打出【${def.id} · ${modeTitle}】`, modeDesc, reversed ? 'purple' : 'gold', pillMsg);
      addLog(`${player.name} 打出了【${def.id} · ${modeTitle}】${resonance ? ` [${resonance.name}]` : ''}。`, reversed ? 'sage' : 'play');

      await pause(880);
      if (sid !== state.sessionId) return;
    }

    // =========================================================================
    // 复合结算唯一管道：
    // 1. 支付施法门槛/场地必成效果 + 防御判定（【破防】 / 圣盾 / 【破盾】 / 荆棘反甲前段）
    // 2. 结算卡牌本体效果（若为 2/3/4 逆位则盖置入施法者密仪槽）→ 2.5 统一荆棘反甲反噬判定
    // 3. 结算对手密仪槽对本行动的触发（3·剧毒 / 2·通缉）+ 常规/天象筹码凝聚
    // 4. 结算秘仪共鸣（阶梯升华） → 5. 检查天平临界 → 6. 结算双生同调宿命偏转 → 7. 切回合
    // =========================================================================

    // [1] 施法消耗（9逆位）+ 场地必成效果（暴君诏令翻转世界）
    if (reversed && playedCard.id === 9) {
      loseFate(player, 1, '暴君诏令');
      state.invertedWorld = !state.invertedWorld;
      state.balance = state.invertedWorld ? -4 : 0;
      if (state.invertedWorld) {
        ensureRoundMetrics().invertCount++;
        appendActionEventDetail('强行翻转为【颠倒世界】', '🌑 天平临界', 'abyss');
        AudioFX.playWorldInvert();
        VFX.ultimateCast('tyrant', null, dom['stage-card-slot']);
      } else {
        appendActionEventDetail('强行还原为【正常世界】', '☀ 归衡', 'angel');
        AudioFX.playSanctuary();
        VFX.sanctuary();
      }
      Particles.burstAtElement(dom['stage-arena'], '#e056fd', 56);
      const worldStr = state.invertedWorld ? '🌑 颠倒世界（天平 -4，小点称王！）' : '☀ 正常世界（天平归 0，大点为尊！）';
      addLog(`👑 暴君诏令！${player.name} 消耗 1✧ 强行翻转世界为【${worldStr}】！`, 'danger');
      renderTable();
      triggerWorldInvertEffect(state.invertedWorld);
      await showDramaticToast(
        '👑 暴君诏令 · 乾坤倒转！',
        `场地效果必定生效！世界已瞬间翻转为【${worldStr}】！`,
        state.invertedWorld ? 'abyss' : 'angel',
        1550
      );
      if (sid !== state.sessionId) return;
    }

    const modeTitle = reversed ? `🌑 逆位 · ${def.reversed.name}` : `☀ 正位 · ${def.name}【${def.skillName}】`;
    const isTargeted = reversed
      ? !!(def.reversed && def.reversed.targeted)
      : def.targeted;
    const pierceByJudgment = !!(resonance && resonance.pierceShield);
    const ignoresShieldOnly = !!(reversed && (playedCard.id === 5 || playedCard.id === 8 || playedCard.id === 10));
    const bypassAllDefense = pierceByJudgment;
    let shouldResolveMainEffect = true;
    let triggeredOppThorns = false;
    const isHeavyThorns = isHeavyThornsCard(playedCard.id, reversed);
    const oppHasThorns = !!(opp.thorns || (opp.secretSlot && opp.secretSlot.kind === 'thorns'));

    if (isTargeted && pierceByJudgment && (opp.shield || oppHasThorns)) {
      if (opp.secretSlot && opp.secretSlot.kind === 'thorns') {
        const revealedThorns = opp.secretSlot;
        await animateSecretFlipReveal(oppIdx, revealedThorns, '⚡ 破防击破！', 'cyan', sid);
        if (sid !== state.sessionId) return;
        await resolvePendingSecretResonance(oppIdx, revealedThorns, sid);
        if (sid !== state.sessionId) return;
      }
      AudioFX.playJudgmentChain();
      VFX.judgmentChain(
        dom['stage-card-slot'] || dom['stage-arena'],
        oppIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel']
      );
      Particles.burstAtElement(oppIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel'], '#ff6b8b', 42);
      setBanner('⚡ 审判链 · 【破防】直击！', `正位恶魔探路连携直接穿透 ${opp.name} 的圣盾与荆棘反甲！`, 'danger', '【破防】击破！');
      addLog(`⚡ ${player.name} 触发【审判链】共鸣，【破防】直接击穿了 ${opp.name} 的圣盾/荆棘防御！`, 'angel');
      ensureRoundMetrics().judgmentChainCount++;
      appendActionEventDetail('触发【审判链】穿透防御', '⚡ 共鸣触发', 'angel');
      await pause(1050);
      if (sid !== state.sessionId) return;
    } else if (isTargeted && opp.shield && !bypassAllDefense && !ignoresShieldOnly) {
      shouldResolveMainEffect = false;
      appendActionEventDetail(`被 ${opp.name} 圣盾格挡`, '🛡 圣盾格挡', 'shield');
      AudioFX.playShieldBlock();
      VFX.shieldBlock(oppIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel']);
      const oppLocked = opp.fateLockTurns > 0;
      if (state.enableArcanaArts) gainFate(opp, 1, '圣盾格挡');
      Particles.burstAtElement(oppIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel'], '#9ee8ff', 38);
      const gainStr = state.enableArcanaArts
        ? (oppLocked ? '（受皇权禁筹制裁未获 +1✧）！' : '，并吸收精华凝聚 +1✧！')
        : '！';
      const blockedTargetNote = reversed && playedCard.id === 9 ? '的【削筹与探阶】' : '';
      setBanner('🛡 圣盾格挡！', `${opp.name} 的圣盾免疫了【${def.id}·${modeTitle}】${blockedTargetNote}${gainStr}`, 'cyan', state.enableArcanaArts && !oppLocked ? '圣盾格挡 +1✧' : '圣盾格挡');
      addLog(`🛡 ${opp.name} 的圣盾格挡了【${def.id} · ${modeTitle}】${blockedTargetNote}${gainStr}`, 'shield');
      renderTable();
      await pause(1180);
    } else {
      if (isTargeted && ignoresShieldOnly && opp.shield) {
        AudioFX.emperor();
        Particles.burstAtElement(oppIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel'], '#d95cff', 36);
        setBanner(`⚡ ${modeTitle} · 【破盾】直击！`, `${player.name} 的【${def.id}·${modeTitle}】无视并穿透了 ${opp.name} 的圣盾！`, 'purple', '【破盾】直击');
        addLog(`⚡ ${player.name} 的【${def.id} · ${modeTitle}】触发【破盾】，无视了 ${opp.name} 的圣盾防御！`, 'angel');
        await pause(820);
        if (sid !== state.sessionId) return;
      }
      if (isTargeted && state.deepMode && oppHasThorns && !bypassAllDefense) {
        // 逆位 4·修女「荆棘反甲」触发：若来自密仪槽，先播放翻牌揭晓动画！
        let revealedThorns = null;
        if (opp.secretSlot && opp.secretSlot.kind === 'thorns') {
          revealedThorns = opp.secretSlot;
          await animateSecretFlipReveal(oppIdx, revealedThorns, '🌹 反甲触发！', 'abyss', sid);
          if (sid !== state.sessionId) return;
        }
        triggeredOppThorns = true;
        loseFate(player, 1, '荆棘刺伤');
        if (player.hand[0]) {
          opp.knownOppCardUid = player.hand[0].uid;
          opp.uncertainOppCard = null;
          opp.uncertainOppTier = null;
        }
        AudioFX.playThornsReflect(isHeavyThorns);
        VFX.thornsReflect(
          oppIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel'],
          pIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel'],
          isHeavyThorns
        );
        if (isHeavyThorns) {
          setBanner('🌹 荆棘反甲重反噬触发！', `${player.name} 的进攻行动撞上 ${opp.name} 的【4·逆 荆棘反甲】，失去 1✧ 并暴露手牌（未碎心将反噬碎心）！`, 'danger', '荆棘重反噬触发');
          addLog(`🌹 荆棘反甲揭晓触发！（重反噬）${player.name} 行动遭荆棘刺伤，失去 1✧ 并向 ${opp.name} 暴露手牌！`, 'danger');
          appendActionEventDetail(`撞上荆棘反甲（失1✧并亮牌）`, '🌹 反甲反噬', 'danger');
        } else {
          setBanner('🌹 荆棘反甲轻反噬触发！', `${player.name} 的功能指向行动撞上 ${opp.name} 的【4·逆 荆棘反甲】，仅失去 1✧ 并暴露手牌（免遭碎心）！`, 'danger', '荆棘轻反噬触发');
          addLog(`🌹 荆棘反甲揭晓触发！（轻反噬）${player.name} 功能行动遭荆棘刺伤，仅失去 1✧ 并向 ${opp.name} 暴露手牌（不碎心）！`, 'danger');
          appendActionEventDetail(`撞上荆棘反甲（失1✧并亮牌）`, '🌹 反甲反噬', 'danger');
        }
        renderTable();
        if (revealedThorns) {
          await resolvePendingSecretResonance(oppIdx, revealedThorns, sid);
          if (sid !== state.sessionId) return;
        }
        await pause(700);
        if (sid !== state.sessionId) return;
      }
    }

    // [2] 结算卡牌本体效果（若为成功的深渊密仪 2/3/4·逆，盖置入施法者密仪槽而不入弃牌堆）
    let placedIntoSecret = false;
    state.actionHeartLostPlayers = new Set();
    if (shouldResolveMainEffect && state.phase !== 'gameover' && state.phase !== 'round_over') {
      if (isSecretCast) {
        placedIntoSecret = await placeAbyssSecretCard(pIdx, oppIdx, playedCard, resonance, sid);
        if (sid !== state.sessionId) return;
      } else if (reversed) {
        await resolveReversedCardEffect(pIdx, oppIdx, playedCard, triggeredOppThorns, sid);
      } else {
        await resolveCardEffect(pIdx, oppIdx, playedCard, isPeasantAwakened, triggeredOppThorns, sid);
      }
    }
    const oppLostHeartThisAction = state.actionHeartLostPlayers.has(oppIdx);
    state.actionHeartLostPlayers = null;
    if (sid !== state.sessionId) return;

    // [2.5] 统一荆棘反甲二段重反噬判定：仅直接进攻/处决型卡牌（2·正/6·正/9·正，10·逆已于前段特判）未能直接导致守方碎心时，反噬碎裂进攻方 1 颗圣心
    if (
      triggeredOppThorns &&
      isHeavyThorns &&
      state.phase !== 'gameover' &&
      state.phase !== 'round_over' &&
      !(reversed && playedCard.id === 10) &&
      !oppLostHeartThisAction
    ) {
      addLog(`🌹 荆棘反甲重反噬！${player.name} 的进攻行动未能导致 ${opp.name} 碎心，遭荆棘反噬碎裂 1 颗圣心！`, 'danger');
      await inflictHeartLoss(
        pIdx,
        oppIdx,
        '🌹 荆棘重反噬斩杀！',
        `${player.name} 的进攻行动触发 ${opp.name} 逆位【4·逆 荆棘反甲】且未令守方碎心，反遭碎心败北！`,
        sid
      );
      if (sid !== state.sessionId) return;
    }

    state.resolvingCard = null;
    if (!placedIntoSecret) {
      player.discards.push(playedCard);
      player.lastPlayedId = playedCard.id;
      player.lastPlayedReversed = reversed;
    }
    dom['stage-card-slot'].innerHTML = '';

    if (state.phase === 'gameover' || state.phase === 'round_over') {
      renderTable();
      state.busy = false;
      return;
    }

    // [3] 结算对手密仪槽中针对本行动的 3·逆剧毒 / 2·逆通缉 陷阱（正位 4·修女已在效果阶段净除摧毁；若对手此时仍处于圣盾保护中则由圣盾抵挡）
    if (state.deepMode && opp.secretSlot && !(!reversed && playedCard.id === 4)) {
      if (opp.secretSlot.kind === 'poison' && opp.secretSlot.cursedCardUid === playedCard.uid) {
        const trigSecret = opp.secretSlot;
        if (player.shield) {
          await animateSecretFlipReveal(oppIdx, trigSecret, '🛡 圣盾抵挡！', 'cyan', sid);
          if (sid !== state.sessionId) return;
          AudioFX.playShieldBlock();
          VFX.shieldBlock(pIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel']);
          const gained = state.enableArcanaArts ? gainFate(player, 1, '圣盾格挡') : 0;
          const gainStr = state.enableArcanaArts
            ? (player.fateLockTurns > 0 ? '（受皇权禁筹制裁未获 +1✧）！' : (gained > 0 ? '并吸收凝聚 +1✧！' : '（筹码已满 3✧）！'))
            : '！';
          setBanner('🛡 圣盾抵挡剧毒！', `${player.name} 的圣盾抵挡了 ${opp.name} 翻开的【3·逆 剧毒诅咒】${gainStr}`, 'cyan', '圣盾抵挡剧毒');
          addLog(`🛡 ${player.name} 的圣盾抵挡了 ${opp.name} 密仪翻开【3·逆 剧毒诅咒】${gainStr}`, 'shield');
          renderTable();
          await resolvePendingSecretResonance(oppIdx, trigSecret, sid);
          if (sid !== state.sessionId) return;
        } else {
          await animateSecretFlipReveal(oppIdx, trigSecret, '☠ 剧毒爆发！', 'abyss', sid);
          if (sid !== state.sessionId) return;
          player.suppressEndFate = true;
          const lost = state.enableArcanaArts ? loseFate(player, 1, '剧毒爆发') : 0;
          AudioFX.plague();
          setBanner(
            '☠ 剧毒密仪触发！',
            `${opp.name} 揭开【3·逆 剧毒诅咒】！${player.name} 打出被染毒手牌${lost > 0 ? '，流失 1✧ 并' : '，'}跳过本回合 +1✧ 凝聚！`,
            'danger',
            '剧毒诅咒 · 翻牌揭晓'
          );
          addLog(`☠ 剧毒密仪翻开【3·逆 剧毒诅咒】！${player.name} 打出了被染毒手牌${lost > 0 ? '流失 1✧ 且' : ''}跳过常规 +1✧！`, 'danger');
          renderTable();
          await resolvePendingSecretResonance(oppIdx, trigSecret, sid);
          if (sid !== state.sessionId) return;
        }
      } else if (opp.secretSlot.kind === 'bounty' && (opp.secretSlot.bountyIds || []).includes(playedCard.id)) {
        const trigSecret = opp.secretSlot;
        const targetsStr = (trigSecret.bountyIds || []).map((id) => `#${id} ${CARD_DEFS[id].name}`).join(' / ');
        if (player.shield) {
          await animateSecretFlipReveal(oppIdx, trigSecret, '🛡 圣盾抵挡！', 'cyan', sid);
          if (sid !== state.sessionId) return;
          AudioFX.playShieldBlock();
          VFX.shieldBlock(pIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel']);
          const gained = state.enableArcanaArts ? gainFate(player, 1, '圣盾格挡') : 0;
          const gainStr = state.enableArcanaArts
            ? (player.fateLockTurns > 0 ? '（受皇权禁筹制裁未获 +1✧）！' : (gained > 0 ? '并吸收凝聚 +1✧！' : '（筹码已满 3✧）！'))
            : '！';
          setBanner('🛡 圣盾抵挡通缉！', `${player.name} 的圣盾抵挡了 ${opp.name} 翻开的【2·逆 叛军通缉】（${targetsStr}）${gainStr}`, 'cyan', '圣盾抵挡通缉');
          addLog(`🛡 ${player.name} 的圣盾抵挡了 ${opp.name} 密仪翻开【2·逆 叛军通缉】（通缉：${targetsStr}）${gainStr}`, 'shield');
          renderTable();
          await resolvePendingSecretResonance(oppIdx, trigSecret, sid);
          if (sid !== state.sessionId) return;
        } else {
          await animateSecretFlipReveal(oppIdx, trigSecret, '🎯 通缉引爆！', 'abyss', sid);
          if (sid !== state.sessionId) return;
          AudioFX.guardStrike();
          addLog(`🎯 通缉密仪翻开【2·逆 叛军通缉】（通缉：${targetsStr}）！${player.name} 打出【${playedCard.id}·${def.name}】踩中通缉，惨遭破心！`, 'danger');
          const fatal = await inflictHeartLoss(
            pIdx,
            oppIdx,
            '🎯 通缉令引爆斩杀！',
            `${player.name} 踩中了 ${opp.name} 密仪槽中的【2·逆 叛军通缉】（${playedCard.id}·${def.name}），翻牌破心败北！`,
            sid
          );
          if (fatal || sid !== state.sessionId || state.phase === 'gameover' || state.phase === 'round_over') {
            renderTable();
            state.busy = false;
            return;
          }
          await resolvePendingSecretResonance(oppIdx, trigSecret, sid);
          if (sid !== state.sessionId) return;
        }
      }
    }

    if (state.enableArcanaArts && !(reversed && playedCard.id === 10)) {
      if (player.suppressEndFate) {
        addLog(`☠ 剧毒余毒抑能：${player.name} 本次未能获得常规 +1✧！`, 'sage');
      } else if (player.fateLockTurns > 0) {
        addLog(`⛓ 皇权禁筹制裁生效中：${player.name} 本回合未能获取星辰筹码！`, 'danger');
      } else {
        gainFate(player, 1, '出牌凝聚');
        if (state.deepMode && state.decree && state.decree.id === 'golden_even' && !reversed && playedCard.id % 2 === 0) {
          const gEven = gainFate(player, 1, '黄金律法');
          if (gEven > 0) addLog(`☀ 黄金律法：${player.name} 正位打出偶数牌额外 +1✧！`, 'sage');
        }
        if (state.deepMode && state.decree && state.decree.id === 'shadow_veil' && reversed) {
          const gShadow = gainFate(player, 1, '暗影帷幕');
          if (gShadow > 0) addLog(`🌙 暗影帷幕：${player.name} 打出逆位牌额外 +1✧！`, 'sage');
        }
      }
    }
    if (player.fateLockTurns > 0) {
      player.fateLockTurns = Math.max(0, player.fateLockTurns - 1);
      if (player.fateLockTurns === 0) {
        addLog(`✨ ${player.name} 的皇权禁筹制裁已结束，下回合起可正常获取筹码。`, 'sage');
      }
    }
    player.suppressEndFate = false;

    renderTable();
    if (state.phase === 'gameover' || state.phase === 'round_over') {
      state.busy = false;
      return;
    }

    // [4] 结算非密仪牌的秘仪共鸣（阶梯升华）；密仪牌的共鸣已存至密仪槽，翻牌揭晓时再结算以杜绝信息泄露
    if (!placedIntoSecret && resonance && resonance.pierceShield && !opp.shield && !oppHasThorns) {
      ensureRoundMetrics().judgmentChainCount++;
      appendActionEventDetail('触发【审判链】', '⚡ 共鸣触发');
    }
    if (!placedIntoSecret && resonance && resonance.bonusFate && state.enableArcanaArts) {
      ensureRoundMetrics().ladderCount++;
      appendActionEventDetail('触发【阶梯升华】', '▲ 共鸣触发');
      AudioFX.playResonance('ladder_ascend');
      VFX.resonanceBurst(pIdx === getViewerIndex() ? dom['self-fate-orbs'] : dom['opp-fate-orbs'], 'ladder_ascend');
      if (player.fateLockTurns > 0) {
        addLog(`▲ 阶梯升华共鸣：${player.name} 受皇权禁筹制裁，未能凝聚 +1✧！`, 'sage');
      } else {
        const resGained = gainFate(player, resonance.bonusFate, '阶梯升华');
        if (resGained > 0) {
          addLog(`▲ 阶梯升华共鸣：${player.name} 额外凝聚 +${resGained}✧！`, 'sage');
        } else {
          addLog(`▲ 阶梯升华共鸣：${player.name} 触发顺阶升华（筹码已满 3✧）。`, 'sage');
        }
      }
      renderTable();
    }

    // [5] 检查天平临界（暴君诏令已直接翻转世界，不重复推天平）
    if (state.deepMode && !(reversed && playedCard.id === 9)) {
      const balDelta = reversed ? ((playedCard.id === 1 || playedCard.id === 10) ? -2 : -1) : 1;
      await shiftBalance(balDelta, pIdx, `命运天平变动：${balDelta > 0 ? `+${balDelta}` : balDelta}（当前 ${Math.max(-4, Math.min(4, state.balance + balDelta))}）`, sid);
      if (sid !== state.sessionId) return;
    }

    // [6] 结算非密仪牌的「双生同调 · 宿命偏转」（位于卡牌自身天平变动之后，便于精准决策极限位或临界点）
    if (!placedIntoSecret && resonance && resonance.deflectBalance) {
      await resolveTwinHarmonyDeflect(pIdx, sid);
      if (sid !== state.sessionId) return;
    }

    await finishTurnAndCheckEcho(pIdx, oppIdx, sid);
  }

  async function placeAbyssSecretCard(pIdx, oppIdx, playedCard, resonance, sid) {
    const player = state.players[pIdx];
    const opp = state.players[oppIdx];
    const def = CARD_DEFS[playedCard.id];
    const secretSlotEl = pIdx === getViewerIndex() ? dom['self-secret-slot'] : dom['opp-secret-slot'];
    const pendingRes = resonance && (resonance.bonusFate || resonance.deflectBalance) ? resonance : null;

    let secretData = null;
    if (playedCard.id === 2) {
      let bountyIds = [2, 4];
      if (player.isAI) {
        bountyIds = AI.chooseBountyTargets(state, pIdx);
      } else {
        bountyIds = await promptBountyTargets();
        if (sid !== state.sessionId) return false;
      }
      secretData = {
        card: playedCard,
        kind: 'bounty',
        bountyIds,
        pendingResonance: pendingRes
      };
      if (pIdx === getViewerIndex()) {
        const labelText = bountyIds.map((id) => `#${id} ${CARD_DEFS[id].name}`).join(' 与 ');
        setBanner(`🎯 通缉密仪已盖置：【${labelText}】`, '已以暗紫色背面盖置至己方密仪槽，悬浮可复查真身', 'purple', '深渊密仪 · 盖置');
        addLog(`🎯 己方密仪槽暗藏双通缉目标：【${labelText}】（对对手保密）。`, 'sage');
      }
    } else if (playedCard.id === 3) {
      const targetUid = opp.hand[0] ? opp.hand[0].uid : null;
      secretData = {
        card: playedCard,
        kind: 'poison',
        cursedCardUid: targetUid,
        pendingResonance: pendingRes
      };
      if (pIdx === getViewerIndex()) {
        setBanner('☠ 剧毒密仪已盖置', `已暗中向 ${opp.name} 当前手牌注入剧毒并盖置至密仪槽！`, 'purple', '深渊密仪 · 盖置');
      }
    } else if (playedCard.id === 4) {
      secretData = {
        card: playedCard,
        kind: 'thorns',
        pendingResonance: pendingRes
      };
      if (pIdx === getViewerIndex()) {
        setBanner('🌹 反甲密仪已盖置', '已将【4·逆 荆棘反甲】暗置至己方密仪槽，诱敌指向！', 'purple', '深渊密仪 · 盖置');
      }
    }

    if (!secretData) return false;

    player.secretSlot = secretData;
    dom['stage-card-slot'].innerHTML = '';
    AudioFX.playSecretSet();
    VFX.secretSet(secretSlotEl);
    await animateFlyCard(dom['stage-card-slot'], secretSlotEl, null, { duration: 360, faceDown: true, backVariant: 'abyss', arc: -20 });
    if (sid !== state.sessionId) return true;

    if (pIdx !== getViewerIndex()) {
      setBanner(`🔮 ${player.name} 密仪槽盖置完成`, '暗紫色深渊密仪已伏击在场，请谨慎应对下回合！', 'purple', '深渊密仪待触发');
    }
    Particles.burstAtElement(secretSlotEl, '#d878ff', 22);
    renderTable();
    await pause(520);
    return true;
  }

  async function resolvePendingSecretResonance(ownerIdx, secretData, sid, { negated = false } = {}) {
    if (negated || !secretData || !secretData.pendingResonance) return;
    if (sid !== state.sessionId || state.phase === 'gameover' || state.phase === 'round_over') return;
    const owner = state.players[ownerIdx];
    const res = secretData.pendingResonance;

    if (res.bonusFate && state.enableArcanaArts) {
      ensureRoundMetrics().ladderCount++;
      appendActionEventDetail('密仪揭晓触发【阶梯升华】', '▲ 共鸣触发');
      AudioFX.playResonance('ladder_ascend');
      VFX.resonanceBurst(ownerIdx === getViewerIndex() ? dom['self-fate-orbs'] : dom['opp-fate-orbs'], 'ladder_ascend');
      if (owner.fateLockTurns > 0) {
        addLog(`▲ 阶梯升华共鸣：${owner.name} 受皇权禁筹制裁，未能凝聚 +1✧！`, 'sage');
      } else {
        const resGained = gainFate(owner, res.bonusFate, '阶梯升华');
        if (resGained > 0) {
          addLog(`▲ 密仪揭晓触发【阶梯升华】：${owner.name} 额外凝聚 +${resGained}✧！`, 'sage');
        } else {
          addLog(`▲ 密仪揭晓触发【阶梯升华】：${owner.name}（筹码已满 3✧）。`, 'sage');
        }
      }
      renderTable();
    }

    if (res.deflectBalance) {
      await resolveTwinHarmonyDeflect(ownerIdx, sid);
    }
  }

  function isHeavyThornsCard(cardId, reversed) {
    return reversed ? cardId === 10 : (cardId === 2 || cardId === 6 || cardId === 9);
  }

  /**
   * 4.0+ 核心：全部 1~10 号「🌑 180° 逆位异变效果」精确结算！
   */
  async function resolveReversedCardEffect(pIdx, oppIdx, playedCard, triggeredOppThorns, sid) {
    const player = state.players[pIdx];
    const opp = state.players[oppIdx];

    switch (playedCard.id) {
      case 1: {
        // 🌑 逆位 1·暴民起义：另1张非天使牌与牌库顶互换（若另一张为10号天使则改为凝聚+1✧）；天平推动在阶段5统一结算
        AudioFX.elfSwap();
        if (player.hand.length > 0 && player.hand[0].id !== 10 && state.deck.length > 0) {
          VFX.swapArc(pIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'], dom['deck-visual'], 'violet');
          const oldCard = player.hand[0];
          const topCard = state.deck.pop();
          player.hand[0] = topCard;
          state.deck.push(oldCard);
          if (opp.knownOppCardUid === oldCard.uid) opp.knownOppCardUid = null;
          if (opp.uncertainOppCard && opp.uncertainOppCard.trackedUid === oldCard.uid) opp.uncertainOppCard = null;
          if (opp.uncertainOppTier && opp.uncertainOppTier.trackedUid === oldCard.uid) opp.uncertainOppTier = null;
          addLog(`🌑 暴民起义！${player.name} 将手牌与牌库顶牌置换，并剧烈撼动命运天平！`, 'sage');
        } else if (player.hand.length > 0 && player.hand[0].id === 10) {
          if (state.enableArcanaArts) gainFate(player, 1, '暴民起义');
          const gainNote = player.fateLockTurns > 0 ? '受禁筹制裁未获 +1✧' : '凝聚 +1✧';
          setBanner('🌑 暴民起义 · 天使共鸣', `${player.name} 手持【10·天使】不可置换，改为${gainNote}并撼动天平 -2！`, 'purple', player.fateLockTurns > 0 ? '天平 -2' : '+1✧ · 天平 -2');
          addLog(`🌑 暴民起义！${player.name} 手持【10·天使】不可置换，改为${gainNote}，同时撼动命运天平！`, 'sage');
        } else {
          addLog(`🌑 暴民起义！${player.name} 凝聚深渊之力，剧烈撼动命运天平！`, 'sage');
        }
        renderTable();
        await pause(750);
        break;
      }

      case 2: {
        // 🌑 逆位 2·叛军通缉：发布两个 1~9 号全桌通缉令，对手下回合打出直接破心！
        let bountyIds = [2, 4];
        if (player.isAI) {
          bountyIds = AI.chooseBountyTargets(state, pIdx);
        } else {
          bountyIds = await promptBountyTargets();
          if (sid !== state.sessionId) return;
        }
        opp.bountyIds = bountyIds;
        opp.bountyBy = pIdx;
        AudioFX.guardStrike();
        if (player.isAI) {
          setBanner('🎯 叛军双通缉令发布：【 ? / ? 】！', `${player.name} 秘密选定了两个 1~9 号目标，下回合打出任一通缉牌将直接破心！`, 'danger', '暗藏通缉：? / ?');
          addLog(`🎯 ${player.name} 发布了逆位暗藏双通缉令：【 ? / ? 】！${opp.name} 下回合打出被通缉编号将直接破心！`, 'danger');
        } else {
          const labelText = bountyIds.map((id) => `#${id} ${CARD_DEFS[id].name}`).join(' 与 ');
          setBanner(`🎯 秘密双通缉令已布置：【${labelText}】！`, `${opp.name} 仅看到【 ? / ? 】，下回合打出任一目标将直接破心！`, 'danger', '暗藏通缉：? / ?');
          addLog(`🎯 你秘密发布了逆位双通缉令：【${labelText}】（对对手隐藏为 ? / ?）！`, 'danger');
        }
        renderTable();
        await pause(1000);
        break;
      }

      case 3: {
        // 🌑 逆位 3·剧毒诅咒：给对手当前手牌施加剧毒，下回合必须打出且跳过常规+1✧凝聚！
        AudioFX.plague();
        if (opp.hand.length > 0) {
          opp.cursedCardUid = opp.hand[0].uid;
          setBanner('☠ 剧毒诅咒降临！', `${opp.name} 当前手牌已被下毒：下回合必须打出且不获常规+1✧（若为天使则显形扣1✧）！`, 'danger', '剧毒诅咒 · 抑能');
          addLog(`☠ ${player.name} 向 ${opp.name} 的当前手牌注入【剧毒诅咒】（下回合出牌不获常规 +1✧）！`, 'danger');
        }
        renderTable();
        await pause(960);
        break;
      }

      case 4: {
        // 🌑 逆位 4·荆棘反甲
        player.thorns = true;
        AudioFX.shield();
        Particles.burstAtElement(pIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel'], '#ff627b', 34);
        setBanner('🌹 荆棘反甲展开', `${player.name} 身披荆棘：下回合对手指向你时轻反噬失 1✧ 亮牌，直接进攻未碎心将遭破心反噬！`, 'danger', '荆棘反甲生效');
        addLog(`🌹 ${player.name} 发动逆位【4·荆棘反甲】，诱敌深入（可反噬禁军/骑士/皇帝/堕天圣裁）！`, 'shield');
        renderTable();
        await pause(920);
        break;
      }

      case 5: {
        // 🌑 逆位 5·深渊窃约：无视护盾，同时偷看对手当前手牌与牌堆随机 1 张牌，并可用另 1 张非天使牌与牌堆牌秘密调包！
        AudioFX.demon();
        VFX.intelProbe(dom['stage-card-slot'] || dom['stage-arena'], oppIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'], 'crimson');
        VFX.swapArc(pIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'], dom['deck-visual'], 'violet');
        const oppCard = opp.hand[0] || null;
        const deckRandIdx = state.deck.length > 0 ? Math.floor(Math.random() * state.deck.length) : -1;
        const deckRandCard = deckRandIdx >= 0 ? state.deck[deckRandIdx] : null;

        if (!oppCard && !deckRandCard) {
          setBanner('牌库与对手手牌皆空', '无牌可窥视或调包，改为令天平再向深渊倾斜 -1！', 'purple');
          await shiftBalance(-1, pIdx, '', sid);
          await pause(800);
          break;
        }

        if (oppCard) {
          player.knownOppCardUid = oppCard.uid;
          player.knownOppTier = null;
          player.uncertainOppCard = null;
          player.uncertainOppTier = null;
        }
        const myCard = player.hand[0] || null;
        const prevKnownCardId = myCard && opp.knownOppCardUid === myCard.uid
          ? myCard.id
          : (myCard && opp.uncertainOppCard && opp.uncertainOppCard.trackedUid === myCard.uid ? opp.uncertainOppCard.cardId : null);
        const prevKnownTier = myCard && opp.knownOppTier && opp.knownOppTier.uid === myCard.uid
          ? opp.knownOppTier.isHigh
          : (myCard && opp.uncertainOppTier && opp.uncertainOppTier.trackedUid === myCard.uid ? opp.uncertainOppTier.isHigh : null);

        let swapChoice = 'none'; // 'deck' | 'none'

        if (player.isAI) {
          setBanner(`🌑 ${player.name} 发动【深渊窃约】`, '对手正在偷看你的手牌与牌堆随机牌，并抉择是否秘密调包……', 'purple', '深渊窃约');
          await pause(1000);
          if (sid !== state.sessionId) return;
          swapChoice = AI.chooseDeckSwap(state, pIdx, myCard, deckRandCard);
        } else {
          swapChoice = await promptOppAndDeckSwap(opp, oppCard, myCard, deckRandCard);
          if (sid !== state.sessionId) return;
        }

        const didSwap = !!(swapChoice === 'deck' && deckRandCard && myCard && myCard.id !== 10);
        if (didSwap) {
          state.deck[deckRandIdx] = myCard;
          state.deck = shuffle(state.deck);
          player.hand[0] = deckRandCard;
        }

        // 发动逆位 5 号后，强制将对手此前已标记的施法者底牌置为「待确认状态」（不泄露是否调包）
        const postCard = player.hand[0] || null;
        opp.knownOppCardUid = null;
        opp.knownOppTier = null;
        if (postCard && prevKnownCardId !== null) {
          opp.uncertainOppCard = { cardId: prevKnownCardId, trackedUid: postCard.uid };
          opp.uncertainOppTier = null;
        } else if (postCard && prevKnownTier !== null) {
          opp.uncertainOppCard = null;
          opp.uncertainOppTier = { isHigh: prevKnownTier, trackedUid: postCard.uid };
        } else {
          opp.uncertainOppCard = null;
          opp.uncertainOppTier = null;
        }

        const isViewerCaster = pIdx === getViewerIndex();
        if (isViewerCaster) {
          if (didSwap) {
            AudioFX.elfSwap();
            Particles.burstAtElement(dom['deck-visual'], '#e072ff', 40);
            setBanner('🌑 深渊窃约 · 已与牌堆暗中调包！', `你洞悉了 ${opp.name} 的底牌，并已将原手牌与牌堆暗牌秘密调包。`, 'purple', '已与牌堆暗中调包');
            addLog(`🌑 你发动逆位【5·深渊窃约】，偷看情报并已与牌堆暗中调包。`, 'angel');
          } else {
            setBanner('👁 深渊窃约 · 保留原手牌', `你洞悉了 ${opp.name} 的底牌与牌堆暗牌，选择保留原手牌。`, 'purple', '保留原手牌');
            addLog(`👁 你发动逆位【5·深渊窃约】，偷看情报后选择保留原手牌。`, 'sage');
          }
        } else {
          // 对手视角统一模糊播报与一致特效，绝不泄露是否调包
          Particles.burstAtElement(dom['deck-visual'], '#e072ff', 28);
          const vagueText = `${player.name} 发动了「深渊窃约」，窥视了手牌并可能已完成秘密调包`;
          setBanner('🌑 深渊窃约 · 暗潮涌动', vagueText, 'purple', '深渊窃约');
          addLog(`🌑 ${vagueText}。`, 'sage');
        }
        renderTable();
        await pause(880);
        break;
      }

      case 6: {
        // 🌑 逆位 6·黑骑劫掠：双方亮牌，若己方战力严格低于对手，互换手牌并获圣盾护体；否则仅暴露底牌
        const cA = player.hand[0];
        const cB = opp.hand[0];
        if (!cA || !cB) break;
        const pA = computeBattlePower(pIdx, cA, false);
        const pB = computeBattlePower(oppIdx, cB, false);

        const robbed = pA.total < pB.total;
        await showBlackKnightModal(player, cA, pA, opp, cB, pB, robbed, sid);
        if (sid !== state.sessionId) return;

        if (robbed) {
          player.hand[0] = cB;
          opp.hand[0] = cA;
          player.knownOppCardUid = cA.uid;
          opp.knownOppCardUid = cB.uid;
          player.uncertainOppCard = null;
          player.uncertainOppTier = null;
          opp.uncertainOppCard = null;
          opp.uncertainOppTier = null;
          player.shield = true;
          player.shieldFromDawn = false;
          AudioFX.playShieldUp();
          VFX.shieldUp(pIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel']);
          Particles.burstAtElement(pIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel'], '#9ee8ff', 28);
          addLog(`🌑 黑骑劫掠成功！${player.name} 以弱劫强，夺走了 ${opp.name} 的【${cB.id}·${CARD_DEFS[cB.id].name}】并获得圣盾护体！`, 'angel');
        } else {
          player.knownOppCardUid = cB.uid;
          opp.knownOppCardUid = cA.uid;
          player.uncertainOppCard = null;
          player.uncertainOppTier = null;
          opp.uncertainOppCard = null;
          opp.uncertainOppTier = null;
          addLog(`🌑 黑骑劫掠失败（战力不低于对手），双方各自暴露底牌。`, 'sage');
        }
        renderTable();
        await pause(750);
        break;
      }

      case 7: {
        // 🌑 逆位 7·禁忌回溯：从双方公开弃牌区挑选 1 张 1~8 号牌洗回牌堆并凝聚 +1✧（暂无 1~8 号弃牌时仍凝聚 +1✧）
        const candidates = [];
        state.players.forEach((p, ownerIdx) => {
          p.discards.forEach((c) => {
            if (c.id <= 8) candidates.push({ ownerIdx, card: c });
          });
        });

        if (candidates.length === 0) {
          if (state.enableArcanaArts) gainFate(player, 1, '禁忌回溯');
          const gainText = player.fateLockTurns > 0 ? '受禁筹制裁未获 +1✧' : '凝聚 +1✧';
          setBanner('🌑 禁忌回溯', `弃牌堆暂无 1~8 号牌，直接${gainText}！`, 'purple', player.fateLockTurns > 0 ? '禁忌回溯' : '禁忌回溯 +1✧');
          addLog(`🌑 禁忌回溯：弃牌堆暂无 1~8 号牌，直接${gainText}！`, 'sage');
          renderTable();
          await pause(750);
          break;
        }

        let pickIdx = 0;
        if (player.isAI) {
          pickIdx = AI.chooseGraveyardRevive(state, pIdx, candidates);
        } else {
          pickIdx = await promptGraveyardRevive(candidates);
          if (sid !== state.sessionId) return;
        }

        const chosen = candidates[pickIdx];
        const owner = state.players[chosen.ownerIdx];
        const dIdx = owner.discards.findIndex((c) => c.uid === chosen.card.uid);
        if (dIdx !== -1) {
          const [revived] = owner.discards.splice(dIdx, 1);
          state.deck.push(revived);
          state.deck = shuffle(state.deck); // 随机放回牌堆！
          if (state.enableArcanaArts) gainFate(player, 1, '禁忌回溯');
          const gainNote = player.fateLockTurns > 0 ? '（受禁筹制裁未获 +1✧）' : '并凝聚 +1✧';
          AudioFX.shuffle();
          VFX.swapArc(chosen.ownerIdx === getViewerIndex() ? dom['self-discards'] : dom['opp-discards'], dom['deck-visual'], 'violet');
          Particles.burstAtElement(dom['deck-visual'], '#c39bff', 34);
          setBanner(`🌑 禁忌回溯！【${revived.id}·${CARD_DEFS[revived.id].name}】重归牌堆`, `已洗回牌堆${gainNote}！`, 'purple', player.fateLockTurns > 0 ? '墓地招魂' : '墓地招魂 +1✧');
          addLog(`🌑 ${player.name} 发动逆位【7·禁忌回溯】，将【${revived.id}·${CARD_DEFS[revived.id].name}】洗回牌堆${gainNote}！`, 'sage');
        }
        renderTable();
        await pause(820);
        break;
      }

      case 8: {
        // 🌑 逆位 8·幻影窃取（无视护盾）：夺取 1✧ + 抢夺圣盾；若皆空则探明对手高低阶区间！
        AudioFX.elfSwap();
        const effects = [];
        let stoleFate = false;
        let stoleShield = false;
        if (state.enableArcanaArts && opp.fate > 0) {
          loseFate(opp, 1, '幻影窃取');
          const stoleGained = gainFate(player, 1, '幻影窃取');
          stoleFate = true;
          effects.push(player.fateLockTurns > 0 && stoleGained === 0 ? '削夺对手 1✧（受禁筹制裁己方未获）' : '夺取对手 1 枚星辰筹码（✧）');
        }
        if (opp.shield) {
          opp.shield = false;
          opp.shieldFromDawn = false;
          player.shield = true;
          player.shieldFromDawn = false;
          stoleShield = true;
          AudioFX.playShieldUp();
          VFX.shieldUp(pIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel']);
          effects.push('将对手的圣盾护体移至我方');
        }
        if (effects.length > 0) {
          const pill = stoleFate && stoleShield
            ? '夺 1✧ + 抢圣盾！'
            : stoleShield
              ? '抢夺圣盾！'
              : '窃取 1✧ 筹码！';
          Particles.burstAtElement(pIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel'], '#4ef2d2', 44);
          setBanner('🌑 幻影窃取成功！', `${player.name} 无视护盾，${effects.join('，并')}！`, 'cyan', pill);
          addLog(`🌑 ${player.name} 发动逆位【8·幻影窃取】：${effects.join('，并')}！`, 'angel');
        } else if (opp.hand[0]) {
          const isHigh = opp.hand[0].id >= 6;
          player.knownOppTier = { uid: opp.hand[0].uid, isHigh };
          VFX.intelProbe(dom['stage-card-slot'] || dom['stage-arena'], oppIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'], 'blue');
          const tierStr = isHigh ? '高阶秘仪 (6~10)' : '低阶秘仪 (1~5)';
          setBanner('🌑 幻影窃取 · 探明区间！', `${opp.name} 无筹码也无圣盾，幻影转为探明其手牌属于【${tierStr}】！`, 'cyan', `侦查：${tierStr}`);
          addLog(`🌑 ${player.name} 发动逆位【8·幻影窃取】，对手无筹码无圣盾，转为探明其手牌为【${tierStr}】！`, 'sage');
        } else {
          setBanner('🌑 幻影窃取', `${opp.name} 当前既无筹码也无护盾可窃取。`, 'gold', '无可窃取目标');
          addLog(`🌑 ${player.name} 发动逆位【8·幻影窃取】，但 ${opp.name} 当前无筹码也无护盾。`, 'system');
        }
        renderTable();
        await pause(1020);
        break;
      }

      case 9: {
        // 🌑 逆位 9·暴君诏令（场地翻转已在管道第1段必定生效；此处结算受圣盾与反甲影响的削减 1✧ + 【探阶】）
        const cut = state.enableArcanaArts ? loseFate(opp, 1, '暴君削筹') : 0;
        const oppCard = opp.hand[0];
        let tierStr = '';
        if (oppCard) {
          const isHigh = oppCard.id >= 6;
          player.knownOppTier = { uid: oppCard.uid, isHigh };
          player.uncertainOppTier = null;
          tierStr = isHigh ? '高阶秘仪 (6–10)' : '低阶秘仪 (1–5)';
          VFX.intelProbe(dom['stage-card-slot'] || dom['stage-arena'], oppIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'], 'gold');
        }
        const cutText = cut > 0 ? `削减 ${opp.name} 1✧` : `${opp.name} 无筹码可削`;
        const probeText = tierStr ? `，并对目标执行【探阶】→ ${tierStr}` : '';
        setBanner('👑 暴君诏令 · 威压结算', `${cutText}${probeText}！`, 'purple', tierStr ? `削筹 + 探阶:${oppCard.id >= 6 ? '高阶' : '低阶'}` : '暴君削筹');
        addLog(`👑 ${player.name} 的【暴君诏令】结算：${cutText}${probeText}！`, 'sage');
        renderTable();
        await pause(960);
        break;
      }

      case 10: {
        // 🌑 逆位 10·堕天圣裁（须天平≤0且≥2✧）：无视圣盾击碎对手1心；代价：清空己方筹码、碎除自身圣盾并暴露底牌；若撞上荆棘反甲则优先结算反甲反噬！
        AudioFX.playFallenJudgment();
        VFX.ultimateCast(
          'fallen',
          oppIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel'],
          dom['stage-card-slot']
        );

        const hadShield = player.shield;
        loseFate(player, player.fate, '堕天献祭', { clearAll: true });
        player.shield = false;
        player.shieldFromDawn = false;
        const myRemaining = player.hand[0] || null;
        if (myRemaining) {
          opp.knownOppCardUid = myRemaining.uid;
          opp.knownOppTier = null;
          opp.uncertainOppCard = null;
          opp.uncertainOppTier = null;
        }

        const costParts = ['筹码归零'];
        if (hadShield) costParts.push('自身圣盾碎裂');
        if (myRemaining) costParts.push(`底牌【${myRemaining.id}·${CARD_DEFS[myRemaining.id].name}】暴露`);
        addLog(`🌑 堕天圣裁降临！${player.name} 无视圣盾冲击 ${opp.name} 圣心（代价：${costParts.join('、')}）！`, 'danger');
        renderTable();

        await showDramaticToast(
          '🌑 堕天圣裁 · 天使陨落！',
          `${player.name} 献祭筹码并暴露底牌，降下天罚冲击 ${opp.name} 圣心！`,
          'abyss',
          1550
        );
        if (sid !== state.sessionId) return;

        let endedByThorns = false;
        if (triggeredOppThorns) {
          addLog(`🌹 荆棘反甲先手反噬！${player.name} 的堕天圣裁先遭 ${opp.name} 荆棘反甲碎心（双残血反甲守方胜）！`, 'danger');
          endedByThorns = await inflictHeartLoss(
            pIdx,
            oppIdx,
            '🌹 荆棘反噬 · 守方反杀！',
            `${player.name} 发动【10·堕天圣裁】触发 ${opp.name} 逆位【4·荆棘反甲】，优先结算反噬斩杀进攻方！`,
            sid
          );
        }
        if (!endedByThorns && sid === state.sessionId) {
          await inflictHeartLoss(
            oppIdx,
            pIdx,
            '🌑 堕天圣裁斩杀！',
            `${player.name} 逆位打出【10·堕天圣裁】，献祭筹码与底牌隐秘击碎了 ${opp.name} 的圣心！`,
            sid
          );
        }
        break;
      }
    }
  }

  function promptBountyTargets() {
    return new Promise((resolve) => {
      const selected = [];
      const wrap = document.createElement('div');
      wrap.className = 'bounty-multi-wrap';

      const statusLine = document.createElement('div');
      statusLine.className = 'bounty-pick-status';
      statusLine.textContent = '请任选 2 个不同的通缉编号（已选 0 / 2）';
      wrap.appendChild(statusLine);

      const grid = document.createElement('div');
      grid.className = 'guard-guess-grid';
      const btnMap = {};

      for (let id = 1; id <= 9; id++) {
        const def = CARD_DEFS[id];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'guard-option';
        btn.dataset.bountyId = String(id);
        btn.style.setProperty('--c-accent', '#ee82ff');
        btn.style.setProperty('--c-bg1', '#26102c');
        btn.innerHTML = `<div class="go-num">${id}</div><div class="go-name">${def.name}</div><div class="go-meta">点击选择</div>`;
        btn.addEventListener('click', () => {
          AudioFX.click();
          const existIdx = selected.indexOf(id);
          if (existIdx !== -1) {
            selected.splice(existIdx, 1);
            btn.classList.remove('is-picked');
            btn.querySelector('.go-meta').textContent = '点击选择';
          } else if (selected.length < 2) {
            selected.push(id);
            btn.classList.add('is-picked');
            btn.querySelector('.go-meta').textContent = '✓ 已通缉';
          }
          const labels = selected.map((n) => `#${n} ${CARD_DEFS[n].name}`).join('、');
          statusLine.textContent = selected.length === 2
            ? `已锁定双通缉令：${labels}（点击下方按钮发布，或再点编号改选）`
            : `请任选 2 个不同的通缉编号（已选 ${selected.length} / 2${labels ? `：${labels}` : ''}）`;

          const confirmBtn = dom['modal-footer'].children[0];
          if (confirmBtn) confirmBtn.disabled = selected.length !== 2;
        });
        btnMap[id] = btn;
        grid.appendChild(btn);
      }
      wrap.appendChild(grid);

      openModal({
        title: '🎯 叛军通缉 · 发布两个暗藏通缉令 (1~9)',
        subtitle: '任选两个不同编号（对对手隐藏展示为 ? / ?）：对手下回合打出任一牌将直接碎心！',
        bodyEl: wrap,
        closable: false,
        buttons: [
          {
            label: '发布双通缉令',
            variant: 'btn-gold',
            onClick: () => {
              if (selected.length !== 2) return;
              closeModal();
              resolve(selected.slice().sort((a, b) => a - b));
            }
          }
        ]
      });
      if (dom['modal-footer'].children[0]) {
        dom['modal-footer'].children[0].disabled = true;
      }
    });
  }

  function promptOppAndDeckSwap(opp, oppCard, myCard, deckRandCard) {
    const canSwap = !!(myCard && myCard.id !== 10 && deckRandCard);
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'discard-choice-wrap';

      const row = document.createElement('div');
      row.className = 'choice-cards-row';

      if (oppCard) {
        const oDef = CARD_DEFS[oppCard.id];
        const slot = document.createElement('div');
        slot.className = 'choice-card-slot';
        const tag = document.createElement('div');
        tag.className = 'peek-source-tag opp-peek';
        tag.textContent = `👁 ${opp.name} 手牌`;
        slot.appendChild(tag);
        slot.appendChild(makeCardEl(oppCard, { size: 'normal', interactive: true }));
        const info = document.createElement('div');
        info.className = 'peek-readonly-label';
        info.textContent = `已洞悉：【${oDef.id}·${oDef.name}】`;
        slot.appendChild(info);
        row.appendChild(slot);
      }

      if (deckRandCard) {
        const dDef = CARD_DEFS[deckRandCard.id];
        const slot = document.createElement('div');
        slot.className = 'choice-card-slot';
        const tag = document.createElement('div');
        tag.className = 'peek-source-tag deck';
        tag.textContent = '🃏 牌堆随机暗牌';
        slot.appendChild(tag);
        const cardEl = makeCardEl(deckRandCard, { size: 'normal', interactive: canSwap });
        slot.appendChild(cardEl);
        if (canSwap) {
          const pick = () => { AudioFX.click(); closeModal(); resolve('deck'); };
          cardEl.addEventListener('click', pick);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'choice-pick-btn';
          btn.textContent = `🔄 与牌堆牌调包（换入 ${dDef.id}·${dDef.name}）`;
          btn.addEventListener('click', pick);
          slot.appendChild(btn);
        }
        row.appendChild(slot);
      }

      wrap.appendChild(row);

      const note = document.createElement('div');
      note.className = 'sage-current-ref';
      note.innerHTML = canSwap
        ? `你手中剩余的牌为 <strong>【${myCard.id} · ${CARD_DEFS[myCard.id].name}】</strong>：可与牌堆随机牌秘密调包（并洗匀牌堆），或保留原牌仅记情报！`
        : (!deckRandCard
          ? '牌堆已空，已免费洞悉对手当前手牌！'
          : '你手中剩余的是不可调包的 <strong>【10 · 天使】</strong>，已免费洞悉两项暗牌情报！');
      wrap.appendChild(note);

      openModal({
        title: '🌑 深渊窃约 · 偷看对手手牌与牌堆随机牌',
        subtitle: canSwap ? '已洞悉对手底牌，可选择用手中非天使牌与牌堆牌秘密调包' : '洞悉战局暗牌情报',
        bodyEl: wrap,
        closable: false,
        buttons: [
          { label: canSwap ? '不调包，仅记录情报' : '记下情报', variant: 'btn-ghost', onClick: () => { closeModal(); resolve('none'); } }
        ]
      });
    });
  }

  function promptGraveyardRevive(candidates) {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'discard-choice-wrap';
      const row = document.createElement('div');
      row.className = 'choice-cards-row';
      const list = candidates.slice(-6);
      const offset = candidates.length - list.length;
      list.forEach((item, i) => {
        const slot = document.createElement('div');
        slot.className = 'choice-card-slot';
        const cardEl = makeCardEl(item.card, { size: 'small', interactive: true });
        const pick = () => { AudioFX.click(); closeModal(); resolve(offset + i); };
        cardEl.addEventListener('click', pick);
        const btn = document.createElement('div');
        btn.className = 'choice-pick-btn';
        btn.textContent = `召回【${item.card.id}·${CARD_DEFS[item.card.id].name}】`;
        btn.addEventListener('click', pick);
        slot.appendChild(cardEl);
        slot.appendChild(btn);
        row.appendChild(slot);
      });
      wrap.appendChild(row);
      openModal({
        title: '🌑 禁忌回溯 · 从弃牌堆召回洗入牌堆',
        subtitle: '挑选 1 张已打出的 1~8 号牌召回，并随机放回牌堆！',
        bodyEl: wrap,
        closable: false
      });
    });
  }

  function showBlackKnightModal(pA, cA, powA, pB, cB, powB, robbed, sid) {
    return new Promise(async (resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'showdown-arena';
      wrap.innerHTML = `
        <div class="sd-fighter ${robbed ? 'is-winner' : ''}">
          <div class="sd-name">${pA.name} (劫掠者)</div>
          <div class="sd-card-holder" id="bk-left"></div>
          <div class="sd-score">${powA.total} 战力</div>
        </div>
        <div class="sd-center-vs">
          <div class="sd-clash-icon">🌑</div>
          <div class="sd-verdict">${robbed ? '以弱劫强成功！<br/>互换手牌并获圣盾！' : '战力未低于对手<br/>仅暴露底牌'}</div>
        </div>
        <div class="sd-fighter">
          <div class="sd-name">${pB.name}</div>
          <div class="sd-card-holder" id="bk-right"></div>
          <div class="sd-score">${powB.total} 战力</div>
        </div>
      `;
      wrap.querySelector('#bk-left').appendChild(makeCardEl(cA, { size: 'normal' }));
      wrap.querySelector('#bk-right').appendChild(makeCardEl(cB, { size: 'normal' }));
      openModal({
        title: '🌑 黑骑劫掠 · 以弱夺强',
        subtitle: '若发起方当前战力严格低于对手，立即互换手牌并获得圣盾护体！',
        bodyEl: wrap,
        closable: false
      });
      if (!state.reducedMotion) {
        const leftCardHolder = wrap.querySelector('#bk-left');
        const rightCardHolder = wrap.querySelector('#bk-right');
        const centerVs = wrap.querySelector('.sd-center-vs');
        if (leftCardHolder && rightCardHolder && typeof leftCardHolder.animate === 'function') {
          await Promise.all([
            leftCardHolder.animate(
              [
                { transform: 'translateX(0) rotate(0deg)' },
                { transform: 'translateX(-14px) rotate(-5deg)', offset: 0.45 },
                { transform: 'translateX(42px) scale(1.06)' }
              ],
              { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
            ).finished,
            rightCardHolder.animate(
              [
                { transform: 'translateX(0) rotate(0deg)' },
                { transform: 'translateX(14px) rotate(5deg)', offset: 0.45 },
                { transform: 'translateX(-42px) scale(1.06)' }
              ],
              { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
            ).finished
          ]).catch(() => {});
          if (sid !== state.sessionId) return resolve();
          AudioFX.playDuelClash(robbed ? 'win' : 'draw');
          VFX.duelClash(centerVs || dom['stage-arena'], wrap);
          leftCardHolder.animate(
            [{ transform: 'translateX(42px)' }, { transform: 'translateX(0)' }],
            { duration: 180, easing: 'ease-out' }
          );
          rightCardHolder.animate(
            [{ transform: 'translateX(-42px)' }, { transform: 'translateX(0)' }],
            { duration: 180, easing: 'ease-out' }
          );
        }
      } else {
        AudioFX.playDuelClash(robbed ? 'win' : 'draw');
      }
      await pause(1400);
      if (sid !== state.sessionId) return resolve();
      closeModal();
      resolve();
    });
  }

  function showTwinHarmonyChoiceBar(actorIdx, sid) {
    cleanupTwinHarmonyBar();
    const bar = dom['twin-harmony-bar'];
    if (!bar) return Promise.resolve('holy');

    const bal = state.balance;
    const balStr = bal > 0 ? `+${bal}` : `${bal}`;
    const abyssAtLimit = bal <= -4;
    const holyAtLimit = bal >= 4;

    const abyssSub = abyssAtLimit
      ? '已在 -4 极限 · 改为 +1✧'
      : (bal === -3 ? '天平 → -4（触发颠倒世界！）' : `天平 → ${bal - 1}`);
    const holySub = holyAtLimit
      ? '已在 +4 极限 · 改为 +1✧'
      : (bal === 3
        ? '天平 → +4（触发白昼圣域！）'
        : (state.invertedWorld && bal === -1 ? '天平 → 0（净化颠倒世界！）' : `天平 → ${bal + 1 > 0 ? `+${bal + 1}` : bal + 1}`));

    return new Promise((resolve) => {
      let settled = false;
      const done = (choice) => {
        if (settled) return;
        settled = true;
        cleanupTwinHarmonyBar();
        resolve(choice);
      };
      state.activeTwinHarmonyCleanup = () => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      };

      bar.innerHTML = `
        <div class="thb-head">
          <span>✦ 双生同调 · 宿命偏转</span>
          <span class="thb-cur">当前天平：${balStr}</span>
        </div>
        <div class="thb-actions">
          <button type="button" class="thb-btn is-abyss" data-deflect="abyss">
            <span class="thb-main">🌑 向深渊 -1</span>
            <span class="thb-sub">${abyssSub}</span>
          </button>
          <button type="button" class="thb-btn is-holy" data-deflect="holy">
            <span class="thb-main">☀ 向圣光 +1</span>
            <span class="thb-sub">${holySub}</span>
          </button>
        </div>
      `;
      bar.querySelector('[data-deflect="abyss"]').addEventListener('click', () => {
        if (sid !== state.sessionId) return done(null);
        AudioFX.click();
        done('abyss');
      });
      bar.querySelector('[data-deflect="holy"]').addEventListener('click', () => {
        if (sid !== state.sessionId) return done(null);
        AudioFX.click();
        done('holy');
      });
      if (dom['twin-harmony-overlay']) {
        dom['twin-harmony-overlay'].classList.remove('hidden');
      }
      bar.classList.remove('hidden');
      setHint('✦ 双生同调触发！请在中央浮标自主选择【宿命偏转】方向');
    });
  }

  async function resolveTwinHarmonyDeflect(actorIdx, sid) {
    if (sid !== state.sessionId || state.phase === 'gameover' || state.phase === 'round_over') return;
    const actor = state.players[actorIdx];
    if (!actor) return;
    ensureRoundMetrics().twinCount++;
    appendActionEventDetail('触发【双生同调】偏转天平', '✦ 共鸣触发');
    AudioFX.playResonance('twin_harmony');
    VFX.resonanceBurst(dom['balance-bar-wrap'], 'twin_harmony');

    let choice = 'holy';
    if (actor.isAI) {
      const diff = state.mode === 'ai-master' ? 'master' : 'normal';
      choice = AI.chooseTwinHarmonyDeflect(state, actorIdx, diff);
    } else {
      choice = await showTwinHarmonyChoiceBar(actorIdx, sid);
      if (!choice || sid !== state.sessionId || state.phase === 'gameover' || state.phase === 'round_over') return;
    }

    if (choice === 'abyss') {
      if (state.balance <= -4) {
        const gained = state.enableArcanaArts ? gainFate(actor, 1, '双生同调·深渊极限') : 0;
        const suffix = actor.fateLockTurns > 0 ? '（受皇权禁筹制裁未获 +1✧）' : (gained > 0 ? '改为凝聚 +1✧！' : '（筹码已满 3✧）');
        addLog(`✦ 双生同调【宿命偏转】：天平已在 -4 深渊极限，${actor.name} ${suffix}`, 'sage');
        setBanner('✦ 双生同调 · 极限凝筹', `天平已在 -4 深渊极限，${actor.name} ${suffix}`, 'purple', '宿命偏转 · 极限+1✧');
        renderTable();
        await pause(680);
      } else {
        await shiftBalance(-1, actorIdx, `✦ 双生同调【宿命偏转】：${actor.name} 自主将命运天平推向深渊 -1！`, sid);
      }
    } else {
      if (state.balance >= 4) {
        const gained = state.enableArcanaArts ? gainFate(actor, 1, '双生同调·圣光极限') : 0;
        const suffix = actor.fateLockTurns > 0 ? '（受皇权禁筹制裁未获 +1✧）' : (gained > 0 ? '改为凝聚 +1✧！' : '（筹码已满 3✧）');
        addLog(`✦ 双生同调【宿命偏转】：天平已在 +4 圣光极限，${actor.name} ${suffix}`, 'angel');
        setBanner('✦ 双生同调 · 极限凝筹', `天平已在 +4 圣光极限，${actor.name} ${suffix}`, 'gold', '宿命偏转 · 极限+1✧');
        renderTable();
        await pause(680);
      } else {
        await shiftBalance(1, actorIdx, `✦ 双生同调【宿命偏转】：${actor.name} 自主将命运天平推向圣光 +1！`, sid);
      }
    }
  }

  /**
   * 回合结束：10 号天使隐藏被动「神圣共鸣」+ 圣殿回响续牌 + 终局检查 + 切换回合
   */
  async function finishTurnAndCheckEcho(pIdx, oppIdx, sid) {
    const player = state.players[pIdx];
    const opp = state.players[oppIdx];

    if (state.phase === 'gameover' || state.phase === 'round_over') {
      player.plagueLockActive = false;
      state.busy = false;
      return;
    }

    player.plagueLockActive = false;

    if (opp.hand.length === 0 || player.hand.length === 0) {
      const winnerIdx = player.hand.length > opp.hand.length ? pIdx : oppIdx;
      await triggerRoundEnd(winnerIdx, '手牌归零', `${state.players[1 - winnerIdx].name} 失去所有手牌，${state.players[winnerIdx].name} 赢得本场！`);
      return;
    }

    // 4.0 10号天使隐藏被动【神圣共鸣】：静留手中且当前天平 < +3 时每回合结束牵引天平 +1（最高被动推至 +3，神秘微光供高手读牌！）
    if (state.deepMode && state.balance < 3 && player.hand.some((c) => c.id === 10)) {
      await shiftBalance(1, pIdx, '✨ 圣殿天平隐隐泛起一缕圣辉（+1）……', sid);
      if (sid !== state.sessionId) return;
    }

    // 圣殿回响续牌（牌库 ≤ 4 张首次触发，将 2 张公开非传说弃牌洗回牌库）
    if (state.deepMode && !state.echoTriggered && state.deck.length > 0 && state.deck.length <= 4) {
      const pool = [];
      state.players.forEach((p, ownerIdx) => {
        p.discards.forEach((c) => { if (c.id <= 8) pool.push({ ownerIdx, uid: c.uid }); });
      });
      if (pool.length >= 4) {
        state.echoTriggered = true;
        ensureRoundMetrics().echoCount++;
        appendActionEventDetail('触发【圣殿回响】洗回 2 张弃牌', '⏳ 圣殿回响', 'angel');
        const picked = shuffle(pool).slice(0, 2);
        const names = [];
        picked.forEach((item) => {
          const owner = state.players[item.ownerIdx];
          const idx = owner.discards.findIndex((c) => c.uid === item.uid);
          if (idx !== -1) {
            const [recycled] = owner.discards.splice(idx, 1);
            state.deck.push(recycled);
            names.push(`【${recycled.id}·${CARD_DEFS[recycled.id].name}】`);
          }
        });
        state.deck = shuffle(state.deck);
        AudioFX.angelRevive();
        Particles.burstAtElement(dom['deck-visual'], '#ffe285', 40);
        addLog(`⏳ 圣殿回响降临！弃牌中的 ${names.join('、')} 洗回牌库（余 ${state.deck.length} 张）！`, 'angel');
        renderTable();
        await showDramaticToast('⏳ 圣殿回响 · 时光倒流', `${names.join(' 与 ')} 洗回牌库，终局拉锯再度延展！`, 'angel', 1450);
        if (sid !== state.sessionId) return;
      }
    }

    if (state.deck.length === 0) {
      await resolveDeckEmptyShowdown(sid);
      return;
    }

    if (state.isTutorial && window.ArcanaTutorial) {
      await window.ArcanaTutorial.afterTurnResolved(state, pIdx, sid);
      if (sid !== state.sessionId) return;
    }

    flushActionEvent();
    state.activePlayer = oppIdx;
    state.busy = false;
    await beginTurn(sid);
  }

  /**
   * ☀ 正位经典 1~10 号卡牌效果结算
   */
  async function resolveCardEffect(pIdx, oppIdx, playedCard, isPeasantAwakened, triggeredOppThorns, sid) {
    const player = state.players[pIdx];

    switch (playedCard.id) {
      case 1:
        if (!isPeasantAwakened) {
          const opp = state.players[oppIdx];
          const oppCard = opp && opp.hand[0];
          AudioFX.sage();
          if (oppCard) {
            const isHigh = oppCard.id >= 6;
            player.knownOppTier = { uid: oppCard.uid, isHigh };
            player.uncertainOppTier = null;
            VFX.intelProbe(dom['stage-card-slot'] || dom['stage-arena'], oppIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'], 'gold');
            const tierStr = isHigh ? '高阶 6–10' : '低阶 1–5';
            setBanner('市井密探 · 【探阶】生效', `${player.name} 探明 ${opp.name} 的手牌属于【${tierStr}】！下张 1 号牌将觉醒！`, 'gold', `探阶：${tierStr}`);
            addLog(`弃牌堆尚无 1 号牌，发动「市井密探」对目标执行【探阶】：探明 ${opp.name} 手牌属于【${tierStr}】。`, 'sage');
          } else {
            setBanner('市民 · 潜伏', '目标暂无手牌可探阶。下张 1 号牌将觉醒！', 'gold', '1号牌计数：1/2');
            addLog('弃牌堆尚无 1 号牌，发动「市井密探」（目标无手牌）。', 'system');
          }
          renderTable();
          await pause(820);
        } else {
          await resolveForceDrawAndDiscard(pIdx, oppIdx, { sourceId: 1, revealCards: true, nullifyAngel: false, sid });
        }
        break;
      case 2:
        await resolveGuardEffect(pIdx, oppIdx, triggeredOppThorns, sid);
        break;
      case 3:
        AudioFX.plague();
        await resolvePlagueEffect(pIdx, oppIdx, sid);
        break;
      case 4: {
        const opp = state.players[oppIdx];
        player.shield = true;
        player.shieldFromDawn = false;
        const cleansed = [];
        if (opp && opp.secretSlot && (opp.secretSlot.kind === 'bounty' || opp.secretSlot.kind === 'poison')) {
          const purgedSecret = opp.secretSlot;
          const sDef = CARD_DEFS[purgedSecret.card.id];
          await animateSecretFlipReveal(oppIdx, purgedSecret, '🛡 净除摧毁！', 'cyan', sid);
          if (sid !== state.sessionId) return;
          cleansed.push(`对手密仪【${sDef.id}·逆 ${sDef.reversed.name}】`);
          addLog(`🛡 ${player.name} 发动【4·修女】净除，直接掀开并摧毁了 ${opp.name} 密仪槽中的【${sDef.id}·逆 ${sDef.reversed.name}】！`, 'shield');
        }
        if (player.bountyIds && player.bountyIds.length > 0) {
          player.bountyIds = [];
          player.bountyBy = -1;
          cleansed.push('双通缉令');
        }
        if (player.cursedCardUid || player.suppressEndFate) {
          player.cursedCardUid = null;
          player.suppressEndFate = false;
          cleansed.push('剧毒诅咒');
        }
        if (player.plagueLockActive || player.plagueLockPending) {
          player.plagueLockActive = false;
          player.plagueLockPending = false;
          cleansed.push('灾厄侵蚀');
        }
        AudioFX.playShieldUp();
        VFX.shieldUp(pIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel']);
        Particles.burstAtElement(pIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel'], '#9ee8ff', 36);
        const cleanDesc = cleansed.length > 0 ? `，并净除了${cleansed.join('、')}！` : '，下回合免疫指向性卡牌！';
        setBanner('🛡 圣盾净灵展开', `${player.name} 获得护盾保护${cleanDesc}`, 'cyan', cleansed.length > 0 ? '修女圣盾 · 净除密仪/异常' : '圣盾净灵生效');
        if (cleansed.length > 0 && !cleansed.some((t) => t.startsWith('对手密仪'))) {
          addLog(`🛡 ${player.name} 发动【4·修女】净除了身上的${cleansed.join('、')}！`, 'shield');
        }
        renderTable();
        await pause(920);
        break;
      }
      case 5:
        await resolveDemonEffect(pIdx, oppIdx, sid);
        break;
      case 6:
        await resolveKnightEffect(pIdx, oppIdx, triggeredOppThorns, sid);
        break;
      case 7: {
        player.sagePending = true;
        const sageLocked = player.fateLockTurns > 0;
        if (state.enableArcanaArts) gainFate(player, 1, '神谕预见');
        AudioFX.sage();
        VFX.intelProbe(dom['stage-card-slot'] || dom['stage-arena'], dom['deck-visual'], 'blue');
        Particles.burstAtElement(pIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel'], '#a99cff', 30);
        const cnt = state.deepMode && state.decree && state.decree.id === 'astral_tide' ? 4 : 3;
        const bonusStr = sageLocked ? '（禁筹制裁未获 +1✧），' : '立即 +1✧，';
        setBanner('✦ 神谕预见已铭刻', `${player.name} ${bonusStr}下回合摸 ${cnt} 选 1（中途破心不失效）！`, 'purple', `下回合摸${cnt}选1`);
        addLog(`${player.name} 发动【7 · 祭司】神谕预见：${bonusStr}下回合摸 ${cnt} 选 1（破心不失效）。`, 'sage');
        renderTable();
        await pause(920);
        break;
      }
      case 8:
        await resolveElfSwapEffect(pIdx, oppIdx, sid);
        break;
      case 9:
        AudioFX.emperor();
        await resolveForceDrawAndDiscard(pIdx, oppIdx, { sourceId: 9, revealCards: true, nullifyAngel: true, sid });
        break;
      case 10:
        break;
    }
  }

  async function resolvePlagueEffect(pIdx, oppIdx, sid) {
    const opp = state.players[oppIdx];
    const clearedRes = !!opp.lastPlayedId;
    opp.lastPlayedId = null;
    opp.lastPlayedReversed = false;
    opp.plagueLockPending = true;

    AudioFX.playCard();
    Particles.burstAtElement(oppIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel'], '#57e39c', 28);
    const chainMsg = clearedRes ? `${opp.name} 上牌共鸣记录已清空，` : `${opp.name} `;
    setBanner(
      '☠ 灾厄侵蚀！软控干扰',
      `${chainMsg}下回合不可打出逆位牌与发动星辰秘仪（可正常摸牌与正位出牌）`,
      'gold',
      '禁逆位/秘仪'
    );
    addLog(`☠ 灾厄侵蚀：${chainMsg}下回合不可切逆位与发动星辰秘仪！`, 'sage');
    renderTable();
    await pause(960);
  }

  async function resolveForceDrawAndDiscard(pIdx, oppIdx, { sourceId, revealCards, nullifyAngel, sid }) {
    const player = state.players[pIdx];
    const opp = state.players[oppIdx];
    const srcDef = CARD_DEFS[sourceId];

    if (state.deck.length > 0) {
      opp.hand.push(state.deck.pop());
      AudioFX.draw();
      await animateFlyCard(dom['deck-visual'], oppIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'], null, { faceDown: true, duration: 420 });
      if (sid !== state.sessionId) return;
      addLog(`受【${srcDef.id} · ${srcDef.name}】影响，${opp.name} 摸取 1 张牌（牌库余 ${state.deck.length} 张）。`, 'system');
      renderTable();
      await pause(420);
    } else {
      setBanner('牌库已空', `${opp.name} 无牌可摸，直接面临弃置！`);
      await pause(750);
    }
    if (sid !== state.sessionId || opp.hand.length === 0) return;

    let discardIdx = 0;
    if (player.isAI) {
      setBanner(`${player.name} 发动【${srcDef.id} · ${srcDef.name}】`, revealCards ? '对手正明牌抉择弃置…' : '对手正暗牌盲选弃置…', 'gold', revealCards ? '明牌弃置' : '盲选弃置');
      await pause(960);
      if (sid !== state.sessionId) return;
      discardIdx = revealCards ? AI.chooseRevealedDiscard(state, pIdx, opp.hand, sourceId) : AI.chooseBlindDiscard(state, pIdx, opp.hand);
    } else {
      discardIdx = await promptDiscardOpponentCard(pIdx, oppIdx, { sourceId, revealCards, nullifyAngel });
      if (sid !== state.sessionId) return;
    }

    const [discardedCard] = opp.hand.splice(discardIdx, 1);
    const discDef = CARD_DEFS[discardedCard.id];
    opp.discards.push(discardedCard);
    if (opp.cursedCardUid === discardedCard.uid) opp.cursedCardUid = null;
    if (revealCards) {
      player.knownOppCardUid = opp.hand.length > 0 ? opp.hand[0].uid : null;
      player.knownOppTier = null;
      player.uncertainOppCard = null;
      player.uncertainOppTier = null;
    } else if (player.knownOppCardUid === discardedCard.uid) {
      player.knownOppCardUid = null;
    }
    if (player.uncertainOppCard && player.uncertainOppCard.trackedUid === discardedCard.uid) player.uncertainOppCard = null;
    if (player.uncertainOppTier && player.uncertainOppTier.trackedUid === discardedCard.uid) player.uncertainOppTier = null;

    let emperorExtraMsg = '';
    if (sourceId === 9 && discardedCard.id !== 10 && state.enableArcanaArts && opp.fate > 0) {
      loseFate(opp, 1, '皇权削筹');
      emperorExtraMsg = `（削夺 ${opp.name} 1✧）`;
    }

    AudioFX.playCard();
    setBanner(
      `${opp.name} 弃置了【${discDef.id} · ${discDef.name}】`,
      discardedCard.id === 10
        ? (nullifyAngel ? '👑 皇帝处决天使！失1心、失1✧且2回合禁筹！' : '✦ 触发天使圣恩！重摸 1 张保命并展开圣盾！')
        : `已移入 ${opp.name} 弃牌区${emperorExtraMsg}`,
      discardedCard.id === 10 ? (nullifyAngel ? 'danger' : 'angel') : 'gold'
    );
    addLog(`${player.name} 弃置了 ${opp.name} 的【${discDef.id} · ${discDef.name}】${emperorExtraMsg}！`, discardedCard.id === 10 ? 'angel' : 'play');
    renderTable();
    await pause(980);
    if (sid !== state.sessionId) return;

    if (discardedCard.id === 10) {
      if (nullifyAngel) {
        AudioFX.emperorNullify();
        VFX.ultimateCast('emperor_exec', oppIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel'], dom['stage-card-slot']);
        Particles.burstAtElement(dom['stage-arena'], '#ff4d6d', 56);
        loseFate(opp, 1, '皇权制裁');
        opp.fateLockTurns = Math.max(opp.fateLockTurns || 0, 2);
        addLog(`👑 皇帝处决天使！${opp.name} 的【10 · 天使】庇护失效，失去 1 颗圣心、1✧ 筹码且 2 个回合内不能获取筹码！`, 'win');
        renderTable();
        await showDramaticToast('👑 皇帝处决天使 · 皇权制裁', `${opp.name} 失 1 圣心、失 1✧ 且 2 回合禁获筹码！`, 'danger', 1650);
        if (sid !== state.sessionId) return;
        await inflictHeartLoss(
          oppIdx,
          pIdx,
          '👑 皇帝处决天使！',
          `${player.name} 用【9·皇帝】处决了 ${opp.name} 的【10·天使】，碎裂圣心并施加 2 回合禁筹制裁获胜！`,
          sid
        );
      } else {
        await triggerAngelDeckRescue(oppIdx, { discardAllRemaining: true, sid });
      }
    }
  }

  function promptDiscardOpponentCard(pIdx, oppIdx, { sourceId, revealCards, nullifyAngel }) {
    const opp = state.players[oppIdx];
    const srcDef = CARD_DEFS[sourceId];
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'discard-choice-wrap';
      const row = document.createElement('div');
      row.className = 'choice-cards-row';
      opp.hand.forEach((c, idx) => {
        const slot = document.createElement('div');
        slot.className = 'choice-card-slot';
        const cardEl = makeCardEl(c, { size: 'normal', interactive: true, faceDown: !revealCards });
        const pick = () => { AudioFX.click(); closeModal(); resolve(idx); };
        cardEl.addEventListener('click', pick);
        const btn = document.createElement('div');
        btn.className = 'choice-pick-btn danger';
        if (revealCards && c.id === 10) {
          btn.textContent = nullifyAngel ? '👑 处决天使（失1心+失1✧+2回合禁筹）' : '✦ 弃置（对方重摸并展开圣盾）';
          btn.classList.add(nullifyAngel ? 'emperor-kill' : 'angel-warn');
        } else {
          btn.textContent = revealCards ? `弃置【${c.id}·${CARD_DEFS[c.id].name}】` : `盲选弃置第 ${idx + 1} 张`;
        }
        btn.addEventListener('click', pick);
        slot.appendChild(cardEl);
        slot.appendChild(btn);
        row.appendChild(slot);
      });
      wrap.appendChild(row);
      openModal({
        title: revealCards ? `【${srcDef.id} · ${srcDef.name}】明牌弃置对手手牌` : `【${srcDef.id} · ${srcDef.name}】盲选弃置对手手牌`,
        subtitle: revealCards ? (nullifyAngel ? '若处决 10 号天使，令其失 1 圣心、失 1✧ 且 2 回合禁获筹码！' : '请选择弃置 1 张对手手牌') : '请凭直觉盲选弃置 1 张',
        bodyEl: wrap,
        closable: false
      });
    });
  }

  async function triggerAngelDeckRescue(angelOwnerIdx, { discardAllRemaining = false, sid } = {}) {
    const owner = state.players[angelOwnerIdx];
    const opp = state.players[1 - angelOwnerIdx];
    AudioFX.angelRevive();
    Particles.burstAtElement(angelOwnerIdx === getViewerIndex() ? dom['self-panel'] : dom['opp-panel'], '#fff2b8', 46);

    if (discardAllRemaining && owner.hand.length > 0) {
      const names = [];
      while (owner.hand.length > 0) {
        const extra = owner.hand.pop();
        owner.discards.push(extra);
        names.push(`【${extra.id}·${CARD_DEFS[extra.id].name}】`);
      }
      addLog(`✦ 天使庇护：${owner.name} 弃置其余手牌（${names.join('、')}）。`, 'angel');
    }
    opp.knownOppCardUid = null;
    opp.uncertainOppCard = null;
    opp.uncertainOppTier = null;

    if (state.deck.length === 0) {
      AudioFX.emperorNullify();
      addLog(`💔 牌库已空！${owner.name} 的【10·天使】无牌可摸，直接判负！`, 'danger');
      renderTable();
      await showDramaticToast('✦ 天使陨落 · 无牌可摸！', `牌库已空，${owner.name} 无法从牌库重摸保命，直接败北！`, 'danger', 1600);
      if (sid !== state.sessionId) return;
      await triggerRoundEnd(1 - angelOwnerIdx, '✦ 天使无牌可摸！', `${owner.name} 的【10·天使】被针对弃置，但牌库已空无法重摸保命，直接判负！`);
      return;
    }

    setBanner('✦ 天使圣恩 · 重摸保命！', `${owner.name} 弃置天使不失圣心，从牌库顶重摸 1 张牌！`, 'angel', '圣恩重摸');
    const targetHandEl = angelOwnerIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'];
    await animateFlyCard(dom['deck-visual'], targetHandEl, null, { faceDown: true, duration: 560, arc: -45 });
    if (sid !== state.sessionId) return;

    owner.hand.push(state.deck.pop());
    owner.shield = true;
    // 若在对手回合触发重摸保命，跳过紧接着我方回合开始时的消盾，使圣盾真正守护至下个对手回合结束
    owner.shieldFromDawn = state.activePlayer !== angelOwnerIdx;
    const lockedByEmperor = owner.fateLockTurns > 0;
    if (state.enableArcanaArts) gainFate(owner, 1, '天使庇护');
    AudioFX.draw();
    Particles.burstAtElement(targetHandEl, '#ffd86b', 42);
    const artTag = state.enableArcanaArts ? (lockedByEmperor ? '（因禁筹制裁未获 +1✧）' : '并凝聚 +1✧') : '';
    addLog(`✦ ${owner.name} 触发【10 · 天使】圣恩保命！从牌库顶重摸 1 张牌、展开圣盾护体${artTag}（不失圣心，牌库余 ${state.deck.length} 张）！`, 'angel');
    renderTable();
    await showDramaticToast('✦ 天使庇护 · 重摸保命', `${owner.name} 不失圣心重摸 1 张新牌，立即展开圣盾护体${artTag}！`, 'angel', 1500);
  }

  async function resolveGuardEffect(pIdx, oppIdx, triggeredOppThorns, sid) {
    const player = state.players[pIdx];
    const opp = state.players[oppIdx];

    let guessId = 1;
    if (player.isAI) {
      setBanner(`${player.name} 举起长戟审视…`, '对手正在猜测你的手牌编号', 'gold', '禁军审讯');
      await pause(920);
      if (sid !== state.sessionId) return;
      guessId = AI.chooseGuardGuess(state, pIdx, state.mode === 'ai-master' ? 'master' : 'normal');
    } else {
      guessId = await promptGuardGuess(pIdx);
      if (sid !== state.sessionId) return;
    }

    const guessDef = CARD_DEFS[guessId];
    AudioFX.guardStrike();
    setBanner(`${player.name} 宣告猜测：【${guessDef.id} · ${guessDef.name}】！`, '核验对方手牌……', 'gold', `指认：${guessDef.id}·${guessDef.name}`);
    addLog(`${player.name} 使用【2 · 禁军】禁军审讯，猜测 ${opp.name} 为【${guessDef.id} · ${guessDef.name}】！`, 'play');
    await pause(1020);
    if (sid !== state.sessionId) return;

    const oppCard = opp.hand[0];
    if (oppCard && oppCard.id === guessId) {
      if (oppCard.id === 10) {
        opp.hand.pop();
        opp.discards.push(oppCard);
        player.knownOppCardUid = null;
        player.knownOppTier = null;
        player.uncertainOppCard = null;
        player.uncertainOppTier = null;
        setBanner('⚔ 猜中天使！触发圣恩重摸！', `${opp.name} 弃置【10 · 天使】重摸保命！`, 'angel');
        addLog(`🎯 禁军审讯猜中了 ${opp.name} 的【10 · 天使】！触发重摸保命！`, 'angel');
        renderTable();
        await pause(880);
        if (sid !== state.sessionId) return;
        await triggerAngelDeckRescue(oppIdx, { discardAllRemaining: false, sid });
        if (sid !== state.sessionId) return;
        if (state.phase !== 'gameover' && state.phase !== 'round_over' && state.enableArcanaArts) {
          if (player.fateLockTurns > 0) {
            addLog(`🎯 ${player.name} 识破天使真身，但受皇权禁筹制裁未能获得 +1✧！`, 'sage');
          } else {
            gainFate(player, 1, '识破天使');
            addLog(`🎯 ${player.name} 识破天使真身，额外凝聚 +1✧！`, 'sage');
          }
          renderTable();
        }
      } else {
        Particles.burstAtElement(dom['stage-arena'], '#7cb5e8', 50);
        addLog(`🎯 精准命中！${opp.name} 的手牌正是【${oppCard.id} · ${CARD_DEFS[oppCard.id].name}】！`, 'win');
        await inflictHeartLoss(oppIdx, pIdx, '⚔ 禁军精准斩杀！', `${player.name} 用【2·禁军】猜中了 ${opp.name} 的【${oppCard.id}·${CARD_DEFS[oppCard.id].name}】！`, sid);
      }
    } else {
      let tierText = '';
      if (oppCard) {
        const isHigh = oppCard.id >= 6;
        player.knownOppTier = { uid: oppCard.uid, isHigh };
        player.uncertainOppTier = null;
        VFX.intelProbe(dom['stage-card-slot'] || dom['stage-arena'], oppIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'], 'gold');
        tierText = `【探阶】探明：目标手牌属于【${isHigh ? '高阶 6–10' : '低阶 1–5'}】！`;
      }
      setBanner('禁军落空 · 【探阶】生效', tierText || `${opp.name} 的手牌并非【${guessDef.id} · ${guessDef.name}】。`, 'gold', oppCard ? (oppCard.id >= 6 ? '探阶：高阶 6–10' : '探阶：低阶 1–5') : '猜测落空');
      addLog(`猜测落空（非【${guessDef.id} · ${guessDef.name}】）。${tierText ? `🔍 ${tierText}` : ''}`, 'sage');
      renderTable();
      await pause(940);
    }
  }

  function promptGuardGuess(pIdx = 0, customTitle = '⚔ 禁军审讯 · 猜测对方手牌') {
    const seen = {};
    for (let id = 1; id <= 10; id++) seen[id] = 0;
    state.players.forEach((p) => p.discards.forEach((c) => seen[c.id]++));
    if (state.resolvingCard) seen[state.resolvingCard.id]++;

    const player = state.players[pIdx];
    const opp = state.players[1 - pIdx];
    const oppCard = opp && opp.hand[0];
    const activeTier = player && player.knownOppTier && oppCard && player.knownOppTier.uid === oppCard.uid
      ? player.knownOppTier
      : null;

    return new Promise((resolve) => {
      const grid = document.createElement('div');
      grid.className = 'guard-guess-grid';
      for (let id = 1; id <= 10; id++) {
        const def = CARD_DEFS[id];
        const left = def.count - seen[id];
        const outOfTier = activeTier ? (activeTier.isHigh ? id < 6 : id >= 6) : false;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.guessId = String(id);
        btn.className = `guard-option ${left === 0 || outOfTier ? 'is-unlikely' : ''}`;
        btn.style.setProperty('--c-accent', def.palette.accent);
        btn.style.setProperty('--c-bg1', def.palette.bg1);
        const meta = left === 0 ? '已全出' : (outOfTier ? '非此区间' : `未见 ${left}/${def.count}`);
        btn.innerHTML = `<div class="go-num">${id}</div><div class="go-name">${def.name}</div><div class="go-meta">${meta}</div>`;
        btn.addEventListener('click', () => {
          AudioFX.click();
          closeModal();
          if (state.isTutorial && pIdx === 0 && window.ArcanaTutorial && typeof window.ArcanaTutorial.onGuardGuessResolved === 'function') {
            window.ArcanaTutorial.onGuardGuessResolved(id);
          }
          resolve(id);
        });
        grid.appendChild(btn);
      }
      openModal({
        title: customTitle,
        subtitle: activeTier
          ? `🔍 侦查情报生效：目标手牌在【${activeTier.isHigh ? '高阶 6~10' : '低阶 1~5'}】区间！`
          : '猜中碎1圣心（猜10则迫其弃10重摸并+1✧）；猜错将探明高/低阶区间',
        bodyEl: grid,
        closable: false
      });
      if (state.isTutorial && pIdx === 0 && window.ArcanaTutorial) {
        window.ArcanaTutorial.onGuardModalOpen(grid);
      }
    });
  }

  async function resolveDemonEffect(pIdx, oppIdx, sid) {
    const player = state.players[pIdx];
    const opp = state.players[oppIdx];
    const oppCard = opp.hand[0];
    if (!oppCard) return;

    AudioFX.demon();
    VFX.intelProbe(dom['stage-card-slot'] || dom['stage-arena'], oppIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'], 'crimson');
    Particles.burstAtElement(dom['stage-arena'], '#ff5d73', 32);
    player.knownOppCardUid = oppCard.uid;
    player.knownOppTier = null;
    player.uncertainOppCard = null;
    player.uncertainOppTier = null;
    addLog(`${player.name} 发动【5 · 恶魔】，窥视了 ${opp.name} 的当前手牌。`, 'play');

    if (player.isAI) {
      setBanner('👁 恶魔契约 · 窥视底牌', `${player.name} 偷看了你的当前手牌！`, 'danger', '洞察手牌');
      await pause(1180);
    } else {
      await new Promise((resolve) => {
        const wrap = document.createElement('div');
        wrap.className = 'discard-choice-wrap';
        const row = document.createElement('div');
        row.className = 'choice-cards-row';

        const def = CARD_DEFS[oppCard.id];
        const slot = document.createElement('div');
        slot.className = 'choice-card-slot';
        const tag = document.createElement('div');
        tag.className = 'peek-source-tag opp-peek';
        tag.textContent = `👁 ${opp.name} 手牌`;
        slot.appendChild(tag);
        slot.appendChild(makeCardEl(oppCard, { size: 'normal', interactive: true }));
        const lbl = document.createElement('div');
        lbl.className = 'peek-readonly-label';
        lbl.textContent = `【${def.id} · ${def.name}】`;
        slot.appendChild(lbl);
        row.appendChild(slot);

        wrap.appendChild(row);
        if (state.deepMode) {
          const note = document.createElement('div');
          note.className = 'sage-current-ref';
          note.innerHTML = '✦ 恶魔契约：下回合打出 <strong>2·禁军 / 6·骑士 / 9·皇帝</strong> 可触发 ⚡审判链穿透圣盾与荆棘！';
          wrap.appendChild(note);
        }
        openModal({
          title: '👁 恶魔契约 · 洞察底牌',
          subtitle: `洞悉 ${opp.name} 当前手牌`,
          bodyEl: wrap,
          closable: false,
          buttons: [{
            label: '记下了',
            variant: 'btn-gold',
            id: 'btn-demon-confirm',
            onClick: () => {
              closeModal();
              if (state.isTutorial && pIdx === 0 && window.ArcanaTutorial && typeof window.ArcanaTutorial.onDemonModalResolved === 'function') {
                window.ArcanaTutorial.onDemonModalResolved();
              }
              resolve();
            }
          }]
        });
        if (state.isTutorial && pIdx === 0 && window.ArcanaTutorial) {
          window.ArcanaTutorial.onDemonModalOpen();
        }
      });
    }
    if (sid !== state.sessionId) return;
    renderTable();
  }

  /**
   * 4.0 战力计算（支持 🌑 颠倒世界大小反转 + 天象法则 + 圣心领先！）
   */
  function computeBattlePower(pIdx, card, isEndgame) {
    const p = state.players[pIdx];
    const opp = state.players[1 - pIdx];
    const isInverted = state.deepMode && state.invertedWorld;
    const base = isInverted ? 11 - card.id : card.id;
    const bonuses = [];
    if (isInverted) bonuses.push(`🌑颠倒${base}(原${card.id})`);
    let total = base;

    if (isInverted && state.decree && state.decree.id === 'shadow_veil' && card.id <= 4) {
      total += 1;
      bonuses.push('🌙暗影+1');
    }
    if (isEndgame && state.deepMode && p.hearts > opp.hearts) {
      total += 1;
      bonuses.push('❤圣心+1');
    }
    return { base, total, bonuses };
  }

  async function resolveKnightEffect(pIdx, oppIdx, triggeredOppThorns, sid) {
    const pA = state.players[pIdx];
    const pB = state.players[oppIdx];
    const cA = pA.hand[0];
    const cB = pB.hand[0];
    if (!cA || !cB) return;

    AudioFX.knightClash();
    addLog(`⚔ ${pA.name} 发起【6 · 骑士】决斗！`, 'play');

    const result = await showShowdownModal({
      title: state.invertedWorld ? '🌑 颠倒世界 · 骑士荣耀决斗' : '⚔ 骑士荣耀决斗',
      subtitle: state.invertedWorld ? '颠倒世界生效中：原点数越小战力越强！' : '双方亮出剩余手牌比拼战力，败者碎裂 1 颗圣心！',
      leftIdx: pIdx,
      leftCard: cA,
      rightIdx: oppIdx,
      rightCard: cB,
      isEndgame: false,
      sid
    });
    if (sid !== state.sessionId) return;

    if (result === 'left') {
      if (state.enableArcanaArts) gainFate(pA, 1, '骑士凯旋');
      await inflictHeartLoss(oppIdx, pIdx, '⚔ 骑士决斗凯旋！', `${pA.name}（${cA.id}·${CARD_DEFS[cA.id].name}）在骑士决斗中击败了 ${pB.name}（${cB.id}·${CARD_DEFS[cB.id].name}）！`, sid);
    } else if (result === 'right') {
      if (state.enableArcanaArts) gainFate(pB, 1, '骑士反杀');
      await inflictHeartLoss(pIdx, oppIdx, '⚔ 骑士决斗反杀！', `${pB.name}（${cB.id}·${CARD_DEFS[cB.id].name}）反杀了发起决斗的 ${pA.name}（${cA.id}·${CARD_DEFS[cA.id].name}）！`, sid);
    } else {
      pA.knownOppCardUid = cB.uid;
      pB.knownOppCardUid = cA.uid;
      pA.uncertainOppCard = null;
      pA.uncertainOppTier = null;
      pB.uncertainOppCard = null;
      pB.uncertainOppTier = null;
      if (triggeredOppThorns) {
        setBanner('骑士决斗 · 平手', '双方战力相等，但未能击破荆棘反甲，即将触发反噬！', 'danger', '平手 · 触发反噬');
        addLog(`⚔ 骑士决斗平局，双方收回手牌（${pA.name} 未令守方碎心，将触发荆棘反噬）。`, 'danger');
        renderTable();
        await pause(680);
        return;
      }
      pA.shield = true;
      pA.shieldFromDawn = false;
      setBanner('骑士决斗 · 平手休战', '双方战力相等，发起方获得圣盾防反杀！', 'gold', '平手 · 获得圣盾');
      addLog(`⚔ 骑士决斗平局，双方收回手牌，${pA.name} 获得圣盾保护。`, 'shield');
      renderTable();
      await pause(820);
    }
  }

  async function resolveElfSwapEffect(pIdx, oppIdx, sid) {
    const player = state.players[pIdx];
    const opp = state.players[oppIdx];
    if (player.hand.length === 0 || opp.hand.length === 0) return;
    AudioFX.elfSwap();
    setBanner('✦ 主教秘仪 · 移形换影', `${player.name} 与 ${opp.name} 互换了手牌，并获得圣盾保护！`, 'cyan', '换牌 · 获得圣盾');

    const selfEl = pIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'];
    const oppEl = oppIdx === getViewerIndex() ? dom['self-hand'] : dom['opp-hand'];
    VFX.swapArc(selfEl, oppEl, 'cyan');
    await Promise.all([
      animateFlyCard(selfEl, oppEl, null, { faceDown: true, duration: 520, arc: -44 }),
      animateFlyCard(oppEl, selfEl, null, { faceDown: true, duration: 520, arc: 44 })
    ]);
    if (sid !== state.sessionId) return;

    const myOld = player.hand[0];
    const oppOld = opp.hand[0];
    player.hand[0] = oppOld;
    opp.hand[0] = myOld;
    player.knownOppCardUid = myOld.uid;
    opp.knownOppCardUid = oppOld.uid;
    player.knownOppTier = null;
    opp.knownOppTier = null;
    player.uncertainOppCard = null;
    player.uncertainOppTier = null;
    opp.uncertainOppCard = null;
    opp.uncertainOppTier = null;
    player.shield = true;
    player.shieldFromDawn = false;
    AudioFX.playShieldUp();
    VFX.shieldUp(selfEl);
    Particles.burstAtElement(selfEl, '#4ef2d2', 24);
    Particles.burstAtElement(oppEl, '#4ef2d2', 24);
    addLog(`✦ ${player.name} 发动【8 · 主教】移形换影，与 ${opp.name} 互换手牌并获得圣盾保护！`, 'shield');
    renderTable();
    await pause(900);
  }

  async function resolveDeckEmptyShowdown(sid) {
    const p0 = state.players[0];
    const p1 = state.players[1];
    const c0 = p0.hand[0];
    const c1 = p1.hand[0];

    setBanner(
      state.invertedWorld ? '🌑 颠倒终局 · 战力决战！' : '牌库耗尽 · 终局战力决战！',
      state.invertedWorld ? '颠倒世界生效：原点数越小战力越强！' : '综合比拼最终战力！',
      state.invertedWorld ? 'purple' : 'gold'
    );
    addLog('牌库已归零！进入终局战力决战！', 'system');
    await pause(750);
    if (sid !== state.sessionId) return;

    const result = await showShowdownModal({
      title: state.invertedWorld ? '🌑 颠倒世界 · 牌库归零决战' : '⚖ 牌库归零 · 终局战力决战',
      subtitle: state.invertedWorld ? '颠倒世界生效：1号市民(10战力)称王！叠加天象与圣心威势！' : '综合比拼手牌点数、天象法则与圣心领先！',
      leftIdx: 0,
      leftCard: c0,
      rightIdx: 1,
      rightCard: c1,
      isEndgame: true,
      sid
    });
    if (sid !== state.sessionId) return;

    if (result === 'left') await triggerRoundEnd(0, '⚖ 终局决战获胜！', `${p0.name}（${c0.id}·${CARD_DEFS[c0.id].name}）总战力压倒 ${p1.name}（${c1.id}·${CARD_DEFS[c1.id].name}）！`);
    else if (result === 'right') await triggerRoundEnd(1, '⚖ 终局决战获胜！', `${p1.name}（${c1.id}·${CARD_DEFS[c1.id].name}）总战力压倒 ${p0.name}（${c0.id}·${CARD_DEFS[c0.id].name}）！`);
    else await triggerRoundEnd(-1, '⚖ 终局平分秋色！', '双方终局总战力完全一致，本场平局！');
  }

  function showShowdownModal({ title, subtitle, leftIdx, leftCard, rightIdx, rightCard, isEndgame, sid }) {
    const leftPlayer = state.players[leftIdx];
    const rightPlayer = state.players[rightIdx];
    const pLeft = computeBattlePower(leftIdx, leftCard, isEndgame);
    const pRight = computeBattlePower(rightIdx, rightCard, isEndgame);

    return new Promise(async (resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'showdown-arena';
      wrap.innerHTML = `
        <div class="sd-fighter" id="sd-left">
          <div class="sd-name">${leftPlayer.name}</div>
          <div class="sd-card-holder" id="sd-left-card"></div>
          <div class="sd-score" id="sd-left-score">? 战力</div>
          <div class="sd-bonuses" id="sd-left-bonuses"></div>
        </div>
        <div class="sd-center-vs">
          <div class="sd-clash-icon">${state.invertedWorld ? '🌑' : '⚔'}</div>
          <div class="sd-verdict" id="sd-verdict">翻牌比拼中…</div>
        </div>
        <div class="sd-fighter" id="sd-right">
          <div class="sd-name">${rightPlayer.name}</div>
          <div class="sd-card-holder" id="sd-right-card"></div>
          <div class="sd-score" id="sd-right-score">? 战力</div>
          <div class="sd-bonuses" id="sd-right-bonuses"></div>
        </div>
      `;

      const invLeft = getInvertedCardDisplayInfo(leftCard.id);
      const invRight = getInvertedCardDisplayInfo(rightCard.id);
      const leftEl = createCardElement(leftCard, {
        size: 'normal',
        faceDown: true,
        invertedPower: invLeft ? invLeft.power : null,
        invertedBonusTip: invLeft ? invLeft.bonusTip : ''
      });
      const rightEl = createCardElement(rightCard, {
        size: 'normal',
        faceDown: true,
        invertedPower: invRight ? invRight.power : null,
        invertedBonusTip: invRight ? invRight.bonusTip : ''
      });
      wrap.querySelector('#sd-left-card').appendChild(leftEl);
      wrap.querySelector('#sd-right-card').appendChild(rightEl);
      openModal({ title, subtitle, bodyEl: wrap, closable: false });

      await pause(560);
      if (sid !== state.sessionId) return resolve('draw');
      AudioFX.draw();
      leftEl.classList.remove('is-facedown');
      wrap.querySelector('#sd-left-score').textContent = `${pLeft.total} 战力`;
      wrap.querySelector('#sd-left-bonuses').textContent = pLeft.bonuses.length ? pLeft.bonuses.join(' ') : `基础 ${pLeft.base} 点`;

      await pause(540);
      if (sid !== state.sessionId) return resolve('draw');
      AudioFX.draw();
      rightEl.classList.remove('is-facedown');
      wrap.querySelector('#sd-right-score').textContent = `${pRight.total} 战力`;
      wrap.querySelector('#sd-right-bonuses').textContent = pRight.bonuses.length ? pRight.bonuses.join(' ') : `基础 ${pRight.base} 点`;

      await pause(620);
      if (sid !== state.sessionId) return resolve('draw');

      const verdictEl = wrap.querySelector('#sd-verdict');
      const leftBox = wrap.querySelector('#sd-left');
      const rightBox = wrap.querySelector('#sd-right');
      const leftHolder = wrap.querySelector('#sd-left-card');
      const rightHolder = wrap.querySelector('#sd-right-card');
      const centerVs = wrap.querySelector('.sd-center-vs');
      let outcome = 'draw';

      if (pLeft.total > pRight.total) outcome = 'left';
      else if (pRight.total > pLeft.total) outcome = 'right';
      else if (state.deepMode && state.decree && state.decree.id === 'iron_arena' && leftPlayer.fate !== rightPlayer.fate) {
        outcome = leftPlayer.fate > rightPlayer.fate ? 'left' : 'right';
        verdictEl.textContent = '⚔ 铁血竞技：筹码多者胜！';
      }

      if (!state.reducedMotion && leftHolder && rightHolder && typeof leftHolder.animate === 'function') {
        await Promise.all([
          leftHolder.animate(
            [
              { transform: 'translateX(0) rotate(0deg)' },
              { transform: 'translateX(-16px) rotate(-5deg)', offset: 0.45 },
              { transform: 'translateX(46px) scale(1.07)' }
            ],
            { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          ).finished,
          rightHolder.animate(
            [
              { transform: 'translateX(0) rotate(0deg)' },
              { transform: 'translateX(16px) rotate(5deg)', offset: 0.45 },
              { transform: 'translateX(-46px) scale(1.07)' }
            ],
            { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          ).finished
        ]).catch(() => {});
        if (sid !== state.sessionId) return resolve(outcome);
      }

      AudioFX.playDuelClash(outcome);
      const loserCardEl = outcome === 'left' ? rightEl : (outcome === 'right' ? leftEl : null);
      VFX.duelClash(centerVs || dom['stage-arena'], wrap, loserCardEl);

      if (!state.reducedMotion && leftHolder && rightHolder && typeof leftHolder.animate === 'function') {
        const leftRebound = outcome === 'right' ? -22 : 0;
        const rightRebound = outcome === 'left' ? 22 : 0;
        leftHolder.animate(
          [{ transform: 'translateX(46px) scale(1.04)' }, { transform: `translateX(${leftRebound}px) scale(1)` }],
          { duration: 190, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
        );
        rightHolder.animate(
          [{ transform: 'translateX(-46px) scale(1.04)' }, { transform: `translateX(${rightRebound}px) scale(1)` }],
          { duration: 190, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
        );
      }

      if (outcome === 'left') {
        leftBox.classList.add('is-winner'); rightBox.classList.add('is-loser');
        if (rightHolder) rightHolder.classList.add('is-duel-cracked');
        if (!verdictEl.textContent.includes('铁血')) verdictEl.textContent = `${leftPlayer.name} 胜出！`;
        Particles.burstAtElement(leftEl, '#f7d674', 24);
      } else if (outcome === 'right') {
        rightBox.classList.add('is-winner'); leftBox.classList.add('is-loser');
        if (leftHolder) leftHolder.classList.add('is-duel-cracked');
        if (!verdictEl.textContent.includes('铁血')) verdictEl.textContent = `${rightPlayer.name} 胜出！`;
        Particles.burstAtElement(rightEl, '#f7d674', 24);
      } else {
        verdictEl.textContent = isEndgame ? '战力相同 · 平局！' : '战力相同 · 平手继续！';
      }

      await pause(1450);
      if (sid !== state.sessionId) return resolve(outcome);
      closeModal();
      resolve(outcome);
    });
  }

  async function showDramaticToast(title, desc, tone = 'angel', duration = 1550) {
    const sid = state.sessionId;
    const scale = (PACE_PROFILES[state.pace] && PACE_PROFILES[state.pace].scale) || 1.75;
    const ms = Math.round(duration * Math.min(1.4, Math.max(0.45, scale * 0.85)));
    const toast = document.createElement('div');
    toast.className = `dramatic-toast tone-${tone}`;
    toast.setAttribute('role', 'status');
    toast.title = '点击快速跳过';
    toast.innerHTML = `<div class="dt-head-row"><div class="dt-title">${title}</div><span class="dt-skip">点击跳过 ▸</span></div><div class="dt-desc">${desc}</div>`;
    document.body.appendChild(toast);

    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        toast.removeEventListener('click', onSkip);
        resolve();
      };
      const onSkip = () => {
        AudioFX.click();
        finish();
      };
      toast.addEventListener('click', onSkip);
      pauseRaw(ms).then(finish);
    });

    toast.classList.add('is-leaving');
    await new Promise((resolve) => setTimeout(resolve, sid !== state.sessionId ? 80 : 220));
    toast.remove();
  }

  async function triggerRoundEnd(winnerIdx, headline, summaryText) {
    flushActionEvent();
    clearPendingConfirm();
    if (state.isTutorial && window.ArcanaTutorial) {
      state.phase = 'gameover';
      state.busy = false;
      renderTable();
      if (winnerIdx === 0) {
        AudioFX.playGameEnd(true);
        VFX.victoryBurst();
        Particles.burst(window.innerWidth * 0.5, window.innerHeight * 0.4, '#ffd86b', 70, 7);
      } else if (winnerIdx === 1) {
        AudioFX.playGameEnd(false);
      }
      setBanner(headline, summaryText, winnerIdx === 0 ? 'gold' : 'danger');
      addLog(`🎓 新手教学通关：${summaryText}`, 'win');
      window.ArcanaTutorial.onTutorialComplete();
      return;
    }
    if (winnerIdx === 0 || winnerIdx === 1) state.match.seals[winnerIdx]++;
    const matchFinished = state.targetSeals <= 1 || (winnerIdx >= 0 && state.match.seals[winnerIdx] >= state.targetSeals);
    state.phase = matchFinished ? 'gameover' : 'round_over';
    state.busy = false;

    if (matchFinished) {
      if (winnerIdx === 0) state.stats.p0Wins++;
      else if (winnerIdx === 1) state.stats.p1Wins++;
      else state.stats.draws++;
      updateLobbyStats();
    } else if (winnerIdx >= 0) {
      state.match.pendingBlessingFor = 1 - winnerIdx;
    } else {
      state.match.pendingBlessingFor = -1;
    }

    renderTable();
    if (
      !matchFinished &&
      state.targetSeals > 1 &&
      (state.match.seals[0] >= 1 || state.match.seals[1] >= 1) &&
      BGM &&
      typeof BGM.preloadTrack === 'function'
    ) {
      BGM.preloadTrack('decider');
    }
    const isHumanWin = winnerIdx === 0;
    if (winnerIdx === -1) AudioFX.playGameEnd(null);
    else if (isHumanWin) {
      AudioFX.playGameEnd(true);
      VFX.victoryBurst();
      Particles.burst(window.innerWidth * 0.5, window.innerHeight * 0.4, '#ffd86b', matchFinished ? 70 : 40, 7);
    } else AudioFX.playGameEnd(false);

    const currentRoundLabel = getRoundLabel();
    const nextRoundLabel = getRoundLabel(state.match.roundNumber + 1);
    setBanner(headline, summaryText, isHumanWin ? 'gold' : 'danger');
    addLog(`🏆 ${currentRoundLabel}结束：${summaryText}`, 'win');

    const wrap = document.createElement('div');
    wrap.className = 'gameover-summary';

    const sealScoreHtml = state.targetSeals > 1
      ? `<div class="go-seal-scoreboard">
          <span>${state.players[0].name}：<strong>${'✦'.repeat(state.match.seals[0])}${'◇'.repeat(state.targetSeals - state.match.seals[0])}</strong></span>
          <span class="go-vs-sep">VS</span>
          <span>${state.players[1].name}：<strong>${'✦'.repeat(state.match.seals[1])}${'◇'.repeat(state.targetSeals - state.match.seals[1])}</strong></span>
         </div>`
      : '';

    const metrics = ensureRoundMetrics();
    const deriveFinisher = () => {
      if (metrics.finisherLabel) return metrics.finisherLabel;
      const h = String(headline || '');
      if (h.includes('堕天圣裁')) return '#10·逆 堕天圣裁';
      if (h.includes('荆棘')) return '#4·逆 荆棘重反噬';
      if (h.includes('禁军')) return '#2·正 禁军审讯';
      if (h.includes('骑士')) return '#6·正 骑士决斗';
      if (h.includes('皇帝')) return '#9·正 皇帝处决天使';
      if (h.includes('通缉')) return '#2·逆 叛军通缉';
      if (h.includes('终局')) return '牌库归零终局决战';
      if (h.includes('天使无牌可摸')) return '空库天使无牌可摸';
      if (h.includes('手牌归零')) return '手牌归零裁定';
      return h.replace(/[⚔🌹🌑🎯👑⚖✦🏆]/g, '').trim() || '圣殿对决裁定';
    };
    const mechParts = [];
    if (metrics.invertCount > 0) mechParts.push(`颠倒世界 ×${metrics.invertCount}`);
    if (metrics.sanctuaryCount > 0) mechParts.push(`白昼圣域 ×${metrics.sanctuaryCount}`);
    if (metrics.judgmentChainCount > 0) mechParts.push(`审判链 ×${metrics.judgmentChainCount}`);
    if (metrics.ladderCount > 0) mechParts.push(`阶梯升华 ×${metrics.ladderCount}`);
    if (metrics.twinCount > 0) mechParts.push(`双生同调 ×${metrics.twinCount}`);
    if (metrics.heartReigniteCount > 0) mechParts.push(`圣心重燃 ×${metrics.heartReigniteCount}`);
    if (metrics.echoCount > 0) mechParts.push(`圣殿回响 ×${metrics.echoCount}`);
    const mechSummary = mechParts.slice(0, 3).join(' · ') || '稳健博弈交锋';

    const winnerBanner = document.createElement('div');
    winnerBanner.className = `go-banner ${winnerIdx === -1 ? 'is-draw' : isHumanWin ? 'is-win' : 'is-lose'}`;
    winnerBanner.innerHTML = `
      <div class="go-crown">${matchFinished ? (winnerIdx === -1 ? '⚖' : '🏆') : (winnerIdx === -1 ? '⚖' : isHumanWin ? '✦' : '🗡')}</div>
      <div class="go-headline">${
        matchFinished
          ? (winnerIdx === -1 ? '整场平局' : `${state.players[winnerIdx].name} 称霸圣殿！`)
          : (winnerIdx === -1 ? `${currentRoundLabel}平局` : `${state.players[winnerIdx].name} 点亮 1 枚圣印！`)
      }</div>
      <div class="go-recap-strip">
        <span class="go-recap-pill">⏱ 总回合：${state.turnNumber} 回合</span>
        <span class="go-recap-pill">${mechSummary}</span>
        <span class="go-recap-pill is-finisher">⚔ 终结技：${deriveFinisher()}</span>
      </div>
      <p class="go-desc">${summaryText}</p>
      ${sealScoreHtml}
    `;
    wrap.appendChild(winnerBanner);

    const revealRow = document.createElement('div');
    revealRow.className = 'go-reveal-row';
    state.players.forEach((p) => {
      const col = document.createElement('div');
      col.className = 'go-reveal-col';
      col.innerHTML = `<div class="go-reveal-label">${p.name} 最终手牌</div>`;
      if (p.hand.length > 0) {
        col.appendChild(makeCardEl(p.hand[0], { size: 'small' }));
      } else {
        const noneEl = document.createElement('div');
        noneEl.className = 'go-reveal-none';
        noneEl.textContent = '无手牌';
        col.appendChild(noneEl);
      }
      revealRow.appendChild(col);
    });
    wrap.appendChild(revealRow);

    if (!matchFinished && winnerIdx >= 0) {
      const teaser = document.createElement('div');
      teaser.className = 'go-blessing-teaser';
      teaser.innerHTML = `✦ ${nextRoundLabel}开启前，落败方 <strong>${state.players[1 - winnerIdx].name}</strong> 将领受「败者恩典」3 选 1 圣殿祝福！`;
      wrap.appendChild(teaser);
    }

    const buttons = matchFinished
      ? [
          { label: '开启全新战役', variant: 'btn-gold', onClick: () => { closeModal(); startNewGame(state.mode); } },
          { label: '返回大厅', variant: 'btn-ghost', onClick: () => { closeModal(); showLobby(); } }
        ]
      : [
          { label: `进入${nextRoundLabel} →`, variant: 'btn-gold', onClick: () => { closeModal(); state.match.roundNumber++; startRound(); } },
          { label: '返回大厅', variant: 'btn-ghost', onClick: () => { closeModal(); showLobby(); } }
        ];

    openModal({
      title: matchFinished ? `🏆 ${headline}` : `${currentRoundLabel} · ${headline}`,
      subtitle: `本场激战 ${state.turnNumber} 回合 · 牌库剩余 ${state.deck.length} 张`,
      bodyEl: wrap,
      closable: false,
      buttons
    });
  }

  function showLobby() {
    state.isTutorial = false;
    if (window.ArcanaTutorial) window.ArcanaTutorial.onExitTutorial();
    state.sessionId++;
    state.phase = 'lobby';
    state.busy = false;
    currentActionEvent = null;
    clearPendingConfirm();
    cleanupTwinHarmonyBar();
    if (AudioFX.setActorSide) AudioFX.setActorSide('neutral');
    setBattleLogDrawerOpen(false);
    setAudioPopoverOpen(false);
    wakePauseWaiters(true);
    closeModal();
    if (dom['table-screen'] && dom['table-screen'].dataset) {
      dom['table-screen'].dataset.selfLowHeart = '0';
      dom['table-screen'].dataset.oppLowHeart = '0';
    }
    dom['table-screen'].classList.add('hidden');
    dom['lobby-screen'].classList.remove('hidden');
    updateLobbyStats();
    syncBgmState();
    syncPauseState();
    syncMotionUI();
  }

  function updateLobbyStats() {
    const total = state.stats.p0Wins + state.stats.p1Wins + state.stats.draws;
    dom['lobby-stats'].textContent = total === 0
      ? '正/逆位双态施法 · 命运天平颠倒世界 · 堕天圣裁 · 深渊窃约'
      : `战役战绩：已完赛 ${total} 场 · 胜 ${state.stats.p0Wins} · 败 ${state.stats.p1Wins} · 平 ${state.stats.draws}`;
  }

  function highlightKeywordsInHtml(html) {
    return String(html || '').replace(/【(破盾|破防|探阶|神圣|密仪)】/g, (match, key) => {
      const kw = KEYWORDS[key];
      if (!kw) return match;
      const tip = `${kw.tag}：${kw.desc}`;
      return `<button type="button" class="kw-chip kw-${kw.id}" data-kw="${key}" title="${tip}" aria-label="${tip}">${kw.tag}</button>`;
    });
  }

  let kwPopoverEl = null;
  let kwPinnedChip = null;

  function hideKeywordPopover() {
    kwPinnedChip = null;
    if (kwPopoverEl) kwPopoverEl.classList.add('hidden');
  }

  function showKeywordPopover(chip, pin = false) {
    if (!chip || !kwPopoverEl) return;
    const kw = KEYWORDS[chip.dataset.kw];
    if (!kw) return;
    if (pin) kwPinnedChip = chip;
    kwPopoverEl.className = `kw-popover tone-${kw.tone}`;
    kwPopoverEl.innerHTML = `<div class="kw-pop-head"><span class="kw-pop-tag">${kw.tag}</span><span class="kw-pop-sub">标准关键字</span></div><div class="kw-pop-desc">${kw.desc}</div>`;
    kwPopoverEl.classList.remove('hidden');

    const rect = chip.getBoundingClientRect();
    const popRect = kwPopoverEl.getBoundingClientRect();
    const pad = 10;
    let left = rect.left + rect.width / 2 - popRect.width / 2;
    left = Math.max(pad, Math.min(window.innerWidth - popRect.width - pad, left));
    let top = rect.top - popRect.height - 8;
    if (top < pad) top = rect.bottom + 8;
    kwPopoverEl.style.left = `${Math.round(left)}px`;
    kwPopoverEl.style.top = `${Math.round(top)}px`;
  }

  function initKeywordPopovers() {
    if (kwPopoverEl) return;
    kwPopoverEl = document.createElement('div');
    kwPopoverEl.id = 'kw-popover';
    kwPopoverEl.className = 'kw-popover hidden';
    kwPopoverEl.setAttribute('role', 'tooltip');
    document.body.appendChild(kwPopoverEl);

    document.addEventListener('mouseover', (e) => {
      const chip = e.target && e.target.closest ? e.target.closest('.kw-chip') : null;
      if (chip && !kwPinnedChip) showKeywordPopover(chip, false);
    });
    document.addEventListener('mouseout', (e) => {
      const chip = e.target && e.target.closest ? e.target.closest('.kw-chip') : null;
      if (chip && !kwPinnedChip) hideKeywordPopover();
    });
    document.addEventListener('click', (e) => {
      const chip = e.target && e.target.closest ? e.target.closest('.kw-chip') : null;
      if (chip) {
        e.preventDefault();
        e.stopPropagation();
        if (kwPinnedChip === chip && !kwPopoverEl.classList.contains('hidden')) {
          hideKeywordPopover();
        } else {
          showKeywordPopover(chip, true);
        }
        return;
      }
      if (kwPopoverEl && !kwPopoverEl.contains(e.target)) {
        hideKeywordPopover();
      }
    });
  }

  function setRulesTab(tabId = 'core') {
    if (!dom['rules-modal']) return;
    hideKeywordPopover();
    const btns = dom['rules-modal'].querySelectorAll('.rules-tab-btn');
    const panels = dom['rules-modal'].querySelectorAll('.rules-tab-panel');
    btns.forEach((btn) => {
      const active = btn.dataset.rulesTab === tabId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    panels.forEach((panel) => {
      const active = panel.dataset.rulesPanel === tabId;
      panel.classList.toggle('is-active', active);
      panel.classList.toggle('hidden', !active);
    });
    const bodyEl = dom['rules-modal'].querySelector('.rules-body');
    if (bodyEl) bodyEl.scrollTop = 0;
  }

  function openRulesModal(tabId = 'core') {
    if (!dom['rules-modal']) return;
    setRulesTab(tabId);
    dom['rules-modal'].classList.remove('hidden');
    syncPauseState();
    if (state.isTutorial && window.ArcanaTutorial && typeof window.ArcanaTutorial.onExternalModalChanged === 'function') {
      window.ArcanaTutorial.onExternalModalChanged();
    }
  }

  function buildRulesCatalog() {
    // 0. 渲染五大标准关键字速查并增强规则书正文关键字交互
    if (dom['rules-keyword-grid']) {
      dom['rules-keyword-grid'].innerHTML = '';
      Object.keys(KEYWORDS).forEach((key) => {
        const kw = KEYWORDS[key];
        const box = document.createElement('div');
        box.className = `keyword-doc-card tone-${kw.tone}`;
        box.innerHTML = `
          <div class="kdc-head">${formatKeywordText(kw.tag)}</div>
          <p>${kw.desc}</p>
        `;
        dom['rules-keyword-grid'].appendChild(box);
      });
    }
    if (dom['rules-modal']) {
      dom['rules-modal'].querySelectorAll('.rule-card-item').forEach((el) => {
        if (!el.dataset.kwEnhanced) {
          el.innerHTML = highlightKeywordsInHtml(el.innerHTML);
          el.dataset.kwEnhanced = '1';
        }
      });
    }

    // 1. 渲染三大秘仪共鸣连携详解卡片（阶梯升华 / 双生同调 / 审判链）
    if (dom['rules-resonance-grid']) {
      dom['rules-resonance-grid'].innerHTML = '';
      RESONANCES.forEach((r) => {
        const card = document.createElement('div');
        card.className = 'resonance-doc-card';
        card.style.setProperty('--res-accent', r.accent);
        card.innerHTML = `
          <div class="rdc-head">
            <span class="rdc-icon">${r.icon}</span>
            <strong class="rdc-title">${r.name}</strong>
          </div>
          <div class="rdc-row">
            <span class="rdc-label">触发条件</span>
            <p>${formatKeywordText(r.condition)}</p>
          </div>
          <div class="rdc-row">
            <span class="rdc-label is-effect">共鸣效果</span>
            <p>${formatKeywordText(r.effect)}</p>
          </div>
        `;
        dom['rules-resonance-grid'].appendChild(card);
      });
    }

    // 2. 渲染十阶秘仪正/逆位双态全图鉴
    dom['rules-card-catalog'].innerHTML = '';
    for (let id = 1; id <= 10; id++) {
      const def = CARD_DEFS[id];
      const item = document.createElement('div');
      item.className = 'catalog-item';
      const thumb = createCardElement(id, { size: 'small', interactive: false });
      item.appendChild(thumb);
      const text = document.createElement('div');
      text.className = 'catalog-info';
      text.innerHTML = `
        <div class="catalog-head">
          <span class="catalog-num" style="color:${def.palette.accent}">#${def.id}</span>
          <strong>${def.name}</strong>
          <span class="catalog-en">${def.en}</span>
          <span class="catalog-count">共 ${def.count} 张</span>
        </div>
        <p><strong class="up-skill-highlight">☀ 正 · ${def.skillName}：</strong>${formatKeywordText(def.detailDesc)}</p>
        ${def.reversed ? `<div class="catalog-rev-line"><strong class="rev-skill-highlight">🌑 逆 · ${def.reversed.name}：</strong>${formatKeywordText(def.reversed.detailDesc)}</div>` : ''}
      `;
      item.appendChild(text);
      dom['rules-card-catalog'].appendChild(item);
    }
  }

  function buildLobbyShowcase() {
    const container = document.getElementById('lobby-showcase');
    if (!container) return;
    container.innerHTML = '';
    // 大厅三张招牌卡：中间圣洁正位 10·天使，左侧逆位 9·暴君皇帝，右侧正位 6·骑士，一眼尽显双界美学！
    [
      { id: 9, reversed: true },
      { id: 10, reversed: false },
      { id: 6, reversed: false }
    ].forEach(({ id, reversed }) => {
      const slot = document.createElement('div');
      slot.className = 'showcase-slot';
      const cardEl = createCardElement(id, { size: 'normal', interactive: true, reversed });
      cardEl.addEventListener('click', () => { AudioFX.click(); showCardPreviewModal(id, '正/逆位双态图鉴'); });
      slot.appendChild(cardEl);
      container.appendChild(slot);
    });
  }

  function cyclePace() {
    const order = ['1', '2', '3', '4', '5'];
    state.pace = order[(order.indexOf(state.pace) + 1) % order.length];
    const cfg = PACE_PROFILES[state.pace];
    dom['btn-pace'].textContent = `${cfg.icon} ${cfg.label}`;
    addLog(`已切换演出节奏为【${cfg.name}】。`, 'system');
  }

  function runBootPreloader() {
    const overlay = dom['boot-preloader'];
    if (!overlay || typeof window === 'undefined') return;
    const isOffline = !!(
      window.__ARCANA_INLINE_SFX__ ||
      window.__ARCANA_INLINE_IMAGES__ ||
      (window.location && (window.location.protocol === 'file:' || window.location.hostname === 'arcana.local'))
    );
    if (isOffline || typeof Image === 'undefined') {
      overlay.classList.add('hidden');
      overlay.setAttribute('aria-hidden', 'true');
      return;
    }

    const barEl = dom['boot-preloader-bar'];
    const textEl = dom['boot-preloader-text'];
    const artFiles = Object.values((window.ArcanaCards && window.ArcanaCards.CARD_ART_FILES) || {});
    const sfxFiles = Object.values((window.ArcanaAudio && window.ArcanaAudio.SFX_FILES) || {}).map((f) => `assets/sfx/${f}`);
    const bgmFiles = Object.values((window.ArcanaBGM && window.ArcanaBGM.BGM_FILES) || {});
    const total = artFiles.length + sfxFiles.length + bgmFiles.length;
    let completed = 0;
    let finished = false;

    const updateProgress = () => {
      if (finished || total <= 0) return;
      const pct = Math.min(99, Math.round((completed / total) * 100));
      if (barEl) barEl.style.width = `${Math.max(8, pct)}%`;
      if (textEl) textEl.textContent = `正在唤醒圣殿牌阵... ${pct}%`;
    };

    const finish = () => {
      if (finished) return;
      finished = true;
      if (barEl) barEl.style.width = '100%';
      if (textEl) textEl.textContent = '正在唤醒圣殿牌阵... 100%';
      overlay.classList.add('is-leaving');
      setTimeout(() => {
        overlay.classList.add('hidden');
        overlay.setAttribute('aria-hidden', 'true');
      }, 300);
    };

    const doneOne = () => {
      completed++;
      updateProgress();
      if (completed >= total) finish();
    };

    if (total === 0) {
      finish();
      return;
    }

    const hardTimeout = setTimeout(finish, 4500);
    const tasks = [];

    artFiles.forEach((src) => {
      tasks.push(new Promise((resolve) => {
        const img = new Image();
        let settled = false;
        const ok = () => { if (!settled) { settled = true; doneOne(); resolve(); } };
        img.onload = ok;
        img.onerror = ok;
        img.src = src;
        if (img.complete) ok();
      }));
    });

    sfxFiles.forEach((src) => {
      if (typeof fetch === 'function') {
        tasks.push(fetch(src).catch(() => null).finally(doneOne));
      } else {
        doneOne();
      }
    });

    bgmFiles.forEach((src) => {
      if (typeof fetch === 'function') {
        tasks.push(fetch(src, { method: 'HEAD' }).catch(() => null).finally(doneOne));
      } else {
        doneOne();
      }
    });

    Promise.all(tasks).finally(() => {
      clearTimeout(hardTimeout);
      finish();
    });
  }

  function init() {
    cacheDom();
    runBootPreloader();
    state.reducedMotion = false;
    VFX.init();
    Particles.init(dom['fx-canvas']);
    syncMotionUI();
    syncSoundUI();
    buildLobbyShowcase();
    buildRulesCatalog();
    initKeywordPopovers();
    updateLobbyStats();

    document.querySelectorAll('[data-seals]').forEach((btn) => {
      btn.addEventListener('click', () => {
        AudioFX.click();
        const val = Number(btn.dataset.seals);
        state.targetSeals = val === 1 ? 1 : 2;
        document.querySelectorAll('[data-seals]').forEach((b) => b.classList.toggle('is-active', b === btn));
      });
    });

    document.querySelectorAll('[data-start-mode]').forEach((btn) => {
      btn.addEventListener('click', () => { AudioFX.click(); startNewGame(btn.dataset.startMode); });
    });

    document.getElementById('btn-lobby-rules').addEventListener('click', () => {
      AudioFX.click();
      openRulesModal('core');
    });
    if (dom['rules-modal']) {
      dom['rules-modal'].querySelectorAll('.rules-tab-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          AudioFX.click();
          setRulesTab(btn.dataset.rulesTab || 'core');
        });
      });
    }

    dom['decree-badge'].addEventListener('click', () => {
      AudioFX.click();
      showDecreesModal();
    });

    dom['btn-pace'].addEventListener('click', () => { AudioFX.click(); cyclePace(); });
    dom['btn-sound'].addEventListener('click', (e) => {
      e.stopPropagation();
      if (BGM.onUserUnlock) BGM.onUserUnlock();
      if (AudioFX.isEnabled && AudioFX.isEnabled()) AudioFX.click();
      setAudioPopoverOpen(!audioPopoverOpen);
    });
    if (dom['btn-toggle-sfx']) {
      dom['btn-toggle-sfx'].addEventListener('click', () => {
        const next = !(AudioFX.isEnabled ? AudioFX.isEnabled() : true);
        if (AudioFX.setEnabled) AudioFX.setEnabled(next);
        syncSoundUI();
        if (next) AudioFX.click();
      });
    }
    if (dom['btn-toggle-bgm']) {
      dom['btn-toggle-bgm'].addEventListener('click', () => {
        if (BGM.onUserUnlock) BGM.onUserUnlock();
        const next = !(BGM.isEnabled ? BGM.isEnabled() : true);
        if (BGM.setEnabled) BGM.setEnabled(next);
        syncSoundUI();
        if (AudioFX.isEnabled && AudioFX.isEnabled()) AudioFX.click();
      });
    }
    if (dom['bgm-volume-slider']) {
      dom['bgm-volume-slider'].addEventListener('input', (e) => {
        if (BGM.onUserUnlock) BGM.onUserUnlock();
        const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
        if (BGM.setVolume) BGM.setVolume(pct / 100);
        if (dom['bgm-volume-val']) dom['bgm-volume-val'].textContent = `${Math.round(pct)}%`;
      });
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('pointerdown', (e) => {
        if (pendingConfirm) {
          const t = e.target;
          const inArmed = t && t.closest && (t.closest('.is-armed') || t.closest('#btn-flip-selected'));
          if (!inArmed) {
            clearPendingConfirm();
            if (state.phase === 'awaiting_play' && !state.busy) {
              const viewer = state.players[getViewerIndex()];
              if (state.selectedCardIndex !== null && viewer && viewer.hand[state.selectedCardIndex]) {
                updateSelectionHint(viewer, state.selectedCardIndex);
              } else {
                setHint('点击选中手牌，再次点击打出；支持正/逆位双态施法');
              }
            }
          }
        }
        if (!audioPopoverOpen) return;
        const pop = dom['audio-popover'];
        const btn = dom['btn-sound'];
        if (pop && (pop === e.target || (typeof pop.contains === 'function' && pop.contains(e.target)))) return;
        if (btn && (btn === e.target || (typeof btn.contains === 'function' && btn.contains(e.target)))) return;
        setAudioPopoverOpen(false);
      });
    }

    dom['btn-rules'].addEventListener('click', () => {
      AudioFX.click();
      openRulesModal('catalog');
    });
    dom['btn-close-rules'].addEventListener('click', () => {
      AudioFX.click();
      dom['rules-modal'].classList.add('hidden');
      syncPauseState();
      if (state.isTutorial && window.ArcanaTutorial && typeof window.ArcanaTutorial.onExternalModalChanged === 'function') {
        window.ArcanaTutorial.onExternalModalChanged();
      }
    });
    dom['rules-modal'].addEventListener('click', (e) => {
      if (e.target === dom['rules-modal']) {
        dom['rules-modal'].classList.add('hidden');
        syncPauseState();
        if (state.isTutorial && window.ArcanaTutorial && typeof window.ArcanaTutorial.onExternalModalChanged === 'function') {
          window.ArcanaTutorial.onExternalModalChanged();
        }
      }
    });
    dom['modal-backdrop'].addEventListener('click', (e) => {
      if (e.target === dom['modal-backdrop'] && dom['modal-backdrop'].dataset.closable === '1') closeModal();
    });
    dom['btn-minimize-modal'].addEventListener('click', () => { AudioFX.click(); minimizeModal(); });
    dom['modal-restore-pill'].addEventListener('click', () => { AudioFX.click(); restoreMinimizedModal(); });

    dom['btn-restart'].addEventListener('click', () => { AudioFX.click(); startNewGame(state.mode); });
    dom['btn-home'].addEventListener('click', () => { AudioFX.click(); showLobby(); });

    if (dom['btn-toggle-battle-log']) {
      dom['btn-toggle-battle-log'].addEventListener('click', () => {
        AudioFX.click();
        setBattleLogDrawerOpen(!state.battleLogOpen);
      });
    }
    if (dom['btn-close-battle-log']) {
      dom['btn-close-battle-log'].addEventListener('click', () => {
        AudioFX.click();
        setBattleLogDrawerOpen(false);
      });
    }
    if (dom['battle-log-backdrop']) {
      dom['battle-log-backdrop'].addEventListener('click', () => {
        AudioFX.click();
        setBattleLogDrawerOpen(false);
      });
    }

    if (dom['hud-deck-btn']) {
      dom['hud-deck-btn'].addEventListener('click', () => {
        AudioFX.click();
        showCardCounterModal();
      });
    }
    if (dom['deck-stack']) {
      dom['deck-stack'].addEventListener('click', () => {
        AudioFX.click();
        showCardCounterModal();
      });
      dom['deck-stack'].addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          AudioFX.click();
          showCardCounterModal();
        }
      });
    }
    [dom['opp-discard-zone'], dom['self-discard-zone']].forEach((zoneEl) => {
      if (!zoneEl) return;
      zoneEl.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('.discard-chip')) return;
        AudioFX.click();
        showCardCounterModal();
      });
    });

    const handleArtClick = (artId) => {
      const viewerIdx = getViewerIndex();
      const art = FATE_ARTS[artId];
      const btn = dom[`btn-art-${artId}`];
      if (!art || (btn && btn.disabled) || state.phase !== 'awaiting_play' || state.busy) return;
      if (state.isTutorial && window.ArcanaTutorial && !window.ArcanaTutorial.canUseFateArt(artId)) {
        AudioFX.blocked();
        window.ArcanaTutorial.nudgeInvalidAction();
        return;
      }
      AudioFX.click();
      if (!armOrVerifyConfirm(`art:${artId}`, art.name)) return;
      executeFateArt(viewerIdx, artId);
    };
    dom['btn-art-scry'].addEventListener('click', () => handleArtClick('scry'));
    dom['btn-art-transmute'].addEventListener('click', () => handleArtClick('transmute'));
    dom['btn-art-aegis'].addEventListener('click', () => handleArtClick('aegis'));

    dom['btn-play-selected'].addEventListener('click', () => {
      const viewerIdx = getViewerIndex();
      if (state.selectedCardIndex === null) return;
      AudioFX.click();
      confirmAndPlayCard(viewerIdx, state.selectedCardIndex, false);
    });

    dom['btn-flip-selected'].addEventListener('click', () => {
      if (state.selectedCardIndex === null) return;
      const viewer = state.players[getViewerIndex()];
      const card = viewer && viewer.hand[state.selectedCardIndex];
      if (!card || !state.deepMode || !CARD_DEFS[card.id].reversed) return;
      AudioFX.click();
      confirmAndPlayCard(getViewerIndex(), state.selectedCardIndex, true);
    });

    if (dom['btn-orient-dismiss']) {
      dom['btn-orient-dismiss'].addEventListener('click', () => {
        AudioFX.click();
        if (dom['portrait-orient-banner']) dom['portrait-orient-banner'].classList.add('is-dismissed');
      });
    }
    if (dom['btn-orient-fullscreen']) {
      dom['btn-orient-fullscreen'].addEventListener('click', async () => {
        AudioFX.click();
        const rootEl = document.documentElement;
        try {
          if (!document.fullscreenElement && rootEl) {
            if (typeof rootEl.requestFullscreen === 'function') {
              await rootEl.requestFullscreen();
            } else if (typeof rootEl.webkitRequestFullscreen === 'function') {
              rootEl.webkitRequestFullscreen();
            }
          }
        } catch (_) {}
        try {
          if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.lock === 'function') {
            await screen.orientation.lock('landscape');
            return;
          }
        } catch (_) {}
        if (dom['portrait-orient-text']) {
          dom['portrait-orient-text'].textContent = '请开启手机自动旋转并横持设备（已尝试全屏）';
        }
      });
    }

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        hideKeywordPopover();
        if (audioPopoverOpen) {
          setAudioPopoverOpen(false);
        } else if (!dom['rules-modal'].classList.contains('hidden')) {
          dom['rules-modal'].classList.add('hidden');
          syncPauseState();
          if (state.isTutorial && window.ArcanaTutorial && typeof window.ArcanaTutorial.onExternalModalChanged === 'function') {
            window.ArcanaTutorial.onExternalModalChanged();
          }
        } else if (state.battleLogOpen) {
          setBattleLogDrawerOpen(false);
        } else if (!dom['modal-backdrop'].classList.contains('hidden') && dom['modal-backdrop'].dataset.closable === '1') {
          closeModal();
        }
      } else if (e.key === 'Enter' && state.phase === 'awaiting_play' && state.selectedCardIndex !== null && !state.busy) {
        confirmAndPlayCard(getViewerIndex(), state.selectedCardIndex);
      }
    });

    document.addEventListener('visibilitychange', () => {
      pageHidden = document.hidden === true;
      syncPauseState();
    });
    window.addEventListener('pagehide', () => {
      pageHidden = true;
      syncPauseState();
    });
    window.addEventListener('pageshow', () => {
      pageHidden = false;
      windowBlurred = false;
      syncPauseState();
    });
    window.addEventListener('blur', () => {
      windowBlurred = true;
      syncPauseState();
    });
    window.addEventListener('focus', () => {
      windowBlurred = false;
      syncPauseState();
    });
  }

  /**
   * 供原生 Android App 侧滑返回键调用：优先关闭已打开的图鉴/可关闭弹窗
   * @returns {boolean} 若已消费返回事件返回 true，否则返回 false 交由原生层二次确认退出
   */
  function handleNativeBack() {
    if (audioPopoverOpen) {
      setAudioPopoverOpen(false);
      return true;
    }
    if (dom['rules-modal'] && !dom['rules-modal'].classList.contains('hidden')) {
      dom['rules-modal'].classList.add('hidden');
      syncPauseState();
      return true;
    }
    if (state.battleLogOpen) {
      setBattleLogDrawerOpen(false);
      return true;
    }
    if (isModalMinimized()) {
      restoreMinimizedModal();
      return true;
    }
    if (dom['modal-backdrop'] && !dom['modal-backdrop'].classList.contains('hidden') && dom['modal-backdrop'].dataset.closable === '1') {
      closeModal();
      return true;
    }
    return false;
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    state,
    pause,
    startNewGame,
    startTutorialRound,
    startRound,
    showLobby,
    renderTable,
    executeFateArt,
    executePlayCard,
    closeModal,
    handleNativeBack,
    setHostPaused
  };
})();
