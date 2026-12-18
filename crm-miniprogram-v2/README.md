# HQ CRM 小程序 V2（标准微信云开发版 · 严格权限）

独立于主 CRM 系统的第三套小程序：微信原生 + 标准微信云开发 + 核心四件套（工作台 / 客户 / 产品 / 单据）。
🔴 **本系统存真实客户数据，采用白名单鉴权，未授权人员无法查看任何数据。**

## 一、快速开始（无需云环境，先看效果）

1. 打开微信开发者工具 → 导入项目 → 选择本目录 `crm-miniprogram-v2`
2. AppID 选择「测试号」或填你自己的
3. 编译运行即可看到**演示数据**——公开仓库默认 `USE_MOCK: true`
4. 所有列表搜索、筛选、详情跳转都可交互

> 演示数据全部为虚构值（example.com / 138-0000-xxxx），不含任何真实客户信息。

## 二、接入真实云数据（管理员）

### 关键：私密配置放本地文件
公开仓库只有占位符。真实云环境 ID 放在 **`utils/config.local.js`**（已被 gitignore，不会上传）：

```js
module.exports = {
  CLOUD_ENV: '你的真实环境ID',
  USE_MOCK: false,
};
```

`utils/config.js` 会自动合并这个文件。别人 clone 仓库后没有该文件 → 默认演示模式 + 空环境 ID，连不上真实数据。

### 配置步骤
1. 微信开发者工具开通云开发，创建环境，拿到环境 ID
2. 新建 `utils/config.local.js`，填入上面的 `CLOUD_ENV` 和 `USE_MOCK: false`
3. 右键 `cloudfunctions/apiAuth` →「上传并部署：云端安装依赖」（唯一要部署的云函数）
4. 按 `database/README.md` 建 5 个业务集合并**导入数据**
5. 🔴 按 **`database/AUTH-SETUP.md`** 配置白名单 + 收紧集合权限（必做）
6. 重新编译，「我的」页显示"真实云端 / 已授权"即成功

## 三、权限模型（为什么外人看不到数据）

```
所有数据请求 → apiAuth 云函数 → 校验 openid 白名单 → 通过才查库
云数据库集合权限 = 「所有用户不可读写」→ 客户端无法绕过云函数直连
```

- 未授权用户打开小程序只看到「访问受限」页，拿不到一条数据
- 新用户把「我的」页显示的 openid 发给管理员，管理员加入 `whitelist` 集合即可
- 即使小程序发布上线，权限依然生效（详见 `database/AUTH-SETUP.md`）

## 四、页面结构

```
pages/dashboard/          工作台（指标 + 待跟进 + 最近单据）
pages/customers/          客户列表（搜索 + 状态筛选 + 分页）
pages/customer-detail/    客户详情（资料 + 联系人 + 跟进记录）
pages/products/           产品列表（搜索 + 分页）
pages/product-detail/     产品详情（参数 + 库存）
pages/documents/          单据列表（搜索 + 类型筛选 + 分页）
pages/document-detail/    单据详情（表头 + 明细）
pages/mine/               我的（状态 + 身份标识 openid）
pages/noauth/             访问受限（未授权提示 + 申请入口）
```

## 五、目录说明

```
app.js / app.json / app.wxss   全局入口与配置（含启动鉴权）
utils/config.js               公开配置（占位符）
utils/config.local.js         【本地私密】真实环境ID —— gitignore，勿提交
utils/cloud.js                云开发初始化
utils/api.js                  数据访问层：MOCK 或 apiAuth 云函数
utils/mock.js                 演示数据（全虚构）
utils/format.js               金额/日期格式化
components/empty-state/       公共空状态组件
cloudfunctions/apiAuth/       ★ 统一鉴权数据网关（唯一需部署的云函数）
cloudfunctions/getOverview/   【已弃用】旧统计云函数，保留备份
database/README.md            集合设计 + 索引 + 数据导入
database/AUTH-SETUP.md        ★ 白名单与权限配置指南
database/whitelist-template.jsonl  白名单记录模板
tools/export-for-cloud.js     电脑版 SQLite → 云导入 JSON 导出脚本
tools/cloud-import/           【本地真实数据】导出结果 —— gitignore，勿提交
小程序项目档案.md              跨会话开发进度档案
```

## 六、合规与安全提醒

- 🔴 绝不发布上线，除非白名单配置确认无误；预览二维码不外发
- 🔴 真实客户数据 / 环境 ID / 密钥 / openid 白名单都不提交到公开仓库
- 类目资质、隐私保护指引以微信官方最新规则为准
- `sitemap.json` 已设为不收录，适合内部系统

## 七、版本

- v2.1.15 — 云函数顶部补 WritableStream/ReadableStream 兜底（根治 sax 2.x 在云端 Node 缺 Web Streams 导致的 145 崩溃）；加 CF_BUILD 版本标记，诊断页显示云端版本，部署是否生效一眼可见
- v2.1.14 — 云函数改为请求内延迟初始化，依赖缺失/初始化失败返回结构化错误而非进程 145 崩溃；客户端透传云端 message 到诊断页
- v2.1.13 — 修复「访问受限」页「具体原因」显示为 `%E4%BA%91...` URL 编码乱码（reLaunch 的参数不会自动还原）
- v2.1.12 — 补充 `-504002 FUNCTIONS_EXECUTE_FAIL` 翻译（云函数执行崩溃 / 云端依赖未装），指向云函数日志
- v2.1.11 — 云函数调用失败时打印并翻译微信原始错误（云函数未部署 / 环境 ID 错误 / 代理超时等），具体原因同步显示到「访问受限」页
- v2.1.10 — 修复「访问受限」页错误原因不可见：区分「未加白名单」与「apiAuth 云函数未部署」；云函数 deny() 返回本人 openid，一次调用即可显示身份标识
- v2.1.9 — 询价明细精简为「品名/单价/装箱数/备注」四字段；询价列表显示首图缩略图
- v2.1.8 — 询价单「出口国家」支持手动填写（保留已有国家快捷选择；填过的国家自动进入选项与筛选）
- v2.1.7 — 询价单新增/编辑/详情增加图片上传与展示（最多 9 张，持久化到 inquiries.images）
- v2.1.6 — 单据类型改 3 类（报价单/形式发票/物流单）+ 产品明细改图片上传（最多 9 张）
- v2.1.5 — 单据手动新增/编辑 + 客户搜索绑定（金额按明细重算防篡改）
- v2.1.4 — 修复主包超 1.5M（packOptions 排除 tools/database/文档），体验版代码包检查通过
- v2.1.3 — 单据删除（明细随单据删，不影响客户/产品）+ 单据列表删除后自动刷新
- v2.1.2 — 客户删除（级联联系人/跟进，保留单据）+ 客户列表照片缩略图 + 云端清空数据方案
- v2.1.1 — 询价管理：工作台入口 + 列表/详情/编辑三页 + 品类/国家双标签 + 搜索 + 复制清单
- v2.1.0 — 严格权限：白名单鉴权 + 客户端禁直读 + 私密配置本地化
- v2.0.0 — 首期核心四件套
