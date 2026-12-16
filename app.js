/**
 * ==========================================================================
 * XIANG YI'S SUPERMART - 共享核心模块 (app.js)
 * 新增：跨设备存档导出/导入 (Sync Code) + 跨设备统一语音音色与音调匹配
 * ==========================================================================
 */

const StorageManager = {
  KEYS: {
    STAFF: 'ps_staff_info',
    WAREHOUSE_ADMIN: 'ps_warehouse_admin',
    PRICES: 'ps_product_prices',
    STOCK: 'ps_product_stock',
    CUSTOM_PRODUCTS: 'ps_custom_products',
    DELETED_PRODUCTS: 'ps_deleted_products',
    CART: 'ps_cart_items',
    META: 'ps_checkout_meta',
    LAST_RECEIPT: 'ps_last_receipt',
    REWARDS: 'ps_rewards_data',
    LANG: 'ps_interface_lang'
  },

  get(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  },

  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.warn('Storage write failed', e);
    }
  },

  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch (e) {}
  },

  // 导出全站数据（定价、库存、新增/删除商品、积分）为可复制分享的 Base64 存档码
  exportAllData() {
    const payload = {
      v: 1,
      prices: this.get(this.KEYS.PRICES, {}),
      stock: this.get(this.KEYS.STOCK, {}),
      custom: this.get(this.KEYS.CUSTOM_PRODUCTS, []),
      deleted: this.get(this.KEYS.DELETED_PRODUCTS, []),
      rewards: this.get(this.KEYS.REWARDS, { stars: 0, orders: 0 })
    };
    const jsonStr = JSON.stringify(payload);
    return btoa(unescape(encodeURIComponent(jsonStr)));
  },

  // 从存档码导入并覆盖当前设备数据
  importAllData(codeStr) {
    try {
      const clean = String(codeStr || '').trim();
      if (!clean) return false;
      const jsonStr = decodeURIComponent(escape(atob(clean)));
      const payload = JSON.parse(jsonStr);
      if (!payload || typeof payload !== 'object' || !payload.prices) {
        return false;
      }
      this.set(this.KEYS.PRICES, payload.prices || {});
      this.set(this.KEYS.STOCK, payload.stock || {});
      this.set(this.KEYS.CUSTOM_PRODUCTS, payload.custom || []);
      this.set(this.KEYS.DELETED_PRODUCTS, payload.deleted || []);
      if (payload.rewards) {
        this.set(this.KEYS.REWARDS, payload.rewards);
      }
      return true;
    } catch (e) {
      return false;
    }
  }
};

/**
 * 8-bit 复古音效 (Tone.js)
 */
const SoundFX = {
  synth: null,
  init() {
    if (!this.synth && typeof Tone !== 'undefined') {
      this.synth = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'square' },
        envelope: { attack: 0.01, decay: 0.1, sustain: 0.05, release: 0.1 },
        volume: -14
      }).toDestination();
    }
  },
  playBeep() {
    try {
      this.init();
      if (Tone.context.state !== 'running') Tone.start();
      this.synth.triggerAttackRelease('C6', '16n');
    } catch (e) {}
  },
  playAdd() {
    try {
      this.init();
      if (Tone.context.state !== 'running') Tone.start();
      const now = Tone.now();
      this.synth.triggerAttackRelease('E5', '16n', now);
      this.synth.triggerAttackRelease('G5', '16n', now + 0.07);
    } catch (e) {}
  },
  playSuccess() {
    try {
      this.init();
      if (Tone.context.state !== 'running') Tone.start();
      const now = Tone.now();
      this.synth.triggerAttackRelease('C5', '16n', now);
      this.synth.triggerAttackRelease('E5', '16n', now + 0.08);
      this.synth.triggerAttackRelease('G5', '16n', now + 0.16);
      this.synth.triggerAttackRelease('C6', '8n', now + 0.24);
    } catch (e) {}
  },
  playError() {
    try {
      this.init();
      if (Tone.context.state !== 'running') Tone.start();
      this.synth.triggerAttackRelease('A3', '8n');
    } catch (e) {}
  }
};

/**
 * 中英文双语语音播报与统一音色/音调匹配引擎 (Web Speech API)
 */
