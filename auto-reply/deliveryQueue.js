'use strict';
// Store only message references. A new customer turn supersedes earlier work in that chat.
function openQueue(db) {
  db.exec(`PRAGMA busy_timeout=4000;
    CREATE TABLE IF NOT EXISTS reply_jobs(
      chat_key TEXT PRIMARY KEY, account_id INTEGER NOT NULL, chat_jid TEXT NOT NULL,
      last_customer_id INTEGER NOT NULL, chat_id INTEGER, stage TEXT NOT NULL DEFAULT 'ready',
      attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '',
      created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_jobs_due ON reply_jobs(stage,due);
    CREATE INDEX IF NOT EXISTS idx_event_msg ON sent_log(chat_key,msg_db_id,action);
  `);
  const put = db.prepare(`INSERT INTO reply_jobs(chat_key,account_id,chat_jid,last_customer_id,chat_id,due,created)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(chat_key) DO UPDATE SET
    last_customer_id=excluded.last_customer_id,chat_id=excluded.chat_id,stage='ready',attempts=0,
    due=excluded.due,created=excluded.created,reason='' WHERE excluded.last_customer_id>reply_jobs.last_customer_id`);
  const cursor = db.prepare("INSERT INTO meta(key,value) VALUES('cursor',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  const change = db.prepare('UPDATE reply_jobs SET stage=?,due=?,reason=?,attempts=? WHERE chat_key=? AND last_customer_id=?');
  const remove = db.prepare('DELETE FROM reply_jobs WHERE chat_key=? AND last_customer_id=?');
  const read = db.prepare('SELECT * FROM reply_jobs WHERE chat_key=?');
  const select = db.prepare("SELECT * FROM reply_jobs WHERE stage IN ('ready','wait','retry') AND due<=? ORDER BY due,last_customer_id LIMIT 40");
  const reviews = db.prepare("SELECT * FROM reply_jobs WHERE stage='review' AND due<=? ORDER BY due LIMIT 20");
  // Rotate through reviews even when the next reminder is not yet due.
  let reviewCursor=0;
  const pending=db.prepare("SELECT rowid AS seq,* FROM reply_jobs WHERE stage='review' AND rowid>? ORDER BY rowid LIMIT 20");
  const update = (j, stage, due, reason, tries=j.attempts) =>
    change.run(stage,due,reason,tries,j.chat_key,j.last_customer_id);
  return {
    collect(rows,maxId,now=Date.now()) {
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const r of rows) put.run(r.account_id+':'+r.chat_jid,r.account_id,r.chat_jid,r.last_customer_id,r.chat_id,now,now);
        cursor.run(String(maxId));
        db.exec('COMMIT');
      } catch(e) { db.exec('ROLLBACK'); throw e; }
    },
    // Never replay an in-flight network request after a crash.
    recover() {
      db.prepare("UPDATE reply_jobs SET stage='review',due=?,reason='发送时进程中断，请核对是否送达' WHERE stage='sending'").run(Date.now());
    },
    due: (now=Date.now()) => select.all(now),
    reviews(now=Date.now()) {
      const batch=pending.all(reviewCursor);
      reviewCursor=batch.length===20?batch.at(-1).seq:0;
      return [...new Map([...reviews.all(now),...batch].map(j=>[j.chat_key,j])).values()];
    },
    get: key => read.get(key),
    done: j => remove.run(j.chat_key,j.last_customer_id),
    sending: j => update(j,'sending',0,'正在发送'),
    wait: (j,at,reason) => update(j,'wait',at,reason),
    review: (j,reason,at=Date.now()) => update(j,'review',at,reason),
    fail(j,reason,now=Date.now()) {
      const n=j.attempts+1;
      if (n>=3) update(j,'review',now,'连续三次失败，'+reason,n);
      else update(j,'retry',now+(n===1?30000:120000),reason,n);
    },
  };
}

function collectInbound(crm,queue,cursor,startFromNow) {
  const max=Number(crm.prepare('SELECT MAX(id) n FROM wa_messages').get().n)||0;
  if (max<=cursor) return;
  const rows=cursor===null && startFromNow ? [] : crm.prepare(`
    SELECT m.account_id,m.chat_jid,c.id AS chat_id,MAX(m.id) AS last_customer_id
    FROM wa_messages m JOIN wa_chats c ON c.account_id=m.account_id AND c.jid=m.chat_jid
    WHERE m.id>? AND m.id<=? AND m.from_me=0 AND
      ((m.kind='text' AND trim(coalesce(m.text,''))<>'') OR m.kind IN ('image','document','video','audio'))
    GROUP BY m.account_id,m.chat_jid`).all(cursor||0,max);
  queue.collect(rows,max);
}
module.exports={openQueue,collectInbound};
