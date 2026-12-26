'use strict';
// Use a disposable account with simulated sockets only.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
process.env.CRM_DB = ':memory:';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-wa-sim-'));
process.env.CRM_WA_AUTH_DIR = root;
process.env.CRM_WA_LOG = path.join(root, 'test.log');
const handshakes = [];
const creds = { registered: true, me: { id: '100:2@s.whatsapp.net' }, routingInfo: 'test-route' };
const modulePath = require.resolve('@whiskeysockets/baileys');
require.cache[modulePath] = { loaded: true, exports: {
  useMultiFileAuthState: async () => ({ state: { creds }, saveCreds: async () => {} }),
  fetchLatestWaWebVersion: async () => ({ isLatest: true, version: [2,3000,10000002] }),
  default(config) {
    handshakes.push({ route: config.auth.creds.routingInfo, version: config.version });
    assert.equal(config.qrTimeout, undefined);
    return { ev: new EventEmitter(), end() {} };
  },
} };
const wa = require('../src/wa');
const db = require('../src/db');
async function main() {
  const account = wa.ensureAccount(903);
  const dir = path.join(root, 'account-' + account.id);
  fs.mkdirSync(dir);
  const file = path.join(dir, 'creds.json');
  fs.writeFileSync(file, JSON.stringify(creds));
  db.setSetting('wa_last_web_version_' + account.id, '2.3000.10000001');
  const { mock } = require('node:test');
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await wa.connect(903);
    const fail = () => wa.sessions.get(903).sock.ev.emit('connection.update', {
      connection: 'close', lastDisconnect: { error: { output: { statusCode: 500 }, message: 'Connection Failure', data: { reason: 500 } } }
    });
    fail();
    assert.match(wa.accountView(903).error, /500/);
    mock.timers.tick(15000);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(handshakes[1].route, undefined);
    assert.equal(creds.routingInfo, 'test-route');
    fail();
    mock.timers.tick(45000);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(handshakes[2], { route: 'test-route', version: [2,3000,10000001] });
    assert.equal(wa.accountView(903).attemptsDay, 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(file)), creds);
    fail();
    wa.stop(903);
    mock.timers.tick(120000);
    assert.equal(handshakes.length, 3);
    console.log('登录恢复测试通过');
  } finally {
    mock.timers.reset();
    clearInterval(wa.sessions.get(903)?.watchdog);
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
