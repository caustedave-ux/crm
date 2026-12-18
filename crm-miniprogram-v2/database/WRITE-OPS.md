# 写操作说明（客户/产品新增·编辑·删除·图片）

> 首期只读已升级为「可读写」。所有写操作**仍然经过 apiAuth 云函数白名单校验**，
> 客户端无权直写数据库（集合权限为「所有用户不可读写」），安全模型不变。

## 一、功能清单

| 页面 | 能力 | 入口 |
|---|---|---|
| 客户列表 | 新增客户 | 右下角「+」悬浮按钮 |
| 客户详情 | 编辑客户（含备注） | 头部「✎ 编辑客户」 |
| 客户详情 | 客户图片（上传/预览/删除，最多 9 张） | 图片卡片右上「＋ 上传」 |
| 客户详情 | 查看该客户订单（待确认/已确认/已送货三组） | 「订单」Tab（只读） |
| 产品列表 | 新增产品 | 右下角「+」悬浮按钮 |
| 产品详情 | 编辑产品（含图片/装箱数/体积/重量） | 头部「✎ 编辑产品」 |
| 产品详情 | 删除产品（二次确认，不可恢复） | 头部「删除产品」 |

## 二、云端必须做的一次性配置（重要）

### 1. 重新部署 apiAuth 云函数

云函数每新增 action 都**必须重新部署才生效**（历次：`saveCustomer`/`saveProduct` →
`listCategories`/`saveCategory`/`deleteCategory` → `deleteProduct`）：

> 微信开发者工具 → 左侧文件树 → 右键 `cloudfunctions/apiAuth` →「创建并部署：云端安装依赖」

⚠️ 不重新部署，点对应按钮会报 `未知操作：xxx`。**本次删除功能需再部署一次**，
否则点「删除产品」会报 `未知操作：deleteProduct`。

### 1.1 删除产品的行为边界

- 点击「删除产品」先弹 `wx.showModal` 二次确认，明确提示「删除后不可恢复」；确认后才调用云函数
- 云函数 `deleteProduct` 只按 `id` 删 `products` 记录，**不删除云存储里的图片**
  （避免不可逆误删，与主系统 `DELETE FROM products WHERE id=?` 行为一致）
- 不清理 `product_categories` 引用（分类与产品无强关联，删产品不影响目录）
- 返回 `removed` 条数；为 0 时前端提示「产品不存在或已删除」
- 删除成功后返回列表页，列表 `onShow` 自动刷新第一页

### 2. 云存储权限：默认即可，无需配置（2026-12-15 更正）

**这一步整个跳过即可，不要升级套餐。** 微信云开发云存储的默认权限就是
「所有用户可读，仅创建者可读写」，已完全满足本项目需求：

- `wx.cloud.uploadFile` 上传 → 创建者是本人，允许写 ✓
- 图片读取 → 走 `wx.cloud.downloadFile` 的 SDK 身份鉴权，**不要求公有读权限** ✓

> ⚠️ **`<image src="cloud://...">` 不能直接渲染**：开发者工具与真机都会把它当成相对路径
> 拼到页面路径后（`/__pageframe__/pages/xxx/cloud://...`），表现为「一直转圈」。
> 项目已在显示前统一把 fileID 换成本地临时路径或 https 链接，详见第四节。
> 因此**不需要**为了图片显示去升级套餐或改云存储权限——这一步整个跳过即可。

> 旧版本文档曾写「建议设为所有用户可读，仅创建者可写」，是多余的。新版控制台把该选项
> 归到「个人版」套餐权益：选中后弹升级提示，**点取消就无法保存**。遇到这个弹窗直接关掉，
> 保持云端默认权限，重新编译后直接测试上传即可。

数据库集合权限（6 个设为「所有用户不可读写」）与云存储权限是**两套独立配置**，互不影响；
前者已按 AUTH-SETUP.md 收紧，后者保持默认。

#### 若上传仍失败（不升级套餐的备选）

先记录 Console 报错，再选一条：

- **方案 A（推荐）**：改走云函数中转上传 —— `apiAuth` 用管理员权限 `cloud.uploadFile`，
  客户端不直传云存储。图片显示已由前端 `wx.cloud.downloadFile` 处理，此处只需改上传通道，需改代码，我来做。
- **方案 B**：若控制台能免费选「仅创建者及管理员可读写」，也可用，但官方明确该权限下
  文件 URL 不能在前端直接引用（403），需配套临时链接改造，且多人协作时他人看不到图片。

#### ⚠️ 关于「域名备案 / 自定义域名」（别被套餐页误导）

配置云存储权限时，控制台可能弹出「个人版 40,000 资源点」之类的套餐卡片，列有
「域名备案（需 6 个月有效期）」「绑定自定义域名」「云存储文件可公开访问」「QPS 最高 500」等条目。

**这些是该套餐支持的能力（权益清单），不是必须完成的配置步骤。当前功能一项都不需要，直接跳过即可：不需买域名、不需 ICP 备案、不需 SSL 证书。**

| 套餐条目 | 真实含义 | 本项目是否需要 |
|---|---|---|
| 域名备案（需 6 个月有效期） | 仅当要**绑定自定义域名对外提供网站/HTTP 服务**时才需要的可选能力；"6 个月有效期"指**云环境剩余有效期 > 6 个月**（腾讯云备案准入条件之一，另需开启云托管固定 IP），不是要等 6 个月 | ❌ 不需要 |
| 绑定自定义域名 | 把 `www.your-brand.com` 之类自有域名绑到静态托管/云函数/云托管，需先完成 ICP 备案 | ❌ 不需要 |
| 云存储文件可公开访问 | 生成对外 HTTP 链接，供**小程序外部**（浏览器、其他系统）访问文件 | ❌ 不需要 |
| QPS 最高 500 / 官网工单支持 | 套餐配额与售后权益 | 无需操作 |

原因：图片走 `wx.cloud.uploadFile` 上传到云存储后返回 `cloud://` 开头的 `fileID`，
小程序内 `<image src="{{fileID}}">` 会自行解析并走**平台默认域名**加载，
自定义域名和备案只影响"从外部浏览器直接访问文件"的场景。当前是小程序内部自用 + 白名单入口，用不上。

> 简言之：**只要不打算让外部系统通过自有域名访问这些资源，就永远不用碰域名备案。**

### 3. 索引（可选，数据量大时）

见 `database/README.md` 第二节。写操作按 `id` 定位，`id` 索引建议加上。

## 三、字段映射（与主系统对齐）

「货号」= 主系统的 `model` 字段，不另建。完整字段见 `database/README.md`。

新增/编辑时：
- **id 分配**：云函数取集合当前最大 `id` +1（客户从 1001 起，产品从 2001 起），与主系统业务主键格式一致
- **字段白名单**：云函数只写白名单内字段，忽略其他字段，防止越权篡改
- **时间**：新增写 `created_at` + `updated_at`，编辑只更新 `updated_at`
- **数字字段**：空值按 0 处理

## 四、图片机制

- 图片经 `wx.cloud.uploadFile` 上传到云存储，返回 `fileID`
- `products.images` 存 `fileID` 的 **JSON 数组字符串**
- `products.image` 存首图 `fileID`（兼容主系统单图字段）
- 详情页支持多图预览；编辑页可增删图片（最多 9 张）

### 显示前必须换链（2026-12-15 修复「真机一直转圈」）

数据库**始终只存 `cloud://` fileID**，渲染前由 `utils/api.js` 的 `resolveFileURLs()` 批量调用
`wx.cloud.getTempFileURL` 换成 https 临时链接，仅用于本次显示、**不回写数据库**：

