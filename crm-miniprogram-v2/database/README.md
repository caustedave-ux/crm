# 云数据库集合设计（标准微信云开发）

> 字段对齐现有电脑版 CRM（`D:/外贸CRM`）与 WorkBuddy 云同步的集合结构，方便后续把本地 SQLite 数据导入云端。
> 集合命名、索引、权限配置均以微信官方最新文档为准。

## 一、集合清单

### customers（客户）
| 字段 | 类型 | 说明 |
|---|---|---|
| id | number | 业务主键（沿用电脑版自增 id） |
| company_name | string | 公司名称 |
| name_en | string | 英文名称 |
| country | string | 国家 |
| contact_person | string | 联系人 |
| phone | string | 电话 |
| email | string | 邮箱 |
| status | string | 潜在客户/报价中/意向客户/合作客户 |
| industry | string | 行业 |
| source | string | 来源 |
| notes | string | 备注（新增/编辑页可写） |
| images | string | 客户图片，JSON 数组字符串（云存储 fileID），详情页可上传/删除 |
| image | string | 首图 fileID，兼容主系统单图 `image` 字段 |
| address / website / fax / whatsapp / wechat | string | 扩展联系方式（可选） |
| created_at / updated_at | string | 建档 / 更新时间 `YYYY-MM-DD HH:mm` |

> 客户详情页「订单」区读取 `documents` 集合中 `customer_id` 等于本客户 id 的单据，按 `status` 分三组展示：
> 待确认（草稿/已发送/待付款）· 已确认（已确认/执行中）· 已送货（已完成/已送货/已发货）。只读，不改动单据状态。

### contacts（联系人）
`id` / `customer_id`(number) / `name` / `position` / `phone` / `email` / `is_primary`(number)

### activities（跟进记录）
`id` / `customer_id`(number) / `type` / `subject` / `activity_date` / `next_follow_date` / `priority` / `contact_person` / `archived`(number: 0/1)

### products（产品）
`id` / `name` / `name_en` / `model`(货号) / `hs_code` / `unit` / `price`(number) / `cost_price`(number) / `currency` / `stock`(number) / `stock_alert`(number) / `origin` / `color` / `notes` / `images`(string, JSON 数组) / `image`(string, 首图，兼容主系统)

装箱物流字段（对齐主系统）：`pcs_per_ctn`(number, 装箱数/每箱) / `ctn_count`(number, 箱数) / `volume`(number, 体积) / `weight`(number, 重量) / `moq`(number, 最小起订量)
目录分类：`category_id`(number, 关联 `product_categories.id`，0/空 = 未分类)
其他可选：`material` / `finish` / `specs` / `description` / `status` / `lead_time_days` / `sample_lead_time_days`

> 说明：主系统里「货号」即 `model` 字段（产品详情页显示"货号 xxx"取的就是 model），因此小程序沿用 `model`，不另建字段。
> 产品列表在货号旁显示首图缩略图：优先取 `image`，否则解析 `images`（JSON 数组）取第一项；无图显示占位。
> `reserved`（客户已定未出合计）与 `remaining`（剩余库存 = `stock` - `reserved`）由 `apiAuth` 查询时计算返回，**不存库**；明细见 `product_reservations`。

### product_categories（产品目录）
`id`(number, 业务主键) / `name`(string, 目录名称) / `parent_id`(number/null, 预留层级) / `sort_order`(number, 排序) / `created_at` / `updated_at`

对齐主系统 `product_categories` 表。集合权限设为「**所有用户不可读写**」（与 6 个业务集合一致），读写一律经 `apiAuth` 云函数白名单校验。
未建该集合时，云函数 `listCategories` 降级返回内置 7 项默认目录（锁体 / 把手 / 锁芯 / 合页 / 智能锁 / 门吸 / 其他），列表页顶部仍可显示，但**编辑需先建集合才能持久化**。详见 `WRITE-OPS.md` 第七节。

### product_reservations（客户已定未出明细）
`id`(number, 业务主键) / `product_id`(number, 关联 `products.id`) / `customer_name`(string, **可自由编辑的客户名文本**，不关联 customers 集合) / `qty`(number, 件数) / `created_at` / `updated_at`

- 每条记录 = 某产品被某客户订了 `qty` 件、尚未出货；一个产品可有多条
- 集合权限设为「**所有用户不可读写**」，读写经 `apiAuth` 白名单校验（`saveReservation` / `deleteReservation`）
- 未建该集合时 `reservationSummary` 降级为空 → 已定未出 = 0、剩余库存 = 总库存，页面不报错；但**明细无法持久化**
- 汇总：`listProducts` 用 `_.in(本页产品id)` 拉明细并算各产品合计；`getProduct` 直接返回该产品明细数组 `reservations`
- 建议索引：`product_id`（按产品查明细与汇总）

### documents（单据）
`id` / `doc_no` / `doc_type` / `title` / `status` / `customer_id`(number) / `company_name`(冗余，绑定时快照，客户改名不回填) / `total_amount`(number，手动填写) / `currency` / `issue_date` / `images`(string, JSON 数组：云存储 fileID，最多 9 张) / `image`(首图冗余) / `created_at` / `updated_at`

> 单据类型仅三种：`quotation` 报价单 / `pi` 形式发票 / `logistics` 物流单（历史 so/ci/pl/po 类型仅兼容显示，不再提供新建）。小程序端可手动新增/编辑单据（`pages/document-edit`），必填标题 + 绑定客户；原产品明细已取消，改为上传单据图片（云存储 `document-images/` 目录）；金额改为手动填写，不再按明细自动汇总。单号留空时按类型自动生成（QT/PI/LOG-年份-id）。读写都经 `apiAuth` 白名单（见 `WRITE-OPS.md` 第十三、十四节）。

## 二、建议索引

| 集合 | 索引字段 | 用途 |
|---|---|---|
| customers | `id` | 主键查询 |
| customers | `status` + `id` | 状态筛选 |
| contacts | `customer_id` | 客户详情 |
| activities | `customer_id` + `activity_date` | 跟进记录 |
| activities | `next_follow_date` | 工作台待跟进 |
| products | `id` | 主键 |
| documents | `id` | 主键 |
| documents | `doc_type` + `id` | 类型筛选 |

> 在云开发控制台 → 数据库 → 对应集合 → 索引管理中添加。

## 三、安全规则（首期）

首期为内部工具类小程序，游客可浏览（审核合规要求：不能打开即强制登录）。
建议规则（**以微信官方最新安全规则文档为准**）：

```json
{
  "read": true,
  "write": "auth != null"
}
```

含义：所有人可读；仅登录用户可写。写操作前端已用 `requireLogin()` 拦截。
正式环境如需更严格的按人隔离，可在每行加 `owner_id` 并按 `doc.owner_id == auth.openid` 收紧。

## 四、数据导入

现有电脑版数据在 `D:/外贸CRM/data/crm.db`（SQLite）。导入方式二选一：

1. **控制台手动导入**：从 SQLite 导出 JSON（字段对齐上表），在云开发控制台逐集合导入。
2. **脚本导入**：参考 `D:/外贸CRM/tools/sync-cloud.js` 的读库逻辑，写一次性脚本调用云开发 SDK 批量导入。

> 注意：导入前确认数据已脱敏（本仓库为公开仓库，不得含真实客户手机号/邮箱/统一社会信用代码）。
