const api = require('../../utils/api');

// 文本字段
const TEXT_KEYS = ['name', 'name_en', 'model', 'hs_code', 'unit', 'currency', 'origin',
  'color', 'notes', 'material', 'finish', 'specs', 'status'];
// 数字字段
const NUM_KEYS = ['price', 'cost_price', 'stock', 'stock_alert', 'pcs_per_ctn',
  'volume', 'weight', 'ctn_count', 'moq'];

function blankForm() {
  const f = {};
  TEXT_KEYS.forEach((k) => { f[k] = ''; });
  NUM_KEYS.forEach((k) => { f[k] = ''; });
  f.images = '';
  f.image = '';
  f.currency = 'USD';
  f.unit = f.unit || '';
  return f;
}

Page({
  data: {
    id: null,
    isEdit: false,
    loading: false,
    saving: false,
    uploading: false,
    form: blankForm(),
    imageList: [], // 图片 fileID（保存用，数据库只存这个）
    displayList: [], // 换链后的 https 链接（仅用于 <image> 显示）
    categoryId: 0,
    categoryIds: [0],
    categoryNames: ['未分类'],
    categoryIndex: 0,
  },

  onLoad(options) {
    this.loadCategories();
    const id = options.id ? Number(options.id) : null;
    if (id) {
      this.setData({ id, isEdit: true });
      wx.setNavigationBarTitle({ title: '编辑产品' });
      this.loadProduct(id);
    } else {
      wx.setNavigationBarTitle({ title: '新增产品' });
    }
  },

  async loadCategories() {
    try {
      const res = await api.listCategories();
      const ids = [0].concat((res.list || []).map((c) => Number(c.id)));
      const names = ['未分类'].concat((res.list || []).map((c) => c.name));
      this.setData({ categoryIds: ids, categoryNames: names });
      this.syncCategoryIndex();
    } catch (err) {
      console.error('[product-edit.categories]', err);
    }
  },

  // 目录列表与产品数据可能先后到达，两边都调用一次保证选中项正确
  syncCategoryIndex() {
    const idx = this.data.categoryIds.indexOf(this.data.categoryId);
    this.setData({ categoryIndex: idx >= 0 ? idx : 0 });
  },

  onCategoryChange(e) {
    const idx = Number(e.detail.value) || 0;
    this.setData({ categoryIndex: idx, categoryId: this.data.categoryIds[idx] || 0 });
  },

  async loadProduct(id) {
    this.setData({ loading: true });
    try {
      const p = await api.getProduct(id);
      const form = blankForm();
      TEXT_KEYS.forEach((k) => { form[k] = p[k] === undefined || p[k] === null ? '' : String(p[k]); });
      NUM_KEYS.forEach((k) => { form[k] = p[k] === undefined || p[k] === null ? '' : String(p[k]); });
      form.images = p.images || '';
      form.image = p.image || '';
      let imageList = [];
      try { imageList = form.images ? JSON.parse(form.images) : []; } catch (e) { imageList = []; }
      if (!Array.isArray(imageList)) imageList = [];
      // 兼容主系统单图字段 image
      if (imageList.length === 0 && form.image) imageList = [form.image];
      this.setData({ form, imageList, categoryId: Number(p.category_id) || 0, loading: false });
      this.syncCategoryIndex();
      this.syncDisplayImages();
    } catch (err) {
      console.error('[product-edit]', err);
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    }
  },

  onInput(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ ['form.' + key]: e.detail.value });
  },

  // 选择并上传图片到云存储
  async onChooseImage() {
    if (this.data.uploading) return;
    try {
      const chooseRes = await wx.chooseMedia({ count: 9 - this.data.imageList.length, mediaType: ['image'], sizeType: ['compressed'] });
      const files = chooseRes.tempFiles || [];
      if (!files.length) return;
      this.setData({ uploading: true });
      wx.showLoading({ title: '上传中...' });
      const list = this.data.imageList.slice();
      for (const f of files) {
        const fileID = await api.uploadImage(f.tempFilePath);
        list.push(fileID);
      }
      this.setData({ imageList: list, uploading: false });
      wx.hideLoading();
      this.syncDisplayImages();
    } catch (err) {
      console.error('[product-edit.upload]', err);
      this.setData({ uploading: false });
      wx.hideLoading();
      wx.showToast({ title: err.message || '图片上传失败', icon: 'none' });
    }
  },

  onRemoveImage(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const list = this.data.imageList.slice();
    list.splice(idx, 1);
    this.setData({ imageList: list });
    this.syncDisplayImages();
  },

  // 显示前把 cloud:// 换成 https；imageList 始终保持 fileID 不被污染
  async syncDisplayImages() {
    const map = await api.resolveFileURLs(this.data.imageList);
    this.setData({ displayList: this.data.imageList.map((s) => map[s] || s) });
  },

  async onSave() {
    const d = Object.assign({}, this.data.form);
    if (!String(d.name || '').trim()) {
      wx.showToast({ title: '请填写产品名称', icon: 'none' });
      return;
    }
    if (this.data.saving) return;
    this.setData({ saving: true });
    try {
      // 数字字段转数值，空按 0
      NUM_KEYS.forEach((k) => { d[k] = Number(d[k]) || 0; });
      // 图片：images 存 JSON 数组字符串，image 存首图（兼容主系统）
      d.images = JSON.stringify(this.data.imageList);
      d.image = this.data.imageList[0] || '';
      d.category_id = this.data.categoryId || 0; // 目录分类（对齐主系统 products.category_id）
      if (this.data.id) d.id = this.data.id;
      const res = await api.saveProduct(d);
      wx.showToast({ title: res.updated ? '已保存' : '已新增', icon: 'success' });
      setTimeout(() => {
        if (this.data.isEdit) {
          wx.navigateBack();
        } else {
          wx.redirectTo({ url: '/pages/product-detail/product-detail?id=' + res.id });
        }
      }, 600);
    } catch (err) {
      console.error('[product-edit.save]', err);
      this.setData({ saving: false });
      wx.showToast({ title: err.message || '保存失败', icon: 'none' });
    }
  },
});
