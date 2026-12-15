const api = require('../../utils/api');

Page({
  data: {
    openid: '',
    loading: false,
  },

  onLoad(options) {
    this.setData({ openid: options.openid || '' });
    // 无 openid 参数时主动拿一次（免鉴权）
    if (!options.openid) {
      api.getMyOpenid()
        .then((r) => { if (r && r.openid) this.setData({ openid: r.openid }); })
        .catch(() => {});
    }
  },

  // 复制 openid，方便发给管理员加白名单
  copyOpenid() {
    if (!this.data.openid) {
      wx.showToast({ title: '暂无 openid', icon: 'none' });
      return;
    }
    wx.setClipboardData({
      data: this.data.openid,
      success() { wx.showToast({ title: '已复制', icon: 'success' }); },
    });
  },

  // 管理员已加白名单后，点重试重新鉴权
  retry() {
    const app = getApp();
    const self = this;
    this.setData({ loading: true });
    app.retryAuth()
      .then(() => {
        self.setData({ loading: false });
        wx.showToast({ title: '已授权，正在进入', icon: 'success' });
        setTimeout(() => wx.reLaunch({ url: '/pages/dashboard/dashboard' }), 600);
      })
      .catch((err) => {
        self.setData({ loading: false });
        wx.showToast({ title: '仍未授权，请联系管理员', icon: 'none', duration: 2500 });
      });
  },
});
