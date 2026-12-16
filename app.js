/**
 * ==========================================================================
 * XIANG YI'S SUPERMART - 共享核心模块 (app.js)
 * 支持：Google Sheet 云端双向同步 + 纯净防爆音音效 + iOS Safari 无感自动语音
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
    LANG: 'ps_interface_lang',
    SHEET_URL: 'ps_google_sheet_url',
    LAST_SYNC_TIME: 'ps_last_sync_time'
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
  }
};

/**
 * Google Sheet 云端双向读写同步管理器 (CloudSyncManager)
 */
const CloudSyncManager = {
  isSyncing: false,

  captureUrlParam() {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlParam = params.get('sheetUrl');
      if (urlParam && urlParam.startsWith('https://script.google.com/')) {
        this.setSheetUrl(urlParam.trim());
        params.delete('sheetUrl');
        const cleanSearch = params.toString();
        const newUrl = window.location.pathname + (cleanSearch ? `?${cleanSearch}` : '');
        window.history.replaceState({}, '', newUrl);
      }
    } catch (e) {}
  },

  getSheetUrl() {
    return StorageManager.get(StorageManager.KEYS.SHEET_URL, '');
  },

  setSheetUrl(url) {
    const clean = String(url || '').trim();
    if (!clean) {
      StorageManager.remove(StorageManager.KEYS.SHEET_URL);
    } else {
      StorageManager.set(StorageManager.KEYS.SHEET_URL, clean);
    }
  },

  async pullFromCloud({ silent = true, onUpdated = null } = {}) {
    const url = this.getSheetUrl();
    if (!url) {
      if (!silent) SharedUI.showToast('⚠️ 请先粘贴并保存 Google Apps Script 网址！');
      return false;
    }
    if (this.isSyncing) return false;

    this.isSyncing = true;
    try {
      const sep = url.includes('?') ? '&' : '?';
      const res = await fetch(`${url}${sep}action=pull&t=${Date.now()}`, {
        method: 'GET',
        redirect: 'follow'
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);

      const text = await res.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch (parseErr) {
        throw new Error('返回内容不是 JSON，请检查 Apps Script 权限是否选了「任何人 Anyone」');
      }

      if (!data || !data.ok) throw new Error('云端返回状态异常');

      if (!data.hasData) {
        this.isSyncing = false;
        const pushed = await this.pushToCloud({ silent });
        return pushed;
      }

      const baseIds = new Set(ProductCatalog.ITEMS.map(i => i.id));
      const cloudIds = new Set();
      const newPrices = {};
      const newStock = {};
      const newCustom = [];

      data.products.forEach(p => {
        if (!p.id) return;
        cloudIds.add(p.id);
        newPrices[p.id] = Math.max(10, Math.round(Number(p.priceCents) || 150));
        newStock[p.id] = Math.max(0, Math.floor(Number(p.stock) || 0));

        if (!baseIds.has(p.id)) {
          newCustom.push({
            id: p.id,
            category: p.category || 'fruits',
            zh: p.zh || '新商品',
            en: p.en || 'New Item',
            bg: p.bg || '#FFE4E6',
            svg: ProductCatalog.generatePixelIcon(`${p.en}_${p.id}`)
          });
        }
      });

      const newDeleted = ProductCatalog.ITEMS
        .filter(item => !cloudIds.has(item.id))
        .map(item => item.id);

      StorageManager.set(StorageManager.KEYS.PRICES, newPrices);
      StorageManager.set(StorageManager.KEYS.STOCK, newStock);
      StorageManager.set(StorageManager.KEYS.CUSTOM_PRODUCTS, newCustom);
      StorageManager.set(StorageManager.KEYS.DELETED_PRODUCTS, newDeleted);

      if (data.rewards) {
        const localRewards = StorageManager.get(StorageManager.KEYS.REWARDS, { stars: 0, orders: 0 });
        const mergedRewards = {
          stars: Math.max(Number(data.rewards.stars) || 0, Number(localRewards.stars) || 0),
          orders: Math.max(Number(data.rewards.orders) || 0, Number(localRewards.orders) || 0)
        };
        StorageManager.set(StorageManager.KEYS.REWARDS, mergedRewards);
      }

      StorageManager.set(StorageManager.KEYS.LAST_SYNC_TIME, new Date().toLocaleTimeString());
      ProductCatalog.initPrices();

      if (!silent) {
        SharedUI.showToast(`☁️ 拉取成功！共同步 ${data.products.length} 件商品`);
      }
      if (typeof onUpdated === 'function') {
        onUpdated();
      }
      return true;
    } catch (err) {
      console.warn('Cloud pull failed:', err);
      if (!silent) {
        SharedUI.showToast(`⚠️ 拉取失败：${err.message || '请确认脚本已发布且权限为任何人(Anyone)'}`);
      }
      return false;
    } finally {
      this.isSyncing = false;
    }
  },

  async pushToCloud({ silent = true } = {}) {
    const url = this.getSheetUrl();
    if (!url) {
      if (!silent) SharedUI.showToast('⚠️ 请先粘贴 Google Apps Script 网址！');
      return false;
    }

    try {
      ProductCatalog.initPrices();
      const baseIds = new Set(ProductCatalog.ITEMS.map(i => i.id));
      const productsPayload = ProductCatalog.allItems.map(item => ({
        id: item.id,
        category: item.category,
        zh: item.zh,
        en: item.en,
        priceCents: ProductCatalog.getPriceCents(item.id),
        stock: ProductCatalog.getStock(item.id),
        bg: item.bg || '#FFE4E6',
        isCustom: !baseIds.has(item.id)
      }));

      const rewardsPayload = StorageManager.get(StorageManager.KEYS.REWARDS, { stars: 0, orders: 0 });
      const bodyStr = JSON.stringify({
        action: 'push',
        products: productsPayload,
        rewards: rewardsPayload
      });

      await fetch(url, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: bodyStr
      });

      StorageManager.set(StorageManager.KEYS.LAST_SYNC_TIME, new Date().toLocaleTimeString());
      if (!silent) {
        SharedUI.showToast(`✅ 已发送 ${productsPayload.length} 件商品与积分到 Google Sheet！请刷新表格查看`);
      }
      return true;
    } catch (err) {
      console.warn('Cloud push failed:', err);
      if (!silent) {
        SharedUI.showToast(`⚠️ 上传失败：${err.message || '网络请求异常'}`);
      }
      return false;
    }
  }
};