| 位置 | 换链后用途 |
|---|---|
| `listProducts` → `thumb` | 列表页货号旁缩略图 |
| `product-detail.js` → `images` | 详情页图片条 + `wx.previewImage` |
| `product-edit.js` → `displayList` | 编辑页图片预览（另存 `imageList` 为原始 fileID，保存时用） |

细节：只处理 `cloud://` 开头的值（已是 https / 本地临时路径原样保留）、按官方限制每批最多 50 个，
同一 fileID 在本次启动内缓存，不重复下载。

**三层兜底**（2026-12-15 最终版，适配云存储非公有读的场景）：

| 顺序 | 方案 | 适用 |
|---|---|---|
| ① 首选 | `wx.cloud.downloadFile({fileID})` → `tempFilePath` 本地临时路径 | 走 SDK 当前用户身份鉴权，**私有权限也能读**；绕开公有读直链 403、downloadFile 合法域名校验、套餐升级 |
| ② 次选 | `wx.cloud.getTempFileURL` 换临时链接 | 下载失败时；公有读链接不过期、私有读带签名约 10 分钟 |
| ③ 末选 | 官方「全读直接转换」拼公有读直链 `https://<bucket>.tcb.qcloud.la/<path>` | 文件确为「所有用户可读」时；兼容 `env.bucket/path` 与 `bucket/path` 两种格式 |

> 为什么不用公有读直链当首选：本项目云存储权限受套餐限制（选「所有用户可读」会弹升级、点取消无法保存），
> 实际文件很可能是私有读，直链返回 403 → 渲染层报 `Failed to load image https://636c-...tcb.qcloud.la/...`，
> 表现同样是转圈。`downloadFile` 不依赖这项权限。

> Console 报 `Failed to load image .../__pageframe__/pages/xxx/cloud://...` 即换链完全未生效：
> 多半是**没重新编译、跑的还是旧包**（自动热重载不保证重载 JS 逻辑）。
> 若报的是 `https://...tcb.qcloud.la/...`，说明换链已生效但文件非公有读 → 应由 `downloadFile` 接手。

> 若换链后仍转圈，检查云开发控制台 → 存储 → 权限是否为「所有用户可读…」；
> 官方提示刚调整权限需等 3–5 分钟 CDN 全网生效。

> 注意：主系统 SQLite 的图片字段 `image` 一般存 URL 或路径，与云存储 `fileID` 格式不同。
> 小程序只显示自己上传的云存储图片；主系统原有图片不会自动显示在小程序里（按项目约定图片不同步）。

## 五、MOCK 模式

`USE_MOCK=true` 时，写操作写入内存数组，**刷新页面后失效**，仅用于本地验证表单交互，不影响真实数据。

## 六、安全重申

- 🔴 写操作同样要过白名单：不在 whitelist 的用户连保存按钮都点不动（数据请求会被云函数拒绝并跳「访问受限」页）
- 🔴 不发布上线、不外发预览二维码、真实数据不进公开仓库——红线不变

## 七、产品目录（顶部可编辑）与货号旁图片（2026-12-15）

### 功能
| 位置 | 能力 |
|---|---|
| 产品列表页**最上方** | 横向滚动目录栏（「全部」+ 各目录），点击按目录筛选产品 |
| 目录栏右侧「管理」 | 弹层内可**新增 / 改名 / 删除**目录 |
| 产品卡片 | 货号那行左侧显示**首图缩略图**，无图显示占位 |
| 产品新增/编辑页 | 「目录分类」picker，保存写入 `category_id` |

字段对齐主系统：`product_categories` 表（`id`/`name`/`parent_id`/`sort_order`）与 `products.category_id`。
目录 CRUD 同样经 `apiAuth` 白名单校验，客户端不直连数据库。

### 云端一次性配置（要能"编辑目录"才需要做）
1. 云开发控制台 → 数据库 → 新建集合 **`product_categories`**
2. 该集合权限设为「**所有用户不可读写**」（与其余集合一致）
3. **重新部署 apiAuth**：新增 `listCategories` / `saveCategory` / `deleteCategory` 三个 action，且 `listProducts` 支持 `category` 筛选、`saveProduct` 白名单加入 `category_id`。不重部署点目录管理会报「未知操作」。

> **降级设计**：未建集合时 `listCategories` 会返回内置 7 项默认目录（对齐主系统初始数据：锁体/把手/锁芯/合页/智能锁/门吸/其他），
> 产品页顶部照常显示目录、可点选筛选；仅「新增/改名/删除」因无处持久化会失败，弹层内会给出提示。

### 数据现状（重要）
- 主系统 273 个产品的 `category_id` **全为 null**，云端导入时该字段未同步 → 现有产品都属「未分类」，按目录筛选时需在产品编辑页逐个指定目录分类。
- 导入工具按约定**不同步产品图片**，因此现有产品的缩略图显示占位；新上传图片（云存储 `fileID`）会正常显示。

### 目录管理与筛选逻辑
- 新增目录：`saveCategory` 取集合最大 `id` +1（从 1 起），写 `created_at`/`updated_at`
- 改名：按 `id` 更新 `name`、`sort_order`、`updated_at`
- 删除：删目录记录，并把 `products` 中 `category_id = 该id` 的记录批量改为 0（未分类），避免悬空引用
- 筛选：`listProducts` 用 `_.and()` 组合关键词条件与 `{ category_id: cat }`；`category=0` 表示全部

## 八、客户已定未出与剩余库存（2026-12-15）

### 概念与算法

- **总库存** = `products.stock`（现有库存字段，可在产品编辑页修改）
- **客户已定未出** = 该产品所有 `product_reservations.qty` 之和（手动维护，**客户名可编辑**）
- **剩余库存** = 总库存 − 已定未出；为负时标红并显示「已超卖」
- **低库存预警**改以**剩余库存**判断（`remaining <= stock_alert`），比原来按 `stock` 判断更贴合业务

> 主系统没有「客户已定未出」字段，只有从销售单据按 `document_shipments.ship_date` 汇总未发货的逻辑
> （`src/views/pages_core.js`）。本功能是小程序侧**手动快速记账**，客户名为自由文本、不关联
> `customers` 集合，因此与电脑版数据互不干扰，也不会反向影响主系统库存。

### 页面

- **产品详情页**：库存区三栏（总库存 / 已定未出 / 剩余库存）+「客户已定未出」明细列表
  - 「+ 添加客户」→ 弹层填客户名 + 件数
  - 点某条明细 → 同一弹层**编辑客户名 / 件数**
  - 每条右侧「删除」→ 二次确认（用 `catchtap` 阻止冒泡到编辑）
  - 保存/删除后重新拉 `getProduct`，三栏数字立即刷新
- **产品列表页**：卡片显示「剩余 X」，超卖 / 低库存红色标记

### 云端一次性配置

1. 云开发控制台 → 数据库 → 新建集合 **`product_reservations`**，权限「**所有用户不可读写**」
2. **重新部署 apiAuth**：本次新增 `saveReservation` / `deleteReservation` 两个 action，
   且 `listProducts` / `getProduct` 改为附带 `reserved` / `remaining` / `reservations`。
   不重部署点「添加客户」会报 `未知操作：saveReservation`，列表也不会显示剩余库存。

> 降级：不建集合时 `reservationSummary` 返回空 → 已定未出 0、剩余 = 总库存，页面正常可用；
> 仅明细存不下来。与目录功能的降级策略一致。

### 行为边界

