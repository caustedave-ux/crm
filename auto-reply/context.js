'use strict';
// ============ 自动回复业务上下文检索（只读 CRM 产品库与知识库） ============
// 为 auto-reply 提供轻量、多语种的门锁五金产品与知识库匹配，不引入写库依赖。

const MULTILINGUAL_ALIASES = [
  [/(?:serrure|serrures|fechadura|fechaduras|cerradura|cerraduras|قفل|أقفال|اقفال|kufuli|замок|замки)/i, 'lock 锁'],
  [/(?:poign[ée]e|poign[ée]es|ma[çc]aneta|ma[çc]anetas|manija|manillas|مقبض|مقابض|ручка)/i, 'handle 执手 把手'],
  [/(?:charni[èe]re|charni[èe]res|dobradi[çc]a|dobradi[çc]as|bisagra|bisagras|مفصلة|مفصلات|петля)/i, 'hinge 合页 铰链'],
  [/(?:cylindre|cilindro|سلندر|قلب\s*قفل|цилиндр)/i, 'cylinder 锁芯'],
  [/(?:corps\s+de\s+serrure|cuerpo\s+de\s+cerradura|corpo\s+da\s+fechadura|mortise)/i, 'lock body 锁体'],
  [/(?:rim\s*lock|serrure\s+en\s+applique|sobreponer)/i, 'rim lock 外装锁'],
  [/(?:ferme-porte|mola\s+a[ée]rea|cierrapuertas|closer)/i, 'closer 闭门器'],
  [/(?:intelligent|inteligente|smart|digital|fingerprint|ذكي|ذكيه|умный)/i, 'smart 智能锁'],
  [/(?:catalogue|cat[áa]logo|brochure|كتالوج|каталог)/i, 'catalog 目录 画册'],
  [/(?:prix|pre[çc]o|precio|سعر|أسعار|цена)/i, 'price 报价'],
  [/(?:[ée]chantillon|amostra|muestra|عينة|образец)/i, 'sample 样品'],
  [/(?:laiton|lat[ãa]o|lat[óo]n|brass|نحاس)/i, 'brass 铜'],
  [/(?:inox|inoxid[áa]vel|stainless|ستانلس)/i, 'stainless 不锈钢'],
  [/(?:zinc|zamak|زنك)/i, 'zinc 锌合金'],
  [/(?:emballage|embalaje|packaging|oem|custom|logo)/i, 'oem 包装 定制'],
  [/(?:ship|shipping|deliver|delivery|lead\s*time|timeline|when\s+will|jan(?:uary)?|feb(?:ruary)?|spring\s*festival|chinese\s*new\s*year|cny|holiday|exp[ée]dition|livraison|d[ée]lai|env[ií]o|entrega|الشحن|التسليم|交期|发货|放假|春节|开工)/i, '交期 发货 春节 放假 开工 lead time delivery ship holiday jan feb'],
  [/(?:soncap|form[\s-]?[maef]|saber|saso|pvoc|certificate|conformity|customs\s+documents?|清关文件|产地证)/i, '清关 文件 soncap form m'],
];

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'you', 'your', 'are', 'this', 'that', 'from', 'have', 'want',
  'need', 'please', 'hello', 'good', 'morning', 'afternoon', 'evening', 'thanks', 'thank',
  'what', 'which', 'how', 'many', 'much', 'can', 'could', 'would', 'about', 'more', 'info',
  '什么', '怎么', '如何', '可以', '帮我', '请问', '我们', '你们', '这个', '那个', '产品', '客户',
  '资料', '多少', '是否', '有关', '如果', '以及',
]);

/** 从多语言客户对话与广告标题中提取检索词 */
function extractSearchTerms(text) {
  let raw = String(text || '');
  const extras = [];
  for (const [re, mapped] of MULTILINGUAL_ALIASES) {
    if (re.test(raw)) extras.push(mapped);
  }
  const combined = (raw + ' ' + extras.join(' ')).toLowerCase();
  const terms = new Set();
  for (const tok of combined.match(/[a-z0-9][a-z0-9._*-]{1,31}/g) || []) {
    if (!STOP_WORDS.has(tok) && tok.length >= 2) terms.add(tok);
  }
  for (const run of combined.match(/[\u3400-\u9fff]{2,}/g) || []) {
    for (let size = 2; size <= Math.min(4, run.length); size++) {
      for (let i = 0; i <= run.length - size; i++) {
        const sub = run.slice(i, i + size);
        if (!STOP_WORDS.has(sub)) terms.add(sub);
      }
    }
  }
  return [...terms].slice(0, 36);
}

