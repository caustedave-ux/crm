const api = require('../../utils/api');

Page({
  data: {
    list: [],
    loading: false,
    page: 1,
    hasMore: true,
    kw: '',
    // 顶部目录
    categories: [],
    category: 0,
    catFallback: false,
    catEditShow: false,
    catEditId: null, // null = 新增目录，非 null = 给该 id 改名
    catEditName: '',
  },

  onLoad() {
    this._firstShow = true;
    this.loadCategories();
    this.loadData(true);
  },

  // 从新增/编辑/详情页返回后刷新列表（删除后必须刷新）
  onShow() {
    if (this._firstShow) { this._firstShow = false; return; }
    this.setData({ page: 1, hasMore: true, list: [] });
    this.loadData(true);
  },

  onPullDownRefresh() { this.loadData(true, () => wx.stopPullDownRefresh()); },
  onReachBottom() {
    if (this.data.hasMore && !this.data.loading) {
      this.setData({ page: this.data.page + 1 });
      this.loadData(false);
    }
  },

  onSearchInput(e) { this.setData({ kw: e.detail.value }); },
  onSearchConfirm() { this.setData({ page: 1, hasMore: true }); this.loadData(true); },

  async loadCategories() {
    try {
      const res = await api.listCategories();
      this.setData({ categories: res.list || [], catFallback: !!res.fallback });
    } catch (err) {
      console.error('[products.categories]', err);
    }
  },

  onCategoryTap(e) {
    const id = Number(e.currentTarget.dataset.id) || 0;
    if (id === this.data.category) return;
    this.setData({ category: id, page: 1, hasMore: true, list: [] });
    this.loadData(true);
  },

  async loadData(reset, done) {
    if (this.data.loading) return;
    this.setData({ loading: true });
    try {
      const res = await api.listProducts({
        kw: this.data.kw, page: this.data.page, category: this.data.category,
      });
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

  // ---------------- 目录编辑 ----------------
  onCatManage() {
    this.setData({ catEditShow: true, catEditId: null, catEditName: '' });
  },
  onCatClose() { this.setData({ catEditShow: false }); },
  noop() {},
  onCatEditInput(e) { this.setData({ catEditName: e.detail.value }); },
  onCatPick(e) {
    const id = Number(e.currentTarget.dataset.id);
    const c = this.data.categories.filter((x) => x.id === id)[0];
    this.setData({ catEditId: id, catEditName: c ? c.name : '' });
  },
  onCatCancel() { this.setData({ catEditId: null, catEditName: '' }); },

  async onCatSave() {
    const name = String(this.data.catEditName || '').trim();
    if (!name) {
      wx.showToast({ title: '请输入目录名称', icon: 'none' });
      return;
    }
    try {
      await api.saveCategory({ id: this.data.catEditId || 0, name });
      wx.showToast({ title: this.data.catEditId ? '已改名' : '已新增', icon: 'success' });
      this.setData({ catEditId: null, catEditName: '' });
      await this.loadCategories();
    } catch (err) {
      wx.showToast({ title: err.message || '保存失败', icon: 'none' });
    }
  },

  async onCatDelete(e) {
    const id = Number(e.currentTarget.dataset.id);
    const c = this.data.categories.filter((x) => x.id === id)[0];
    const ok = await new Promise((resolve) => wx.showModal({
      title: '删除目录',
      content: '确定删除「' + (c ? c.name : '该目录') + '」？该目录下的产品会变为未分类。',
      success: (r) => resolve(!!r.confirm),
      fail: () => resolve(false),
    }));
    if (!ok) return;
    try {
      await api.deleteCategory(id);
      if (this.data.category === id) {
        this.setData({ category: 0, page: 1, hasMore: true });
        this.loadData(true);
      }
      await this.loadCategories();
      wx.showToast({ title: '已删除', icon: 'success' });
    } catch (err) {
      wx.showToast({ title: err.message || '删除失败', icon: 'none' });
    }
  },

  // 从编辑页返回后刷新列表与目录
  onShow() {
    if (this._loaded) {
      this.loadCategories();
      this.loadData(true);
    }
    this._loaded = true;
  },
});
