/**
 * 《双面神谕 · Two Faced Oracle》
 * 共 18 张卡牌：1-8 号各 2 张，9 号 1 张，10 号 1 张
 * 颠覆核心：1~9 号每张牌均拥有「☀ 正位（经典）」与「🌑 逆位（180°异变）」双形态！
 */
window.ArcanaCards = (function () {
  // 五个标准关键字（规则书、图鉴、局内详情同源渲染）
  const KEYWORDS = {
    破盾: {
      id: 'pierce_shield',
      tag: '【破盾】',
      name: '破盾',
      tone: 'cyan',
      desc: '无视圣盾防御，但仍会触发荆棘反甲。'
    },
    破防: {
      id: 'pierce_all',
      tag: '【破防】',
      name: '破防',
      tone: 'crimson',
      desc: '同时无视圣盾与荆棘反甲（审判链专属）。'
    },
    探阶: {
      id: 'probe_tier',
      tag: '【探阶】',
      name: '探阶',
      tone: 'gold',
      desc: '获知对手手牌属于「低阶 1–5」或「高阶 6–10」。'
    },
    神圣: {
      id: 'sacred',
      tag: '【神圣】',
      name: '神圣',
      tone: 'holy',
      desc: '不可主动正位打出，且不可被交换或调包（10 号天使专属）。'
    },
    密仪: {
      id: 'abyss_secret',
      tag: '【密仪】',
      name: '密仪',
      tone: 'purple',
      desc: '暗紫盖置入槽至己方下回合开始（不受当前圣盾拦截），触发时翻牌揭晓。'
    }
  };

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * 将文本中的【破盾】【破防】【探阶】【神圣】【密仪】渲染为可悬浮/点击查看解释的高亮标签
   */
  function formatKeywordText(rawText) {
    const safe = escapeHtml(rawText);
    return safe.replace(/【(破盾|破防|探阶|神圣|密仪)】/g, (match, key) => {
      const kw = KEYWORDS[key];
      if (!kw) return match;
      const tip = escapeHtml(`${kw.tag}：${kw.desc}`);
      return `<button type="button" class="kw-chip kw-${kw.id}" data-kw="${key}" title="${tip}" aria-label="${tip}">${kw.tag}</button>`;
    });
  }

  const CARD_DEFS = {
    1: {
      id: 1,
      name: '市民',
      skillName: '市井密探',
      en: 'THE CITIZEN',
      count: 2,
      targeted: true,
      palette: {
        bg1: '#2a2117',
        bg2: '#140f0a',
        accent: '#e0a958',
        glow: 'rgba(224, 169, 88, 0.45)',
        border: '#c28d40',
        badge: '#47331a'
      },
      shortDesc: '对目标执行【探阶】；弃牌堆已有1号时觉醒：敌摸1明牌你弃其1张。',
      detailDesc: '对目标执行【探阶】；若弃牌堆已有 1 号，改为令对手摸 1 牌并展示，你弃置其中 1 张。',
      reversed: {
        name: '暴民起义',
        targeted: false,
        shortDesc: '另1张非【神圣】牌与牌库顶互换（10号改为+1✧），天平-2。',
        detailDesc: '将手中另 1 张非【神圣】牌与牌库顶互换（若为 10 号改为 +1✧），天平额外 -1（共 -2）。'
      }
    },
    2: {
      id: 2,
      name: '禁军',
      skillName: '禁军审讯',
      en: 'THE SENTINEL',
      count: 2,
      targeted: true,
      palette: {
        bg1: '#1a2536',
        bg2: '#0d131d',
        accent: '#7cb5e8',
        glow: 'rgba(124, 181, 232, 0.45)',
        border: '#5c8fc2',
        badge: '#192a40'
      },
      shortDesc: '猜对手手牌：猜中碎1心（中10号重摸且己方+1✧）；猜错则【探阶】。',
      detailDesc: '猜对手手牌（1–10）：猜中碎 1 心（中 10 号触发重摸保命并己方 +1✧）；猜错则【探阶】。',
      reversed: {
        name: '叛军通缉',
        targeted: false,
        shortDesc: '【密仪】暗选2个1–9号：对手下回合打出任一通缉牌即碎1心。',
        detailDesc: '【密仪】暗选 2 个牌号（1–9）；对手下回合打出任一通缉牌即碎 1 心。'
      }
    },
    3: {
      id: 3,
      name: '灾厄',
      skillName: '灾厄侵蚀',
      en: 'THE CALAMITY',
      count: 2,
      targeted: true,
      palette: {
        bg1: '#182b22',
        bg2: '#0b1410',
        accent: '#63d997',
        glow: 'rgba(99, 217, 151, 0.42)',
        border: '#3fa36d',
        badge: '#153326'
      },
      shortDesc: '清空对手上牌共鸣；下回合禁用逆位与星辰秘仪。',
      detailDesc: '清空对手上牌共鸣，下回合禁止打逆位牌与发动星辰秘仪。',
      reversed: {
        name: '剧毒诅咒',
        targeted: false,
        shortDesc: '【密仪】标记对手手牌：下回合须打出且不聚筹（10号显形扣1✧）。',
        detailDesc: '【密仪】标记对手当前手牌，下回合必须打出该牌且不凝聚筹码（若为 10 号则回合初显形并扣 1✧）。'
      }
    },
    4: {
      id: 4,
      name: '修女',
      skillName: '圣盾净灵',
      en: 'THE SISTER',
      count: 2,
      targeted: false,
      palette: {
        bg1: '#1c2b35',
        bg2: '#0e171f',
        accent: '#9ee8ff',
        glow: 'rgba(158, 232, 255, 0.48)',
        border: '#6ec4e0',
        badge: '#1a3442'
      },
      shortDesc: '获圣盾至下回合初（格挡+1✧），净除己方通缉与剧毒。',
      detailDesc: '获圣盾至己方下回合开始（格挡时 +1✧），并净除己方通缉与剧毒。',
      reversed: {
        name: '荆棘反甲',
        targeted: false,
        shortDesc: '【密仪】被指向扣敌1✧亮牌；进攻牌未碎心再反噬碎其1心。',
        detailDesc: '【密仪】被指向时扣对手 1✧ 并亮牌；若为进攻牌（2/6/9正、10逆）且未使己方碎心，反噬碎其 1 心。'
      }
    },
    5: {
      id: 5,
      name: '恶魔',
      skillName: '恶魔契约',
      en: 'THE DEMON',
      count: 2,
      targeted: true,
      palette: {
        bg1: '#35141c',
        bg2: '#17070b',
        accent: '#ff5d73',
        glow: 'rgba(255, 93, 115, 0.48)',
        border: '#c9384e',
        badge: '#42121d'
      },
      shortDesc: '窥视对手当前手牌；下回合打2/6/9号触发⚡审判链。',
      detailDesc: '窥视对手当前手牌；下回合打 2/6/9 号触发⚡审判链。',
      reversed: {
        name: '深渊窃约',
        targeted: true,
        shortDesc: '【破盾】偷看对手手牌与牌堆随机1牌，可将非【神圣】手牌秘密调包。',
        detailDesc: '【破盾】偷看对手手牌与牌堆随机 1 牌，可将手中非【神圣】牌与该牌堆牌秘密调包。'
      }
    },
    6: {
      id: 6,
      name: '骑士',
      skillName: '荣耀决斗',
      en: 'THE KNIGHT',
      count: 2,
      targeted: true,
      palette: {
        bg1: '#361d15',
        bg2: '#180c08',
        accent: '#ff9654',
        glow: 'rgba(255, 150, 84, 0.48)',
        border: '#d46c31',
        badge: '#452216'
      },
      shortDesc: '亮牌比战力：败者碎1心、胜者+1✧；平局发起方获圣盾。',
      detailDesc: '亮剩余手牌比当前战力，败者碎 1 心、胜者 +1✧；平局发起方获圣盾。',
      reversed: {
        name: '黑骑劫掠',
        targeted: true,
        shortDesc: '不伤心；比战力严格低于对手时互换手牌并获圣盾，否则仅亮牌。',
        detailDesc: '不伤心；比当前战力，严格低于对手时互换手牌并获圣盾，否则仅暴露底牌。'
      }
    },
    7: {
      id: 7,
      name: '祭司',
      skillName: '神谕预见',
      en: 'THE PRIEST',
      count: 2,
      targeted: false,
      palette: {
        bg1: '#1e1d3b',
        bg2: '#0e0d1e',
        accent: '#a99cff',
        glow: 'rgba(169, 156, 255, 0.5)',
        border: '#7d6ee0',
        badge: '#23204a'
      },
      shortDesc: '立即+1✧，下回合摸牌升级为摸3选1（星界潮汐摸4选1）。',
      detailDesc: '立即 +1✧，下回合摸牌升级为摸 3 选 1（星界潮汐摸 4 选 1）。',
      reversed: {
        name: '禁忌回溯',
        targeted: false,
        shortDesc: '从弃牌堆选1张1–8号洗回牌堆并+1✧（无可选牌仍+1✧）。',
        detailDesc: '从弃牌堆任选 1 张 1–8 号洗回牌堆并 +1✧（无可选牌时仍 +1✧）。'
      }
    },
    8: {
      id: 8,
      name: '主教',
      skillName: '移形换影',
      en: 'THE BISHOP',
      count: 2,
      targeted: true,
      palette: {
        bg1: '#14302d',
        bg2: '#081716',
        accent: '#4ef2d2',
        glow: 'rgba(78, 242, 210, 0.48)',
        border: '#2dc2a6',
        badge: '#103833'
      },
      shortDesc: '与对手互换剩余手牌，施法者立即获圣盾。',
      detailDesc: '与对手互换剩余手牌，施法者立即获圣盾。',
      reversed: {
        name: '幻影窃取',
        targeted: true,
        shortDesc: '【破盾】夺取对手1✧并抢盾；若皆无则改为【探阶】。',
        detailDesc: '【破盾】夺取对手 1✧ 并抢夺其圣盾；若对手皆无，改为【探阶】。'
      }
    },
    9: {
      id: 9,
      name: '皇帝',
      skillName: '至高皇权',
      en: 'THE EMPEROR',
      count: 1,
      targeted: true,
      legendary: true,
      palette: {
        bg1: '#33152c',
        bg2: '#160814',
        accent: '#f7c95c',
        glow: 'rgba(247, 201, 92, 0.58)',
        border: '#e5a93c',
        badge: '#471b38'
      },
      shortDesc: '敌摸1明牌你弃其1张：非10号削1✧；处决10号碎1心失1✧且2回合禁筹。',
      detailDesc: '令对手摸 1 牌并展示，你弃置其中 1 张；弃非 10 号削其 1✧，处决 10 号无视保命使其碎 1 心、失 1✧ 且 2 回合禁筹。',
      reversed: {
        name: '暴君诏令',
        targeted: true,
        shortDesc: '耗1✧翻转世界（正常→-4，颠倒→0），并削对手1✧且【探阶】。',
        detailDesc: '耗 1✧ 发动；强行翻转世界（正常→-4，颠倒→归 0），并削对手 1✧ 且【探阶】（后半段受防反影响）。'
      }
    },
    10: {
      id: 10,
      name: '天使',
      skillName: '神圣共鸣',
      en: 'THE ANGEL',
      count: 1,
      targeted: false,
      legendary: true,
      palette: {
        bg1: '#2f2b1e',
        bg2: '#14120c',
        accent: '#fff2b8',
        glow: 'rgba(255, 242, 184, 0.65)',
        border: '#f0d27a',
        badge: '#453b1e'
      },
      shortDesc: '【神圣】天平<+3留手每回合+1圣光；被1/2正命中重摸获圣盾+1✧。',
      detailDesc: '【神圣】留手且天平 < +3 时回合末隐秘 +1 圣光；被 1/2 正位命中时重摸保命并获圣盾与 +1✧（空库直负）。',
      reversed: {
        name: '堕天圣裁',
        targeted: true,
        shortDesc: '需天平≤-1且≥2✧：天平-2，【破盾】碎敌1心；筹码归零、碎盾并亮牌。',
        detailDesc: '需天平 ≤ -1 且持 ≥ 2✧；天平 -2，【破盾】碎敌 1 心，代价为筹码归零、碎己方圣盾并暴露底牌。'
      }
    }
  };

  const CARD_ART_FILES = {
    1: 'images/01_civilian.png',
    2: 'images/02_guard.png',
    3: 'images/03_calamity.png',
    4: 'images/04_nun.png',
    5: 'images/05_demon.png',
    6: 'images/06_knight.png',
    7: 'images/07_priest.png',
    8: 'images/08_artifact_spirit.png',
    9: 'images/09_emperor.png',
    10: 'images/10_angel.png'
  };

  function getCardArtSrc(id) {
    const inlineMap = window.__ARCANA_INLINE_IMAGES__;
    if (inlineMap && inlineMap[id]) return inlineMap[id];
    return CARD_ART_FILES[id] || '';
  }

  function getCardArtSVG(id) {
    const src = getCardArtSrc(id);
    if (!src) return '';
    const def = CARD_DEFS[id];
    const alt = def ? def.name : `卡牌 ${id}`;
    return `
      <div class="card-art-media">
        <img class="card-art-img" src="${src}" alt="${alt}" loading="eager" decoding="async" draggable="false" />
      </div>`;
  }

  function getCardBackSVG(variant = 'normal') {
    const isAbyss = variant === 'abyss';
    const strokeMain = isAbyss ? '#d878ff' : '#c9a354';
    const strokeSub = isAbyss ? '#8d4ce0' : '#738bb8';
    const centerFill = isAbyss ? '#230b38' : '#141e33';
    const gradInner = isAbyss ? '#32114d' : '#1b2845';
    const gradOuter = isAbyss ? '#10051b' : '#0b101d';
    const coreDot = isAbyss ? '#f2c7ff' : '#d8e9ff';
    return `
      <svg viewBox="0 0 150 216" class="card-back-svg${isAbyss ? ' is-abyss-back' : ''}" aria-hidden="true">
        <defs>
          <radialGradient id="cb-bg-${variant}" cx="50%" cy="50%" r="60%">
            <stop offset="0%" stop-color="${gradInner}"/>
            <stop offset="100%" stop-color="${gradOuter}"/>
          </radialGradient>
        </defs>
        <rect x="2" y="2" width="146" height="212" rx="10" fill="url(#cb-bg-${variant})" stroke="${strokeMain}" stroke-width="2"/>
        <rect x="9" y="9" width="132" height="198" rx="6" fill="none" stroke="${strokeMain}" stroke-opacity="0.58" stroke-width="1"/>
        <rect x="14" y="14" width="122" height="188" rx="4" fill="none" stroke="${strokeSub}" stroke-opacity="0.4" stroke-width="0.9" stroke-dasharray="3 3"/>
        <g fill="${strokeMain}" opacity="0.82">
          <polygon points="22,22 28,26 22,30 16,26"/>
          <polygon points="128,22 134,26 128,30 122,26"/>
          <polygon points="22,186 28,190 22,194 16,190"/>
          <polygon points="128,186 134,190 128,194 122,190"/>
        </g>
        <circle cx="75" cy="108" r="44" fill="none" stroke="${strokeMain}" stroke-opacity="0.7" stroke-width="1.3"/>
        <circle cx="75" cy="108" r="35" fill="none" stroke="${strokeSub}" stroke-opacity="0.55" stroke-width="1" stroke-dasharray="4 3"/>
        <polygon points="75,54 114,108 75,162 36,108" fill="none" stroke="${strokeMain}" stroke-opacity="0.58" stroke-width="1.2"/>
        <polygon points="75,66 105,108 75,150 45,108" fill="${centerFill}" stroke="${strokeMain}" stroke-width="1.5"/>
        <circle cx="75" cy="40" r="6" fill="none" stroke="${strokeMain}" stroke-width="1.2"/>
        <circle cx="75" cy="176" r="6" fill="none" stroke="${strokeMain}" stroke-width="1.2"/>
        <path d="M75 84 L80 103 L99 108 L80 113 L75 132 L70 113 L51 108 L70 103 Z" fill="${strokeMain}"/>
        <circle cx="75" cy="108" r="4.5" fill="${coreDot}"/>
      </svg>`;
  }

  /**
   * 构建纯盲态深渊密仪背牌（DOM 中不含任何真实牌号/文本/属性，彻底杜绝对手侧信息泄露）
   */
  function createSecretBackElement(size = 'small') {
    const el = document.createElement('div');
    el.className = `arcana-card size-${size} is-facedown is-abyss-secret`;
    el.dataset.secret = '1';
    el.innerHTML = `
      <div class="card-inner">
        <div class="card-face card-front secret-blank-front"></div>
        <div class="card-face card-back">${getCardBackSVG('abyss')}</div>
      </div>
    `;
    return el;
  }

  function createDeck() {
    const deck = [];
    let uid = 1;
    for (let id = 1; id <= 10; id++) {
      const def = CARD_DEFS[id];
      for (let i = 0; i < def.count; i++) {
        deck.push({ uid: `card-${id}-${uid++}`, id: def.id, copyIndex: i + 1 });
      }
    }
    return deck;
  }

  function shuffle(array) {
    const arr = array.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  /**
   * 渲染支持「正位 / 180°逆位」双态的秘仪卡牌 DOM
   */
  function createCardElement(cardOrId, options = {}) {
    const id = typeof cardOrId === 'number' ? cardOrId : cardOrId.id;
    const def = CARD_DEFS[id];
    const {
      size = 'normal',
      interactive = false,
      peasantAwakened = false,
      reversed = false,
      disabled = false,
      faceDown = false,
      backVariant = 'normal',
      invertedPower = null,
      invertedBonusTip = ''
    } = options;

    const isRev = !!(reversed && def.reversed);
    const showInvertedBadge = typeof invertedPower === 'number' && !faceDown;
    const el = document.createElement('div');
    el.className = `arcana-card size-${size} card-id-${id}` +
      (def.legendary ? ' is-legendary' : '') +
      (interactive ? ' is-interactive' : '') +
      (peasantAwakened && id === 1 && !isRev ? ' is-awakened' : '') +
      (isRev ? ' is-reversed-mode' : '') +
      (showInvertedBadge ? ' has-inverted-power' : '') +
      (disabled ? ' is-disabled' : '') +
      (faceDown ? ' is-facedown' : '');

    el.dataset.cardId = String(id);
    if (cardOrId && cardOrId.uid) el.dataset.uid = cardOrId.uid;

    // 逆位态自动切换为深渊紫猩配色，正位态保持典雅本色
    el.style.setProperty('--c-bg1', isRev ? '#29102e' : def.palette.bg1);
    el.style.setProperty('--c-bg2', isRev ? '#110615' : def.palette.bg2);
    el.style.setProperty('--c-accent', isRev ? '#ee82ff' : def.palette.accent);
    el.style.setProperty('--c-glow', isRev ? 'rgba(220, 96, 255, 0.56)' : def.palette.glow);
    el.style.setProperty('--c-border', isRev ? '#c752e8' : def.palette.border);
    el.style.setProperty('--c-badge', isRev ? '#3d1148' : def.palette.badge);

    const dots = '•'.repeat(def.count);
    const displayName = def.name;
    const displaySub = def.en;

    const topRightBadge = (!isRev && id === 1 && peasantAwakened)
      ? `<div class="card-awakened-tag">觉醒</div>`
      : '';
    const invertedBadgeHtml = showInvertedBadge
      ? `<span class="card-inverted-power" title="🌑 颠倒世界有效战力：${def.id} → ${invertedPower}${invertedBonusTip ? `（${invertedBonusTip}）` : ''}">原${def.id}</span>`
      : '';
    const flippedNum = showInvertedBadge ? invertedPower : def.id;

    el.innerHTML = `
      <div class="card-inner">
        <div class="card-face card-front">
          <div class="card-foil-glare"></div>
          <div class="card-sheen-sweep"></div>
          <div class="card-frame-corner tl"></div>
          <div class="card-frame-corner tr"></div>
          <div class="card-frame-corner bl"></div>
          <div class="card-frame-corner br"></div>
          <div class="card-header">
            <div class="card-num-badge">
              <div class="card-num-flip">
                <span class="card-num card-num-normal">${def.id}</span>
                <span class="card-num card-num-inverted">${flippedNum}</span>
              </div>
            </div>
            ${invertedBadgeHtml}
            <div class="card-title-group">
              <div class="card-name">${displayName}</div>
              <div class="card-en">${displaySub}</div>
            </div>
            <div class="card-count-dots" title="牌组共${def.count}张">${dots}</div>
          </div>
          <div class="card-art-box ${isRev ? 'art-inverted' : ''}">
            ${getCardArtSVG(def.id)}
            ${topRightBadge}
          </div>
        </div>
        <div class="card-face card-back">
          ${getCardBackSVG(backVariant)}
        </div>
      </div>
    `;

    if (interactive) {
      el.addEventListener('mousemove', (e) => {
        if (el.classList.contains('is-disabled') || el.classList.contains('is-facedown')) return;
        const rect = el.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width;
        const y = (e.clientY - rect.top) / rect.height;
        el.style.setProperty('--rx', `${((0.5 - y) * 14).toFixed(2)}deg`);
        el.style.setProperty('--ry', `${((x - 0.5) * 16).toFixed(2)}deg`);
        el.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
        el.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
      });
      el.addEventListener('mouseleave', () => {
        el.style.setProperty('--rx', '0deg');
        el.style.setProperty('--ry', '0deg');
        el.style.setProperty('--mx', '50%');
        el.style.setProperty('--my', '50%');
      });
    }

    return el;
  }

  return {
    KEYWORDS,
    formatKeywordText,
    CARD_DEFS,
    CARD_ART_FILES,
    getCardArtSrc,
    getCardArtSVG,
    getCardBackSVG,
    createDeck,
    shuffle,
    createCardElement,
    createSecretBackElement
  };
})();
