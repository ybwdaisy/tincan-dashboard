import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import webpush from 'web-push'
import { createHash } from 'node:crypto'

const hosts = new Set(['web.push.apple.com','fcm.googleapis.com','updates.push.services.mozilla.com'])
export function valid(sub) {
  try {
    if (typeof sub.endpoint!=='string' || typeof sub.keys?.auth!=='string' ||
        typeof sub.keys.p256dh!=='string') return false
    const url = new URL(sub.endpoint)
    return url.protocol==='https:' && hosts.has(url.hostname) && !url.port && !url.username &&
      !url.password && !url.hash && url.pathname.length>1 &&
      Buffer.from(sub.keys.auth,'base64url').length===16 &&
      Buffer.from(sub.keys.p256dh,'base64url').length===65
  } catch { return false }
}

export function fingerprint(row) {
  return row.alert ? createHash('sha256').update(JSON.stringify([row.id,row.alert,row.updated])).digest('hex') : ''
}

// Persist only fingerprints, subscription endpoints and local keys. Never store task text.
export function notifier(dir, subject, send=webpush.sendNotification.bind(webpush)) {
  mkdirSync(dir,{recursive:true,mode:0o700})
  const file=join(dir,'push.json')
  let state
  try {state=JSON.parse(readFileSync(file,'utf8'))}
  catch(e) {
    if(e.code!=='ENOENT') throw e
    state={keys:webpush.generateVAPIDKeys(),devices:[]}
  }
  function save() {
    writeFileSync(file+'.tmp',JSON.stringify(state),{mode:0o600})
    renameSync(file+'.tmp',file)
  }
  save()
  const markers=rows=>rows.map(fingerprint).filter(Boolean)
  return {
    key:state.keys.publicKey,
    change(action,sub,rows) {
      if(!valid(sub)) return false
      sub={endpoint:sub.endpoint,keys:{auth:sub.keys.auth,p256dh:sub.keys.p256dh}}
      const existing=state.devices.find(d=>d.sub.endpoint===sub.endpoint)
      if(action==='status') return Boolean(existing)
      if(action==='remove') state.devices=state.devices.filter(d=>d!==existing)
      else if(action==='add'){
        if(existing) existing.sub=sub
        else if(state.devices.length<16) state.devices.push({sub,seen:markers(rows)})
        else return false
      } else return false
      save()
      return true
    },
    async tick(rows) {
      if(!state.devices.length) return
      const current=markers(rows)
      let changed=false
      await Promise.all([...state.devices].map(async d=>{
        const known=new Set(d.seen)
        const count=current.filter(k=>!known.has(k)).length
        if(!count && current.length===known.size)return
        changed=true
        if(count){
          try{
            await send(d.sub, JSON.stringify({count}),{TTL:900,timeout:6000,
              vapidDetails:{subject,...state.keys}})
          }catch(e){
            if([404,410].includes(e.statusCode))state.devices=state.devices.filter(x=>x!==d)
            else console.error('Push delivery unavailable',Number(e.statusCode)||0)
            return
          }
        }
        d.seen=current
      }))
      if(changed)save()
    }
  }
}