/**
 * 纯净低噪点复古音效（原生 Web Audio API，避免 iOS 上 Tone.js 与语音通道冲突产生的爆音杂音）
 */
const SoundFX = {
  ctx: null,
  getContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  },
  playTone(freq, duration = 0.08, delay = 0, type = 'triangle', peakGain = 0.12) {
    try {
      // 如果当前正在播报语音，跳过按键音效，避免 iOS 音频通道冲突产生杂音
      if ('speechSynthesis' in window && window.speechSynthesis.speaking) return;
      const ctx = this.getContext();
      if (!ctx) return;

      const startTime = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, startTime);

      // 使用平滑淡入淡出包络，消除 iOS 扬声器噼啪爆音
      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.exponentialRampToValueAtTime(peakGain, startTime + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(startTime);
      osc.stop(startTime + duration + 0.01);
    } catch (e) {}
  },
  playBeep() {
    this.playTone(880, 0.07, 0, 'triangle', 0.1);
  },
  playAdd() {
    this.playTone(659.25, 0.07, 0, 'triangle', 0.11);
    this.playTone(783.99, 0.09, 0.07, 'triangle', 0.11);
  },
  playSuccess() {
    this.playTone(523.25, 0.08, 0, 'triangle', 0.12);
    this.playTone(659.25, 0.08, 0.08, 'triangle', 0.12);
    this.playTone(783.99, 0.08, 0.16, 'triangle', 0.12);
    this.playTone(1046.5, 0.18, 0.24, 'triangle', 0.14);
  },
  playError() {
    this.playTone(220, 0.14, 0, 'sine', 0.12);
  }
};

/**
 * 中英文双语语音播报引擎 (iOS Safari 无感自动播放 + 发音修正)
 */
