import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {join} from 'node:path'
import {mkdtempSync,rmSync,writeFileSync,readFileSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {workspace} from '../../board/workspace.mjs'
import {projects} from '../../board/projects.mjs'
import {server} from '../../board/server.mjs'
import {fixture} from './fixture.mjs'
const git=(cwd,...args)=>execFileSync('git',['-C',cwd,...args],{encoding:'utf8',stdio:'pipe'}).trim()
function setup(t,options){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'tboard-')))
  const dir=join(root,'private'),repo=join(root,'app'),db=join(root,'test.db')
  const remote=join(root,'remote.git')
  git(root,'init','-b','main',repo)
  git(repo,'config','user.name','Test')
  git(repo,'config','user.email','test@example.org')
  git(repo,'config','commit.gpgSign','false')
  git(repo,'config','core.hooksPath','/dev/null')
  git(root,'init','--bare',remote)
  git(repo,'remote','add','origin',remote)
  writeFileSync(join(repo,'file.txt'),'one\n')
  git(repo,'add','file.txt')
  git(repo,'commit','-m','init')
  const store=workspace(dir,{send:()=>{throw Error('No real sends')},...options})
  t.after(()=>{store.close();rmSync(root,{recursive:true,force:true})})
  const w=store.create(repo,'check','writer','r-sample')
  function change(text='two'){
    writeFileSync(join(w.path,'file.txt'),text+'\n')
    git(w.path,'add','file.txt')
    store.snapshot(w.id)
  }
  const run=(op,value)=>store.execute(store.plan(w.id,op,value),()=>true)
  return {dir,repo,db,remote,store,w,change,run,view:()=>projects(dir,db,w.id)}
}
test('Two task worktrees preserve the original checkout, untracked and unstaged data',t=>{
  const {repo,store,w,change,view}=setup(t)
  writeFileSync(join(repo,'file.txt'),'other work')
  const w2=store.create(repo,'second','writer')
  assert.notEqual(w.path,w2.path)
  assert.throws(()=>store.create(repo,'dup','writer','r-sample'),/已有/)
  writeFileSync(join(w.path,'local-only.txt'),'private')
  change('two  ')
  writeFileSync(join(w.path,'file.txt'),'unstaged')
  store.snapshot(w.id)
  assert.match(view().patch,/\+two  \n/)
  assert.doesNotMatch(view().patch,/unstaged|private/)
  assert.equal(readFileSync(join(repo,'file.txt'),'utf8'),'other work')
  assert.equal(readFileSync(join(w2.path,'file.txt'),'utf8'),'one\n')
  assert.equal(git(repo,'branch','--show-current'),'main')
})
test('Separate confirmation per operation, approved commit, local bare push and fast-forward',t=>{
  const {repo,remote,w,change,run,store,view}=setup(t)
  change()
  const deny=(op,msg)=>assert.throws(()=>store.execute(store.plan(w.id,op,msg),()=>false),/取消/)
  deny('commit','fix')
  assert.throws(()=>run('push'),/提交/)
  const head=run('commit','fix').committed
  deny('push')
  assert.equal(git(remote,'branch','--list'),'')
  run('push')
  assert.equal(git(remote,'rev-parse',w.branch),head)
  assert.equal(git(remote,'branch','--list','main'),'')
  deny('merge')
  assert.equal(git(repo,'rev-parse','HEAD'),w.base)
  run('merge')
  assert.equal(git(repo,'rev-parse','HEAD'),head)
  assert.deepEqual(view().history.map(x=>x.action),['new','snapshot','commit','push','merge'])
  assert.throws(()=>run('merge'),/合并/)
})
test('Reject changed index during confirmation, dirty merge and target drift',t=>{
  const {repo,w,change,run,store}=setup(t)
  change()
  const first=store.plan(w.id,'commit','fix')
  change('three')
  assert.throws(()=>store.execute(first,()=>true),/变化/)
  run('commit','correct')
  writeFileSync(join(repo,'note'),'pending')
  assert.throws(()=>run('merge'),/不干净/)
  git(repo,'add','note');git(repo,'commit','-m','parallel')
  assert.throws(()=>run('merge'),/基线/)
})
test('Cross review sends only after confirmation, deduplicates, links relay response and marks old feedback',t=>{
  let calls=0
  const {db,w,store,view,change,run}=setup(t,{send:(name,msg)=>{
    calls++;assert.equal(name,'reviewer');assert.match(msg,/\+two/)
    assert.doesNotMatch(msg,/private filename/);return 'review-1'
  }})
  change()
  assert.throws(()=>run('review','writer'),/另一名/)
  assert.throws(()=>store.execute(store.plan(w.id,'review','reviewer'),()=>false),/取消/)
  assert.equal(calls,0)
  run('review','reviewer')
  assert.throws(()=>run('review','reviewer'),/原单/)
  assert.equal(calls,1)
  assert.equal(view().reviews[0].status,'unknown')
  fixture(db)
  const relay=new DatabaseSync(db)
  relay.exec(`INSERT INTO requests(id,to_agent,kind,status) VALUES('review-1','reviewer','ask','answered');
    INSERT INTO replies VALUES('review-1','review ok',1)`)
  relay.close()
  assert.equal(view().reviews[0].reply,'review ok')
  assert.equal(view().reviews[0].stale,false)
  change('three')
  assert.equal(view().reviews[0].stale,true)
})
test('Unknown send state is not retried and can be reconciled by marker',t=>{
  let body
  const {db,run,view,change}=setup(t,{send:(_,msg)=>{body=msg;throw Error('timeout')}})
  change()
  assert.throws(()=>run('review','other'),/未确认/)
  assert.throws(()=>run('review','other'),/原单/)
  fixture(db)
  const relay=new DatabaseSync(db)
  relay.prepare("INSERT INTO requests(id,to_agent,kind,status,body) VALUES('recover','other','ask','queued',?)").run(body)
  relay.close()
  assert.equal(view().reviews[0].request,'recover')
})
test('Suspected credentials fail closed before snapshot',t=>{
  const {w,change,view,store}=setup(t)
  assert.throws(()=>change('password=example'),/密钥/)
  writeFileSync(join(w.path,'.env'),'dummy')
  git(w.path,'add','-f','.env')
  assert.throws(()=>store.snapshot(w.id),/凭据/)
  assert.equal(view().snapshot,null)
})
test('Dashboard retires review links and never serves local snapshots',async t=>{
  const {dir,db,w,view,change}=setup(t)
  change()
  const app=server({dir,db,host:'127.0.0.1'})
  app.listen(0,'127.0.0.1')
  await once(app,'listening')
  t.after(()=>app.close())
  const {request}=await import('node:http')
  const get=(path,method='GET',headers={'x-tincan-board':'1'})=>new Promise((resolve,reject)=>{
    request({hostname:'127.0.0.1',port:app.address().port,path,method,headers:{host:'127.0.0.1',...headers}},res=>{
      let out=''
      res.on('data',c=>out+=c);res.on('end',()=>resolve([res.statusCode,out,res.headers.location]))
    }).on('error',reject).end()
  })
  assert.equal((await get('/api/projects','GET',{}))[0],403)
  assert.equal((await get('/api/projects','POST'))[0],405)
  assert.equal((await get('/api/projects/../../.git'))[0],404)
  const endpoint='/api/projects/'+w.id
  const [code,html]=await get('/')
  assert.equal(code,200)
  assert.match(html,/任务看板/)
  assert.doesNotMatch(html,/work\.html|代码审查/)
  assert.deepEqual(await get('/work.html?id='+w.id),[302,'','/'])
  for(const url of ['/work.js','/work.css','/api/projects',endpoint]){
    assert.equal((await get(url))[0],404,url)
  }
  assert.match(view().patch,/\+two/)
  assert.equal((await get(endpoint+'/merge','POST'))[0],405)
})
test('Dispatch CLI uses literal body, isolates thread labels and accepts pending exit code 2',t=>{
  const {dir,w,change,run,view}=setup(t)
  const fake=join(dir,'fake-tincan')
  writeFileSync(fake,`#!/usr/bin/env node
const [cmd,flag,wait,duration,to,body]=process.argv.slice(2)
if(cmd!=='ask'||flag!=='--json'||wait!=='--wait'||duration!=='0s'||to!=='other') process.exit(1)
if(!body.includes('\\n---\\ndiff --git ')||!body.includes('$(test)')) process.exit(1)
console.log(JSON.stringify({outcome:'pending',result:{request:{id:'pending-id',to}}}))
process.exitCode=2
`,{mode:0o700})
  const original=process.env.TINCAN_BIN
  process.env.TINCAN_BIN=fake
  t.after(()=>{if(original===undefined)delete process.env.TINCAN_BIN;else process.env.TINCAN_BIN=original})
  change('$(test)')
  const second=workspace(dir)
  try{
    second.execute(second.plan(w.id,'review','other'),()=>true)
    assert.equal(view().reviews[0].request,'pending-id')
  }finally{second.close()}
})