/** 识别客户是否明确表达了市场定位偏向（高端款 / 高流通款） */
function detectPositioningHint(text) {
  const s = String(text || '').toLowerCase();
  if (/(?:高端|精品|luxury|high[\s-]?end|premium|boutique|haut\s+de\s+gamme|alta\s+gama|gama\s+alta|alto\s+padr[ãa]o|فاخر|جودة\s+عالية)/i.test(s)) return '高端款';
  if (/(?:流通|走量|大众|经济|批发跑量|economy|budget|mass[\s-]?market|fast[\s-]?moving|volume|populaires?|rotation\s+rapide|grand\s+public|alta\s+rotaci[óo]n|mercado\s+masivo|alto\s+giro|اقتصادي|شعبي|حركة\s+سريعة)/i.test(s)) return '高流通款';
  return '';
}

/** 读取产品线概览，让 AI 清楚工厂主营品类与定位分布 */
function summarizeCatalog(crm) {
  if (!crm) return '';
  try {
    const totalRow = crm.prepare("SELECT COUNT(*) AS n FROM products WHERE COALESCE(status,'在售')<>'停产'").get();
    const total = Number(totalRow && totalRow.n) || 0;
    if (!total) return '';
    const cats = crm.prepare(`
      SELECT COALESCE(NULLIF(TRIM(c.name),''), NULLIF(TRIM(p.name_en),''), '门用五金') AS grp, COUNT(*) AS n
      FROM products p
      LEFT JOIN product_categories c ON c.id = p.category_id
      WHERE COALESCE(p.status,'在售')<>'停产'
      GROUP BY grp
      ORDER BY n DESC
      LIMIT 10
    `).all();
    const pos = crm.prepare(`
      SELECT positioning, COUNT(*) AS n
      FROM products
      WHERE COALESCE(status,'在售')<>'停产' AND COALESCE(TRIM(positioning),'')<>''
      GROUP BY positioning
      ORDER BY n DESC
    `).all();
    const catText = cats.map(r => `${r.grp}(${r.n})`).join('、');
    const posText = pos.length ? '｜定位标签：' + pos.map(r => `${r.positioning}(${r.n})`).join('、') : '';
    return `在售产品共 ${total} 款，主要品类：${catText}${posText}`;
  } catch (e) {
    return '';
  }
}

/** 匹配相关产品（严格只读；不捏造价格/库存） */
function matchProducts(crm, queryText, opts) {
  if (!crm) return [];
  const o = opts || {};
  const limit = Math.max(1, Math.min(12, Number(o.limit) || 6));
  const posHint = o.positioningHint || detectPositioningHint(queryText);
  const terms = extractSearchTerms(queryText);
  try {
    const hasReadyCol = crm.prepare('PRAGMA table_info(products)').all().some(c => c.name === 'ready_stock');
    const rows = crm.prepare(`
      SELECT p.id, p.name, p.name_en, p.model, p.unit, p.price, p.currency,
             p.material, p.finish, p.moq, p.moq_unit, p.lead_time_days,
             p.pcs_per_ctn, p.stock, ${hasReadyCol ? 'COALESCE(p.ready_stock,0)' : '0'} AS ready_stock,
             p.positioning, p.specs, p.description, p.notes,
             c.name AS category_name
      FROM products p
      LEFT JOIN product_categories c ON c.id = p.category_id
      WHERE COALESCE(p.status,'在售')<>'停产'
      ORDER BY ${hasReadyCol ? 'COALESCE(p.ready_stock,0) DESC,' : ''} p.updated_at DESC, p.id DESC
      LIMIT 1000
    `).all();
    if (!rows.length) return [];

    const scored = [];
    for (const p of rows) {
      if (posHint && String(p.positioning || '').trim() !== posHint) continue;
      const model = String(p.model || '').toLowerCase();
      const name = String(p.name || '').toLowerCase();
      const nameEn = String(p.name_en || '').toLowerCase();
      const cat = String(p.category_name || '').toLowerCase();
      const extra = [p.material, p.finish, p.positioning, p.specs, p.description, p.notes]
        .filter(Boolean).join(' ').toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (model && model === term) score += 30;
        else if (model && model.includes(term)) score += 12;
        if (name.includes(term) || nameEn.includes(term)) score += term.length > 2 ? 7 : 4;
        if (cat.includes(term)) score += 5;
        if (extra.includes(term)) score += 2;
      }
      if (!terms.length && p.positioning) score += 1;
      if (score > 0 || !terms.length) scored.push({ p, score });
    }
    scored.sort((a, b) => b.score - a.score || (Number(b.p.ready_stock) ? 1 : 0) - (Number(a.p.ready_stock) ? 1 : 0) || (Number(b.p.stock) > 0 ? 1 : 0) - (Number(a.p.stock) > 0 ? 1 : 0) || b.p.id - a.p.id);
    return scored.slice(0, limit).map(x => x.p);
  } catch (e) {
    return [];
  }
}