- 只记录件数与客户名，不自动关联单据、**不改 `products.stock`**、不做出货核销
- 删除产品**不会**级联删除该产品的已定未出明细（保守，避免误删）；成为孤儿记录后不影响任何页面显示，需要时可在控制台按 `product_id` 清理
- `reserved` / `remaining` 是查询时算出的字段，**不写回数据库**

## 九、客户图片与该客户订单（2026-12-16）

### 客户图片
- 存储：上传到云存储 `customer-images/` 目录（区别于产品的 `product-images/`），`images` 字段存 JSON 数组字符串（fileID），`image` 存首图兼容主系统
- 详情页可上传（最多 9 张）、点图预览、点角标 × 删除（二次确认）；删除只移出字段引用，**不清除云存储文件**
- 显示走统一换链链路 `api.resolveFileURLs`（downloadFile → getTempFileURL → 公有读直链），与产品图片一致，不需公有读权限、不需升级套餐
- ⚠️ **`saveCustomer` 按字段白名单 `str()` 覆盖写入，只传 `images` 会清空公司名等字段**——详情页保存图片时把完整客户字段一起带上（见 `customer-detail.js` 的 `saveImages()`）

### 客户订单三组
- 数据源：`getCustomer` 云函数新增查询 `documents` 集合（`customer_id = 本客户 id`，最多 100 条，按 id 倒序）
- 分组：`api.groupDocuments()` 按 `status` 归入三组，未知状态默认进「待确认」避免丢失：
  - 待确认：草稿 / 已发送 / 待付款 / 待确认
  - 已确认：已确认 / 执行中
  - 已送货：已完成 / 已送货 / 已发货
- 点订单跳单据详情（`document-detail`），**只读，不改动单据状态**
- 状态映射是按业务语义做的近似归类（主系统实际状态为草稿/已发送/已确认/已完成）；如需精确口径，改 `api.js` 的 `ORDER_STATUS_GROUPS` 即可

### 云端一次性配置
- 本次**无需新建集合**（复用 `customers` / `documents`），但改了云函数 `getCustomer` 与字段白名单 → **须重新部署 apiAuth**，否则客户订单区为空、图片保存报字段问题
- 前端需重新编译 / 上传体验版才生效

## 十、询价管理（2026-12-17）

### 定位与入口
- 场景：我方向工厂询价（采购侧），与销售主线的客户/产品/单据分开。
- tabBar 已满（5 个上限），**不新增第 6 个 tab**；入口为「工作台」里新增的「询价管理」卡片（`navigateTo` 跳独立页，非 tabBar）。
- 三个页面：`pages/inquiries`（列表）、`pages/inquiry-detail`（详情）、`pages/inquiry-edit`（新增/编辑）。

### 数据模型（inquiries 集合）
| 字段 | 含义 | 级别 |
|---|---|---|
| id / inquiry_no | 业务 id（起始 4001）/ 单号 INQ-日期-id | 整单 |
| factory * / contact | 工厂名称（必填）/ 联系人电话 | 整单 |
| category_id | **标签1 产品品类**，复用 `product_categories` 目录 | 整单 |
| export_country | **标签2 出口国家**，选项来自 `customers.country` + 已有询价去重 | 整单 |
| currency / lead_time | 币种（默认 USD）/ 交期 | 整单 |
| status | draft 草稿 / sent 已发出 / quoted 已报价 / closed 已关闭 | 整单 |
| items | 询价明细 JSON 数组字符串：`{name,model,spec,qty,unit,price}` | 明细 |
| remark / created_at / updated_at | 备注 / 时间戳 | 整单 |

- **工厂报价记在明细每行的 `price`**；整单金额 `amount` = Σ(qty×price)，查询时算、不入库。
- 两个标签按用户确认**打在整单上**（不是逐产品）。

### 搜索与导出
- 列表页搜索框覆盖：工厂 / 单号 / 联系人 / 备注 / 明细里的产品名型号；叠加品类 chip 筛选 + 出口国家 picker 筛选，可组合。
- 详情页「复制询价清单」按钮把单号、工厂、标签、交期、币种、产品明细、合计拼成文本放进剪贴板，便于按国家整理后转发客户。

### 云端一次性配置（重要）
1. 云开发控制台 → 数据库 → 新建集合 **`inquiries`**，权限「**所有用户不可读写**」
2. **重新部署 apiAuth**：本次新增 `listInquiries` / `getInquiry` / `listCountries` / `saveInquiry` / `deleteInquiry` 五个 action。不重部署会报 `未知操作：saveInquiry`。
3. 前端需重新编译 / 上传体验版才生效。
- 降级：`inquiries` 集合未建时列表为空、国家选项退化为仅客户表 country；页面不报错。

## 十一、客户删除 + 客户列表缩略图 + 清空数据（2026-12-17）

### 客户删除
- 详情页头部「编辑客户」旁新增「删除客户」红色按钮，二次确认后执行。
- 云函数新增 `deleteCustomer` action：**级联删除该客户的 contacts（联系人）、activities（跟进记录）**；**保留 documents（单据）**——订单是独立业务凭证，不随客户删除，避免误删订单历史。
- 云存储中的客户图片文件不会被物理清除（只清数据库引用），如需释放空间需到云存储控制台单独删除。
- 未重新部署 `apiAuth` 时调用会报 `未知操作：deleteCustomer`。

### 客户列表缩略图
- 客户名旁显示首张客户照片（`api.listCustomers` 用 `firstImage()` 取 `image` 或 `images[0]`，再走 `resolveFileURLs` 换链，与产品列表同一链路）。无图显示「照」占位。
- 数据来源：客户详情上传的图片（见第九节），写入 `customers.images`（JSON 数组）与 `customers.image`（首图）。

### ⚠️ 清空所有业务数据（不可逆，谨慎）
用户要求「删除小程序内所有数据，代码和结构不变」= **只清数据、保留集合结构、保留 whitelist 白名单**。

**绝对不能删的集合**：
| 集合 | 原因 |
|---|---|
| `whitelist` | 白名单鉴权根，删了所有成员都进不了小程序（包括你自己）。这是权限配置，不是业务数据。 |

**要清空的 8 个业务集合**（按依赖顺序，先子后父）：
1. `activities`（跟进记录）
2. `contacts`（联系人）
3. `documents`（单据）
4. `product_reservations`（已定未出明细）
5. `product_categories`（产品目录）
6. `products`（产品）
7. `inquiries`（询价单）
8. `customers`（客户）

**操作步骤（云开发控制台，无需改代码）**：
1. 微信开发者工具 → 云开发 → 数据库 → 逐个选中上述 8 个集合。
2. 每个集合点「清空集合 / 删除全部记录」（控制台有二次确认）。**不要点「删除集合」**——那会连结构一起删，违反「结构不变」。
3. 留空后小程序各列表应显示空状态、工作台统计归零；云函数内置目录降级仍会显示 7 项默认目录（这是代码兜底，不是残留数据）。
4. 云存储 `customer-images/` `product-images/` 目录里的图片文件不随数据库删除，如需彻底清理到云存储控制台单独删（同样不可逆）。

**清空后验证**：进小程序工作台 → 客户/产品/单据/询价各页应为「暂无数据」；「我的」页授权状态正常（白名单还在）。

> 提醒：`tools/cloud-import/` 里还留有从电脑版导出的 5 个真实数据 JSON 文件（customers/contacts/activities/products/documents）。它们是**导入源、不是云端数据**，清空云端不影响这些本地文件；如连本地导出文件也要删，需单独确认。

