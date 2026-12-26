'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {DatabaseSync}=require('node:sqlite');
const deep=require('../src/deepChat');
const {openState,enqueue}=require('../src/autoReplyFollowupQueue');
const worker=fs.readFileSync(require.resolve('../auto-reply/worker'),'utf8');

function testStage(){
  let messages=[{from_me:0,text:'We mainly serve premium market'}];
  assert.equal(deep.analyze(messages).stage,'深聊中 0/5');
  messages.push({from_me:0,text:'Do you have model A510 door lock?'});
  assert.equal(deep.analyze(messages).stage,'深聊中 1/5');
  messages.push({from_me:0,text:'We need 500 pcs'});
  assert.equal(deep.analyze(messages).stage,'深聊中 2/5');
  messages.push({from_me:0,text:'Budget is USD 2.50 per piece'});
  let result=deep.analyze(messages);
  assert.equal(result.count,3);assert.equal(result.complete,true);assert.equal(result.stage,'深聊完成待报价');
  messages.push({from_me:0,text:'Delivery in 30 days to our warehouse in Oman'});
  result=deep.analyze(messages);assert.equal(result.count,5);assert.equal(result.items.delivery,true);assert.equal(result.items.destination,true);
  const noProduct=deep.analyze([{from_me:0,text:'Need 500 pcs, USD 2 each, delivery in 30 days to Oman'}]);
  assert.equal(noProduct.complete,false);
  const db=openState(':memory:');
  try{
    const a=enqueue(db,'1:123@s.whatsapp.net',42,'2026-12-24 10:00:00');
    assert.equal(a.queued,true);
    const row=db.prepare('select status from qualification where chat_key=?').get('1:123@s.whatsapp.net');
    const fu=db.prepare('select next_followup_at,manual_requested,target_msg_id from followup where chat_key=?').get('1:123@s.whatsapp.net');
    assert.equal(row.status,'pending');assert.equal(fu.next_followup_at,'2026-12-24 10:00:00');assert.equal(fu.manual_requested,1);assert.equal(fu.target_msg_id,42);
    assert.equal(enqueue(db,'1:123@s.whatsapp.net',42,'2026-12-24 10:01:00').duplicate,true);
  }finally{db.close();}
}

async function testWorkerNotification(){
  const crm=new DatabaseSync(':memory:');
  crm.exec(`CREATE TABLE wa_messages(account_id,jid,chat_jid,from_me,text,transcription,id INTEGER PRIMARY KEY);
    CREATE TABLE products(name,name_en,model,hs_code,status);
    CREATE TABLE wa_accounts(id,user_id);
    INSERT INTO wa_accounts VALUES(1,3);
    INSERT INTO products VALUES('Door lock','Door lock','A510','8301','在售');`);
  const messages=['premium quality','Do you have door lock model A510?','We need 500 pcs','budget USD 2.50 each'];
  for(let i=0;i<messages.length;i++)crm.prepare('insert into wa_messages values(1,?,?,?,?,?,?)').run('jid','jid',0,messages[i],'',i+1);
  const sent=[],meta=new Map();
  const sandbox={crm,deepChat:deep,logic:require('../auto-reply/logic'),cookieUserId:3,
    isRelatedPinned:()=>false,metaSet:(k,v)=>meta.set(k,String(v)),metaGet:(k,d)=>meta.has(k)?meta.get(k):d,
    nowStr:()=> '2026-12-24 10:00:00',apiPostForm:async()=>{sent.push('notify');return {body:{ok:true}};}};
  const fn=worker.match(/async function updateDeepChatStage\([\s\S]*?\n\}/)?.[0];
  assert.ok(fn);vm.runInNewContext(fn,sandbox);
  const chat={account_id:1,jid:'jid',id:7,name:'Test Buyer',is_group:0,pinned_at:'',wa_pinned_at:''};
  const r=await sandbox.updateDeepChatStage({},chat,'1:jid');
  assert.equal(r.stage,'深聊完成待报价');assert.equal(sent.length,1);
  await sandbox.updateDeepChatStage({},chat,'1:jid');assert.equal(sent.length,1);
  crm.close();
}

