// Only public lifecycle metadata crosses this boundary, never raw audit details.
import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const relayKinds=new Set(['held','approved','denied','queued','delivered','claimed','progress',
  'requeued','rerouted','needs_input','answered_input','replied','expired','hold_expired','cancelled','task_auto_filed'])
const notes=new Set(['untaken','stale_claim'])
const workerKinds=new Set(['worker_start','thread_start','turn_start','message_ready','plan_updated',
  'tool_start','tool_end','tool_error','turn_done','turn_error','worker_timeout','empty_result',
  'reply_start','reply_error','desktop_queue','desktop_start','desktop_done','desktop_error'])
const phases=new Set(['failed','answered','declined','expired','cancelled'])
function kind(row){
  if(relayKinds.has(row.event))return row.event
  if(row.event==='relay_note'){
    try{const label=JSON.parse(row.detail).kind;if(notes.has(label))return label}catch{}
  }
}

// An absent event table, older relay, or a busy journal must not hide existing replies.
function local(dir,id){
  if(!dir)return []
  const file=join(dir,'activity.db')
  if(!existsSync(file))return []
  let db
  try{
    db=new DatabaseSync(file,{readOnly:true,timeout:100})
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF')
    const sql='SELECT request_id,at,kind,seq FROM worker_events '
    return id?db.prepare(sql+'WHERE request_id=? ORDER BY seq').all(id):
      db.prepare(sql+'WHERE seq IN (SELECT max(seq) FROM worker_events GROUP BY request_id)').all()
  }catch{return []}finally{db?.close()}
}
function audited(db){
  return db.prepare("SELECT 1 FROM sqlite_master WHERE name='audit' AND type='table'").get()
}
export function summarize(db,rows,dir){
  const byId=new Map()
  for(const r of rows)if(r.id.startsWith('r-'))byId.set(r.id.slice(2),r)
  if(audited(db)){
    const counts=db.prepare(`SELECT request_id,max(seq) seq,
        sum(event='requeued') retries,min(CASE WHEN event='claimed' THEN at END) firstClaim
        FROM audit WHERE request_id<>'' GROUP BY request_id`).all()
    for(const {request_id,seq,retries,firstClaim} of counts){
      const r=byId.get(request_id)
      if(r)Object.assign(r,{auditSeq:seq,retries,firstClaim})
    }
  }
  for(const e of local(dir)){
    const r=byId.get(e.request_id)
    if(r&&workerKinds.has(e.kind)&&e.at>=r.created)r.worker={kind:e.kind,at:e.at,seq:e.seq}
  }
  return rows
}
export function trace(db,r,dir){
  const steps=[]
  const add=(kind,at,source='relay')=>{if(at)steps.push({kind,at,source})}
  add('created',r.created_at)
  if(audited(db)){
    const events=db.prepare(`SELECT event,at,CASE WHEN event='relay_note' THEN detail END detail
      FROM audit WHERE request_id=? ORDER BY seq`).all(r.id)
    for(const e of events){
      const label=kind(e)
      if(!label)continue
      add(label==='replied'&&phases.has(r.status)?r.status:label,e.at)
    }
  }
  if(!steps.some(e=>e.kind==='claimed'))add('claimed',r.claimed_at)
  const lastProgress=steps.findLast(e=>e.kind==='progress')
  if(!lastProgress&&r.progress_at)add('progress',r.progress_at)
  if(phases.has(r.status)&&!steps.some(e=>e.kind===r.status||e.kind==='hold_expired'||e.kind==='denied')){
    add(r.status,r.reply_at||r.updated_at)
  }
  for(const e of local(dir,r.id)){
    if(workerKinds.has(e.kind)&&e.at>=r.created_at)add(e.kind,e.at,'worker')
  }
  steps.sort((a,b)=>a.at-b.at)
  return steps
}
