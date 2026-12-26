'use strict';
// 客户分层测试：使用 D 盘临时数据库，不触碰 data/crm.db
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { todayStr, nowStr, addDays } = require('../src/util');

const TMP_DIR = 'D:/Codex/tmp';
fs.mkdirSync(TMP_DIR, { recursive: true });
const dbPath = path.join(TMP_DIR, 'crm-tier-test-' + process.pid + '.db');
try { fs.unlinkSync(dbPath); } catch (e) {}
process.env.CRM_DB = dbPath;

const dbx = require('../src/db');
const { db, run, get, all, seedBase } = dbx;
const tiers = require('../src/customerTiers');

seedBase();
// 清掉演示业务数据，只保留账号，构造可重复的测试夹具。
run('DELETE FROM payment_records');
run('DELETE FROM documents');
run('DELETE FROM activities');
run('DELETE FROM contacts');
run('DELETE FROM customers');
run('DELETE FROM website_inquiries');

const admin = get("SELECT * FROM users WHERE username='admin'");
const sales = get("SELECT * FROM users WHERE username='sales'");
assert(admin && sales, '种子账号存在');

function insertCustomer(userId, name, options) {
  const o = options || {};
  const stamp = o.createdAt || nowStr();
  const r = run(`INSERT INTO customers(user_id,company_name,country,industry,status,level,tier_override,do_not_contact,in_pool,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`, userId, name, o.country || '尼日利亚 Nigeria', o.industry || 'Door Hardware',
    o.status || '潜在客户', '普通', o.override || '', o.doNotContact ? 1 : 0, o.inPool ? 1 : 0, stamp, stamp);
  return Number(r.lastInsertRowid);
}
function insertDoc(userId, customerId, no, amount, currency, status) {
  const stamp = nowStr();
  const r = run(`INSERT INTO documents(user_id,doc_no,doc_type,customer_id,title,issue_date,currency,status,total_amount,items,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, userId, no, 'pi', customerId, no, todayStr(), currency || 'CNY',
    status || '已确认', amount, '[]', stamp, stamp);
  return Number(r.lastInsertRowid);
}
function insertPayment(docId, amount) {
  run(`INSERT INTO payment_records(doc_id,amount,paid_at,note,created_by,created_at) VALUES(?,?,?,?,?,?)`,
    docId, amount, nowStr(), '测试回款', 'test', nowStr());
}

const old = addDays(todayStr(), -400) + ' 00:00:00';
const aId = insertCustomer(admin.id, 'A Customer');
insertPayment(insertDoc(admin.id, aId, 'T-A', 26000, 'CNY'), 26000);
const bId = insertCustomer(admin.id, 'B Customer');
insertPayment(insertDoc(admin.id, bId, 'T-B', 5000, 'CNY'), 5000);
const cId = insertCustomer(admin.id, 'C Customer');
const dId = insertCustomer(admin.id, 'D Customer', { createdAt: old });
const manualId = insertCustomer(admin.id, 'Manual C Customer', { override: 'C' });
insertPayment(insertDoc(admin.id, manualId, 'T-M', 50000, 'CNY'), 50000);
const blockedId = insertCustomer(admin.id, 'Blocked Customer', { override: 'A', doNotContact: true });
const poolId = insertCustomer(admin.id, 'Pool Customer', { inPool: true });
insertPayment(insertDoc(admin.id, poolId, 'T-P', 100000, 'CNY'), 100000);
const unpaidId = insertCustomer(admin.id, 'Unpaid PI Customer');
insertDoc(admin.id, unpaidId, 'T-U', 900000, 'CNY');
const otherId = insertCustomer(sales.id, 'Other User Customer');
insertPayment(insertDoc(sales.id, otherId, 'T-O', 30000, 'CNY'), 30000);

tiers.refreshTiers(admin.id, { force: true });
const rows = tiers.calculateForUser(admin.id, new Date());
const byName = Object.fromEntries(rows.map(row => [row.customer.company_name, row]));
assert.equal(byName['A Customer'].tier, 'A', '已回款 2.6 万应为 A');
assert.equal(byName['B Customer'].tier, 'B', '已回款但未到 A 门槛应为 B');
assert.equal(byName['C Customer'].tier, 'C', '新客户无贡献应为 C');
assert.equal(byName['D Customer'].tier, 'D', '400 天无触点应为 D');
assert.equal(byName['Manual C Customer'].tier, 'C', '人工覆盖优先于自动贡献值');
assert.equal(byName['Blocked Customer'].tier, 'D', '禁止主动联系必须落为 D');
assert.equal(byName['Pool Customer'], undefined, '公共池客户不参与个人分层');
assert.equal(byName['Other User Customer'], undefined, '不同账号客户必须隔离');
assert.notEqual(byName['Unpaid PI Customer'].tier, 'A', '未付款 PI 总额不能直接算成 A');
assert(byName['Unpaid PI Customer'].metrics.paidCny === 0, '未付款 PI 不计回款');

const run1 = tiers.ensureTierActions(admin.id);
assert(run1.created >= 2, 'A/B 客户应生成周期动作');
const weekly = all("SELECT * FROM tier_actions WHERE user_id=? AND customer_id=? AND action_type='weekly_contact'", admin.id, aId);
const monthly = all("SELECT * FROM tier_actions WHERE user_id=? AND customer_id=? AND action_type='monthly_brief'", admin.id, bId);
assert.equal(weekly.length, 1, 'A 类生成每周沟通任务');
assert.equal(monthly.length, 1, 'B 类生成每月简报任务');
const before = get('SELECT COUNT(*) c FROM tier_actions').c;
tiers.ensureTierActions(admin.id);
const after = get('SELECT COUNT(*) c FROM tier_actions').c;
assert.equal(after, before, '同一周期重复刷新不能重复生成任务');
assert.equal(all("SELECT id FROM tier_actions WHERE user_id=? AND customer_id=?", admin.id, dId).length, 0, 'D 类不生成自动动作');

const overrideResult = tiers.setTierOverride(admin.id, bId, 'D', false);
assert(overrideResult.cancelled >= 1, '改为 D 类后应关闭原 B 类自动任务');
const bAfter = get('SELECT * FROM customers WHERE id=?', bId);
assert.equal(bAfter.customer_tier, 'D', '人工改 D 应持久化');
const cancelled = get("SELECT * FROM tier_actions WHERE customer_id=? AND action_type='monthly_brief' ORDER BY id DESC LIMIT 1", bId);
assert.equal(cancelled.status, 'cancelled', 'B 类自动任务应标记取消');

const rec = tiers.campaignRecipients(admin.id, [aId, cId, dId, manualId, blockedId]);
assert.deepEqual(rec.map(x => Number(x.id)).sort((a, b) => a - b), [cId, manualId].sort((a, b) => a - b), '群发只允许 C 类、未禁联、本人客户');

tiers.logCampaign(admin.id, 'test message', 1, 1, 0, [{ ok: true }]);
assert.equal(get('SELECT COUNT(*) c FROM tier_campaigns WHERE user_id=?', admin.id).c, 1, '群发记录可审计');

// A 类老档案只有电话，WhatsApp 实际绑定到同号的 C 类档案。
const rules = require('../src/followupRules');
const wa = require('../src/wa');
const briefCustomer = insertCustomer(admin.id,'Monthly only',{override:'B'});
tiers.refreshTiers(admin.id,{force:true});
tiers.ensureTierActions(admin.id);
const briefAction = () => get("SELECT * FROM tier_actions WHERE customer_id=? AND action_type='monthly_brief' ORDER BY period_key DESC LIMIT 1",briefCustomer);
assert.equal(briefAction().activity_id,null,'月度简报不生成跟进卡片');
const currentWeek = weekly[0].period_key.slice(5);
const previousWeek = addDays(currentWeek,-7);
const mobile = '2348099000102';
const aliasId = insertCustomer(admin.id,'A-CUSTOMER',{override:'C'});
run('UPDATE customers SET phone=? WHERE id=?','+'+mobile,aId);
run("UPDATE customers SET whatsapp=?,customer_tier='C' WHERE id=?",mobile,aliasId);
const owner = wa.ensureAccount(admin.id);
const jid = '1200001@lid';
const chatId = Number(run(`INSERT INTO wa_chats(account_id,jid,phone,customer_id,sync_followup)
  VALUES(?,?,?,?,1)`,owner.id,jid,mobile,aliasId).lastInsertRowid);
const add = (key,me,at) => run(`INSERT INTO wa_messages(account_id,chat_jid,msg_id,from_me,ts,text)
  VALUES(?,?,?,?,?,'hello')`,owner.id,jid,key,me,at);
const oldTask = Number(run(`INSERT INTO activities(customer_id,user_id,subject,type,created_by,activity_date,next_follow_date,archived)
  VALUES(?,?,'A类客户周度沟通','其他','客户分层自动化',?,?,0)`,aId,admin.id,previousWeek,addDays(previousWeek,4)).lastInsertRowid);
run(`INSERT INTO tier_actions(customer_id,user_id,tier,action_type,period_key,activity_id,status)
  VALUES(?,?,'A','weekly_contact',?,?,'pending')`,aId,admin.id,'week:'+previousWeek,oldTask);
const manual = Number(run(`INSERT INTO activities(customer_id,user_id,type,subject,content,activity_date,next_follow_date,archived)
  VALUES(?,?,'报价','核价','保留原始报价',?,?,0)`,aliasId,admin.id,nowStr(),todayStr()).lastInsertRowid);
const state = id => get('SELECT status FROM tier_actions WHERE activity_id=?',id).status;
add('lastWeek',1,previousWeek+' 09:00:00');
add('in',0,nowStr());
assert(wa.syncChatFollowup(chatId).ok);
assert.equal(state(oldTask),'completed','按真实消息时间补到上周');
assert.equal(state(weekly[0].activity_id),'pending','本周仅来信不能冒充我方已回复');
assert.equal(get('SELECT content FROM activities WHERE id=?',manual).content,'保留原始报价');
assert.equal(briefAction().status,'pending','聊天不能完成简报');
run('UPDATE wa_chats SET sync_followup=0 WHERE id=?',chatId);
add('out',1,nowStr());
run('UPDATE customers SET phone=? WHERE id=?','+2349099000102',aId);
rules.reconcile(admin.id);
assert.equal(state(weekly[0].activity_id),'pending','同名与局部号码相同不能归并');
run('UPDATE customers SET phone=? WHERE id=?',mobile,aId);
run("DELETE FROM wa_messages WHERE account_id=? AND msg_id='out'",owner.id);
const reminder = wa.scheduleWhatsAppFollowup(aliasId,'',admin,3).id;
run('UPDATE activities SET activity_date=?,next_follow_date=? WHERE id=?',previousWeek+' 09:00:00',addDays(previousWeek,3),reminder);
run('UPDATE activities SET next_follow_date=? WHERE id=?',addDays(todayStr(),-10),weekly[0].activity_id);
rules.reconcile(admin.id);
assert.equal(state(weekly[0].activity_id),'pending','关闭正文同步时仅收到来信不算已联系');
const history = () => all('SELECT id,content FROM activities WHERE id IN (SELECT activity_id FROM wa_imports WHERE customer_id=?)',aliasId);
const beforeSend = history();
const autoId = wa.scheduleWhatsAppFollowup(aliasId,'',admin,3).id;
run('UPDATE activities SET activity_date=?,next_follow_date=? WHERE id=?',previousWeek+' 09:00:00',addDays(previousWeek,3),autoId);
const sentAt = nowStr();
assert(wa.storeMessage(owner.id,{key:{remoteJid:jid,fromMe:true,id:'live-out'},
  message:{conversation:'private message'},messageTimestamp:Date.parse(sentAt.replace(' ','T'))/1000},{live:true}));
setTimeout(() => {
  assert.equal(state(weekly[0].activity_id),'completed','关闭正文同步时同号档案实时发信仍完成逾期周任务');
  assert.equal(get('SELECT completed_at FROM activities WHERE id=?',weekly[0].activity_id).completed_at,sentAt);
  assert.equal(get('SELECT next_follow_date FROM activities WHERE id=? AND archived=0',autoId).next_follow_date,addDays(todayStr(),3));
  assert.deepEqual(history(),beforeSend,'关闭同步不能导入正文');
  assert.equal(get('SELECT sync_followup FROM wa_chats WHERE id=?',chatId).sync_followup,0);
  assert.deepEqual(rules.reconcile(admin.id),{completed:0,retired:0,reminders:0,advanced:0});
  run('UPDATE wa_chats SET sync_followup=1 WHERE id=?',chatId);
  assert(wa.syncChatFollowup(chatId).ok);
  assert.equal(state(weekly[0].activity_id),'completed','同号聊天回写本周任务');
  assert.equal(get('SELECT archived FROM activities WHERE id=?',manual).archived,0);
  assert.equal(briefAction().status,'pending');
  tiers.ensureTierActions(admin.id);
  assert(wa.syncChatFollowup(chatId).ok);
  assert.equal(get(`SELECT COUNT(*) n FROM activities WHERE customer_id IN (?,?) AND archived=0
    AND next_follow_date<>'' AND id<>?`,aId,aliasId,manual).n,1,'自动提醒只有一个');
  assert.equal(get('SELECT COUNT(*) n FROM wa_imports WHERE customer_id=?',aliasId).n,2,'两天聊天不重复');
  assert.deepEqual(rules.reconcile(admin.id),{completed:0,retired:0,reminders:0,advanced:0});
  assert(!rules.contactIndex(sales.id).has(aId),'业务员隔离');
  const {followupsPage,followupHistory} = require('../src/views/pages_core');
  const overduePage = () => followupsPage({query:{view:'overdue'},user:admin,flash:()=>[]});
  assert(!overduePage().includes('data-fu-card="'+aId+'"'),'已联系的周任务不留在逾期面板');
  const oldBrief = (subject,type) => Number(run(`INSERT INTO activities(customer_id,user_id,type,subject,content,
    created_by,activity_date,next_follow_date,archived) VALUES(?,?,?,?,'原始内容','客户分层自动化',?,?,0)`,
    briefCustomer,admin.id,type,subject,previousWeek,addDays(todayStr(),-2)).lastInsertRowid);
  const old = oldBrief('WhatsApp 聊天记录','WhatsApp');
  const current = oldBrief('B类客户月度行业简报','其他');
  run("INSERT INTO wa_imports(customer_id,day,activity_id) VALUES(?,?,?)",briefCustomer,previousWeek,old);
  run(`INSERT INTO tier_actions(customer_id,user_id,tier,action_type,period_key,activity_id,status)
    VALUES(?,?,'B','monthly_brief','month:2001-01',?,'pending')`,briefCustomer,admin.id,old);
  run('UPDATE tier_actions SET activity_id=? WHERE id=?',current,briefAction().id);
  run('UPDATE wa_chats SET customer_id=?,sync_followup=0 WHERE id=?',briefCustomer,chatId);
  const briefCard = 'data-fu-card="'+briefCustomer+'"';
  assert(overduePage().includes(briefCard),'复现上月简报显示逾期');
  tiers.ensureTierActions(admin.id);
  tiers.ensureTierActions(admin.id);
  assert.equal(briefAction().status,'pending','发信和刷新都不能完成简报');
  assert.equal(briefAction().activity_id,null);
  assert.equal(get("SELECT status FROM tier_actions WHERE customer_id=? AND period_key='month:2001-01'",briefCustomer).status,'cancelled');
  for (const view of ['pending','due','overdue','today','unscheduled','completed']) {
    assert(!followupsPage({query:{view},user:admin,flash:()=>[]}).includes(briefCard),'简报不计入 '+view);
  }
  const timeline = followupHistory({params:{id:briefCustomer},query:{},user:admin});
  assert(timeline.includes('原始内容') && timeline.includes('已归并') && timeline.includes('B类客户月度行业简报'));
  assert.equal(get('SELECT activity_id FROM wa_imports WHERE customer_id=?',briefCustomer).activity_id,old);
  const adjusted = wa.scheduleWhatsAppFollowup(briefCustomer,'',admin,3).id;
  assert(!overduePage().includes(briefCard));
  assert(followupsPage({query:{view:'week'},user:admin,flash:()=>[]}).includes(briefCard),'正常三天提醒仍在未来计划');
  run('UPDATE activities SET activity_date=?,next_follow_date=? WHERE id=?',previousWeek+' 09:00:00',addDays(todayStr(),-1),adjusted);
  rules.reconcile(admin.id,briefCustomer);
  assert.equal(get('SELECT next_follow_date FROM activities WHERE id=?',adjusted).next_follow_date,addDays(todayStr(),-1),'手动改期不自动顺延');
  assert(overduePage().includes(briefCard),'保留同客户手动指定的到期日');
  console.log('customer tiers: all tests passed');
  db.close();
  try { fs.unlinkSync(dbPath); } catch (e) {}
}, 300);
