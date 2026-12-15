const api = require('../../utils/api');

Page({
  data: {
    loading: true,
    document: null,
    items: [],
    amountText: '',
  },

  onLoad(options) {
    this.loadData(options.id);
  },

  async loadData(id) {
    this.setData({ loading: true });
    try {
      const res = await api.getDocument(id);
      res.document.typeName = api.docTypeName(res.document.doc_type);
      this.setData({
        document: res.document,
        items: res.items,
        amountText: api.money(res.document.total_amount, res.document.currency),
        loading: false,
      });
    } catch (err) {
      console.error('[document-detail]', err);
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    }
  },
});
