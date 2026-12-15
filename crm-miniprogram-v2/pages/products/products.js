const api = require('../../utils/api');

Page({
  data: {
    list: [],
    loading: false,
    page: 1,
    hasMore: true,
    kw: '',
  },

  onLoad() { this.loadData(true); },

  onPullDownRefresh() { this.loadData(true, () => wx.stopPullDownRefresh()); },
  onReachBottom() {
    if (this.data.hasMore && !this.data.loading) {
      this.setData({ page: this.data.page + 1 });
      this.loadData(false);
    }
  },

  onSearchInput(e) { this.setData({ kw: e.detail.value }); },
  onSearchConfirm() { this.setData({ page: 1, hasMore: true }); this.loadData(true); },

  async loadData(reset, done) {
    if (this.data.loading) return;
    this.setData({ loading: true });
    try {
      const res = await api.listProducts({ kw: this.data.kw, page: this.data.page });
      const list = (reset ? res.list : this.data.list.concat(res.list)).map((p) => {
        p.stockText = (Number(p.stock) || 0).toLocaleString('zh-CN');
        p.priceText = api.money(p.price, p.currency);
        p.low = Number(p.stock_alert) > 0 && Number(p.stock) <= Number(p.stock_alert);
        return p;
      });
      this.setData({ list, hasMore: list.length < res.total, loading: false });
    } catch (err) {
      console.error('[products]', err);
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    } finally {
      if (done) done();
    }
  },

  onItemTap(e) {
    wx.navigateTo({ url: '/pages/product-detail/product-detail?id=' + e.currentTarget.dataset.id });
  },

  onAdd() {
    wx.navigateTo({ url: '/pages/product-edit/product-edit' });
  },

  // 从编辑页返回后刷新列表
  onShow() {
    if (this._loaded) this.loadData(true);
    this._loaded = true;
  },
});
