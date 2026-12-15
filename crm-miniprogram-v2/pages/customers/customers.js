const api = require('../../utils/api');

Page({
  data: {
    list: [],
    loading: false,
    page: 1,
    hasMore: true,
    kw: '',
    status: '',
    statusList: [
      { key: '', name: '全部' },
      { key: '潜在客户', name: '潜在客户' },
      { key: '报价中', name: '报价中' },
      { key: '意向客户', name: '意向客户' },
      { key: '合作客户', name: '合作客户' },
    ],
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
  onStatusTap(e) {
    this.setData({ status: e.currentTarget.dataset.key, page: 1, hasMore: true });
    this.loadData(true);
  },

  async loadData(reset, done) {
    if (this.data.loading) return;
    this.setData({ loading: true });
    try {
      const res = await api.listCustomers({
        kw: this.data.kw,
        status: this.data.status,
        page: this.data.page,
      });
      const list = reset ? res.list : this.data.list.concat(res.list);
      this.setData({
        list,
        hasMore: list.length < res.total,
        loading: false,
      });
    } catch (err) {
      console.error('[customers]', err);
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    } finally {
      if (done) done();
    }
  },

  onItemTap(e) {
    wx.navigateTo({ url: '/pages/customer-detail/customer-detail?id=' + e.currentTarget.dataset.id });
  },

  onAdd() {
    wx.navigateTo({ url: '/pages/customer-edit/customer-edit' });
  },

  // 从编辑页返回后刷新列表
  onShow() {
    if (this.data.list.length >= 0 && this._loaded) this.loadData(true);
    this._loaded = true;
  },
});