async function testManualFollowupWorker(){
  const crm=new DatabaseSync(':memory:'),state=openState(':memory:');
  state.exec('CREATE TABLE sent_log(id INTEGER PRIMARY KEY,chat_key TEXT,msg_db_id INTEGER,action TEXT,reason TEXT,draft TEXT,at TEXT)');
  crm.exec(`CREATE TABLE wa_chats(id INTEGER,account_id INTEGER,jid TEXT,phone TEXT,name TEXT,is_group INTEGER DEFAULT 0,pinned_at TEXT DEFAULT '',wa_pinned_at TEXT DEFAULT '',customer_id INTEGER);
    CREATE TABLE wa_blocklist(account_id,jid,phone);
    CREATE TABLE wa_messages(id INTEGER PRIMARY KEY,account_id INTEGER,chat_jid TEXT,from_me INTEGER,text TEXT,ts TEXT,kind TEXT,transcription TEXT);
    CREATE TABLE wa_accounts(id INTEGER,user_id INTEGER);
    INSERT INTO wa_accounts VALUES(1,3);
    INSERT INTO wa_chats VALUES(7,1,'buyer@s.whatsapp.net','123456789','Test Buyer',0,'','',NULL);
    INSERT INTO wa_chats VALUES(8,1,'pinned@s.whatsapp.net','987654321','Pinned',0,'yes','',NULL);
    INSERT INTO wa_chats VALUES(9,1,'group@g.us','','Group',1,'','',NULL);
    INSERT INTO wa_chats VALUES(10,1,'buyer2@s.whatsapp.net','555555555','Second Buyer',0,'','',NULL);
    INSERT INTO wa_messages VALUES(42,1,'buyer@s.whatsapp.net',0,'Can you send the door lock catalog?','2026-12-24 01:00:00','text','');
    INSERT INTO wa_messages VALUES(43,1,'pinned@s.whatsapp.net',0,'catalog please','2026-12-24 01:00:00','text','');
    INSERT INTO wa_messages VALUES(44,1,'group@g.us',0,'need item details','2026-12-24 01:00:00','text','');
    INSERT INTO wa_messages VALUES(45,1,'buyer2@s.whatsapp.net',0,'need door handle catalog','2026-12-24 01:00:00','text','');
    `);
  const key='1:buyer@s.whatsapp.net';
  enqueue(state,key,42,'2026-12-24 10:00:00');
  for(const [chatKey,id] of [[key,42],['1:pinned@s.whatsapp.net',43],['1:group@g.us',44],['1:buyer2@s.whatsapp.net',45]])
    state.prepare("insert into sent_log(chat_key,msg_db_id,action,reason,at) values(?,?,'skip','冷却结束后重新检查','2026-12-24 10:00:00')").run(chatKey,id);
  const addAll=require('../src/autoReplyFollowupQueue').enqueueMissed(state,crm,3,{all:true},'2026-12-24 10:01:00');
  assert.deepEqual({added:addAll.added,duplicate:addAll.duplicate,pinned:addAll.excludedPinned,group:addAll.excludedGroup},{added:1,duplicate:1,pinned:1,group:1});
  const visible=require('../src/replyMonitor').manualFollowups(state,crm,3);
  assert.equal(visible.length,2,'人工加入的会话应出现在首页队列');assert.ok(visible.some(x=>x.chat_id===7));assert.ok(visible.some(x=>x.chat_id===10));
  const sends=[],logs=[];
  const sandbox={state,crm,logic:require('../auto-reply/logic'),FOLLOWUP_QUESTION_BLOCKED:'followup question blocked',FACEBOOK_CLOSING_TAG:'facebook_invitation',cfg:{enabled:true,dailyLimit:300,dailyUniqueCustomers:200,followupDailySharePercent:30,cooldownMinutes:10,skipGroups:true,followup:{minSilenceHours:8,maxSilenceHours:12,maxFollowups:1,sendClosing:false}},
    cookieUserId:3,queue:{get:()=>null},getChat:()=>crm.prepare('select * from wa_chats where id=7').get(),isBlockedChat:()=>false,
    isCustomerBound:()=>false,isRelatedPinned:chat=>!!String(chat.pinned_at||chat.wa_pinned_at||''),ownsChat:()=>true,
    getFollowup:chatKey=>state.prepare('select * from followup where chat_key=?').get(chatKey),
    saveFollowup:(chatKey,d)=>state.prepare(`update followup set followups_sent=?,last_followup_at=?,last_followup_text=?,closing_sent=?,next_followup_at='',manual_requested=0,target_msg_id=0,updated_at=? where chat_key=?`).run(d.followupsSent,d.lastFollowupAt,d.lastFollowupText,d.closingSent?1:0,'2026-12-24 10:00:00',chatKey),
    metaGet:(k,d)=>k==='cursor'?'42':d,lastAutoReplyAt:()=>'',humanTookOver:()=>false,getLastCustomerMsg:()=>({id:42,ts:'2026-12-24 01:00:00',text:'Can you send the door lock catalog?'}),
    sentFacebookInvitation:()=>null,sentToday:()=>0,chatSentToday:()=>0,sentCustomersToday:()=>0,todayStr:()=> '2026-12-24',nowStr:()=> '2026-12-24 10:00:00',
    buildJudgeContext:()=>({transcript:'door lock'}),recordLog:()=>{},log:(...x)=>logs.push(x),deliver:async()=>{sends.push('mocked-send');return {sent:true}},
    require:()=>({generateFollowup:async()=>({ok:true,text:'Would you like the details?'} )})};
  const get=worker.match(/function getFollowup\([\s\S]*?\n\}/)?.[0];
  const save=worker.match(/function saveFollowup\([\s\S]*?\n\}/)?.[0];
  const process=worker.match(/async function processFollowup\([\s\S]*?\n\}/)?.[0];
  for(const code of [get,save,process]){assert.ok(code);vm.runInNewContext(code,sandbox);}
  await sandbox.processFollowup({chat_key:key,status:'pending',precision:'',confidence:0,signals:'{}'},sandbox.cfg.followup);
  assert.equal(sends.length,1,'人工加入的待跟进任务应进入 Worker 发送路径');
  assert.equal(sandbox.getFollowup(key).manual_requested,0,'发送后应清除待加入标记');
  enqueue(state,'1:pinned@s.whatsapp.net',43,'2026-12-24 10:00:00');
  sandbox.getChat=()=>crm.prepare('select * from wa_chats where id=8').get();
  sandbox.getLastCustomerMsg=()=>({id:43,ts:'2026-12-24 01:00:00',text:'catalog please'});
  await sandbox.processFollowup({chat_key:'1:pinned@s.whatsapp.net',status:'pending',precision:'',confidence:0,signals:'{}'},sandbox.cfg.followup);
  assert.equal(sends.length,1,'置顶会话必须被 Worker 排除');
  assert.equal(sandbox.getFollowup('1:pinned@s.whatsapp.net').manual_requested,0,'排除置顶后应从待跟进队列移除');
  crm.close();state.close();
}

(async()=>{testStage();await testWorkerNotification();await testManualFollowupWorker();console.log('深聊阶段、弹窗去重、跟进队列幂等、Worker 队列投递与置顶拦截测试通过');})().catch(e=>{console.error(e);process.exitCode=1;});
