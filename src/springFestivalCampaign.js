'use strict';
const {nowStr}=require('./util');
const {blockedChatSql,contactPhone}=require('./waBlocklist');
const {isCustomerBound,isPinnedChat,isBotDisabled}=require('./waCustomerBinding');

const KEY='spring-festival-2027';
const DAILY=50;
const GAP_MS=30000;
const variants=Object.freeze({
  en:[
    'Hi, this is CAUSTE Hardware. A quick heads-up on our Spring Festival holiday: our factory will close on January 15 and reopen on February 25. Orders confirmed before January 15 will be produced and shipped as scheduled. If you need stock before the holiday, please send your models and quantities soon so we can arrange production in time. Thank you for your support!',
    'Hello, CAUSTE Hardware here. Please note our Spring Festival break: we close on Jan 15 and reopen on Feb 25. To get your locks produced before the holiday, kindly confirm models and quantities early. Orders confirmed before Jan 15 ship as scheduled. Thanks!',
    'Hi friend, this is CAUSTE Hardware. Our factory holiday runs from January 15 to February 25 for Spring Festival. If you are planning an order, sending your list now helps us schedule production before we close. Happy to quote on your models and quantities.',
    'Greetings from CAUSTE Hardware. Heads-up: we will be closed for Spring Festival from Jan 15, reopening Feb 25. Stock needed before the holiday should be confirmed soon so production can be arranged. Just send the models you need and we will reply with details.',
    'Hi, CAUSTE Hardware team here. Spring Festival notice: factory closed Jan 15 – Feb 25. Orders confirmed before Jan 15 will be produced and shipped on schedule. Planning to restock? Send your models and quantities and we will arrange it before the break.'
  ],
  fr:[
    'Bonjour, ici CAUSTE Hardware. Petit rappel pour le Nouvel An chinois : notre usine fermera le 15 janvier et rouvrira le 25 février. Les commandes confirmées avant le 15 janvier seront produites et expédiées comme prévu. Envoyez-nous vos modèles et quantités dès maintenant pour organiser la production à temps. Merci !',
    'Bonjour, CAUSTE Hardware vous informe : fermeture pour le Nouvel An chinois du 15 janvier au 25 février. Pour recevoir vos serrures avant les congés, confirmez vos modèles et quantités au plus tôt. Merci de votre confiance !',
    'Bonjour ami, ici CAUSTE Hardware. Notre usine sera en congé du 15 janvier au 25 février. Si vous préparez une commande, envoyez votre liste maintenant pour planifier la production avant la fermeture.',
    'Salutations de CAUSTE Hardware. Attention : fermé pour le Nouvel An chinois dès le 15 janvier, réouverture le 25 février. Le stock nécessaire avant les congés doit être confirmé rapidement. Envoyez vos modèles, nous répondrons avec les détails.',
    'Bonjour, équipe CAUSTE Hardware. Avis de congé : usine fermée du 15 janvier au 25 février. Les commandes confirmées avant le 15 janvier partiront à temps. Besoin de réassort ? Envoyez modèles et quantités.'
  ],
  ar:[
    'مرحباً، معكم CAUSTE Hardware. نود إعلامكم بعطلة عيد الربيع: سيغلق مصنعنا في 15 يناير ويعيد الفتح في 25 فبراير. الطلبات المؤكدة قبل 15 يناير ستُنتج وتُشحن كما هو مخطط. أرسلوا لنا الموديلات والكميات قريباً لترتيب الإنتاج في الوقت المناسب. شكراً لدعمكم!',
    'أهلاً بكم، CAUSTE Hardware. عطلة عيد الربيع من 15 يناير إلى 25 فبراير. للحصول على أقفالكم قبل العطلة، يرجى تأكيد الموديلات والكميات مبكراً. شكراً لثقتكم!',
    'مرحباً صديقي، معك CAUSTE Hardware. مصنعنا في عطلة من 15 يناير إلى 25 فبراير. إذا كنتم تخططون لطلب، أرسلوا القائمة الآن لجدولة الإنتاج قبل الإغلاق.',
    'تحياتنا من CAUSTE Hardware. تنبيه: سنغلق لعيد الربيع من 15 يناير ونعيد الفتح 25 فبراير. المخزون المطلوب قبل العطلة يجب تأكيده قريباً. أرسلوا الموديلات وسنرد بالتفاصيل.',
    'مرحباً، فريق CAUSTE Hardware. إشعار عطلة: المصنع مغلق 15 يناير – 25 فبراير. الطلبات المؤكدة قبل 15 يناير تُشحن في موعدها. تحتاجون إعادة تخزين؟ أرسلوا الموديلات والكميات.'
  ],
  pt:[
    'Olá, aqui é a CAUSTE Hardware. Aviso de Ano Novo Chinês: nossa fábrica fecha em 15 de janeiro e reabre em 25 de fevereiro. Pedidos confirmados antes de 15 de janeiro serão produzidos e enviados como programado. Envie modelos e quantidades em breve para organizarmos a produção a tempo. Obrigado!',
    'Olá, CAUSTE Hardware. Recesso de Ano Novo Chinês: 15 de janeiro a 25 de fevereiro. Para receber suas fechaduras antes do feriado, confirme modelos e quantidades cedo. Obrigado pela confiança!',
    'Olá amigo, aqui é a CAUSTE Hardware. Nossa fábrica estará de férias de 15 de janeiro a 25 de fevereiro. Se está planejando um pedido, envie sua lista agora para agendar a produção antes do fechamento.',
    'Saudações da CAUSTE Hardware. Atenção: fechado para o Ano Novo Chinês a partir de 15 de janeiro, reabertura em 25 de fevereiro. Estoque necessário antes do feriado deve ser confirmado logo. Envie os modelos e responderemos com detalhes.',
    'Olá, equipe CAUSTE Hardware. Aviso de férias: fábrica fechada de 15 de janeiro a 25 de fevereiro. Pedidos confirmados antes de 15 de janeiro serão enviados no prazo. Precisa repor estoque? Envie modelos e quantidades.'
  ]
});