## 十二、单据删除（2026-12-17）

### 功能
- 单据详情页头部新增「删除单据」红色按钮，二次确认后执行，删除成功返回上一页。
- 云函数新增 `deleteDocument` action：按业务 id 删除单条 `documents` 记录。单据的产品明细存在文档内 `items` 字段，**随文档一起删除，无独立明细集合**。
- 删除单据**不影响客户与产品资料**（与「删客户保留单据」的边界互相对称：单据独立、客户独立）。

### 列表刷新
- 单据列表页 `pages/documents` 新增 `onShow` 刷新（用 `_firstShow` 跳过首次，避免与 `onLoad` 重复）：从详情删除返回后列表自动重载，不会残留已删记录。
- 客户详情的「订单」Tab 本来就有 `onShow` 刷新，从该入口删除返回同样会刷新。

### 云端一次性配置
- **重新部署 apiAuth**：本次新增 `deleteDocument` action。不重部署会报 `未知操作：deleteDocument`。
- 前端需重新编译 / 上传体验版才生效。无需新建集合。

### 删除入口汇总（截至本节）
| 实体 | 删除入口 | 云函数 action | 级联/保留策略 |
|---|---|---|---|
| 产品 | 产品详情 | `deleteProduct` | 只删产品，图片文件不清 |
| 客户 | 客户详情 | `deleteCustomer` | 级联联系人/跟进，**保留单据** |
| 单据 | 单据详情 | `deleteDocument` | 明细随单据删，不影响客户/产品 |
| 询价单 | 询价详情 | `deleteInquiry` | 只删询价单 |
| 产品目录 | 产品页管理弹层 | `deleteCategory` | 关联产品的 category_id 归 0 |
| 已定未出明细 | 产品详情弹层 | `deleteReservation` | 只删单条明细 |

## 十三、单据手动新增/编辑（2026-12-17）

### 入口与页面
- 单据列表页右下角「+」悬浮按钮 → 独立 `pages/document-edit` 表单页（非 tabBar）。
- 单据详情页头部「编辑单据」可进入同一页编辑；详情页另有「删除单据」（见第十二节）。
- 表单字段：单据类型（picker：报价单/形式发票/销售合同/商业发票/装箱单/采购单）、标题*、单号（留空自动生成）、状态（草稿/已发送/已确认/执行中/已完成/已作废）、币种、开具日期、**绑定客户***、产品明细（可增删行）。

### 客户绑定
- 点击「绑定客户」弹出搜索层：输入公司名/国家 → 调 `api.listCustomers({kw})` → 点选。复用现有分页搜索，**无需新增云函数 action**。
- 选中后存 `customer_id`（业务主键）+ `company_name`（冗余快照，列表展示免联表）。客户后续改名不回填，属预期。
- 校验：标题、客户二者必填，缺一不可保存。

### 数据与金额
- 云函数新增 `saveDocument` action：字段白名单写入，明细规范化为 JSON 数组（name/model/qty/unit/price/amount）。
- **明细金额 `amount = qty × price`、总金额 `total_amount = 明细合计` 一律由云函数重算**，不信任客户端传入，防篡改。
- 新增 id 走 `nextId('documents', 3001)`；单号留空时按类型前缀 + 年份 + id 自动生成（QT/PI/SO/CI/PL/PO-YYYY-id）。

### 云端一次性配置
- **重新部署 apiAuth**：新增 `saveDocument` action。不重部署会报 `未知操作：saveDocument`。
- 无需新建集合（documents 已存在）。前端需重新编译 / 上传体验版。

### 自检
- 数据层 MOCK 14/14、云函数 16/16 通过：覆盖校验、客户绑定、明细金额计算、总金额重算、单号前缀、编辑改绑、金额防篡改、字段白名单。

## 十四、单据类型调整为 3 类 + 产品明细改图片上传（2026-12-17）

### 变更内容
- **单据类型由 6 类精简为 3 类**：报价单（`quotation`）、形式发票（`pi`）、物流单（`logistics`）。列表筛选 chip、表单 picker 同步改为 3 类。历史 so/ci/pl/po 类型**保留显示映射**（旧单据不会显示成乱码 key），但新建时不再提供；编辑旧单据并保存时，若未改动类型会落回默认 `quotation`。
- **取消产品明细**：表单页删除明细行增删与自动汇总，详情页删除明细展示；金额改为**手动填写**（`total_amount`），云函数不再按 qty×price 重算。
- **改为上传图片**：表单页新增「单据图片」区（`wx.chooseMedia` 选图 → `api.uploadImage(path,'document-images')` 上传云存储 → fileID 暂存 → 保存单据时写入）；最多 9 张。详情页图片走 `api.resolveFileURLs` 换链后 `wx.previewImage` 预览，与客户/产品图片同一链路。
- 数据字段：`images`（JSON 数组字符串）+ `image`（首图冗余）。云函数白名单规范化为 fileID 数组、去空、截断 9 张。
- 单号前缀：报价单 `QT`、形式发票 `PI`、物流单 `LOG`，格式 `前缀-年份-id`（保留旧前缀供历史数据）。

### 兼容性
- 旧单据的 `items` 字段**不清除**，云函数 `getDocument` 仍会解析返回 `items`，但前端不再展示。数据在库里保留，不会因本次改动丢失。
- 旧单据只有单图 `image` 时，详情/编辑页会自动转成图片数组显示。

### 云端一次性配置
- **重新部署 apiAuth**：`saveDocument` action 逻辑已改（写 images/image、不再写 items、金额不再重算）。前端需重新编译 / 上传体验版。
- 无需新建集合或改权限。

### 自检
- 数据层 MOCK 19/19、云函数 18/18 通过：覆盖 3 类类型映射、历史类型兼容、图片数组存取、首图冗余、手填金额保留、单号 LOG/QT/SO 前缀、图片 9 张截断、编辑换图、字段白名单、非白名单拒绝。

## 十五、询价单图片上传（2026-12-17）

### 变更内容
- 询价单**新增/编辑页**增加「询价图片」区：`wx.chooseMedia` 选图 → `api.uploadImage(path,'inquiry-images')` 上传云存储 → fileID 暂存 → 保存询价单时随 `saveInquiry` 写入；最多 9 张，可删除、可点击预览。
- 询价**详情页**增加图片展示区：`api.resolveFileURLs` 换链后 `wx.previewImage` 预览，与客户/单据图片同一链路；编辑返回后 `onShow` 自动刷新。
- 数据字段：`images`（JSON 数组字符串）+ `image`（首图冗余），写入 `inquiries` 集合。云函数 `saveInquiry` 白名单新增两个字段，并规范化为 fileID 数组、去空、截断 9 张。
- 用途：工厂报价单、产品规格书、聊天截图等随询价单留档，后期按出口国家导出时可一并参考。

### 云端一次性配置
- **重新部署 apiAuth**：`saveInquiry` action 逻辑已改（写 images/image）。不重部署则图片不会持久化（前端仍可临时预览，但保存后丢失）。
- 无需新建集合或改权限（沿用 inquiries 集合与云存储默认权限）。

### 自检
- 9/9 通过：MOCK 模式新建/编辑询价单图片往返一致、覆盖写回；云函数规范化 JSON 字符串/数组入参、去空去空格、9 张截断、首图冗余、非法入参降级为空。

## 十六、出口国家支持手动填写（2026-12-17）

