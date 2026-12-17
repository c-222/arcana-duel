/**
 * 《双面神谕 · Two Faced Oracle》智能 AI 决策核心
 * 公平算牌（绝不偷看玩家未公开底牌或牌库未知牌），具备中高阶战术意识：
 * 1. 统一「当前世界有效战力」getEffectivePower(cardNumber, isInvertedWorld)
 * 2. 对抗「审判链」威胁评估（警惕 5·正·恶魔后的【破防】连击，禁止盲开圣盾/结界）
 * 3. 1❤ 残血生存与明牌避险（进入高危防守态，优先防御/换牌/干扰，禁卖破绽慢速过牌）
 * 4. 占星术「留顶 / 沉底」智能判断（区分下张抽取方，禁止给玩家喂狙击牌/强牌）
 * 5. 筹码、秘仪共鸣、10 号天使堕天蓄力规划及 8·逆·器灵偷盾暴击
 * 6. 难度分层（normal 引入小幅扰动 / hard 严格执行全部评估）与 DEV 评分拆解日志
 */
window.ArcanaAI = (function () {
  const { CARD_DEFS } = window.ArcanaCards;

  /**
   * 公共函数：评估卡牌在当前世界下的基础有效战力
   * 正常世界为 cardNumber；颠倒世界为 11 - cardNumber
   * @param {number} cardNumber 卡牌编号 (1~10)
   * @param {boolean} isInvertedWorld 是否处于颠倒世界
   * @returns {number} 当前世界有效战力
   */
  function getEffectivePower(cardNumber, isInvertedWorld) {
    return isInvertedWorld ? 11 - cardNumber : cardNumber;
  }

  /**
   * 判断指定牌与正逆态是否触发【4·逆 荆棘反甲】重反噬（碎 1 心）
   */
  function isHeavyThornsCard(cardNumber, reversed) {
    return reversed ? cardNumber === 10 : (cardNumber === 2 || cardNumber === 6 || cardNumber === 9);
  }

  /**
   * 判断牌局当前是否处于颠倒世界
   */
  function isInvertedWorld(state) {
    return !!(state && state.deepMode && state.invertedWorld);
  }

  /**
   * 计算含天象法则修正（暗影帷幕：颠倒世界 1~4 号 +1）后的实战拼点战力
   */
  function getBattlePower(state, cardNumber) {
    const inverted = isInvertedWorld(state);
    let power = getEffectivePower(cardNumber, inverted);
    if (inverted && state.decree && state.decree.id === 'shadow_veil' && cardNumber <= 4) {
      power += 1;
    }
    return power;
  }

  /**
   * 规范化难度参数：支持 'normal' 与 'hard'（向下兼容旧称呼 'master'）
   */
  function normalizeDifficulty(difficulty) {
    return difficulty === 'normal' ? 'normal' : 'hard';
  }

  /**
   * 检测是否处于开发模式（DEV）
   */
  function isDevMode(state) {
    if (state && state.devMode === true) return true;
    if (typeof window !== 'undefined') {
      if (window.DEV === true || window.__ARCANA_DEV__ === true) return true;
      try {
        if (window.localStorage && window.localStorage.getItem('arcana_dev') === '1') return true;
      } catch (_) {
        // 忽略受限存储环境异常
      }
      if (window.location) {
        const host = window.location.hostname || '';
        const search = window.location.search || '';
        if (/^(localhost|127\.0\.0\.1|::1|0\.0\.0\.0)$/.test(host) || /[?&](dev|debug)=1/.test(search)) {
          return true;
        }
      }
    }
    if (typeof process !== 'undefined' && process.env) {
      if (process.env.DEV === '1' || process.env.DEV === 'true' || process.env.NODE_ENV === 'development') {
        return true;
      }
    }
    return false;
  }

  /**
   * 创建单动作评分拆解收集器
   */
  function createScoreTracker() {
    const breakdown = [];
    let score = 0;
    return {
      add(reason, delta) {
        if (!delta) return;
        const rounded = Math.round(delta * 100) / 100;
        score += rounded;
        breakdown.push({ reason, delta: rounded });
      },
      getScore() {
        return Math.round(score * 100) / 100;
      },
      getBreakdown() {
        return breakdown;
      }
    };
  }

  /**
   * DEV 模式下向控制台输出各候选动作评分拆解
   */
  function logDecisionBreakdown(state, title, candidates, selectedLabel) {
    if (!isDevMode(state) || typeof console === 'undefined') return;
    const turnTag = state && typeof state.turnNumber === 'number' ? `T${state.turnNumber}` : 'T?';
    const header = `[ArcanaAI][DEV][${turnTag}] ${title} -> 选择: ${selectedLabel}`;
    if (typeof console.groupCollapsed === 'function') {
      console.groupCollapsed(header);
      candidates.forEach((item) => {
        const mark = item.label === selectedLabel ? '★' : ' ';
        const parts = (item.breakdown || [])
          .map((b) => `${b.reason}:${b.delta > 0 ? `+${b.delta}` : b.delta}`)
          .join(' | ');
        console.log(`${mark} ${item.label} = ${item.score}  [${parts}]`);
      });
      console.groupEnd();
    } else {
      console.log(header, candidates);
    }
  }

  /**
   * 基于合法可见区（弃牌堆、结算区、己方手牌）统计牌库与对手未知牌的剩余数量
   */
  function getRemainingCounts(state, aiIndex) {
    const counts = {};
    for (let id = 1; id <= 10; id++) counts[id] = CARD_DEFS[id].count;

    state.players.forEach((p) => {
      p.discards.forEach((c) => {
        if (counts[c.id] > 0) counts[c.id]--;
      });
    });
    if (state.resolvingCard && counts[state.resolvingCard.id] > 0) {
      counts[state.resolvingCard.id]--;
    }
    const ai = state.players[aiIndex];
    ai.hand.forEach((c) => {
      if (counts[c.id] > 0) counts[c.id]--;
    });
    return counts;
  }

  /**
   * 公平推算对手「密仪槽」中未知深渊密仪的概率分布（绝不偷看真实牌号，仅依弃牌堆与可见情报推算）
   */
  function getOppSecretProbs(state, aiIndex) {
    const opp = state.players[1 - aiIndex];
    if (!state.deepMode || !opp || !opp.secretSlot) {
      return { active: false, pBounty: 0, pPoison: 0, pThorns: 0, rem2: 0, rem3: 0, rem4: 0 };
    }
    const rem = getRemainingCounts(state, aiIndex);
    const knownOppId = getKnownOppCardId(state, aiIndex);
    if (knownOppId !== null && rem[knownOppId] > 0) {
      rem[knownOppId]--;
    }
    const w2 = Math.max(0, rem[2] || 0);
    const w3 = Math.max(0, rem[3] || 0);
    const w4 = Math.max(0, rem[4] || 0);
    const total = w2 + w3 + w4;
    if (total <= 0) {
      return { active: true, pBounty: 1 / 3, pPoison: 1 / 3, pThorns: 1 / 3, rem2: 0, rem3: 0, rem4: 0 };
    }
    return {
      active: true,
      pBounty: w2 / total,
      pPoison: w3 / total,
      pThorns: w4 / total,
      rem2: w2,
      rem3: w3,
      rem4: w4
    };
  }

  /**
   * 评估「双生同调 · 宿命偏转」对保留牌与当前局势的最大收益
   */
  function evaluateDeflectOption(state, aiIndex, direction, keepCard) {
    const ai = state.players[aiIndex];
    const opp = state.players[1 - aiIndex];
    const bal = state.balance;
    const inverted = isInvertedWorld(state);
    const decreeId = state.deepMode && state.decree ? state.decree.id : null;
    const canGainFate = !(ai.fateLockTurns > 0);
    const t = createScoreTracker();

    const keepNorm = keepCard ? getEffectivePower(keepCard.id, false) : 5;
    const keepInv = keepCard
      ? getEffectivePower(keepCard.id, true) + (decreeId === 'shadow_veil' && keepCard.id <= 4 ? 1 : 0)
      : 5;
    const hasAngelInHand = !!(keepCard && keepCard.id === 10) || ai.hand.some((c) => c.id === 10);

    if (direction === 'holy') {
      if (bal >= 4) {
        t.add('圣光极限(+4)转+1◇', (canGainFate && ai.fate < 3) ? 28 : 4);
      } else {
        if (bal === 3) {
          if (ai.hearts < ai.maxHearts) t.add('推动至+4触发白昼圣域回心', 110);
          else if (canGainFate && ai.fate < 2) t.add('推动至+4触发白昼圣域+1◇', 4);
          else t.add('满心推动+4浪费圣域回心', -16);
        }
        if (inverted && bal === -1) {
          const diff = keepNorm - keepInv;
          t.add('推回0点净化颠倒世界', diff >= 2 ? 68 + diff * 6 : diff <= -2 ? -85 : -10);
        } else {
          if (keepNorm > keepInv) t.add('强牌倾向圣光/正常世界', bal <= 0 ? (keepNorm - keepInv) * 5 : (keepNorm - keepInv) * 2);
          else if (keepInv > keepNorm) t.add('小点弱牌不宜推向圣光', (keepNorm - keepInv) * 4);
        }
        if (hasAngelInHand && (ai.hearts < opp.hearts || opp.hearts <= 1) && bal <= 0) {
          t.add('保留10·天使不宜远离深渊门槛', -24);
        }
        if (bal >= 1 && ai.hearts < ai.maxHearts) {
          t.add('蓄力接近+4白昼圣域回心', 18);
        } else if (bal >= 1 && ai.hearts >= ai.maxHearts && opp.hearts < opp.maxHearts) {
          t.add('敌残血不宜推向+4助敌回心', -28);
        } else if (bal >= 2 && ai.hearts >= ai.maxHearts) {
          t.add('满心保留圣域回心缓冲', -10);
        }
      }
    } else {
      if (bal <= -4) {
        const canGain = canGainFate && ai.fate < 3;
        t.add('深渊极限(-4)直接获+1◇', canGain ? 36 : 4);
        if (keepInv > keepNorm) t.add('维持-4颠倒世界护持小点牌', 14);
      } else {
        if (!inverted && bal === -3) {
          const diff = keepInv - keepNorm;
          t.add('推动至-4开启颠倒世界', diff >= 2 ? 72 + diff * 6 : diff <= -2 ? -75 : 8);
        } else {
          if (keepInv > keepNorm) t.add('小点牌倾向推向深渊颠倒', (keepInv - keepNorm) * 5);
          else if (keepNorm > keepInv) t.add('高点数大牌不宜推向深渊', (keepInv - keepNorm) * 4);
        }
        if (bal >= 1 && ai.hearts >= ai.maxHearts && opp.hearts < opp.maxHearts) {
          t.add('拉回深渊防敌触发+4回心', 22);
        } else if (bal >= 2 && ai.hearts >= ai.maxHearts) {
          t.add('满心控天平留白昼圣域缓冲', 12);
        }
        if (hasAngelInHand && (ai.hearts < opp.hearts || opp.hearts <= 1 || ai.fate >= 1)) {
          if (bal === 0) t.add('推至-1解锁10·逆堕天圣裁', 52);
          else if (bal <= -1) t.add('巩固深渊维持堕天条件', 20);
        }
      }
    }
    return t;
  }

  /**
   * 获取玩家已暴露给 AI 的手牌编号（仅读取合法的 knownOppCardUid）
   */
  function getKnownOppCardId(state, aiIndex) {
    const ai = state.players[aiIndex];
    const opp = state.players[1 - aiIndex];
    if (!ai.knownOppCardUid) return null;
    const found = opp.hand.find((c) => c.uid === ai.knownOppCardUid);
    return found ? found.id : null;
  }

  /**
   * 获取玩家当前有效的【探阶】情报（仅读取合法的 knownOppTier）
   */
  function getActiveOppTier(state, aiIndex) {
    const ai = state.players[aiIndex];
    const opp = state.players[1 - aiIndex];
    if (!ai.knownOppTier || !opp.hand[0]) return null;
    return ai.knownOppTier.uid === opp.hand[0].uid ? ai.knownOppTier : null;
  }

  /**
   * 判断己方某张牌是否已暴露给玩家（基于合法可见的对手已知标记）
   */
  function isCardExposedToOpp(opp, card) {
    if (!opp || !card) return false;
    if (opp.knownOppCardUid === card.uid) return true;
    if (opp.uncertainOppCard && opp.uncertainOppCard.trackedUid === card.uid) return true;
    return false;
  }

  /**
   * 判断玩家上一张打出的牌是否为 5·正·恶魔（构成下回合【破防】审判链威胁）
   */
  function hasOppJudgmentThreat(state, opp) {
    return !!(state.deepMode && opp && opp.lastPlayedId === 5 && !opp.lastPlayedReversed);
  }

  /**
   * 判断 AI 手握 10·天使时是否处于应当蓄力攒够 2✧ 触发堕天圣裁的状态
   */
  function getAngelPlanContext(state, ai, opp) {
    const hasAngel = ai.hand.some((c) => c.id === 10);
    if (!hasAngel || !state.deepMode) {
      return { hasAngel: false, shouldSaveFate: false, isDisadvantaged: false };
    }
    const inverted = isInvertedWorld(state);
    const maxNonAngelPow = ai.hand
      .filter((c) => c.id !== 10)
      .reduce((mx, c) => Math.max(mx, getEffectivePower(c.id, inverted)), 0);
    const isDisadvantaged =
      ai.hearts < opp.hearts ||
      !!opp.shield ||
      (inverted && maxNonAngelPow <= 4) ||
      (ai.hearts === 1 && state.deck.length <= 5);
    const balanceInRange = state.balance <= -1;
    const balanceReachableByReverse = state.balance === 0 || (state.balance === 1 && ai.hand.some((c) => c.id === 1));
    const urgentTarget = opp.hearts <= 1 || isDisadvantaged;
    const shouldSaveFate = urgentTarget && (balanceInRange || balanceReachableByReverse) && ai.fate <= 2;
    return {
      hasAngel: true,
      shouldSaveFate,
      balanceInRange,
      balanceReachableByReverse,
      isDisadvantaged,
      urgentTarget
    };
  }

  /**
   * 在当前世界下，根据【探阶】区间计算对手可能的最小/最大拼点战力
   */
  function getTierPowerBounds(state, isHigh) {
    const p1 = getBattlePower(state, isHigh ? 6 : 1);
    const p2 = getBattlePower(state, isHigh ? 10 : 5);
    return { min: Math.min(p1, p2), max: Math.max(p1, p2) };
  }

  /**
   * 评估在给定 cardIdx 上打出正位或逆位动作的详细得分与拆解
   */
  function evaluateCardModeDetail(state, aiIndex, playIdx, reversed, difficulty = 'hard') {
    const ai = state.players[aiIndex];
    const opp = state.players[1 - aiIndex];
    const card = ai.hand[playIdx];
    const keep = ai.hand[1 - playIdx] || card;
    const diff = normalizeDifficulty(difficulty);
    const inverted = isInvertedWorld(state);
    const tracker = createScoreTracker();

    const oppShield = opp.shield;
    const knownOppId = getKnownOppCardId(state, aiIndex);
    const activeTier = getActiveOppTier(state, aiIndex);
    const peasantPublicCount = state.getPublicPeasantCount();
    const deckLeft = state.deck.length;
    const decreeId = state.deepMode && state.decree ? state.decree.id : null;
    const detectResonance = window.ArcanaInnovations ? window.ArcanaInnovations.detectResonance : null;

    const keepEffPow = getEffectivePower(keep.id, inverted);
    const keepBattlePow = getBattlePower(state, keep.id);
    const cardBattlePow = getBattlePower(state, card.id);
    const endGameFactor = deckLeft <= 4 ? 2.4 : deckLeft <= 8 ? 1.3 : 0.7;

    // 1. 留牌与出牌基础有效战力评估（全程调用统一有效战力函数）
    tracker.add('留牌与出牌有效战力', keepBattlePow * 4.5 * endGameFactor - cardBattlePow * 2.1);

    const canGainFate = !(ai.fateLockTurns > 0);
    const oppHasJudgmentThreat = hasOppJudgmentThreat(state, opp);
    const keepExposed = isCardExposedToOpp(opp, keep);
    const secretProbs = getOppSecretProbs(state, aiIndex);
    const oppThornsProb = opp.thorns ? 1 : (secretProbs.active ? secretProbs.pThorns : 0);
    const handInDanger = ai.hearts === 1 && ai.hand.some(
      (c) => getEffectivePower(c.id, inverted) <= 5 || isCardExposedToOpp(opp, c)
    );
    const keepInDanger = ai.hearts === 1 && (keepEffPow <= 5 || keepExposed);
    const angelPlan = getAngelPlanContext(state, ai, opp);

    // 2. 命运天平意图：根据保留牌在当前世界的有效战力决定维持或翻转世界
    if (state.deepMode) {
      if (keepEffPow <= 3) {
        if (!inverted) {
          tracker.add('天平意图(弱牌求翻颠倒)', reversed ? 22 : -6);
        } else {
          tracker.add('天平意图(颠倒弱牌求还原)', !reversed ? (state.balance === -1 ? 28 : 18) : -14);
        }
      } else if (keepEffPow >= 8) {
        if (!inverted) {
          const staySafe = state.balance <= 0;
          tracker.add('天平意图(强牌稳正常世界)', !reversed ? (staySafe ? 14 : 4) : (staySafe ? -12 : -3));
        } else {
          tracker.add('天平意图(强牌守颠倒世界)', reversed ? 14 : -14);
        }
      }
      if (ai.hearts >= ai.maxHearts && !inverted) {
        if (opp.hearts < opp.maxHearts && state.balance === 2) {
          tracker.add('控天平防敌下回合+4回心', !reversed ? -22 : 16);
        } else if (state.balance === 2) {
          tracker.add('满心保留白昼圣域缓冲', !reversed ? -14 : 10);
        } else if (state.balance === 3 && opp.hearts >= opp.maxHearts) {
          tracker.add('满心避免浪费+4圣域回心', !reversed ? (ai.fate >= 2 ? -26 : -14) : 10);
        }
      }
      if (inverted && reversed && state.balance <= -4 && (ai.abyssSurgeCount || 0) < 2 && canGainFate && ai.fate < 3) {
        tracker.add('深渊涌流额外获筹', 10);
      }
      if (!reversed && state.balance >= 3 && ai.hearts < ai.maxHearts) {
        tracker.add('白昼圣域临界回心收益', 45);
      }
    }

    // 3. 秘仪共鸣连携扫描（审判链 / 阶梯升华 / 双生同调）与主动起手铺垫
    const resonance = state.deepMode && detectResonance
      ? detectResonance(ai.lastPlayedId, card.id, !!ai.lastPlayedReversed)
      : null;
    if (resonance) {
      if (resonance.pierceShield) {
        if (!reversed) {
          tracker.add('⚡审判链共鸣(破防)', (oppShield || oppThornsProb > 0.2) ? 96 : 44);
        } else if (oppThornsProb > 0.2) {
          tracker.add('⚡审判链穿反甲', Math.round(42 * oppThornsProb));
        }
      }
      if (resonance.bonusFate && canGainFate && ai.fate < 3) {
        const needFateUrgent = (angelPlan.hasAngel && ai.fate < 2) || (ai.hearts === 1 && ai.fate < 3);
        tracker.add('▲阶梯升华(+1✧)', needFateUrgent ? 36 : 22);
      }
      if (resonance.deflectBalance) {
        const hScore = evaluateDeflectOption(state, aiIndex, 'holy', keep).getScore();
        const aScore = evaluateDeflectOption(state, aiIndex, 'abyss', keep).getScore();
        const bestDeflect = Math.max(hScore, aScore);
        tracker.add('✦双生同调(宿命偏转)', Math.max(12, Math.min(48, Math.round(16 + bestDeflect * 0.32))));
      }
    }
    // 扫描手牌下回合共鸣铺垫（打 5·正 铺 2/6/9，或打小号铺大号阶梯）
    if (state.deepMode && ai.hand.length >= 2 && card.id !== keep.id) {
      if (!reversed && card.id === 5 && (keep.id === 2 || keep.id === 6 || keep.id === 9)) {
        tracker.add('铺垫下回合⚡审判链', (oppShield || oppThornsProb > 0.2) ? 74 : 64);
      } else if (keep.id === card.id + 1 && canGainFate && ai.fate < 2) {
        tracker.add('铺垫下回合▲阶梯升华', 10);
      }
    }

    if (decreeId === 'golden_even' && !reversed && card.id % 2 === 0 && canGainFate && ai.fate < 3) {
      tracker.add('天象·黄金律法(+1✧)', 12);
    }
    if (decreeId === 'shadow_veil' && reversed && canGainFate && ai.fate < 3) {
      tracker.add('天象·暗影帷幕(+1✧)', 14);
    }

    // 4. 防御阻挡与未知深渊密仪（2·通缉 / 3·剧毒 / 4·反甲）概率风险推算
    const def = CARD_DEFS[card.id];
    const isTargeted = reversed
      ? !!(def.reversed && def.reversed.targeted)
      : def.targeted;
    const bypassAllDefense = !!(resonance && resonance.pierceShield);
    const ignoresShieldOnly = !!(reversed && (card.id === 5 || card.id === 8 || card.id === 10));
    const effectiveOppShield = oppShield && !bypassAllDefense && !ignoresShieldOnly;

    if (effectiveOppShield && isTargeted) {
      tracker.add('目标圣盾阻挡', (reversed && card.id === 9) ? -18 : -54);
      if (card.id === 2 || card.id === 6 || card.id === 8) {
        tracker.add('进攻牌受盾损耗', -18);
      }
    }

    if (state.deepMode && oppThornsProb > 0 && !bypassAllDefense && isTargeted && !effectiveOppShield) {
      if (isHeavyThornsCard(card.id, reversed)) {
        const canBreakHeart =
          (!reversed && card.id === 2 && knownOppId !== null && knownOppId !== 10) ||
          (!reversed && card.id === 6 && knownOppId !== null && keepBattlePow > getBattlePower(state, knownOppId)) ||
          (!reversed && card.id === 9 && knownOppId === 10);
        if (!canBreakHeart && !(reversed && card.id === 10)) {
          const basePenalty = ai.hearts <= 1 ? -175 : -62;
          const label = opp.thorns
            ? '敌方荆棘反甲重反噬'
            : `推算重反甲风险(${Math.round(oppThornsProb * 100)}%)`;
          tracker.add(label, Math.round(basePenalty * oppThornsProb));
        }
      } else {
        const lightPenalty = (ai.fate > 0 ? -14 : -4) + (!keepExposed ? -8 : 0);
        const label = opp.thorns
          ? '敌方荆棘反甲轻反噬(失1✧亮牌)'
          : `推算轻反甲损耗(${Math.round(oppThornsProb * 100)}%)`;
        tracker.add(label, Math.round(lightPenalty * oppThornsProb));
      }
    }

    if (secretProbs.active) {
      const purgeProb = secretProbs.pBounty + secretProbs.pPoison;
      if (!reversed && card.id === 4 && purgeProb > 0) {
        tracker.add(`4·正净除未知密仪(${Math.round(purgeProb * 100)}%)`, Math.round((ai.hearts === 1 ? 76 : 44) * purgeProb));
      }
      if (secretProbs.pBounty > 0 && isCardExposedToOpp(opp, card) && ai.hand.length >= 2 && !(!reversed && card.id === 4)) {
        tracker.add(
          `避险·暴露牌恐踩中通缉(${Math.round(secretProbs.pBounty * 100)}%)`,
          Math.round((ai.hearts === 1 ? -185 : -105) * secretProbs.pBounty)
        );
      }
      if (secretProbs.pPoison > 0 && playIdx === 0 && ai.hand.length >= 2 && !(!reversed && card.id === 4) && (ai.fate > 0 || canGainFate)) {
        tracker.add(
          `避险·旧手牌恐触发剧毒(${Math.round(secretProbs.pPoison * 100)}%)`,
          Math.round(-28 * secretProbs.pPoison)
        );
      }
      if (secretProbs.pThorns >= 0.34 && !isTargeted) {
        tracker.add(`避险·非指向绕开反甲(${Math.round(secretProbs.pThorns * 100)}%)`, Math.round(16 * secretProbs.pThorns));
      }
    }

    // 5. 正位 / 逆位单卡专项收益
    if (!reversed) {
      switch (card.id) {
        case 1:
          if (peasantPublicCount === 0) {
            if (!effectiveOppShield) {
              tracker.add(
                '1·正市井密探(探阶)',
                (activeTier || knownOppId !== null) ? 14 : (deckLeft <= 6 ? 34 : 28)
              );
            }
          } else if (!effectiveOppShield) {
            tracker.add('1·正市民觉醒(强弃)', 44);
            if (knownOppId === 10 && deckLeft === 0) {
              tracker.add('1·正空库斩杀天使', 180);
            } else if (knownOppId === 10) {
              tracker.add('1·正防喂天使盾', -22);
            }
          }
          break;
        case 2:
          if (!effectiveOppShield) {
            if (knownOppId !== null) {
              tracker.add(
                knownOppId === 10 ? '2·正破10重摸' : '2·正明牌精准点杀',
                knownOppId === 10 ? (deckLeft === 0 ? 210 : 62) : (opp.hearts === 1 ? 200 : 138)
              );
            } else {
              tracker.add('2·正盲猜探阶', (activeTier ? 42 : 20) + (deckLeft <= 6 ? 18 : 6));
            }
          }
          break;
        case 3:
          if (!effectiveOppShield) {
            tracker.add('3·正灾厄侵蚀', 24);
            if (oppHasJudgmentThreat) {
              tracker.add('3·正打断敌方⚡审判链', 95);
            } else if (opp.lastPlayedId) {
              tracker.add('3·正清空敌上牌记录', 16);
            }
            if (opp.fate >= 2) tracker.add('3·正封锁高筹码敌秘仪', 20);
            if (!inverted && state.balance <= -2) tracker.add('3·正防天平坠入深渊', 16);
          }
          break;
        case 4: {
          tracker.add('4·正圣盾净灵', 36);
          if (keepEffPow >= 8 || ai.hearts === 1) tracker.add('4·正护持高危/强底牌', 22);
          if (oppShield) tracker.add('4·正对盾拖延', 12);
          const hasStatusToCleanse = !!(ai.plagueLockActive || (secretProbs.active && (secretProbs.pBounty + secretProbs.pPoison) > 0.35));
          if (ai.plagueLockActive) tracker.add('4·正净除灾厄侵蚀', 18);
          if (oppHasJudgmentThreat) {
            tracker.add('警惕5·正审判链【破防】无效圣盾', hasStatusToCleanse ? -85 : -95);
          }
          break;
        }
        case 5:
          if (!effectiveOppShield) {
            tracker.add('5·正恶魔窥视底牌', knownOppId === null ? 44 : 18);
            if (keep.id === 2 || keep.id === 6 || keep.id === 9) {
              tracker.add('5·正手握后续审判牌', 28);
            }
          }
          break;
        case 6:
          if (!effectiveOppShield) {
            if (knownOppId !== null) {
              const oppBattlePow = getBattlePower(state, knownOppId);
              if (keepBattlePow > oppBattlePow) {
                tracker.add('6·正明牌决斗必胜', opp.hearts === 1 ? 195 : 146);
              } else if (keepBattlePow < oppBattlePow) {
                tracker.add('6·正明牌决斗必败', -170);
              } else {
                const tieScore = (decreeId === 'iron_arena' && ai.fate !== opp.fate)
                  ? (ai.fate > opp.fate ? 115 : -135)
                  : 18;
                tracker.add('6·正明牌战力平局', tieScore);
              }
            } else if (activeTier) {
              const bounds = getTierPowerBounds(state, activeTier.isHigh);
              if (keepBattlePow > bounds.max) {
                tracker.add('6·正探阶确认必胜', opp.hearts === 1 ? 140 : 102);
              } else if (keepBattlePow < bounds.min) {
                tracker.add('6·正探阶确认必败', -130);
              } else {
                tracker.add('6·正探阶均势拼点', keepBattlePow >= 6 ? 24 : -28);
              }
            } else {
              if (keepBattlePow >= 9) tracker.add('6·正高有效战力决斗', 68);
              else if (keepBattlePow >= 7) tracker.add('6·正中高有效战力决斗', 38);
              else if (keepBattlePow >= 5) tracker.add('6·正中等有效战力决斗', 10);
              else tracker.add('6·正低有效战力盲拼风险', -58);
            }
          }
          break;
        case 7:
          if (deckLeft >= 3) tracker.add('7·正神谕预见(3/4选1)', 34 + (ai.fate < 3 ? 10 : 0));
          else if (deckLeft >= 2) tracker.add('7·正神谕预见(残库)', 20 + (ai.fate < 3 ? 8 : 0));
          else tracker.add('7·正神谕预见(将尽)', ai.fate < 3 ? 8 : -8);
          break;
        case 8:
          if (!effectiveOppShield) {
            if (knownOppId !== null) {
              const oppBattlePow = getBattlePower(state, knownOppId);
              if (oppBattlePow > keepBattlePow) {
                tracker.add('8·正明牌换强牌+圣盾', 72 + (oppBattlePow - keepBattlePow) * 14);
              } else if (oppBattlePow === keepBattlePow && (keepExposed || ai.hearts === 1)) {
                tracker.add('8·正洗情报+圣盾', 26);
              } else {
                tracker.add('8·正明牌亏战力换牌', -54);
              }
            } else if (activeTier) {
              const bounds = getTierPowerBounds(state, activeTier.isHigh);
              if (keepBattlePow < bounds.min) {
                tracker.add('8·正探阶必赚换牌', 68);
              } else if (keepBattlePow <= 5 && bounds.max >= 6) {
                tracker.add('8·正探阶倾向换大牌', 40);
              } else if (keepBattlePow > bounds.max) {
                tracker.add('8·正探阶亏战力换牌', -58);
              } else {
                tracker.add('8·正探阶均势换牌', 14);
              }
            } else {
              if (keepBattlePow <= 3) tracker.add('8·正低战力换牌+盾', 56);
              else if (keepBattlePow <= 5) tracker.add('8·正中低战力换牌+盾', 22);
              else tracker.add('8·正高战力不轻易交牌', -60);
            }
            if (oppHasJudgmentThreat) {
              tracker.add('8·正干扰5·正审判链情报', 65);
            } else if (keepExposed && keepBattlePow <= 6) {
              tracker.add('8·正洗掉已暴露底牌', 22);
            }
          }
          break;
        case 9:
          if (!effectiveOppShield && !(state.deepMode && oppThornsProb >= 0.5 && !bypassAllDefense)) {
            if (knownOppId === 10) {
              tracker.add('9·正处决10号天使', (opp.hearts <= 1 || deckLeft === 0) ? 290 : 215);
            } else if (deckLeft === 0) {
              tracker.add('9·正空库必弃斩杀', 105);
            } else if (oppShield && bypassAllDefense) {
              tracker.add('9·正审判链破盾', 62);
            } else if (keepBattlePow >= 7) {
              tracker.add('9·正压制手牌', 42);
            } else {
              tracker.add('9·正常规威压', 24);
            }
            if (opp.fate > 0) tracker.add('9·正额外削筹', 12);
          } else {
            tracker.add('9·正受防御阻挡', 8);
          }
          break;
      }
    } else {
      switch (card.id) {
        case 1: {
          tracker.add('1·逆暴民起义(天平-2)', 24);
          if (!inverted && state.balance <= -2 && getEffectivePower(keep.id, true) >= 7) {
            tracker.add('1·逆翻颠倒变强牌', 55);
          }
          if (keep.id !== 10 && keepBattlePow <= 3 && deckLeft >= 1) {
            tracker.add('1·逆换掉弱底牌', 22);
          }
          if (keep.id === 10 && canGainFate && ai.fate < 3) {
            tracker.add('1·逆持天使改为+1✧', (state.deepMode && ai.fate < 2) ? 26 : 16);
          }
          break;
        }
        case 2: {
          const persistentShield = !!(opp.shield && opp.shieldFromDawn);
          let score2 = knownOppId !== null && knownOppId !== 10 ? 72 : 40;
          if (persistentShield) score2 -= 24;
          tracker.add('2·逆深渊密仪(通缉)', score2);
          break;
        }
        case 3: {
          const persistentShield = !!(opp.shield && opp.shieldFromDawn);
          const score3 = 38 + (opp.fate >= 1 ? 10 : 0) - (persistentShield ? 20 : 0);
          tracker.add('3·逆深渊密仪(剧毒)', score3);
          if (knownOppId === 10 && !persistentShield) tracker.add('3·逆逼现天使扣筹', 38);
          break;
        }
        case 4:
          tracker.add('4·逆深渊密仪(反甲)', (ai.hearts === 2 ? 42 : 28));
          if (opp.fate >= 1) tracker.add('4·逆威慑削筹', 8);
          if (oppHasJudgmentThreat) tracker.add('4·逆对抗审判链搏心理', 35);
          break;
        case 5: {
          const needSwap = deckLeft > 0 && keep.id !== 10 && keepBattlePow <= 5;
          tracker.add('5·逆深渊窃约', knownOppId === null ? 14 : 2);
          if (needSwap) {
            tracker.add('5·逆弱底牌洗换潜力', keepBattlePow <= 3 ? 32 : 18);
          } else if (keep.id === 10 || keepBattlePow >= 7) {
            tracker.add('5·逆保留强牌无需调包', -10);
          }
          if (oppShield) tracker.add('5·逆【破盾】无视圣盾', needSwap ? 20 : 8);
          if (!effectiveOppShield && (keep.id === 2 || keep.id === 6 || keep.id === 9)) {
            tracker.add('5·逆错失⚡审判链机会', -16);
          }
          break;
        }
        case 6:
          if (!effectiveOppShield) {
            const shieldWinBonus = ai.hearts === 1 && !oppHasJudgmentThreat ? 34 : 22;
            if (knownOppId !== null) {
              const oppBattlePow = getBattlePower(state, knownOppId);
              if (keepBattlePow < oppBattlePow) {
                tracker.add('6·逆明牌必劫强牌+圣盾', 84 + shieldWinBonus + (oppBattlePow - keepBattlePow) * 14);
              } else {
                tracker.add('6·逆明牌劫掠无效仅亮牌', -26);
              }
            } else if (activeTier) {
              const bounds = getTierPowerBounds(state, activeTier.isHigh);
              if (keepBattlePow < bounds.min) {
                tracker.add('6·逆探阶确认必劫+圣盾', 78 + shieldWinBonus);
              } else if (keepBattlePow >= bounds.max) {
                tracker.add('6·逆探阶确认劫掠无效', -24);
              } else if (keepBattlePow <= 5) {
                tracker.add('6·逆探阶较大概率劫掠+圣盾', 58);
              } else {
                tracker.add('6·逆探阶高战力劫掠风险', -22);
              }
            } else {
              if (keepBattlePow <= 4) tracker.add('6·逆低战力以弱劫强+圣盾', 70);
              else if (keepBattlePow <= 5) tracker.add('6·逆中低战力劫掠+圣盾', 36);
              else tracker.add('6·逆高战力劫掠收益低', -28);
            }
          }
          break;
        case 7: {
          const non7Discards = state.players.some((p) => p.discards.some((c) => c.id <= 8 && c.id !== 7));
          const hasGoodGrave = state.players.some((p) => p.discards.some((c) => c.id <= 8));
          if (hasGoodGrave) {
            tracker.add('7·逆禁忌回溯(洗牌)', deckLeft <= 4 ? 26 : 18);
          }
          if (canGainFate && ai.fate < 3) {
            const fateVal = (angelPlan.hasAngel && ai.fate < 2) || ai.fate <= 1 ? 26 : 20;
            tracker.add('7·逆禁忌回溯(+1✧续航)', fateVal);
          } else {
            tracker.add('7·逆禁忌回溯(筹码溢出)', 6);
          }
          if ((ai.lastPlayedId === 7 || state.turnNumber >= 24) && deckLeft <= 1 && !non7Discards) {
            tracker.add('避免7·逆残库无限回溯拖局', -80);
          }
          break;
        }
        case 8: {
          if (opp.shield) {
            tracker.add('8·逆【破盾】抢夺圣盾', 115);
            const likelyAegis = !!(opp.shieldFromAegis || (!opp.shieldFromDawn && !(opp.lastPlayedId === 4 && !opp.lastPlayedReversed)));
            if (likelyAegis) tracker.add('8·逆反抢玩家秘银结界', 40);
            if (opp.fate > 0) tracker.add('8·逆顺手夺取1✧', 28);
            if (ai.hearts === 1) tracker.add('8·逆残血抢盾保命', 25);
          } else if (opp.fate > 0) {
            tracker.add('8·逆夺取1✧筹码', 26 + (opp.fate >= 3 ? 16 : 0));
          } else {
            tracker.add('8·逆无盾无筹仅探阶', (activeTier || knownOppId !== null) ? -24 : 12);
          }
          break;
        }
        case 9: {
          const flippedKeepPow = getEffectivePower(keep.id, !inverted);
          const flippedKeepBattlePow = flippedKeepPow + (!inverted && decreeId === 'shadow_veil' && keep.id <= 4 ? 1 : 0);
          if (flippedKeepBattlePow - keepBattlePow >= 4) {
            tracker.add('9·逆翻转世界大幅增幅留牌', 92);
          } else {
            tracker.add('9·逆暴君翻转世界', 18);
          }
          if (!inverted && keep.id === 10 && ai.fate >= 3) {
            tracker.add('9·逆开颠倒配合手牌天使', 24);
          }
          if (!effectiveOppShield) {
            if (opp.fate >= 1) tracker.add('9·逆削敌1✧', 14);
            if (!activeTier && knownOppId === null) tracker.add('9·逆附带探阶', 12);
          }
          tracker.add('9·逆消耗1✧代价', -10);
          break;
        }
        case 10: {
          if (oppThornsProb >= 0.45 && ai.hearts <= 1) {
            tracker.add('10·逆撞反甲先手自杀风险', Math.round(-450 * oppThornsProb));
          } else if (opp.hearts <= 1 || deckLeft === 0) {
            tracker.add('10·逆堕天圣裁一击斩杀', 340);
            if (oppThornsProb > 0) tracker.add('10·逆顶着反甲损1心换胜', Math.round(-20 * oppThornsProb));
          } else {
            tracker.add('10·逆堕天圣裁压血线', 86);
            if (oppShield) tracker.add('10·逆【破盾】击穿圣盾', 35);
            if (oppThornsProb > 0) tracker.add('10·逆遭反甲反噬1心风险', Math.round(-110 * oppThornsProb));
            if (ai.shield) tracker.add('10·逆自碎圣盾代价', -28);
            const nextInverted = !inverted ? (state.balance <= -2) : (state.balance <= -4);
            const postKeepPow = getEffectivePower(keep.id, nextInverted);
            if (!inverted && state.balance <= -2 && postKeepPow >= 7) {
              tracker.add('10·逆顺带掀翻颠倒世界', 32);
            }
            if (postKeepPow <= 4) tracker.add('10·逆露弱底牌风险', -28);
            tracker.add('10·逆清零筹码代价', -ai.fate * 18);
          }
          break;
        }
      }
    }

    // 6. 1❤ 残血高危防守态与明牌避险调控
    if (handInDanger) {
      const isDefenseOrControl =
        (!reversed && (card.id === 4 || card.id === 8 || card.id === 3)) ||
        (reversed && (card.id === 4 || card.id === 3 || card.id === 6));
      if (isDefenseOrControl) {
        if (!reversed && card.id === 4 && !oppHasJudgmentThreat) tracker.add('1❤高危防守·4正保命', 78);
        else if (reversed && card.id === 4) tracker.add('1❤高危防守·4逆反甲威慑', 68);
        else if (!reversed && card.id === 8 && !effectiveOppShield) tracker.add('1❤高危防守·8正换牌拿盾', 80);
        else if (reversed && card.id === 6 && !effectiveOppShield && keepEffPow <= 5) tracker.add('1❤高危防守·6逆以弱劫牌拿盾', oppHasJudgmentThreat ? 44 : 64);
        else if (!reversed && card.id === 3 && !effectiveOppShield) tracker.add('1❤高危防守·3正控场锁逆位', 58);
        else if (reversed && card.id === 3 && !effectiveOppShield) tracker.add('1❤高危防守·3逆剧毒压制', 50);
      }
    }
    if (keepInDanger) {
      // 保留牌有效战力 ≤ 5 或底牌已暴露时，禁止打无即时防御收益的慢速过牌卖破绽
      if (!reversed && card.id === 7) {
        tracker.add('1❤高危禁卖破绽(7正慢速过牌)', -90);
      } else if (reversed && card.id === 7) {
        tracker.add('1❤高危无即时防御(7逆回溯)', -60);
      } else if (!reversed && card.id === 1 && peasantPublicCount === 0) {
        tracker.add('1❤高危无即时防御(1正探阶)', -55);
      } else if (!reversed && card.id === 5) {
        const setsUpChain = !effectiveOppShield && (keep.id === 2 || keep.id === 6 || keep.id === 9);
        tracker.add('1❤高危无即时防御(5正仅窥视)', setsUpChain ? -18 : -45);
      } else if (!reversed && card.id === 6 && knownOppId === null && keepEffPow <= 5) {
        tracker.add('1❤高危盲拼低战力骑士风险', -50);
      }
    }

    // 7. 10 号天使手牌蓄力规划（为下回合 10·逆·堕天圣裁 凑齐天平 ≤ -1 与 2✧）
    if (card.id !== 10 && keep.id === 10 && angelPlan.urgentTarget) {
      const balDelta = (reversed && card.id === 9)
        ? 0
        : (reversed ? (card.id === 1 ? -2 : -1) : 1);
      const projectedBalance = (reversed && card.id === 9)
        ? (inverted ? 0 : -4)
        : Math.max(-4, Math.min(4, state.balance + balDelta));
      const projectedFate = Math.min(
        3,
        ai.fate
          + (reversed && card.id === 9 ? -1 : 0)
          + (canGainFate ? 1 : 0)
          + (resonance && resonance.bonusFate && canGainFate ? 1 : 0)
      );

      if (projectedBalance <= -1 && projectedFate >= 2) {
        tracker.add('铺垫下回合10·逆堕天斩杀条件', 48);
      } else if (state.balance <= -1 && ai.fate < 2 && projectedBalance <= -1) {
        tracker.add('蓄力筹码并维持堕天所需天平', 24);
      } else if (projectedBalance > -1 && state.balance <= -1) {
        tracker.add('正位出牌破坏堕天所需天平', -38);
      }
      if (reversed && card.id === 9 && inverted && opp.hearts <= 1) {
        tracker.add('9逆翻回正常世界破坏堕天条件', -65);
      }
    }

    // 8. 难度分层：hard 严格执行零扰动；normal 引入小幅随机扰动
    if (diff === 'normal') {
      tracker.add('难度扰动(normal)', (Math.random() - 0.5) * 16);
    }

    const modeTag = reversed ? '逆' : '正';
    const keepDef = CARD_DEFS[keep.id];
    const label = `[${modeTag}] ${card.id}·${def.name} (留 ${keep.id}·${keepDef.name})`;

    return {
      score: tracker.getScore(),
      label,
      breakdown: tracker.getBreakdown(),
      cardId: card.id,
      keepId: keep.id,
      reversed
    };
  }

  /**
   * 兼容接口：仅评估正面打出分数
   */
  function evaluateCardMode(state, aiIndex, playIdx, reversed, difficulty = 'hard') {
    return evaluateCardModeDetail(state, aiIndex, playIdx, reversed, difficulty).score;
  }

  /**
   * 兼容接口：仅决定正面打出哪张牌
   */
  function chooseCardToPlay(state, aiIndex, difficulty = 'hard') {
    const ai = state.players[aiIndex];
    if (ai.hand.length <= 1) return 0;
    if (ai.hand[0].id === 10) return 1;
    if (ai.hand[1].id === 10) return 0;

    const s0 = evaluateCardMode(state, aiIndex, 0, false, difficulty);
    const s1 = evaluateCardMode(state, aiIndex, 1, false, difficulty);
    return s0 >= s1 ? 0 : 1;
  }

  /**
   * 总行动决策：在 正位打出 / 逆位180°打出 之间选出最优解
   */
  function chooseTurnAction(state, aiIndex, difficulty = 'hard') {
    const ai = state.players[aiIndex];
    const diff = normalizeDifficulty(difficulty);
    const canPlayRevEmperor = !!(state.deepMode && !ai.plagueLockActive && CARD_DEFS[9].reversed && ai.fate >= 1);
    const canPlayRevAngel = !!(state.deepMode && !ai.plagueLockActive && CARD_DEFS[10].reversed && state.balance <= -1 && ai.fate >= 2);

    let playCandidates = ai.hand
      .map((c, idx) => ({ c, idx, onlyUpright: !!ai.plagueLockActive }))
      .filter((x) => x.c.id !== 10 || canPlayRevAngel);

    if (playCandidates.length === 0) return { type: 'play', cardIdx: 0, reversed: false };

    const scoredCandidates = [];
    for (const { c, idx, onlyUpright } of playCandidates) {
      if (c.id !== 10) {
        const upDetail = evaluateCardModeDetail(state, aiIndex, idx, false, diff);
        scoredCandidates.push({
          type: 'play',
          cardIdx: idx,
          reversed: false,
          score: upDetail.score,
          label: upDetail.label,
          breakdown: upDetail.breakdown
        });
      }
      if (
        !onlyUpright &&
        state.deepMode &&
        CARD_DEFS[c.id].reversed &&
        (c.id !== 9 || canPlayRevEmperor) &&
        (c.id !== 10 || canPlayRevAngel)
      ) {
        const revDetail = evaluateCardModeDetail(state, aiIndex, idx, true, diff);
        scoredCandidates.push({
          type: 'play',
          cardIdx: idx,
          reversed: true,
          score: revDetail.score,
          label: revDetail.label,
          breakdown: revDetail.breakdown
        });
      }
    }

    if (scoredCandidates.length === 0) return { type: 'play', cardIdx: 0, reversed: false };

    scoredCandidates.sort((a, b) => b.score - a.score);
    let chosen = scoredCandidates[0];

    // normal 难度：当最优与次优动作分差极小（≤ 12）时引入小幅随机扰动，避免触发大额避险反转
    if (diff === 'normal' && scoredCandidates.length >= 2) {
      const gap = scoredCandidates[0].score - scoredCandidates[1].score;
      if (gap <= 12 && Math.random() < 0.35) {
        chosen = scoredCandidates[1];
      }
    }

    logDecisionBreakdown(state, `出牌动作评分(${diff})`, scoredCandidates, chosen.label);
    return { type: 'play', cardIdx: chosen.cardIdx, reversed: chosen.reversed };
  }

  /**
   * 评估星辰秘仪候选动作（占星术 1✧ / 炼金换牌 2✧ / 秘银结界 3✧ / 保留筹码）
   */
  function evaluateFateArts(state, aiIndex, difficulty = 'hard') {
    if (!state.enableArcanaArts) return [];
    const ai = state.players[aiIndex];
    const opp = state.players[1 - aiIndex];
    if (ai.usedFateArtThisTurn || ai.plagueLockActive || ai.fate <= 0) return [];

    const diff = normalizeDifficulty(difficulty);
    const inverted = isInvertedWorld(state);
    const hand = ai.hand;
    const deckLeft = state.deck.length;
    const oppHasJudgmentThreat = hasOppJudgmentThreat(state, opp);
    const angelPlan = getAngelPlanContext(state, ai, opp);
    const secretProbs = getOppSecretProbs(state, aiIndex);
    const hasFour = hand.some((c) => c.id === 4);
    const hasEight = hand.some((c) => c.id === 8);
    const anyExposed = hand.some((c) => isCardExposedToOpp(opp, c));
    const maxHandPow = hand.reduce((mx, c) => Math.max(mx, getEffectivePower(c.id, inverted)), 0);
    const handInDanger = ai.hearts === 1 && (maxHandPow <= 5 || anyExposed);

    const candidates = [];

    // 基准动作：保留筹码不发动秘仪
    const holdTracker = createScoreTracker();
    holdTracker.add('基准保留筹码', 0);
    if (angelPlan.shouldSaveFate) holdTracker.add('10·天使蓄力保留2✧规划', 20);
    candidates.push({
      art: null,
      score: holdTracker.getScore(),
      label: '保留筹码(不施放秘仪)',
      breakdown: holdTracker.getBreakdown()
    });

    // 1. 秘银结界 (3✧)
    if (ai.fate >= 3 && !ai.shield) {
      const t = createScoreTracker();
      t.add('秘银结界基础防护', 30);
      if (angelPlan.hasAngel && !hasFour) t.add('护持手中10·天使', 24);
      if (anyExposed && !hasFour) t.add('防护已暴露底牌', 28);
      if (handInDanger && !hasFour) t.add('1❤高危残血开盾保命', 48);
      if (deckLeft <= 4) t.add('残局决战防点杀', 18);
      if (hasFour && !oppHasJudgmentThreat) t.add('已有4·修女可替代', -22);
      if (oppHasJudgmentThreat) {
        t.add('玩家上牌5·正·恶魔(审判链【破防】威胁)', -120);
      }
      if (angelPlan.shouldSaveFate) {
        t.add('耗尽3✧影响10·逆堕天筹码', -90);
      }
      if (diff === 'normal') t.add('难度扰动(normal)', (Math.random() - 0.5) * 12);
      candidates.push({
        art: 'aegis',
        score: t.getScore(),
        label: '秘银结界(3✧)',
        breakdown: t.getBreakdown()
      });
    }

    // 2. 炼金换牌 (2✧)
    if (ai.fate >= 2 && deckLeft >= 2 && hand.length >= 2) {
      hand.forEach((c, idx) => {
        if (c.id === 10) return;
        const t = createScoreTracker();
        const cPow = getBattlePower(state, c.id);
        const other = hand[1 - idx];
        const otherPow = other ? getBattlePower(state, other.id) : cPow;
        if (cPow <= 4) t.add(`重铸弱牌(${c.id}号战力${cPow})`, (6 - cPow) * 10);
        else if (cPow >= 7) t.add(`弃换高战力牌损耗(${c.id}号)`, -45);
        else t.add(`重铸中等战力牌(${c.id}号)`, 4);

        if (isCardExposedToOpp(opp, c)) {
          const bountyWashBonus = secretProbs.active ? Math.round(32 * secretProbs.pBounty) : 0;
          t.add('洗掉已暴露底牌', (oppHasJudgmentThreat ? 42 : 28) + bountyWashBonus);
        } else if (oppHasJudgmentThreat) {
          t.add('干扰5·正审判链情报', 32);
        }

        if (handInDanger && !hasFour && cPow <= 5) {
          t.add('1❤高危态洗换弱牌求生', 30);
        }
        if (hasEight && !opp.shield) {
          t.add('已有8·正器灵可免费换牌', -24);
        }
        if (c.id === 4 && ai.hearts === 1 && !oppHasJudgmentThreat) {
          t.add('保留4·修女防御牌', -45);
        }
        if (other && other.id === 10 && angelPlan.shouldSaveFate && ai.fate === 2) {
          t.add('保留2✧以发动10·逆堕天圣裁', -115);
        } else if (angelPlan.shouldSaveFate && ai.fate <= 3) {
          t.add('避免消耗10·天使关键筹码', -85);
        }
        if (diff === 'normal') t.add('难度扰动(normal)', (Math.random() - 0.5) * 12);

        candidates.push({
          art: 'transmute',
          cardIdx: idx,
          score: t.getScore(),
          label: `炼金换牌(2✧ · 换掉${c.id}·${CARD_DEFS[c.id].name})`,
          breakdown: t.getBreakdown()
        });
      });
    }

    // 3. 占星术 (1✧)
    if (ai.fate >= 1 && deckLeft >= 2) {
      const t = createScoreTracker();
      t.add('占星术控顶情报收益', 6);
      if (deckLeft <= 7) t.add('中残局牌序控制价值', 12);
      if (ai.fate >= 3) t.add('筹码溢出余量', 10);
      if (ai.fate <= 1) t.add('仅余1✧保留筹码余地', -18);
      if (handInDanger && ai.fate === 2) t.add('1❤高危留2✧备炼金/结界', -20);
      if (angelPlan.shouldSaveFate) {
        t.add('10·天使蓄力禁止乱花筹码占星', -105);
      }
      if (diff === 'normal') t.add('难度扰动(normal)', (Math.random() - 0.5) * 12);
      candidates.push({
        art: 'scry',
        score: t.getScore(),
        label: '占星术(1✧)',
        breakdown: t.getBreakdown()
      });
    }

    return candidates;
  }

  /**
   * 决策本回合出牌前是否发动星辰秘仪
   */
  function chooseFateArt(state, aiIndex, difficulty = 'hard') {
    const candidates = evaluateFateArts(state, aiIndex, difficulty);
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => b.score - a.score);

    const diff = normalizeDifficulty(difficulty);
    let chosen = candidates[0];
    if (diff === 'normal' && candidates.length >= 2) {
      const gap = candidates[0].score - candidates[1].score;
      if (gap <= 8 && Math.random() < 0.3) {
        chosen = candidates[1];
      }
    }

    logDecisionBreakdown(state, `星辰秘仪评分(${diff})`, candidates, chosen.label);
    if (!chosen.art) return null;
    return chosen.cardIdx !== undefined
      ? { art: chosen.art, cardIdx: chosen.cardIdx }
      : { art: chosen.art };
  }

  /**
   * 占星术「留顶 / 沉底」智能判断
   * 自动判定下一张牌由谁抽取：
   * - 下张由玩家抽取：看到 2·禁军、9·皇帝、或当前世界有效战力 ≥ 8 的强牌 -> 沉底('bottom')；弱牌 -> 留顶('top')
   * - 下张由自己抽取：逻辑相反
   */
  function chooseScryDecision(state, aiIndex, topCard, options = {}) {
    if (!topCard) return 'top';
    const ai = state.players[aiIndex];
    const opp = state.players[1 - aiIndex];
    const inverted = isInvertedWorld(state);
    const effPow = getEffectivePower(topCard.id, inverted);
    const battlePow = getBattlePower(state, topCard.id);

    let nextDrawer = 'opp';
    if (options && (options.nextDrawer === 'self' || options.nextDrawer === 'opp')) {
      nextDrawer = options.nextDrawer;
    } else {
      // 当前为 AI 主动行动或结算回合时，AI 出完牌后轮到对手摸牌；若在非己方回合触发占星，则下张由自己摸取
      nextDrawer = state.activePlayer === aiIndex ? 'opp' : 'self';
    }

    const isKeyCard =
      topCard.id === 2 ||
      topCard.id === 9 ||
      effPow >= 8 ||
      (topCard.id === 6 && ai.hearts === 1 && effPow >= 5) ||
      (topCard.id === 4 && opp.hearts === 1) ||
      (topCard.id === 10 && state.balance <= -1 && opp.fate >= 1 && ai.hearts === 1);

    let decision = 'top';
    if (nextDrawer === 'opp') {
      decision = isKeyCard ? 'bottom' : 'top';
    } else {
      decision = isKeyCard ? 'top' : 'bottom';
    }

    if (isDevMode(state) && typeof console !== 'undefined') {
      const def = CARD_DEFS[topCard.id];
      console.log(
        `[ArcanaAI][DEV] 占星决策: 看到[${topCard.id}·${def ? def.name : '?'}] ` +
        `有效战力=${effPow}(拼点${battlePow}, 颠倒=${inverted}) ` +
        `下张抽取方=${nextDrawer === 'opp' ? '玩家' : '自己'} ` +
        `关键强牌=${isKeyCard} -> ${decision}`
      );
    }
    return decision;
  }

  /**
   * 2·正·禁军：结合算牌、【探阶】区间与当前世界有效战力进行猜测
   */
  function chooseGuardGuess(state, aiIndex, difficulty = 'hard') {
    const knownOppId = getKnownOppCardId(state, aiIndex);
    if (knownOppId !== null) return knownOppId;

    const diff = normalizeDifficulty(difficulty);
    const activeTier = getActiveOppTier(state, aiIndex);
    const remaining = getRemainingCounts(state, aiIndex);
    const candidates = [];

    for (let id = 1; id <= 10; id++) {
      if (activeTier && (activeTier.isHigh ? id < 6 : id >= 6)) continue;
      if (remaining[id] > 0) {
        let weight = remaining[id] * 10;
        if (diff === 'hard') {
          const pow = getBattlePower(state, id);
          if (pow >= 7) weight += 8;
          if (id === 10) weight += 7;
        }
        candidates.push({ id, weight });
      }
    }
    if (candidates.length === 0) {
      if (activeTier) return activeTier.isHigh ? 7 : 2;
      return Math.floor(Math.random() * 10) + 1;
    }
    candidates.sort((a, b) => b.weight - a.weight);
    const pool = diff === 'hard' ? candidates.slice(0, Math.min(3, candidates.length)) : candidates;
    const total = pool.reduce((s, x) => s + x.weight, 0);
    let roll = Math.random() * total;
    for (const item of pool) {
      roll -= item.weight;
      if (roll <= 0) return item.id;
    }
    return pool[0].id;
  }

  /**
   * 2·逆·叛军通缉：选择两个互不相同的 1~9 通缉令编号
   */
  function chooseBountyTargets(state, aiIndex) {
    const knownOppId = getKnownOppCardId(state, aiIndex);
    const rem = getRemainingCounts(state, aiIndex);
    const chosen = [];
    if (knownOppId !== null && knownOppId >= 1 && knownOppId <= 9) {
      chosen.push(knownOppId);
    }
    const pool = [];
    for (let id = 1; id <= 9; id++) {
      if (!chosen.includes(id)) {
        const pow = getBattlePower(state, id);
        pool.push({
          id,
          w: rem[id] * 12 + (pow >= 6 ? 6 : 2) + (id === 4 || id === 2 || id === 6 ? 4 : 0) + Math.random() * 3
        });
      }
    }
    pool.sort((a, b) => b.w - a.w);
    while (chosen.length < 2 && pool.length > 0) {
      chosen.push(pool.shift().id);
    }
    return chosen.sort((a, b) => a - b);
  }

  /**
   * 5·逆·深渊窃约：看到对手手牌与牌堆随机牌，决定是否与牌堆牌调包 ('deck' | 'none')
   */
  function chooseDeckSwap(state, aiIndex, myCard, deckRandCard) {
    if (!myCard || myCard.id === 10 || !deckRandCard) return 'none';
    const inverted = isInvertedWorld(state);
    const myPow = getEffectivePower(myCard.id, inverted);
    let dVal = getEffectivePower(deckRandCard.id, inverted);
    if (deckRandCard.id === 10 && (!inverted || state.balance <= -1)) dVal += 6;
    if (deckRandCard.id === 4 && state.players[aiIndex].hearts === 1) dVal += 4;
    return dVal > myPow ? 'deck' : 'none';
  }

  /**
   * 7·逆·禁忌回溯：从弃牌堆候选 1~8 号牌中选 1 张洗回牌堆
   */
  function chooseGraveyardRevive(state, aiIndex, candidates) {
    if (!candidates || candidates.length === 0) return 0;
    const inverted = isInvertedWorld(state);
    const hasNon7 = candidates.some((item) => item.card.id !== 7);
    const ai = state.players && state.players[aiIndex];
    const avoid7Loop = hasNon7 && (state.deck.length <= 2 || state.turnNumber >= 18 || (ai && ai.lastPlayedId === 7));
    let bestIdx = 0;
    let bestVal = -999;
    candidates.forEach((item, idx) => {
      let val = getEffectivePower(item.card.id, inverted) * 2;
      if (item.card.id === 4) val += 6;
      if (item.card.id === 7) val += avoid7Loop ? -30 : 4;
      if (val > bestVal) {
        bestVal = val;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }

  /**
   * 1·正觉醒 / 9·正·皇帝：明牌弃置对手 1 张手牌
   */
  function chooseRevealedDiscard(state, aiIndex, oppHand, sourceCardId) {
    if (oppHand.length <= 1) return 0;
    const inverted = isInvertedWorld(state);
    const deckLeft = state.deck.length;

    if (sourceCardId === 9) {
      const angelIdx = oppHand.findIndex((c) => c.id === 10);
      if (angelIdx !== -1) return angelIdx;
    } else if (sourceCardId === 1 && deckLeft === 0) {
      const angelIdx = oppHand.findIndex((c) => c.id === 10);
      if (angelIdx !== -1) return angelIdx;
    }

    let bestIdx = 0;
    let bestThreat = -999;
    oppHand.forEach((c, idx) => {
      let threat = getEffectivePower(c.id, inverted) * 10;
      if (c.id === 9) threat += 25;
      if (c.id === 6 || c.id === 2 || c.id === 4) threat += 12;
      // 1·正觉醒弃 10·天使且牌库非空时，会免费帮玩家重摸保命+开圣盾+1✧，极力避开
      if (sourceCardId === 1 && c.id === 10 && deckLeft > 0) {
        threat = -200;
      }
      if (threat > bestThreat) {
        bestThreat = threat;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }

  /**
   * 盲选弃置对手手牌（若对某张已知则结合有效战力判断）
   */
  function chooseBlindDiscard(state, aiIndex, oppHand) {
    if (oppHand.length <= 1) return 0;
    const ai = state.players[aiIndex];
    const inverted = isInvertedWorld(state);
    if (ai.knownOppCardUid) {
      const knownIdx = oppHand.findIndex((c) => c.uid === ai.knownOppCardUid);
      if (knownIdx !== -1) {
        const pow = getEffectivePower(oppHand[knownIdx].id, inverted);
        if (pow >= 7) return knownIdx;
        if (pow <= 3) return 1 - knownIdx;
      }
    }
    return Math.floor(Math.random() * oppHand.length);
  }

  /**
   * 7·正·神谕预见：摸 3(或4) 选 1 保留
   */
  function chooseSageKeep(state, aiIndex, drawnCards) {
    const ai = state.players[aiIndex];
    const opp = state.players[1 - aiIndex];
    const currentCard = ai.hand[0];
    const inverted = isInvertedWorld(state);
    const deckAfter = Math.max(0, state.deck.length + drawnCards.length - 1);
    const knownOppId = getKnownOppCardId(state, aiIndex);
    const oppHasJudgmentThreat = hasOppJudgmentThreat(state, opp);

    let bestIdx = 0;
    let bestVal = -999;
    drawnCards.forEach((c, idx) => {
      const effPow = getEffectivePower(c.id, inverted);
      const battlePow = getBattlePower(state, c.id);
      let val = battlePow * 6;
      if (c.id === 10) val += (inverted && state.balance > -1) ? 24 : 55;
      if (c.id === 9) val += 40;
      if (c.id === 4) val += (ai.hearts === 1 && !oppHasJudgmentThreat) ? 55 : 22;
      if (c.id === 8 && (ai.hearts === 1 || opp.shield || oppHasJudgmentThreat)) val += 45;
      if (c.id === 3 && oppHasJudgmentThreat) val += 50;
      if (c.id === 2 && knownOppId !== null) val += 95;
      if (c.id === 5 && currentCard && (currentCard.id === 2 || currentCard.id === 6 || currentCard.id === 9)) val += 24;
      if (ai.lastPlayedId === 5 && !ai.lastPlayedReversed && (c.id === 2 || c.id === 6 || c.id === 9)) val += 34;
      if (
        c.id === 6 &&
        knownOppId !== null &&
        currentCard &&
        getBattlePower(state, currentCard.id) > getBattlePower(state, knownOppId)
      ) {
        val += 90;
      }
      if (deckAfter <= 3) val += effPow * 8;
      if (val > bestVal) {
        bestVal = val;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }

  /**
   * ✦ 双生同调 · 宿命偏转：AI 根据保留手牌强弱与天平临界收益自动选择偏转方向 ('holy' | 'abyss')
   */
  function chooseTwinHarmonyDeflect(state, aiIndex, difficulty = 'hard') {
    const ai = state.players[aiIndex];
    const diff = normalizeDifficulty(difficulty);
    const keepCard = ai.hand[0] || null;
    const holyTracker = evaluateDeflectOption(state, aiIndex, 'holy', keepCard);
    const abyssTracker = evaluateDeflectOption(state, aiIndex, 'abyss', keepCard);
    if (diff === 'normal') {
      holyTracker.add('难度扰动(normal)', (Math.random() - 0.5) * 10);
      abyssTracker.add('难度扰动(normal)', (Math.random() - 0.5) * 10);
    }
    const candidates = [
      { dir: 'holy', label: '☀ 圣光 +1', score: holyTracker.getScore(), breakdown: holyTracker.getBreakdown() },
      { dir: 'abyss', label: '🌑 深渊 -1', score: abyssTracker.getScore(), breakdown: abyssTracker.getBreakdown() }
    ];
    candidates.sort((a, b) => b.score - a.score);
    logDecisionBreakdown(state, `双生同调·宿命偏转(${diff})`, candidates, candidates[0].label);
    return candidates[0].dir;
  }

  /**
   * 跨场「败者恩典」圣殿祝福选择
   */
  function chooseBlessing(state, aiIndex, options) {
    const priority = ['sage_omen', 'fate_surge', 'dawn_shield', 'crown_initiative'];
    for (const id of priority) {
      const found = options.find((o) => o.id === id);
      if (found) return found;
    }
    return options[0];
  }

  return {
    getEffectivePower,
    evaluateCardMode,
    evaluateCardModeDetail,
    evaluateFateArts,
    chooseCardToPlay,
    chooseTurnAction,
    chooseGuardGuess,
    chooseBountyTargets,
    chooseDeckSwap,
    chooseGraveyardRevive,
    chooseRevealedDiscard,
    chooseBlindDiscard,
    chooseSageKeep,
    chooseFateArt,
    chooseScryDecision,
    chooseTwinHarmonyDeflect,
    chooseBlessing
  };
})();
