const api = require('../../utils/api');

Page({
  data: {
    loading: true,
    overview: null,
    statsCards: [],
    mockMode: false,
  },

  onLoad() {
    const app = getApp();
    this.setData({ mockMode: !!(app.globalData && app.globalData.mockMode) });
    this.loadData();
  },

  onShow() {
    // 轻量刷新：仅在首次或下拉时全量加载，避免 onShow 高频请求（E-07）
  },

  onPullDownRefresh() {
    this.loadData(() => wx.stopPullDownRefresh());
  },

  async loadData(done) {
    this.setData({ loading: true });
    try {
      const ov = await api.getOverview();
      const s = ov.stats;
      const statsCards = [
        { label: '客户总数', value: s.totalCustomers, color: '#2f6bff', url: '/pages/customers/customers' },
        { label: '本月新增', value: s.newCustomersMonth, color: '#16a34a', url: '/pages/customers/customers' },
        { label: '本月单据', value: s.docMonth, color: '#f59e0b', url: '/pages/documents/documents' },
        { label: '低库存预警', value: s.lowStock, color: '#ef4444', url: '/pages/products/products' },
      ];
      ov.amountText = api.money(ov.stats.docMonthAmount, 'USD');
      this.setData({ overview: ov, statsCards, loading: false });
    } catch (err) {
      console.error('[dashboard]', err);
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    } finally {
      if (done) done();
    }
  },

  onCardTap(e) {
    wx.switchTab({ url: e.currentTarget.dataset.url });
  },

  onCustomerTap(e) {
    wx.navigateTo({ url: '/pages/customer-detail/customer-detail?id=' + e.currentTarget.dataset.id });
  },

  onDocTap(e) {
    wx.navigateTo({ url: '/pages/document-detail/document-detail?id=' + e.currentTarget.dataset.id });
  },

  goDocuments() { wx.switchTab({ url: '/pages/documents/documents' }); },

  // 询价管理是独立页面（非 tabBar），用 navigateTo
  goInquiries() { wx.navigateTo({ url: '/pages/inquiries/inquiries' }); },
});
