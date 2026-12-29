# 开源选型记录

## 2026-12-29 · CRM 自动回复修复3：零售小量 MOQ 200 门槛筛选与 12-28 审计回归

需求：修复零售终端小量询价（如 14 套自用要价目表）被 `isQuoteModelQtyReady` 误判为正式批发报价单并触发 `qualified_handoff` 强提醒、且未告知 MOQ 200 pcs/model 门槛的问题；同时保留真实批发报价（具体型号 + >=200 pcs 或明确批发商）转人工强提醒不退化，并基于 2026-12-28 全量审计脱敏问题模式（全目录文件/链接、中文回复、5 箱旧口径、人工接手后 AI 继续）做离线/隔离回归验证。候选对比：规则引擎对比 [json-rules-engine](https://github.com/CacheControl/json-rules-engine)（ISC，约 4.5k 星）与数量单位解析对比 [convert-units](https://github.com/convert-units/convert-units)（MIT，约 0.9k 星）。本需求仅涉及固定阈值 MOQ 200 pcs/model、20 pcs/ctn 换算、终端自用角色判断与 7 语种固定 MOQ 引导话术，沿用仓库现有 `auto-reply/logic.js` 纯函数状态机与 `Zod 4.6.7`（MIT）即可零依赖实现并保持零构建局域网部署。选中方案：零新增依赖，在 `auto-reply/logic.js` 新增 `extractOrderQuantityPcs`、`isEndUserText`、`isRetailOrBelowMoq`、`retailMoqReply`、`hasRetailMoqGuidance` 并加固 `isQuoteModelQtyReady` 与 `decideQualification`，联动更新 `auto-reply/qualify.js`、`auto-reply/worker.js`、`auto-reply/icebreakers.md`、`tools/run-bot-adversarial.js`、`auto-reply/selftest.js` 与 `tools/test-adversarial-harness.js`。

## 2026-12-28 · CRM 自动回复筛选首问改为进口经验+货代仓筛选与降优先级机制

需求：将 CRM 自动回复补筛选（qualify）的句首问改为进口经验+货代仓两问（英文原文精确为 `Have you imported from China before? Which forwarder warehouse do you use?`，按客户语言发等义句、永不中文、不可识别默认英文）；答不出/没有或回避货代仓时降优先级（记录低优先级信号、不触发 qualified 强提醒转人工、不反复追问、补上货代仓可恢复正常优先级）；保持置顶绝不碰及既有硬规则不退化。候选对比：对话槽位/资格评分引擎对比 [Botpress](https://github.com/botpress/botpress)（MIT）与 [XState](https://github.com/statelyai/xstate)（MIT，状态机），多语种短句模板对比 [i18next](https://github.com/i18next/i18next)（MIT）。现有 `auto-reply/logic.js` + `auto-reply/qualify.js` + `Zod 4.6.7` + `node:sqlite` 已覆盖完整状态机、严格 JSON Schema 校验与轻量多语种字典，无需引入额外框架或前端构建链。选中方案：零新增依赖，沿用现有 `Zod 4.6.7`（MIT）与 `node:sqlite`，在 `auto-reply/replyProvider.js` 扩展 `signals.forwarderWarehouse` 枚举，在 `auto-reply/state.db` 的 `qualification` 表幂等补列 `priority`（同步 `src/autoReplyFollowupQueue.js`），更新 `auto-reply/logic.js`、`auto-reply/qualify.js`、`auto-reply/icebreakers.md`、`auto-reply/worker.js` 及离线/隔离回归测试。

## 2026-12-28 · CRM 自动回复硬问题修复2（文件问询转人工 + 春节交期知识库 + TT1073D 参数 + hold 承接语 + 报价触发）

需求：清关/认证文件问询（SONCAP/Form M 等）强制转人工强提醒且不承诺提供；2027 春节放假/开工交期口径（2027-01-15 放假、2027-02-25 正式开工）进知识库并在交期问询时稳定召回；TT1073D 智能锁参数（键盘+刷卡、无指纹）进产品库，产品功能无数据时强制转人工不猜；hold 转人工时按客户语言（默认英文、永不中文）发送承接语消除静默漏回；型号+数量齐的报价询盘触发强提醒转人工报价。候选对比：对话状态机与意图路由对比 [Botpress](https://github.com/botpress/botpress)（MIT）与 [Rasa](https://github.com/RasaHQ/rasa)（Apache-2.0），多语言静态话术管理对比 [i18next](https://github.com/i18next/i18next)（MIT）。前两者需独立服务端与重型依赖，不适配零构建单机/局域网 Node.js 部署；仅需 7 语种固定短句承接，沿用仓库现有 `auto-reply/logic.js` 的轻量字典模式即可满足且零外部依赖。选中方案：零新增依赖，沿用现有 Node.js + `node:sqlite` + `Zod 4.6.7`，新增共享幂等种子 `src/botDataSeeds.js`（由 `src/db.js` 与 `tools/run-bot-adversarial.js` 共用，确保生产重启与回归同源），并更新 `auto-reply/logic.js`、`auto-reply/context.js`、`auto-reply/qualify.js`、`auto-reply/icebreakers.md`、`auto-reply/worker.js` 及单测。

## 2026-12-28 · CRM 自动回复硬问题修复（目录链接硬拦截 + 人工接手标记 + 清 5-carton 旧口径 + JSON 失败重试兜底）

需求：在发送出口对 `foeve.vip/catalog` 等目录链接、全目录与价目表做硬拦截并转人工；识别历史人工介入避免 AI 抢话（保持置顶零触碰）；清理 5-carton/mixed/promo 旧口径残留；DeepSeek JSON 解析失败时自动重试并走安全非中文兜底回复与转人工。候选对比：输出护栏对比 [Guardrails AI](https://github.com/guardrails-ai/guardrails)（Apache-2.0，Python）与 [NeMo Guardrails](https://github.com/NVIDIA-NeMo/Guardrails)（Apache-2.0，Python），JSON 容错对比 [jsonrepair](https://github.com/josdejong/jsonrepair)（ISC，JS）与 [instructor-js](https://github.com/instructor-ai/instructor-js)（Apache-2.0，TS），人工接管语义参考 [Chatwoot](https://github.com/chatwoot/chatwoot)（MIT）。前两者需引入独立 Python 服务不适配本机零构建 Node.js 局域网部署，本项目已有 [Zod](https://github.com/colinhacks/zod) 4.6.7（MIT）做强类型 Schema 校验与字段诊断。选中方案：零新增依赖，沿用现有 `Zod 4.6.7` + `node:sqlite` + 原生正则/URL 校验，在 `auto-reply/logic.js`、`auto-reply/worker.js`、`auto-reply/replyProvider.js`、`auto-reply/qualify.js`、`auto-reply/context.js`、`auto-reply/icebreakers.md`、`src/db.js` 落地四项修复并补充离线单测。

## 2026-12-28 · CRM 自动回复机器人对抗训练测试模式（增量跑批与超时保护）

需求：为 CRM 自动回复机器人（DeepSeek）增加零发送副作用的测试/演练模式，复用生产完整提示词与规则管线（目录拦截、语言规则、置顶跳过、人工介入、转人工、unsafeDraft）跑通对抗测试集，并支持单次调用 60 秒超时、单场景 3 分钟总超时跳过与逐场景增量落盘。候选对比：[promptfoo](https://github.com/promptfoo/promptfoo)（MIT，约 28.9k 星，TypeScript/Node.js，支持声明式多轮评估与红队测试）与 [DeepEval](https://github.com/confident-ai/deepeval)（Apache-2.0，约 15k 星，Python）。两者均为通用外部评估框架，直接套用难以无失真驱动本项目 `auto-reply/worker.js` + `node:sqlite` + `deliver/unsafeDraft/prepareMaterial` 完整状态机，且会引入重依赖。选中方案：零新增依赖，沿用仓库现有 Node.js + `node:sqlite` 内存库，在 `auto-reply/worker.js` 导出 `createTestHarness` 注入记录型传输层（拦截 `/whatsapp/send` 与通知接口），在 `auto-reply/qualify.js` 增加可配置的 `aiTimeoutMs`（默认保持 90000ms 兼容生产），配套 `tools/adversarial-scenarios-v1.json`、`tools/run-bot-adversarial.js` 与离线安全单测 `tools/test-adversarial-harness.js`。

## 按近期 WhatsApp 对话校正常见译文

复查近 30 天当前账号的聊天文本，只从重复出现的通用短句提取校正规则，不保存客户身份信息。继续使用 [ELD](https://github.com/nitotm/efficient-language-detector-js) 2.1.1（Apache-2.0，133 星，2026-11-05 更新，2 个开放议题）与现有免费 Google、离线 CTranslate2 翻译链。用不换行空格和全角标点归一化后，仅匹配完整短句或受约束业务模板，明确支持“产品咨询、货代、最低价格、生产周期”，以及法语/葡萄牙语问候、法语价格和阿拉伯语摩洛哥方言。未经完整匹配的句子继续走原翻译服务。

## 会话语言不明时默认英语

复核 GitHub、npm 和 Awesome Node.js 的 franc，沿用 [ELD](https://github.com/nitotm/efficient-language-detector-js) 2.1.1（JavaScript，Apache-2.0，133 星，2026-11-05 推送，2 个开放议题和拉取请求）。保留检测结果，发送栏、发送前校验和翻译后复核共用英语默认值，手选语言优先。

## 分离月度简报与客户联系提醒

复查 GitHub、npm、Awesome Node.js 的 google-libphonenumber 和 SQLite 相关组件。沿用 [libphonenumber-js](https://github.com/catamphetamine/libphonenumber-js) 1.13.17（JavaScript，MIT，3010 星，2026-11-10 推送，38 个开放议题及拉取请求）及 Node 内置 SQLite（公有领域）。按账号、客户、周期和关联任务归档旧自动卡片，保留简报工作台，发送成功后再记录沟通，无需引入 ORM。

## 关闭聊天同步后的跟进逾期校正

检索 GitHub、npm、Awesome Node.js，对比 google-libphonenumber，沿用 [libphonenumber-js](https://github.com/catamphetamine/libphonenumber-js) 1.13.17（JavaScript，MIT，3010 星，2026-11-10 推送，38 个开放议题和拉取请求）与 SQLite（公有领域）。复用已有号码校验和同账号匹配，按我方真实发送时间核对周度任务及三天自动提醒，关闭同步的会话不导入正文。

## 跟进中心按客户汇总与展开历史

查看 GitHub、npm 及 Awesome CSS，复用项目已有的 [Bootstrap Collapse](https://github.com/twbs/bootstrap) 5.3.3（JavaScript，MIT，175,230 星，2026-12-21 更新，339 个开放议题和拉取请求）与 SQLite 窗口函数（公有领域）。按客户编号筛选、排序和统计，点击后按当前账号加载完整时间线，保留每条记录及其独立操作。

## WhatsApp 中英文输入自动匹配客户语言

常用短句校正覆盖当前全部 27 种目标语言。沿用现有本地贸易单位匹配方式，增加整句判断，在调用免费在线翻译或本机 M2M100 之前统一处理发货语气、日期、简答和报价字段。不匹配含附加条件的句子。

复核 npm 的 [ELD](https://github.com/nitotm/efficient-language-detector-js) 2.1.1（JavaScript，Apache-2.0）及 Awesome Node.js 的 franc（MIT），沿用下方选型与 CTranslate2（MIT）。将草稿语言和客户语言分开判断，传递源语言给在线和离线翻译，支持原文发送并保护已有的中文显示功能。

## WhatsApp 中文输入按客户语言发送

查阅 Awesome Node.js、GitHub 和 npm，对比 JavaScript 库 franc-min（MIT，4,430 星，2024-06-12 更新，7 个开放议题）、tinyld（MIT，481 星，2023-05-17 更新，4 个开放议题）和 [ELD](https://github.com/nitotm/efficient-language-detector-js) 2.1.1（Apache-2.0，133 星，2026-11-05 更新，2 个开放议题）。选 ELD 的本地检测和可靠度判断，结合外贸短句识别当前会话的客户语言。人工发送复用免费翻译与 CTranslate2（MIT），语言不明确或译文异常时保留草稿。

## 2026-12-22 WhatsApp 双向消息显示中文译文

查阅 Awesome Node.js、GitHub 和 npm，比较 normit 命令行翻译与现有 [Undici](https://github.com/nodejs/undici) 7.30.1（JavaScript，MIT，7,849 星，12 月 21 日有提交与议题活动）。沿用现有免费翻译与 CTranslate2（MIT）离线备用。收发双方的外语正文和媒体附言进入视口时翻译，按账号复用译文，不更改发送内容和回执。

## 2026-12-19 WhatsApp 包装单位与数量连写

查阅 Awesome Node.js 的 mathjs、npm 和 GitHub 上的 [convert-units](https://github.com/convert-units/convert-units) 2.3.4（MIT，TypeScript，855 星，12 月 3 日提交，12 月 14 日有议题更新）。此处只需翻译箱、件等贸易单位并保留数量，无需换算。沿用 CTranslate2（MIT）和现有数量保护逻辑，Node 与 Python 共用 waTradeUnits.json，纯数量短句在本机直接处理，混合语句保留型号与原数值。

## 2026-12-19 已绑定 WhatsApp 客户由人工接手

检索 [Awesome Node.js](https://github.com/sindresorhus/awesome-nodejs) 中的 SQLite 方案，并核对 [Baileys](https://github.com/WhiskeySockets/Baileys) 的 GitHub 和 npm。现用 7.0.0-rc14 版为 MIT、TypeScript，查询时 12,020 星，12 月 18 日提交，12 月 19 日仍有议题活动。沿用项目已有的 WhatsApp 地址标准化和 node:sqlite，按同账号号码及绑定记录判断，覆盖即时消息、跟进、素材和限速重试。无需额外引入 Sequelize。

## 2026-12-18 WhatsApp 翻译限流与离线恢复

Google 免费接口实测返回 429。查询 GitHub、npm 和 Awesome Node.js 后保留 undici 7.30.1（MIT）代理。比较 [Argos Translate](https://github.com/argosopentech/argos-translate)（Python，MIT，约 6.7k 星，11 月 28 日提交，12 月 4 日有议题活动）与 [CTranslate2](https://github.com/OpenNMT/CTranslate2)（C++、Python，MIT，约 4.8k 星，12 月 18 日提交，12 月 17 日有议题活动）。采用后者搭配 [M2M100](https://huggingface.co/facebook/m2m100_418M)（MIT），一个 int8 模型完成多语种互译。复用同账号历史译文，Google 超时或限流后改用本地 CPU，不使用付费接口。

本机 Python 3.12 环境位于 D:\Codex\venvs\wa-translate，按需加载 ctranslate2 4.9.4、sentencepiece 0.2.3、lingua-language-detector 2.2.0 和 opencc-python-reimplemented 0.1.7。迁移时从 [固定模型版本](https://huggingface.co/jncraton/m2m100_418M-ct2-int8/tree/7c1b2620a4e58dacecbd8bf89cfd6da7eb9eb7b0) 取 config.json、model.bin、shared_vocabulary.json、sentencepiece.bpe.model 和 README.md 放到 D:\Codex\models\wa-m2m100-418m-int8。model.bin 的 SHA256 为 d6703dd9f920ff896e45c3d97b490761bed5944937b90bbe6a7245f5652542d4。可用 CRM_TRANSLATE_PYTHON 和 CRM_TRANSLATE_MODEL 指定解释器文件和模型目录。运行 node tools/test-wa-translation.js --offline 验证。

## 2026-12-17 WhatsApp 回复上下文与安全校准

检查 [Awesome Node.js](https://github.com/sindresorhus/awesome-nodejs)、GitHub 与 npm。LangChain.js（MIT，18,398 星，查询时最近提交 2026-12-16）和 Botpress（MIT，15,026 星，查询时最近提交 2026-12-16）均为活跃项目，但属于额外对话编排框架，不能直接改善现有 WhatsApp 会话中重复提问、忽略客户已答事项和付款安全误答的问题。沿用当前 CRM 的 `auto-reply/qualify.js` 与 `auto-reply/logic.js`，继续使用已部署的 Zod 输出校验，不增加依赖。调整答复优先级、目录链接引用和一问一答规则，并对付款安全疑虑停止自动跟进，转交人工确认。

## 2026-12-15 WhatsApp 判定输出与人工通知

检索 [Awesome Node.js](https://github.com/sindresorhus/awesome-nodejs)、GitHub 与 npm 的 JSON Schema / 结构化输出校验方案。两个候选均为 TypeScript、MIT。查询时 [Zod](https://github.com/colinhacks/zod) 44,556 星，最近提交 12 月 15 日，162 个开放议题及 PR，最近更新 12 月 14 日。[Ajv](https://github.com/ajv-validator/ajv) 8.20.0 有 14,901 星，最近提交 4 月 24 日，431 个开放议题及 PR，最近更新 12 月 14 日（均为 2026 年 UTC）。沿用仓库已有的 [Zod 4.6.7](https://www.npmjs.com/package/zod/v/4.6.7)，直接从判定和跟进结构生成两种模型共用的格式约束，无需新增依赖或另写一套校验。原有三次判定内按出错字段提示重试，失败通知与具体需求分开显示。

## 2026-12-13 Facebook 广告询盘话术校准

只读抽样 2026-11-14 至 2026-12-12 的 1,444 个有 Meta 广告归因的 WhatsApp 会话。自述 importer/wholesaler 开场的首日再回话率为 18.8%，仅比价开场为 29.5%。将“角色自述不等于身份核验”和按广告类型提问落实到 qualify.js。worker 将广告正文作为单独的低可信上下文传入模型。真实产品库缺少可用的结构化 MOQ/大货交期，因此提示词只能在本次广告正文支持时引用广告承诺。高精准且有明确意向、具体产品的会话限时跟进一次；超过 12 小时不追发。按 Chatwoot 社区版（MIT）标签和交接思路复用现有 CRM，不引入新客服系统。

## 2026-12-13 WhatsApp 模型自动切换

沿用 [OpenAI Codex CLI](https://github.com/openai/codex)（Apache-2.0），通过本机 CLI 调用 CC Switch 当前选定的服务商和模型。用 [@iarna/toml](https://github.com/iarna/iarna-toml) 2.2.5（ISC）读取 CC Switch 生成的 Codex TOML 配置，用仓库已有的 [Zod](https://github.com/colinhacks/zod) 4.6.7（MIT）生成 JSON Schema 并校验两种模型的输出。

无需额外登录或改写 CC Switch 账号。每次调用都从当前 Codex 配置读取服务商、模型和必要凭据，仅在 D 盘临时目录生成隔离配置，结束后清理。管理员在系统设置选择自动、仅 Codex 或仅 DeepSeek。后续设置对下一次请求生效，模型名可留空。自动回复总开关与资格判定开关沿用原配置。

自动模式优先请求 CC Switch 所选 Codex 模型，最多等待 45 秒。不可用或结果未通过校验时调用 DeepSeek，60 秒后允许下一次尝试 Codex。切换仅在生成阶段发生。两端都会按需接收询盘上下文，CLI 需要联网。连续三次判定失败则记录转人工并尝试提醒。查看 auto-reply/auto-reply.log 的 AI 和 WARN 记录确认实际使用的模型。

按 [AGENTS.md](../AGENTS.md) 的约定，每个功能动工前先调研开源实现，这里记一行：需求 → 候选 → 选中项 + 原因 → 改动点。

## 2026-12-07 · WhatsApp 自动回复接入产品库/知识库与 DeepSeek JSON 容错升级

对比引入本地向量检索库（如 MiniSearch / LanceDB）与沿用现有 `node:sqlite` 只读查询 + 多语种五金关键词映射 + `undici`（MIT）代理重试，选择后者，零新增外部依赖、不写主库、适配单机局域网部署。DeepSeek 调用启用原生 `json_object` 输出并提高自然度温度参数，网络抖动时可自动切换 HTTP 代理或回落豆包通道；上下文注入累计线索、近期我方回复、多语种匹配产品与知识库条目。改动位于 `auto-reply/context.js`、`auto-reply/worker.js`、`auto-reply/qualify.js` 与 `auto-reply/selftest.js`。

## 2026-12-01 · WhatsApp 语音识别并翻译成中文

对比 [faster-whisper](https://github.com/SYSTRAN/faster-whisper)（MIT，27,150 stars，最近提交 2026-11-12，34 个 open issues）和 [OpenAI Whisper](https://github.com/openai/whisper)（MIT，113,887 stars，最近提交 2026-08-31，194 个 open issues），选择前者。它基于 CTranslate2，Windows CPU int8 推理更适合这台本地 CRM，兼容 WhatsApp 常见 OGG/Opus 文件，无需上传语音到识别云服务。常驻单并发 Python 工作进程复用一次 small 多语言模型，沿用系统现有 Google 翻译函数输出中文。新收到语音自动处理，历史语音在聊天内手动触发，结果保存为原文和中文译文。模型与 Python 环境位于 D 盘。仓库数据于 2026-12-01 核验。

## 2026-12-01 · WhatsApp 在线但收不到消息

对照 [Baileys #2858](https://github.com/WhiskeySockets/Baileys/issues/2858) 和 [PR #2883](https://github.com/WhiskeySockets/Baileys/pull/2883)，复用 Baileys 7.0.0-rc14（MIT）的 buildAckStanza 和 sendNode，为该版本缺失的顶层状态通知发送确认。接收诊断根据当前连接的客户消息记录显示接收状态，并提供状态通知确认计数。改动位于 src/wa.js。

## 2026-12-01 · WhatsApp 聊天附件去重

复用 Node.js（MIT）的 crypto SHA-256、原子文件重命名和 NTFS 硬链接。新附件在同一账号和扩展名下按内容复用，消息仍独立保存附件名和 MIME。已有附件按账号和内容合并物理副本，保留原文件路径，聊天、跟进和数据库备份中的附件引用可继续使用。

## 2026-12-01 · WhatsApp 405 重连排查

沿用 Baileys（MIT）的 fetchLatestWaWebVersion 和现有 undici（MIT）HTTP 代理。连接前读取并短暂缓存 WhatsApp Web 版本，查询失败时使用内置版本。已有设备恢复登录遇到 405 时强制刷新缓存，版本变化才用原凭据重连一次。恢复失败单独提示，不计入新设备注册失败次数。

## 2026-11-30 · WhatsApp 会话内搜索

沿用收件箱搜索对 MiniSearch（MIT）、FlexSearch（Apache-2.0）和 SQLite（公有领域）的选型。复用参数化 LIKE 和会话消息索引，直接在已授权的当前会话内匹配正文、译文及附件名称，并沿用历史消息定位。

## 2026-11-30 · WhatsApp 附件上传失败

复用 Baileys 7.0.0-rc14（MIT）的媒体连接刷新和加密文件上传接口，并继续使用现有 HTTPS/SOCKS 代理。大附件上传空闲超时提高至两分钟，媒体服务器均失败时只刷新连接并重试一次上传，页面显示对应失败原因。改动涉及 src/wa.js 和 src/views/pages_wa.js。

## 2026-11-28 · WhatsApp 信息营销

多条营销话术复用项目已有 Bootstrap 5（MIT）表单和 SQLite（公有领域）存储，不增加新的 UI 或任务队列依赖。支持每位客户随机抽取一条文案，并兼容升级前保存的单条文案。实现位于 src/waSiteLink.js、src/db.js 与 src/views/pages_wa.js。

## 2026-11-28 · WhatsApp 发送独立站链接

后台发送比较了 [Croner](https://github.com/Hexagon/croner)（MIT）和 Node.js 定时器。选用现有定时器模式与 SQLite，按账号持久化文案、间隔、额度和启停状态，并与手动发送共用发送记录。

发送去重沿用 SQLite 中的会话发送记录和 WhatsApp 发件记录，按滚动 30 天更新候选列表，并在提交和实际发送前复查。

评估了 [Bottleneck](https://github.com/SGrondin/bottleneck) 和 [p-queue](https://github.com/sindresorhus/p-queue)（均为 MIT）。沿用现有 SQLite（公有领域）记录、Bootstrap（MIT）表单及 WhatsApp 发送接口，将发送间隔、额度和去重记录保存在数据库中，重启后仍可检查。改动涉及 DB 建表、WhatsApp 路由和发送预览页。

## 2026-11-27 · WhatsApp 跟进 Facebook 收尾

评估了 [XState](https://github.com/statelyai/xstate)（MIT）和现有 SQLite 跟进记录（公有领域）。采用现有记录，它已经包含跟进次数、消息发送结果和会话状态，可用来判断收尾时机并避免重复邀请。改动位于 `auto-reply/logic.js`、`auto-reply/worker.js` 和 `auto-reply/qualify.js`。

## 2026-11-26 · WhatsApp 自动回复按区号识别地区

复用客户验证已选型的 [libphonenumber-js](https://github.com/catamphetamine/libphonenumber-js)（MIT）完整号码元数据，可区分共用区号的地区。自动回复和主动跟进按需询问城市，并参考同一会话已经问过的问题。改动位于 `auto-reply/logic.js`、`auto-reply/qualify.js` 和 `auto-reply/worker.js`。

## 2026-11-24 · WhatsApp 历史消息搜索

WhatsApp 会话、消息和关联业务记录复用 SQLite 内置的 [ORDER BY](https://sqlite.org/lang_select.html#the_order_by_clause)（公有领域）按时间降序排列。订单与报价在服务端视图中按各自业务日期合并，同一时间按记录 ID 排序。

评估了 [MiniSearch](https://github.com/lucaong/minisearch)（MIT）、[FlexSearch](https://github.com/nextapps-de/flexsearch)（Apache-2.0）和 SQLite 内置 [LIKE](https://sqlite.org/lang_expr.html#the_like_glob_regexp_match_and_extract_operators) 与 [FTS5](https://sqlite.org/fts5.html)（公有领域）。在当前约 1.3 万条消息的数据量下，带权限条件的原库查询平均约 9 毫秒。选用 SQLite 参数化 LIKE，支持中文子串和型号符号，直接复用现有会话可见性和数据库。WhatsApp 收件箱显示分页结果与匹配摘要，点击后加载该消息附近的历史记录。

## 2026-10-21 · WhatsApp 聊天记录导入 CRM（2026-10-30 已移除入口）

**需求**：把客户在 WhatsApp 里的聊天记录指定导入 CRM，成本尽可能低。

**候选**：

| 项目 | 星数 | 许可证 | 最近提交 | 结论 |
| --- | --- | --- | --- | --- |
| [WhiskeySockets/Baileys](https://github.com/WhiskeySockets/Baileys) | 11.4k | MIT | 2026-10-20 | 内置会话阶段首选：纯 Node/WebSocket，无 Chromium，支持历史同步与按需回溯 |
| [wwebjs/whatsapp-web.js](https://github.com/wwebjs/whatsapp-web.js) | 22.8k | Apache-2.0 | 2026-10-18 | 备选：需 Puppeteer/Chromium，Windows 安装重 |
| [evolution-foundation/evolution-api](https://github.com/evolution-foundation/evolution-api) | 9.9k | NOASSERTION | 2026-07-14 | 备选：能力全，但依赖 Docker，许可证非标准 |
| [huangguojia/GoodJob](https://github.com/huangguojia/GoodJob) | 88 | Apache-2.0 | 2026-10-20 | **参考实现**：外贸 CRM + WhatsApp 插件，抄它的解析/幂等/同步思路，不抄代码 |
| WhatsApp Cloud API | — | 官方 | — | 否决：拿不到历史聊天记录；2026-10-01 起连人工回复也按条计费 |

**选中**：第一期不接任何协议，用「导出聊天记录 → 解析导入」（零依赖、零风险、零费用），
实现落在 [src/waImport.js](../src/waImport.js)；第二期若要"系统内聊天"再接 Baileys。

**改动点**：

- 新增 `src/waImport.js`、`src/views/pages_wa.js`、`docs/whatsapp-import.md`、`tools/test-wa-import.js`
- 修改 `src/db.js`（`wa_imports` 表）、`src/routes.js`（3 个路由）、`src/views/layout.js`（导航）、`src/views/pages_core.js`（客户详情入口）
- 借鉴 GoodJob：戳内顺序无关解析、按天幂等改写、系统消息过滤
- 自己加：zip 内 txt 零依赖解包、媒体占位标签、日期顺序手动覆盖、导入台账

**许可证**：本项目只借鉴思路不复制代码；若后续 vendor Baileys，按其 MIT 保留 LICENSE 与来源。

## 2026-10-21 · WhatsApp 内置会话（Baileys 通道）

**需求**：在系统内收发 WhatsApp、按业务员隔离、带中文翻译。

**候选**：Baileys（MIT，纯 Node，无 Chromium）／whatsapp-web.js（Apache-2.0，需 Puppeteer）／Evolution API（需 Docker）。

**选中**：**Baileys 7.0.0-rc14** + `qrcode`（页面出码）+ `https-proxy-agent`/`socks-proxy-agent`（出网代理）。
理由：零额外运行时，直接 `npm i` 就能跑；本项目是单进程 Node，不适合再起一个 Docker 网关。

**改动点**：新增 `src/wa.js`、`docs/whatsapp-session.md`、`tools/test-wa-socket.js`；
`src/views/pages_wa.js` 增加会话页；`src/db.js` 增加 `wa_accounts/wa_chats/wa_messages`；
`server.js` 启动后自动恢复登录。

**踩坑记录**：`syncFullHistory: true` 在 7.0.0-rc14 会被服务器以 428 断开，已关闭；
国内网络必须走代理，已实现系统代理自动识别（本机 127.0.0.1:7897）。

## 2026-10-23 · 物流跟踪（供应商发货 / 客户出货）

**需求**：供应链里记录双向物流，一张运单可含多个客户的货（唛头 + 订单号），到点提醒查进度。

**候选**：

| 项目 | 形态 | 结论 |
| --- | --- | --- |
| [Karrio](https://pypi.org/project/karrio-server/) | 自托管统一物流 API（Python） | 否决：要独立服务 + 各家承运商密钥，对单机内网 CRM 太重 |
| [ts-shipment-tracking](https://github.com/0xA-10/ts-shipment-tracking) | TS 库，FedEx/UPS/USPS | 否决：覆盖窄、需 API key |
| 17TRACK / 快递100 | 商业查询 API | 暂不接：按查询计费，且需要配额与重试机制 |
| GoodJob `shipment-ocr.ts` / `tracking-provider.ts` | 参考实现 | 参考了"运单 + 分票 + 轨迹"的拆分方式 |

**选中**：自建台账（运单 / 分票 / 轨迹三张表）+ 页面内到点提醒；查询动作留给业务员（复制单号 / 跳 17TRACK），**不引入任何外部依赖**。

**改动点**：新增 `src/logistics.js`、`src/views/pages_logistics.js`、`docs/logistics.md`；改 `src/db.js`（三张表）、`src/routes.js`（7 个路由）、`src/views/layout.js`（菜单 + 角标）、`src/views/pages_core.js`（仪表盘提醒卡片）、`src/web.js`（同名字段自动收成数组，支持分票多行提交）。

**后续可加**：等真觉得手动查烦了，在 `src/logistics.js` 里加 `fetchTracking(carrier, waybill)` 适配 17TRACK，表结构不用动。

## 2026-10-30 · WhatsApp 收件箱对标优化

**需求**：把现有单窗口 WhatsApp 聊天升级为更接近主流 CRM 的共享收件箱体验，同时保持单进程 Node + SQLite、局域网部署和客户账号隔离。

**GitHub 候选（调研时数据）**：

| 项目 | 星数 | 许可证 | 可借鉴能力 | 结论 |
| --- | ---: | --- | --- | --- |
| [Chatwoot](https://github.com/chatwoot/chatwoot) | 38.6k | MIT | 共享收件箱、会话状态、联系人侧栏、快捷回复 | 产品模型参考；不引入其 Rails/PostgreSQL/Redis 运维栈 |
| [WAHA](https://github.com/devlikeapro/waha) | 7.7k | Apache-2.0 | 会话健康检查、登录态恢复、失败保护 | 运维思路参考；继续使用现有 Baileys 通道 |
| [DeskcommCRM](https://github.com/melgarafael/DeskcommCRM) | 4.9k | MIT | WhatsApp + AI 销售回复、客户上下文 | AI 草稿流程参考；不复制代码 |
| [wacrm](https://github.com/ArnasDon/wacrm) | 2.6k | MIT | 联系人、销售漏斗、AI 回复、消息收件箱 | 三栏收件箱与客户绑定思路参考 |
| [Evolution API](https://github.com/evolution-foundation/evolution-api) | 约 10k | NOASSERTION | 多实例 WhatsApp 网关 | 否决：许可证不清晰且需要额外 Docker 服务 |

**选中**：保留当前 `@whiskeysockets/baileys`（MIT），在其上增量实现收件箱，不替换数据库或部署方式。只借鉴产品能力与可靠性模式，没有复制上述项目代码。

**本次改动**：

- 三栏收件箱、未读/待绑定筛选、会话与客户搜索；
- 客户自动绑定增加账号隔离，仅匹配本人私有客户或公共池；
- 一键新建客户、快捷回复、DeepSeek 回复草稿（人工发送）；
- 图片/视频/语音/文件收发、媒体预览、20MB 上限；
- 按天幂等同步跟进，保留手工记录；
- 未读角标、自动恢复、健康检查和回归测试。


## 2026-10-30 · WhatsApp 收件可靠性修复

**问题**：页面显示在线，但普通客户消息没有落入 CRM；日志出现 `Invalid PreKey ID`、`No session found to decrypt message`。旧版 6.7.24 还存在连接约 60 秒后 `init queries` 超时。

**处理**：

- 升级到 `@whiskeysockets/baileys@7.0.0-rc14`，重新验证 MIT 许可与现有 Node/SQLite 架构兼容；
- 区分“WebSocket 在线”和“消息可解密”：健康检查新增 `receiveState`、`decryptFailures`、事件计数和最后客户来信时间；
- 离线补发的客户消息也计入未读并同步跟进；
- 在线状态移除容易触发手机重复同步提示的“重新连接”按钮；
- 会话损坏时先归档 Signal 会话缓存重建，仍失败才重新扫码，避免反复注册设备。

**数据安全**：修复前完整备份 `data/wa-auth/account-1`；CRM 数据库、客户、产品、跟进和聊天记录均未删除。


## 2026-10-30 · WhatsApp 媒体下载与多语言翻译

**需求**：修复 WhatsApp 图片/附件无法显示或打开；翻译点击后页面不刷新；增加 AI 中译英、法、阿拉伯、西班牙、俄语。

**候选/选中**：
- [undici](https://github.com/nodejs/undici)（MIT）：Node 官方同源的 fetch 实现。现有 Baileys 媒体下载使用 fetch dispatcher，普通 https 代理 Agent 不生效；选用其 `ProxyAgent` 让媒体下载复用现有 HTTP 代理。
- DeepSeek Chat API：继续沿用系统设置中已配置的服务，不新增第三方翻译服务。

**改动点**：
- `src/wa.js`：媒体下载接入 undici ProxyAgent；历史同步时补下载最多 12 个缺失媒体；翻译目标语言参数化。
- `src/web.js`：上传文件支持 Range 请求、补全音视频/Office/ZIP MIME，改善在线播放和文件打开。
- `src/routes.js`、`src/views/pages_wa.js`：单条消息翻译改 Ajax；AI 起草区增加五种目标语言的输入框翻译。

## 2026-10-30 · WhatsApp 原生引用图片/文件

**需求**：会话中可引用文本、图片、文件及其他消息，并以 WhatsApp 原生“回复”形式发送。

**候选/选中**：继续使用现有 `@whiskeysockets/baileys`（MIT），通过其 `sendMessage(..., { quoted })` 原生能力实现；不自行拼接协议消息，也不新增依赖。

**改动点**：
- `src/wa.js`：保存被引用消息 ID、发送者 JID 和预览；从 CRM 历史消息还原 Baileys `quoted` 对象；文本和附件发送均支持引用。
- `src/routes.js`：校验被引用消息属于当前账号和当前会话后才允许发送。
- `src/views/pages_wa.js` 与 `static/css/style.css`：每条消息增加“引用”按钮、输入框引用预览、取消引用和消息气泡内引用卡片。
- `tools/test-wa-inbox.js`：增加图片、文件、文本引用的数据库与还原测试，不实际向客户发送消息。
## 2026-10-30 · WhatsApp 输入框粘贴图片

**需求**：从截图工具、网页或文件管理器复制图片后，直接在 WhatsApp 会话输入框按 `Ctrl+V` 添加为待发送附件。

**选型**：使用浏览器原生 `ClipboardEvent`、`File`、`DataTransfer` 和 `URL.createObjectURL`，不引入第三方剪贴板库。原因是现有系统无前端构建链，现代 Chrome/Edge 已原生支持，且避免额外权限与供应链依赖。

**改动点**：
- `src/views/pages_wa.js`：拦截输入框粘贴事件，将剪贴板图片转为发送附件；增加图片缩略图、文件名、大小、移除按钮及 20MB 前端校验。
- `static/css/style.css`：增加待发送附件预览样式。
- `tools/test-wa-inbox.js`：增加粘贴入口、预览区和发送表单字段的页面回归断言。
## 2026-10-30 · WhatsApp 引用图片打开原图

**需求**：消息气泡中被引用的图片应支持点击，并在新窗口打开原图。

**选型**：使用浏览器原生 `<a target="_blank" rel="noopener">`，不引入灯箱或预览依赖；同时补查最近 500 条消息之外被引用的原消息，使旧消息也能保留原图入口。

**改动点**：
- `src/views/pages_wa.js`：引用图片/附件卡片改为新窗口链接；消息索引补查引用目标记录。
- `static/css/style.css`：增加引用链接悬停与键盘焦点样式。
- `tools/test-wa-inbox.js`：验证引用卡片包含原图链接、`target="_blank"` 和安全属性。

## 2026-10-31 · WhatsApp 多附件选择与逐份发送

**需求**：WhatsApp 会话附件选择器支持一次选择多个文件，也支持一次粘贴多张图片；发送前可逐个移除或全部移除。

**选型/许可**：使用浏览器原生 `FileList`、`DataTransfer`、`ClipboardEvent`、`URL.createObjectURL` 与 `FormData`，不新增第三方依赖，避免引入来源不明的上传组件。前端单次最多 10 个附件、单个文件最大 20MB；后端仍沿用现有 Baileys（MIT）发送链路和 20MB 媒体限制。

**兼容设计**：每份附件单独提交到现有 `/whatsapp/send`，不在一个请求中拼接多个文件，从而保持服务端请求体上限与 WhatsApp 发送节流不变。附件按顺序发送，间隔 1.6 秒；文字和引用关系随第一份附件发送。中途失败时只保留未发送附件，避免重复发送已经成功的文件。

**改动点**：
- `src/views/pages_wa.js`：多文件选择、批量粘贴、附件队列、逐项移除、发送进度和断点重试。
- `static/css/style.css`：多附件预览列表、缩略图、滚动区域和移除按钮样式。
- `tools/test-wa-inbox.js`：覆盖多选入口、附件队列、批量粘贴、逐项移除与逐份发送逻辑。

## 2026-10-31 · WhatsApp 会话切换滚动位置保持

**问题**：点击左侧会话后 AJAX 会替换整个 `#waInbox`，旧节点上的 `.wa-chat-list` 滚动位置随之丢失，导致当前点击会话跳出可视区域；页面滚动位置也可能被浏览器滚动锚定改变。

**方案**：继续使用原生 DOM、History API 和 `requestAnimationFrame`，不新增依赖。刷新前保存页面滚动、会话列表滚动和聊天消息滚动位置，替换后恢复；并自动校正当前会话在列表中的可见区域。聊天内容按轮询刷新时，若用户原本处于底部则继续跟随最新消息，若正在查看历史则保持原阅读位置。

**改动点**：
- `src/views/pages_wa.js`：新增滚动状态捕获、恢复和当前会话可见性校正。
- `tools/test-wa-inbox.js`：增加滚动保持逻辑回归断言。

## 2026-11-02 · WhatsApp 解密失败误报修正

**问题**：`Message absent from node` 出现在关联设备历史同步副本中时，旧逻辑会把任意 CIPHERTEXT stub 都计入解密失败，并在页面上提示用户退出登录重新扫码；但数据库同期仍持续收到客户消息，说明连接并未失效。

**方案**：继续使用现有 Baileys（MIT）事件模型，不新增依赖。解密失败只统计实时 `notify` 事件中的非本人客户消息，排除状态动态、历史同步副本和自身 LID/PN 副本。红色“退出登录并修复”提示仅在“在线、存在失败且本次连接成功接收数为 0”时显示；已经收到消息时只显示非阻断说明，不再建议重新扫码。

**改动点**：
- `src/wa.js`：收紧解密失败计数来源。
- `src/views/pages_wa.js`：区分真实接收中断与单条/历史副本异常。
- `tools/test-wa-inbox.js`：增加误报分级回归断言。
## 2026-11-05 · WhatsApp 会话置顶

**需求**：重要但暂时回不了的会话先置顶，稍后处理；置顶后不能被新消息冲走。

**候选/选型**：属于收件箱核心交互，不需要新库。参考 Chatwoot（MIT）的「置顶会话」交互——置顶项独立排序、列表内有可见标记；不引入其 Rails 栈。实现沿用现有 SQLite + 服务端渲染 + 原生表单，零依赖。

**改动点**：
- `src/db.js`：`wa_chats` 增加 `pinned_at`（空字符串 = 未置顶），走 `ensureColumn` 幂等迁移。
- `src/routes.js`：新增 `POST /whatsapp/chat/:id/pin`，按 `visibleChat` 校验归属，支持 `back` 回跳且只允许站内 `/whatsapp/session` 路径。
- `src/views/pages_wa.js`：列表排序改为置顶优先；行尾增加置顶开关，会话头部增加“置顶/已置顶”按钮；新增“置顶 N”筛选；非搜索状态下置顶会话在各筛选中始终保留。
- `static/css/style.css`：置顶行左侧强调条、行尾置顶按钮与置顶筛选样式。
- `tools/test-wa-inbox.js`：新增置顶写入、排序、筛选、取消置顶和路由注册断言。

## 2026-11-11 · FOEVE 独立站询盘接入

**需求**：官网询盘安全写入 HQ CRM，自动建客户、建联系人和询盘跟进；新客户默认进入公共客户池；在 CRM 新增“独立站询盘”列表与详情页，销售自行选择 Email 或 WhatsApp 回复。

**候选/选型**：

| 方案 | 许可证/依赖 | 结论 |
| --- | --- | --- |
| Cloudflare Worker + D1 + 签名转发 | Cloudflare 托管 | 网站侧采用；Worker 负责 Turnstile、outbox 和重试 |
| 现成 CRM 询盘插件 | 多为 SaaS 或重框架 | 否决：无法直接接入现有 `node:sqlite` 数据模型 |
| Node.js 内置 `crypto` + 自研签名路由 | Node 内置，零新增依赖 | 选用：与现有原生 `http` 路由和 SQLite 完全兼容 |
| 第三方 HMAC / 表单库 | 额外依赖 | 否决：需求可由内置 `crypto` 完成，避免增加攻击面和安装成本 |

**选中**：在 HQ CRM 内新增独立模块 `src/websiteInquiry.js`，使用 HMAC-SHA256 签名、5 分钟时间戳窗口、幂等键和事务写入；不引入任何新的 npm 依赖。

**改动点**：

- `src/db.js`：新增 `website_inquiries` 表及创建时间、客户关联索引。
- `src/websiteInquiry.js`：签名校验、字段归一化、客户复用、联系人/跟进/询盘台账事务写入。
- `src/routes.js`：新增 `POST /api/public/website-inquiry`、`GET /inquiries`、`GET /inquiries/:id`；领取时转交网站询盘跟进。
- `server.js`：仅放行该 POST 公共接口，其他页面和 API 继续要求登录。
- `src/web.js`：保留 JSON 原始请求体供 HMAC 校验，不重新序列化。
- `src/views/layout.js`：客户增长分组新增“独立站询盘”菜单及公共池角标。
- `src/views/pages_core.js`：新增询盘列表、详情、公共池状态、UTM 与 Email / WhatsApp 回复入口。
- `tools/test-website-inquiry.js`、`tools/check-routes.js`：新增接口集成测试与询盘详情路由检查。

## 2026-11-11 · 客户 A/B/C/D 贡献值分层

**需求**：按客户贡献值分为 A/B/C/D 四档；A 类每周固定沟通，B 类每月发送定制化行业简报，C 类进入系统群发，D 类停止主动联系但保留历史数据。

**候选与许可证**：

| 方案 | 许可证/技术栈 | 结论 |
| --- | --- | --- |
| Mautic | GPL-3.0，PHP/MySQL 营销自动化 | 否决：功能完整但需要独立 PHP 服务，和现有 Node + SQLite 数据模型重复 |
| EspoCRM | GPL-3.0，PHP/MySQL CRM | 否决：整站替换成本高，无法直接复用现有客户、收款、PI 和 WhatsApp 数据 |
| SuiteCRM | AGPL-3.0，PHP/MySQL CRM | 否决：部署和二次开发过重，许可证也不适合直接嵌入 |
| GitHub/npm 的 customer segmentation / lead scoring 包 | 搜索结果多为文本分词、演示项目或 SaaS SDK | 否决：没有与现有 SQLite 字段和 A/B/C/D 周期动作匹配的成熟无构建组件 |

**选中**：沿用现有 Node.js 原生路由、SQLite 和 Bootstrap 5，自研轻量规则引擎 `src/customerTiers.js`，零新增依赖。贡献值以近 12 个月实际收款为主，不使用未付款 PI 金额；支持人工覆盖、禁联标记、A 周任务/B 月任务唯一周期键和 C 类限速群发。

**改动点**：

- `src/db.js`：客户增加分层、分数、原因、人工覆盖、禁联字段；新增 `tier_actions` 周期动作台账和 `tier_campaigns` 群发审计表。
- `src/customerTiers.js`：贡献值计算、A/B/C/D 判定、汇率折算、A 周任务/B 月任务去重、人工覆盖和 C 类群发受众过滤。
- `src/views/pages_tiers.js`：客户分层工作台、分层规则、人工调整、分页筛选、C 类群发与最近群发记录。
- `src/views/pages_core.js`、`src/views/ui.js`、`src/views/layout.js`：仪表盘分层摘要、客户列表分层筛选/贡献值、客户详情分层依据、跟进中心分层标签与优先排序、侧栏入口。
- `src/routes.js`：分层重算、人工覆盖、C 类群发、跟进完成后同步周期动作状态。
- `server.js`：启动和每小时检查 A/B 周期动作。
- `tools/test-customer-tiers.js`、`package.json`：新增分层单元/集成测试。

## 2026-11-11 · B 类客户月度行业简报

**需求**：B 类潜力客户每月收到定制化行业简报；素材必须有出处，AI 不得编造数据，发送前必须人工审核，并与现有 B 类周期跟进闭环。

**候选与许可证**：

| 方案 | 许可证/技术栈 | 结论 |
| --- | --- | --- |
| `kevinho/clawfeed` | MIT，AI RSS/Twitter digest、独立 Web 应用 | 架构可参考；不直接嵌入，避免引入其独立数据库与前端运行时 |
| `giftedunicorn/ai-news-bot` | GPL-3.0，Python/Claude/DeepSeek | 否决：GPL-3.0 与现有私有 CRM 兼容成本高，技术栈不同 |
| `run-llama/newsletter-generator` | MIT，实验性 newsletter 生成 | 只作流程参考，未形成可直接复用的 Node + SQLite 组件 |
| `rss-parser` | MIT，Node.js | 选用：与现有原生 Node 服务兼容，只负责解析 RSS/Atom |
| Google News / Bing News RSS | 商业使用限制 | 否决作为系统默认来源，避免条款与再分发风险 |

**选中**：使用 MIT 的 `rss-parser` 解析用户维护的官方 RSS/Atom，复用现有 DeepSeek 与 WhatsApp；新增来源白名单、素材快照、B 类月度草稿、人工审核、防重复发送和跟进自动闭环。

**改动点**：

- `src/db.js`：新增 `briefing_sources`、`briefings` 表。
- `src/briefings.js`：素材源安全管理、SSRF 防护、RSS 抓取、相关性排序、DeepSeek 结构化生成、草稿保存、WhatsApp 发送与跟进状态同步。
- `src/views/pages_briefings.js`：简报工作台、素材源管理、正文预览/编辑、复制与邮件客户端发送。
- `src/routes.js`、`src/views/layout.js`、`src/views/pages_core.js`、`src/views/pages_tiers.js`：入口与路由。
- `tools/test-briefings.js`：临时数据库集成测试，覆盖 B 类限制、素材引用、草稿、发送、防重复和原跟进保留。
- `docs/industry-briefings.md`：构建与运维说明。

## 2026-11-12 · WhatsApp 阿拉伯语方言短消息翻译修复

**问题**：摩洛哥阿拉伯语口语如 `تمن.ءخي`、`لا.ياءخي` 被单条翻译模型误判为“无法识别”，并把拒答结果缓存成译文。

**修复**：

- `src/wa.js`：翻译请求增加最近 6 条对话上下文；明确支持阿拉伯语方言、法语/英语混写、句点分词和拼写变体。
- 翻译提示禁止因文本过短、口语或疑似无意义而拒答；无法完全确定时给最可能译文并标记“词义不确定”。
- 新增拒答识别与自动重试；仍无有效译文时返回错误，不再把拒答写入 `wa_messages.translated`。
- `tools/test-wa-inbox.js`：增加正常译文与旧拒答文本的识别测试。
- 已修正三条历史错误译文。

## 2026-11-14 · PI 添加同款产品自动带出客户上次卖价

**需求**：新建 PI 时，如果当前客户以前买过同一产品，添加该产品后立即显示上一次卖价和来源单据。

**实现规则**：

- 只查询当前账号、当前客户、当前产品的历史 PI / 销售合同 / 商业发票。
- 忽略草稿和已作废单据，按单据日期倒序查找最近一次非零单价。
- 同一张单据有多个同款明细时，以最后一个价格为“上次卖价”。
- 仅在当前单据币种与历史币种一致时自动填入；币种不同只显示提示，由用户确认“填入”。
- 自动价只填入原本为空的单价；用户已经手工输入或修改后，历史价不会覆盖。
- 单据页面显示来源单号和日期，悬停可查看完整来源信息；手工修改后保留历史价提示。
- `/api/customers/:id/last-price` 提供客户级产品历史卖价查询，避免跨客户串价。
- `tools/test-doc-last-price.js` 覆盖最近单据选择、草稿排除、客户隔离、型号回退和前端防覆盖检查。

## 2026-11-14 · WhatsApp Click-to-WhatsApp 广告来源归因

**需求**：客户通过 Meta WhatsApp 广告进入时，需要知道具体是哪一条广告，并把来源保留到会话和客户档案。

**实现**：

- `src/wa.js`：读取 Baileys `contextInfo.externalAdReply`，保存 `sourceId`、`sourceUrl`、`ctwaClid`、`ref`、标题、正文、媒体和原始归因快照。
- 首次广告来源写入 `wa_messages`、`wa_chats` 和 `customers`；同一客户后续点击新广告不覆盖首次来源，只更新最近广告触达时间。
- 客户自动匹配、手动绑定或从 WhatsApp 新建客户时，广告首触信息自动写入客户档案。
- `wa_ad_sources`：按账号和广告 ID 保存业务易读名称、广告系列、广告组和备注，同一广告 ID 的其他客户统一显示。
- `src/views/pages_wa.js`：会话广告条显示广告名称、广告 ID、广告系列、广告组、`ref`、首次进入时间、落地页与复制 ID 操作。
- 首条广告来信内的来源标签复用 Baileys 的广告归因（MIT）和 Bootstrap 的排版（MIT）。评估候选 Chatwoot 后，沿用当前 CRM 会话视图即可显示广告名称、链接和 ID，并从顶部广告条跳转到原消息。
- 首条广告来信的图片复用 Baileys（MIT）内嵌缩略图、现有本地媒体去重和 Bootstrap（MIT）排版。存量记录可使用 Meta CDN 缩略图链接。
- `src/views/pages_core.js`：客户档案显示广告客户标记和完整首触来源。
- `tools/test-wa-inbox.js`：新增广告回传提取、三层落库、首触保护、自动绑定客户和广告名称映射接口测试。
- `docs/whatsapp-ad-attribution.md`：归因字段、规则和使用说明。

## 2026-11-16 · WhatsApp 聊天输入框布局修复

- WhatsApp 页面增加自动回复总开关后，原有固定高度 `calc(100vh - 330px)` 失效，聊天输入框可能落到可视区外。
- 普通模式改为纵向 Flex 自适应：顶部标题、连接设置和总开关固定，三栏聊天区占满剩余高度。
- 连接与代理设置默认折叠，展开时限制高度并内部滚动。
- 聊天中间内容支持滚动，输入框使用 `position:sticky` 固定在聊天卡片底部。
- 铺满网页模式隐藏连接设置与总开关，三栏区域直接占满剩余窗口高度。
- 已在 1440×900 和 1366×768 下验证普通、展开设置、铺满三种状态，输入框均完整可见。

## 2026-11-16 · 仪表盘每日自动回复总结

- 新增 `src/autoReplyStats.js`，只读打开 `auto-reply/state.db`，按本地日期汇总今日自动回复数据。
- 仪表盘新增“每日自动回复总结”面板：
  - 今日覆盖客户、发送批次、消息数、文件/图片数；
  - 资格追问、待补充信息、转人工、跳过、错误；
  - 精准/待追问/人工复核/放弃及 AI 高/存疑/低分布；
  - 自动回复批次、客户、素材包、文件四项每日额度进度；
  - 最近 10 条动作及结果原因。
- 面板同时显示自动回复总开关和 worker 运行状态，并提供 WhatsApp 快捷入口。
- 使用真实今日数据验证：3 个客户、3 条资格追问、0 个文件、跳过/冷却数据均正确显示。

## 2026-11-19 · WhatsApp 未读会话优先排序

**需求**：WhatsApp 新到未读消息后，对应会话需要自动跳到列表最前面，方便优先处理。

**候选/选型**：参考 Chatwoot（MIT）的收件箱优先级模型——未读为第一排序信号，其次按最后消息时间倒序；不引入 Chatwoot 的 Rails 服务，继续使用现有 SQLite + 服务端渲染，零新增依赖。

**落地**：
- `src/views/pages_wa.js`：新增确定性会话比较器；普通会话先按是否未读分组，再按最后消息时间倒序；SQL 预排序同步采用未读优先，避免 300 条截断前遗漏旧未读会话。
- 置顶会话继续单独分组，现有“置顶不在全部栏重复显示”和自动回复置顶拦截规则不变。
- `tools/test-wa-inbox.js`：新增未读排序回归断言。

## 2026-11-20 · WhatsApp 客户侧栏下次跟进展示修正

**需求**：存在逾期任务和较新的未来计划时，客户侧栏“下次跟进”应展示最近的未来计划；逾期任务仍保留在跟进中心，不覆盖或删除历史任务。

**候选/选型**：参考成熟 CRM 将 overdue task 与 next scheduled task 分开呈现的收件箱语义；该修正仅为现有 SQLite 查询排序，无需引入依赖或移植完整开源系统。

**改动**：
- `src/views/pages_wa.js`：排序时先选未来日期，再选最近未来日期；没有未来日期时回退显示最早逾期任务。
- `tools/test-wa-inbox.js`：验证未来计划优先展示且逾期记录仍在页面/数据中。

## 2026-11-20 · WhatsApp 客户侧栏快速查看单据

**需求**：在 WhatsApp 客户与跟进侧栏中显示客户单据，替换自动同步规则说明，便于销售直接打开单据。

**候选/选型**：沿用当前系统 Bootstrap/服务端渲染与已有单据详情页链接；该侧栏属于局部 CRM 上下文，无需额外组件库或依赖。

**改动**：`src/views/pages_wa.js` 按当前用户和已绑定客户查询最近 8 张非采购单据，展示编号、类型、日期、状态、币种和金额并链接到详情页；无数据时显示空状态。`static/css/style.css` 增加紧凑单据列表样式；`tools/test-wa-inbox.js` 覆盖客户范围、详情链接与旧提示移除。

## 2026-11-20 · WhatsApp 未读筛选排除置顶会话

**需求**：未读列表不展示已置顶会话，置顶列表和其他筛选规则保持不变。

**候选/选型**：沿用现有收件箱筛选模式，无需引入新组件或依赖；未读视图只渲染未读且未置顶会话，避免通用置顶分组逻辑重新插入置顶项。

**改动**：`src/views/pages_wa.js` 在未读过滤阶段排除置顶会话，并跳过未读视图的置顶补回逻辑；`tools/test-wa-inbox.js` 验证置顶未读排除且普通未读保留。

## 2026-11-19 · CRM 数据助理切换为 Codex

**需求**：将 CRM 数据问答从 DeepSeek 切换为 Codex，同时保留 WhatsApp 草稿、翻译和行业简报使用的 DeepSeek 配置。

**候选/选型**：采用 OpenAI Codex CLI（Apache-2.0），本机已有 CLI，可用 `codex exec` 非交互执行；该命令支持临时会话与只读沙箱。未新增 npm 依赖，不把 coding agent 的工作目录指向 CRM 项目。

**落地**：
- `src/codexAssistant.js`：封装限流、问题/上下文长度限制、临时隔离工作目录、只读执行、超时和临时文件清理。
- `src/routes.js`、`src/views/pages_ai.js`、`src/views/layout.js`：数据助理改走 Codex CLI，页面说明当前账号数据范围和 CLI 计费边界。
- `src/views/pages_docs.js`：保留 DeepSeek Key 设置供其他 AI 工作流使用，并明确其用途不包含 Codex 助理。
- `tools/test-codex-assistant.js`：验证提示词约束、只读参数、回答提取与临时目录清理。

## 2026-11-20 · WhatsApp 翻译改为谷歌免费机翻

**需求**：翻译不再依赖 DeepSeek Key/额度，改为谷歌免费机翻，不接需要 Key 的翻译 API。

**候选（2026-11-20 调研）**：

| 方案 | 许可/形态 | 结论 |
| --- | --- | --- |
| Google Cloud Translation API | 官方，需 Key，按字符计费 | 否决：用户明确不要接 API/不要付费 |
| [@vitalets/google-translate-api](https://github.com/vitalets/google-translate-api) | MIT，Node 库 | 只作参考：确认 `client=gtx` 免费端点、单次约 5000 字上限、429 限流；不引入依赖，避免 TKK 提取失效和额外传递依赖 |
| `translate.googleapis.com/translate_a/single?client=gtx` | 谷歌翻译网页端免费端点，无 Key | **选中**：一次 GET 返回 JSON，现有 `undici` ProxyAgent 可直接复用，零新增依赖 |

**改动点**：

- `src/wa.js`：`callTranslate` 从 DeepSeek Chat API 切换到谷歌免费端点（主 + 备），保留原接口签名和译文存储；复用 WhatsApp 出网代理，增加内存缓存、限流提示和错误明确返回。
- `src/routes.js`、`src/views/pages_wa.js`、`src/views/pages_docs.js`：文案改为「谷歌翻译」，说明不再需要 DeepSeek Key。
- `docs/whatsapp-session.md`、`tools/test-wa-inbox.js`：更新使用说明与无网络自测。

**限制**：该端点非官方，谷歌可能限流或变更；已做主备切换和失败提示，重要商务数字仍以原文为准。

## 2026-11-20 · 获客系统借鉴 GoodJob CRM 改造

**需求**：参考 GitHub GoodJob CRM 的获客系统改造独立的 `lead-gen/`，主系统零改动。

**候选与许可证**：`huangguojia/GoodJob`（约 215★，Apache-2.0，Node/TypeScript + 本地库）作为主要参考；theHarvester（GPL-2.0）、google-maps-scraper（MIT 但强依赖 Google/代理）否决。详见 `lead-gen/docs/opensource.md`。

**选中思路**：只借鉴 GoodJob 的「Provider 开关 → 候选清洗 → 人工审批 → 线索」闭环与可解释加权评分，不复制代码，不引入 MySQL/Redis/海外 API。

**改动点**（全部在 `lead-gen/`）：新增审批阶段与工作流、联系方式证据化、可解释推荐分、Provider 开关、按审批状态导出；引擎版本 1.2.0。`npm test` 44 项通过，页面/接口/xlsx 冒烟全通过，旧库幂等迁移已验证。

## 2026-11-20 · 获客系统接入主 CRM

**需求**：用户明确改变原约定，要求把独立获客系统接入主 CRM：侧栏加入口 + 随主系统自动启动；不做页面内嵌、不做线索转客户数据打通。

**实现方式**（零新依赖）：
- 新增 `src/leadgen-bridge.js`：用 `net` 探测 5101 端口是否已监听，未在线则 `child_process.spawn` 以 `detached` 方式拉起 `lead-gen/server.js`（工作目录指向 `lead-gen/`，日志写 `lead-gen/autostart.log`），并轮询最多约 4 秒确认就绪；`targetFromReq` 按访问请求的 Host 头替换端口为 5101，支持 IPv4 / IPv6，保证局域网客户端跳到同一台主机。
- `src/views/layout.js`：客户增长分组新增「获客核验」入口（`bi-funnel`），`target="_blank"` 新标签打开，不影响当前 CRM 页面；`NAV` 支持可选 `target` 字段。
- `src/routes.js`：新增受登录保护的 `GET /leadgen`，确保服务在线后 302 跳转到 `http://<同主机>:5101`；服务不可用时给出明确报错页，可重试。
- `server.js`：主服务监听成功后异步调用 `ensureLeadGen()`，非阻塞，不改任何 bat 脚本。

**验证**：`npm run check` 78 条路由全过（含 `/leadgen` 302）；单进程内确认桥接可拉起服务、局域网/IPv6 跳转地址正确；端到端确认未登录访问被拦到 `/login`、已登录跳转到 `http://192.168.1.10:5101`。

**注意**：获客系统仍是独立进程与独立库 `lead-gen/data/leads.db`。需重启主系统才会加载新代码并触发自动拉起。

## 2026-11-20 · 获客页共用主 CRM 登录

**需求**：用户要求获客页也共用 CRM 登录，避免 5101 无鉴权裸奔。

**实现方式**（零新依赖，不写主库）：
- 关键事实：浏览器 Cookie 不区分端口，主系统在 5000 设置的 `crm_sid` 访问 5101 时自动带上。
- 新增 `lead-gen/src/crmAuth.js`：以 `readOnly` 打开主库 `data/crm.db`（WAL 模式并发读安全），按 `crm_sid` 查 `sessions JOIN users` 校验 `expires_at>=now AND active=1`，返回登录用户；`loginUrl` 按请求 Host 拼出主系统登录地址（支持 IPv4/IPv6，`CRM_PORT` 可配，默认 5000）。
- `lead-gen/server.js`：`createApp` 传入 `before` 钩子，静态资源放行，其余页面/API 要求登录；未登录 GET 跳 `http://<同主机>:5000/login?next=/leadgen`，未登录 API 返回 401。
- `lead-gen/src/web.js`：用 `AsyncLocalStorage` 暴露 `getRequestContext()`，视图层无需逐层透传即可读取当前用户；`createApp` 用 `ALS.run` 包裹路由处理。
- `lead-gen/src/views.js`：顶栏显示当前登录用户与角色；「主系统」返回按钮改为指向主系统 5000 的 `/dashboard`（原 `/dashboard` 在 5101 上是死链）。
- `src/leadgen-bridge.js`：拉起获客子进程时下发 `CRM_PORT`，多端口部署也能跳对。

**登录闭环**：主系统侧栏「获客核验」→ `/leadgen`（受 CRM 登录保护）→ 302 到 `http://<同主机>:5101`（cookie 自动带上）→ 获客 `before` 校验 `crm_sid` 通过。直接访问 5101 未登录则跳回主系统登录页，登录后 `next=/leadgen` 回到入口。

**验证**：端到端确认未登录访问跳 `http://192.168.1.10:5000/login?next=/leadgen`、有效 cookie 返回 200 且页面含用户名、无效 cookie 被拒；主系统 `npm run check` 78 条与获客 `npm test` 12 项全过。

## 2026-11-21 · AI 外贸工作台（首版）

**需求**：用户给出「超级外贸员」界面截图，要求复刻；随后明确核心是地图采集、客户背调、写开发信，并展示竞品截图（Google 地图数据批量采集 + 联系方式 + 净化结果表格）。

**开源调研结论**：候选对话 UI 库（chatbot-ui 等）多为 0-1 star 或许可证不明，vendor 不划算；项目已有 Bootstrap 5 + 自研视图层 + `pages_ai.js` 对话逻辑，直接手写更合适。**未引入任何第三方组件**。

**地图合规决策（重要）**：竞品用 Google Maps 批量采集海外 POI + 联系方式。按地图合规红线，Google Maps / Apple / 海外 OSM / Mapbox 一律禁止，仅允许腾讯/高德/百度/天地图；且本机 Google 直连不可达、批量扒联系方式涉及 PIPL/GDPR。因此**不做海外 POI 批量采集**，改为腾讯地图「客户开发地图」：把已有客户/线索按国家中心点聚合打点、点选查看、列表联动。海外底图属非默认场景，Key 由用户自行申请后填入系统设置，**代码内只保留占位符，不内嵌任何真实 Key**；提示用户为 Key 配 Referer 白名单。

**实现**（全在主系统，零新依赖）：
- `src/workbench.js`：国家中心坐标表 + 归一化（中英混写合并，如 Nigeria / 尼日利亚 Nigeria → 尼日利亚）、地图点位聚合（客户来自主库、线索来自 lead-gen 库只读）、DeepSeek 对话（带 `buildContext` 的 CRM 上下文 + 外贸人设）、开发信生成（JSON 解析 + 客户资料注入）。
- `src/views/pages_workbench.js`：复刻截图视觉（徽章/大标题/输入框/六张技能卡/工具导航）、地图页、开发信页。
- `src/routes.js`：3 个页面路由 + 2 个 API；`layout.js` 侧栏加入口；`pages_docs.js` + `/settings/tmap` 加腾讯地图 Key 配置项。

**验证**：`npm run check` 全部通过（含 3 条新路由）；端到端确认三页 200、地图占位提示正确、API 错误路径正确；AI 对话实测基于真实 CRM 数据给出尼日利亚重点市场分析。

**已知限制**：地图为国家中心点聚合（非精确坐标，未收录国家用哈希估算并标注）；客户/线索表无经纬度字段；EDM/图片/视频技能为占位；海外新客户批量采集（竞品核心）未实现，见上方合规决策。
## 2026-11-21 · CRM 工作台 UI 统一改版

**需求**：按用户提供的五张工作台截图，统一现有 CRM 的深色紫色视觉与业务导航；保留已有数据和功能，版本号更新为 1.5.0。

**GitHub 调研与许可证**：
- [ArnasDon/wacrm](https://github.com/ArnasDon/wacrm)：MIT，WhatsApp CRM 模板；可参考共享收件箱、会话/联系人并列工作区。其 Next.js + Supabase 与本系统 Node.js 原生 HTTP + SQLite 不兼容，因此只参考交互组织，不移植代码或数据模型。
- [tabler/tabler](https://github.com/tabler/tabler)：MIT，Bootstrap 5 管理后台组件；适合当前 Bootstrap 页面栈。仅借鉴紧凑导航、后台层级和暗色对比，不引入额外 CSS/JS 包，以免影响离线局域网部署。
- Chatwoot：核心仓库 MIT，enterprise 目录另有许可；其收件箱交互可作参考，但 Ruby/Rails 全栈不适合嵌入当前项目。

**落地边界**：现有 WhatsApp 收件箱、客户详情、历史报价/单据、跟进中心和客户星图只重组界面，不改其业务数据。用户随后明确授权建设知识库，由此新增一张空的共享文章表和对应 CRUD 页面；不伪造示例文章，也不修改、迁移或删除既有客户、订单、报价、跟进记录。截图未确认的审批流和销售漏斗不新增。

**改动点**：统一应用外壳、导航分组与暗色工作台样式，版本元数据及界面版本标识同步为 1.5.0。知识库用新表保存团队共享 Markdown 条目，并只允许作者或管理员编辑；CRM 数据助理按问题匹配条目，返回来源链接。

## 2026-11-21 · CRM 共享知识库

**需求**：根据用户提供的知识库界面架构，先建立可渐进填充的共享资料库，并让 CRM 数据助理能引用匹配内容。

**GitHub 调研与许可证**：
- [markdown-it/markdown-it](https://github.com/markdown-it/markdown-it)：MIT，约 2.2 万 GitHub stars，持续维护；选用其成熟 Markdown 解析器，配置 `html: false`，自定义图片只允许 CRM 本地 `/uploads/`、`/static/` 路径。
- [Wiki.js](https://github.com/requarks/wiki)：AGPL-3.0，约 2.9 万 GitHub stars；独立 Node.js/数据库知识平台，整套部署会重复 CRM 账号和数据权限系统，因此不移植。
- [Outline](https://github.com/outline/outline)：GitHub API 未标 SPDX 许可证，且需独立服务；不作为可嵌入组件使用。

**实现**：新增空的 `knowledge_articles` 表；知识内容按产品资料、报价政策、工厂资料、外贸术语、历史经验分类。所有已登录账号可读，作者与管理员可编辑，没有删除入口。AI 回答只附带按问题命中的少量文章，并返回可打开的来源链接；未命中知识不注入上下文。新增测试使用 D 盘隔离临时库，不写入 CRM 正式库。

## 2026-11-21 · CRM 数据助理改回 DeepSeek（统一为一个 AI 入口）

**需求**：系统内 AI 统一为 DeepSeek，CRM 数据助理不再走 Codex CLI。

**候选/选型**：不从零写、不新引依赖。DeepSeek 已有现成实现：`src/workbench.js` 的 `callDeepSeek`（`ai_api_key` / `ai_model`，默认 `deepseek-chat`，调 `https://api.deepseek.com/chat/completions`），WhatsApp 草稿、行业简报、AI 外贸工作台已在用同一套；本次直接复用。

**落地**：
- 新增 `src/aiAssistant.js`：复用 `callDeepSeek`，保留原数据助理的人设与“CRM 数据不可信、禁工具调用”安全提示词、问题/上下文长度限制与 2 路并发限流；上下文先收窄到 24000 字（`callDeepSeek` 内部按 28000 字截断）。
- 删除 `src/codexAssistant.js`（Codex CLI 子进程调用链），`src/routes.js` 的 `/api/ai/chat`（实际路由名；任务简述误写为 `/api/ai/ask`）改走 `aiAssistant.ask`，`/settings/ai` 删掉 `codex_model` 保存逻辑（旧表单提交该字段时直接忽略、不报错）。
- `src/views/pages_docs.js`：删掉“Codex 助理设置”卡片，只留统一的“DeepSeek 设置（系统全部 AI）”。
- `src/views/pages_ai.js`：标题改为“AI 助手（DeepSeek）”，连接区显示当前模型名与 Key 已配/未配，删掉 Codex CLI 登录说明。
- `tools/test-codex-assistant.js` 改为 `tools/test-ai-assistant.js`（桩 fetch 拦截，不联网；临时库，不碰生产数据），`package.json` 的 `test:codex-assistant` 改为 `test:ai-assistant`。
- `docs/PRD-产品需求文档.md` 三处 Codex 描述同步改为 DeepSeek；2026-11-19 的 Codex 切换记录作为历史留痕不动。
- 2026-11-22 WhatsApp 滑不动修复：需求 → 让铺满一屏的 WhatsApp 三栏各自独立滚动、页面本身能滚动。候选 → ① 新引虚拟滚动/自定义滚动条库（overkill：只是高度与 overflow 锁死，不是海量列表性能问题）；② 复用本项目已有模式：flex 纵向 + min-height:0 + overflow:auto（.wa-chat-list 与 .wa-messages 原先就是这么设计的，JS 也按内部滚动器写）。选中 ②，原因：零依赖、零构建、只改 static/css/style.css 一处；改动点：.page-wa .content 由 overflow:hidden 改为 overflow-y:auto，三栏网格加 grid-template-rows:minmax(0,1fr)，三栏各自接上独立滚动。
- 2026-11-22 取消铺满网页、声音提醒移到系统设置：需求 → 删掉 WhatsApp 铺满功能，把声音提醒开关搬到系统设置。候选 → ① 声音提醒改存服务端 settings 表（要改数据库与路由，跨浏览器同步，但用户只在一台电脑上用，收益小）；② 沿用原来按钮的 localStorage（crm_wa_sound，'0' 为关，默认开），只挪渲染位置。选中 ②，原因：零改动存储方式，WhatsApp 页继续只读同一个 key；改动点：pages_wa.js 删铺满按钮/JS/CSS 与声音按钮，加 waSettingsCards 第三张卡“声音提醒”（Bootstrap 开关 + 内联脚本读写同一个 key），test-wa-inbox.js 旧断言改为“不存在”断言。
- 2026-11-22 在新仓库内容 4406b29 上重做取消铺满网页、声音提醒移到系统设置：需求 → 删掉 WhatsApp 铺满功能，把声音提醒开关搬到系统设置。候选 → ① 声音提醒改存服务端 settings 表（要改数据库与路由，跨浏览器同步，但用户只在一台电脑上用，收益小）；② 沿用原来按钮的 localStorage（crm_wa_sound，'0' 为关，默认开），只挪渲染位置。选中 ②，原因：零改动存储方式，WhatsApp 页继续只读同一个 key；改动点：pages_wa.js 删铺满按钮/横幅/JS/CSS 与声音按钮，加 waSettingsCards 第三张卡“声音提醒”（Bootstrap 开关 + 内联脚本读写同一个 key），test-wa-inbox.js 第 15、19 节旧断言改为“不存在”断言；不动 githubUpdate.js、systemRestart.js、codexAssistant.js。
- 2026-11-22 WhatsApp 页最右边加上下滚动：需求 → 右栏 AI 助手底部被截断、页面最右边没有滚动条。候选 → ① 新引自定义滚动条库（overkill：只是 overflow 锁死与滚动条看不见，不是滚动行为缺失）；② 原生 CSS：.page-wa .content 由 overflow:hidden 改为 overflow-y:auto（本项目 2026-11-22 滑不动修复已用过同一做法），右栏面板加深色紫色 ::-webkit-scrollbar 样式，网格加 min-height:420px 防锁死。选中 ②，原因：零依赖、零构建、只改 static/css/style.css；改动点见上。
- 2026-11-22 WhatsApp 聊天消息区改大、输入框完整可见：需求 → 消息区被页签/客户头/备注/广告条压到 120px 只看两行、输入框 rows=2 被顶出视口。候选 → ① 新引聊天 UI 库或虚拟滚动（overkill：只是高度与 overflow 分配问题，不是海量消息性能问题）；② 原生 CSS + 约 6 行 JS 自动长高（本项目无构建、零依赖的既定栈；sticky + overflow:clip、消息区定高 560px、广告条收成一行、输入框 rows=3 + 自动长高到 160px、首次打开滚到底）。选中 ②，原因：零依赖、零构建、只改 pages_wa.js 与 static/css/style.css；改动点：广告条 181px 收成 66px 一行 + 详情折叠、“管理快捷回复”移到输入框前、页面由 100dvh 锁死改文档滚动、左右栏定高 + sticky、窄屏用高优先级规则把消息区拉回 44vh（全局 718 行规则曾把它撑到 1354px）。
- 2026-11-22 深色背景上的黑色文字修复：需求 → 深色/紫色背景上的黑色、深灰文字看不见（表格、表单 label、地图国家名、星标面板、占位符等 28 处）。候选 → ① 新引深色主题切换库或换 Bootstrap 深色主题（要动构建与全局变量，风险大）；② 复用本项目已有模式：2.0 深色覆盖层 + Bootstrap CSS 变量（`--bs-table-color` 等）+ 白色孤岛反向修正（本项目 2026-11-21 全站配色统一已用过同一做法）。选中 ②，原因：零依赖、零构建、只改颜色不改布局；改动点：`static/css/style.css`（表格变量、label、占位符、地图链接、白纸链接、描边按钮与文字工具类提亮、白岛反向修正）、`src/views/pages_workbench.js`（标题/副标题/地图 h4/白卡片次要文字）、`src/views/pages_map.js`（星标面板整套改深色）。
- 2026-11-22 产品管理 × 知识库产品资料合并：需求 → 产品管理与知识库各存一份产品资料（价格/MOQ 两边不一致），按 GitHub 开源 PIM 的数据模型合并，products 为唯一事实源，文章挂 product_id。候选 → ① UnoPim（MIT，属性族/变体/完整度）、② Akeneo PIM（行业标准父子两级模型）、③ Part-DB（五金件形态，附件/阶梯价）；三个都是 PHP 栈，装进来等于再养一套系统，只照搬模型。选中 → 混合模型：UnoPim 的属性族（按锁体/把手/锁芯/合页配专属参数 specs JSON）+ Akeneo 的父子两级思路（变体放二期）+ Part-DB 的附件表（product_attachments）；改动点：src/db.js（product_categories / product_attachments 表、products 加 10 列、knowledge_articles 加 product_id、服装示例文章迁移删除）、tools/migrate-products.js（只出建议清单，不写库）、src/views/pages_core.js（详情页 5 页签、列表筛选、表单新字段）、src/views/pages_knowledge.js（关联产品芯片、必填关联）、src/knowledgeBase.js + src/aiContext.js（已关联文章降权、价格/MOQ/交期以 products 为准）、Excel 模板加 8 列；不动 supplier_products 同步逻辑。
- 2026-11-22 分类添加按钮、客户 AI 摘要、AI 助手学知识库：需求 → ① 分类要能随时加（智能锁/门吸）；② 客户详情 AI 摘要与实际不符；③ AI 助手要按知识库学习、可引用、可保存。候选 → ① 分类：新引分类管理组件库（overkill：只是一张表 + 一个弹窗）；② 摘要：直接调 DeepSeek 每次现算（要等模型、不稳定，且根因是写死文案不是模型不行）；③ 助手：新引 RAG 框架（overkill：检索 relevantArticles 已有、提示词已在 buildPrompt 里）。选中 → 全部原生实现、零新依赖：① 分类用现有 Bootstrap modal + POST /products/categories；② 摘要默认按真实数据规则现算（buildCustomerAiSummary），另加 DeepSeek 重新生成按钮（复用 src/workbench.js 已有的 callDeepSeek）；③ 助手 /api/ai/chat 由本地 Codex CLI 改走 DeepSeek（复用 callDeepSeek，与设置页“系统全部 AI 共用 DeepSeek Key”一致），检索沿用 knowledgeBase.relevantArticles，保存问答用现有 knowledge_articles 表 + 新增“问答”分类；改动点：src/db.js（分类种子补齐）、src/routes.js（新增分类、AI 摘要、保存问答三个接口，聊天接口改 DeepSeek）、src/views/pages_core.js（分类弹窗/摘要面板）、src/views/pages_ai.js（改名 + 保存 UI）、src/knowledgeBase.js（加“问答”分类）。
- 2026-11-23 客户给出具体需求转人工的右下角强弹窗：需求 → 客户给出具体需求时 CRM 所有页面右下角弹大卡片提醒人工，常驻到点【知道了】才消失，多条可叠加。候选 → ① Bootstrap 5 Toast（已随 Bootstrap 引入）：默认自动消失、需额外管多卡堆叠与自定义按钮，改造成本不比手写小；② 少量自定义 CSS + 原生 JS 轮询（本项目 lightbox 已用同一做法）。选中 ②，原因：零新依赖、零构建、行为完全按需求来（常驻、叠加、两个按钮、25 秒轮询、复用 crm_wa_sound 声音开关）；改动点：src/db.js（notifications 表）、src/routes.js（POST /api/notifications、GET /api/notifications、POST /api/notifications/:id/read，24 小时同会话同类未读去重）、src/views/layout.js（铃铛未读数 + 弹窗容器与轮询脚本）、static/css/style.css（.notify-toast-stack 样式）、auto-reply/worker.js（notifyHandoff，只在给出具体需求的转人工事件调用）。

## 2026-11-23 · Google 地图采集 MVP（获客核验服务）

**需求**：在独立获客核验服务里加地图采集：输关键词 + 城市/地区 + 半径，批量采 Google 地图上的商家（店名、地址、电话、网址、评分），去重后进线索库，再走现有核验流程。

**候选**：

| 项目 | 形态 / 许可证 | 结论 |
| --- | --- | --- |
| [@googlemaps/google-maps-services-js](https://github.com/googlemaps/google-maps-services-js)（官方 Node 客户端，Apache-2.0，v3.3.34） | npm 包，只包 Places API (Legacy)；Legacy 自 2026-10 起新项目不能再启用，新 API 不会加进这个库 | 否决：要 npm install（本任务不新增依赖），且走的是已停售的旧版 API |
| [@googlemaps/places](https://docs.cloud.google.com/nodejs/docs/reference/places/latest)（官方 Places API (New) Node 客户端，Apache-2.0） | npm 包，仍在 preview | 否决：同样要 npm install；Places API (New) 本身就是纯 HTTPS + JSON，直接 fetch 更轻 |
| [omkarcloud/google-maps-scraper](https://github.com/omkarcloud/google-maps-scraper)（约 3.9k★，MIT） | 桌面应用 + Python/Playwright 爬取地图页面 | 否决：爬虫违反 Google 服务条款、要浏览器与代理、不可靠；且本项目 2026-11-21 已明确否决地图爬虫 |
| [gosom/google-maps-scraper](https://github.com/gosom/google-maps-scraper)（约 7.1k★，MIT） | Go 实现，需 Docker 或 Go 工具链 | 否决：同上是爬虫，且要另起运行时，与本项目 Node + SQLite 单机栈不合 |
| 直接 fetch Places API (New) | Node 内置 global fetch，纯 HTTPS + JSON | **选中** |

**选中理由**：零新增依赖、零构建，与本项目 Node 原生 http、无构建链的栈一致；走官方付费 API 而非爬虫，合规且稳定；字段按需拿（搜索只拿 id/名称/地址/坐标，详情只拿电话/网址/地址/评分等 Pro 档及以下字段，不碰 Enterprise 档），免费额度内基本不用花钱（Text Search Pro 与 Place Details Pro 各 5,000 次/月）。

**与 2026-11-21 决策的关系**：2026-11-21 工作台首版时曾决定“不做海外 POI 批量采集”，理由是竞品用的地图爬虫违反合规红线且本机 Google 直连不可达。本次用户明确要求做地图采集，并已确认走官方 Places API（不是爬虫）与免费额度口径后下令开始；Key 由用户在数据源设置里自配，代码内不内嵌任何 Key。爬虫方案仍否决，本次只接官方 API。

**改动点**（全部在 `lead-gen/`，主 CRM 业务规则不动）：

- 新增 `lead-gen/src/places.js`：Places API (New) 客户端（geocode / searchText 翻页 / placeDetails）+ 采集编排（定位 → 搜索 → 逐家详情 → 按 importer 去重规则入库 + 写 website/phone/address 证据），Key 只从 settings 表读，API 报错转中文友好信息，Key 永不进日志/错误/URL。
- `lead-gen/server.js`：新增 `GET /maps`、`POST /api/maps/search`（无 Key 直接报友好错、零请求）、`POST /api/maps/verify-batch`（复用现有 enqueue 入队核验）。
- `lead-gen/src/views.js`：新增 `mapsPage()`（关键词/城市/半径/条数表单、预设快捷按钮、预估调用量、无 Key 提示、结果列表、去核验按钮）、导航加“地图采集”；`settingsPage` 加 Google Places API Key 输入框与 `google_places` 通道开关（默认关闭，配好 Key 后用户自己勾选；`/maps` 页只要 Key 配了就能用，不依赖开关）。
- `lead-gen/src/db.js`：默认设置加 `google_places_key: ''`。
- 新增 `lead-gen/static/maps.js`（前端交互）、`lead-gen/tools/test-maps-collect.js`（mock fetch 自测：无 Key 零请求、翻页与 60 上限、去重、fieldMask、报错转中文、定位与半径、预估调用量）；`lead-gen/package.json` 的 test 脚本接入新测试。
- 根 `package.json` 版本 2.0.3 → 2.0.4。

**验证**：`node --check` 全部通过；`cd lead-gen && npm test` 通过（含新测试）；根目录 `npm run check` 通过；临时库 + 临时端口拉起 lead-gen 服务验证 `/maps` 页面与无 Key 提示态。

## 2026-11-23 · 获客核验 → 获客工作台一整套

**需求**：用户说获客核验和他发的地图获客截图完全是两个东西，要求做成一整套、把获客核验去掉。对外名“获客工作台”，新服务与 `lead-gen/` 平级、端口仍 5101。

**做法**：新建 `suite/`（与 `lead-gen/` 平级，端口仍 5101，启动文件 `suite/启动获客工作台.bat`）；数据迁移复制（`lead-gen/data/` 不动、不删除，数据由新服务承接）；旧核验引擎不搬（`verify.js` / `sources.js` / `socialReader.js` / `exporter.js` / `workflow.js` 等核验链路不进新服务）；地图用 Google Maps JS API script 标签引入，不新增依赖。

**改动点**：

- 主 CRM 侧（本轮改动，业务规则不动）：
  - `src/views/layout.js`：侧栏入口 label「获客核验」→「获客工作台」（href `/leadgen`、target `_blank`、key、icon 不变）。
  - `src/leadgen-bridge.js`：探测/拉起目标由 `lead-gen/` 改为 `suite/`（`LG_DIR` 指向 `suite`，`ENTRY` 随之改，`autostart.log` 路径随 `LG_DIR` 走），「未找到 lead-gen/server.js」改为「未找到 suite/server.js」，文件头注释的 lead-gen 字样改为 suite；`LEADGEN_PORT` 环境变量名不变。
  - `src/views/pages_workbench.js`：工作台「客户背调」卡片改名为「获客工作台」，副文案改为「地图找客、AI 整理、开发信、WhatsApp」；地图页「去获客挖掘」按钮改为「去获客工作台」（href 与 target 不变）。
  - `src/routes.js`：`GET /leadgen` 报错页 title 与 h5 改为「获客工作台」，启动脚本提示改为 `<code>suite/启动获客工作台.bat</code>`，路由上方注释改为「获客工作台入口」。
  - 根 `package.json` 版本 2.0.5 → 2.0.6。
- 新服务 `suite/`：`server.js`、`package.json`、`README.md`、`启动获客工作台.bat`、`src/db.js`、`src/web.js`、`src/crmAuth.js`、`src/net.js`、`src/normalize.js`、`src/importer.js`、`src/places.js`、`src/tasks.js`、`src/letters.js`、`src/views.js`、`static/app.css`、`static/maps.js`、`static/leads.js`、`static/import.js`、`static/settings.js`、`static/tasks.js`、`static/letters.js`、`tools/selftest.js`、`tools/test-tasks-letters.js`（与 `lead-gen/` 平级的新服务，另见其 README）。
- `lead-gen/` 代码删除：除 `data/` 以外的全部文件从仓库删除（`data/leads.db` 等数据文件保留在本地、不进 GitHub、不删除）。

**验证**：`node --check` 改过的 JS 文件全部通过；根目录 `npm run check` 通过。

## 2026-11-23 · 获客核验 → 获客工作台一整套（lead-gen → suite）

**需求**：旧获客核验服务（lead-gen/，端口 5101）整体升级为获客工作台（suite/，平级目录）：地图采集改任务制、新增 AI 任务流、开发信单发、线索详情加 WhatsApp 联系按钮；旧核验引擎与导出本次不搬；首次启动把旧线索库复制过来。

**候选（地图展示方案）**：

| 方案 | 形态 / 许可证 | 结论 |
| --- | --- | --- |
| Google Maps JS API script 标签直接引入（`https://maps.googleapis.com/maps/api/js?key=…&callback=…`） | 官方文档三选一之一，无 npm 包 | **选中**：零新增依赖、零构建，与本项目 Node 原生 http、无构建链的栈一致；Key 由服务端只渲染进地图页 |
| [@googlemaps/js-api-loader](https://github.com/googlemaps/js-api-loader)（官方 loader，Apache-2.0） | npm 包，Promise/callback 封装动态加载 | 否决：要 `npm install`（本任务不新增依赖），且它本质上也是动态插同一个 script 标签；本项目没有构建链，收益抵不过依赖成本 |
| 动态库导入（Dynamic Library Import，`google.maps.importLibrary`） | 官方新版内联 bootstrap loader，按需加载库 | 否决：写法比直接 script 标签复杂，且本页只需要一个 Map，省不出有意义的加载量；后续要按需加载其他库时再评估 |

**选中理由**：直接 script 标签是 Google 官方文档给出的三种加载方式之一，与 js-api-loader 加载的是同一个 Maps JS API；本项目零依赖、零构建的既定栈下，直接引入最轻；地图脚本加载失败时前端降级只显示列表，不阻塞采集。

**改动点**（全部在 `suite/`，主 CRM 业务规则不动，不动 `lead-gen/data/`）：

- 新增 `suite/`：`server.js`（端口仍 5101，环境变量名保持 `LEADGEN_PORT`）、`src/db.js`（首次启动复制旧库：`.db` + `-wal` + `-shm`，新库 checkpoint + 行数校验，失败不崩启动；新增 `tasks` / `send_records` / `letter_templates` 三张表）、`src/views.js`（新导航：概览/地图采集/AI 任务流/线索库/开发信/WhatsApp 咨询/社媒获客专区（第二阶段占位）/数据源设置）、`src/places.js` / `src/net.js` / `src/normalize.js` / `src/importer.js` / `src/crmAuth.js` / `src/web.js`（复制，静态挂载由 `/lg-static/` 改为 `/static/`）、`static/app.css` / `static/maps.js`（任务制轮询 + 地图打点与半径圆）/ `static/leads.js` / `static/import.js` / `static/settings.js`、`tools/selftest.js`（迁移 + places mock + 导入去重，41 项，临时库）。
- `src/tasks.js` / `src/letters.js` / `static/tasks.js` / `static/letters.js` 由 B 交付，`server.js` 与 `views.js` 按约定直接调其导出函数；`tools/test-tasks-letters.js` 同样由 B 交付，已接入 `npm test` 并联调通过（见下）。联调时发现并修掉的口径差：任务整理中状态 B 用 `organizing`（`db.js` 注释与 `views.js`/`maps.js` 的状态文案随之统一）；`letters.recordSend` 要驼峰参数 `{ leadId, templateId }`，前端 POST `/api/send-records` 发 snake_case，由 `server.js` 转换；`letters.js` 前端另用 `GET/POST/DELETE /api/letter-templates` 与 `GET /api/send-records`，`server.js` 已补齐；`views.js` 的任务流页与开发信页、线索详情开发信区已按 B 的前端元素 ID（`#taskList` / `#taskTimeline` / `#taskForm`、`#templateList` / `#templateForm` / `#templateSelect` / `#leadSelect` / `#letterPreviewSubject` 等）重构。
- 不搬：旧核验引擎（`verify.js`、`sources.js`、`socialReader.js`、`workflow.js`、pipeline-demo、`exporter.js`）；`/verify`、`/api/verify`、`/api/verify-all`、`/api/maps/verify-batch` 已去掉，导出功能 V1 先不做。

**验证**：`node --check` 全部通过；`node tools/selftest.js` 41/41 通过；`npm test`（含 B 的 `tools/test-tasks-letters.js`）72/72 通过；临时端口 + 临时库拉起服务真渲染 `/`、`/maps`、`/tasks`、`/leads`、`/letters`、`/settings`，确认无 Key 态与页面结构，以及建任务、开发信渲染/标记已发送的端到端接口。
- 2026-11-24 WhatsApp 全部列表支持搜索置顶客户：需求 → 在“全部”筛选中按客户名字搜索时，结果也要包含已置顶会话。候选 → 参考 Chatwoot（约 40,440 stars，2026-11-24 有更新，1,636 个 open issues；仓库核心 MIT，enterprise/ 单独许可）的收件箱置顶交互；完整收件箱框架与当前原生 Node.js + SQLite 服务端渲染栈不兼容，也无需引入搜索库。选中 → 沿用现有 SQL 搜索条件，仅让“全部”在存在搜索词时包含置顶会话；空搜索时保持原列表筛选，置顶页签行为不变。改动点：src/views/pages_wa.js + tools/test-wa-inbox.js。
- 2026-11-24 WhatsApp 会话列表分页。评估了 Chatwoot 收件箱（核心 MIT）和 SQLite（公有领域）配合现有 Bootstrap（MIT）控件的方案。选用后者，在服务端分页并保留筛选及搜索条件，沿用当前消息时间降序。改动涉及 `src/views/pages_wa.js` 和 `tools/test-wa-inbox.js`。
- 2026-11-28 WhatsApp「全部」排除置顶会话。沿用前述会话分页选型，复用 SQLite（公有领域）的 WHERE 条件，统一列表、搜索和分页的筛选，改动位于 `src/views/pages_wa.js`。
- 2026-11-28 WhatsApp 会话置顶按钮修复。沿用会话置顶的原生 HTML 表单及 SQLite（公有领域）记录，限定单条消息置顶的事件处理范围，在「全部」和「置顶」操作后打开对应页签。改动涉及 src/views/pages_wa.js 和 src/routes.js。
- 2026-11-24 WhatsApp 聊天框按消息时间升序，聊天记录搜索按消息时间降序。沿用 SQLite（公有领域）查询和浏览器原生滚动实现，打开会话时定位到最新消息，刷新时保留历史阅读位置。改动涉及 `src/views/pages_wa.js` 和 `tools/test-wa-inbox.js`。
- 2026-11-25 WhatsApp 客户验证。对比 [libphonenumber-js](https://github.com/catamphetamine/libphonenumber-js)（MIT，3,005 stars，最近推送 2026-11-10，38 个 open issues）、[Google libphonenumber](https://github.com/google/libphonenumber)（Apache-2.0，18,365 stars，最近推送 2026-11-24，123 个 open issues）和 [PhoneInfoga](https://github.com/sundowndev/phoneinfoga)（GPL-3.0，18,671 stars，最近推送 2026-08-25，173 个 open issues）。选用 libphonenumber-js 的完整号码元数据和 Node.js 接口，配合项目已有 Baileys 和 Bing 解析器，结合 CRM 同号档案、WhatsApp 商家资料和公开网页线索。服务端设置可选环境变量 `CRM_WA_VERIFICATION_SERPAPI_KEY` 后优先使用 Google 搜索接口，接口不可用时使用 Bing。实现位于 `src/waCustomerVerification.js`、`src/routes.js` 和 `src/views/pages_wa.js`。
- 2026-11-25 WhatsApp 数字快捷回复。评估了 [Tribute.js](https://github.com/zurb/tribute) 5.1.3（MIT）、[autoComplete.js](https://github.com/TarekRaafat/autoComplete.js) 10.2.10（Apache-2.0）和项目已有的 [Bootstrap](https://github.com/twbs/bootstrap) 5.3.3（MIT）。复用 Bootstrap 选择器和浏览器输入事件，共用同一份快捷回复数据并使用现有记录 ID 作为固定编号。实现位于 `src/views/pages_wa.js`。
- 2026-11-25 FOEVE 门用五金知识库。对比 Obsidian 的外部文档流程和 CRM 已有的 [Bootstrap](https://github.com/twbs/bootstrap) 5.3.3（MIT）、[markdown-it](https://github.com/markdown-it/markdown-it)（MIT）与 SQLite（公有领域）组合。沿用现有文本搜索、产品关联及 Markdown 渲染。业务分类和阅读页位于 `src/views/pages_knowledge.js`，首批资料位于 `docs/foeve-knowledge-starter.json`。
- 2026-11-25 多币种货款管理。评估 [currency.js](https://github.com/scurker/currency.js) 2.0.4（MIT）、[Dinero.js](https://github.com/dinerojs/dinero.js) 2.0.2（MIT）及现有 SQLite（公有领域）和 Bootstrap（MIT）。沿用 SQLite 账本和 Bootstrap 表单，以整数分汇总。收款保存原币与实际冲抵金额，单据、客户和发货复用同一份记录。主要实现位于 `src/payments.js` 和 `src/views/pages_pay.js`。
- 2026-11-25 WhatsApp 订单报价空白页。评估 [Floating UI](https://github.com/floating-ui/floating-ui)（MIT）和现有 [Bootstrap Dropdown](https://github.com/twbs/bootstrap)（MIT）。沿用现有下拉菜单及订单、报价表单，新建时带入当前客户。改动涉及 `src/views/pages_wa.js`、`src/views/pages_quotes.js`。
- 2026-11-25 订单与报价导出 PNG。复用现有 [Puppeteer Core](https://github.com/puppeteer/puppeteer)（Apache-2.0）、本机浏览器及单据 HTML 模板，按当前登录用户验证归属后按需生成高清图片。订单沿用已保存的正式单据模板，报价采用客户版式且只包含售价与产品信息。实现位于 `src/documentPdf.js`、`src/quoteImage.js` 和对应导出路由。
- 2026-11-25 WhatsApp 指标卡跳转。评估了 Bootstrap 5（MIT，约 175,130 stars，2026-11-24 更新，237 个 open issues）和 htmx 2（0BSD，约 49,661 stars，2026-11-20 更新，325 个 open issues）。复用 CRM 已内置的 Bootstrap 链接样式和服务端分页，支持今日来信、今日活跃会话和到期跟进，移除近 7 天报价卡。改动涉及 src/views/pages_wa.js、src/views/pages_core.js 和 static/css/style.css。

- 2026-12-01 WhatsApp 会话黑名单。对比 [Chatwoot](https://github.com/chatwoot/chatwoot) 收件箱（核心 MIT，约 40,874 stars，2026-12-01 更新，1,663 个 open issues）与现用 [Baileys](https://github.com/WhiskeySockets/Baileys)（MIT，约 11,800 stars，2026-12-01 更新，360 个 open issues）。复用 Baileys 7.0.0-rc14 的拉黑与同步接口，以及现有 Bootstrap 和 SQLite。改动覆盖单聊操作、账号黑名单管理、历史保留及 CRM 发送拦截。
- 2026-12-02 WhatsApp 收件排查。复用现有 [Baileys](https://github.com/WhiskeySockets/Baileys)（MIT）的消息解包和设备同步，补齐收件类型、重连计数和历史批次入库。用现有 SQLite 查询在账号权限范围内展示已确认同号的会话记录。
- 2026-12-06 外贸成交视频转字幕与话术整理。比较 [OpenAI Whisper](https://github.com/openai/whisper)（MIT）和已在本机部署的 [faster-whisper](https://github.com/SYSTRAN/faster-whisper)（MIT，约 27,280 stars，2026-11-25 更新），复用 faster-whisper Small 和 FFmpeg 离线转写，并抽查烧录字幕。以现有 `auto-reply/icebreakers.md` 和 `qualify.js` 加载整理后的沟通方法。
- 2026-12-07 WhatsApp 引用消息返回。参考 [Telegram Desktop](https://github.com/telegramdesktop/tdesktop)（GPL-3.0）的消息导航，采用项目现有 [Bootstrap](https://github.com/twbs/bootstrap)（MIT）按钮样式与浏览器滚动，在 `src/views/pages_wa.js` 加入按引用跳转顺序返回的入口。
- 2026-12-08 WhatsApp 会话自动翻译。比较 [Argos Translate](https://github.com/argosopentech/argos-translate)（MIT，约 6,715 stars，2026-11-28 更新，186 个 open issues）、[LibreTranslate](https://github.com/LibreTranslate/LibreTranslate)（AGPL-3.0，约 17,933 stars，2026-12-01 更新，137 个 open issues）及现用 Google 翻译通道。复用现有翻译、代理和译文缓存，通过浏览器 IntersectionObserver 在外语来信进入视口时排队翻成简体中文。

- 2026-12-10 系统显示名称更新为「Dave的AI客服工作台」。沿用现有服务端模板和 [Bootstrap](https://github.com/twbs/bootstrap)（MIT）布局，登录页、顶栏和工作台共享 `package.json` 的显示名称。

- 2026-12-11 WhatsApp AI 草稿与摘要认证提示。比较 [OpenAI Node.js SDK](https://github.com/openai/openai-node)（Apache-2.0）与 Node.js 内置 fetch（基于 [Undici](https://github.com/nodejs/undici)，MIT）。复用现有 `src/aiProvider.js`，按系统设置选择豆包或 DeepSeek，并对 HTTP 401/403 提示检查相应设置。

- 2026-12-11 AI 接入仅保留 DeepSeek，按 API Key 自动识别模型。沿用前项的 Undici（MIT），使用 [DeepSeek 官方模型列表](https://api-docs.deepseek.com/api/list-models)，主服务与机器人共用模型查询和生成请求。

- 2026-12-11 DeepSeek API Key 保存验证。沿用 Undici（MIT）和统一请求模块，保存前用官方模型列表和固定短句检查认证与生成。

- 2026-12-13 WhatsApp 自动回复公司地址。评估 Mustache（MIT），沿用已有 SQLite（公有领域）公司资料及原生字符串占位符替换。即时回复、主动跟进和草稿统一使用义乌市及登记地址，并检查生成文本中的我方地址表述。

- 2026-12-13 根据账号历史回复调整自动回复语气。比较 Natural（MIT）和已有 SQLite（公有领域）查询，采用本地筛选、频次统计和场景示例，沿用 qualify.js 与 icebreakers.md 的加载方式。

- 2026-12-13 Meta 广告按 ID 统计转化与有效客户成本。复用现有 [ExcelJS](https://github.com/exceljs/exceljs)（MIT，项目依赖版本 4.4.x）解析 Ads Manager CSV/XLSX，不增加依赖；在现有 WhatsApp 首触归因、自动回复资格库、报价与成交单据上按用户和广告 ID 汇总，并支持日级花费幂等导入与按日期范围导出。

- 2026-12-14 WhatsApp 登录恢复与代理诊断。对比 [Baileys](https://github.com/WhiskeySockets/Baileys) 7.0.0-rc14 与 7.2.1（MIT），两版对现有设备登录和服务器 failure 的处理一致。沿用当前版本及已安装的 [ws](https://github.com/websockets/ws) 8.22.0（MIT）验证 WebSocket 握手，区分握手失败和登录阶段返回 500。复用已有退避重连并隔离路由测试的设备目录。

## 2026-11-28 · 获客工作台下线

**需求**：用户确认不再使用获客工作台，要求从系统彻底移除。

**改动**：删除侧栏入口、工作台技能卡片、客户国家分布页的「去获客工作台」按钮；删除 `GET /leadgen` 路由与 `src/leadgen-bridge.js`；删除独立目录 `lead-gen/`（线索库先备份到 `docs/归档/`）；客户国家分布页不再聚合线索数；`src/waCustomerVerification.js` 原依赖 `lead-gen/src/sources.js` 的 `parseBing`，改为内置同名解析函数。



## 2026-12-14 · Facebook 广告询盘与 WhatsApp 跟进

- 检索词包括广告询盘、待回复队列、WhatsApp CRM inbox、Bootstrap responsive tables。查阅 GitHub、npm 和 [Awesome CSS Frameworks](https://github.com/troxler/awesome-css-frameworks)。
- 选用本地 [Bootstrap 5.3.3](https://github.com/twbs/bootstrap)（MIT，HTML / CSS / JS，175,190 星，最近提交 12 月 14 日，321 个开放议题及 PR，12 月 13 日仍有更新）和现有 Node SQLite（SQLite 为公有领域），复用表单、导航、服务端筛选和分页，保留现有许可证标头，不新增依赖。对比 [Grid.js](https://github.com/grid-js/gridjs)（MIT，TypeScript，4,691 星，最近提交 1 月 29 日，97 个开放议题及 PR，12 月 13 日仍有更新），当前列表不需要另装客户端表格库。数据为调研时 GitHub 公开快照。
- 复用 CRM 的广告归因、禁联、拒绝判断与 ExcelJS 导出。工作台默认按最近来信合并同号，历史效果表按首次归因日期和广告 ID 保留会话口径，排除普通帖子和群聊。首日指标与 7 日需求识别优先使用匹配广告消息的实际时间，找不到时用归因时间。首日再回话按客户、我方、客户的顺序判断，含自动消息，未满一天的记录会继续变化。报价成交漏斗仍以精准客户为前提。

## 2026-12-14 · WhatsApp 跟进核对与周期任务归并

- 检索 WhatsApp 跟进、完整号码匹配、phone number normalization、SQLite transactions。参考 [Awesome Node.js](https://github.com/sindresorhus/awesome-nodejs) 及 GitHub、npm 的项目资料。对比 [Google libphonenumber](https://github.com/google/libphonenumber)（Apache-2.0，Java / C++ / JS，18,403 星，12 月 11 日提交，129 个开放议题及 PR，12 月 14 日有更新）和已安装的 [libphonenumber-js](https://github.com/catamphetamine/libphonenumber-js) 1.13.17（MIT，JS，项目上次记录 3,005 星、38 个开放议题，11 月 10 日提交，议题样本更新于 9 月 25 日）。复用后者与 SQLite（公有领域），保持本地运行。
- 按账号、完整国际号码和规范化名称核对 A/C 两份档案，保留原绑定。按周一至周日的我方实际消息核销 A 类周任务，旧提醒归并与已联系分开计数，仅收敛系统标准三天提醒。每日聊天留在时间线，未排期聊天不当作待办。手工补记不打开自动同步。用 npm run test:tiers、test:wa、test:briefings、test:ad-performance 和 check 验证。

## 2026-12-21 FOEVE 官网知识归档

- 需求为官网内容提取、分类检索与已有商品关联。核对 [Awesome Node.js](https://github.com/sindresorhus/awesome-nodejs)、npm 和 GitHub。2026-12-21 查询时，JS / TS 项目 [parse5](https://github.com/inikulin/parse5) 3949 星、45 个开放议题及 PR，[markdown-it](https://github.com/markdown-it/markdown-it) 22087 星、11 个，[Cheerio](https://github.com/cheeriojs/cheerio) 30573 星、88 个，三者均 MIT，当天有推送。复用网站 parse5 7.3.0 和 CRM markdown-it 14.3.3，省去 Cheerio 新依赖。SQLite 为公有领域。
- 112 个公开页面按用途合并，画册另按 32 页做索引。仅向知识表增加 69 条，沿用已有七类。以编号与品类双重匹配关联四个分体执手，未改商品、客户或自动回复配置。先在临时副本验收，再以事务写入，核对原有 14 条及来源。工作记录位于 D 盘 Codex 工作区 foeve-crm-knowledge-20261221。

- 2026-12-24 WhatsApp 延迟投递与运行巡检。检索 GitHub、npm 及 awesome-nodejs 后对比 BullMQ 6.9.1（MIT，9697 星，12 月 24 日更新，529 个开放议题，需 Redis）与现有 Node.js 24（MIT，122559 星，12 月 24 日更新，1356 个开放议题）及 SQLite（公有领域，镜像 11444 星，12 月 23 日更新，26 个开放议题）。选用 [node:sqlite](https://nodejs.org/api/sqlite.html) 的事务和唯一键，在本机 state.db 保存会话任务、重试及人工提醒。沿用 CRM 通知和统计，无新增依赖。参考 [BullMQ](https://github.com/taskforcesh/bullmq) 和 [SQLite](https://sqlite.org/copyright.html)。
- 2026-12-24 漏回会话入跟进与深聊阶段。沿用现有 Node.js 原生路由、SQLite 自动回复状态库、Bootstrap 视图和 notifications 弹窗，不增加依赖。人工加入写入幂等待跟进标记，由现有 Worker 执行冷却及批次/客户额度；深聊阶段从客户消息和现有产品目录计算，置顶不判定。新增隔离队列与阶段测试。
- 2026-12-24 春节通知活动。复用现有 WhatsApp Worker、SQLite 状态库、CRM 语言检测器和通知/发送通道，不接入旧长期未活跃名单或新第三方服务。活动名单单独锁定，按 30 天客户活跃、绑定、置顶、群聊、黑名单、发送结果未确认逐项筛选；每会话一次幂等，并受原每日限额、30%跟进分配和 50/日活动上限控制。文案使用用户提供的四语五版。

- 2026-12-25 义乌店面地址。查阅 awesome-nodejs、npm 和 GitHub。Mustache.js 4.2.0（MIT，16721 星，2024-06-14 推送，125 个开放议题及 PR）适合通用模板。这里复用 Node.js（MIT，122600 星，2026-12-24 推送，1342 个开放议题及 PR）及 SQLite（公有领域），扩展现有地址占位符，单独读取 bot.yiwu_shop_address。保留公司单据地址与工厂位置核验。

### 产品信息列表与详情统一
- 产品检索、折叠操作和响应式资料页。检索 GitHub、npm 和 awesome-bootstrap 的 product catalog、collapse、responsive table。对比 [Bootstrap 5.3.3](https://github.com/twbs/bootstrap)（MIT，175668 星，2026-12-24 推送，347 个未关闭议题和 PR）和 [Tabler 1.8.6](https://github.com/tabler/tabler)（MIT，42313 星，2026-12-25 推送，61 个未关闭议题和 PR）。沿用本地 Bootstrap CSS、Collapse、Icons 与服务端模板，避免引入第二套后台主题。将英文分组与排序改为下拉框，折叠高级筛选、导入和行操作，用 CSS 容器查询适配窄屏。