### 变更内容
- 询价新增/编辑页「出口国家」由**纯 picker 下拉改为可输入文本框**（`form.export_country` 为唯一数据源），可填任意国家名，如「埃塞俄比亚」。
- 保留「已有国家快速选择」作为辅助：picker 选中后回填输入框，不再覆盖手填值；`onSave` 改为直接取输入框值并 `trim`，不再由 `countryValues[countryIndex]` 赋值。
- 保存时 `saveInquiry` 的 `str()` 会去空格，列表筛选按 `export_country` 精确匹配，因此手填值与后续筛选项一致。

### 无需云端配置
- 云函数与数据层**本次无需改动**：`INQUIRY_TEXT_FIELDS` 本就含 `export_country`；`listCountries` 从 `customers.country` + `inquiries.export_country` 去重（最多 3000 条），**手动填写的新国家保存后会自动进入**编辑页快捷选择、询价列表国家筛选，无需建字典表。
- 只需前端重新编译 / 上传体验版即可生效。

### 自检
- 11/11 通过：新国家原样保存与读回、自动进入国家选项、列表按新国家筛选命中、编辑改国/清空、保存逻辑不再被 picker 覆盖、快捷选择回填、WXML 为输入框；配置文件未被改写。

## 十七、询价明细精简为 4 字段 + 列表首图缩略图（2026-12-18）

### 变更内容
- **询价明细行由 6 字段精简为 4 字段**：`name`（品名）/ `price`（单价）/ `packing_qty`（装箱数）/ `note`（行备注）。删除 `model`（型号）、`spec`（规格）、`qty`（数量）、`unit`（单位）。
- 整单其余信息**全部保留**：工厂名称/联系人、品类与出口国家标签、币种/交期/状态、整单 `remark`、询价图片上传（最多 9 张）。
- 编辑页明细行改为「品名 → 单价 + 装箱数 → 备注」三行布局；详情页按四字段展示；「复制询价清单」文本同步改口径。
- **合计口径调整**：明细不再有数量，故 `amount` 由 `Σ(qty×price)` 改为 **`Σprice`（单价合计）**；新增 `packingTotal`（装箱合计）。列表/详情均显式标注「单价合计」避免误读为订单总额，保留 `qtyTotal` 作为兼容别名。
- **询价列表加图片**：卡片头部显示整单首图缩略图（`api.js` 新增 `attachThumbs`，用 `firstImage()` 取 `image`/`images[0]` 后走 `resolveFileURLs` 换链写 `thumb`）；无图显示「无图」占位。明细摘要由「品名 ×数量」改为「品名 + 单价 + 装箱数」。

### 历史数据兼容（重要）
- `api.js` 与云函数的 `parseInquiryItems` 均加 `normalizeInquiryItem()` 映射：旧结构 `qty` → `packing_qty`、`spec` 或 `model` → `note`，其余旧字段丢弃。因此**云端已有旧询价单的明细不会丢失或变空白**，编辑保存后自动转为新结构。
- 云函数 `saveInquiry` 明细规范化同步改 4 字段，并加 **50 行上限**防止超大 payload。
- MOCK 演示数据 `mock.inquiries` 已同步改为新结构。

### 云端一次性配置
- **重新部署 apiAuth**：`saveInquiry`（明细字段白名单）、`decorateInquiry`（合计口径）、`parseInquiryItems`（兼容映射）均已改。不重部署则新明细字段会被云函数丢弃、单价合计仍按旧口径计算。
- 无需新建集合或改权限；前端需重新编译 / 上传体验版。

### 自检
- 27/27 通过：旧结构映射与旧字段剥离、装箱/单价合计口径、新结构保存往返、行备注与装箱数保留、`itemsPreview` 摘要、列表 thumb 生成与换链、云函数数值转换/旧字段丢弃/空行过滤/50 行上限/非法入参降级、三个页面 WXML 字段引用核对；配置文件未被改写。

---

## 十八、「访问受限」页诊断增强（v2.1.10）

### 现象与根因
用户真机截图：访问受限页「你的身份标识」一直显示「获取中…」，点「我已获授权，重新进入」提示「仍未授权，请联系管理员」。

**判断要点**：`getMyOpenid` 是唯一免鉴权 action，若只是 openid 没进 `whitelist`，它本该正常返回并显示一串 openid；卡在「获取中…」说明连这次调用都没通，即 **apiAuth 云函数未部署 / 部署失败 / 云环境不可用**，而不一定是白名单问题。

代码层面的两个掩盖因素：
- `noauth.js` 的 `api.getMyOpenid().catch(() => {})` 静默吞掉失败，页面永远停在「获取中…」。
- `retry()` 的 catch 无论 `NO_PERMISSION` 还是 `NETWORK`/`ERROR` 都提示「仍未授权，请联系管理员」。

### 改动
| 文件 | 内容 |
|---|---|
| `app.js` / `utils/api.js` | 跳转 noauth 时把错误 `code` 一并作为 query 传入（原来只传 openid） |
| `pages/noauth/noauth.js` | 新增 `diag(code)`：`NO_PERMISSION` → auth（whitelist 加记录的具体操作）；`NETWORK`/`ERROR`/`BAD_ACTION`/`EMPTY_OPENID` → cloud（云函数部署 + CLOUD_ENV 核对指引）；`getMyOpenid` 失败不再静默，改显示「获取失败：<原因>」；`retry()` toast 按 code 分流 |
| `pages/noauth/noauth.wxml` / `.wxss` | cloud 级别时把「如何获得访问权限」卡片换成「当前问题：云函数未就绪」；身份标识框改用 `openidText`；另加通用「诊断信息」卡片 |
| `cloudfunctions/apiAuth/index.js` | `deny(message, openid)` 返回本人 openid；`if (!member) return deny(undefined, openid)`。客户端 `call()` 已会把 `r.openid` 挂到错误对象，因此未授权时**一次调用**即可显示身份标识，不依赖第二次 `getMyOpenid`。openid 属调用者本人，不泄露任何他人信息 |

### 云端一次性配置
- **重新部署 apiAuth**（deny 已改；同时覆盖前面累积的询价/单据改动）。
- 前端重新编译 / 上传体验版、后台「选为体验版」。
- 排查顺序：① 云开发 → 云函数确认 apiAuth 已「上传并部署：云端安装依赖」；② `utils/config.local.js` 的 `CLOUD_ENV` 与小程序所属环境一致；③ 若页面显示的是 openid 字符串（auth 级别），才是把该 openid 加入 `whitelist` 集合；④ 团队成员还需在微信后台加入**体验成员**（微信号，非 openid）。

### 自检
- 25/25 通过：带 openid 参数直接显示、NO_PERMISSION 诊断与 whitelist 指引、getMyOpenid 成功回填并清空诊断、网络失败不再卡「获取中…」、cloud 级别部署指引、空 openid 归类、retry 两种 toast 分流、loading 复位、复制失败提示原因、云函数 deny 带 openid 与降级、跳转链路带 code、WXML 三个渲染分支；5 个 JS 语法检查通过。

---

## 十九、云函数错误原因可见化（v2.1.11）

### 现象
开发者工具控制台：
```
[App] 未授权或鉴权失败 NETWORK                        app.js:45
[api.getOverview] Error: 网络异常，请稍后重试         api.js:196
    at api.js:28
[dashboard] Error: 网络异常，请稍后重试              dashboard.js:39
    at fail (api.js:65)
```

`api.js:28` 即 `call()` 里 `wx.cloud.callFunction` 的 catch。这**坐实了请求没到云函数**：若请求到达，云函数会返回 `{ok:false, code:'NO_PERMISSION'}`（或业务数据），而不是客户端抛 `NETWORK` 异常。因此与 `whitelist` 集合内容无关。

