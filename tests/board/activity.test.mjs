import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fixture} from './fixture.mjs'
import {query} from '../../board/data.mjs'

function example(t){
  const dir=mkdtempSync(join(tmpdir(),'activity-'))
  const path=join(dir,'relay.db')
  fixture(path)
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const db=new DatabaseSync(path)
  const id='example10000'
  const {created_at:start}=db.prepare('SELECT created_at FROM requests WHERE id=?').get(id)
  return {dir,path,db,start,id,read:(target)=>query(path,target,Date.now(),dir)}
}
test('Trace preserves repeated claim attempts and omits unrelated and private audit data',t=>{
  const {path,db,id,start,read}=example(t)
  db.exec('CREATE TABLE audit(seq INTEGER PRIMARY KEY,request_id TEXT,event TEXT,at INTEGER,detail TEXT)')
  const add=db.prepare('INSERT INTO audit(request_id,event,at,detail) VALUES(?,?,?,?)')
  add.run(id,'queued',start,'{"from":"private address"}')
  for(let i=1;i<=47;i++){
    add.run(id,'claimed',start+i,'')
    add.run(id,'requeued',start+i,'')
    add.run(id,'relay_note',start+i,'{"kind":"stale_claim","agent":"private address"}')
  }
  add.run(id,'relay_note',start+48,'invalid JSON')
  add.run(id,'secret_event',start+49,'secret')
  add.run('example10001','claimed',start,'private address')
  db.close()
  const before=readFileSync(path)
  const r=read().find(row=>row.id==='r-'+id)
  assert.equal(r.retries,47)
  assert.equal(r.firstClaim,start+1)
  const {trace}=read(r.id)
  assert.equal(trace.filter(e=>e.kind==='claimed').length,47)
  assert.equal(trace.filter(e=>e.kind==='stale_claim').length,47)
  assert.deepEqual(trace.slice(2,5).map(e=>e.kind),['claimed','requeued','stale_claim'])
  assert.doesNotMatch(JSON.stringify(trace),/secret|private address|invalid JSON/)
  assert.deepEqual(readFileSync(path),before)
})
test('Correlate only matching worker events, never expose raw worker payload or reasoning',t=>{
  const {dir,db,id,start,read}=example(t)
  db.close()
  const log=new DatabaseSync(join(dir,'activity.db'))
  log.exec('CREATE TABLE worker_events(seq INTEGER PRIMARY KEY,request_id,kind,at)')
  const add=log.prepare('INSERT INTO worker_events(request_id,kind,at) VALUES(?,?,?)')
  add.run(id,'worker_start',start+30000)
  add.run(id,'private',start+31000)
  add.run('elsewhere','worker_timeout',start+36000)
  add.run(id,'turn_start',start+40000)
  log.close()
  assert.equal(read().find(r=>r.id==='r-'+id).worker.kind,'turn_start')
  assert.deepEqual(read('r-'+id).trace.filter(e=>e.source==='worker').map(e=>e.kind),['worker_start','turn_start'])
})
test('Missing audit and inoperable local journal preserve final status and sanitized exchanges',t=>{
  const {dir,db,read}=example(t)
  db.exec('ALTER TABLE requests ADD COLUMN exchanges TEXT')
  db.prepare("UPDATE requests SET exchanges=? WHERE id='example10003'").run(JSON.stringify([{question:'token=hiddenvalue',answer:'ok'}]))
  db.close()
  new DatabaseSync(join(dir,'activity.db')).close()
  const detail=read('r-example10003')
  assert.equal(detail.trace.at(-1).kind,'failed')
  assert.equal(detail.exchanges[0].answer,'ok')
  assert.doesNotMatch(detail.exchanges[0].question,/hiddenvalue/)
})
