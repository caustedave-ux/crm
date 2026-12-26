'use strict';
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const campaign=require('../src/springFestivalCampaign');
const {openState}=require('../src/autoReplyFollowupQueue');

function stamp(daysAgo=1){const d=new Date(Date.now()-daysAgo*86400000);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')+' 12:00:00';}
async function run(){
  await require('../src/waCompose').ready;
  const crm=new DatabaseSync(':memory:'),state=openState(':memory:');
  crm.exec(`CREATE TABLE wa_chats(id INTEGER PRIMARY KEY,account_id INTEGER,jid TEXT,phone TEXT,name TEXT,is_group INTEGER DEFAULT 0,customer_id INTEGER,pinned_at TEXT DEFAULT '',wa_pinned_at TEXT DEFAULT '');
    CREATE TABLE wa_accounts(id INTEGER PRIMARY KEY,user_id INTEGER);
    CREATE TABLE wa_messages(id INTEGER PRIMARY KEY,account_id INTEGER,chat_jid TEXT,from_me INTEGER,ts TEXT,created_at TEXT,kind TEXT,text TEXT,media_name TEXT,transcription TEXT);
    CREATE TABLE wa_blocklist(account_id INTEGER,jid TEXT,phone TEXT);
    CREATE TABLE customers(id INTEGER PRIMARY KEY,user_id INTEGER,do_not_contact INTEGER DEFAULT 0,whatsapp TEXT,phone TEXT,contact_phone TEXT);
    CREATE TABLE contacts(customer_id INTEGER,phone TEXT,mobile TEXT);
    CREATE TABLE wa_site_link_sends(account_id INTEGER,jid TEXT,attempted_at INTEGER,status TEXT);
    INSERT INTO wa_accounts VALUES(1,3);`);
  const chats=[
    [1,'111@s.whatsapp.net','111','French'],[2,'222@s.whatsapp.net','222','Arabic'],[3,'333@s.whatsapp.net','333','Portuguese'],[4,'444@s.whatsapp.net','444','Unknown'],
    [5,'555@s.whatsapp.net','555','Pinned'],[6,'666@g.us','','Group'],[7,'777@s.whatsapp.net','777','Bound'],[8,'888@s.whatsapp.net','888','Blocked'],[9,'999@s.whatsapp.net','999','Unconfirmed']
  ];
  for(const [id,jid,phone,name] of chats)crm.prepare('INSERT INTO wa_chats(id,account_id,jid,phone,name,is_group,customer_id,pinned_at,wa_pinned_at) VALUES(?,1,?,?,?, ?,?,?,?)').run(id,jid,phone,name,jid.endsWith('@g.us')?1:0,id===7?70:null,id===5?'2026-12-20':'','');
  const texts=['Bonjour, pouvez-vous envoyer les modèles de poignées?','هل يمكنكم إرسال صور مقابض الأبواب؟','Olá, preciso de puxadores para portas, obrigado','Please share your door handle catalog','Pinned test','group text','Bound test','Blocked test','Unconfirmed test'];
  let id=0;for(let i=0;i<chats.length;i++){const [chat,jid]=chats[i];crm.prepare('INSERT INTO wa_messages VALUES(?,1,?,0,?,?,\'text\',?,\'\',\'\')').run(++id,jid,stamp(),stamp(),texts[i]);}
  crm.prepare("INSERT INTO wa_blocklist VALUES(1,'888@s.whatsapp.net','888')").run();
  crm.prepare("INSERT INTO wa_site_link_sends VALUES(1,'999@s.whatsapp.net',?,'unconfirmed')").run(Date.now()-86400000);
  state.exec('CREATE TABLE sent_log(id INTEGER PRIMARY KEY,msg_db_id INTEGER,chat_key TEXT,chat_name TEXT,action TEXT,reason TEXT,draft TEXT,message_count INTEGER,file_count INTEGER,at TEXT)');
  const preview=await campaign.buildAudience(crm,3);
  assert.equal(preview.eligible.length,4);assert.equal(preview.excludedPinned,1);assert.equal(preview.excludedGroup,1);assert.equal(preview.excludedBound,1);assert.equal(preview.excludedBlocked,1);assert.equal(preview.excludedUnconfirmed,1);
  assert.deepEqual(new Set(preview.eligible.map(x=>x.language)),new Set(['en','fr','ar','pt']));
  const started=await campaign.start(state,crm,3,stamp(0));assert.equal(started.started,true);assert.equal(started.audience,4);
  const jobs=state.prepare('SELECT language,variant,message FROM spring_campaign_jobs ORDER BY chat_id').all();
  for(const j of jobs)assert.equal(j.message,campaign.variants[j.language][j.variant]);
  assert.equal((await campaign.start(state,crm,3,stamp(0))).already,true,'重启操作幂等');
  const sent=[];const result=await campaign.tick(state,crm,{userId:3,cfg:{enabled:true,dailyLimit:300,dailyUniqueCustomers:200,followupDailySharePercent:30},sendText:async(_chat,text)=>{sent.push(text);return {status:200,body:{ok:true,message_id:'mock'}};},log:()=>{}});
  assert.equal(result.sent,true);assert.equal(sent.length,1);assert.ok(jobs.some(j=>j.message===sent[0]));
  const snapshot=await campaign.snapshot(state,crm,3);assert.equal(snapshot.sent,1);assert.equal(snapshot.queued,3);
  console.log('春节活动测试通过：近30天名单过滤、四语检测、五版轮换、旧未确认排除、启停幂等、模拟 Worker 发送');
  crm.close();state.close();
}
run().catch(e=>{console.error(e);process.exitCode=1;});