### 根因（信息缺失）
原 `call()` 的 catch 把微信原始 `err` 整个丢掉，只抛 `new Error('网络异常，请稍后重试')` + `code='NETWORK'`，导致三种完全不同的故障显示同一句话：
1. 云函数 `apiAuth` 未部署 / 部署失败；
2. `CLOUD_ENV` 填错、云开发未开通或环境不属于当前 AppID；
3. 开发者工具代理异常（`ECONNREFUSED` / 502 / 超时，本项目此前多次遇到）。

### 改动（纯前端，不需要部署云函数）
| 位置 | 内容 |
|---|---|
| `utils/api.js` | catch 里 `console.error('[apiAuth] callFunction 失败', action, err)` 打印原始错误；新增 `describeCallError(err)`，按 `errMsg`/`message`/`errCode` 匹配关键串翻译为中文原因；错误对象挂 `e.raw`（原始 err）与 `e.detail`（中文原因） |
| 翻译规则 | `FunctionName`/`not found`/`-501000` → 「云函数 apiAuth 在云端不存在（未部署或部署失败）」；`env`/`-501001` → 「云环境 ID 不正确或云开发未开通」；`timeout`/`ETIMEDOUT` → 「调用超时，多为网络代理或云函数冷启动超时」；`ECONNREFUSED`/`ENOTFOUND`/`502` → 「网络连接失败，多为开发者工具代理设置异常」；兜底显示微信原始错误文本 |
| `app.js` / `api.js` 跳转 | noauth URL 追加 `detail=`（encode 后截断 160 字） |
| `pages/noauth/*` | `applyDiag(code, detail)` 把具体原因追加到诊断文案；`onLoad`、`retry()` catch、`getMyOpenid` catch 三处均传 detail；`.diag-tip` 加 `white-space: pre-wrap` 支持换行 |

### 排查顺序（拿到「具体原因」后）
1. 具体原因提到**未部署 / 云函数不存在** → 云开发 → 云函数 → 右键 `apiAuth` →「上传并部署：云端安装依赖」。部署完可用云函数「云端测试」传 `{"action":"checkAuth"}` 验证。
2. 提到**云环境 ID** → 核对 `utils/config.local.js` 的 `CLOUD_ENV` 与开发者工具云开发面板里的环境 ID；确认该环境属于当前 AppID、云开发已开通。
3. 提到**代理 / 超时 / 连接拒绝** → 开发者工具「设置 → 代理设置」改为「不使用任何代理」（或系统代理），重启工具再试；本项目此前出现过失效代理端口 `7897` 导致云函数上传失败。
4. 部署通了之后，若页面显示的是一串 openid（auth 级别），才是把该 openid 加入 `whitelist` 集合。

### 自检
- 20/20 通过：7 类错误翻译与空错误兜底、控制台打印与 `e.raw`/`e.detail`、两处跳转带 detail 与 160 字截断、onLoad detail 与 getMyOpenid 失败 detail 分别进入诊断文案、retry 失败展示具体原因、WXSS 换行；5 个 JS 语法检查通过。

---

## 二十、-504002 云函数执行崩溃的实战定位（v2.1.12）

### 用户控制台真实报错
```
[apiAuth] callFunction 失败 checkAuth Error:
cloud.callFunction:fail Error: errCode: -504002 functions execute fail |
errMsg: 145 code exit unexpected ... FUNCTIONS_EXECUTE_FAIL
(trace: start -> app show -> normal poll -> system error(...), abort)
```

### 含义与判断修正
`-504002 FUNCTIONS_EXECUTE_FAIL` 表示**云函数存在且已被调度执行，但进程异常退出**（`145 code exit unexpected`），与「未部署」(`-501000`)、环境 ID 错误、代理失败都不同。因此第十九节里「请求没到云函数」的判断需要修正为：**请求到达了调度层，但函数进程没能正常跑完 `exports.main`**。

项目档案记载 2026-12-15 真机验证通过（工作台能显示真实数据），说明 `apiAuth` 曾正常，故更可能是**最近一次部署中断/失败或云端依赖丢失**。

本地 `cloudfunctions/apiAuth/` 只有 `index.js` + `package.json`（`wx-server-sdk ~2.6.3`），无 `node_modules`：必须选「**上传并部署：云端安装依赖**」。若选「仅上传代码」或云端 npm install 失败，`require('wx-server-sdk')` 在模块加载阶段即崩溃，不会被 `exports.main` 的 try/catch 捕获，正好表现为 145 退出。

### 排查顺序（按命中率）
1. **云开发控制台 → 云函数 → apiAuth → 日志**：找 `Cannot find module 'wx-server-sdk'` / 异常堆栈，一步定位。
2. **重新「上传并部署：云端安装依赖」**，等状态变为已部署；不要用「仅上传代码」。部署前可把开发者工具代理设为「不使用任何代理」，避免 npm install 拉取失败。
3. 检查云函数配置：Node 运行时版本与 `~2.6.3` 兼容、内存/超时不是极小值、环境未欠费或停用。
4. 云函数「**云端测试**」传 `{"action":"checkAuth"}`，直接看返回与日志；成功后再回小程序重新编译。

### 代码改动
`utils/api.js` 的 `describeCallError()` 增加 `-504002` / `FUNCTIONS_EXECUTE_FAIL` / `code exit unexpected` / `functions execute fail` 分支，返回「云函数 apiAuth 执行时异常退出（多为云端依赖未安装或部署中断），请到云开发控制台查看云函数日志」，置于「未部署」分支之前避免误判。**纯前端，不需部署云函数**；云函数本身无需改动（模块加载期崩溃无法在函数内 try/catch 兜住）。

### 自检
- 7/7 通过：用用户控制台里的真实 errMsg 验证命中且指向云端日志、不被误判为「未部署」，以及未部署/环境/代理三类既有分支未被破坏；4 个 JS 语法检查通过。

---

## 二十一、诊断文案 URL 编码乱码修复 + 云端就绪判定（v2.1.13）

### 现象
用户截图同时显示三件事：
1. 右侧开发者工具绿色提示「**上传云函数 apiAuth 成功**，上传包大小 8.8 KB，文件数量 2」；
2. 左侧控制台仍报 `-504002 functions execute fail | 145 code exit unexpected`（时间 17:28，紧接上传之后）；
3. 访问受限页「具体原因：」后面是 `%E4%BA%91%E5%87%BD%E6%95%B0apiAuth%E6%89%A7...` 乱码。

### 乱码根因与修复
`app.js` / `api.js` 跳转时用 `encodeURIComponent(detail)` 编码，但 `wx.reLaunch` 传给 `onLoad(options)` 的 query **不会自动还原**，因此中文诊断文案被原样渲染成 `%XX`。修复：`noauth.js` 新增 `decode(v)`（`decodeURIComponent` + try/catch 防非法 `%` 序列抛 `URIError`），`onLoad` 对 `code`/`detail`/`openid` 统一安全解码后再使用。**纯前端，无需部署云函数**。

### 「上传成功 ≠ 云端就绪」
上传提示只表示**本地代码包上传完成**（8.8 KB / 2 个文件即 `index.js` + `package.json`，说明没有 `node_modules`）。云端还要经历 Updating → 安装依赖 → 冷启动，通常需要几十秒到几分钟；这段时间调用仍会拿到 `-504002` / `443`，与上一轮的「Updating 状态拒绝上传」是同一部署周期的不同阶段。

