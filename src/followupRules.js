'use strict';

const { parsePhoneNumberFromString } = require('libphonenumber-js');
const { db, all, run } = require('./db');
const { todayStr, nowStr, addDays } = require('./util');
const { contactPhone } = require('./waBlocklist');

const MERGED = '【自动归并】';
const WA_NOTES = 'WhatsApp 当天已沟通，3 天后继续跟进';

function phoneKey(value) {
  const str = String(value || '').trim();
  if (!/^\+?[\d ().-]+$/.test(str)) return '';
  const digits = str.replace(/\D/g, '').replace(/^00/, '');
  if (digits.length < 8 || digits.length > 15) return '';
  const parsed = parsePhoneNumberFromString('+' + digits);
  return parsed && parsed.isPossible() && parsed.number === '+' + digits ? digits : '';
}

function weekOf(day) {
  const date = new Date(day + 'T12:00:00');
  return 'week:' + addDays(day, -((date.getDay() + 6) % 7));
}

// 不合并档案。只对本人私有客户中名称、完整号码都一致的唯一一对 A 类和普通档案共享跟进依据。
function contactIndex(uid) {
  const customers = all(`SELECT id,company_name,customer_tier,whatsapp,phone,contact_phone,do_not_contact
    FROM customers WHERE user_id=? AND COALESCE(in_pool,0)=0`, uid);
  const index = new Map();
  const byPhone = new Map();
  for (const c of customers) {
    index.set(c.id, { primary:c.id, ids:[c.id], weeks:new Map() });
    for (const phone of new Set([c.whatsapp,c.phone,c.contact_phone].map(phoneKey).filter(Boolean))) {
      if (!byPhone.has(phone)) byPhone.set(phone, []);
      byPhone.get(phone).push(c);
    }
  }
  const name = c => String(c.company_name || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const pairs = [];
  const hits = new Map();
  for (const [phone, owners] of byPhone) {
    if (owners.length !== 2 || owners.some(c => c.do_not_contact)) continue;
    const a = owners.find(c => c.customer_tier === 'A');
    const other = owners.find(c => c.customer_tier === 'C');
    if (!a || !other || name(a).length < 4 || name(a) !== name(other)) continue;
    pairs.push({phone,a,other});
    for (const c of owners) hits.set(c.id,(hits.get(c.id) || 0) + 1);
  }
  const chats = all(`SELECT c.id,c.customer_id,c.jid,c.phone,c.sync_followup,substr(m.ts,1,10) day,
      MAX(m.ts) latest,MAX(CASE WHEN m.from_me=1 THEN m.ts END) sent
    FROM wa_accounts w JOIN wa_chats c ON c.account_id=w.id
    JOIN wa_messages m ON m.account_id=c.account_id AND m.chat_jid=c.jid
    WHERE w.user_id=? AND c.customer_id IS NOT NULL AND COALESCE(c.is_group,0)=0
      AND m.ts<>'' AND m.ts<=? AND (COALESCE(trim(m.text),'')<>'' OR m.kind IN ('audio','image','video','document','sticker','location','contact'))
    GROUP BY c.id,substr(m.ts,1,10)`, uid, nowStr());
  for (const {phone,a,other} of pairs) {
    if (hits.get(a.id)!==1 || hits.get(other.id)!==1) continue;
    const related = chats.filter(c => c.customer_id===a.id || c.customer_id===other.id);
    if (!related.length || !related.every(c => contactPhone(c.jid,c.phone)===phone)) continue;
    const group = index.get(a.id);
    group.ids.push(other.id);
    index.set(other.id,group);
  }
  for (const m of chats) {
    const group = index.get(m.customer_id);
    if (!group || !/^\d{4}-\d{2}-\d{2}$/.test(m.day)) continue;
    if (!group.latest || m.latest > group.latest.latest) group.latest = m;
    // 同步开关控制聊天正文导入。已有的沟通提醒只看实际发信时间，不要求导入聊天。
    if (!m.sent) continue;
    const week = weekOf(m.day);
    if (!group.weeks.has(week) || group.weeks.get(week).sent < m.sent) group.weeks.set(week,m);
    if (!group.lastSent || m.sent > group.lastSent) group.lastSent = m.sent;
  }
  return index;
}

function isReminder(a) {
  if (a.type !== 'WhatsApp' || a.action_type || !a.activity_date || !a.next_follow_date || a.next_follow_date !== addDays(a.activity_date.slice(0,10),3)) return false;
  if (a.subject === 'WhatsApp 会话跟进') {
    return a.next_follow_notes === 'WhatsApp 聊天自动跟进（3 天后）' &&
      a.content === 'WhatsApp 当天有聊天，系统自动安排第 3 天跟进。' && !a.outcome;
  }
  if (!a.imported || a.next_follow_notes !== WA_NOTES || a.outcome !== '当天已通过 WhatsApp 沟通') return false;
  const original = String(a.content || '').split('【原跟进记录】')[1];
  return !original || original.trim().startsWith('原跟进主题：WhatsApp 会话跟进\n');
}

function applyRules(uid, onlyCustomer) {
  const index = contactIndex(uid);
  const stats = { completed:0, retired:0, reminders:0, advanced:0 };
  const rows = all(`SELECT a.*, ta.id AS action_id,ta.period_key,ta.action_type,ta.status,
      EXISTS(SELECT 1 FROM wa_imports wi WHERE wi.activity_id=a.id) AS imported
    FROM activities a LEFT JOIN tier_actions ta ON ta.activity_id=a.id AND ta.customer_id=a.customer_id AND ta.user_id=a.user_id
    WHERE a.user_id=? AND a.archived=0 AND (ta.status='pending' OR
      (a.type='WhatsApp' AND (a.subject='WhatsApp 会话跟进' OR a.next_follow_notes=?)))
    ORDER BY a.activity_date DESC,a.id DESC`, uid, WA_NOTES);
  const groups = new Map();
  for (const a of rows) {
    const group = index.get(a.customer_id);
    if (!group || (onlyCustomer && group !== index.get(onlyCustomer))) continue;
    if (!groups.has(group)) groups.set(group,{ weekly:[], reminders:[] });
    const tasks = groups.get(group);
    if (a.action_type === 'weekly_contact' && a.status === 'pending' && a.created_by === '客户分层自动化'
        && ((a.subject === 'A类客户周度沟通' && !a.outcome) || (a.imported && a.next_follow_notes === WA_NOTES
          && a.outcome === '当天已通过 WhatsApp 沟通'))) tasks.weekly.push(a);
    else if (isReminder(a)) tasks.reminders.push(a);
  }
  const stamp = nowStr();
  function close(a,reason,sent) {
    const at = sent || stamp;
    const note = (a.outcome ? a.outcome + '\n' : '') + (sent ? '' : MERGED) + reason;
    run(`UPDATE activities SET archived=1,completed_at=?,outcome=? WHERE id=? AND user_id=? AND archived=0`,
      at,note,a.id,uid);
    if (a.action_id) run(`UPDATE tier_actions SET status=?,completed_at=? WHERE id=? AND user_id=? AND status='pending'`,
      sent ? 'completed' : 'cancelled',at,a.action_id,uid);
    stats[sent ? 'completed' : a.action_id ? 'retired' : 'reminders']++;
  }
  const thisWeek = weekOf(todayStr());
  if (!onlyCustomer) {
    // 旧版允许单独删除跟进，去掉已不存在的周任务对应的待处理标记。
    stats.retired += Number(run(`UPDATE tier_actions SET status='cancelled',completed_at=?
      WHERE user_id=? AND status='pending' AND action_type='weekly_contact' AND period_key<?
        AND NOT EXISTS (SELECT 1 FROM activities a WHERE a.id=tier_actions.activity_id)`,stamp,uid,thisWeek).changes);
  }
  for (const [group,{weekly,reminders}] of groups) {
    const current = weekly.find(a => a.period_key === thisWeek);
    let due = current?.next_follow_date;
    const currentSent = group.weeks.get(thisWeek);
    for (const a of weekly) {
      const evidence = group.weeks.get(a.period_key);
      if (evidence) {
        close(a,'本周已通过 WhatsApp 联系 · ' + evidence.sent + ' · 会话 #' + evidence.id, evidence.sent);
      } else if (a.period_key < thisWeek && (current || group.lastSent >= a.period_key.slice(5))) {
        // 从未联系的欠账沿用原到期日，不能每周五自动消除逾期。
        if (current && (!group.lastSent || group.lastSent < a.period_key.slice(5)) && a.next_follow_date && a.next_follow_date < due)
          due = a.next_follow_date;
        close(a,'旧周提醒已归档，未计为当周沟通。');
      }
    }
    const keepWeekly = current && !currentSent;
    // 旧版把到期的周任务覆盖成了 +3 天聊天记录，归档前保留最新的下次提醒时间。
    const plans = [...reminders,...weekly.filter(a => a.imported && a.next_follow_notes === WA_NOTES)]
      .sort((a,b) => b.activity_date.localeCompare(a.activity_date) || b.id-a.id);
    const latest = plans[0];
    // 补录的旧消息可能比原来的三天提醒更新。使用真实沟通日，不按补录日推算。
    const nextDate = latest && group.lastSent > latest.activity_date
      ? addDays(group.lastSent.slice(0,10),3) : latest?.next_follow_date;
    if (keepWeekly && nextDate && nextDate < due) due = nextDate;
    if (keepWeekly && due && due !== current.next_follow_date) {
      const reason = nextDate === due ? '已合并 WhatsApp 3 天跟进，沿用较早提醒日期。' : '上次周度沟通尚未落实，保留原到期日。';
      const notes = String(current.next_follow_notes || '');
      run('UPDATE activities SET next_follow_date=?,next_follow_notes=? WHERE id=? AND user_id=? AND archived=0',
        due,notes.includes(reason) ? notes : notes + '\n' + reason,current.id,uid);
      stats.advanced++;
    }
    for (const a of reminders) {
      if (keepWeekly || a !== latest) close(a,keepWeekly ? '已并入本周沟通提醒。' : '由更新的 WhatsApp 跟进接续。');
      else if (a.imported && nextDate > a.next_follow_date) {
        close(a,'已再次通过 WhatsApp 联系 · ' + group.lastSent,group.lastSent);
      } else if (nextDate > a.next_follow_date) {
        // 仅移动标准自动提醒，保持原编号和创建时间。聊天记录本身的历史日期不能重写。
        run('UPDATE activities SET activity_date=?,next_follow_date=? WHERE id=? AND user_id=? AND archived=0',
          group.lastSent,nextDate,a.id,uid);
        stats.advanced++;
      }
    }
  }
  return stats;
}

// 供实时消息、分层定时任务和一次性补记共用。没有外部发送操作。
function reconcile(userId, customerId) {
  const uid = Number(userId);
  if (!uid) throw new Error('缺少跟进账号');
  if (db.isTransaction) return applyRules(uid,customerId);
  db.exec('BEGIN IMMEDIATE');
  try {
    const stats = applyRules(uid,customerId);
    db.exec('COMMIT');
    return stats;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

module.exports = { contactIndex, reconcile, MERGED };
