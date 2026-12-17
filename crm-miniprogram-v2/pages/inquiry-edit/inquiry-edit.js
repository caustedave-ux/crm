const api = require('../../utils/api');

function blankItem() {
  return { name: '', model: '', spec: '', qty: '', unit: '件', price: '' };
}
function blankForm() {
  return {
    factory: '', contact: '', export_country: '', currency: 'USD',
    lead_time: '', status: 'draft', remark: '',
  };
}

Page({
  data: {
    id: null,
    isEdit: false,
    loading: false,
    saving: false,
    form: blankForm(),
    items: [blankItem()],
    // 品类（复用产品目录）
    categoryIds: [0],
    categoryNames: ['未分类'],
    categoryIndex: 0,
    // 出口国家
    countryValues: [''],
    countryLabels: ['未填写'],
    countryIndex: 0,
    // 状态
    statusKeys: ['draft', 'sent', 'quoted', 'closed'],
    statusLabels: ['草稿', '已发出', '已报价', '已关闭'],
    statusIndex: 0,
    // 询价单图片（选图即上传云存储，保存询价单时写入 fields）
    imageList: [],      // 云存储 fileID 数组
    displayImages: [],  // 换链后的显示地址
    uploading: false,
  },

  async onLoad(options) {
    const id = options.id ? Number(options.id) : null;
    if (id) {
      this.setData({ id, isEdit: true });
      wx.setNavigationBarTitle({ title: '编辑询价单' });
    } else {
      wx.setNavigationBarTitle({ title: '新增询价单' });
    }
    await this.loadOptions(); // 目录/国家先加载，保证编辑时选中项正确
    if (id) this.loadInquiry(id);
  },

  async loadOptions() {
    try {
      const [catRes, countryRes] = await Promise.all([
        api.listCategories(), api.listCountries(),
      ]);
      const cats = catRes.list || [];
      const countries = countryRes.list || [];
      this.setData({
        categoryIds: [0].concat(cats.map((c) => Number(c.id))),
        categoryNames: ['未分类'].concat(cats.map((c) => c.name)),
        countryValues: [''].concat(countries),
        countryLabels: ['未填写'].concat(countries),
      });
    } catch (err) {
      console.error('[inquiry-edit.options]', err);
    }
  },

  async loadInquiry(id) {
    this.setData({ loading: true });
    try {
      const q = await api.getInquiry(id);
      const form = blankForm();
      Object.keys(form).forEach((k) => { form[k] = q[k] === undefined || q[k] === null ? '' : String(q[k]); });
      form.currency = form.currency || 'USD';
      form.status = form.status || 'draft';
      const items = (q.items && q.items.length) ? q.items.map((it) => ({
        name: it.name || '', model: it.model || '', spec: it.spec || '',
        qty: it.qty === undefined || it.qty === null ? '' : String(it.qty),
        unit: it.unit || '件',
        price: it.price === undefined || it.price === null ? '' : String(it.price),
      })) : [blankItem()];
      // 图片：优先 images（JSON 数组），兼容历史单图 image
      let images = [];
      try { images = q.images ? (typeof q.images === 'string' ? JSON.parse(q.images) : q.images) : []; } catch (e) { images = []; }
      if (!Array.isArray(images)) images = [];
      if (!images.length && q.image) images = [q.image];
      const urlMap = await api.resolveFileURLs(images);
      const displayImages = images.map((s) => urlMap[s] || s);
      this.setData({ form, items, imageList: images, displayImages, loading: false });
      this.syncPickers(q);
    } catch (err) {
      console.error('[inquiry-edit.load]', err);
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    }
  },

  syncPickers(q) {
    const catIdx = this.data.categoryIds.indexOf(Number(q.category_id) || 0);
    const countryIdx = this.data.countryValues.indexOf(String(q.export_country || ''));
    const statusIdx = this.data.statusKeys.indexOf(String(q.status || 'draft'));
    this.setData({
      categoryIndex: catIdx >= 0 ? catIdx : 0,
      countryIndex: countryIdx >= 0 ? countryIdx : 0,
      statusIndex: statusIdx >= 0 ? statusIdx : 0,
    });
  },

  onInput(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ ['form.' + key]: e.detail.value });
  },

  onCategoryChange(e) { this.setData({ categoryIndex: Number(e.detail.value) || 0 }); },
  onStatusChange(e) { this.setData({ statusIndex: Number(e.detail.value) || 0 }); },
  // 出口国家改为手动输入；此处仅作「已有国家」快捷填充，选中即回填输入框
  onCountryQuickPick(e) {
    const idx = Number(e.detail.value) || 0;
    this.setData({
      countryIndex: idx,
      'form.export_country': this.data.countryValues[idx] || '',
    });
  },

  // 明细行编辑
  onItemInput(e) {
    const { index, key } = e.currentTarget.dataset;
    this.setData({ ['items[' + index + '].' + key]: e.detail.value });
  },
  onItemAdd() {
    this.setData({ items: this.data.items.concat([blankItem()]) });
  },
  onItemRemove(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const items = this.data.items.slice();
    if (items.length === 1) {
      wx.showToast({ title: '至少保留一条产品', icon: 'none' });
      return;
    }
    items.splice(idx, 1);
    this.setData({ items });
  },

  // ---------------- 询价单图片 ----------------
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
        uploaded.push(await api.uploadImage(paths[i], 'inquiry-images'));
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
      console.error('[inquiry-edit.upload]', err);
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

  async onSave() {
    const d = Object.assign({}, this.data.form);
    if (!String(d.factory || '').trim()) {
      wx.showToast({ title: '请填写工厂名称', icon: 'none' });
      return;
    }
    // 明细：至少一条有产品名或型号，数字字段转数值
    const items = this.data.items.map((it) => ({
      name: String(it.name || '').trim(),
      model: String(it.model || '').trim(),
      spec: String(it.spec || '').trim(),
      qty: Number(it.qty) || 0,
      unit: String(it.unit || '').trim(),
      price: Number(it.price) || 0,
    })).filter((it) => it.name || it.model);
    if (!items.length) {
      wx.showToast({ title: '请至少填写一条询价产品', icon: 'none' });
      return;
    }
    if (this.data.saving) return;
    this.setData({ saving: true });
    try {
      d.items = items;
      d.category_id = this.data.categoryIds[this.data.categoryIndex] || 0;
      // 出口国家支持手动填写：直接用输入框的值，不再被 picker 选项覆盖
      d.export_country = String(d.export_country || '').trim();
      d.status = this.data.statusKeys[this.data.statusIndex] || 'draft';
      d.images = this.data.imageList;
      if (this.data.id) d.id = this.data.id;
      const res = await api.saveInquiry(d);
      wx.showToast({ title: res.updated ? '已保存' : '已新增', icon: 'success' });
      setTimeout(() => {
        if (this.data.isEdit) {
          wx.navigateBack();
        } else {
          wx.redirectTo({ url: '/pages/inquiry-detail/inquiry-detail?id=' + res.id });
        }
      }, 600);
    } catch (err) {
      console.error('[inquiry-edit.save]', err);
      this.setData({ saving: false });
      wx.showToast({ title: err.message || '保存失败', icon: 'none' });
    }
  },
});
