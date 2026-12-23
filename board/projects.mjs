import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { redact } from './data.mjs'

export const statePath=()=>process.env.BOARD_STATE || join(homedir(),'.local/state/tincan-dashboard')
export const relayPath=()=>process.env.TINCAN_DB || join(homedir(),'Library/Application Support/tincan-relay/relay.db')

// The web process only reads snapshots. No git commands or file paths come from HTTP.
export function openProjects(dir,write=false){
  const file=join(dir,'projects.db')
  if(!write&&!existsSync(file))return null
  if(write)mkdirSync(dir,{recursive:true,mode:0o700})
  const db=new DatabaseSync(file,{readOnly:!write,timeout:1500})
  db.exec('PRAGMA trusted_schema=OFF')
  if(write)db.exec('CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, updated INTEGER, info TEXT NOT NULL, patch TEXT NOT NULL)')
  else db.exec('PRAGMA query_only=ON')
  return db
}

export function projects(dir,relay,id){
  const db=openProjects(dir)
  if(!db)return id?null:[]
  let relayDB
  try{
    const rows=id?db.prepare('SELECT info,patch FROM projects WHERE id=?').all(id):
      db.prepare('SELECT info FROM projects ORDER BY updated DESC').all()
    if(!rows.length)return id?null:[]
    let find
    if(rows.some(r=>JSON.parse(r.info).reviews.length)){
      try{
        relayDB=new DatabaseSync(relay,{readOnly:true,timeout:600})
        relayDB.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
        find=relayDB.prepare(`SELECT r.id,r.status,r.progress_note,r.updated_at,p.body
          FROM requests r LEFT JOIN replies p ON r.id=p.request_id
          WHERE r.kind='ask' AND r.to_agent=? AND
          ((? IS NOT NULL AND r.id=?) OR (? IS NULL AND instr(r.body,?)=1)) LIMIT 1`)
      }catch{ /* Offline relay: preserve the snapshot and explicitly mark unknown receipts. */ }
    }
    const data=rows.map(({info,patch})=>{
      const {id:key,title,author,repoName,branch,target,source,updated,snapshot,history,reviews}=JSON.parse(info)
      const items=reviews.map(r=>{
        let result
        try{result=find?.get(r.agent,r.request,r.request,r.request,r.marker)}catch{}
        return {agent:r.agent,at:r.at,request:result?.id||r.request,status:result?.status||'unknown',
          stale:r.tree!==snapshot.tree,updated:result?.updated_at,
          ...(id?{note:redact(result?.progress_note),reply:redact(result?.body)}:{})}
      })
      return {id:key,title,author,repoName,branch,target,source,updated,snapshot,reviews:items,
        ...(id?{patch,history}:{})}
    })
    return id?data[0]:data
  }finally{relayDB?.close();db.close()}
}
