const config = require('../../utils/config');
const api = require('../../utils/api');

Page({
  data: {
    loggedIn: false,
    mockMode: true,
    cloudEnvConfigured: false,
    version: 'v2.1.0',
    authState: 'checking',
    openid: '',
    roleText: '',
    nameText: '',
  },

  onShow() {
    const app = getApp();
    const auth = app.globalData.authInfo || {};
    const roleText = auth.role === 'admin' ? '管理员' : (auth.role === 'member' ? '授权用户' : '未授权');
    this.setData({
      loggedIn: !!(app.globalData && app.globalData.user),
      mockMode: !!(app.globalData && app.globalData.mockMode),
      cloudEnvConfigured: !!config.CLOUD_ENV,
      authState: (app.globalData && app.globalData.authState) || 'checking',
      openid: auth.openid || '',
      roleText,
      nameText: auth.name || '',
    });
  },

  copyOpenid() {
    if (!this.data.openid) {
      wx.showToast({ title: '暂无身份标识', icon: 'none' });
      return;
    }
    wx.setClipboardData({
      data: this.data.openid,
      success() { wx.showToast({ title: '已复制', icon: 'success' }); },
    });
  },
});
