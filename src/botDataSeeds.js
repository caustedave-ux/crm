'use strict';
// ============ 机器人业务知识库与产品库幂等种子（生产 migrate 与对抗测试隔离库共用） ============
// 保证生产重启后与对抗训练测试使用完全同源的知识库/产品库硬事实：
//   1) 2027年春节放假与节前后交期口径（2027-01-15 放假，2027-02-25 正式开工）
//   2) TT1073D 智能门锁功能参数（键盘密码 + 刷卡，无指纹，防 AI 编造）

const { nowStr } = require('./util');

const SPRING_FESTIVAL_TITLE = '2027年春节放假与节前后交期口径';
const SPRING_FESTIVAL_CATEGORY = '问答';
const SPRING_FESTIVAL_TAGS = '春节,放假,开工,交期,排产,发货,1月15,2月25,spring festival,chinese new year,cny,holiday,lead time,delivery,ship,shipping,jan,january,feb,february,schedule,order';
const SPRING_FESTIVAL_CONTENT = [
  '【2027年春节放假与交期统一硬规则】',
  '- 放假时间：2027年1月15日（January 15, 2027）工厂放假。',
  '- 正式开工：2027年2月25日（February 25, 2027）正式开工恢复生产。',
  '- 节前下单安排：1月15日前确认的订单按工厂排产顺序安排生产；临近放假（如1月上旬下单）需人工核实排产仓位，严禁承诺节前一定发货或给出确定到货日期。',
  '- 节后恢复：未赶上节前排产的订单将于2月25日正式开工后按确认顺序优先安排生产；标准生产交期 15–20 天（以正式排产确认为准，不含海运时间）。',
  '- 沟通引导：请客户尽快确认具体型号与采购数量，以便人工业务员核对排产与交期。',
  '- 英文参考口径："Our factory will close for the Spring Festival holiday on January 15 and officially reopen on February 25. Orders confirmed before Jan 15 are scheduled based on production capacity, and production resumes on Feb 25—so we cannot guarantee pre-holiday shipment without checking the exact schedule. Could you share the model and quantity so our team can confirm?"',
].join('\n');

const TT1073D_SPECS = Object.freeze({
  '解锁方式': '键盘密码 + 刷卡（Keypad PIN + RFID Card），无指纹（NO fingerprint）',
  '指纹功能': '不支持（No fingerprint）',
});
const TT1073D_DESC = 'TT1073D smart lock supports keypad (PIN/password) and RFID card unlock only. It does NOT have fingerprint unlock.';
const TT1073D_NOTES = '硬参数：TT1073D 仅支持键盘密码+刷卡（Keypad + RFID Card），无指纹功能（No fingerprint），严禁向客户确认指纹功能。';

const CHAT_TECHNIQUES_TITLE = '外贸WhatsApp筛选与成交聊天技巧（2026-12-29实战版）';
const CHAT_TECHNIQUES_CATEGORY = '问答';
const CHAT_TECHNIQUES_TAGS = '聊天技巧,筛选提问顺序,一次一问,进口经验,货代仓,精选3-5款,转人工时机,catalog,catalogue,price list,wholesale,moq,压价,价格对比';
const CHAT_TECHNIQUES_CONTENT = [
  '【外贸WhatsApp机器人筛选与成交五大核心聊天技巧】',
  '1. 进口经验/货代仓首问：新客户（非零售自用/非低于MOQ200）首次筛选必问进口经验与货代仓（英文逐字："Have you imported from China before? Which forwarder warehouse do you use?"；法/阿/西/葡等外语发自然等义两问；中文或未知语言默认英文，永不发中文）。答出货代仓后简短承接推进；答不出/无货代仓或回避则降为低优先级，严禁反复追问。',
  '2. 筛选提问顺序（已知项严格跳过不重问）：首问进口经验+货代仓 → ①具体品类/款式（执手/锁体/锁芯/合页/智能锁）→ ②市场定位（高端精品 vs 大众高流通）→ ③单批采购量 → ④现有供应商最想优化的短板（交期/品质/款式/服务）。',
  '3. 一次一问与自然承接：除首次进口经验+货代仓两问外，其余每轮严格最多 1 个问号；先简短承接客户刚说的产品、货代仓或顾虑，再抛 1 个最关键的未回答问题，避免审问感和模板重复开头。',
  '4. 精选 3–5 款替代全目录：无论客户多强硬催全目录 PDF、目录链接或全套价目表，严禁发送全目录/价目表/链接，也不报具体价；礼貌说明“全线款式多，为帮您节省时间，按市场定位先为您精选 3–5 款最匹配型号”，把拒发全目录转化为专业选品服务。',
  '5. 转人工黄金时机：出现以下任一即转人工强提醒并发对应外语承接语（绝不静默）：①批发采购量已报（>=200 pcs/model）或型号+数量齐要正式报价；②要样品或视频看厂；③问询清关/认证文件（SONCAP/Form M/SABER/SASO/CO/SGS 等，严禁承诺免费或包过）；④问询产品库无核实数据的功能参数（防火/盐雾/承重/循环次数等，严禁编造）；⑤追问满 6 轮。零售终端自用或数量 <200 pcs/model 不误转人工，礼貌告知 MOQ 200 pcs/model 不混款并确认是否批发/进口批量。',
  '6. 压价应对：不确认或匹配同行低价、不贬低同行；先对齐配置/定位与单批采购量，待需求明确后转人工核算阶梯报价。',
].join('\n');

