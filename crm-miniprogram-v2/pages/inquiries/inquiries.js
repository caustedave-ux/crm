const api = require('../../utils/api');

Page({
  data: {
    list: [],
    loading: false,
    page: 1,
    hasMore: true,
    kw: '',
    // 品类标签（复用产品目录）
    categories: [],
    category: 0,
    // 出口国家标签：labels 用于 picker 显示，values 是实际筛选值（第一项为"全部"）
    countryLabels: ['全部国家'],
    countryValues: [''],
    countryIndex: 0,
    country: '',
  },

  onLoad() {
    this._loaded = false;
    this.loadFilters();
  },

  onShow() {
    // 从新增/编辑/详情返回后刷新列表（E-07：仅返回时刷新，不做高频轮询）
    if (this._loaded) this.loadData(true);
    this._loaded = true;
  },

  onPullDownRefresh() { this.loadData(true, () => wx.stopPullDownRefresh()); },
  onReachBottom() {
    if (this.data.hasMore && !this.data.loading) {
      this.setData({ page: this.data.page + 1 });
      this.loadData(false);
    }
  },

  async loadFilters() {
    try {
      const [catRes, countryRes] = await Promise.all([
        api.listCategories(), api.listCountries(),
      ]);
      const cList = countryRes.list || [];
      this.setData({
        categories: catRes.list || [],
        countryLabels: ['全部国家'].concat(cList),
        countryValues: [''].concat(cList),
      });
      this.loadData(true);
    } catch (err) {
      console.error('[inquiries.filters]', err);
      // 筛选加载失败仍尝试加载列表
      this.loadData(true);
    }
  },

  onSearchInput(e) { this.setData({ kw: e.detail.value }); },
  onSearchConfirm() { this.loadData(true); },

  onCategoryTap(e) {
    const id = Number(e.currentTarget.dataset.id) || 0;
    if (id === this.data.category) return;
    this.setData({ category: id });
    this.loadData(true);
  },

  onCountryChange(e) {
    const idx = Number(e.detail.value) || 0;
    this.setData({ countryIndex: idx, country: this.data.countryValues[idx] || '' });
    this.loadData(true);
  },

  async loadData(reset, done) {
    if (this.data.loading) return;
    this.setData({ loading: true });
    try {
      const res = await api.listInquiries({
        kw: this.data.kw,
        page: this.data.page,
        category: this.data.category,
        country: this.data.country,
      });
      const catMap = {};
      (this.data.categories || []).forEach((c) => { catMap[Number(c.id)] = c.name; });
      const decorate = (q) => Object.assign(q, {
        categoryName: catMap[Number(q.category_id)] || '未分类',
      });
      const list = (reset ? res.list : this.data.list.concat(res.list)).map(decorate);
      this.setData({ list, hasMore: list.length < res.total, loading: false });
    } catch (err) {
      console.error('[inquiries]', err);
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    } finally {
      if (done) done();
    }
  },

  onItemTap(e) {
    wx.navigateTo({ url: '/pages/inquiry-detail/inquiry-detail?id=' + e.currentTarget.dataset.id });
  },

  onAdd() {
    wx.navigateTo({ url: '/pages/inquiry-edit/inquiry-edit' });
  },
});
