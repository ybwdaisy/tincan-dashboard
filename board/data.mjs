import {summarize,trace} from './activity.mjs'
import { DatabaseSync } from 'node:sqlite'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const minute = 60_000
const active = new Set(['claimed','working','delivered','queued'])
const failed = new Set(['failed','expired','declined'])
const needs = new Set(['needs_input','held','question','proposed'])
const ended = new Set(['cancelled','answered','returned','done','dropped'])

export function classify(item, now) {
  const { status, updated, expires, due } = item
  if (failed.has(status)) return 'failed'
  if (ended.has(status)) return ''
  if (needs.has(status)) return 'confirm'
  if (due && due < now) return 'overdue'
  if (!active.has(status)) return ''
  if (expires && expires < now) return 'timeout'
  const silence = now - updated
  return silence >= 30*minute ? 'stuck' : silence >= 15*minute ? 'quiet' : ''
}

// Strip obvious secrets and control characters. The complete board is still private.
export function redact(text = '') {
  return String(text ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'')
    .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/g,'[已隐藏私钥]')
    .replace(/(?:gh[pousr]_|github_pat_|sk-|tskey-|AKIA)[A-Za-z0-9_-]{14,}/g,'[已隐藏]')
    .replace(/(\bBearer\s+)[^\s,]+/ig,'$1[已隐藏]')
    .replace(/((?:password|api[_-]?key|secret|access[_-]?token|token|密码)["']?\s*[:=：]\s*["']?)[^\s"',&]+/ig,'$1[已隐藏]')
}

export function combine(requests, tasks, now) {
  const lookup = new Map(tasks.map(t=>[t.id,t]))
  const linked = new Map()
  for (const t of tasks) for (const id of [t.current_request,t.result_request]) if (id) linked.set(id,t)
  const used = new Set()
  const rows = []
  function add(r,t) {
    const status = r?.status || t.status
    const created = r?.created_at || t.created_at
    const updated = Math.max(created, r?.progress_at||0, r?.updated_at||0, r?.reply_at||0, r?0:t.changed||0)
    const title = redact(t?.title || r?.summary).split('\n').map(x=>x.trim())
      .find(x=>x && !x.includes('codex://threads/'))?.slice(0,126) || '查看派单详情'
    const item = {
      id:r?'r-'+r.id:'t-'+t.id, task:t?.id, taskStatus:t?.status,
      title, status, created, updated, from:r?.from_agent || t?.filer,
      to:r?.to_agent || t?.assignee || t?.named_for || '',
      claimed:r?.claimed_at||0, progressAt:(r?r.progress_at:t.progress_at)||0,
      note:redact(r?r.progress_note:t.progress_note).slice(0,400), expires:r?.expires_at, due:t?.due_at,
      group:active.has(status)?'active':needs.has(status)?'confirm':failed.has(status)?'failed':
        ended.has(status)?'ended':'open'
    }
    item.alert=classify(item,now)
    rows.push(item)
  }
  for (const r of requests) {
    const t = linked.get(r.id) || lookup.get(r.task_id)
    if (t && (t.current_request || t.result_request) === r.id) used.add(t.id)
    add(r,t)
  }
  for (const t of tasks) if (!used.has(t.id)) add(null,t)
  return rows.sort((a,b)=>b.updated-a.updated || a.id.localeCompare(b.id))
}

export function query(path, detail, now=Date.now(), dir) {
  const db = new DatabaseSync(path,{readOnly:true,timeout:1200})
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN')
    if (detail) {
      const [type,id] = [detail.slice(0,2),detail.slice(2)]
      if (type === 'r-') {
        const extras=db.prepare("SELECT 1 FROM pragma_table_info('requests') WHERE name='exchanges'").get()
        const r = db.prepare(`SELECT r.id,r.body,r.status,r.created_at,r.updated_at,r.claimed_at,r.progress_at,
          ${extras?'r.exchanges':'NULL'} AS exchanges,p.body result,p.created_at reply_at FROM requests r
          LEFT JOIN replies p ON r.id=p.request_id WHERE r.kind='ask' AND r.id=?`).get(id)
        if(!r)return
        let exchanges=[]
        try{
          const values=JSON.parse(r.exchanges)
          if(Array.isArray(values))exchanges=values.map(x=>({question:redact(x.question),answer:redact(x.answer)}))
        }catch{}
        return {body:redact(r.body),result:redact(r.result),trace:trace(db,r,dir),exchanges}
      }
      if (type !== 't-') return
      const t = db.prepare('SELECT title,detail,result FROM tasks WHERE id=?').get(id)
      if (!t) return
      const events = db.prepare('SELECT kind,status,created_at FROM task_events WHERE task_id=? ORDER BY id').all(id)
      return {body:redact(t.detail || t.title),result:redact(t.result),events}
    }
    const requests = db.prepare(`SELECT r.id,r.from_agent,r.to_agent,r.status,r.created_at,
      r.updated_at,r.claimed_at,r.progress_note,r.progress_at,r.expires_at,r.task_id,
      substr(r.body,1,512) summary,p.created_at reply_at
      FROM requests r LEFT JOIN replies p ON p.request_id=r.id
      WHERE r.kind='ask' ORDER BY r.created_at DESC`).all()
    const tasks = db.prepare(`SELECT id, title, status, filer, assignee, created_at,
      current_request, result_request, named_for, due_at,
      (SELECT body FROM task_events WHERE task_id=tasks.id AND kind='progress' ORDER BY id DESC LIMIT 1) progress_note,
      (SELECT created_at FROM task_events WHERE task_id=tasks.id AND kind='progress' ORDER BY id DESC LIMIT 1) progress_at,
      (SELECT max(created_at) FROM task_events WHERE task_id=tasks.id) changed FROM tasks`).all()
    return summarize(db,combine(requests,tasks,now),dir)
  } finally { db.close() }
}

export async function roster(cli) {
  const {stdout} = await run(cli,['agents','--json'],{timeout:5000,maxBuffer:2**20})
  return JSON.parse(stdout).agents.map(a=>({name:a.name,online:a.online,status:a.status,
    last:Date.parse(a.last_active || a.last_poll)||0})).sort((a,b)=>a.name.localeCompare(b.name))
}
