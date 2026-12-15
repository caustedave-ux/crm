const api = require('../../utils/api');

Page({
  data: {
    id: null,
    loading: true,
    customer: null,
    contacts: [],
    activities: [],
    tab: 'info', // info | follow
  },

  onLoad(options) {
    this.setData({ id: options.id });
    this.loadData(options.id);
  },

  async loadData(id) {
    this.setData({ loading: true });
    try {
      const res = await api.getCustomer(id);
      this.setData({
        customer: res.customer,
        contacts: res.contacts,
        activities: res.activities,
        loading: false,
      });
    } catch (err) {
      console.error('[customer-detail]', err);
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    }
  },

  onTabTap(e) { this.setData({ tab: e.currentTarget.dataset.tab }); },

  onCall(e) {
    wx.makePhoneCall({ phoneNumber: String(e.currentTarget.dataset.phone).replace(/[^0-9-]/g, '') });
  },

  onEdit() {
    wx.navigateTo({ url: '/pages/customer-edit/customer-edit?id=' + this.data.id });
  },

  // 编辑页保存返回后重新加载
  onShow() {
    if (this.data.id && this._loaded) this.loadData(this.data.id);
    this._loaded = true;
  },
});