function ensure(db){
  db.exec(`CREATE TABLE IF NOT EXISTS spring_campaigns(
    campaign_key TEXT PRIMARY KEY,status TEXT NOT NULL,created_at TEXT NOT NULL,started_at TEXT DEFAULT '',
    created_by INTEGER DEFAULT 0,daily_limit INTEGER NOT NULL DEFAULT 50,audience_total INTEGER DEFAULT 0,
    excluded_pinned INTEGER DEFAULT 0,excluded_group INTEGER DEFAULT 0,excluded_unconfirmed INTEGER DEFAULT 0,
    excluded_bound INTEGER DEFAULT 0,excluded_blocked INTEGER DEFAULT 0,excluded_dnc INTEGER DEFAULT 0,excluded_duplicate INTEGER DEFAULT 0,
    completed_at TEXT DEFAULT '',last_error TEXT DEFAULT '');
    CREATE TABLE IF NOT EXISTS spring_campaign_jobs(
    campaign_key TEXT NOT NULL,chat_key TEXT NOT NULL,account_id INTEGER NOT NULL,jid TEXT NOT NULL,chat_id INTEGER NOT NULL,
    last_customer_id INTEGER NOT NULL,language TEXT NOT NULL,variant INTEGER NOT NULL,message TEXT NOT NULL,
    stage TEXT NOT NULL DEFAULT 'queued',due INTEGER NOT NULL,created_at TEXT NOT NULL,attempted_at INTEGER DEFAULT 0,
    sent_at TEXT DEFAULT '',message_id TEXT DEFAULT '',last_error TEXT DEFAULT '',
    PRIMARY KEY(campaign_key,chat_key));
    CREATE INDEX IF NOT EXISTS idx_spring_jobs_due ON spring_campaign_jobs(campaign_key,stage,due);
  `);
  for(const [column,definition] of [['excluded_bound','INTEGER DEFAULT 0'],['excluded_blocked','INTEGER DEFAULT 0'],['excluded_dnc','INTEGER DEFAULT 0'],['excluded_duplicate','INTEGER DEFAULT 0']])
    if(!db.prepare('PRAGMA table_info(spring_campaigns)').all().some(r=>r.name===column))db.exec('ALTER TABLE spring_campaigns ADD COLUMN '+column+' '+definition);
}
function doNotContact(db,userId){
  const rows=db.prepare('SELECT whatsapp,phone,contact_phone FROM customers WHERE user_id=? AND do_not_contact=1').all(userId);
  const contacts=db.prepare('SELECT ct.phone,ct.mobile FROM contacts ct JOIN customers c ON c.id=ct.customer_id WHERE c.user_id=? AND c.do_not_contact=1').all(userId);
  return new Set([...rows,...contacts].flatMap(r=>Object.values(r).map(v=>String(v||'').replace(/\D/g,'')).filter(Boolean)));
}
function recentRows(db,userId){
  const blocked=blockedChatSql('c');
  return db.prepare(`SELECT c.*,a.user_id,
      (SELECT MAX(COALESCE(NULLIF(m.ts,''),NULLIF(m.created_at,''))) FROM wa_messages m WHERE m.account_id=c.account_id AND m.chat_jid=c.jid AND m.from_me=0) AS last_customer_at,
      (SELECT m.id FROM wa_messages m WHERE m.account_id=c.account_id AND m.chat_jid=c.jid AND m.from_me=0 ORDER BY m.id DESC LIMIT 1) AS last_customer_id
    FROM wa_chats c JOIN wa_accounts a ON a.id=c.account_id
    WHERE a.user_id=? AND (c.jid LIKE '%@s.whatsapp.net' OR c.jid LIKE '%@lid' OR COALESCE(c.is_group,0)=1)
      AND EXISTS(SELECT 1 FROM wa_messages m WHERE m.account_id=c.account_id AND m.chat_jid=c.jid AND m.from_me=0
        AND COALESCE(NULLIF(m.ts,''),NULLIF(m.created_at,''))>=datetime('now','localtime','-30 days'))
    ORDER BY last_customer_at DESC,c.id DESC`).all(userId);
}
async function languageFor(db,chat){
  const rows=db.prepare(`SELECT kind,text,media_name,transcription FROM wa_messages
    WHERE account_id=? AND chat_jid=? AND from_me=0 AND kind IN ('text','image','video','document','audio')
    ORDER BY ts DESC,id DESC LIMIT 24`).all(chat.account_id,chat.jid);
  const compose=require('./waCompose');await compose.ready;
  const detected=compose.infer(rows);
  return ['en','fr','ar','pt'].includes(detected)?detected:'en';
}
async function buildAudience(db,userId){
  const dnc=doNotContact(db,userId);
  const rows=recentRows(db,userId);
  const stats={eligible:[],excludedPinned:0,excludedGroup:0,excludedUnconfirmed:0,excludedBound:0,excludedBlocked:0,excludedDnc:0,excludedDuplicate:0};
  const uncertain=new Set(db.prepare("SELECT account_id,jid FROM wa_site_link_sends WHERE status='unconfirmed' AND attempted_at>=?").all(Date.now()-30*86400000).map(r=>r.account_id+':'+r.jid));
  const boundPhones=new Map(),boundJids=new Map(),pinnedPhones=new Map(),pinnedJids=new Map(),blockedJids=new Map(),blockedPhones=new Map();
  const add=(map,account,value)=>{if(!value)return;if(!map.has(account))map.set(account,new Set());map.get(account).add(value);};
  for(const x of db.prepare('SELECT account_id,jid,phone,customer_id,is_group,pinned_at,wa_pinned_at FROM wa_chats WHERE COALESCE(is_group,0)=0').all()){
    const phone=contactPhone(x.jid,x.phone);
    if(Number(x.customer_id)){add(boundPhones,x.account_id,phone);add(boundJids,x.account_id,x.jid);}
    if(String(x.pinned_at||'').trim()||String(x.wa_pinned_at||'').trim()){add(pinnedPhones,x.account_id,phone);add(pinnedJids,x.account_id,x.jid);}
  }
  for(const x of db.prepare('SELECT account_id,jid,phone FROM wa_blocklist').all()){add(blockedJids,x.account_id,x.jid);add(blockedPhones,x.account_id,String(x.phone||''));add(blockedPhones,x.account_id,String(x.phone||'').replace(/\D/g,''));}
  for(const r of rows){
    const phone=contactPhone(r.jid,r.phone),digits=String(phone||'').replace(/\D/g,'');
    const bound=Number(r.customer_id)>0||!!boundPhones.get(r.account_id)?.has(phone)||!!boundJids.get(r.account_id)?.has(r.jid);
    const relatedPinned=!!pinnedJids.get(r.account_id)?.has(r.jid)||!!(phone&&pinnedPhones.get(r.account_id)?.has(phone));
    if(Number(r.is_group)){stats.excludedGroup++;continue;}
    if(r.customer_id||bound){stats.excludedBound++;continue;}
    if(relatedPinned||String(r.pinned_at||'').trim()||String(r.wa_pinned_at||'').trim()){stats.excludedPinned++;continue;}
    if(blockedJids.get(r.account_id)?.has(r.jid)||blockedPhones.get(r.account_id)?.has(String(r.phone||''))||blockedPhones.get(r.account_id)?.has(digits)){stats.excludedBlocked++;continue;}
    if(digits&&dnc.has(digits)){stats.excludedDnc++;continue;}
    if(uncertain.has(r.account_id+':'+r.jid)){stats.excludedUnconfirmed++;continue;}
    const dedupe=r.account_id+':'+(phone||r.jid);
    if(stats.eligible.some(x=>x.dedupe===dedupe)){stats.excludedDuplicate++;continue;}
    const lang=await languageFor(db,r);stats.eligible.push({...r,dedupe,language:lang});
  }
  return stats;
}
async function snapshot(db,crm,userId){
  ensure(db);
  const c=db.prepare('SELECT * FROM spring_campaigns WHERE campaign_key=?').get(KEY);
  const stats=c?null:await buildAudience(crm,userId);
  const jobs=db.prepare(`SELECT stage,COUNT(*) AS n FROM spring_campaign_jobs WHERE campaign_key=? GROUP BY stage`).all(KEY);
  const counts=Object.fromEntries(jobs.map(x=>[x.stage,Number(x.n)]));
  return {key:KEY,campaign:c||null,eligibleCount:c?Number(c.audience_total):stats.eligible.length,
    excludedPinned:c?Number(c.excluded_pinned):stats.excludedPinned,excludedGroup:c?Number(c.excluded_group):stats.excludedGroup,
    excludedUnconfirmed:c?Number(c.excluded_unconfirmed):stats.excludedUnconfirmed,
    excludedBound:c?Number(c.excluded_bound):stats.excludedBound,excludedBlocked:c?Number(c.excluded_blocked):stats.excludedBlocked,
    excludedDnc:c?Number(c.excluded_dnc):stats.excludedDnc,excludedDuplicate:c?Number(c.excluded_duplicate):stats.excludedDuplicate,
    queued:counts.queued||0,sent:counts.sent||0,review:counts.review||0,otherExcluded:(counts.excluded_pinned||0)+(counts.excluded_group||0)+(counts.excluded_bound||0)+(counts.excluded_blocked||0)};
}
function reservation(db,now=Date.now()){
  ensure(db);
  const campaign=db.prepare("SELECT daily_limit FROM spring_campaigns WHERE campaign_key=? AND status='active'").get(KEY);
  if(!campaign)return 0;
  const today=localDate(now);
  const sent=Number(db.prepare("SELECT COUNT(*) n FROM spring_campaign_jobs WHERE campaign_key=? AND stage='sent' AND substr(sent_at,1,10)=?").get(KEY,today).n);
  const queued=Number(db.prepare("SELECT COUNT(*) n FROM spring_campaign_jobs WHERE campaign_key=? AND stage='queued'").get(KEY).n);
  if(sent>=Math.min(Number(campaign.daily_limit)||DAILY,DAILY))return 0;
  return Math.min(Math.max(0,Number(campaign.daily_limit)||DAILY),DAILY,queued+sent);
}
async function start(db,crm,userId,at=nowStr()){
  ensure(db);
  const existing=db.prepare('SELECT * FROM spring_campaigns WHERE campaign_key=?').get(KEY);
  if(existing)return {started:false,already:true,audience:Number(existing.audience_total)};
  const audience=await buildAudience(crm,userId);
  db.exec('BEGIN IMMEDIATE');
  try{
    db.prepare(`INSERT INTO spring_campaigns(campaign_key,status,created_at,started_at,created_by,daily_limit,audience_total,excluded_pinned,excluded_group,excluded_unconfirmed,excluded_bound,excluded_blocked,excluded_dnc,excluded_duplicate)
      VALUES(?,'active',?,?,?,?,?,?,?,?,?,?,?,?)`).run(KEY,at,at,userId,DAILY,audience.eligible.length,audience.excludedPinned,audience.excludedGroup,audience.excludedUnconfirmed,audience.excludedBound,audience.excludedBlocked,audience.excludedDnc,audience.excludedDuplicate);
    const insert=db.prepare(`INSERT INTO spring_campaign_jobs(campaign_key,chat_key,account_id,jid,chat_id,last_customer_id,language,variant,message,stage,due,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,'queued',?,?)`);
    const startMs=Date.now();
    audience.eligible.forEach((c,i)=>insert.run(KEY,c.account_id+':'+c.jid,c.account_id,c.jid,c.id,c.last_customer_id,c.language,i%5,variants[c.language][i%5],startMs+i*GAP_MS,at));
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  return {started:true,already:false,audience:audience.eligible.length,excludedPinned:audience.excludedPinned,excludedGroup:audience.excludedGroup,excludedUnconfirmed:audience.excludedUnconfirmed};
}
function tomorrowMs(now){const d=new Date(now);d.setHours(24,0,5,0);return d.getTime();}
function localDate(now){const d=new Date(now);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
function record(db,j,stage,reason,at=nowStr()){
  db.prepare('INSERT INTO sent_log(msg_db_id,chat_key,chat_name,action,reason,draft,message_count,file_count,at) VALUES(?,?,\'\',?,?,?,1,0,?)')
    .run(j.last_customer_id,j.chat_key,stage==='sent'?'sent':stage==='review'?'hold':'skip',reason,j.message,at);
}
async function tick(db,crm,{userId,cfg,sendText,log,now=Date.now()}){
  ensure(db);
  const campaign=db.prepare("SELECT * FROM spring_campaigns WHERE campaign_key=? AND status='active'").get(KEY);
  if(!campaign||!cfg.enabled)return {sent:false};
  db.prepare("UPDATE spring_campaign_jobs SET stage='review',last_error='发送时进程中断，请人工确认，禁止重发' WHERE campaign_key=? AND stage='sending'").run(KEY);
  const today=localDate(now);
  const sentToday=Number(db.prepare("SELECT COUNT(*) n FROM spring_campaign_jobs WHERE campaign_key=? AND stage='sent' AND substr(sent_at,1,10)=?").get(KEY,today).n);
  if(sentToday>=Number(campaign.daily_limit)||sentToday>=DAILY)return {sent:false,reason:'daily_campaign_limit'};
  const j=db.prepare("SELECT * FROM spring_campaign_jobs WHERE campaign_key=? AND stage='queued' AND due<=? ORDER BY created_at,chat_id LIMIT 1").get(KEY,now);
  if(!j){
    const queued=Number(db.prepare("SELECT COUNT(*) n FROM spring_campaign_jobs WHERE campaign_key=? AND stage='queued'").get(KEY).n);
    if(!queued){const reviews=Number(db.prepare("SELECT COUNT(*) n FROM spring_campaign_jobs WHERE campaign_key=? AND stage='review'").get(KEY).n);db.prepare("UPDATE spring_campaigns SET status=?,completed_at=? WHERE campaign_key=? AND status='active'").run(reviews?'review':'completed',nowStr(new Date(now)),KEY);}
    return {sent:false};
  }
  const last=db.prepare("SELECT MAX(attempted_at) n FROM spring_campaign_jobs WHERE campaign_key=? AND attempted_at>0").get(KEY).n||0;
  if(now-Number(last)<GAP_MS)return {sent:false,reason:'send_gap'};
  const chat=crm.prepare('SELECT * FROM wa_chats WHERE account_id=? AND jid=?').get(j.account_id,j.jid);
  const owner=crm.prepare('SELECT user_id FROM wa_accounts WHERE id=?').get(j.account_id);
  const blocked=chat&&crm.prepare(`SELECT 1 FROM wa_chats c WHERE c.id=? AND ${blockedChatSql()}`).get(chat.id);
  let exclusion='';
  if(!chat||Number(owner?.user_id)!==Number(userId))exclusion='会话不存在或账号不匹配';
  else if(Number(chat.is_group))exclusion='群聊';
  else if(blocked)exclusion='黑名单';
  else if(isCustomerBound(crm,chat))exclusion='已绑定客户';
  else if(isPinnedChat(crm,chat))exclusion='置顶会话';
  else if(isBotDisabled(crm,chat))exclusion='会话已关闭机器人';
  if(exclusion){db.prepare("UPDATE spring_campaign_jobs SET stage=?,last_error=? WHERE campaign_key=? AND chat_key=?").run(exclusion==='置顶会话'?'excluded_pinned':'excluded',exclusion,KEY,j.chat_key);record(db,j,'skip','春节通知活动排除：'+exclusion);return {sent:false,excluded:exclusion};}
  const total=Number(db.prepare("SELECT COUNT(*) n FROM sent_log WHERE action='sent' AND substr(at,1,10)=?").get(today).n);
  const unique=Number(db.prepare("SELECT COUNT(DISTINCT chat_key) n FROM sent_log WHERE action='sent' AND substr(at,1,10)=?").get(today).n);
  const followups=Number(db.prepare("SELECT COUNT(*) n FROM sent_log WHERE action='sent' AND reason LIKE '%followup:%' AND substr(at,1,10)=?").get(today).n);
  const totalCap=Number(cfg.dailyLimit)||300,followCap=Math.max(1,Math.floor(totalCap*(Number(cfg.followupDailySharePercent)||30)/100));
  if(total>=totalCap||(!db.prepare("SELECT 1 FROM sent_log WHERE action='sent' AND chat_key=? AND substr(at,1,10)=?").get(j.chat_key,today)&&Number(cfg.dailyUniqueCustomers)>0&&unique>=Number(cfg.dailyUniqueCustomers))||followups>=followCap){
    db.prepare('UPDATE spring_campaign_jobs SET due=? WHERE campaign_key=? AND chat_key=?').run(tomorrowMs(now),KEY,j.chat_key);
    return {sent:false,reason:'daily_shared_quota'};
  }
  db.prepare("UPDATE spring_campaign_jobs SET stage='sending',attempted_at=? WHERE campaign_key=? AND chat_key=? AND stage='queued'").run(now,KEY,j.chat_key);
  const result=await sendText(Number(chat.id),j.message);
  if(result?.status===200&&result.body?.ok===true){
    const sent=nowStr(new Date(now));
    db.prepare("UPDATE spring_campaign_jobs SET stage='sent',sent_at=?,message_id=?,last_error='' WHERE campaign_key=? AND chat_key=?").run(sent,String(result.body.message_id||''),KEY,j.chat_key);
    record(db,j,'sent','campaign:'+KEY+'｜followup:campaign:v'+(Number(j.variant)+1),sent);
    log?.('SENT','春节通知活动 '+j.language+' v'+(Number(j.variant)+1)+' 已确认送达');
    const remaining=Number(db.prepare("SELECT COUNT(*) n FROM spring_campaign_jobs WHERE campaign_key=? AND stage='queued'").get(KEY).n);
    if(!remaining){const reviews=Number(db.prepare("SELECT COUNT(*) n FROM spring_campaign_jobs WHERE campaign_key=? AND stage='review'").get(KEY).n);db.prepare("UPDATE spring_campaigns SET status=?,completed_at=? WHERE campaign_key=?").run(reviews?'review':'completed',sent,KEY);}
    return {sent:true,language:j.language,variant:Number(j.variant)+1};
  }
  const reason=String(result?.body?.error||('HTTP '+(result?.status||0)+'，发送结果未确认')).slice(0,200);
  db.prepare("UPDATE spring_campaign_jobs SET stage='review',last_error=? WHERE campaign_key=? AND chat_key=?").run(reason,KEY,j.chat_key);
  record(db,j,'review','发送结果未确认，禁止自动重发：'+reason,nowStr(new Date(now)));
  log?.('WARN','春节通知活动发送结果未确认，转人工核对，禁止重发');
  return {sent:false,review:true};
}
module.exports={KEY,DAILY,GAP_MS,variants,ensure,buildAudience,languageFor,snapshot,reservation,start,tick};
