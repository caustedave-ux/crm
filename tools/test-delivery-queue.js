'use strict';
// No live configuration, CRM database, WhatsApp connection or HTTP request.
const {DatabaseSync}=require('node:sqlite');
const assert=require('node:assert/strict');
const vm=require('node:vm'), fs=require('node:fs');
const logic=require('../auto-reply/logic');
const {openQueue,collectInbound}=require('../auto-reply/deliveryQueue');
const {warning}=require('../src/replyMonitor');
const {isCustomerBound,BOUND_REASON}=require('../src/waCustomerBinding');
const {blockedChatSql}=require('../src/waBlocklist');
const crm=new DatabaseSync(':memory:'), state=new DatabaseSync(':memory:');
crm.exec(`CREATE TABLE wa_chats(id INTEGER PRIMARY KEY,account_id,jid,phone,customer_id,is_group DEFAULT 0,pinned_at,wa_pinned_at,name);
 CREATE TABLE wa_blocklist(account_id,jid,phone);
 CREATE TABLE sessions(token,user_id,expires_at);
 INSERT INTO sessions VALUES('test',3,'2099-12-31');
 CREATE TABLE wa_accounts(id,user_id);
 INSERT INTO wa_accounts VALUES(1,3);
 CREATE TABLE wa_messages(id INTEGER PRIMARY KEY,account_id,chat_jid,from_me,kind,text,ts,transcription)`);
const source=fs.readFileSync(require.resolve('../auto-reply/worker'),'utf8');
const actions=[],out=[];
const sandbox={logic,openQueue,collectInbound,crm,state,queue:null,blockedChatSql,isCustomerBound,BOUND_REASON,
  apiPostForm:async (url,p)=>{actions.push(p);return {body:{ok:true}};},
  cfg:{enabled:true,sessionCookie:'test',qualify:{enabled:true,sendMaterialPackage:true},skipGroups:true,cooldownMinutes:10},
  cookieUserId:3, running:true, inTick:false,log:(level,msg)=>{if(level==='ERROR') console.log('模拟故障',msg)},hasWaPinnedCol:null,
  updateDeepChatStage:async()=>null,
  springCampaignTick:async()=>null,
  KIND_LABEL_TEXTS:new Set(['[图片]','[视频]','[语音]']),BLOCKED_ERROR:'blocked',FACEBOOK_CLOSING_TAG:'facebook_invitation',
  sleep:async()=>{},buildJudgeContext:()=>({}),prepareMaterial:()=>({kind:'stock',files:['demo']}),
  sendText:async id=>{out.push(id);return {status:200,body:{ok:true}};},
  require:()=>({judge:async()=>({ok:true,verdict:{precision:'unknown',purpose:'other',reply:'Which model?',signals:{}}})})};
