const api = require('../../utils/api');

function today() {
  const d = new Date();
  const p = (n) => (n < 10 ? '0' + n : '' + n);
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

Page({
  data: {
    id: null,
    isEdit: false,
    loading: false,
    saving: false,
    form: {
      doc_no: '', doc_type: 'quotation', title: '', status: '草稿',
      customer_id: 0, customerName: '', currency: 'USD', issue_date: '',
      total_amount: '',
    },
    // 单据类型：报价单 / 形式发票 / 物流单
    typeKeys: ['quotation', 'pi', 'logistics'],
    typeLabels: ['报价单', '形式发票', '物流单'],
    typeIndex: 0,
    // 状态（对齐主系统与订单分组）
    statusOptions: ['草稿', '已发送', '已确认', '执行中', '已完成', '已作废'],
    statusIndex: 0,
    // 币种
    currencyOptions: ['USD', 'EUR', 'CNY', 'GBP', 'JPY'],
    currencyIndex: 0,
    // 单据图片（选图即上传云存储，保存单据时写入 fields）
    imageList: [],      // 云存储 fileID 数组
    displayImages: [],  // 换链后的显示地址
    uploading: false,
    // 客户搜索弹层
    customerShow: false,
    customerKw: '',
    customerList: [],
    customerLoading: false,
  },

  async onLoad(options) {
    const id = options.id ? Number(options.id) : null;
    if (id) {
      this.setData({ id, isEdit: true });
      wx.setNavigationBarTitle({ title: '编辑单据' });
      await this.loadDocument(id);
    } else {
      const form = this.data.form;
      form.issue_date = today();
      this.setData({ form });
      wx.setNavigationBarTitle({ title: '新增单据' });
    }
  },

  async loadDocument(id) {
    this.setData({ loading: true });
    try {
      const res = await api.getDocument(id);
      const src = res.document || {};
      const form = Object.assign({}, this.data.form);
      Object.keys(form).forEach((k) => {
        form[k] = src[k] === undefined || src[k] === null ? form[k] : (k === 'customer_id' ? Number(src[k]) : String(src[k]));
      });
      form.customerName = src.company_name || '';
      // 图片：优先 images（JSON 数组），兼容历史单图 image
      let images = [];
      try { images = src.images ? JSON.parse(src.images) : []; } catch (e) { images = []; }
      if (!Array.isArray(images)) images = [];
      if (!images.length && src.image) images = [src.image];
      const urlMap = await api.resolveFileURLs(images);
      const displayImages = images.map((s) => urlMap[s] || s);
      const typeIndex = Math.max(0, this.data.typeKeys.indexOf(form.doc_type));
      const statusIndex = Math.max(0, this.data.statusOptions.indexOf(form.status));
      const currencyIndex = Math.max(0, this.data.currencyOptions.indexOf(form.currency));
      this.setData({
        form, typeIndex, statusIndex, currencyIndex,
        imageList: images, displayImages, loading: false,
      });
    } catch (err) {
      console.error('[document-edit.load]', err);
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    }
  },

  // ---------------- 表单输入 ----------------
  onFieldInput(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ ['form.' + key]: e.detail.value });
  },
  onTypeChange(e) { this.setData({ typeIndex: Number(e.detail.value) || 0 }); },
  onStatusChange(e) { this.setData({ statusIndex: Number(e.detail.value) || 0 }); },
  onCurrencyChange(e) { this.setData({ currencyIndex: Number(e.detail.value) || 0 }); },

  // ---------------- 单据图片 ----------------
  async onChooseImage() {
    if (this.data.uploading) return;
    try {
      const choose = await wx.chooseMedia({
        count: 9 - this.data.imageList.length,
        mediaType: ['image'],
        sizeType: ['compressed'],
      });
      const paths = (choose.tempFiles || []).map((f) => f.tempFilePath);
      if (!paths.length) return;
      this.setData({ uploading: true });
      wx.showLoading({ title: '上传中...' });
      const uploaded = [];
      for (let i = 0; i < paths.length; i++) {
        uploaded.push(await api.uploadImage(paths[i], 'document-images'));
      }
      wx.hideLoading();
      this.setData({ uploading: false });
      // 立即换链用于预览；MOCK 模式下 uploadImage 返回本地路径，换链会原样返回
      const urlMap = await api.resolveFileURLs(uploaded);
      const display = uploaded.map((s) => urlMap[s] || s);
      this.setData({
        imageList: this.data.imageList.concat(uploaded),
        displayImages: this.data.displayImages.concat(display),
      });
    } catch (err) {
      wx.hideLoading();
      this.setData({ uploading: false });
      console.error('[document-edit.upload]', err);
      wx.showToast({ title: err.message || '上传失败', icon: 'none' });
    }
  },
  onRemoveImage(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const imageList = this.data.imageList.slice();
    const displayImages = this.data.displayImages.slice();
    imageList.splice(idx, 1);
    displayImages.splice(idx, 1);
    this.setData({ imageList, displayImages });
  },
  onPreviewImage(e) {
    wx.previewImage({ current: e.currentTarget.dataset.src, urls: this.data.displayImages });
  },

  // ---------------- 客户搜索选择 ----------------
  openCustomer() {
    this.setData({ customerShow: true, customerKw: '', customerList: [] });
    this.searchCustomers();
  },
  closeCustomer() { this.setData({ customerShow: false }); },
  noop() {}, // 弹层内部点击不冒泡关闭
  onCustomerKw(e) { this.setData({ customerKw: e.detail.value }); },
  onCustomerSearch() { this.searchCustomers(); },
  async searchCustomers() {
    if (this.data.customerLoading) return;
    this.setData({ customerLoading: true });
    try {
      const res = await api.listCustomers({ kw: this.data.customerKw, page: 1 });
      this.setData({ customerList: res.list || [], customerLoading: false });
    } catch (err) {
      console.error('[document-edit.customerSearch]', err);
      this.setData({ customerLoading: false });
      wx.showToast({ title: err.message || '搜索失败', icon: 'none' });
    }
  },
  onCustomerPick(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const c = this.data.customerList[idx];
    if (!c) return;
    this.setData({
      'form.customer_id': Number(c.id),
      'form.customerName': c.company_name || '',
      customerShow: false,
    });
  },
  clearCustomer() {
    this.setData({ 'form.customer_id': 0, 'form.customerName': '' });
  },

  // ---------------- 保存 ----------------
  async onSave() {
    const d = Object.assign({}, this.data.form);
    if (!String(d.title || '').trim()) {
      wx.showToast({ title: '请填写单据标题', icon: 'none' });
      return;
    }
    if (!Number(d.customer_id)) {
      wx.showToast({ title: '请选择绑定客户', icon: 'none' });
      return;
    }
    if (this.data.saving) return;
    this.setData({ saving: true });
    try {
      d.doc_type = this.data.typeKeys[this.data.typeIndex] || 'quotation';
      d.status = this.data.statusOptions[this.data.statusIndex] || '草稿';
      d.currency = this.data.currencyOptions[this.data.currencyIndex] || 'USD';
      d.total_amount = Number(d.total_amount) || 0;
      d.images = this.data.imageList;
      if (this.data.id) d.id = this.data.id;
      const res = await api.saveDocument(d);
      wx.showToast({ title: res.updated ? '已保存' : '已新增', icon: 'success' });
      setTimeout(() => {
        if (this.data.isEdit) {
          wx.navigateBack();
        } else {
          wx.redirectTo({ url: '/pages/document-detail/document-detail?id=' + res.id });
        }
      }, 600);
    } catch (err) {
      console.error('[document-edit.save]', err);
      this.setData({ saving: false });
      wx.showToast({ title: err.message || '保存失败', icon: 'none' });
    }
  },
});