因此判定顺序应为：
1. 等 1–3 分钟，到云开发控制台确认 `apiAuth` 状态不再「更新中」；
2. 确认部署方式选的是「**上传并部署：云端安装依赖**」——只有 `index.js` + `package.json` 两个文件时，若选了「仅上传代码 / 不上传 node_modules」，云端不会有 `wx-server-sdk`，会持续 `145 code exit unexpected`；
3. 云函数「云端测试」传 `{"action":"checkAuth"}`：返回 `{ok:true,...}` 或 `{ok:false,code:'NO_PERMISSION'}` 才算函数就绪（后者只是白名单下一层问题）；
4. 云端测试通过后回小程序重新编译，若仍失败再看云函数日志（此时不会是 443 一片红）。

### 自检
- 10/10 通过：用截图里的乱码串复刻验证中文还原、无残留 `%XX`、非法编码不崩、openid/code 解码后原样、无 detail 时不追加、两处 `encodeURIComponent` 与 `decode` 函数仍存在；4 个 JS 语法检查通过。

### 补充：删除卡死函数后重建的顺序坑（20:34 实战）
删除 `apiAuth` 后直接点「上传并部署：云端安装依赖」会报：
```
ResourceNotFound.Function
[code=ResourceNotFound.Function,msg=未找到指定的Function，请创建后再试]
[action=UpdateFunctionCode region=ap-shanghai namespace=cloud1-d8gwq7iie669c331c]
```
原因：开发者工具的「上传并部署」对本地已有目录走的是 **`UpdateFunctionCode`（更新代码）**，不会自动 `CreateFunction`；函数被删后云端无此对象，更新自然失败。**这个报错是进展而非退步**——说明 Updating 悬挂状态已解除。

正确顺序：
1. 云开发控制台 → 云函数 →「**新建云函数**」，函数名必须精确填 `apiAuth`，创建方式选空白函数 / Node.js 运行时（与 `wx-server-sdk ~2.6.3` 兼容）；**不要在开发者工具 `cloudfunctions` 目录上「新建 Node.js 云函数」，本地已有同名目录会冲突**。
2. 云端创建成功后，再在开发者工具右键 `cloudfunctions/apiAuth` →「上传并部署：云端安装依赖」，此时 `UpdateFunctionCode` 能找到目标。
3. 等 1–3 分钟云端装完依赖 → 云端测试 `{"action":"checkAuth"}` → 回小程序重新编译。

> 另注：本机 `npm view wx-server-sdk` 直连 registry 也失败（代理错误，约 2.5 分钟超时），故「本地 npm install 后用『上传并部署：所有文件』绕过云端装依赖」这条备选在本机不可行，云端安装依赖仍应走第 2 步。

---

## 二十二、云函数崩溃可诊断化改造（v2.1.14）

### 背景
20:38 用户截图：访问受限页「具体原因」已正确显示中文（v2.1.13 生效），说明**前端代码侧无问题**；但云函数仍 `-504002 / 145` 崩溃。连续多轮都卡在「云端崩了却看不到细节」，需要把不可诊断的进程崩溃变成可读的结构化返回。

### 根因（为什么 try/catch 兜不住）
原 `apiAuth/index.js` 顶层直接执行：
```js
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
```
这四行在**模块加载阶段**执行，位于 `exports.main` 的 try/catch **之外**。一旦云端 `wx-server-sdk` 没装好或环境初始化失败，Node 进程直接 `145 code exit unexpected` 退出，云函数连一个返回值都没有，客户端只能拿到平台侧 `-504002`，日志全是 443。

### 改动
| 文件 | 内容 |
|---|---|
| `cloudfunctions/apiAuth/index.js` | 顶层改为 `let cloud, db, _;` + `ensureCloud()`（幂等，内部 require/init/database/command）；`exports.main` 的 `try` 内**首先**调用 `ensureCloud()`，再取 `cloud.getWXContext()`。依赖缺失/初始化异常会落入既有 catch，返回 `{ok:false, code:'ERROR', message:"Cannot find module 'wx-server-sdk'"}` |
| `utils/api.js` | `!r.ok` 分支增加 `if (r && r.message && e.code !== 'NO_PERMISSION') e.detail = r.message;`，把云端返回的具体 message 透传到 noauth 页「具体原因」；NO_PERMISSION 仍用页面自带的 whitelist 指引 |

正常逻辑完全不变：Node 的 `require` 有模块缓存，`ensureCloud()` 每次调用只做一次布尔判断，开销可忽略；白名单校验仍先于 switch，安全模型不变。

### 部署后的判定（一次部署即可看清根因）
1. 云开发控制台先「新建云函数」`apiAuth`（若已删），再「上传并部署：云端安装依赖」。
2. 云端测试 `{"action":"checkAuth"}`：
   - `{ok:false, code:'ERROR', message:"Cannot find module 'wx-server-sdk'"}` → **依赖没装**，重新用「云端安装依赖」部署，或检查 Node 运行时版本与 `~2.6.3` 的兼容性；
   - 其他 `ERROR` message → 按 message 直接定位（环境 init 失败等）；
   - `{ok:false, code:'NO_PERMISSION', openid:'...'}` 或 `{ok:true,...}` → **函数活了**，回到白名单层。
3. 小程序重新编译，页面「具体原因」会显示云端 message 而非笼统的「云函数连接失败」。

### 自检
- 14/14 通过：vm 加载完整云函数并注入「依赖缺失」与「正常 SDK」两种 mock，验证依赖缺失返回结构化 ERROR 且 message 含 `Cannot find module`、getMyOpenid 免鉴权返回、白名单未命中返回 NO_PERMISSION 且带 openid、已授权时 checkAuth 正常、未知 action 走 BAD_ACTION；静态核对 ensureCloud 位置、catch 结构与 detail 透传；4 个 JS 语法检查通过。

---

## 二十二、根治云端依赖：本地装好 node_modules + 上传全部文件（2026-12-18）

前 21 节都在「让错误可见」，但云端反复卡在 Updating / 依赖装不上。本节给出**绕开云端 npm install 的根治方案**。

### 关键环境变化
- 之前本机 npm registry、git push 都不通，判定「本地装依赖」不可行；
- 当前环境变量代理变为 `http://127.0.0.1:64602`（旧 53114/7897 TLS 握手失败），**该代理下 registry.npmmirror.com 与 registry.npmjs.org 均返回 200**；
- git push 也通过该代理成功同步（`aca91d4..c235162`）。

### 已执行（本地）
```
cd cloudfunctions/apiAuth
HTTPS_PROXY=http://127.0.0.1:64602 HTTP_PROXY=http://127.0.0.1:64602 \
  npm install --registry=https://registry.npmmirror.com --no-audit --no-fund
```
- 结果：`added 143 packages`，`node_modules/wx-server-sdk` 版本 `2.6.3`，与 `package.json` 的 `~2.6.3` 一致；`package-lock.json` 已生成；
- `node_modules` 被根 `.gitignore` 第 2 行忽略，不会提交 git；云函数目录不计入小程序主包体积；
- **真实 SDK 验证**：本地直接 `require('./index.js')` 并调用 `main({action:'getMyOpenid'})` 返回 `{"ok":true,"openid":""}`，证明延迟初始化改造在真 SDK 下正常，代码本身无 145 崩溃。