for (const name of ['nowStr','initState','ensureStateColumn','metaGet','metaSet','getQualification','saveQualification','getChat','isRelatedPinned','isBlockedChat','chatTableHasWaPinned','getLastMsg','getLastCustomerMsg','ownsChat','recordLog','lastAutoReplyAt','sentToday','sentCustomersToday','chatSentToday','getFollowup','saveFollowup','resetFollowupEpisode','afterCustomer','answeredQuestion','recordFailure','runJob','processChat','processQualified','deliver','remindReviews','tick']) {
  let code=source.match(new RegExp('(?:async )?function '+name+'\\([\\s\\S]*?\\n\\}'))?.[0];
  assert.ok(code,name);
  vm.runInNewContext(code.replace('state = new DatabaseSync(STATE_PATH);',''),sandbox);
}
sandbox.todayStr=()=>sandbox.nowStr().slice(0,10);
sandbox.initState();
const q=sandbox.queue=openQueue(state);
const keys=i=>'1:'+i+'@lid';
function message(i,id,text='locks',mine=0,kind='text') {
  crm.prepare('INSERT OR IGNORE INTO wa_chats(id,account_id,jid,phone,name) VALUES(?,1,?,?,?)').run(i,i+'@lid','',String(i));
  crm.prepare('INSERT INTO wa_messages VALUES(?,1,?,?,?,?,?,NULL)').run(id,i+'@lid',mine,kind,text,sandbox.nowStr());
}
function sourceGreeting(){ return fs.readFileSync(require.resolve('../auto-reply/logic'),'utf8').match(/const welcome = '([^']+)'/)[1]; }
async function test(){
  const now=Date.now();
  assert.ok(warning({enabled:true,running:true},{heartbeat:now-91000},now));
  assert.equal(warning({enabled:true,running:true},{heartbeat:now},now),'');
  assert.ok(logic.unsafeDraft('USD 3.25')); assert.ok(logic.unsafeDraft('https://example.com'));
  assert.ok(logic.unsafeDraft('+86 1234567890')); assert.equal(logic.unsafeDraft('50 pcs?'),'');
  assert.ok(!logic.HARD_STOP_RE.test('I will return tomorrow')); assert.ok(logic.HARD_STOP_RE.test('return the order'));
  assert.equal(logic.decideQualification({precision:'unknown',purpose:'catalog',signals:{existingCustomer:true}},null,{},{customerBound:false}).action,'ask');
  const greeting=sourceGreeting();
  const incoming={ts:'2026-12-24 10:00:00'};
  const msg={ts:'2026-12-24 10:00:01',kind:'text',from_me:1,text:greeting};
  assert.ok(logic.isWelcome(msg,incoming));
  assert.ok(!logic.isWelcome({...msg,text:greeting+' manual'},incoming));
  assert.ok(!logic.isWelcome({...msg,ts:'2026-12-24 10:04:00'},incoming));
  message(1,1);collectInbound(crm,q,null,true);assert.equal(q.due().length,0);
  message(1,2);message(2,3);message(2,4);
  const real=sandbox.processChat;
  sandbox.processChat=async j=>{if(j.account_id===1 && j.chat_id===1) throw Error('bad');return real(j);};
  await sandbox.tick();
  assert.deepEqual(out,[2]); assert.equal(q.get(keys(1)).stage,'retry');
  assert.equal(sandbox.metaGet('cursor'),'4');assert.equal(q.due().length,0);
  for(let i=0;i<2;i++){state.exec("UPDATE reply_jobs SET due=0");await sandbox.tick();}
  assert.equal(q.get(keys(1)).stage,'review');assert.equal(actions.length,1);
  await sandbox.tick();assert.equal(actions.length,1);
  sandbox.processChat=real;
  message(2,5,'50'); await sandbox.tick();assert.deepEqual(out,[2,2]);
  message(3,6);sandbox.metaSet('last_reply:'+keys(3),sandbox.nowStr());await sandbox.tick();
  assert.equal(q.get(keys(3)).stage,'wait');
  message(3,7,'operator',1);state.exec("UPDATE reply_jobs SET due=0 WHERE stage='wait'");await sandbox.tick();assert.ok(!q.get(keys(3)));
  message(4,8);sandbox.cfg.dailyLimit=1;await sandbox.tick();assert.equal(q.get(keys(4)).stage,'wait');
  sandbox.cfg.dailyLimit=250;
  crm.exec("UPDATE wa_chats SET customer_id=10 WHERE id=4");
  state.exec("UPDATE reply_jobs SET due=0 WHERE stage='wait'");await sandbox.tick();assert.ok(!q.get(keys(4)));
  message(5,9,'[语音]',0,'audio');await sandbox.tick();assert.equal(q.get(keys(5)).stage,'wait');
  crm.exec("UPDATE wa_messages SET transcription='Hello' WHERE id=9");
  state.exec("UPDATE reply_jobs SET due=0 WHERE stage='wait'");await sandbox.tick();assert.equal(out.at(-1),5);
  message(6,10,'stock');sandbox.saveQualification(keys(6),{status:'qualified',confidence:1});
  sandbox.metaSet('material_sent:'+keys(6)+':stock',sandbox.nowStr());
  await sandbox.tick();assert.match(q.get(keys(6)).reason,/相同素材/);
  message(7,11); sandbox.sendText=async()=>{throw Error('timeout');};
  await sandbox.tick();assert.equal(q.get(keys(7)).stage,'review');
  message(8,12);collectInbound(crm,q,11,true);q.sending(q.get(keys(8)));openQueue(state).recover();
  assert.equal(q.get(keys(8)).stage,'review');
  assert.throws(()=>q.collect([{account_id:1,chat_jid:'bad',last_customer_id:null,chat_id:9}],100));
  assert.equal(sandbox.metaGet('cursor'),'12');
  message(1,13,'operator',1);await sandbox.tick();assert.ok(!q.get(keys(1)));
  const {missedReplies}=require('../src/replyMonitor');
  sandbox.recordLog({msgDbId:5,chatKey:keys(2),action:'skip',reason:'冷却'});
  assert.deepEqual(missedReplies(state,crm,3).map(r=>r.id),[2]);
  assert.deepEqual(missedReplies(state,crm,4),[]);
  message(2,14,'operator',1);assert.deepEqual(missedReplies(state,crm,3),[]);
  console.log('隔离投递测试通过，未调用外部接口');
}
test().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{state.close();crm.close();});
