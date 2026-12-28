'use strict';
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const statePath=path.resolve(process.env.CRM_AUTO_REPLY_STATE_DB||path.resolve(__dirname,'../auto-reply/state.db'));

function openState(file=statePath) {
  const db=new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=4000;
    CREATE TABLE IF NOT EXISTS qualification(chat_key TEXT PRIMARY KEY,status TEXT NOT NULL DEFAULT 'pending',precision TEXT DEFAULT '',purpose TEXT DEFAULT '',language TEXT DEFAULT '',evidence TEXT DEFAULT '',ask_rounds INTEGER DEFAULT 0,confidence REAL DEFAULT 0,signals TEXT DEFAULT '{}',risk_flags TEXT DEFAULT '[]',prompt_version TEXT DEFAULT '',priority TEXT DEFAULT 'normal',updated_at TEXT);
    CREATE TABLE IF NOT EXISTS followup(chat_key TEXT PRIMARY KEY,followups_sent INTEGER DEFAULT 0,last_followup_at TEXT DEFAULT '',last_followup_text TEXT DEFAULT '',closing_sent INTEGER DEFAULT 0,not_interested_until TEXT DEFAULT '',updated_at TEXT);
  `);
  for (const [table,column,definition] of [['qualification','priority',"TEXT DEFAULT 'normal'"],['followup','next_followup_at',"TEXT DEFAULT ''"],['followup','manual_requested','INTEGER DEFAULT 0'],['followup','target_msg_id','INTEGER DEFAULT 0']]) {
    if (!db.prepare('PRAGMA table_info('+table+')').all().some(r=>r.name===column)) db.exec('ALTER TABLE '+table+' ADD COLUMN '+column+' '+definition);
  }
  return db;
}

function enqueue(db,chatKey,targetMsgId,at) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`INSERT INTO qualification(chat_key,status,updated_at) VALUES(?,'pending',?)
      ON CONFLICT(chat_key) DO UPDATE SET status='pending',updated_at=excluded.updated_at`).run(chatKey,at);
    const old=db.prepare('SELECT manual_requested,target_msg_id FROM followup WHERE chat_key=?').get(chatKey);
    if (old?.manual_requested && Number(old.target_msg_id)===Number(targetMsgId)) {
      db.exec('COMMIT'); return {queued:false,duplicate:true};
    }
    db.prepare(`INSERT INTO followup(chat_key,next_followup_at,manual_requested,target_msg_id,updated_at)
      VALUES(?,?,1,?,?) ON CONFLICT(chat_key) DO UPDATE SET
      next_followup_at=excluded.next_followup_at,manual_requested=1,target_msg_id=excluded.target_msg_id,updated_at=excluded.updated_at`).run(chatKey,at,targetMsgId,at);
    db.exec('COMMIT'); return {queued:true,duplicate:false};
  } catch(e) { db.exec('ROLLBACK'); throw e; }
}
function enqueueMissed(db,crm,userId,body,at) {
  const candidates=require('./replyMonitor').missedReplies(db,crm,userId);
  const allMode=!!body.all;
  const requested=allMode?candidates:candidates.filter(c=>Number(c.id)===Number(body.chat_id)&&Number(c.msgId)===Number(body.msg_id));
  if(!allMode&&!requested.length)return {ok:false,error:'该会话已更新、已跟进或不在可加入名单中'};
  let added=0,duplicate=0,excludedPinned=0,excludedGroup=0;
  const queuedIds=[];
  for(const c of requested){
    if(c.pinned){excludedPinned++;continue;}
    if(c.isGroup){excludedGroup++;continue;}
    const latest=crm.prepare('SELECT id,from_me FROM wa_messages WHERE account_id=? AND chat_jid=? ORDER BY id DESC LIMIT 1').get(c.accountId,c.jid);
    if(!latest||Number(latest.id)!==Number(c.msgId)||Number(latest.from_me)){duplicate++;continue;}
    const result=enqueue(db,c.accountId+':'+c.jid,c.msgId,at);
    if(result.queued)added++;else duplicate++;
    queuedIds.push(Number(c.id));
  }
  return {ok:true,added,duplicate,excludedPinned,excludedGroup,queuedIds};
}
module.exports={openState,enqueue,enqueueMissed};