/** 匹配 CRM 知识库条目（与 src/knowledgeBase.js 评分一致，只读实现） */
function matchKnowledge(crm, queryText, limit) {
  if (!crm) return [];
  const maxLimit = Math.max(1, Math.min(5, Number(limit) || 3));
  const terms = extractSearchTerms(queryText);
  try {
    const rows = crm.prepare('SELECT id, title, category, tags, content, product_id, updated_at FROM knowledge_articles ORDER BY updated_at DESC, id DESC LIMIT 120').all();
    if (!rows.length) return [];
    if (!terms.length) return rows.slice(0, Math.min(2, maxLimit));
    const ranked = [];
    for (const article of rows) {
      const title = String(article.title || '').toLowerCase();
      const tags = String(article.tags || '').toLowerCase();
      const content = String(article.content || '').toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (title.includes(term)) score += term.length > 2 ? 8 : 4;
        if (tags.includes(term)) score += term.length > 2 ? 6 : 3;
        if (content.includes(term)) score += term.length > 2 ? 2 : 1;
      }
      if (score > 0 && article.category === '产品资料' && article.product_id) score *= 0.5;
      if (score > 0) ranked.push({ article, score });
    }
    ranked.sort((a, b) => b.score - a.score || String(b.article.updated_at || '').localeCompare(String(a.article.updated_at || '')));
    if (!ranked.length) return rows.slice(0, Math.min(2, maxLimit));
    return ranked.slice(0, maxLimit).map(x => x.article);
  } catch (e) {
    return [];
  }
}

function formatProductLine(p) {
  const parts = [];
  const title = [p.name, p.name_en].filter(Boolean).join(' / ');
  parts.push(title + (p.model ? ` [${p.model}]` : ''));
  if (p.category_name) parts.push('分类:' + p.category_name);
  if (p.positioning) parts.push('定位:' + p.positioning);
  if (p.material) parts.push('材质:' + p.material);
  if (p.finish) parts.push('表面:' + p.finish);
  if (Number(p.moq) > 0) parts.push('MOQ:' + Number(p.moq) + (p.moq_unit || p.unit || 'PCS'));
  if (Number(p.pcs_per_ctn) > 0) parts.push('装箱:' + Number(p.pcs_per_ctn) + 'pcs/ctn');
  if (Number(p.lead_time_days) > 0) parts.push('交期:' + Number(p.lead_time_days) + '天');
  if (Number(p.ready_stock) === 1) parts.push('【现货·3天发货】');
  else if (Number(p.stock) > 0) parts.push('有现货');
  if (Number(p.price) > 0) parts.push('参考价:' + (p.currency || 'USD') + Number(p.price));
  const rawSpecs = String(p.specs || '').replace(/\s+/g, ' ').trim();
  if (rawSpecs && rawSpecs !== '{}') parts.push('规格:' + rawSpecs.slice(0, 180));
  const rawDesc = String(p.description || '').replace(/\s+/g, ' ').trim();
  if (rawDesc) parts.push('说明:' + rawDesc.slice(0, 160));
  return '- ' + parts.join('｜');
}

const { isCatalogOrPriceUrl } = require('./logic');