### 部署方式（用户操作，二选一）
1. **推荐·根治**：右键 `cloudfunctions/apiAuth` →「上传并部署：**所有文件**」（菜单措辞以开发者工具当前版本为准，部分版本叫「上传并部署：云端安装依赖（同时上传 node_modules）」或直接选包含 node_modules 的那项）。这样云端直接用已装好的依赖，不再跑 npm install，从根本上避开卡死环节。**前提**：云端函数需先存在（若之前删除了，先在云开发控制台「新建云函数」`apiAuth`）。
2. **备选**：若菜单无「所有文件」选项，仍用「云端安装依赖」，但现在网络已通，大概率能成功；失败则回到方案 1。

### 验证
- 云函数「云端测试」传 `{"action":"getMyOpenid"}`，返回 `{"ok":true,"openid":"..."}` 即函数活了；
- 再传 `{"action":"checkAuth"}`：`{ok:false,code:'NO_PERMISSION',openid:'...'}` 表示函数正常、只差把 openid 加入 whitelist；`{ok:true,...}` 表示已在白名单；
- 小程序重新编译，若显示一串 openid → 进入白名单层，把该 openid 加入 whitelist 集合（`_id`/`openid` 均填该值，`enabled` 不为 false）。

### 附：上传报 RequestSizeLimitExceeded（2026-12-18 追加，关键）
用户按方案 1「上传所有文件」时报错：
```
TencentCloud API error: RequestSizeLimitExceeded
Your current request size 29881251B exceeds the maximum allowed limit 104857600B
[Action:UpdateFunctionCode]
```
- **根因**：本机全量 `npm install` 把 `@typescript`(27M) / `typescript`(2.2M) / `@typescript-eslint` 等**编译期依赖**装进了 node_modules（由 `tcb-admin-node: latest` 间接拉入），整个目录 81M / 6554 文件，上传请求体超限。这些包云函数运行时根本不会加载。
- **精确裁剪方法**：`require('wx-server-sdk')` + `init` + `database().get()` 后遍历 `require.cache`，得到运行时**实际只加载 399 个模块文件**，涉及 79 个顶层包，完全不含 typescript 系。据此删除其余 47 个顶层包 + `.map`/`.d.ts`/`*.ts`/test/docs/`*.md` 文件。
- **结果**：node_modules 81M→24M、6554→3238 文件；删除 `@typescript`/`typescript`/`@typescript-eslint` 后本地复验 `getMyOpenid` 返回 `{"ok":true,"openid":""}`、`database()` 路径加载正常，**功能完整无损**。
- **结论**：裁剪后的 24M 目录用「上传并部署：所有文件」可正常上传；`node_modules` 仍被 .gitignore 忽略，不进 git / 不算小程序主包。若裁剪后又发现缺模块（云端报 `Cannot find module 'xxx'`），把该包名补回 `node_modules` 即可。

### 附二：真正的运行时根因——sax 2.0.0 与云端 Node 12 不兼容（2026-12-18，关键）
按附一裁剪后上传成功，云函数终于启动，但前端诊断页显示「具体原因：**WritableStream is not defined**」。逐层定位：
- 该 message 来自云函数 `exports.main` 的 catch（index.js 末尾）返回 `{ok:false,code:'ERROR',message:err.message}`，经 `api.js` 的 `!r.ok` 分支透传。**证明 v2.1.14 的结构化错误诊断生效**，函数已能在云端执行。
- 真因：`xml2js@0.4.23` 依赖 `sax >=0.6.0`，npm 装了最新 **sax 2.0.0**，其 `dist/commonjs/stream.js` 用了 `class SAXStream extends WritableStream` + 私有字段 `#onerror`。`WritableStream` 是 Node 18+ 才有的全局类，微信云函数默认 **Node 12** 运行时没有它 → 模块加载即抛错 → 此前表现为 `145 code exit unexpected` / `-504002`。本地 Node 22 有该全局，故本地自测永远通过，本地验证不出这个坑。
- 附一过度裁剪还误删了 `request-promise`/`lodash`/`bluebird`/`buffer` 等运行时依赖（本地只跑一次 `get().catch()` 的追踪没覆盖 SDK 内部完整请求链路），已全部补装回来。

**修复（已落地）**：
1. `package.json` 增加 `"sax": "1.4.1"` 精确锁定（`npm install sax@1.4.1 --save-exact`），1.4.1 为 ES5 实现，不使用 WritableStream，兼容 Node 12。`package-lock.json` 同步更新。
2. 补装所有 lock 声明但被误删的运行时依赖，校验「缺失: 无」。
3. 只删除确认为编译期的 typescript/ts-node/@typescript-eslint/undici-types/make-error/yn/@types（约 6M）。

**验证**：模拟云端 Node 12（启动时 `delete global.WritableStream/ReadableStream/TransformStream`）后 `require('./index.js')` + 调 `getMyOpenid` 返回 `{"ok":true,"openid":""}`；全依赖树 grep `extends WritableStream` 无残留；9 个关键运行时依赖 `require` 全部 OK；入口语法通过。

**部署（二选一，根因已在 package.json 锁死，两种方式都能装到 sax 1.4.1）**：
- 优先「上传并部署：云端安装依赖」——只传 index.js + package.json + lock，体积小，云端 npm install 会按 lock 装 sax 1.4.1；
- 或「上传并部署：所有文件」——用本地已装好的 node_modules（69M，解压体积，压缩后约 20-30M，需实测是否触发上次的大小限制）。

**待确认**：云端 Node 运行时版本（云开发控制台 → 云函数 → 配置）。若是 Node 18+，sax 2.0.0 本可用，但锁 1.4.1 同样兼容，无损。

---

## 二十三、WritableStream 兜底 + 版本标记（2026-12-18，v2.1.15）

用户部署后诊断页仍显示「具体原因：WritableStream is not defined」——说明云端仍跑着含 sax 2.x 的旧代码，上一节「锁 sax 1.4.1」未生效（云端 npm install 未解析到新 lock，或部署未成功）。**不再依赖依赖版本，改为入口兜底，无论装成哪版都不崩。**

### 改动
- `cloudfunctions/apiAuth/index.js` 顶部（`require('wx-server-sdk')` 之前）补 `globalThis.WritableStream` / `ReadableStream` 最小占位实现：sax 2.x 的 `class SAXStream extends WritableStream` 在云端 Node 无需真实流能力，占位类即可让依赖模块加载通过。本网关不真正使用流式写入。
- 加 `CF_BUILD = '20261218c'`：`getMyOpenid` 与 catch 的 ERROR 返回都带 `build` 字段；catch 的 message 末尾附「（build 20261218c）」。
- `utils/api.js`：`!r.ok` 分支把 `r.build` 挂到 `e.build`；两处跳转 noauth 的 URL 加 `build` 参数。
- `noauth.js`/`wxml`/`wxss`：data 加 `cloudBuild`，onLoad 从 options 与 getMyOpenid 结果两处读取，身份卡片显示「云端版本：xxx」；云函数未就绪且无 build 时红字提示「仍是旧版云函数，请重新部署」。

### 如何判断部署是否生效（核心）
- 诊断页/云端测试看到 **build 20261218c** → 新代码已运行；若此时仍报 WritableStream，说明兜底也被绕过（极罕见），需查云函数实际入口文件。
- 看不到 build → **部署没成功**，重新右键 `apiAuth` →「上传并部署：云端安装依赖」，等状态正常后重试。

### 自检
- 18/18 通过：静态结构（兜底位置/CF_BUILD/build 透传/WXML 展示）；**用 vm 构造无 Web Streams 全局的沙箱**加载云函数，验证模块不崩、兜底注入成功、依赖缺失转化为带 build 的结构化 ERROR 而非进程崩溃；真实 SDK 下 getMyOpenid 正常且带 build。4 个 JS 语法检查通过，`config.local.js` 未改动。
