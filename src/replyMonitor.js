'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const statePath=path.resolve(process.env.CRM_AUTO_REPLY_STATE_DB||path.resolve(__dirname,'../auto-reply/state.db'));

// This read-only list never feeds the delivery queue.
function missedReplies(state,crm,userId) {
  const {blockedChatSql,contactPhone}=require('./waBlocklist');
  const logic=require('../auto-reply/logic');
  if(!state.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sent_log'").get())return [];
  const hasFollowup=!!state.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='followup'").get();
  const candidates=state.prepare(`SELECT chat_key,MAX(msg_db_id) AS id FROM sent_log
    WHERE at>=datetime('now','localtime','-7 days') AND action='skip' AND reason LIKE '%冷却%'
    GROUP BY chat_key ORDER BY id DESC`).all();
  if (!candidates.length) return [];
  const chat=crm.prepare(`SELECT c.*,m.ts,m.text FROM wa_messages m
    JOIN wa_chats c ON c.account_id=m.account_id AND c.jid=m.chat_jid
    JOIN wa_accounts a ON a.id=c.account_id
    WHERE m.id=? AND m.from_me=0 AND a.user_id=? AND c.account_id||':'||c.jid=?`);
  const related=crm.prepare(`SELECT c.*, ${blockedChatSql()} AS blocked FROM wa_chats c
    WHERE c.account_id=? AND (c.id=? OR (?<>'' AND (c.phone=? OR c.phone='+'||? OR c.jid=?||'@s.whatsapp.net')))`);
  const newer=crm.prepare('SELECT 1 FROM wa_messages WHERE account_id=? AND chat_jid=? AND id>? LIMIT 1');
  const queued=hasFollowup?state.prepare('SELECT manual_requested,target_msg_id FROM followup WHERE chat_key=?'):null;
  const missed=new Map();
  for (const item of candidates) {
    const c=chat.get(item.id,userId,item.chat_key);
    if (!c || logic.isRefusal(c.text||'')) continue;
    const phone=contactPhone(c.jid,c.phone);
    const key=c.account_id+':'+(phone||c.jid);
    if (missed.has(key)) continue;
    const peers=related.all(c.account_id,c.id,phone,phone,phone,phone);
    if (peers.some(p=>p.customer_id || p.blocked || newer.get(p.account_id,p.jid,item.id))) continue;
    const isPinned=peers.some(p=>logic.isPinned(p));
    const isGroup=!!Number(c.is_group);
    const q=queued?.get(item.chat_key);
    missed.set(key,{id:c.id,accountId:c.account_id,jid:c.jid,ts:c.ts,name:c.name||'',phone:c.phone||c.jid||'',msgId:item.id,
      pinned:isPinned,isGroup,queued:!!(q?.manual_requested && Number(q.target_msg_id)===Number(item.id))});
  }
  return [...missed.values()];
}

function manualFollowups(state,crm,userId) {
  if(!state.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='followup'").get())return [];
  const rows=state.prepare("SELECT chat_key,next_followup_at,target_msg_id FROM followup WHERE manual_requested=1 ORDER BY next_followup_at").all();
  const getChat=crm.prepare("SELECT c.id FROM wa_chats c JOIN wa_accounts a ON a.id=c.account_id WHERE a.user_id=? AND c.account_id=? AND c.jid=?");
  const out=[];
  for(const r of rows){const sep=r.chat_key.indexOf(':');if(sep<1)continue;const account=Number(r.chat_key.slice(0,sep)),jid=r.chat_key.slice(sep+1),chat=getChat.get(userId,account,jid);if(!chat)continue;
    const due=Date.parse(String(r.next_followup_at||'').replace(' ','T'))||0;
    out.push({chat_id:chat.id,stage:'wait',attempts:0,due,reason:'人工加入漏回跟进队列'});
  }
  return out;
}

function snapshot(pid,crm,userId) {
  let db;
  const out={heartbeat:0, poll:0, pause:0, jobs:[], missed:[]};
  if (!fs.existsSync(statePath)) return out;
  try {
    db=new DatabaseSync(statePath,{readOnly:true});
    db.exec('PRAGMA busy_timeout=500');
    const m=Object.fromEntries(db.prepare("SELECT key,value FROM meta WHERE key IN ('heartbeat','last_poll','worker_pid','ai_pause_until')").all().map(r=>[r.key,Number(r.value)]));
    if (pid && m.worker_pid===pid) out.heartbeat=m.heartbeat||0;
    out.poll=m.last_poll||0;
    out.pause=m.ai_pause_until||0;
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='reply_jobs'").get()) {
      out.jobs=db.prepare("SELECT chat_id,stage,attempts,due,reason FROM reply_jobs ORDER BY stage='review' DESC,due").all();
    }
    if (crm && userId) {
      out.missed=missedReplies(db,crm,userId);
      out.jobs.push(...manualFollowups(db,crm,userId));
    }
  } catch(e) { out.error='队列暂不可读'; }
  finally { db?.close(); }
  return out;
}

function warning(status,data,now=Date.now()) {
  if (!status.enabled) return '自动回复已关闭';
  if (!status.running) return '自动回复进程已停止';
  if (data.error) return data.error;
  if (!data.heartbeat || now-data.heartbeat>90000) return '自动回复心跳超时';
  if (data.poll && now-data.poll>600000) return '自动回复超过 10 分钟未完成轮询';
  if (data.pause>now) return 'AI 连续失败，已短暂停用并保留队列';
  return '';
}

function start() {
  if (process.env.CRM_DB || process.env.CRM_WA_AUTH_DIR || Number(process.env.PORT||5000)!==5000) return;
  const ctrl=require('./autoReplyControl');
  const {all,run}=require('./db');
  let last='',busy=false,attempts=[];
  async function inspect() {
    if (busy || ctrl.changing() || require('./systemRestart').isRestarting()) return;
    busy=true;
    try {
      const status=ctrl.status();
      const now=Date.now();
      const message=warning(status,snapshot(status.pid),now);
      if (message && last!==message) {
        for (const u of all("SELECT id FROM users WHERE role='admin' AND active=1")) {
          run(`INSERT INTO notifications(user_id,type,title,body,link,chat_key,is_read,created_at)
             SELECT ?,'bot_health',?,'请在系统设置检查开关和 WhatsApp 连接。','/settings','',0,datetime('now','localtime')
             WHERE NOT EXISTS(SELECT 1 FROM notifications WHERE user_id=? AND title=? AND type='bot_health' AND is_read=0 AND created_at>=datetime('now','localtime','-1 hour'))`,u.id,message,u.id,message);
        }
      }
      last=message;
      attempts=attempts.filter(t=>now-t<3600000);
      if (status.enabled && !status.running && status.sessionCookieConfigured && attempts.length<3 &&
          (!attempts.length || now-attempts.at(-1)>=60000) && ctrl.readConfig().enabled===true) {
        attempts.push(now);
        await ctrl.startWorker();
      }
    } catch(e) { console.error('自动回复巡检失败',e.message); }
    finally { busy=false; }
  }
  setInterval(inspect,30000).unref();
}
module.exports={snapshot,warning,start,missedReplies,manualFollowups};
