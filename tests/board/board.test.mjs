import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,rmSync,readFileSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {classify,combine,query,redact} from '../../board/data.mjs'
import {notifier,valid} from '../../board/alerts.mjs'
import {server,allowed} from '../../board/server.mjs'
import {fixture} from './fixture.mjs'

function temporary(t){
  const dir=mkdtempSync(join(tmpdir(),'board-test-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
test('Only active work escalates at 15 and 30 minutes',()=>{
  const now=2e9
  for(const [minutes,alert] of [[14,''],[15,'quiet'],[29,'quiet'],[30,'stuck']]){
    assert.equal(classify({status:'claimed',updated:now-minutes*60000},now),alert)
  }
  for(const [status,alert] of Object.entries({open:'',proposed:'confirm',held:'confirm',declined:'failed',
    expired:'failed',failed:'failed',answered:'',cancelled:'',done:'',queued:'timeout'})){
    assert.equal(classify({status,updated:10,expires:20},now),alert)
  }
  assert.equal(classify({status:'open',due:10},now),'overdue')
})
test('Reopened tasks remain visible with failed attempts, completed request counted once',()=>{
  const tasks=[{id:1,status:'open',created_at:1},{id:2,status:'returned',created_at:1,result_request:'b'}]
  const requests=[{id:'a',status:'failed',task_id:1,created_at:3},{id:'b',status:'answered',created_at:4}]
  const rows=combine(requests,tasks,100)
  assert.deepEqual(rows.map(x=>x.id),['r-b','r-a','t-1'])
  assert.equal(rows[0].taskStatus,'returned')
  assert.equal(rows[1].alert,'failed')
})
test('Queries are read-only, hide non-asks, include replies and events',t=>{
  const db=join(temporary(t),'test.db')
  fixture(db)
  const sqlite=new DatabaseSync(db)
  sqlite.exec(`INSERT INTO tasks(id,title,detail,status,filer,created_at) VALUES(1,'sample','instructions','open','sender',1);
    INSERT INTO task_events VALUES(1,1,'added','open',3,'');
    INSERT INTO task_events VALUES(2,1,'progress','open',4,'done 1/2');
    INSERT INTO requests(id,kind,body) VALUES('ignore','notify','unused');`)
  sqlite.close()
  const before=readFileSync(db)
  assert.equal(query(db).length,14)
  assert.equal(query(db).find(row=>row.id==='t-1').note,'done 1/2')
  assert.equal(query(db,'r-ignore'),undefined)
  assert.equal(query(db,'t-1').events[0].kind,'added')
  assert.equal(query(db,'r-example10003').result,'测试环境暂时不可用。')
  assert.deepEqual(before,readFileSync(db))
})
test('Basic secret patterns masked',()=>{
  assert.doesNotMatch(redact('Bearer hidden\npassword=hidden\n-----BEGIN PRIVATE KEY-----\nhidden\n-----END PRIVATE KEY-----'),/hidden/)
})
const sub={endpoint:'https://web.push.apple.com/test',keys:{auth:Buffer.alloc(16).toString('base64url'),
  p256dh:Buffer.alloc(65).toString('base64url')}}
test('Disallow arbitrary push targets, redirects by hostname tricks and invalid keys',()=>{
  assert.ok(valid(sub))
  for(const endpoint of ['https://web.push.apple.com.invalid/test','https://127.0.0.1/','http://web.push.apple.com/test','https://x@web.push.apple.com/test']){
    assert.ok(!valid({...sub,endpoint}))
  }
  assert.ok(!valid({...sub,keys:{}}))
})
test('No historical alerts on opt-in, dedup across restart, escalate, clear and unsubscribe',async t=>{
  const dir=temporary(t)
  const sent=[]
  const start=()=>notifier(dir,'https://example.org',async (_,body)=>sent.push(JSON.parse(body)))
  let push=start()
  const row={id:'r-one',alert:'quiet',title:'private text',updated:2}
  assert.ok(push.change('add',sub,[row]))
  await push.tick([row])
  assert.equal(sent.length,0)
  row.alert='stuck'
  await push.tick([row])
  push=start()
  await push.tick([row])
  assert.deepEqual(sent,[{count:1}])
  await push.tick([])
  await push.tick([row,{...row,id:'r-two'}])
  assert.deepEqual(sent[1],{count:2})
  push.change('remove',sub)
  await push.tick([{...row,id:'r-three'}])
  assert.equal(sent.length,2)
  const file=join(dir,'push.json')
  assert.equal(statSync(file).mode&0o777,0o600)
  assert.doesNotMatch(readFileSync(file,'utf8'),/private text|r-one/)
})
test('Expired subscriptions removed on 410',async t=>{
  const push=notifier(temporary(t),'https://example.org',async()=>{throw {statusCode:410}})
  push.change('add',sub,[])
  await push.tick([{id:'r-one',alert:'failed'}])
  assert.equal(push.change('status',sub),false)
})
test('Private endpoint checks identity, host, origin and fetch context',()=>{
  const host='board.example.org:8443', login='owner'
  const headers={host,'tailscale-user-login':login}
  assert.ok(allowed(headers,host,login))
  assert.ok(!allowed({host},host,login))
  assert.ok(!allowed(headers,host,'other'))
  assert.ok(!allowed(headers,'other',login))
  assert.ok(!allowed({...headers,origin:'https://other.example.org'},host,login))
  assert.ok(!allowed({...headers,'sec-fetch-site':'cross-site'},host,login))
})
test('API and static files, safe inbound navigation, offline response, notification origin',async t=>{
  const dir=temporary(t),db=join(dir,'demo.db')
  const agents=fixture(db)
  const push=notifier(dir,'https://example.org')
  const config={db,push,readState:()=>({agents,rows:query(db)})}
  const app=server({...config,host:'127.0.0.1'})
  app.listen(0,'127.0.0.1')
  await once(app,'listening')
  t.after(()=>app.close())
  const origin='http://127.0.0.1:'+app.address().port
  const request=async(path,options={})=>{
    const {request}=await import('node:http')
    return new Promise((resolve,reject)=>{
      const req=request(origin+path,{...options,headers:{host:'127.0.0.1',...options.headers}},res=>{
        let body=''
        res.on('data',chunk=>body+=chunk)
        res.on('end',()=>resolve({code:res.statusCode,body}))
      })
      req.on('error',reject)
      req.end(options.body)
    })
  }
  const headers={'x-tincan-board':'1'}
  assert.equal((await request('/',{headers:{'sec-fetch-mode':'navigate','sec-fetch-site':'cross-site'}})).code,200)
  assert.equal((await request('/api/board')).code,403)
  assert.equal(JSON.parse((await request('/api/board',{headers})).body).rows.length,13)
  assert.equal((await request('/api/item/r-missing',{headers})).code,404)
  assert.equal((await request('/api/item/r-example10000',{headers})).code,200)
  assert.equal((await request('/../server.mjs')).code,404)
  const post=origin=>request('/api/notifications',{method:'POST',headers:{...headers,origin,'content-type':'application/json'},
    body:JSON.stringify({action:'add',subscription:sub})})
  assert.equal((await post('http://other.invalid')).code,403)
  assert.equal((await post('http://127.0.0.1')).code,200)
  rmSync(db)
  assert.equal((await request('/api/board',{headers})).code,503)
})
