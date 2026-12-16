// ... existing code ...
const StorageManager = {
  KEYS: {
    STAFF: 'ps_staff_info',
    WAREHOUSE_ADMIN: 'ps_warehouse_admin',
    PRICES: 'ps_product_prices',
    STOCK: 'ps_product_stock',
    CUSTOM_PRODUCTS: 'ps_custom_products',
    DELETED_PRODUCTS: 'ps_deleted_products',
    ACCOUNTS: 'ps_user_accounts',
    CART: 'ps_cart_items',
    META: 'ps_checkout_meta',
    LAST_RECEIPT: 'ps_last_receipt',
    REWARDS: 'ps_rewards_data',
    LANG: 'ps_interface_lang',
    SHEET_URL: 'ps_google_sheet_url',
    LAST_SYNC_TIME: 'ps_last_sync_time'
  },

  get(key, fallback) {
// ... existing code ...
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch (e) {}
  }
};

/**
 * 账号管理器（AccountManager）：以 username（大写去空格）作为唯一 ID（Unique ID）
 */
const AccountManager = {
  DEFAULT_ACCOUNTS: [
    { role: 'cashier', username: '关相依', password: '1234' },
    { role: 'cashier', username: '相依', password: '1234' },
    { role: 'cashier', username: '依依', password: '1234' },
    { role: 'warehouse', username: '爸爸', password: '8888' },
    { role: 'warehouse', username: 'ADMIN', password: '8888' }
  ],

  normalizeId(name) {
    return String(name || '').trim().toUpperCase();
  },

  // 获取去重后的账号列表（username 唯一，绝不重复添加同名用户）
  getAccounts() {
    const saved = StorageManager.get(StorageManager.KEYS.ACCOUNTS, null);
    const source = Array.isArray(saved) && saved.length > 0 ? saved : this.DEFAULT_ACCOUNTS;
    const uniqueMap = new Map();

    source.forEach(acc => {
      const uid = this.normalizeId(acc.username);
      if (!uid) return;
      if (!uniqueMap.has(uid)) {
        uniqueMap.set(uid, {
          role: acc.role === 'warehouse' ? 'warehouse' : 'cashier',
          username: uid,
          password: String(acc.password ?? '')
        });
      }
    });

    if (!saved) {
      StorageManager.set(StorageManager.KEYS.ACCOUNTS, Array.from(uniqueMap.values()));
    }
    return Array.from(uniqueMap.values());
  },

  // 合并并保存账号列表，严格保证 username 唯一不重复
  saveUniqueAccounts(list) {
    const uniqueMap = new Map();
    this.getAccounts().forEach(acc => {
      uniqueMap.set(this.normalizeId(acc.username), { ...acc, username: this.normalizeId(acc.username) });
    });
    (list || []).forEach(acc => {
      const uid = this.normalizeId(acc.username);
      if (!uid) return;
      uniqueMap.set(uid, {
        role: acc.role === 'warehouse' ? 'warehouse' : 'cashier',
        username: uid,
        password: String(acc.password ?? '')
      });
    });
    const finalList = Array.from(uniqueMap.values());
    StorageManager.set(StorageManager.KEYS.ACCOUNTS, finalList);
    return finalList;
  },

  findByUsername(username) {
    const uid = this.normalizeId(username);
    if (!uid) return null;
    return this.getAccounts().find(a => this.normalizeId(a.username) === uid) || null;
  },

  // 验证账号与密码：仅对已存在的唯一 username 校验密码，不会为已有用户名新建重复账号
  verifyLogin(username, password, expectedRole = null) {
    const uid = this.normalizeId(username);
    const pwd = String(password ?? '');
    if (!uid) {
      return { ok: false, code: 'EMPTY_NAME', messageZh: '请输入用户名！', messageEn: 'Please enter username!' };
    }
    if (!pwd) {
      return { ok: false, code: 'EMPTY_PASS', messageZh: '请输入密码！', messageEn: 'Please enter password!' };
    }

    const existing = this.findByUsername(uid);
    if (!existing) {
      return {
        ok: false,
        code: 'USER_NOT_FOUND',
        messageZh: `账号「${uid}」不存在，请先在云端账号表登记！`,
        messageEn: `Account "${uid}" not found!`
      };
    }

    if (expectedRole && existing.role !== expectedRole) {
      return {
        ok: false,
        code: 'ROLE_MISMATCH',
        messageZh: `账号「${uid}」没有该岗位权限！`,
        messageEn: `Account "${uid}" does not have this role!`
      };
    }

    if (existing.password !== pwd) {
      return {
        ok: false,
        code: 'WRONG_PASSWORD',
        messageZh: '密码错误，请重新输入！',
        messageEn: 'Incorrect password, please try again!'
      };
    }

    return { ok: true, account: existing };
  }
};

/**
 * Google Sheet 云端双向读写同步管理器 (CloudSyncManager)
 */
const CloudSyncManager = {
// ... existing code ...
      if (data.rewards) {
        const localRewards = StorageManager.get(StorageManager.KEYS.REWARDS, { stars: 0, orders: 0 });
        const mergedRewards = {
          stars: Math.max(Number(data.rewards.stars) || 0, Number(localRewards.stars) || 0),
          orders: Math.max(Number(data.rewards.orders) || 0, Number(localRewards.orders) || 0)
        };
        StorageManager.set(StorageManager.KEYS.REWARDS, mergedRewards);
      }

      if (Array.isArray(data.accounts) && data.accounts.length > 0) {
        AccountManager.saveUniqueAccounts(data.accounts);
      }

      StorageManager.set(StorageManager.KEYS.LAST_SYNC_TIME, new Date().toLocaleTimeString());
// ... existing code ...
      const rewardsPayload = StorageManager.get(StorageManager.KEYS.REWARDS, { stars: 0, orders: 0 });
      const accountsPayload = AccountManager.getAccounts();
      const bodyStr = JSON.stringify({
        action: 'push',
        products: productsPayload,
        rewards: rewardsPayload,
        accounts: accountsPayload
      });

      // 使用 mode: 'no-cors' + text/plain，可绕过 Google Apps Script 302 重定向时的跨域拦截并成功执行 doPost
// ... existing code ...