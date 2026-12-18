/**
 * 《双面神谕 · Two Faced Oracle》扩展机制定义
 * 1. 三大「秘仪共鸣连携」（阶梯升华 / 双生同调 / 审判链破盾）
 * 2. 四大「圣殿天象法则」（每场随机降临）
 * 3. 三大「星辰秘仪」战术动作 & 跨场「败者恩典」祝福
 * 4. 三档演出节奏配置
 */
window.ArcanaInnovations = (function () {
  const PACE_PROFILES = {
    1: { id: '1', label: '1档·慢', name: '1档（慢）', icon: '⏳', scale: 1.75 },
    2: { id: '2', label: '2档·缓', name: '2档（舒缓）', icon: '🕰', scale: 1.40 },
    3: { id: '3', label: '3档·中', name: '3档（标准）', icon: '⏱', scale: 1.05 },
    4: { id: '4', label: '4档·快', name: '4档（明快）', icon: '⏩', scale: 0.75 },
    5: { id: '5', label: '5档·疾', name: '5档（极快）', icon: '⚡', scale: 0.50 }
  };

  // 三大「秘仪共鸣连携」完整定义（用于引擎触发与图鉴展示）
  const RESONANCES = [
    {
      id: 'ladder_ascend',
      name: '阶梯升华',
      icon: '▲',
      accent: '#ffb84d',
      condition: '本回合牌号 = 上回合牌号 +1（如 1→2、8→9，正逆位皆可）。',
      effect: '立即 +1✧（上限 3 枚）。'
    },
    {
      id: 'twin_harmony',
      name: '双生同调',
      icon: '✦',
      accent: '#7be8ff',
      condition: '本回合牌号 = 上回合牌号（正逆位皆可）。',
      effect: '【宿命偏转】自主将天平推向圣光 +1 或深渊 -1（极限位 ±4 改为 +1✧）。'
    },
    {
      id: 'judgment_chain',
      name: '审判链',
      icon: '⚡',
      accent: '#ff6b8b',
      condition: '上回合打出 ☀ 正位 5·恶魔，本回合打出 2·禁军 / 6·骑士 / 9·皇帝。',
      effect: '本次攻击获得【破防】，无视圣盾与荆棘反甲！'
    }
  ];

  // 四大「圣殿天象法则」
  const DECREES = [
    {
      id: 'golden_even',
      name: '黄金律法',
      icon: '☀',
      shortDesc: '正位打出偶数牌(2/4/6/8)额外凝聚 +1 枚星辰筹码',
      detailDesc: '本场受黄金律法照耀：每当任意玩家正位打出偶数编号卡牌（2·禁军、4·修女、6·骑士、8·主教）时，额外凝聚 +1 枚星辰筹码（上限 3）。'
    },
    {
      id: 'shadow_veil',
      name: '暗影帷幕',
      icon: '🌙',
      shortDesc: '打出逆位牌额外获 +1✧，颠倒世界下 1~4 号牌战力再 +1',
      detailDesc: '本场笼罩在暗影帷幕之下：每当打出逆位牌时额外凝聚 +1 枚星辰筹码；且处于「🌑 颠倒世界」时，1~4 号小点数牌拼点战力再额外 +1！'
    },
    {
      id: 'iron_arena',
      name: '铁血竞技',
      icon: '⚔',
      shortDesc: '骑士拼点或终局同战力时，星辰筹码多者胜出',
      detailDesc: '本场开启铁血竞技场：触发【6·骑士】拼点或终局决战总战力相同时，不再轻易平局，改为由当前「星辰筹码」更多的一方胜出！'
    },
    {
      id: 'astral_tide',
      name: '星界潮汐',
      icon: '🔮',
      shortDesc: '双方开局享 2 枚星辰筹码，祭司改为摸 4 选 1',
      detailDesc: '本场涌动星界潮汐：双方初始星辰筹码由 1 枚提升至 2 枚；且【7·祭司】神谕预见升级为「摸 4 张选 1 张，其余随机放回牌堆」！'
    }
  ];

  // 单局内三大「星辰秘仪」战术动作
  const FATE_ARTS = {
    scry: {
      id: 'scry',
      name: '占星术',
      cost: 1,
      icon: '🔮',
      shortDesc: '偷看牌库顶1张牌，决定留在牌顶或沉入牌底',
      detailDesc: '消耗 1 枚星辰筹码：私密检视牌库最顶端的 1 张牌，并自由选择将其留在牌库顶，或沉放到牌库最底端。'
    },
    transmute: {
      id: 'transmute',
      name: '炼金换牌',
      cost: 2,
      icon: '🔄',
      shortDesc: '将手中1张非天使牌洗回牌堆并重摸1张',
      detailDesc: '消耗 2 枚星辰筹码：选择手中 1 张非 10 号天使的手牌洗回牌堆，然后重新摸取 1 张新牌（绝不会摸回原牌）。'
    },
    aegis: {
      id: 'aegis',
      name: '秘银结界',
      cost: 3,
      icon: '🛡',
      shortDesc: '展开圣盾护体，下回合对方不可选你为目标',
      detailDesc: '消耗 3 枚星辰筹码：立即召唤等同于修女的「圣盾护体」，直至你下回合开始前免疫一切指向性卡牌。'
    }
  };

  /**
   * 秘仪共鸣检测：对比本回合打出的牌号 currentId 与自己上一回合打出的牌号 prevId（及正逆态 prevReversed）
   */
  function detectResonance(prevId, currentId, prevReversed = false) {
    if (!prevId) return null;
    if (prevId === 5 && !prevReversed && (currentId === 2 || currentId === 6 || currentId === 9)) {
      return {
        id: 'judgment_chain',
        name: '审判链 · 破盾',
        icon: '⚡',
        pierceShield: true,
        desc: '正位恶魔探路衔接致命一击：获得【破防】，无视对手圣盾与荆棘反甲！'
      };
    }
    if (prevId === currentId) {
      return {
        id: 'twin_harmony',
        name: '双生同调 · 宿命偏转',
        icon: '✦',
        deflectBalance: true,
        desc: '连续打出同号秘仪：可自主将命运天平向圣光 +1 或深渊 -1 偏转（极限位改为 +1✧）！'
      };
    }
    if (currentId === prevId + 1) {
      return {
        id: 'ladder_ascend',
        name: '阶梯升华',
        icon: '▲',
        bonusFate: 1,
        desc: `顺阶升华（${prevId} → ${currentId}）：额外凝聚 +1 枚星辰筹码！`
      };
    }
    return null;
  }

  const BLESSINGS = [
    {
      id: 'fate_surge',
      name: '命运充盈',
      icon: '💎',
      tag: '资源爆发',
      desc: '下一场开局星辰筹码直接满 3 枚，立刻解锁占星、换牌或秘银结界！'
    },
    {
      id: 'dawn_shield',
      name: '晨曦庇佑',
      icon: '🛡',
      tag: '开局防秒',
      desc: '下一场开局自动携带「圣盾护体」，保护你安然度过对手的首轮进攻！'
    },
    {
      id: 'sage_omen',
      name: '祭司神启',
      icon: '✦',
      tag: '神抽起手',
      desc: '下一场你的第 1 次回合摸牌自动升级为「神谕预见（摸多选一放回牌堆）」！'
    },
    {
      id: 'crown_initiative',
      name: '先手权柄',
      icon: '👑',
      tag: '掌控节拍',
      desc: '下一场免去投掷骰子，直接由你获得先手权，率先掌控天平与节奏！'
    }
  ];

  function pickRandomDecree() {
    return DECREES[Math.floor(Math.random() * DECREES.length)];
  }

  function pickRandomBlessings(count = 3) {
    const pool = BLESSINGS.slice();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, count);
  }

  return {
    PACE_PROFILES,
    RESONANCES,
    DECREES,
    FATE_ARTS,
    BLESSINGS,
    detectResonance,
    pickRandomDecree,
    pickRandomBlessings
  };
})();
