import {DatabaseSync} from 'node:sqlite'
import {fixture} from './fixture.mjs'
import {server} from '../../board/server.mjs'
import {query} from '../../board/data.mjs'
import {openProjects} from '../../board/projects.mjs'
import {mkdtempSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
const dir=mkdtempSync(join(tmpdir(),'tincan-preview-'))
const db=join(dir,'demo.db')
const agents=fixture(db)
const relay=new DatabaseSync(db)
relay.exec('CREATE TABLE audit(seq INTEGER PRIMARY KEY,request_id,event,at,detail)')
const journal=new DatabaseSync(join(dir,'activity.db'))
journal.exec('CREATE TABLE worker_events(seq INTEGER PRIMARY KEY,request_id,kind,at)')
for(const [id,events] of [
  ['example10000',['queued','delivered','claimed','progress']],
  ['example10012',['queued','delivered','claimed','requeued','relay_note','delivered','claimed','requeued','relay_note','expired']]
]){
  const {created_at}=relay.prepare('SELECT created_at FROM requests WHERE id=?').get(id)
  events.forEach((name,n)=>relay.prepare('INSERT INTO audit(request_id,event,at,detail) VALUES(?,?,?,?)')
    .run(id,name,created_at+(n+1)*10000,name==='relay_note'?JSON.stringify({kind:'stale_claim'}):''))
  if(id==='example10000')for(const [i,kind] of ['worker_start','thread_start','turn_start','plan_updated'].entries()){
    journal.prepare('INSERT INTO worker_events(request_id,kind,at) VALUES(?,?,?)').run(id,kind,created_at+50000+i*9000)
  }
}
relay.close()
journal.close()
const work=openProjects(dir,true)
const at=Date.now(), tree='a17b3fe25'
const example={id:'100000000001',author:'codex',title:'保留筛选条件和列表位置',repoName:'reader',branch:'tincan/100000000001',target:'main',updated:at,source:'r-example10000',
  snapshot:{tree,files:2,added:5,removed:1,at},history:[{action:'new',at:at-300000},{action:'snapshot',at}],
  reviews:[{agent:'agy',request:'example10001',marker:'demo',at,tree}]}
const patch=`diff --git a/src/list.js b/src/list.js
index 1252abc..af636bf 100644
--- a/src/list.js
+++ b/src/list.js
@@ -34,4 +34,7 @@ function openArticle(id) {
-  history.pushState({}, '', articleUrl(id))
+  const position = { id, y: scrollY }
+  history.replaceState(position, '')
+  history.pushState({ id }, '', articleUrl(id))
+  window.scrollTo(0, 0)
 }
diff --git a/tests/reader.js b/tests/reader.js
--- a/tests/reader.js
+++ b/tests/reader.js
@@ -7,1 +7,2 @@
   await goBack()
+  assert.equal(activeItem.id, article.id)
`
const put=w=>work.prepare('INSERT INTO projects VALUES(?,?,?,?)').run(w.id,w.updated,JSON.stringify(w),w.snapshot?patch:'')
put(example)
put({...example,id:'100000000002',branch:'tincan/100000000002',title:'补齐搜索结果空状态',author:'agy',snapshot:null,updated:at-180000,reviews:[],history:example.history.slice(0,1)})
work.close()
const host='127.0.0.1:17689'
server({host,db,dir,push:{},readState:()=>({agents,rows:query(db,undefined,Date.now(),dir),now:Date.now()})}).listen(17689,'127.0.0.1')
