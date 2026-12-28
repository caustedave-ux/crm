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

/** 幂等写入/补齐 2027 春节交期知识库文章与 TT1073D 产品参数 */
function applyBotDataSeeds(db, opts) {
  const result = { springArticle: 'unchanged', tt1073d: 'unchanged' };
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
  applyBotDataSeeds,
};