const SpeechManager = {
  lang: StorageManager.get(StorageManager.KEYS.LANG, 'zh'), // 'zh' | 'en'
  currentTimer: null,
  voices: [],

  initVoices() {
    if (!('speechSynthesis' in window)) return;
    const load = () => {
      this.voices = window.speechSynthesis.getVoices() || [];
    };
    load();
    window.speechSynthesis.onvoiceschanged = load;
  },

  // 跨设备优先匹配柔和清晰的甜美女声，尽量减少不同设备的音色差异
  pickBestVoice(langPrefix) {
    if (!this.voices.length && 'speechSynthesis' in window) {
      this.voices = window.speechSynthesis.getVoices() || [];
    }
    const candidates = this.voices.filter(v => v.lang && v.lang.toLowerCase().startsWith(langPrefix.toLowerCase()));
    if (!candidates.length) return null;

    const preferredKeywords = langPrefix.startsWith('zh')
      ? ['xiaoxiao', 'ting-ting', 'tingting', 'mei-jia', 'google 普通话', 'huihui', 'yaoyao', 'female']
      : ['samantha', 'jenny', 'aria', 'google us english', 'zira', 'victoria', 'female'];

    for (const kw of preferredKeywords) {
      const found = candidates.find(v => v.name.toLowerCase().includes(kw));
      if (found) return found;
    }
    return candidates[0];
  },

  createUtterance(text, langCode) {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = langCode;
    // 统一锁定清脆甜美的儿童语音音调与语速
    u.pitch = 1.12;
    u.rate = 0.96;
    u.volume = 1.0;

    const voice = this.pickBestVoice(langCode.startsWith('zh') ? 'zh' : 'en');
    if (voice) {
      u.voice = voice;
    }
    return u;
  },

  isEnglish() {
    return this.lang === 'en';
  },

  initUI() {
    this.initVoices();
    const label = document.getElementById('langBtnLabel');
    const icon = document.getElementById('langBtnIcon');
    if (label) {
      label.textContent = this.lang === 'zh' ? '中 / EN (中文)' : '中 / EN (English)';
    }
    if (icon) {
      icon.textContent = this.lang === 'zh' ? '🇨🇳' : '🇬🇧';
    }
  },

  toggleLanguage() {
    SoundFX.playBeep();
    this.lang = this.lang === 'zh' ? 'en' : 'zh';
    StorageManager.set(StorageManager.KEYS.LANG, this.lang);
    this.initUI();

    if (this.lang === 'zh') {
      SharedUI.showToast('🇨🇳 您选择了中文界面');
      this.speakSingle('您选择了中文界面', 'zh-CN');
    } else {
      SharedUI.showToast('🇬🇧 You have chosen English interface');
      this.speakSingle('You have chosen English interface', 'en-US');
    }

    if (typeof window.onLanguageChanged === 'function') {
      window.onLanguageChanged(this.lang);
    }
  },

  stop() {
    if (this.currentTimer) {
      clearTimeout(this.currentTimer);
      this.currentTimer = null;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  },

  speakSingle(text, langCode = null) {
    if (!text || !('speechSynthesis' in window)) return;
    this.stop();
    try {
      const targetLang = langCode || (this.lang === 'en' ? 'en-US' : 'zh-CN');
      const u = this.createUtterance(text, targetLang);
      window.speechSynthesis.speak(u);
    } catch (e) {}
  },

  speakByMode(zhText, enText) {
    if (this.lang === 'en') {
      this.speakSingle(enText, 'en-US');
    } else {
      this.speakSingle(zhText, 'zh-CN');
    }
  },

  speakBilingual(zhText, enText) {
    if (!('speechSynthesis' in window)) return;
    this.stop();

    try {
      const zhUtterance = this.createUtterance(zhText, 'zh-CN');
      const enUtterance = this.createUtterance(enText, 'en-US');

      zhUtterance.onend = () => {
        this.currentTimer = setTimeout(() => {
          window.speechSynthesis.speak(enUtterance);
        }, 220);
      };

      window.speechSynthesis.speak(zhUtterance);
    } catch (e) {}
  }
};

/**
 * 商品目录与员工像素头像数据 (ProductCatalog)
 */
const ProductCatalog = {
  AVATARS: [
    {
      id: 'red_green_tee',
      zh: '红绿小可爱',
      en: 'Cutie Yiyi',
      defaultName: '相依',
      bg: '#FFE4E6',
      svg: `<svg viewBox="0 0 32 32" class="w-full h-full pixel-art">
        <rect x="0" y="0" width="32" height="32" fill="#FFE4E6"/>
        <rect x="8" y="4" width="16" height="4" fill="#3B2848"/>
        <rect x="6" y="7" width="20" height="3" fill="#3B2848"/>
        <rect x="19" y="5" width="4" height="2" fill="#38BDF8"/>
        <rect x="8" y="10" width="16" height="12" fill="#FDE2C8"/>
        <rect x="7" y="12" width="18" height="8" fill="#FDE2C8"/>
        <rect x="6" y="11" width="2" height="7" fill="#3B2848"/>
        <rect x="24" y="11" width="2" height="7" fill="#3B2848"/>
        <rect x="10" y="14" width="3" height="3" fill="#271832"/>
        <rect x="19" y="14" width="3" height="3" fill="#271832"/>
        <rect x="10" y="14" width="1" height="1" fill="#FFFFFF"/>
        <rect x="19" y="14" width="1" height="1" fill="#FFFFFF"/>
        <rect x="9" y="17" width="3" height="2" fill="#FF9EB8"/>
        <rect x="20" y="17" width="3" height="2" fill="#FF9EB8"/>
        <rect x="14" y="18" width="4" height="2" fill="#E06C88"/>
        <rect x="13" y="22" width="6" height="2" fill="#F3C69F"/>
        <rect x="6" y="24" width="20" height="8" fill="#FFFFFF"/>
        <rect x="6" y="24" width="5" height="8" fill="#84CC16"/>
        <rect x="21" y="24" width="5" height="8" fill="#F43F5E"/>
        <rect x="12" y="24" width="8" height="2" fill="#3B2848"/>
        <rect x="13" y="24" width="6" height="1" fill="#FFFFFF"/>
      </svg>`
    },
    {
      id: 'thumbs_up',
      zh: '点赞小店长',
      en: 'Super Boss',
      defaultName: '关相依',
      bg: '#E0F2FE',
      svg: `<svg viewBox="0 0 32 32" class="w-full h-full pixel-art">
        <rect x="0" y="0" width="32" height="32" fill="#E0F2FE"/>
        <rect x="9" y="3" width="14" height="3" fill="#3B2848"/>
        <rect x="7" y="6" width="18" height="3" fill="#3B2848"/>
        <rect x="6" y="9" width="2" height="6" fill="#3B2848"/>
        <rect x="24" y="9" width="2" height="6" fill="#3B2848"/>
        <rect x="25" y="13" width="3" height="2" fill="#3B2848"/>
        <rect x="8" y="9" width="16" height="13" fill="#F5C396"/>
        <rect x="9" y="8" width="14" height="2" fill="#3B2848"/>
        <rect x="10" y="14" width="4" height="2" fill="#3B2848"/>
        <rect x="18" y="14" width="4" height="2" fill="#3B2848"/>
        <rect x="10" y="17" width="3" height="2" fill="#FB7185"/>
        <rect x="19" y="17" width="3" height="2" fill="#FB7185"/>
        <rect x="12" y="18" width="8" height="2" fill="#BE123C"/>
        <rect x="14" y="19" width="4" height="1" fill="#FFFFFF"/>
        <rect x="13" y="22" width="6" height="2" fill="#E3A878"/>
        <rect x="7" y="24" width="18" height="8" fill="#F8FAFC"/>
        <rect x="11" y="24" width="3" height="4" fill="#EF4444"/>
        <rect x="18" y="24" width="3" height="4" fill="#38BDF8"/>
        <rect x="12" y="25" width="1" height="2" fill="#38BDF8"/>
        <rect x="19" y="25" width="1" height="2" fill="#EF4444"/>
        <rect x="4" y="21" width="5" height="6" fill="#F5C396"/>
        <rect x="5" y="18" width="3" height="4" fill="#F5C396"/>
        <rect x="4" y="21" width="5" height="1" fill="#3B2848"/>
      </svg>`
    },
    {
      id: 'xiangyi_thumb',
      zh: '丸子头小依',
      en: 'Bun Princess',
      defaultName: '相依',
      bg: '#F3E8FF',
      svg: `<svg viewBox="0 0 32 32" class="w-full h-full pixel-art">
        <rect x="0" y="0" width="32" height="32" fill="#F3E8FF"/>
        <rect x="12" y="2" width="8" height="6" fill="#3B2848"/>
        <rect x="11" y="3" width="10" height="4" fill="#3B2848"/>
        <rect x="13" y="7" width="6" height="2" fill="#FF85B3"/>
        <rect x="21" y="9" width="5" height="5" fill="#3B2848"/>
        <rect x="22" y="10" width="3" height="3" fill="#38BDF8"/>
        <rect x="8" y="8" width="16" height="13" fill="#F5C396"/>
        <rect x="8" y="7" width="16" height="3" fill="#3B2848"/>
        <rect x="13" y="10" width="2" height="3" fill="#3B2848"/>
        <rect x="10" y="14" width="3" height="3" fill="#271832"/>
        <rect x="19" y="14" width="3" height="3" fill="#271832"/>
        <rect x="10" y="14" width="1" height="1" fill="#FFFFFF"/>
        <rect x="19" y="14" width="1" height="1" fill="#FFFFFF"/>
        <rect x="9" y="17" width="3" height="2" fill="#FB7185"/>
        <rect x="20" y="17" width="3" height="2" fill="#FB7185"/>
        <rect x="13" y="18" width="6" height="2" fill="#BE123C"/>
        <rect x="14" y="18" width="4" height="1" fill="#FFFFFF"/>
        <rect x="8" y="24" width="16" height="8" fill="#F8FAFC"/>
        <rect x="11" y="24" width="3" height="3" fill="#EF4444"/>
        <rect x="18" y="24" width="3" height="3" fill="#38BDF8"/>
        <rect x="7" y="19" width="4" height="7" fill="#E3A878"/>
        <rect x="21" y="19" width="4" height="7" fill="#E3A878"/>
        <rect x="10" y="21" width="4" height="4" fill="#F5C396"/>
        <rect x="18" y="21" width="4" height="4" fill="#F5C396"/>
      </svg>`
    },
    {
      id: 'hairclip_cutie',
      zh: '发卡小精灵',
      en: 'Clip Fairy',
      defaultName: '依依',
      bg: '#FEF9C3',
      svg: `<svg viewBox="0 0 32 32" class="w-full h-full pixel-art">
        <rect x="0" y="0" width="32" height="32" fill="#FEF9C3"/>
        <rect x="8" y="4" width="16" height="4" fill="#3B2848"/>
        <rect x="6" y="7" width="20" height="4" fill="#3B2848"/>
        <rect x="5" y="11" width="3" height="8" fill="#3B2848"/>
        <rect x="24" y="11" width="3" height="8" fill="#3B2848"/>
        <rect x="26" y="16" width="3" height="2" fill="#3B2848"/>
        <rect x="5" y="10" width="4" height="4" fill="#FF85B3"/>
        <rect x="18" y="4" width="4" height="3" fill="#FB923C"/>
        <rect x="22" y="4" width="4" height="3" fill="#38BDF8"/>
        <rect x="8" y="9" width="16" height="12" fill="#F5C396"/>
        <rect x="10" y="14" width="3" height="2" fill="#271832"/>
        <rect x="19" y="14" width="3" height="2" fill="#271832"/>
        <rect x="9" y="17" width="3" height="2" fill="#FB7185"/>
        <rect x="20" y="17" width="3" height="2" fill="#FB7185"/>
        <rect x="13" y="18" width="6" height="2" fill="#E06C88"/>
        <rect x="13" y="21" width="6" height="3" fill="#E3A878"/>
        <rect x="7" y="24" width="18" height="8" fill="#FFFFFF"/>
        <rect x="7" y="24" width="5" height="8" fill="#84CC16"/>
        <rect x="20" y="24" width="5" height="8" fill="#F43F5E"/>
        <rect x="23" y="17" width="4" height="8" fill="#F5C396"/>
        <rect x="22" y="15" width="4" height="4" fill="#F5C396"/>
      </svg>`
    }
  ],

  ITEMS: [
    // A. 水果 Fruits (12种)
    { id: 'grapes', category: 'fruits', zh: '葡萄', en: 'Grapes', bg: '#F3E8FF', defaultCents: 250,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="7" y="2" width="2" height="2" fill="#65A30D"/><rect x="5" y="3" width="6" height="1" fill="#84CC16"/><rect x="4" y="5" width="3" height="3" fill="#9333EA"/><rect x="9" y="5" width="3" height="3" fill="#9333EA"/><rect x="6" y="6" width="4" height="3" fill="#A855F7"/><rect x="5" y="8" width="3" height="3" fill="#7E22CE"/><rect x="8" y="8" width="3" height="3" fill="#9333EA"/><rect x="6" y="11" width="4" height="3" fill="#7E22CE"/></svg>` },
    { id: 'banana', category: 'fruits', zh: '香蕉', en: 'Banana', bg: '#FEF9C3', defaultCents: 120,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="10" y="2" width="2" height="2" fill="#78350F"/><rect x="9" y="4" width="3" height="3" fill="#FACC15"/><rect x="7" y="6" width="4" height="4" fill="#FDE047"/><rect x="4" y="9" width="6" height="3" fill="#FACC15"/><rect x="3" y="11" width="4" height="2" fill="#EAB308"/><rect x="2" y="12" width="2" height="1" fill="#78350F"/></svg>` },
    { id: 'watermelon', category: 'fruits', zh: '西瓜', en: 'Watermelon', bg: '#DCFCE7', defaultCents: 350,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="2" y="8" width="12" height="3" fill="#16A34A"/><rect x="3" y="11" width="10" height="2" fill="#15803D"/><rect x="3" y="7" width="10" height="2" fill="#BBF7D0"/><rect x="4" y="4" width="8" height="3" fill="#F43F5E"/><rect x="6" y="2" width="4" height="2" fill="#FB7185"/><rect x="6" y="5" width="1" height="1" fill="#3B2848"/><rect x="9" y="5" width="1" height="1" fill="#3B2848"/></svg>` },
    { id: 'strawberry', category: 'fruits', zh: '草莓', en: 'Strawberry', bg: '#FFE4E6', defaultCents: 280,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="5" y="2" width="6" height="2" fill="#22C55E"/><rect x="7" y="1" width="2" height="1" fill="#16A34A"/><rect x="4" y="4" width="8" height="5" fill="#F43F5E"/><rect x="5" y="9" width="6" height="3" fill="#E11D48"/><rect x="6" y="12" width="4" height="2" fill="#BE123C"/><rect x="6" y="6" width="1" height="1" fill="#FEF08A"/><rect x="9" y="6" width="1" height="1" fill="#FEF08A"/><rect x="7" y="9" width="1" height="1" fill="#FEF08A"/></svg>` },
    { id: 'mangosteen', category: 'fruits', zh: '山竹', en: 'Mangosteen', bg: '#F3E8FF', defaultCents: 320,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="7" y="2" width="2" height="2" fill="#16A34A"/><rect x="5" y="3" width="6" height="2" fill="#4ADE80"/><rect x="4" y="5" width="8" height="7" fill="#581C87"/><rect x="5" y="12" width="6" height="2" fill="#3B0764"/><rect x="6" y="6" width="2" height="2" fill="#7E22CE"/></svg>` },
    { id: 'durian', category: 'fruits', zh: '榴莲', en: 'Durian', bg: '#ECFCCB', defaultCents: 480,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="7" y="1" width="2" height="2" fill="#78350F"/><rect x="4" y="3" width="8" height="10" fill="#84CC16"/><rect x="3" y="5" width="10" height="6" fill="#65A30D"/><rect x="5" y="5" width="2" height="2" fill="#FEF08A"/><rect x="9" y="5" width="2" height="2" fill="#FEF08A"/><rect x="5" y="9" width="2" height="2" fill="#FEF08A"/><rect x="9" y="9" width="2" height="2" fill="#FEF08A"/></svg>` },
    { id: 'orange', category: 'fruits', zh: '橙子', en: 'Orange', bg: '#FFEDD5', defaultCents: 150,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="7" y="2" width="3" height="2" fill="#22C55E"/><rect x="4" y="4" width="8" height="8" fill="#F97316"/><rect x="3" y="6" width="10" height="4" fill="#FB923C"/><rect x="5" y="6" width="2" height="2" fill="#FED7AA"/></svg>` },
    { id: 'peach', category: 'fruits', zh: '桃子', en: 'Peach', bg: '#FCE7F3', defaultCents: 180,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="7" y="2" width="3" height="2" fill="#22C55E"/><rect x="4" y="4" width="8" height="7" fill="#FB7185"/><rect x="5" y="11" width="6" height="2" fill="#F43F5E"/><rect x="7" y="13" width="2" height="1" fill="#E11D48"/><rect x="5" y="5" width="3" height="3" fill="#FECDD3"/></svg>` },
    { id: 'kiwi', category: 'fruits', zh: '奇异果', en: 'Kiwi', bg: '#DCFCE7', defaultCents: 160,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="3" y="4" width="10" height="8" fill="#92400E"/><rect x="4" y="5" width="8" height="6" fill="#84CC16"/><rect x="6" y="7" width="4" height="2" fill="#FEF9C3"/><rect x="5" y="6" width="1" height="1" fill="#3B2848"/><rect x="10" y="6" width="1" height="1" fill="#3B2848"/><rect x="5" y="9" width="1" height="1" fill="#3B2848"/><rect x="10" y="9" width="1" height="1" fill="#3B2848"/></svg>` },
    { id: 'pineapple', category: 'fruits', zh: '菠萝', en: 'Pineapple', bg: '#FEF9C3', defaultCents: 290,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="6" y="1" width="4" height="2" fill="#16A34A"/><rect x="4" y="3" width="8" height="2" fill="#22C55E"/><rect x="4" y="5" width="8" height="9" fill="#FACC15"/><rect x="5" y="7" width="2" height="2" fill="#D97706"/><rect x="9" y="7" width="2" height="2" fill="#D97706"/><rect x="7" y="10" width="2" height="2" fill="#D97706"/></svg>` },
    { id: 'lemon', category: 'fruits', zh: '柠檬', en: 'Lemon', bg: '#FEFCE8', defaultCents: 110,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="2" y="7" width="2" height="2" fill="#EAB308"/><rect x="12" y="7" width="2" height="2" fill="#EAB308"/><rect x="4" y="5" width="8" height="6" fill="#FDE047"/><rect x="5" y="4" width="6" height="8" fill="#FACC15"/><rect x="6" y="6" width="3" height="2" fill="#FEF9C3"/></svg>` },
    { id: 'asian_pear', category: 'fruits', zh: '雪梨', en: 'Pear', bg: '#FEF9C3', defaultCents: 140,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="7" y="2" width="2" height="2" fill="#78350F"/><rect x="5" y="4" width="6" height="8" fill="#FDE047"/><rect x="4" y="6" width="8" height="5" fill="#FEF08A"/><rect x="6" y="12" width="4" height="1" fill="#EAB308"/><rect x="6" y="6" width="1" height="1" fill="#CA8A04"/><rect x="9" y="8" width="1" height="1" fill="#CA8A04"/></svg>` },

    // B. 蔬菜 Vegetables (4种)
    { id: 'cabbage', category: 'vegetables', zh: '包菜', en: 'Cabbage', bg: '#DCFCE7', defaultCents: 130,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="4" y="3" width="8" height="10" fill="#4ADE80"/><rect x="3" y="5" width="10" height="6" fill="#22C55E"/><rect x="5" y="5" width="6" height="6" fill="#BBF7D0"/><rect x="6" y="6" width="4" height="4" fill="#86EFAC"/></svg>` },
    { id: 'peanuts', category: 'vegetables', zh: '花生', en: 'Peanuts', bg: '#FEF3C7', defaultCents: 190,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="5" y="2" width="6" height="4" fill="#F59E0B"/><rect x="6" y="6" width="4" height="3" fill="#D97706"/><rect x="5" y="9" width="6" height="5" fill="#F59E0B"/><rect x="7" y="4" width="2" height="8" fill="#FDE68A"/></svg>` },
    { id: 'broccoli', category: 'vegetables', zh: '西兰花', en: 'Broccoli', bg: '#DCFCE7', defaultCents: 170,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="4" y="3" width="8" height="4" fill="#16A34A"/><rect x="3" y="5" width="10" height="3" fill="#15803D"/><rect x="6" y="8" width="4" height="6" fill="#86EFAC"/><rect x="7" y="9" width="2" height="4" fill="#4ADE80"/></svg>` },
    { id: 'eggs', category: 'vegetables', zh: '鸡蛋', en: 'Eggs', bg: '#FFF7ED', defaultCents: 220,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="3" y="5" width="5" height="7" fill="#FDE68A"/><rect x="4" y="4" width="3" height="9" fill="#FEF3C7"/><rect x="8" y="6" width="5" height="7" fill="#FDBA74"/><rect x="9" y="5" width="3" height="9" fill="#FED7AA"/></svg>` },

    // C. 生鲜 Fresh Food (4种)
    { id: 'roast_chicken', category: 'fresh', zh: '烧鸡', en: 'Roast Chicken', bg: '#FFEDD5', defaultCents: 450,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="3" y="6" width="9" height="6" fill="#D97706"/><rect x="4" y="4" width="7" height="2" fill="#F59E0B"/><rect x="11" y="9" width="3" height="2" fill="#FEF3C7"/><rect x="13" y="8" width="1" height="4" fill="#FFFFFF"/><rect x="5" y="7" width="4" height="2" fill="#FBBF24"/></svg>` },
    { id: 'fish', category: 'fresh', zh: '鱼', en: 'Fish', bg: '#E0F2FE', defaultCents: 310,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="4" y="5" width="7" height="6" fill="#38BDF8"/><rect x="3" y="6" width="9" height="4" fill="#7DD3FC"/><rect x="12" y="4" width="2" height="8" fill="#0284C7"/><rect x="5" y="7" width="1" height="1" fill="#3B2848"/><rect x="7" y="6" width="3" height="3" fill="#BAE6FD"/></svg>` },
    { id: 'lobster', category: 'fresh', zh: '龙虾', en: 'Lobster', bg: '#FFE4E6', defaultCents: 490,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="3" y="2" width="3" height="3" fill="#EF4444"/><rect x="10" y="2" width="3" height="3" fill="#EF4444"/><rect x="6" y="4" width="4" height="8" fill="#DC2626"/><rect x="5" y="6" width="6" height="4" fill="#F87171"/><rect x="5" y="12" width="6" height="2" fill="#B91C1C"/></svg>` },
    { id: 'crab', category: 'fresh', zh: '螃蟹', en: 'Crab', bg: '#FFEDD5', defaultCents: 420,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="2" y="3" width="3" height="3" fill="#F97316"/><rect x="11" y="3" width="3" height="3" fill="#F97316"/><rect x="4" y="6" width="8" height="5" fill="#EA580C"/><rect x="2" y="8" width="2" height="4" fill="#FB923C"/><rect x="12" y="8" width="2" height="4" fill="#FB923C"/><rect x="6" y="7" width="1" height="1" fill="#3B2848"/><rect x="9" y="7" width="1" height="1" fill="#3B2848"/></svg>` },

    // D. 餐具 Kitchenware (6种)
    { id: 'cutting_board', category: 'kitchenware', zh: '菜板', en: 'Cutting Board', bg: '#FEF3C7', defaultCents: 240,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="6" y="2" width="4" height="2" fill="#D97706"/><rect x="4" y="4" width="8" height="10" fill="#F59E0B"/><rect x="5" y="5" width="6" height="8" fill="#FBBF24"/><rect x="7" y="3" width="2" height="1" fill="#FFFDF9"/></svg>` },
    { id: 'fork', category: 'kitchenware', zh: '叉子', en: 'Fork', bg: '#F1F5F9', defaultCents: 80,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="5" y="2" width="1" height="4" fill="#94A3B8"/><rect x="7" y="2" width="2" height="4" fill="#94A3B8"/><rect x="10" y="2" width="1" height="4" fill="#94A3B8"/><rect x="5" y="6" width="6" height="2" fill="#64748B"/><rect x="7" y="8" width="2" height="6" fill="#94A3B8"/></svg>` },
    { id: 'butter_knife', category: 'kitchenware', zh: '黄油刀', en: 'Butter Knife', bg: '#F1F5F9', defaultCents: 90,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="7" y="2" width="3" height="6" fill="#CBD5E1"/><rect x="7" y="2" width="1" height="6" fill="#94A3B8"/><rect x="7" y="8" width="2" height="6" fill="#F59E0B"/></svg>` },
    { id: 'plate', category: 'kitchenware', zh: '碟子', en: 'Plate', bg: '#E0F2FE', defaultCents: 150,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="2" y="6" width="12" height="4" fill="#93C5FD"/><rect x="4" y="5" width="8" height="6" fill="#DBEAFE"/><rect x="5" y="7" width="6" height="2" fill="#FFFFFF"/></svg>` },
    { id: 'bowl', category: 'kitchenware', zh: '碗', en: 'Bowl', bg: '#FCE7F3', defaultCents: 140,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="3" y="6" width="10" height="2" fill="#F472B6"/><rect x="4" y="8" width="8" height="3" fill="#EC4899"/><rect x="6" y="11" width="4" height="2" fill="#DB2777"/></svg>` },
    { id: 'spoon', category: 'kitchenware', zh: '勺子', en: 'Spoon', bg: '#F1F5F9', defaultCents: 75,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="6" y="2" width="4" height="5" fill="#CBD5E1"/><rect x="7" y="3" width="2" height="3" fill="#F8FAFC"/><rect x="7" y="7" width="2" height="7" fill="#94A3B8"/></svg>` }
  ],

  allItems: [],
  pricesCents: {},
  stockMap: {},

  generatePixelIcon(seedStr = 'item') {
    const palettes = ['#FF85B3', '#4ADE80', '#38BDF8', '#FACC15', '#B388FF', '#FB923C'];
    let hash = 0;
    for (let i = 0; i < seedStr.length; i++) {
      hash = ((hash << 5) - hash) + seedStr.charCodeAt(i);
      hash |= 0;
    }
    const mainColor = palettes[Math.abs(hash) % palettes.length];
    const accentColor = palettes[Math.abs(hash >> 3) % palettes.length];

    return `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art">
      <rect x="4" y="3" width="8" height="10" fill="${mainColor}"/>
      <rect x="3" y="5" width="10" height="6" fill="${mainColor}"/>
      <rect x="5" y="5" width="6" height="6" fill="${accentColor}"/>
      <rect x="6" y="2" width="4" height="1" fill="#16A34A"/>
      <rect x="6" y="7" width="1" height="1" fill="#3B2848"/>
      <rect x="9" y="7" width="1" height="1" fill="#3B2848"/>
      <rect x="7" y="9" width="2" height="1" fill="#FFFDF9"/>
    </svg>`;
  },

  syncCatalog() {
    const customItems = StorageManager.get(StorageManager.KEYS.CUSTOM_PRODUCTS, []);
    const deletedIds = StorageManager.get(StorageManager.KEYS.DELETED_PRODUCTS, []);

    const normalizedCustom = customItems.map(item => ({
      ...item,
      bg: item.bg || '#FFE4E6',
      svg: item.svg || this.generatePixelIcon(item.id || item.en)
    }));

    const mergedMap = new Map();
    [...this.ITEMS, ...normalizedCustom].forEach(item => {
      if (!deletedIds.includes(item.id)) {
        mergedMap.set(item.id, item);
      }
    });

    this.allItems = Array.from(mergedMap.values());
    return this.allItems;
  },

  initPrices() {
    this.syncCatalog();
    const savedPrices = StorageManager.get(StorageManager.KEYS.PRICES, {});
    const savedStock = StorageManager.get(StorageManager.KEYS.STOCK, {});

    let pricesChanged = false;
    let stockChanged = false;

    this.allItems.forEach(item => {
      if (typeof savedPrices[item.id] !== 'number') {
        // 使用固定的官方初始单价，确保多设备首次打开价格也完全一致
        savedPrices[item.id] = typeof item.defaultCents === 'number' ? item.defaultCents : 150;
        pricesChanged = true;
      }
      if (typeof savedStock[item.id] !== 'number') {
        savedStock[item.id] = 20;
        stockChanged = true;
      }
    });

    this.pricesCents = savedPrices;
    this.stockMap = savedStock;

    if (pricesChanged) StorageManager.set(StorageManager.KEYS.PRICES, this.pricesCents);
    if (stockChanged) StorageManager.set(StorageManager.KEYS.STOCK, this.stockMap);
  },

  getPriceCents(id) {
    return typeof this.pricesCents[id] === 'number' ? this.pricesCents[id] : 100;
  },

  updatePriceCents(id, cents) {
    const cleanCents = Math.max(10, Math.round(Number(cents) || 50));
    this.pricesCents[id] = cleanCents;
    StorageManager.set(StorageManager.KEYS.PRICES, this.pricesCents);
  },

  getStock(id) {
    return typeof this.stockMap[id] === 'number' ? Math.max(0, Math.floor(this.stockMap[id])) : 0;
  },

  setStock(id, qty) {
    const cleanQty = Math.max(0, Math.floor(Number(qty) || 0));
    this.stockMap[id] = cleanQty;
    StorageManager.set(StorageManager.KEYS.STOCK, this.stockMap);
  },

  addProduct({ zh, en, category = 'fruits', priceCents = 150, stock = 20, bg = '#FFE4E6' }) {
    this.syncCatalog();
    const cleanZh = String(zh || '').trim();
    const cleanEn = String(en || '').trim();
    const id = `custom_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

    const newProduct = {
      id,
      category,
      zh: cleanZh,
      en: cleanEn,
      bg,
      svg: this.generatePixelIcon(`${cleanEn}_${id}`)
    };

    const customItems = StorageManager.get(StorageManager.KEYS.CUSTOM_PRODUCTS, []);
    customItems.push(newProduct);
    StorageManager.set(StorageManager.KEYS.CUSTOM_PRODUCTS, customItems);

    this.pricesCents[id] = Math.max(10, Math.round(Number(priceCents) || 150));
    this.stockMap[id] = Math.max(0, Math.floor(Number(stock) || 0));
    StorageManager.set(StorageManager.KEYS.PRICES, this.pricesCents);
    StorageManager.set(StorageManager.KEYS.STOCK, this.stockMap);

    this.syncCatalog();
    return newProduct;
  },

  deleteProduct(id) {
    const customItems = StorageManager.get(StorageManager.KEYS.CUSTOM_PRODUCTS, []);
    StorageManager.set(StorageManager.KEYS.CUSTOM_PRODUCTS, customItems.filter(item => item.id !== id));

    const deletedIds = StorageManager.get(StorageManager.KEYS.DELETED_PRODUCTS, []);
    if (!deletedIds.includes(id)) {
      deletedIds.push(id);
      StorageManager.set(StorageManager.KEYS.DELETED_PRODUCTS, deletedIds);
    }

    delete this.pricesCents[id];
    delete this.stockMap[id];
    StorageManager.set(StorageManager.KEYS.PRICES, this.pricesCents);
    StorageManager.set(StorageManager.KEYS.STOCK, this.stockMap);

    CartEngine.removeItem(id);
    this.syncCatalog();
  },

  getById(id) {
    if (!this.allItems.length) this.syncCatalog();
    return this.allItems.find(item => item.id === id);
  }
};

/**
 * 购物车与整数分（Cents）金额计算引擎（含会员、塑料袋 10 cents 与折扣）
 */
const CartEngine = {
  BAG_UNIT_CENTS: 10,
  items: {},
  meta: {
    isMember: false,
    memberPhone: '',
    bagCount: 0,
    discountPercent: 0
  },

  init() {
    this.items = StorageManager.get(StorageManager.KEYS.CART, {});
    const savedMeta = StorageManager.get(StorageManager.KEYS.META, {});
    this.meta = {
      isMember: Boolean(savedMeta.isMember),
      memberPhone: savedMeta.memberPhone || '',
      bagCount: Math.max(0, Math.floor(Number(savedMeta.bagCount) || 0)),
      discountPercent: Math.max(0, Math.floor(Number(savedMeta.discountPercent) || 0))
    };
  },

  save() {
    StorageManager.set(StorageManager.KEYS.CART, this.items);
    StorageManager.set(StorageManager.KEYS.META, this.meta);
  },

  formatCents(cents) {
    const sign = cents < 0 ? '-' : '';
    const abs = Math.abs(Math.round(cents));
    return `${sign}$${(abs / 100).toFixed(2)}`;
  },

  setItemQty(productId, qty) {
    const cleanQty = Math.max(0, Math.floor(Number(qty) || 0));
    if (cleanQty === 0) {
      delete this.items[productId];
    } else {
      this.items[productId] = cleanQty;
    }
    this.save();
  },

  addOne(productId) {
    const current = this.getItemQty(productId);
    const maxStock = ProductCatalog.getStock(productId);
    if (current + 1 > maxStock) return false;
    this.setItemQty(productId, current + 1);
    return true;
  },

  getItemQty(productId) {
    return this.items[productId] || 0;
  },

  removeItem(productId) {
    delete this.items[productId];
    this.save();
  },

  getTotalCount() {
    return Object.values(this.items).reduce((sum, q) => sum + q, 0);
  },

  getSummary() {
    let goodsSubtotalCents = 0;
    const list = [];

    Object.entries(this.items).forEach(([id, qty]) => {
      const product = ProductCatalog.getById(id);
      const maxStock = ProductCatalog.getStock(id);
      const validQty = Math.min(qty, maxStock > 0 ? maxStock : qty);
      if (product && validQty > 0) {
        const unitCents = ProductCatalog.getPriceCents(id);
        const lineCents = unitCents * validQty;
        goodsSubtotalCents += lineCents;
        list.push({ ...product, qty: validQty, unitCents, lineCents });
      }
    });

    const bagCount = Math.max(0, Math.floor(Number(this.meta.bagCount) || 0));
    const bagCents = bagCount * this.BAG_UNIT_CENTS;
    const subtotalCents = goodsSubtotalCents + bagCents;

    const discountRate = this.meta.discountPercent || 0;
    const discountCents = Math.round(goodsSubtotalCents * (discountRate / 100));
    const finalCents = Math.max(0, subtotalCents - discountCents);

    return {
      list,
      totalCount: this.getTotalCount(),
      goodsSubtotalCents,
      bagCount,
      bagCents,
      subtotalCents,
      discountRate,
      discountCents,
      finalCents
    };
  },

  resetForNextCustomer() {
    this.items = {};
    this.meta = {
      isMember: false,
      memberPhone: '',
      bagCount: 0,
      discountPercent: 0
    };
    this.save();
  }
};

/**
 * 多页面公共顶部栏与鉴权保护 (SharedUI)
 */
const SharedUI = {
  initPage(options = { requireAuth: true }) {
    ProductCatalog.initPrices();
    CartEngine.init();
    SpeechManager.initVoices();

    const staff = StorageManager.get(StorageManager.KEYS.STAFF, null);
    if (options.requireAuth && (!staff || !staff.name)) {
      window.location.href = 'index.html';
      return null;
    }

    if (options.requireAuth && staff) {
      this.renderHeader(staff);
    }
    return staff;
  },

  renderHeader(staff) {
    const headerEl = document.getElementById('sharedHeader');
    if (!headerEl) return;

    const rewards = StorageManager.get(StorageManager.KEYS.REWARDS, { stars: 0, orders: 0 });
    const avatarObj = ProductCatalog.AVATARS.find(a => a.id === staff.avatarId) || ProductCatalog.AVATARS[0];

    headerEl.innerHTML = `
      <div class="max-w-7xl mx-auto pixel-box-sm bg-white/95 backdrop-blur px-3 py-2 sm:px-5 sm:py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2.5">
          <div class="w-10 h-10 sm:w-11 sm:h-11 rounded-xl border-2 border-[#3B2848] flex items-center justify-center overflow-hidden shrink-0" style="background-color:${avatarObj.bg};">
            ${avatarObj.svg}
          </div>
          <div>
            <div class="flex items-center gap-1.5">
              <span class="text-xs font-bold px-2 py-0.5 rounded-full bg-[#EFE6FF] text-[#7C4DFF] border border-[#3B2848]">Cashier / 收银员</span>
              <span class="font-extrabold text-sm sm:text-base text-[#3B2848]">${staff.name}</span>
            </div>
            <div class="flex items-center gap-3 text-xs font-bold mt-0.5 text-[#6B4C7A]">
              <span class="flex items-center gap-1 text-[#CA8A04]">⭐ <span>${rewards.stars}</span> 颗星</span>
              <span class="flex items-center gap-1 text-[#0284C7]">🧾 <span>${rewards.orders}</span> 单</span>
            </div>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <button id="btnToggleLang" onclick="SpeechManager.toggleLanguage()" class="pixel-btn btn-yellow px-3 py-1.5 text-xs sm:text-sm font-black">
            <span id="langBtnIcon">🇨🇳</span>
            <span id="langBtnLabel">中 / EN (中文)</span>
          </button>
          <button onclick="SharedUI.logout()" class="pixel-btn btn-white px-2.5 py-1.5 text-xs sm:text-sm text-[#D95B8A]">
            🚪 <span class="hidden sm:inline">交班 / Exit</span>
          </button>
        </div>
      </div>
    `;
    SpeechManager.initUI();
  },

  logout() {
    SoundFX.playBeep();
    SpeechManager.stop();
    StorageManager.remove(StorageManager.KEYS.STAFF);
    window.location.href = 'index.html';
  },

  showToast(message) {
    let container = document.getElementById('toastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toastContainer';
      container.className = 'fixed top-20 left-1/2 -translate-x-1/2 z-50 pointer-events-none flex flex-col items-center gap-2 w-11/12 max-w-md';
      document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    toast.className = 'pixel-box-sm bg-[#FFFDF9] px-4 py-2.5 text-xs sm:text-sm font-black text-[#3B2848] shadow-lg text-center';
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.25s ease';
      setTimeout(() => toast.remove(), 260);
    }, 2400);
  }
};