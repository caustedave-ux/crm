'use strict';

// 只用内存数据库和模拟发送函数，不加载真实 worker 的启动入口、配置或网络。
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const vm = require('node:vm');
const fs = require('node:fs');
const logic = require('../auto-reply/logic');
const { isCustomerBound, BOUND_REASON } = require('../src/waCustomerBinding');
const crm = new DatabaseSync(':memory:');
crm.exec("CREATE TABLE wa_chats (id INTEGER PRIMARY KEY, account_id, jid, phone, customer_id, is_group DEFAULT 0)");
const add = crm.prepare('INSERT INTO wa_chats (id,account_id,jid,phone,customer_id) VALUES (?,?,?,?,?)');
add.run(1, 1, '123456789@s.whatsapp.net', '', 42);
add.run(2, 1, '456@lid', '+123 456-789', null);
add.run(3, 2, '123456789@s.whatsapp.net', '', null);
add.run(4, 1, '123456789@lid', '', null);
const read = id => crm.prepare('SELECT * FROM wa_chats WHERE id=?').get(id);
const bind = id => crm.prepare('UPDATE wa_chats SET customer_id=? WHERE id=1').run(id);
const source = fs.readFileSync(require.resolve('../auto-reply/worker'), 'utf8');
const events = [];
const sandbox = {
  queue:null, getLastCustomerMsg:()=>null, afterCustomer:()=>false, crm, logic, isCustomerBound, BOUND_REASON, cfg: { enabled: true }, cookieUserId: 0,
  isBlockedChat: () => false, isRelatedPinned: () => false, metaSet() {}, log() {},
  nowStr: () => '2026-12-19 12:00:00', getLastMsg: () => null,
  FACEBOOK_CLOSING_TAG: 'facebook_invitation', BLOCKED_ERROR: 'blocked',
  recordLog: row => events.push(row), sleep: async () => {},
};
for (const name of ['getChat', 'processChat', 'processQualified', 'processFollowup', 'deliver']) {
  const fn = source.match(new RegExp('(?:async )?function ' + name + '\\([\\s\\S]*?\\n\\}'));
  assert.ok(fn, name);
  vm.runInNewContext(fn[0], sandbox);
}

async function test() {
  assert.equal(isCustomerBound(crm, read(3)), false);
  assert.equal(isCustomerBound(crm, read(4)), false);
  const chat = read(2);
  const key = '1:' + chat.jid;
  const item = { account_id: 1, chat_jid: chat.jid, last_customer_id: 10 };
  const batch = [{ type: 'text', text: 'sample' }, { type: 'file', path: 'demo.pdf' }];
  for (const id of [1, 2]) {
    const row = read(id);
    assert.ok(isCustomerBound(crm, row));
    assert.equal(await sandbox.processChat({ ...item, chat_jid: row.jid }), true);
    assert.equal(events.at(-1).reason, BOUND_REASON);
    await sandbox.processFollowup({ chat_key: '1:' + row.jid, precision: 'high', confidence: 1,
      signals: JSON.stringify({ purchaseIntent: 'clear', productSpecific: true }) }, {});
    const blocked = await sandbox.deliver(row, key, 10, batch, '', 'followup:new', { skipHumanCheck: true });
    assert.equal(blocked.skipped, true);
  }
  bind(null);
  assert.equal(isCustomerBound(crm, chat), false);
  Object.assign(sandbox, {
    getQualification: () => null, buildJudgeContext: () => ({}),
    state: { prepare: () => ({ all: () => [] }) },
    require: () => ({ judge: async () => { bind(42); return { ok: true }; } }),
  });
  assert.equal(await sandbox.processQualified(item, chat, key, 10, '', []), true);
  assert.equal(events.at(-1).reason, BOUND_REASON);
  bind(null);
  let calls = 0;
  sandbox.sendText = async () => { calls++; bind(42); return { status: 200, body: { ok: true } }; };
  const partial = await sandbox.deliver(chat, key, 10, batch, '', 'material:stock');
  assert.equal(partial.sentCount, 1);
  assert.equal(partial.sentFiles, 0);
  assert.equal(partial.error, BOUND_REASON);
  bind(null);
  sandbox.sendText = async () => { calls++; return { status: 429, body: { error: '发送太快' } }; };
  sandbox.sleep = async () => bind(42);
  assert.equal((await sandbox.deliver(chat, key, 10, batch, '')).skipped, true);
  assert.equal(calls, 2);
  console.log('绑定、同号、账号隔离、跟进、生成中绑定、素材中断和限速重试测试通过');
}
test().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => crm.close());