function tableColumns(db, table) {
  try {
    return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));
  } catch (e) {
    return new Set();
  }
}

function insertWithExistingCols(db, table, record) {
  const cols = tableColumns(db, table);
  const keys = Object.keys(record).filter(k => cols.has(k));
  if (!keys.length) return false;
  const ph = keys.map(() => '?').join(',');
  db.prepare(`INSERT INTO ${table}(${keys.join(',')}) VALUES(${ph})`).run(...keys.map(k => record[k]));
  return true;
}

/** 幂等写入/补齐 2027 春节交期知识库文章、TT1073D 产品参数与实战聊天技巧知识库 */
function applyBotDataSeeds(db, opts) {
  const result = { springArticle: 'unchanged', tt1073d: 'unchanged', chatTechniques: 'unchanged' };
  if (!db) return result;
  const stamp = (opts && opts.now) || nowStr();

  // 1) 春节 2027-01-15 放假 / 2027-02-25 开工 知识库口径
  try {
    const kbCols = tableColumns(db, 'knowledge_articles');
    if (kbCols.size) {
      const existing = db.prepare(
        "SELECT id, title, tags, content FROM knowledge_articles WHERE title=? OR (content LIKE '%2027-01-15%' AND content LIKE '%2027-02-25%') OR (content LIKE '%1月15%' AND content LIKE '%2月25%') LIMIT 1"
      ).get(SPRING_FESTIVAL_TITLE);
      if (!existing) {
        let adminId = 1;
        try {
          const u = db.prepare("SELECT id FROM users WHERE role='admin' AND active=1 ORDER BY id LIMIT 1").get();
          if (u && Number(u.id) > 0) adminId = Number(u.id);
        } catch (e) {}
        insertWithExistingCols(db, 'knowledge_articles', {
          title: SPRING_FESTIVAL_TITLE,
          category: SPRING_FESTIVAL_CATEGORY,
          tags: SPRING_FESTIVAL_TAGS,
          content: SPRING_FESTIVAL_CONTENT,
          product_id: null,
          created_by: adminId,
          created_at: stamp,
          updated_at: stamp,
        });
        result.springArticle = 'inserted';
      } else {
        const curTags = String(existing.tags || '');
        const needTagPatch = !/jan/i.test(curTags) || !/lead time/i.test(curTags);
        const curContent = String(existing.content || '');
        const needContentPatch = !curContent.includes('1月15') || !curContent.includes('2月25');
        if (needTagPatch || needContentPatch) {
          const mergedTags = needTagPatch
            ? [...new Set((curTags + ',' + SPRING_FESTIVAL_TAGS).split(',').map(s => s.trim()).filter(Boolean))].join(',')
            : curTags;
          const nextContent = needContentPatch ? (curContent + '\n\n' + SPRING_FESTIVAL_CONTENT).trim() : curContent;
          db.prepare('UPDATE knowledge_articles SET tags=?, content=?, updated_at=? WHERE id=?')
            .run(mergedTags, nextContent, stamp, existing.id);
          result.springArticle = 'updated';
        }
      }
    }
  } catch (e) {}

  // 2) TT1073D 智能锁功能参数（键盘 + 刷卡，无指纹）
  try {
    const prodCols = tableColumns(db, 'products');
    if (prodCols.size) {
      let smartCatId = null;
      try {
        const cat = db.prepare("SELECT id FROM product_categories WHERE name='智能锁' ORDER BY id LIMIT 1").get();
        smartCatId = cat ? cat.id : null;
      } catch (e) {}
      const existing = db.prepare(
        "SELECT id, name, name_en, model, specs, description, notes, category_id FROM products WHERE UPPER(TRIM(COALESCE(model,'')))='TT1073D' OR UPPER(TRIM(COALESCE(name,'')))='TT1073D' OR UPPER(COALESCE(name,'')) LIKE 'TT1073D%' LIMIT 1"
      ).get();
      if (!existing) {
        insertWithExistingCols(db, 'products', {
          name: 'TT1073D 智能门锁（键盘+刷卡，无指纹）',
          name_en: 'TT1073D Smart Lock (Keypad + RFID Card, No Fingerprint)',
          model: 'TT1073D',
          category_id: smartCatId,
          unit: 'PCS',
          price: 0,
          currency: 'USD',
          material: '',
          finish: '',
          color: '',
          moq: 200,
          moq_unit: 'PCS',
          lead_time_days: 20,
          pcs_per_ctn: 0,
          stock: 0,
          ready_stock: 0,
          positioning: '',
          specs: JSON.stringify(TT1073D_SPECS),
          description: TT1073D_DESC,
          notes: TT1073D_NOTES,
          image: '',
          hs_code: '',
          status: '在售',
          created_at: stamp,
          updated_at: stamp,
        });
        result.tt1073d = 'inserted';
      } else {
        const combined = [existing.specs, existing.description, existing.notes].filter(Boolean).join(' ');
        const hasNoFingerprint = /无指纹|no\s+fingerprint|不支持/i.test(combined);
        const hasKeypadCard = /(?:keypad|密码|键盘).*(?:card|刷卡)|(?:card|刷卡).*(?:keypad|密码|键盘)/i.test(combined);
        if (!hasNoFingerprint || !hasKeypadCard) {
          let curSpecs = {};
          try { curSpecs = JSON.parse(existing.specs || '{}') || {}; } catch (e) { curSpecs = {}; }
          if (!curSpecs || typeof curSpecs !== 'object' || Array.isArray(curSpecs)) curSpecs = {};
          const mergedSpecs = { ...TT1073D_SPECS, ...curSpecs };
          if (!/无指纹|no\s+fingerprint/i.test(String(mergedSpecs['解锁方式'] || ''))) {
            mergedSpecs['解锁方式'] = TT1073D_SPECS['解锁方式'];
          }
          if (!mergedSpecs['指纹功能']) mergedSpecs['指纹功能'] = TT1073D_SPECS['指纹功能'];
          const nextDesc = existing.description
            ? (String(existing.description).trim() + ' ' + TT1073D_DESC).trim()
            : TT1073D_DESC;
          const nextNotes = existing.notes
            ? (String(existing.notes).trim() + '\n' + TT1073D_NOTES).trim()
            : TT1073D_NOTES;
          const nextCat = existing.category_id || smartCatId;
          const nextModel = String(existing.model || '').trim() || 'TT1073D';
          db.prepare('UPDATE products SET model=?, category_id=?, specs=?, description=?, notes=?, updated_at=? WHERE id=?')
            .run(nextModel, nextCat, JSON.stringify(mergedSpecs), nextDesc, nextNotes, stamp, existing.id);
          result.tt1073d = 'updated';
        }
      }
    }
  } catch (e) {}

  // 3) 外贸WhatsApp实战聊天技巧知识库（筛选顺序、一次一问、进口经验/货代仓首问、精选3-5款、转人工时机）
  try {
    const kbCols = tableColumns(db, 'knowledge_articles');
    if (kbCols.size) {
      const existing = db.prepare(
        'SELECT id, tags, content FROM knowledge_articles WHERE title=? LIMIT 1'
      ).get(CHAT_TECHNIQUES_TITLE);
      if (!existing) {
        let adminId = 1;
        try {
          const u = db.prepare("SELECT id FROM users WHERE role='admin' AND active=1 ORDER BY id LIMIT 1").get();
          if (u && Number(u.id) > 0) adminId = Number(u.id);
        } catch (e) {}
        insertWithExistingCols(db, 'knowledge_articles', {
          title: CHAT_TECHNIQUES_TITLE,
          category: CHAT_TECHNIQUES_CATEGORY,
          tags: CHAT_TECHNIQUES_TAGS,
          content: CHAT_TECHNIQUES_CONTENT,
          product_id: null,
          created_by: adminId,
          created_at: stamp,
          updated_at: stamp,
        });
        result.chatTechniques = 'inserted';
      } else {
        const curContent = String(existing.content || '');
        if (!curContent.includes('精选 3–5 款') || !curContent.includes('转人工黄金时机')) {
          db.prepare('UPDATE knowledge_articles SET tags=?, content=?, updated_at=? WHERE id=?')
            .run(CHAT_TECHNIQUES_TAGS, CHAT_TECHNIQUES_CONTENT, stamp, existing.id);
          result.chatTechniques = 'updated';
        }
      }
      // 顺手幂等纠偏旧问答中“判定 high 后发完整目录”的遗留矛盾表述
      const legacyCatalogArticles = db.prepare(
        "SELECT id, content FROM knowledge_articles WHERE content LIKE '%判定 high 后发完整目录%'"
      ).all();
      for (const row of legacyCatalogArticles) {
        const patched = String(row.content || '')
          .replace(/判定\s*high\s*后发完整目录/g, '严禁发全目录，按客户定位精选 3–5 款匹配型号，报批发采购量后转人工核价');
        db.prepare('UPDATE knowledge_articles SET content=?, updated_at=? WHERE id=?')
          .run(patched, stamp, row.id);
      }
    }
  } catch (e) {}

  return result;
}

module.exports = {
  SPRING_FESTIVAL_TITLE,
  SPRING_FESTIVAL_CATEGORY,
  SPRING_FESTIVAL_TAGS,
  SPRING_FESTIVAL_CONTENT,
  TT1073D_SPECS,
  TT1073D_DESC,
  TT1073D_NOTES,
  CHAT_TECHNIQUES_TITLE,
  CHAT_TECHNIQUES_CATEGORY,
  CHAT_TECHNIQUES_TAGS,
  CHAT_TECHNIQUES_CONTENT,
  applyBotDataSeeds,
};