const SpeechManager = {
  lang: StorageManager.get(StorageManager.KEYS.LANG, 'zh'),
  currentTimer: null,
  fallbackTimer: null,
  voices: [],
  pendingUtteranceQueue: [],
  gestureUnlocked: false,
  gestureBound: false,

  // 针对 iOS Safari 语音引擎的读音修正规则（仅作用于朗读文本，不影响界面显示）
  PRONUNCIATION_RULES_ZH: [
    { pattern: /yiyi/gi, replacement: '依依' },
    { pattern: /店长/g, replacement: '店掌' }
  ],
  PRONUNCIATION_RULES_EN: [
    { pattern: /\byiyi\b/gi, replacement: 'ee ee' }
  ],

  normalizeText(text, langCode) {
    let clean = String(text || '').trim();
    if (!clean) return '';
    const isZh = String(langCode || '').toLowerCase().startsWith('zh');
    const rules = isZh ? this.PRONUNCIATION_RULES_ZH : this.PRONUNCIATION_RULES_EN;
    for (const rule of rules) {
      clean = clean.replace(rule.pattern, rule.replacement);
    }
    return clean;
  },

  initVoices() {
    if (!('speechSynthesis' in window)) return;
    const load = () => {
      try {
        this.voices = window.speechSynthesis.getVoices() || [];
      } catch (e) {
        this.voices = [];
      }
    };
    load();
    try {
      window.speechSynthesis.onvoiceschanged = load;
    } catch (e) {}
  },

  bindGestureUnlock() {
    if (this.gestureBound) return;
    this.gestureBound = true;

    const unlock = () => {
      this.gestureUnlocked = true;
      SoundFX.getContext();

      if ('speechSynthesis' in window) {
        try {
          if (window.speechSynthesis.paused) {
            window.speechSynthesis.resume();
          }
          if (this.pendingUtteranceQueue.length > 0) {
            const queued = [...this.pendingUtteranceQueue];
            this.pendingUtteranceQueue = [];
            window.speechSynthesis.cancel();
            queued.forEach(fn => fn());
          }
        } catch (e) {}
      }
    };

    document.addEventListener('touchstart', unlock, { passive: true, capture: true });
    document.addEventListener('pointerdown', unlock, { passive: true, capture: true });
    document.addEventListener('click', unlock, { passive: true, capture: true });
  },

  pickBestVoice(langPrefix) {
    if (!this.voices.length && 'speechSynthesis' in window) {
      try {
        this.voices = window.speechSynthesis.getVoices() || [];
      } catch (e) {}
    }

    const prefix = String(langPrefix || '').toLowerCase();
    const candidates = this.voices.filter(v => {
      if (!v || !v.lang) return false;
      const l = v.lang.toLowerCase();
      if (prefix.startsWith('zh')) {
        return l === 'zh-cn' || l === 'zh-tw' || l === 'zh-sg' || l.startsWith('zh-cmn');
      }
      return l.startsWith(prefix);
    });

    if (!candidates.length) return null;

    const preferredKeywords = prefix.startsWith('zh')
      ? ['tingting', 'ting-ting', 'xiaoxiao', 'meijia', 'mei-jia', 'google 普通话', 'huihui', 'yaoyao']
      : ['samantha', 'jenny', 'aria', 'google us english', 'zira', 'victoria'];

    for (const kw of preferredKeywords) {
      const found = candidates.find(v => v.name && v.name.toLowerCase().includes(kw));
      if (found) return found;
    }
    return candidates[0];
  },

  createUtterance(text, langCode) {
    const fixedText = this.normalizeText(text, langCode);
    const u = new SpeechSynthesisUtterance(fixedText);
    u.lang = langCode;
    u.pitch = 1.08;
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
    this.bindGestureUnlock();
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
    this.gestureUnlocked = true;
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
    if (this.fallbackTimer) {
      clearTimeout(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    this.pendingUtteranceQueue = [];
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch (e) {}
    }
  },

  speakSingle(text, langCode = null) {
    if (!text || !('speechSynthesis' in window)) return;
    this.stop();

    const targetLang = langCode || (this.lang === 'en' ? 'en-US' : 'zh-CN');
    const playAction = () => {
      try {
        const u = this.createUtterance(text, targetLang);
        u.onstart = () => {
          this.pendingUtteranceQueue = [];
        };
        window.speechSynthesis.speak(u);
      } catch (e) {}
    };

    if (!this.gestureUnlocked) {
      this.pendingUtteranceQueue = [playAction];
      playAction();
    } else {
      setTimeout(playAction, 40);
    }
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

    const playBilingualAction = () => {
      try {
        const zhUtterance = this.createUtterance(zhText, 'zh-CN');
        const enUtterance = this.createUtterance(enText, 'en-US');
        let enStarted = false;

        zhUtterance.onstart = () => {
          this.pendingUtteranceQueue = [];
        };

        const triggerEn = () => {
          if (enStarted) return;
          enStarted = true;
          if (this.fallbackTimer) {
            clearTimeout(this.fallbackTimer);
            this.fallbackTimer = null;
          }
          this.currentTimer = setTimeout(() => {
            try {
              window.speechSynthesis.speak(enUtterance);
            } catch (e) {}
          }, 180);
        };

        zhUtterance.onend = triggerEn;
        zhUtterance.onerror = triggerEn;

        const estimatedZhMs = Math.max(900, String(zhText).length * 260 + 400);
        this.fallbackTimer = setTimeout(triggerEn, estimatedZhMs);

        window.speechSynthesis.speak(zhUtterance);
      } catch (e) {}
    };

    if (!this.gestureUnlocked) {
      this.pendingUtteranceQueue = [playBilingualAction];
      playBilingualAction();
    } else {
      setTimeout(playBilingualAction, 40);
    }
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

    { id: 'cabbage', category: 'vegetables', zh: '包菜', en: 'Cabbage', bg: '#DCFCE7', defaultCents: 130,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="4" y="3" width="8" height="10" fill="#4ADE80"/><rect x="3" y="5" width="10" height="6" fill="#22C55E"/><rect x="5" y="5" width="6" height="6" fill="#BBF7D0"/><rect x="6" y="6" width="4" height="4" fill="#86EFAC"/></svg>` },
    { id: 'peanuts', category: 'vegetables', zh: '花生', en: 'Peanuts', bg: '#FEF3C7', defaultCents: 190,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="5" y="2" width="6" height="4" fill="#F59E0B"/><rect x="6" y="6" width="4" height="3" fill="#D97706"/><rect x="5" y="9" width="6" height="5" fill="#F59E0B"/><rect x="7" y="4" width="2" height="8" fill="#FDE68A"/></svg>` },
    { id: 'broccoli', category: 'vegetables', zh: '西兰花', en: 'Broccoli', bg: '#DCFCE7', defaultCents: 170,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="4" y="3" width="8" height="4" fill="#16A34A"/><rect x="3" y="5" width="10" height="3" fill="#15803D"/><rect x="6" y="8" width="4" height="6" fill="#86EFAC"/><rect x="7" y="9" width="2" height="4" fill="#4ADE80"/></svg>` },
    { id: 'eggs', category: 'vegetables', zh: '鸡蛋', en: 'Eggs', bg: '#FFF7ED', defaultCents: 220,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="3" y="5" width="5" height="7" fill="#FDE68A"/><rect x="4" y="4" width="3" height="9" fill="#FEF3C7"/><rect x="8" y="6" width="5" height="7" fill="#FDBA74"/><rect x="9" y="5" width="3" height="9" fill="#FED7AA"/></svg>` },

    { id: 'roast_chicken', category: 'fresh', zh: '烧鸡', en: 'Roast Chicken', bg: '#FFEDD5', defaultCents: 450,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="3" y="6" width="9" height="6" fill="#D97706"/><rect x="4" y="4" width="7" height="2" fill="#F59E0B"/><rect x="11" y="9" width="3" height="2" fill="#FEF3C7"/><rect x="13" y="8" width="1" height="4" fill="#FFFFFF"/><rect x="5" y="7" width="4" height="2" fill="#FBBF24"/></svg>` },
    { id: 'fish', category: 'fresh', zh: '鱼', en: 'Fish', bg: '#E0F2FE', defaultCents: 310,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="4" y="5" width="7" height="6" fill="#38BDF8"/><rect x="3" y="6" width="9" height="4" fill="#7DD3FC"/><rect x="12" y="4" width="2" height="8" fill="#0284C7"/><rect x="5" y="7" width="1" height="1" fill="#3B2848"/><rect x="7" y="6" width="3" height="3" fill="#BAE6FD"/></svg>` },
    { id: 'lobster', category: 'fresh', zh: '龙虾', en: 'Lobster', bg: '#FFE4E6', defaultCents: 490,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="3" y="2" width="3" height="3" fill="#EF4444"/><rect x="10" y="2" width="3" height="3" fill="#EF4444"/><rect x="6" y="4" width="4" height="8" fill="#DC2626"/><rect x="5" y="6" width="6" height="4" fill="#F87171"/><rect x="5" y="12" width="6" height="2" fill="#B91C1C"/></svg>` },
    { id: 'crab', category: 'fresh', zh: '螃蟹', en: 'Crab', bg: '#FFEDD5', defaultCents: 420,
      svg: `<svg viewBox="0 0 16 16" class="w-full h-full pixel-art"><rect x="2" y="3" width="3" height="3" fill="#F97316"/><rect x="11" y="3" width="3" height="3" fill="#F97316"/><rect x="4" y="6" width="8" height="5" fill="#EA580C"/><rect x="2" y="8" width="2" height="4" fill="#FB923C"/><rect x="12" y="8" width="2" height="4" fill="#FB923C"/><rect x="6" y="7" width="1" height="1" fill="#3B2848"/><rect x="9" y="7" width="1" height="1" fill="#3B2848"/></svg>` },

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
    CloudSyncManager.pushToCloud({ silent: true });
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
    CloudSyncManager.pushToCloud({ silent: true });
  },

  getById(id) {
    if (!this.allItems.length) this.syncCatalog();
    return this.allItems.find(item => item.id === id);
  }
};

/**
 * 购物车与整数分（Cents）金额计算引擎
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
 * 多页面公共顶部栏、鉴权、自动云端拉取与无刷新页面路由 (SharedUI)
 */
const SharedUI = {
  routerInstalled: false,
  isNavigating: false,

  installSeamlessRouter() {
    if (this.routerInstalled) return;
    this.routerInstalled = true;

    // 拦截页面内相对 .html 链接点击，保持同一文档上下文以维持 iOS 语音自动播放授权
    document.addEventListener('click', (e) => {
      const anchor = e.target.closest('a[href]');
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('http') || href.startsWith('#') || href.startsWith('mailto:')) return;
      if (href.endsWith('.html') || href.includes('.html?')) {
        e.preventDefault();
        this.navigateTo(href);
      }
    });

    window.addEventListener('popstate', () => {
      const currentFile = window.location.pathname.split('/').pop() || 'index.html';
      this.navigateTo(currentFile, { pushHistory: false });
    });
  },

  async navigateTo(url, { pushHistory = true } = {}) {
    if (this.isNavigating) return;
    this.isNavigating = true;

    try {
      if (SpeechManager.currentTimer) clearTimeout(SpeechManager.currentTimer);
      if (SpeechManager.fallbackTimer) clearTimeout(SpeechManager.fallbackTimer);

      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) throw new Error('Fetch failed');
      const htmlText = await res.text();

      const parser = new DOMParser();
      const doc = parser.parseFromString(htmlText, 'text/html');

      document.title = doc.title || document.title;
      document.body.className = doc.body.className;
      document.body.innerHTML = doc.body.innerHTML;

      if (pushHistory) {
        window.history.pushState({}, '', url);
      }

      const inlineScripts = Array.from(doc.querySelectorAll('script:not([src])'));
      for (const oldScript of inlineScripts) {
        const newScript = document.createElement('script');
        newScript.textContent = oldScript.textContent;
        document.body.appendChild(newScript);
      }

      document.dispatchEvent(new Event('DOMContentLoaded'));
      window.scrollTo(0, 0);
    } catch (err) {
      // 本地 file:// 协议下 fetch 受限时自动回退原生跳转
      window.location.assign(url);
    } finally {
      this.isNavigating = false;
    }
  },

  initPage(options = { requireAuth: true, autoPullCloud: true }) {
    this.installSeamlessRouter();
    CloudSyncManager.captureUrlParam();
    ProductCatalog.initPrices();
    CartEngine.init();
    SpeechManager.initVoices();
    SpeechManager.bindGestureUnlock();

    const staff = StorageManager.get(StorageManager.KEYS.STAFF, null);
    if (options.requireAuth && (!staff || !staff.name)) {
      this.navigateTo('index.html');
      return null;
    }

    if (options.requireAuth && staff) {
      this.renderHeader(staff);
    } else {
      const headerEl = document.getElementById('sharedHeader');
      if (headerEl) headerEl.innerHTML = '';
    }

    if (options.autoPullCloud !== false && CloudSyncManager.getSheetUrl()) {
      CloudSyncManager.pullFromCloud({
        silent: true,
        onUpdated: () => {
          if (staff) this.renderHeader(staff);
          if (typeof window.renderProducts === 'function') window.renderProducts();
          if (typeof window.renderWarehouseList === 'function') window.renderWarehouseList();
          const starsEl = document.getElementById('loginTotalStars');
          const ordersEl = document.getElementById('loginTotalOrders');
          if (starsEl && ordersEl) {
            const r = StorageManager.get(StorageManager.KEYS.REWARDS, { stars: 0, orders: 0 });
            starsEl.textContent = r.stars;
            ordersEl.textContent = r.orders;
          }
        }
      });
    }

    return staff;
  },

  renderHeader(staff) {
    const headerEl = document.getElementById('sharedHeader');
    if (!headerEl) return;

    const rewards = StorageManager.get(StorageManager.KEYS.REWARDS, { stars: 0, orders: 0 });
    const avatarObj = ProductCatalog.AVATARS.find(a => a.id === staff.avatarId) || ProductCatalog.AVATARS[0];
    const hasCloud = Boolean(CloudSyncManager.getSheetUrl());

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
              ${hasCloud ? '<span title="已连接 Google Sheet 云端同步" class="text-xs">☁️</span>' : ''}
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
    this.navigateTo('index.html');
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
    }, 3200);
  }
};