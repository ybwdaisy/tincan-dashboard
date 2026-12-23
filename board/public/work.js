'use strict'
const $=id=>document.getElementById(id)
const mobile=matchMedia('(max-width:850px)')
const actions={new:'已创建工作目录',snapshot:'已生成快照',review:'已登记审查',sent:'已发送审查',commit:'已本地提交',push:'已推送任务分支',merge:'已本地合并'}
const states={answered:'已回复',expired:'已过期',failed:'失败',declined:'已拒绝',cancelled:'已取消',held:'等待确认',unknown:'待核对',claimed:'审查中',queued:'排队中'}
const when=ts=>new Date(ts).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
const id=()=>new URLSearchParams(location.search).get('id')
let seq=0,last='',pinned=''
function el(tag,cls,text){
  const node=document.createElement(tag)
  if(cls)node.className=cls
  if(text!==undefined)node.textContent=text
  return node
}
function link(href,text){
  const a=el('a','worklink',text);a.href=href;return a
}
function fields(...values){
  const node=el('div','fields')
  node.append(...values.map(v=>typeof v==='string'?el('span','sub',v):v))
  return node
}
function navigate(key){
  const opening=mobile.matches&&!id()
  if(opening)history.replaceState({key,y:scrollY},'')
  history[opening?'pushState':'replaceState']({opening},'','?id='+key)
  $('content').replaceChildren(el('p','','正在读取快照…'))
  last=''
  refresh()
  if(mobile.matches)window.scrollTo(0,0)
}
function task(w,selected){
  const b=el('button','project')
  b.dataset.id=w.id
  b.setAttribute('aria-current',String(selected))
  b.onclick=()=>navigate(w.id)
  const active=w.reviews.filter(r=>!r.stale)
  const summary=w.snapshot?w.snapshot.files+' 个文件 · '+active.filter(r=>r.status==='answered').length+'/'+active.length+' 已回复':'等待首份快照'
  b.append(el('span','sub',w.repoName+' · '+w.author),el('strong','',w.title),
    el('span','tag',active.length?summary:summary.split(' · ')[0]),el('span','sub',when(w.updated)))
  return b
}
function renderPatch(w){
  const box=el('section','section')
  const row=el('div','statrow')
  row.append(el('h3','','代码差异'))
  box.append(row)
  if(!w.snapshot){
    box.append(el('p','','暂存选定文件后，在 Mac 运行以下命令。'),el('code','','tboard snapshot '+w.id))
    return box
  }
  const s=w.snapshot
  row.append(el('span','sub',s.files+' 个文件'),el('code','add','+'+s.added),el('code','del','−'+s.removed))
  box.append(fields(when(s.at)+' 快照',el('code','',s.tree.slice(0,9)),'相对创建时的基线'))
  for(const [n,part] of w.patch.split(/^diff --git /m).filter(Boolean).entries()){
    const lines=part.replace(/\n$/,'').split('\n')
    const header=lines.shift()
    const file=el('details','file')
    file.open=n===0
    const label=header.match(/^a\/(.*) b\/\1$/)?.[1]||header
    file.append(el('summary','',label))
    const paint=()=>{
      if(!file.open||file.childElementCount>1)return
      const patch=el('div','patch')
      patch.tabIndex=0
      let hunk=false
      for(const line of lines){
        if(line.startsWith('@@'))hunk=true
        const cls=line.startsWith('@@')?'hunk':!hunk?'sub':line[0]==='+'?'add':line[0]==='-'?'del':''
        patch.append(el('div',cls,line||' '))
      }
      file.append(patch)
    }
    file.ontoggle=paint
    paint()
    box.append(file)
  }
  return box
}
function renderReviews(w){
  const box=el('section','section')
  box.append(el('h3','','交叉审查'))
  if(!w.reviews.length){
    box.append(el('p','','还没有审查请求。生成快照后，可在 Mac 选择另一位 Agent。'),
      el('code','','tboard review '+w.id+' 审查者'))
  }
  for(const r of [...w.reviews].reverse()){
    const a=el('article')
    a.append(fields(el('strong','',r.agent),el('span',r.stale?'tag old':'tag',(states[r.status]||r.status)+(r.stale?'（旧快照）':'')),when(r.updated||r.at)))
    if(r.reply||r.note)a.append(el('p','',r.reply||r.note))
    if(r.request)a.append(link('/?id=r-'+encodeURIComponent(r.request),'查看原单'))
    else a.append(el('p','','等待核对原单，请勿重复发送。'))
    box.append(a)
  }
  return box
}
function show(w){
  const stamp=JSON.stringify([w.id,w.updated,w.reviews])
  if(stamp===last)return
  const box=$('content')
  const previous=box.querySelector('[data-tree]')
  const unchanged=previous&&previous.dataset.tree===w.snapshot?.tree&&previous.dataset.project===w.id&&previous.dataset.at===String(w.snapshot?.at)
  const patch=unchanged?previous:renderPatch(w)
  patch.dataset.tree=w.snapshot?.tree||''
  patch.dataset.project=w.id
  patch.dataset.at=String(w.snapshot?.at)
  const history=el('details','history')
  const log=el('ol')
  for(const h of w.history)log.append(el('li','',when(h.at)+'　'+actions[h.action]+(h.commit?' · '+h.commit.slice(0,8):'')))
  history.append(el('summary','','操作记录 · '+w.history.length),log)
  if(unchanged){
    box.querySelector('.reviews').replaceWith(Object.assign(renderReviews(w),{className:'section reviews'}))
    history.open=box.querySelector('.history').open
    box.querySelector('.history').replaceWith(history)
  }else{
    const reviews=renderReviews(w)
    reviews.classList.add('reviews')
    box.replaceChildren(fields(w.repoName,el('code','',w.id)),el('h2','',w.title),
      fields(w.author,w.branch+' → '+w.target))
    if(w.source)box.append(link('/?id='+encodeURIComponent(w.source),'查看来源任务'))
    box.append(patch,reviews,history)
  }
  last=stamp
}
async function read(path){
  const res=await fetch('/api/projects'+path,{headers:{'X-Tincan-Board':'1'},signal:AbortSignal.timeout(10000)})
  if(!res.ok)throw Error(res.status)
  return res.json()
}
async function refresh(){
  const n=++seq
  $('reload').disabled=true
  try{
    const list=await read('')
    if(n!==seq)return
    const key=id()||(!mobile.matches&&(list.some(w=>w.id===pinned)?pinned:list[0]?.id))
    if(key)pinned=key
    const selected=list.find(w=>w.id===key)
    document.body.classList.toggle('reading',Boolean(selected))
    $('intro').hidden=!!list.length
    $('workspace').hidden=!list.length
    $('count').textContent=list.length+' 个开发任务'
    const focused=document.activeElement.dataset.id
    $('projects').replaceChildren(...list.map(w=>task(w,w.id===key)))
    if(focused)document.querySelector('[data-id="'+focused+'"]')?.focus({preventScroll:true})
    if(id()&&!selected){
      $('content').replaceChildren(el('p','','未找到此任务，请从列表重新选择。'))
      last=''
      throw Error('missing')
    }
    if(selected){
      const w=await read('/'+key)
      if(n!==seq)return
      show(w)
    }
    $('sync').textContent=new Date().toTimeString().slice(0,5)+' 更新'
    $('warning').hidden=true
  }catch(e){
    if(n!==seq)return
    $('warning').hidden=false
    $('warning').textContent=e.message==='missing'?'任务链接已失效。':'同步失败，当前内容可能已过期。恢复连接后将自动重试。'
  }finally{if(n===seq)$('reload').disabled=false}
}
$('reload').onclick=refresh
$('backlink').onclick=e=>{if(history.state?.opening){e.preventDefault();history.back()}}
history.scrollRestoration='manual'
window.onpopstate=async({state})=>{
  await refresh()
  if(state?.key){
    document.querySelector('[data-id="'+CSS.escape(state.key)+'"]')?.focus({preventScroll:true})
    window.scrollTo(0,state.y)
  }
}
mobile.onchange=refresh
window.ononline=refresh
document.onvisibilitychange=()=>{if(!document.hidden)refresh()}
setInterval(()=>{if(!document.hidden)refresh()},15000)
refresh()
