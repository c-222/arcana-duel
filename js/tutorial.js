/**
 * 《双面神谕 · Two Faced Oracle》4 回合脚本化实战新手教程模块
 * 完全独立于正常对局与 headless-sim.js，仅在 state.isTutorial === true 时介入。
 */
window.ArcanaTutorial = (function () {
  const STORAGE_KEY = 'arcana_duel_tutorial_completed';

  // 固定 18 张发牌序列（从顶到底）：
  // 1) P0 起手 #1 市民；P1 起手 #4 修女
  // 2) P0 T1 摸 #5 恶魔；牌库后续 8 张依次为 #4、#2、#8、#7、#9、#2、#5、#6；其余 7 张补齐标准 18 张守恒
  const FIXED_TOP_TO_BOTTOM = [1, 4, 5, 4, 2, 8, 7, 9, 2, 5, 6, 3, 3, 1, 6, 7, 8, 10];

  const STEPS = {
    IDLE: 'idle',
    WAIT_AI_TURN: 'wait_ai_turn',
    STEP1_PLAY_DEMON: 'step1_play_demon_upright',
    STEP1_DEMON_MODAL: 'step1_demon_modal',
    STEP1_FEEDBACK: 'step1_feedback',
    STEP2_AI_SECRET: 'step2_ai_secret',
    STEP3_PLAY_GUARD: 'step3_play_guard_upright',
    STEP3_GUESS_NUN: 'step3_guess_nun',
    STEP5A_CLICK_SCRY: 'step5a_click_scry',
    STEP5A_SCRY_BOTTOM: 'step5a_scry_bottom',
    STEP5B_PLAY_EMPEROR_REV: 'step5b_play_emperor_rev',
    STEP5B_INVERTED_CALLOUT: 'step5b_inverted_callout',
    STEP7_PLAY_KNIGHT: 'step7_play_knight_upright',
    COMPLETE: 'complete'
  };

  let currentStep = STEPS.IDLE;
  let savedPace = null;
  let modalBackdropEl = null;
  let spotlightEl = null;
  let bubbleEl = null;
  let skipBtnEl = null;
  let activeWaitResolver = null;
  let modalSpotlightActive = false;
  let currentTargetGetter = null;
  let currentAvoidGetter = null;
  let nudgeTimer = null;
  let divinationResyncTimer = null;

  function hasCompletedTutorial() {
    try {
      return !!(window.localStorage && window.localStorage.getItem(STORAGE_KEY) === '1');
    } catch (_) {
      return false;
    }
  }

  function markTutorialCompleted() {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(STORAGE_KEY, '1');
      }
    } catch (_) {
      // 忽略受限存储环境异常
    }
  }

  function buildTutorialDeck() {
    const rawCards = window.ArcanaCards.createDeck();
    const poolById = {};
    rawCards.forEach((c) => {
      if (!poolById[c.id]) poolById[c.id] = [];
      poolById[c.id].push(c);
    });
    const orderedTopToBottom = FIXED_TOP_TO_BOTTOM.map((id) => {
      const list = poolById[id];
      if (!list || list.length === 0) {
        throw new Error(`教程牌库构建失败：缺少牌号 #${id}`);
      }
      return list.shift();
    });
    // deck.pop() 从数组末尾摸牌，因此将“从顶到底”反转为“从底到顶”
    return orderedTopToBottom.reverse();
  }

  function ensureUI() {
    if (!spotlightEl) {
      spotlightEl = document.createElement('div');
      spotlightEl.id = 'tutorial-spotlight';
      spotlightEl.className = 'tutorial-spotlight-ring hidden';
      spotlightEl.setAttribute('aria-hidden', 'true');
      document.body.appendChild(spotlightEl);
    }

    if (!bubbleEl) {
      bubbleEl = document.createElement('div');
      bubbleEl.id = 'tutorial-bubble';
      bubbleEl.className = 'tutorial-bubble hidden';
      bubbleEl.setAttribute('role', 'status');
      bubbleEl.innerHTML = `
        <div class="tb-head">
          <span class="tb-step-tag" id="tb-step-tag">实战教学</span>
          <span class="tb-progress" id="tb-progress">1 / 7</span>
        </div>
        <div class="tb-text" id="tb-text"></div>
        <div class="tb-nudge hidden" id="tb-nudge"></div>
        <div class="tb-actions hidden" id="tb-actions">
          <button type="button" class="btn btn-gold btn-sm" id="tb-next-btn">继续 ▶</button>
        </div>
      `;
      document.body.appendChild(bubbleEl);
    }

    if (!skipBtnEl) {
      skipBtnEl = document.createElement('button');
      skipBtnEl.type = 'button';
      skipBtnEl.id = 'btn-skip-tutorial';
      skipBtnEl.className = 'tutorial-skip-btn hidden';
      skipBtnEl.textContent = '⏭ 跳过教学';
      skipBtnEl.title = '跳过新手教学，立即开始正常对局';
      skipBtnEl.addEventListener('click', () => {
        if (window.ArcanaAudio) window.ArcanaAudio.click();
        openSkipConfirmModal();
      });
      document.body.appendChild(skipBtnEl);
    }

    if (!modalBackdropEl) {
      modalBackdropEl = document.createElement('div');
      modalBackdropEl.id = 'tutorial-modal-backdrop';
      modalBackdropEl.className = 'tutorial-modal-backdrop hidden';
      modalBackdropEl.innerHTML = `<div class="tutorial-modal-card" id="tutorial-modal-card" role="dialog" aria-modal="true"></div>`;
      document.body.appendChild(modalBackdropEl);
    }
  }

  function closeTutorialModal() {
    if (modalBackdropEl) {
      modalBackdropEl.classList.add('hidden');
      const card = modalBackdropEl.querySelector('#tutorial-modal-card');
      if (card) card.innerHTML = '';
    }
  }

  function hideOverlay() {
    modalSpotlightActive = false;
    currentTargetGetter = null;
    currentAvoidGetter = null;
    if (spotlightEl) spotlightEl.classList.add('hidden');
    if (bubbleEl) bubbleEl.classList.add('hidden');
    if (nudgeTimer) {
      clearTimeout(nudgeTimer);
      nudgeTimer = null;
    }
    if (bubbleEl) {
      const nudgeEl = bubbleEl.querySelector('#tb-nudge');
      if (nudgeEl) {
        nudgeEl.textContent = '';
        nudgeEl.classList.add('hidden');
      }
    }
  }

  function clearDomTutorialMarks() {
    document.querySelectorAll('.is-tutorial-dimmed, .is-tutorial-target, .is-tutorial-focus-corner').forEach((el) => {
      el.classList.remove('is-tutorial-dimmed', 'is-tutorial-target', 'is-tutorial-focus-corner');
    });
  }

  function setTutorialBodyClass(active) {
    if (document.body) {
      document.body.classList.toggle('is-tutorial-active', !!active);
    }
    if (skipBtnEl) {
      skipBtnEl.classList.toggle('hidden', !active);
    }
  }

  function resolvePendingWait() {
    if (typeof activeWaitResolver === 'function') {
      const fn = activeWaitResolver;
      activeWaitResolver = null;
      fn();
    }
  }

  function onExitTutorial() {
    currentStep = STEPS.IDLE;
    if (divinationResyncTimer) {
      clearTimeout(divinationResyncTimer);
      divinationResyncTimer = null;
    }
    resolvePendingWait();
    hideOverlay();
    clearDomTutorialMarks();
    closeTutorialModal();
    setTutorialBodyClass(false);
    if (savedPace !== null && window.ArcanaGame && window.ArcanaGame.state) {
      window.ArcanaGame.state.pace = savedPace;
      savedPace = null;
    }
  }

  function isExternalModalBlocking() {
    const rulesModal = document.getElementById('rules-modal');
    if (rulesModal && !rulesModal.classList.contains('hidden')) return true;
    const gameModal = document.getElementById('modal-backdrop');
    if (gameModal && !gameModal.classList.contains('hidden') && !modalSpotlightActive) return true;
    return false;
  }

  function rectsIntersectArea(a, b) {
    const xOverlap = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const yOverlap = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return xOverlap * yOverlap;
  }

  function positionBubbleAndSpotlight() {
    if (!spotlightEl || !bubbleEl || bubbleEl.classList.contains('hidden')) return;
    if (isExternalModalBlocking()) {
      spotlightEl.classList.add('hidden');
      bubbleEl.classList.add('hidden');
      return;
    }
    const targetEl = typeof currentTargetGetter === 'function' ? currentTargetGetter() : null;
    if (!targetEl) {
      spotlightEl.classList.add('hidden');
      return;
    }
    const rect = targetEl.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      spotlightEl.classList.add('hidden');
      return;
    }

    const pad = 5;
    spotlightEl.style.left = `${Math.round(rect.left - pad)}px`;
    spotlightEl.style.top = `${Math.round(rect.top - pad)}px`;
    spotlightEl.style.width = `${Math.round(rect.width + pad * 2)}px`;
    spotlightEl.style.height = `${Math.round(rect.height + pad * 2)}px`;
    spotlightEl.classList.remove('hidden');

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isShortLandscape = vh <= 480;
    const bRect = bubbleEl.getBoundingClientRect();
    const bw = Math.min(bRect.width || (isShortLandscape ? 276 : 340), vw - 16);
    const bh = bRect.height || 88;
    const gap = isShortLandscape ? 8 : 12;
    const topSafe = isShortLandscape ? 38 : 54;
    const margin = 8;

    const avoidRects = [];
    const customAvoidEl = typeof currentAvoidGetter === 'function' ? currentAvoidGetter() : null;
    if (customAvoidEl) {
      const r = customAvoidEl.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0) avoidRects.push(r);
    }
    if (!modalSpotlightActive) {
      const hintBar = document.getElementById('action-hint-bar');
      const selfHand = document.getElementById('self-hand');
      [hintBar, selfHand].forEach((el) => {
        if (!el || el === targetEl || el.contains(targetEl)) return;
        const r = el.getBoundingClientRect();
        if (r && r.width > 0 && r.height > 0) avoidRects.push(r);
      });
    }

    const clampX = (x) => Math.max(margin, Math.min(vw - bw - margin, x));
    const clampY = (y) => Math.max(topSafe, Math.min(vh - bh - margin, y));

    const candidates = [
      { dir: 'top', left: clampX(rect.left + rect.width / 2 - bw / 2), top: rect.top - bh - gap },
      { dir: 'left', left: rect.left - bw - gap, top: clampY(rect.top + rect.height / 2 - bh / 2) },
      { dir: 'right', left: rect.right + gap, top: clampY(rect.top + rect.height / 2 - bh / 2) },
      { dir: 'bottom', left: clampX(rect.left + rect.width / 2 - bw / 2), top: rect.bottom + gap }
    ];

    if (isShortLandscape && !modalSpotlightActive) {
      const selfHandEl = document.getElementById('self-hand');
      const selfHandRect = selfHandEl ? selfHandEl.getBoundingClientRect() : null;
      const safeUpperBottom = selfHandRect && selfHandRect.top > topSafe + bh + 12
        ? selfHandRect.top - bh - 10
        : Math.max(topSafe, vh * 0.38 - bh / 2);
      candidates.push(
        { dir: 'safe-upper-left', left: margin + 4, top: clampY(Math.min(safeUpperBottom, topSafe + 46)) },
        { dir: 'safe-upper-center', left: clampX(vw / 2 - bw / 2), top: clampY(safeUpperBottom) }
      );
    }

    const targetCenterY = rect.top + rect.height / 2;
    let best = null;
    let bestScore = Infinity;

    candidates.forEach((c) => {
      const clampedLeft = clampX(c.left);
      const clampedTop = clampY(c.top);
      const box = {
        left: clampedLeft,
        top: clampedTop,
        right: clampedLeft + bw,
        bottom: clampedTop + bh
      };
      const outOfBoundsPenalty =
        (c.left < margin || c.left + bw > vw - margin ? 50000 : 0) +
        (c.top < topSafe || c.top + bh > vh - margin ? 50000 : 0);
      const targetOverlap = rectsIntersectArea(box, rect) * 120;
      let avoidOverlap = 0;
      avoidRects.forEach((ar) => {
        avoidOverlap += rectsIntersectArea(box, ar) * 35;
      });
      let prefPenalty = 0;
      if (targetCenterY > vh * 0.52 && c.dir === 'bottom') prefPenalty += 180;
      if (targetCenterY < vh * 0.45 && c.dir === 'top') prefPenalty += 140;
      if (isShortLandscape && c.dir === 'safe-upper-left') prefPenalty -= 20;
      const score = outOfBoundsPenalty + targetOverlap + avoidOverlap + prefPenalty;
      if (score < bestScore) {
        bestScore = score;
        best = { left: clampedLeft, top: clampedTop };
      }
    });

    if (best) {
      bubbleEl.style.left = `${Math.round(best.left)}px`;
      bubbleEl.style.top = `${Math.round(best.top)}px`;
    }
  }

  function showBubble({ tag = '实战教学', progress = '', text = '', targetGetter, avoidGetter = null, nextLabel = null, onNext = null }) {
    ensureUI();
    currentTargetGetter = targetGetter;
    currentAvoidGetter = avoidGetter;

    const tagEl = bubbleEl.querySelector('#tb-step-tag');
    const progEl = bubbleEl.querySelector('#tb-progress');
    const textEl = bubbleEl.querySelector('#tb-text');
    const nudgeEl = bubbleEl.querySelector('#tb-nudge');
    const actionsEl = bubbleEl.querySelector('#tb-actions');
    const nextBtn = bubbleEl.querySelector('#tb-next-btn');

    if (tagEl) tagEl.textContent = tag;
    if (progEl) progEl.textContent = progress;
    if (textEl) textEl.textContent = text;
    if (nudgeEl) {
      nudgeEl.textContent = '';
      nudgeEl.classList.add('hidden');
    }

    if (nextLabel && typeof onNext === 'function') {
      actionsEl.classList.remove('hidden');
      nextBtn.textContent = nextLabel;
      nextBtn.onclick = () => {
        if (window.ArcanaAudio) window.ArcanaAudio.click();
        onNext();
      };
    } else {
      actionsEl.classList.add('hidden');
      nextBtn.onclick = null;
    }

    bubbleEl.classList.remove('hidden');
    positionBubbleAndSpotlight();
    requestAnimationFrame(positionBubbleAndSpotlight);
    setTimeout(positionBubbleAndSpotlight, 180);
  }

  function getCardElById(cardId) {
    return document.querySelector(`#self-hand .arcana-card[data-card-id="${cardId}"]`);
  }

  function getHandStepConfig() {
    const state = window.ArcanaGame && window.ArcanaGame.state;
    const viewer = state && state.players && state.players[0];
    const selectedCard = viewer && state.selectedCardIndex !== null ? viewer.hand[state.selectedCardIndex] : null;
    const isFlipped = !!(selectedCard && state.cardFlipState && state.cardFlipState[selectedCard.uid]);

    switch (currentStep) {
      case STEPS.STEP1_PLAY_DEMON:
        return {
          tag: '第 1 步 · 窥牌情报',
          progress: '1 / 7',
          text: '每回合「二选一」打出手牌。正位施法会令命运天平 +1。先选中【5·恶魔】正位打出，窥视对手底牌！',
          allowedCardId: 5,
          allowedReversed: false,
          targetGetter: () => {
            if (selectedCard && selectedCard.id === 5) {
              const btn = document.getElementById('btn-play-selected');
              if (btn && !btn.classList.contains('hidden')) return btn;
            }
            return getCardElById(5);
          },
          avoidGetter: () => document.getElementById('self-hand'),
          nudge: '请点击【5·恶魔】并通过「☀ 正位打出」发动窥牌！'
        };
      case STEPS.STEP3_PLAY_GUARD:
        return {
          tag: '第 3 步 · 审判链破防',
          progress: '3 / 7',
          text: '打出【2·正 禁军】触发「⚡审判链【破防】」，无视对手的暗置密仪！结合顶栏情报 👁，猜测对手手牌是【4·修女】击碎她第 1 颗圣心！',
          allowedCardId: 2,
          allowedReversed: false,
          targetGetter: () => {
            if (selectedCard && selectedCard.id === 2) {
              const btn = document.getElementById('btn-play-selected');
              if (btn && !btn.classList.contains('hidden')) return btn;
            }
            return getCardElById(2);
          },
          avoidGetter: () => document.getElementById('self-hand'),
          nudge: '请选中【2·禁军】并点击「☀ 正位打出」触发审判链破防！'
        };
      case STEPS.STEP5A_CLICK_SCRY:
        return {
          tag: '第 4 步 · 星辰秘仪',
          progress: '4 / 7',
          text: '出牌前可消耗星辰筹码发动秘仪。点「占星术」偷看牌库顶！',
          allowedArt: 'scry',
          targetGetter: () => document.getElementById('btn-art-scry'),
          avoidGetter: () => document.getElementById('self-hand'),
          nudge: '出牌前请先点击左下角「🔮 占星术 1✧」偷看牌库顶！'
        };
      case STEPS.STEP5B_PLAY_EMPEROR_REV:
        return {
          tag: '第 5 步 · 暴君掀桌',
          progress: '5 / 7',
          text: '你手里的【1·市民】平时战力最低，但消耗 1✧ 切逆位打出【9·暴君诏令】，可将世界瞬间翻转为「-4 颠倒世界」让小牌称王！',
          allowedCardId: 9,
          allowedReversed: true,
          targetGetter: () => {
            if (selectedCard && selectedCard.id === 9) {
              const btnFlip = document.getElementById('btn-flip-selected');
              if (btnFlip && !btnFlip.classList.contains('hidden')) return btnFlip;
            }
            return getCardElById(9);
          },
          avoidGetter: () => document.getElementById('self-hand'),
          nudge: '请点击【9·皇帝】的「🌑 逆」切逆位，或选中后点击「🌑 逆位打出」！'
        };
      case STEPS.STEP7_PLAY_KNIGHT:
        return {
          tag: '第 7 步 · 颠倒绝杀',
          progress: '7 / 7',
          text: '决胜时刻！正位打出【6·骑士】发起荣耀决斗，用颠倒 10 战力的【1·市民】彻底击败对手！',
          allowedCardId: 6,
          allowedReversed: false,
          targetGetter: () => {
            if (selectedCard && selectedCard.id === 6) {
              const btn = document.getElementById('btn-play-selected');
              if (btn && !btn.classList.contains('hidden')) return btn;
            }
            return getCardElById(6);
          },
          avoidGetter: () => document.getElementById('self-hand'),
          nudge: '请选中【6·骑士】并以「☀ 正位打出」发起荣耀决斗！'
        };
      default:
        return null;
    }
  }

  function selfHealTutorialStep() {
    const state = window.ArcanaGame && window.ArcanaGame.state;
    if (!state || !state.isTutorial) return;
    const gameModal = document.getElementById('modal-backdrop');
    const gameModalClosed = !gameModal || gameModal.classList.contains('hidden');
    const viewer = state.players && state.players[0];
    const opp = state.players && state.players[1];

    if (currentStep === STEPS.STEP5A_SCRY_BOTTOM && gameModalClosed) {
      modalSpotlightActive = false;
      if (viewer && viewer.usedFateArtThisTurn) {
        currentStep = STEPS.STEP5B_PLAY_EMPEROR_REV;
      } else {
        currentStep = STEPS.STEP5A_CLICK_SCRY;
      }
    } else if (currentStep === STEPS.STEP5A_CLICK_SCRY && gameModalClosed && viewer && viewer.usedFateArtThisTurn) {
      modalSpotlightActive = false;
      currentStep = STEPS.STEP5B_PLAY_EMPEROR_REV;
    } else if (currentStep === STEPS.STEP3_GUESS_NUN && gameModalClosed) {
      modalSpotlightActive = false;
      if (state.turnNumber >= 5) {
        currentStep = viewer && viewer.usedFateArtThisTurn ? STEPS.STEP5B_PLAY_EMPEROR_REV : STEPS.STEP5A_CLICK_SCRY;
      } else if (state.turnNumber >= 4 || (opp && opp.hearts < 2)) {
        currentStep = STEPS.WAIT_AI_TURN;
      }
    } else if (currentStep === STEPS.STEP1_DEMON_MODAL && gameModalClosed) {
      modalSpotlightActive = false;
      if (state.turnNumber >= 2) currentStep = STEPS.WAIT_AI_TURN;
    } else if (state.turnNumber === 5 && state.phase === 'awaiting_play' && state.activePlayer === 0) {
      if (
        currentStep !== STEPS.STEP5A_CLICK_SCRY &&
        currentStep !== STEPS.STEP5A_SCRY_BOTTOM &&
        currentStep !== STEPS.STEP5B_PLAY_EMPEROR_REV
      ) {
        modalSpotlightActive = false;
        currentStep = viewer && viewer.usedFateArtThisTurn ? STEPS.STEP5B_PLAY_EMPEROR_REV : STEPS.STEP5A_CLICK_SCRY;
      }
    }
  }

  function nudgeInvalidAction() {
    selfHealTutorialStep();
    if (!bubbleEl) return;
    const cfg = getHandStepConfig();
    let msg = (cfg && cfg.nudge) || '请按照当前教学高亮指引操作！';
    if (currentStep === STEPS.STEP3_GUESS_NUN) msg = '请点击选择【4 · 修女】完成精准猜测！';
    else if (currentStep === STEPS.STEP5A_SCRY_BOTTOM) msg = '请点击「⬇ 沉入牌库底」将危险牌沉底！';

    const nudgeEl = bubbleEl.querySelector('#tb-nudge');
    if (nudgeEl) {
      nudgeEl.textContent = `⚠ ${msg}`;
      nudgeEl.classList.remove('hidden');
    }
    bubbleEl.classList.remove('is-shaking');
    void bubbleEl.offsetWidth;
    bubbleEl.classList.add('is-shaking');
    if (nudgeTimer) clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(() => {
      if (nudgeEl) nudgeEl.classList.add('hidden');
    }, 2400);
  }

  function applyTableDimming(cfg) {
    clearDomTutorialMarks();
    if (!cfg) return;

    const handCards = document.querySelectorAll('#self-hand .arcana-card');
    handCards.forEach((el) => {
      const id = Number(el.dataset.cardId);
      if (cfg.allowedCardId && id === cfg.allowedCardId) {
        el.classList.add('is-tutorial-target');
        const flipBtn = el.querySelector('.card-flip-btn');
        if (flipBtn && cfg.allowedReversed === false) {
          flipBtn.classList.add('is-tutorial-dimmed');
        } else if (flipBtn && cfg.allowedReversed === true) {
          flipBtn.classList.add('is-tutorial-focus-corner');
        }
      } else {
        el.classList.add('is-tutorial-dimmed');
      }
    });

    ['btn-art-scry', 'btn-art-transmute', 'btn-art-aegis'].forEach((id) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      const artKey = id.replace('btn-art-', '');
      if (cfg.allowedArt === artKey) {
        btn.classList.add('is-tutorial-target');
      } else {
        btn.classList.add('is-tutorial-dimmed');
      }
    });

    const btnPlay = document.getElementById('btn-play-selected');
    const btnFlip = document.getElementById('btn-flip-selected');
    if (btnPlay) {
      if (cfg.allowedCardId && cfg.allowedReversed === false) btnPlay.classList.add('is-tutorial-target');
      else btnPlay.classList.add('is-tutorial-dimmed');
    }
    if (btnFlip) {
      if (cfg.allowedCardId && cfg.allowedReversed === true) btnFlip.classList.add('is-tutorial-target');
      else btnFlip.classList.add('is-tutorial-dimmed');
    }
  }

  function refreshActiveStepUI() {
    const state = window.ArcanaGame && window.ArcanaGame.state;
    if (!state || !state.isTutorial) return;
    selfHealTutorialStep();

    if (isExternalModalBlocking()) {
      if (spotlightEl) spotlightEl.classList.add('hidden');
      if (bubbleEl) bubbleEl.classList.add('hidden');
      return;
    }

    if (modalSpotlightActive) {
      if (bubbleEl) bubbleEl.classList.remove('hidden');
      positionBubbleAndSpotlight();
      return;
    }
    if (
      currentStep === STEPS.STEP1_FEEDBACK ||
      currentStep === STEPS.STEP2_AI_SECRET ||
      currentStep === STEPS.STEP5B_INVERTED_CALLOUT
    ) {
      if (bubbleEl) bubbleEl.classList.remove('hidden');
      positionBubbleAndSpotlight();
      return;
    }
    if (state.phase !== 'awaiting_play' || state.busy || state.activePlayer !== 0) {
      hideOverlay();
      clearDomTutorialMarks();
      return;
    }

    const cfg = getHandStepConfig();
    if (!cfg) {
      hideOverlay();
      clearDomTutorialMarks();
      return;
    }
    applyTableDimming(cfg);
    showBubble({
      tag: cfg.tag,
      progress: cfg.progress,
      text: cfg.text,
      targetGetter: cfg.targetGetter,
      avoidGetter: cfg.avoidGetter
    });
  }

  function onPlayerTurnStart(turnNumber) {
    modalSpotlightActive = false;
    if (turnNumber === 1) currentStep = STEPS.STEP1_PLAY_DEMON;
    else if (turnNumber === 3) currentStep = STEPS.STEP3_PLAY_GUARD;
    else if (turnNumber === 5) currentStep = STEPS.STEP5A_CLICK_SCRY;
    else if (turnNumber === 7) currentStep = STEPS.STEP7_PLAY_KNIGHT;
    refreshActiveStepUI();
  }

  function onTableRendered() {
    refreshActiveStepUI();
  }

  function onExternalModalChanged() {
    refreshActiveStepUI();
  }

  function onActionSubmitted() {
    modalSpotlightActive = false;
    hideOverlay();
    clearDomTutorialMarks();
  }

  function canSelectHandCard(idx, card) {
    selfHealTutorialStep();
    const cfg = getHandStepConfig();
    if (!cfg) return false;
    return !!(cfg.allowedCardId && card && card.id === cfg.allowedCardId);
  }

  function canFlipCard(card, toReversed) {
    selfHealTutorialStep();
    const cfg = getHandStepConfig();
    if (!cfg || !cfg.allowedCardId || !card || card.id !== cfg.allowedCardId) return false;
    return toReversed === cfg.allowedReversed;
  }

  function canPlayCard(card, isReversed) {
    selfHealTutorialStep();
    const cfg = getHandStepConfig();
    if (!cfg || !cfg.allowedCardId || !card || card.id !== cfg.allowedCardId) return false;
    return !!isReversed === !!cfg.allowedReversed;
  }

  function canUseFateArt(artId) {
    selfHealTutorialStep();
    const cfg = getHandStepConfig();
    return !!(cfg && cfg.allowedArt && artId === cfg.allowedArt);
  }

  function onDemonModalOpen() {
    currentStep = STEPS.STEP1_DEMON_MODAL;
    modalSpotlightActive = true;
    clearDomTutorialMarks();
    showBubble({
      tag: '第 1 步 · 窥视底牌',
      progress: '1 / 7',
      text: '你已洞悉对手底牌【4·修女】，点击「记下了」继续！',
      targetGetter: () => document.getElementById('btn-demon-confirm')
    });
  }

  function onDemonModalResolved() {
    modalSpotlightActive = false;
    currentStep = STEPS.WAIT_AI_TURN;
    hideOverlay();
    clearDomTutorialMarks();
  }

  function onGuardModalOpen(gridEl) {
    currentStep = STEPS.STEP3_GUESS_NUN;
    modalSpotlightActive = true;
    clearDomTutorialMarks();
    if (gridEl) {
      gridEl.querySelectorAll('.guard-option').forEach((btn) => {
        if (btn.dataset.guessId === '4') {
          btn.classList.add('is-tutorial-target');
        } else {
          btn.disabled = true;
          btn.classList.add('is-tutorial-dimmed');
        }
      });
    }
    showBubble({
      tag: '第 3 步 · 精准审讯',
      progress: '3 / 7',
      text: '结合顶栏情报 👁 4·修女，点击【4 · 修女】击碎对手第 1 颗圣心！',
      targetGetter: () => gridEl && gridEl.querySelector('[data-guess-id="4"]')
    });
  }

  function onGuardGuessResolved() {
    modalSpotlightActive = false;
    currentStep = STEPS.WAIT_AI_TURN;
    hideOverlay();
    clearDomTutorialMarks();
  }

  function onScryModalOpen() {
    currentStep = STEPS.STEP5A_SCRY_BOTTOM;
    modalSpotlightActive = true;
    clearDomTutorialMarks();
    const topBtn = document.querySelector('[data-scry-choice="top"]');
    const botBtn = document.querySelector('[data-scry-choice="bottom"]');
    if (topBtn) {
      topBtn.disabled = true;
      topBtn.classList.add('is-tutorial-dimmed');
    }
    if (botBtn) botBtn.classList.add('is-tutorial-target');

    showBubble({
      tag: '第 4 步 · 占星控顶',
      progress: '4 / 7',
      text: '下张牌会由对手摸到，把危险的【2·禁军】沉入牌库底！',
      targetGetter: () => document.querySelector('[data-scry-choice="bottom"]')
    });
  }

  function onDivinationResolved(choice) {
    modalSpotlightActive = false;
    hideOverlay();
    clearDomTutorialMarks();
    if (choice === 'bottom' || currentStep === STEPS.STEP5A_SCRY_BOTTOM) {
      currentStep = STEPS.STEP5B_PLAY_EMPEROR_REV;
      if (divinationResyncTimer) clearTimeout(divinationResyncTimer);
      divinationResyncTimer = setTimeout(() => {
        divinationResyncTimer = null;
        refreshActiveStepUI();
      }, 150);
    }
  }

  function getTutorialAiAction(state, pIdx) {
    const ai = state.players[pIdx];
    if (!ai || !ai.hand || ai.hand.length === 0) return null;
    if (state.turnNumber === 2) {
      const idx = ai.hand.findIndex((c) => c.id === 4);
      return { cardIdx: idx >= 0 ? idx : 0, reversed: true };
    }
    if (state.turnNumber === 4) {
      const idx = ai.hand.findIndex((c) => c.id === 7);
      return { cardIdx: idx >= 0 ? idx : 0, reversed: false };
    }
    if (state.turnNumber === 6) {
      const idx = ai.hand.findIndex((c) => c.id === 5);
      return { cardIdx: idx >= 0 ? idx : 0, reversed: false };
    }
    return { cardIdx: 0, reversed: false };
  }

  function chooseTutorialSageKeep(drawnCards) {
    const idx = drawnCards.findIndex((c) => c.id === 5);
    return idx >= 0 ? idx : 0;
  }

  function waitForBubbleContinue(sid, stepKey, opts) {
    return new Promise((resolve) => {
      currentStep = stepKey;
      modalSpotlightActive = false;
      clearDomTutorialMarks();
      const finish = () => {
        activeWaitResolver = null;
        hideOverlay();
        resolve();
      };
      activeWaitResolver = finish;
      showBubble({
        ...opts,
        onNext: () => {
          const st = window.ArcanaGame && window.ArcanaGame.state;
          if (!st || sid !== st.sessionId) {
            finish();
            return;
          }
          finish();
        }
      });
    });
  }

  async function afterTurnResolved(state, actorIdx, sid) {
    if (sid !== state.sessionId || !state.isTutorial) return;
    const tutPause = (ms) => (window.ArcanaGame && typeof window.ArcanaGame.pause === 'function'
      ? window.ArcanaGame.pause(ms)
      : new Promise((r) => setTimeout(r, ms)));

    // Step 1 结果反馈（玩家 T1 打出正位 #5 恶魔后）
    if (actorIdx === 0 && state.turnNumber === 1) {
      await tutPause(550);
      if (sid !== state.sessionId || !state.isTutorial) return;
      await waitForBubbleContinue(sid, STEPS.STEP1_FEEDBACK, {
        tag: '情报已激活',
        progress: '1 / 7',
        text: '顶栏已亮起「👁 4·修女」！留意下回合打 2/6/9 号将触发「⚡审判链【破防】」无视防御。',
        targetGetter: () => document.querySelector('#opp-hand .opp-intel-pill') || document.getElementById('opp-hand'),
        nextLabel: '继续 ▶'
      });
      return;
    }

    // Step 2 讲解（教学 AI T1 盖置 #4 荆棘反甲后）
    if (actorIdx === 1 && state.turnNumber === 2) {
      await tutPause(550);
      if (sid !== state.sessionId || !state.isTutorial) return;
      await waitForBubbleContinue(sid, STEPS.STEP2_AI_SECRET, {
        tag: '第 2 步 · 深渊密仪',
        progress: '2 / 7',
        text: '对手盖下了一张暗紫色「深渊密仪」（可能是通缉、剧毒或反甲），直接进攻很危险——但你上回合的【5·正 恶魔】已为你点亮「⚡审判链」！',
        targetGetter: () => document.getElementById('opp-secret-slot'),
        nextLabel: '继续 ▶'
      });
      return;
    }

    // AI T2（#7 祭司）与 AI T3（#5 恶魔）结算后留足观察停顿
    if (actorIdx === 1 && (state.turnNumber === 4 || state.turnNumber === 6)) {
      await tutPause(1100);
      return;
    }

    // Step 5b 颠倒世界反馈（玩家 T3 逆位打出 #9 皇帝后）
    if (actorIdx === 0 && state.turnNumber === 5) {
      await tutPause(550);
      if (sid !== state.sessionId || !state.isTutorial) return;
      await waitForBubbleContinue(sid, STEPS.STEP5B_INVERTED_CALLOUT, {
        tag: '第 6 步 · 颠倒世界',
        progress: '6 / 7',
        text: '看！你的【1·市民】现在已化身 10 战力王者，而对手的【高阶 6–10】大牌全变弱了！',
        targetGetter: () =>
          document.querySelector('#self-hand .card-id-1 .card-num-badge') ||
          document.querySelector('#self-hand .card-id-1'),
        avoidGetter: () => document.getElementById('self-hand'),
        nextLabel: '继续 ▶'
      });
    }
  }

  function openWelcomeModal() {
    ensureUI();
    const card = modalBackdropEl.querySelector('#tutorial-modal-card');
    card.className = 'tutorial-modal-card';
    card.innerHTML = `
      <div class="tmc-badge">TWO FACED ORACLE · 3 分钟实战引导</div>
      <h2 class="tmc-title">✦ 初临《双面神谕》</h2>
      <p class="tmc-lead">4 回合真实牌桌实战（约 3 分钟），从容掌握正/逆位双态施法、审判链破防、占星控顶与颠倒世界绝杀！</p>
      <div class="tmc-highlights">
        <span>👁 窥牌审讯</span>
        <span>⚡ 审判链破防</span>
        <span>🔮 占星控顶</span>
        <span>🌑 颠倒翻盘</span>
      </div>
      <div class="tmc-actions">
        <button type="button" class="btn btn-gold btn-lg" id="tut-btn-start">🎓 开始 3 分钟实战教学</button>
        <button type="button" class="btn btn-ghost" id="tut-btn-skip-first">我是老手，跳过直接开战</button>
      </div>
    `;
    modalBackdropEl.classList.remove('hidden');

    card.querySelector('#tut-btn-start').addEventListener('click', () => {
      if (window.ArcanaAudio) window.ArcanaAudio.click();
      closeTutorialModal();
      start();
    });
    card.querySelector('#tut-btn-skip-first').addEventListener('click', () => {
      if (window.ArcanaAudio) window.ArcanaAudio.click();
      markTutorialCompleted();
      closeTutorialModal();
      if (window.ArcanaGame) {
        window.ArcanaGame.startNewGame(window.ArcanaGame.state.mode || 'ai-master');
      }
    });
  }

  function openSkipConfirmModal() {
    ensureUI();
    const card = modalBackdropEl.querySelector('#tutorial-modal-card');
    card.className = 'tutorial-modal-card is-compact';
    card.innerHTML = `
      <div class="tmc-badge">SKIP TUTORIAL</div>
      <h2 class="tmc-title">跳过当前新手教学？</h2>
      <p class="tmc-lead">跳过后将立即进入正常对局；随时可在大厅重新体验。</p>
      <div class="tmc-actions">
        <button type="button" class="btn btn-ghost" id="tut-confirm-stay">继续教学</button>
        <button type="button" class="btn btn-gold" id="tut-confirm-skip">跳过并开启正式对局</button>
      </div>
    `;
    modalBackdropEl.classList.remove('hidden');

    card.querySelector('#tut-confirm-stay').addEventListener('click', () => {
      if (window.ArcanaAudio) window.ArcanaAudio.click();
      closeTutorialModal();
    });
    card.querySelector('#tut-confirm-skip').addEventListener('click', () => {
      if (window.ArcanaAudio) window.ArcanaAudio.click();
      markTutorialCompleted();
      onExitTutorial();
      if (window.ArcanaGame) {
        window.ArcanaGame.startNewGame(window.ArcanaGame.state.mode || 'ai-master');
      }
    });
  }

  function onTutorialComplete() {
    currentStep = STEPS.COMPLETE;
    markTutorialCompleted();
    hideOverlay();
    clearDomTutorialMarks();
    setTutorialBodyClass(false);
    if (savedPace !== null && window.ArcanaGame && window.ArcanaGame.state) {
      window.ArcanaGame.state.pace = savedPace;
      savedPace = null;
    }

    ensureUI();
    const card = modalBackdropEl.querySelector('#tutorial-modal-card');
    card.className = 'tutorial-modal-card is-wide';
    card.innerHTML = `
      <div class="tmc-badge">TUTORIAL CLEARED · 启程祝贺</div>
      <h2 class="tmc-title">🏆 恭喜通关实战教学！</h2>
      <p class="tmc-lead">你已亲手完成「窥牌 → 审判链破防 → 占星沉底 → 暴君颠倒绝杀」。正式对局还有三大进阶精髓等你体验：</p>
      <div class="tmc-summary-list">
        <div class="tmc-summary-item">
          <div class="tsi-title">✦ 另两大共鸣</div>
          <div class="tsi-desc"><strong>▲ 阶梯升华</strong>（牌号 +1 获筹码）、<strong>✦ 双生同调</strong>（同牌号调天平 ±1）。</div>
        </div>
        <div class="tmc-summary-item">
          <div class="tsi-title">👼 唯一神圣牌 #10 天使</div>
          <div class="tsi-desc">正位留手隐秘推圣光，天平 ≤ -1 且有 2✧ 时可切逆位【堕天圣裁】破盾斩杀。</div>
        </div>
        <div class="tmc-summary-item">
          <div class="tsi-title">🌌 四大天象 &amp; 圣殿祝福</div>
          <div class="tsi-desc">正式双印对决中每局随机降临不同天象，败者可 3 选 1 圣殿祝福逆风翻盘。</div>
        </div>
      </div>
      <div class="tmc-actions">
        <button type="button" class="btn btn-gold btn-lg" id="tut-btn-real-game">⚔ 立即开启正式对局</button>
        <button type="button" class="btn btn-ghost" id="tut-btn-back-lobby">返回大厅</button>
      </div>
    `;
    modalBackdropEl.classList.remove('hidden');

    card.querySelector('#tut-btn-real-game').addEventListener('click', () => {
      if (window.ArcanaAudio) window.ArcanaAudio.click();
      closeTutorialModal();
      if (window.ArcanaGame) {
        window.ArcanaGame.startNewGame(window.ArcanaGame.state.mode || 'ai-master');
      }
    });
    card.querySelector('#tut-btn-back-lobby').addEventListener('click', () => {
      if (window.ArcanaAudio) window.ArcanaAudio.click();
      closeTutorialModal();
      if (window.ArcanaGame) {
        window.ArcanaGame.showLobby();
      }
    });
  }

  function start() {
    if (!window.ArcanaGame) return;
    ensureUI();
    onExitTutorial();

    const state = window.ArcanaGame.state;
    savedPace = state.pace;
    state.pace = '1';
    currentStep = STEPS.STEP1_PLAY_DEMON;
    setTutorialBodyClass(true);

    const deck = buildTutorialDeck();
    window.ArcanaGame.startTutorialRound(deck);
  }

  function init() {
    ensureUI();

    const btnLobbyTut = document.getElementById('btn-lobby-tutorial');
    if (btnLobbyTut) {
      btnLobbyTut.addEventListener('click', () => {
        if (window.ArcanaAudio) window.ArcanaAudio.click();
        start();
      });
    }

    window.addEventListener('resize', () => {
      if (window.ArcanaGame && window.ArcanaGame.state && window.ArcanaGame.state.isTutorial) {
        positionBubbleAndSpotlight();
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modalBackdropEl && !modalBackdropEl.classList.contains('hidden')) {
        if (currentStep !== STEPS.IDLE && currentStep !== STEPS.COMPLETE) {
          closeTutorialModal();
        }
      }
    });

    if (!hasCompletedTutorial()) {
      openWelcomeModal();
    }
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    start,
    onExitTutorial,
    onPlayerTurnStart,
    onTableRendered,
    onExternalModalChanged,
    onActionSubmitted,
    canSelectHandCard,
    canFlipCard,
    canPlayCard,
    canUseFateArt,
    nudgeInvalidAction,
    onDemonModalOpen,
    onDemonModalResolved,
    onGuardModalOpen,
    onGuardGuessResolved,
    onScryModalOpen,
    onDivinationResolved,
    getTutorialAiAction,
    chooseTutorialSageKeep,
    afterTurnResolved,
    onTutorialComplete,
    getCurrentStep: () => currentStep
  };
})();
