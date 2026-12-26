'use strict';

const assert = require('node:assert/strict');
process.env.CRM_DB = ':memory:';
const excel = require('../src/excel');

async function main() {
  const performance = require('../src/adPerformance');
  const good = performance.qualifiesInquiry(['Need 500 pcs door lock for Dubai, what is your price?']);
  assert.equal(good.effective, true);
  assert.equal(performance.qualifiesInquiry(['Please send your catalog for door handles']).effective, false);
  assert.equal(performance.qualifiesInquiry(['I need 500 pcs for Dubai, please quote']).effective, false);

  assert.equal(performance.qualifiesInquiry(['Quel prix pour 10 cartons de serrures ?']).effective, true);
  assert.equal(performance.qualifiesInquiry(['أريد سعر ١٠ كراتين أقفال']).effective, true);
  const { run } = require('../src/db');
  const { adInboxPage } = require('../src/views/pages_ad_inbox');
  const day = '2026-11-05';
  const ts = day + ' 10:00:00';
  run("INSERT INTO wa_accounts(id,user_id) VALUES(1,11),(2,22)");
  const chat = (jid, phone, source, account=1, type='ad', group=0) => run(
    `INSERT INTO wa_chats(account_id,jid,phone,ad_source_type,ad_source_id,ad_first_seen_at,last_inbound_at,is_group)
      VALUES(?,?,?,?,?,?,?,?)`,account,jid,phone,type,source,day + ' 10:10:00',ts,group);
  let n = 0;
  const msg = (jid,at,me,text,ad='') => run(`INSERT INTO wa_messages(account_id,chat_jid,msg_id,ts,from_me,text,ad_source_type,ad_source_id)
    VALUES(1,?,?,?,?,?,?,?)`,jid,String(++n),at,me,text,ad?'ad':'',ad);
  chat('123@lid','111','A');
  chat('111@s.whatsapp.net','111','','1','');
  chat('222@lid','222','other-account',2);
  chat('333@lid','333','post',1,'post');
  chat('444@g.us','444','group',1,'ad',1);
  chat('555@lid','555','B');
  chat('666@lid','666','C');
  chat('777@lid','777','D');
  run("INSERT INTO wa_blocklist(account_id,jid,phone) VALUES(1,'555@s.whatsapp.net','555')");
  run("INSERT INTO customers(user_id,company_name,phone,do_not_contact) VALUES(11,'DNC','+666',1)");
  msg('123@lid',ts,0,'Need 100 pcs door lock','A');
  msg('111@s.whatsapp.net',ts,1,'Hi');
  msg('123@lid',day+' 10:02:00',0,'More info','new');
  msg('123@lid',day+' 10:03:00',0,'<script>test</script>');
  msg('555@lid',ts,0,'Blocked','B');
  msg('666@lid',ts,0,'Do not contact','C');
  msg('777@lid',ts,0,'Hello','D');
  msg('777@lid','2026-11-06 10:00:00',1,'Outside window');
  msg('777@lid','2026-11-06 10:01:00',0,'stop');
  const leads = performance.loadLeads(11,day,day,true);
  assert.equal(leads.length,1);
  assert.equal(leads[0].latestId,'new');
  assert.equal(leads[0].ad_source_id,'A');
  assert.equal(leads[0].waitingSince,day+' 10:02:00');
  assert.equal(leads[0].effective,true);
  assert.equal(leads[0].returned,true);
  const totals = performance.buildReport(11,day,day).totals;
  assert.deepEqual([totals.total,totals.replied,totals.returned],[4,1,1]);
  const view = (options) => adInboxPage({ query:{from:day,to:day,...options},user:{id:11},flash:()=>[] });
  const inbox = view({source:'new',tab:'pending'});
  assert.match(inbox,/&lt;script&gt;test/);
  assert.doesNotMatch(inbox,/other-account|<script>test|Blocked/);
  assert.match(view({mode:'first',source:'A',tab:'returned'}),/首次 A/);
  assert.doesNotMatch(view({mode:'first',source:'B'}),/去回复/);
  msg('111@s.whatsapp.net',day+' 10:04:00',1,'Response on alias');
  assert.equal(performance.loadLeads(11,day,day,true)[0].waitingSince,null);
  assert.match(view({tab:'pending'}),/没有符合条件/);

  const parsed = performance.normalizeSpendRows([
    { 'Ad ID': '123', 'Reporting starts': '2026-12-01', 'Reporting ends': '2026-12-01', 'Amount spent (USD)': '$12.50' },
    { 'Ad ID': '123', 'Reporting starts': '2026-12-01', 'Reporting ends': '2026-12-01', 'Amount spent (USD)': '2.50' },
    { '广告编号': '456', '报告开始时间': '2026-12-02', '报告结束时间': '2026-12-02', '花费金额 (EUR)': '7,25' },
  ]);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows.find(row => row.source_id === '123').amount, 15);
  assert.equal(parsed.rows.find(row => row.source_id === '456').currency, 'EUR');
  assert.equal(parsed.rows.find(row => row.source_id === '456').amount, 7.25);

  const invalid = performance.normalizeSpendRows([
    { 'Ad ID': '123', 'Reporting starts': '2026-12-01', 'Reporting ends': '2026-12-07', 'Amount spent (USD)': '12' },
  ]);
  assert.equal(invalid.errors.length, 1);
  assert.equal(invalid.rows.length, 0);

  const csvRows = await excel.readTabularRows(Buffer.from('\uFEFFAd ID,Reporting starts,Reporting ends,Amount spent (USD)\r\n123,2026-12-01,2026-12-01,12.50\r\n'), 'meta.csv');
  assert.equal(csvRows.length, 1);
  assert.equal(csvRows[0]['Ad ID'], '123');
  assert.equal(csvRows[0]['Reporting starts'], '2026-12-01');
  assert.equal(performance.normalizeSpendRows(csvRows).errors.length, 0);
  const xlsxBuffer = await excel.buildXlsx([{ name: 'Meta', headers: ['Ad ID', 'Reporting starts', 'Reporting ends', 'Amount spent (USD)'], rows: [['789', '2026-12-03', '2026-12-03', 4.25]] }]);
  const xlsxRows = await excel.readTabularRows(xlsxBuffer, 'meta.xlsx');
  assert.equal(xlsxRows[0]['Ad ID'], '789');
  assert.equal(Number(xlsxRows[0]['Amount spent (USD)']), 4.25);
  assert.equal(performance.parseAmount('1,234.56'), 1234.56);

  performance.importSpend(77, [{ 'Ad ID': '123', 'Reporting starts': '2026-12-01', 'Reporting ends': '2026-12-01', 'Amount spent (USD)': '15' }]);
  performance.importSpend(77, [{ 'Ad ID': '123', 'Reporting starts': '2026-12-01', 'Reporting ends': '2026-12-01', 'Amount spent (USD)': '20' }]);
  const report = performance.buildReport(77, '2026-12-01', '2026-12-01');
  assert.equal(report.rows.length, 1);
  assert.equal(report.rows[0].spend.USD, 20);
  assert.equal(performance.buildReport(78, '2026-12-01', '2026-12-01').rows.length, 0);
  console.log('广告效果统计与花费导入测试通过');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
