const api = require('../../utils/api');

Page({
  data: {
    list: [],
    loading: false,
    page: 1,
    hasMore: true,
    kw: '',
    type: '',
    typeList: [
      { key: '', name: '全部' },
      { key: 'quotation', name: '报价单' },
      { key: 'pi', name: '形式发票' },
      { key: 'so', name: '销售合同' },
      { key: 'ci', name: '商业发票' },
      { key: 'pl', name: '装箱单' },
    ],
  },

  onLoad() {
    this._firstShow = true;
    this.loadData(true);
  },

  // 从单据详情删除后返回时刷新列表（首次 onLoad 已加载，跳过）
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
  onTypeTap(e) {
    this.setData({ type: e.currentTarget.dataset.key, page: 1, hasMore: true });
    this.loadData(true);
  },

  async loadData(reset, done) {
    if (this.data.loading) return;
    this.setData({ loading: true });
    try {
      const res = await api.listDocuments({ kw: this.data.kw, type: this.data.type, page: this.data.page });
      const list = (reset ? res.list : this.data.list.concat(res.list)).map((d) => {
        d.typeName = api.docTypeName(d.doc_type);
        d.amountText = api.money(d.total_amount, d.currency);
        return d;
      });
      this.setData({ list, hasMore: list.length < res.total, loading: false });
    } catch (err) {
      console.error('[documents]', err);
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    } finally {
      if (done) done();
    }
  },

  onItemTap(e) {
    wx.navigateTo({ url: '/pages/document-detail/document-detail?id=' + e.currentTarget.dataset.id });
  },

  onAdd() {
    wx.navigateTo({ url: '/pages/document-edit/document-edit' });
  },
});