const BOT_MD_LINK_RE = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi;
const BOT_BARE_URL_RE = /(?:https?:\/\/[^\s<>()[\]"'，。！？；、]+|www\.[^\s<>()[\]"'，。！？；、]+)/gi;
const LEGACY_MOQ_LINE_RE = /(?:5[\s-]?cartons?|5\s*箱|promo\s+style|广告活动款|现货友好型|支持混款拼单|mix(?:ed)?\s+models?\s+(?:from|work)|ready[\s-]?stock\s+items\s+can\s+be\s+mixed|混批起订量)/i;

/** 喂给自动回复机器人的知识库净化：剥离目录/价目表链接，清除 5-carton/mixed/promo 与“发完整目录”旧口径残留 */
function sanitizeKnowledgeForBot(raw) {
  let text = String(raw || '');
  text = text.replace(BOT_MD_LINK_RE, (m, label, url) => (isCatalogOrPriceUrl(url) ? String(label || '').trim() : m));
  text = text.replace(BOT_BARE_URL_RE, (url) => (isCatalogOrPriceUrl(url) ? '' : url));
  text = text.replace(/判定\s*high\s*后发完整目录[。.]?/gi, '严禁发全目录，按客户定位精选 3–5 款匹配型号，报批发采购量后转人工核价。');
  if (LEGACY_MOQ_LINE_RE.test(text)) {
    const kept = text.split(/\r?\n/).filter(line => !LEGACY_MOQ_LINE_RE.test(line));
    kept.push('【起订量 MOQ 与混款统一硬规则】标准起订量 200 pcs/model（每款 200 件），不支持混款（no mixed models），标准生产交期 15-20 天；不得承诺低于 200 pcs/model 或混款接单。');
    text = kept.join('\n');
  }
  return text.replace(/\s+/g, ' ').trim();
}

/** 提取主推现货款式（新询盘优先推荐，优先 ready_stock=1，其次 stock>0；若客户有定位偏向则同步按 positioning 过滤） */
function matchReadyStockProducts(crm, queryText, opts) {
  if (!crm) return [];
  const o = typeof opts === 'number' ? { limit: opts } : (opts || {});
  const maxLimit = Math.max(1, Math.min(8, Number(o.limit) || 5));
  const posHint = o.positioningHint || detectPositioningHint(queryText);
  const terms = extractSearchTerms(queryText);
  try {
    const hasReadyCol = crm.prepare('PRAGMA table_info(products)').all().some(c => c.name === 'ready_stock');
    const cond = hasReadyCol ? '(COALESCE(p.ready_stock,0)=1 OR COALESCE(p.stock,0)>0)' : 'COALESCE(p.stock,0)>0';
    const rows = crm.prepare(`
      SELECT p.id, p.name, p.name_en, p.model, p.unit, p.price, p.currency,
             p.material, p.finish, p.moq, p.moq_unit, p.lead_time_days,
             p.pcs_per_ctn, p.stock, ${hasReadyCol ? 'COALESCE(p.ready_stock,0)' : '0'} AS ready_stock,
             p.positioning, p.specs, p.description, p.notes,
             c.name AS category_name
      FROM products p
      LEFT JOIN product_categories c ON c.id = p.category_id
      WHERE COALESCE(p.status,'在售')<>'停产' AND ${cond}
      ORDER BY ${hasReadyCol ? 'COALESCE(p.ready_stock,0) DESC,' : ''} p.stock DESC, p.updated_at DESC, p.id DESC
      LIMIT 120
    `).all();
    if (!rows.length) return [];
    const filtered = posHint ? rows.filter(p => String(p.positioning || '').trim() === posHint) : rows;
    const scored = filtered.map(p => {
      const hay = [p.model, p.name, p.name_en, p.category_name, p.material, p.finish, p.positioning].filter(Boolean).join(' ').toLowerCase();
      let score = Number(p.ready_stock) ? 10 : 0;
      for (const term of terms) if (hay.includes(term)) score += term.length > 2 ? 6 : 3;
      return { p, score };
    });
    scored.sort((a, b) => b.score - a.score || (Number(b.p.stock) || 0) - (Number(a.p.stock) || 0) || b.p.id - a.p.id);
    return scored.slice(0, maxLimit).map(x => x.p);
  } catch (e) {
    return [];
  }
}

/** 组装喂给 DeepSeek 的产品与知识库上下文 */
function formatBusinessContext(crm, queryText, opts) {
  if (!crm) return '';
  const blocks = [];
  const overview = summarizeCatalog(crm);
  if (overview) blocks.push('【产品线概览】\n' + overview);
  const readyStock = matchReadyStockProducts(crm, queryText, { ...(opts || {}), limit: 5 });
  if (readyStock.length) {
    blocks.push('【主推现货款式（新询盘优先主推以下真实有现货款式，未写价格绝不编造价格）】\n' + readyStock.map(formatProductLine).join('\n'));
  }
  const products = matchProducts(crm, queryText, opts);
  if (products.length) {
    blocks.push('【匹配到的真实产品（仅作选型/介绍参考，未写价格的绝不编造价格）】\n' + products.map(formatProductLine).join('\n'));
  }
  const articles = matchKnowledge(crm, queryText, 3);
  if (articles.length) {
    const kbText = articles.map(a => {
      const body = sanitizeKnowledgeForBot(a.content).slice(0, 520);
      return `- [${a.category}｜${a.title}] ${body}`;
    }).join('\n');
    blocks.push('【CRM 知识库参考（客户问及选型/参数/包装/交期/贸易条款时优先依据此回答；严禁引用任何目录/价目表链接）】\n' + kbText);
  }
  return blocks.join('\n\n').slice(0, 4200);
}

module.exports = {
  extractSearchTerms,
  detectPositioningHint,
  summarizeCatalog,
  matchReadyStockProducts,
  matchProducts,
  matchKnowledge,
  sanitizeKnowledgeForBot,
  formatBusinessContext,
};
