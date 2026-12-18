// HQ CRM V2 — App 入口
const config = require('./utils/config');
const { initCloud } = require('./utils/cloud');
const api = require('./utils/api');

App({
  globalData: {
    user: null,           // 游客模式下为 null
    cloudReady: false,    // 云开发是否就绪
    mockMode: config.USE_MOCK,
    authState: 'checking', // checking | ok | denied | guest（MOCK 模式）
    authInfo: null,        // { openid, role, name }
    openid: '',
  },

  onLaunch() {
    if (config.USE_MOCK) {
      // 演示模式：跳过鉴权
      this.globalData.authState = 'guest';
      this.globalData.authInfo = { openid: 'mock-openid', role: 'admin', name: '演示用户' };
      return;
    }

    // 正式模式：初始化云开发
    const ready = initCloud();
    this.globalData.cloudReady = ready;
    if (!ready) {
      // 环境 ID 未配置/云开发不可用：不降级为演示数据（避免真实数据场景误显示假数据），
      // 而是标记未就绪，由页面给出明确提示。
      this.globalData.authState = 'denied';
      console.warn('[App] 云开发未就绪，拒绝访问');
      return;
    }

    // 云开发就绪：校验白名单授权
    api.checkAuth()
      .then((info) => {
        this.globalData.authState = 'ok';
        this.globalData.authInfo = info;
        this.globalData.openid = info.openid || '';
      })
      .catch((err) => {
        this.globalData.authState = 'denied';
        this.globalData.openid = err.openid || '';
        console.warn('[App] 未授权或鉴权失败', err && err.code);
        const qs = [];
        if (err.openid) qs.push('openid=' + encodeURIComponent(err.openid));
        qs.push('code=' + encodeURIComponent((err && err.code) || 'NETWORK'));
        if (err && err.detail) qs.push('detail=' + encodeURIComponent(String(err.detail).slice(0, 160)));
        if (err && err.build) qs.push('build=' + encodeURIComponent(err.build));
        wx.reLaunch({ url: '/pages/noauth/noauth?' + qs.join('&') });
      });
  },

  // 重新鉴权（无权限页「重试」用）
  retryAuth() {
    const self = this;
    this.globalData.authState = 'checking';
    return api.checkAuth()
      .then((info) => {
        self.globalData.authState = 'ok';
        self.globalData.authInfo = info;
        self.globalData.openid = info.openid || '';
        return info;
      })
      .catch((err) => {
        self.globalData.authState = 'denied';
        self.globalData.openid = err.openid || '';
        throw err;
      });
  },

  setUser(user) {
    this.globalData.user = user || null;
  },

  // 写操作前调用：未登录时引导。首期以只读为主，此处预留
  requireLogin() {
    if (this.globalData.user) return true;
    wx.showModal({
      title: '需要登录',
      content: '浏览需管理员授权，编辑数据请先登录',
      confirmText: '知道了',
      showCancel: false,
    });
    return false;
  },
});
