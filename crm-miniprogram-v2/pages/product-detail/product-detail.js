const api = require('../../utils/api');

Page({
  data: {
    loading: true,
    product: null,
    priceText: '',
    stockText: '',
    low: false,
  },

  onLoad(options) { this.loadData(options.id); },

  async loadData(id) {
    this.setData({ loading: true });
    try {
      const p = await api.getProduct(id);
      this.setData({
        product: p,
        priceText: api.money(p.price, p.currency),
        stockText: (Number(p.stock) || 0).toLocaleString('zh-CN'),
        low: Number(p.stock_alert) > 0 && Number(p.stock) <= Number(p.stock_alert),
        loading: false,
      });
    } catch (err) {
      console.error('[product-detail]', err);
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    }
  },
});
