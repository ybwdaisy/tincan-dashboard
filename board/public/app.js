'use strict'
const $ = id => document.getElementById(id)
const statuses={queued:'排队中',delivered:'已送达',claimed:'已接单',working:'执行中',held:'待审批',
  needs_input:'待答复',question:'待答复',proposed:'待审批',open:'待分配',returned:'待验收',
  answered:'已答复',done:'已完成',failed:'失败',expired:'已过期',declined:'已拒绝',cancelled:'已取消',dropped:'已放弃'}
const issues={overdue:'已过截止时间',timeout:'请求超时',quiet:'15 分钟无更新',stuck:'30 分钟无更新'}
const tabs={all:'全部',attention:'需关注',active:'进行中',open:'待分配',ended:'已返回',retry:'重排过'}
const actions={added:'创建任务',assigned:'分配任务',progress:'更新进度',comment:'补充说明',status:'更新状态'}
const display=name=>({codex:'Codex',agy:'Antigravity',muse:'Muse'})[name]||name||'未分配'
const displayTitle=title=>title.replace(/^目标 agy 会话(?=[：:])/, '目标 '+display('agy')+' 会话')
const mobile=matchMedia('(max-width: 850px)')
const pageSize=12
let data,attempt=0,refreshing=false,stamp='',pushSub=null,lastFetch=0
let filter,agent,term,selected,page
function readURL(){
  const p=new URLSearchParams(location.search)
  filter=Object.hasOwn(tabs,p.get('tab'))?p.get('tab'):'all'
  agent=p.get('agent')||''
  page=Math.max(1,parseInt(p.get('page'),10)||1)
  selected=p.get('id')||''
  term=location.hash.startsWith('#q=')?new URLSearchParams(location.hash.slice(1)).get('q')||'':''
  $('q').value=term
}
function saveURL(push=false){
  const p=new URLSearchParams()
  if(filter!=='all')p.set('tab',filter)
  if(agent)p.set('agent',agent)
  if(page!==1)p.set('page',page)
  if(selected)p.set('id',selected)
  const url='/'+(p.size?'?'+p:'')+(term?'#'+new URLSearchParams({q:term}):'')
  history[push?'pushState':'replaceState']({opened:push},'',url)
}
function el(tag,cls,text){
  const node=document.createElement(tag)
  if(cls)node.className=cls
  if(text!==undefined)node.textContent=text
  return node
}
function button(label,click,cls,pressed){
  const b=el('button',cls,label)
  b.onclick=click
  if(pressed!==undefined)b.setAttribute('aria-pressed',String(pressed))
  return b
}
function time(ts,full=false){
  const d=new Date(ts), pad=x=>String(x).padStart(2,'0')
  const clock=pad(d.getHours())+':'+pad(d.getMinutes())
  if(full)return d.getFullYear()+'/'+pad(d.getMonth()+1)+'/'+pad(d.getDate())+' '+clock
  return d.toDateString()===new Date().toDateString()?clock:pad(d.getMonth()+1)+'/'+pad(d.getDate())
}
function status(r){
  return el('span','status '+(r.alert?'warn '+r.alert:['cancelled','dropped'].includes(r.status)?'closed':r.group),issues[r.alert]||statuses[r.status]||r.status)
}
function setFilter(tab,who){
  filter=tab;agent=who;selected='';page=1;saveURL();render()
}
function clear(){
  term='';$('q').value='';setFilter('all','')
}
function belongs(r,t){
  if(t==='all')return true
  if(t==='retry')return Boolean(r.retries)
  if(t==='attention')return Boolean(r.alert)
  if(t==='ended')return ['answered','returned','done'].includes(r.status)
  return r.group===t
}
function select(id){
  const old=selected;selected=id
  if(mobile.matches&&!old)history.replaceState({focus:id,y:scrollY},'')
  saveURL(mobile.matches&&!old)
  $('detail').scrollTop=0
  render()
  if(mobile.matches){$('detail').focus();window.scrollTo(0,0)}
}
function render(){
  if(!data)return
  const focus=document.activeElement?.dataset?.focus
  const {rows,agents}=data
  // Past recipients and bookmarked filters must not recreate removed members.
  if(agent && agents && !agents.some(a=>a.name===agent)){
    agent=''
    page=1
    saveURL()
  }
  const filtered=rows.filter(r=>(!agent||r.to===agent)&&
    (!term||[r.title,r.note,r.id,r.task,r.to,r.from,display(r.to),display(r.from)].join(' ').toLowerCase().includes(term.toLowerCase())))
  const match=filtered.filter(r=>belongs(r,filter))
  const total=Math.max(1,Math.ceil(match.length/pageSize))
  page=Math.min(page,total)
  const visible=match.slice((page-1)*pageSize,page*pageSize)
  const current=rows.find(r=>r.id===selected)
  if(selected&&!current){selected='';saveURL()}
  const row=current||(!mobile.matches&&visible[0])
  document.body.classList.toggle('show-detail',Boolean(mobile.matches&&current))
  $('summary').textContent=agents?agents.filter(a=>a.online).length+' / '+agents.length+' 个 Agent 在线':'在线状态暂不可用'
  $('agents').replaceChildren(...(agents||[]).map(a=>{
    const {name}=a
    const b=button('',()=>setFilter(filter,agent===name?'':name),'agent',agent===name)
    b.dataset.focus='agent-'+name
    const active=rows.filter(r=>r.to===name&&r.group==='active').length
    b.append(el('span','initial',name.slice(0,1).toUpperCase()),el('strong','',display(name)),
      el('span',a.online?'online':'',a.online?(active?active+' 项进行中':'在线'):'离线'))
    if(a.last)b.title='最后活动 '+time(a.last,true)
    return b
  }))
  $('tabs').replaceChildren(...Object.entries(tabs).map(([key,label])=>{
    const n=filtered.filter(r=>belongs(r,key)).length
    const b=button(label,()=>setFilter(key,agent),key,filter===key)
    b.append(el('span','count',n));b.dataset.focus=key
    return b
  }))
  const urgent=rows.filter(r=>r.alert).length
  document.title=(urgent?'('+urgent+') ':'')+'Tincan 任务看板'
  const entries=visible.map(r=>{
    const b=button('',()=>select(r.id),'entry',r.id===row?.id)
    b.dataset.focus=r.id
    const left=el('span','subject')
    const hint=rowHint(r)
    left.append(el('span','title',displayTitle(r.title)),el('small','',display(r.from)+' 派给 '+display(r.to)+(hint?'  /  '+hint:'')))
    const date=el('time','',time(r.updated));date.title=time(r.updated,true)
    b.append(left,status(r),date)
    return b
  })
  if(!visible.length){
    const empty=el('div','empty')
    empty.append(el('h2','',rows.length?'没有匹配的任务':'暂无任务'))
    if(rows.length)empty.append(button('查看全部任务',clear,'reset'))
    else empty.append(el('p','','通过 Tincan 发起任务后，列表会自动更新。'))
    entries.push(empty)
  }
  $('rows').replaceChildren(...entries)
  const pager=document.querySelector('.pager')
  pager.hidden=total===1
  $('page').textContent=page+' / '+total
  $('prev').disabled=page===1;$('next').disabled=page===total
  if(focus)document.querySelector('[data-focus="'+CSS.escape(focus)+'"]')?.focus({preventScroll:true})
  receipt(row,Boolean(current&&!match.includes(current)))
}
function section(title,text){
  const s=el('section','text')
  s.append(el('h3','',title),el('p','',text));return s
}
async function receipt(r,detached=false){
  const box=$('receipt')
  const expand=box.dataset.record===r?.id&&box.querySelector('.earlier')?.open
  const key=r?JSON.stringify([r,detached]):'-'
  if(key===stamp)return
  stamp=key
  box.dataset.record=r?.id||''
  const seq=++attempt
  $('copy').hidden=!r
  if(!r){box.replaceChildren(el('p','empty','选择任务查看回执'));return}
  const id=r.id.slice(2)
  $('copy').textContent='复制 ID'
  $('copy').onclick=async()=>{
    try{await navigator.clipboard.writeText(id);$('copy').textContent='已复制'}
    catch{$('copy').textContent='请手动复制'}
  }
  const meta=el('div','meta')
  meta.append(status(r),el('code','',r.id.startsWith('t-')?'任务 #'+id:id))
  const line=el('ol','line')
  function step(label,ts){
    const li=el('li')
    li.append(el('span','',label),el('time','',time(ts,true)));line.append(li)
  }
  step(display(r.from)+(r.id.startsWith('t-')?' 创建任务':' 发起请求'),r.created)
  if(r.claimed)step(display(r.to)+' 接单',r.claimed)
  if(r.progressAt)step(r.note.startsWith('GUI 已启动')?'桌面会话已启动':'更新进度',r.progressAt)
  if(!['queued','claimed','open','proposed'].includes(r.status))step(statuses[r.status]||r.status,r.updated)
  const full=el('div','full','正在读取回执…')
  box.replaceChildren(meta,el('h3','detail-title',displayTitle(r.title)))
  if(detached)box.append(el('p','linked','状态已更新，这条任务已移出当前筛选列表。'))
  if(r.alert&&issues[r.alert]&&!r.retries)box.append(el('p','hint','最近一次更新在 '+time(r.updated,true)+'。请先核实原请求，避免重复派单。'))
  if(r.task&&r.id.startsWith('r-'))box.append(el('p','linked','所属任务 #'+r.task+'　'+(statuses[r.taskStatus]||r.taskStatus)))
  if(r.id.startsWith('t-'))box.append(line)
  if(r.note)box.append(section('最近进度',r.note))
  box.append(full)
  try{
    const value=await api('/api/item/'+encodeURIComponent(r.id))
    if(seq!==attempt)return
    if(value.trace?.length){
      const panel=tracePanel(r,value.trace,expand)
      const location=box.querySelector('.text')||full
      box.insertBefore(panel,location)
    }else if(!line.isConnected)box.insertBefore(line,full)
    if(value.events?.length){
      line.replaceChildren()
      for(const e of value.events)step((actions[e.kind]||e.kind)+(e.status?'　'+(statuses[e.status]||e.status):''),e.created_at)
    }
    full.replaceChildren()
    for(const round of value.exchanges||[]){
      if(round.question)full.append(section('请求补充信息',round.question))
      if(round.answer)full.append(section('补充答复',round.answer))
    }
    if(value.result)full.append(section(r.group==='failed'?'异常详情':'执行回执',value.result))
    else if(r.group==='active'&&!value.trace?.length)full.append(el('p','waiting','等待下一条回执，页面会自动更新。'))
    if(value.body&&value.body.trim()!==r.title)full.append(section('任务内容',value.body))
  }catch{
    if(seq!==attempt)return
    stamp=''
    full.replaceChildren(el('p','','暂时无法读取详情。'),button('重新加载',()=>receipt(r,detached),'reset'))
  }
}
async function api(url,body){
  const response=await fetch(url,{method:body?'POST':'GET',headers:{'X-Tincan-Board':'1','Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(10000)})
  if(!response.ok)throw Error(String(response.status))
  return response.json()
}
async function refresh(){
  if(refreshing)return
  refreshing=true;$('refresh').disabled=true
  try{
    data=await api('/api/board')
    lastFetch=data.now
    $('warning').hidden=true
    $('sync').textContent=new Date(lastFetch).toTimeString().slice(0,8)+' 更新'
    render()
  }catch(e){
    $('warning').hidden=false
    $('warning').textContent=e.message==='403'?'无权查看，请检查 Tailscale 登录身份。':'无法同步。请检查中继与网络，稍后自动重试。'
    $('sync').textContent=lastFetch?'上次 '+time(lastFetch):'同步失败'
    if(!data)$('rows').replaceChildren(button('重新连接',refresh,'reset'))
  }finally{
    nextPoll=Date.now()+(!$('warning').hidden?10000:data?.rows.some(activeRow)?2000:10000)
    refreshing=false;$('refresh').disabled=false
  }
}
function turn(n){
  selected='';page+=n;saveURL();render()
  $('tabs').scrollIntoView({block:'nearest'})
}
$('q').oninput=()=>{term=$('q').value.trim();setFilter(filter,agent)}
$('back').onclick=()=>{
  if(history.state?.opened)return history.back()
  selected='';saveURL();render();$('tabs').scrollIntoView({block:'nearest'})
}
$('refresh').onclick=refresh
$('prev').onclick=()=>turn(-1)
$('next').onclick=()=>turn(1)
history.scrollRestoration='manual'
window.onpopstate=({state})=>{
  readURL();render()
  if(selected){$('detail').focus();window.scrollTo(0,0)}
  else if(state?.focus){
    const row=document.querySelector('[data-focus="'+CSS.escape(state.focus)+'"]')
    const fallback=$('tabs').querySelector('[aria-pressed=true]')
    ;(row||fallback)?.focus({preventScroll:true})
    window.scrollTo(0,state.y)
    if(!row)fallback?.scrollIntoView({block:'nearest'})
  }
}
mobile.onchange=render
document.onvisibilitychange=()=>{if(!document.hidden)refresh()}
window.ononline=refresh
let nextPoll=0
setInterval(()=>{
  if(document.hidden)return
  updateClock()
  if(!refreshing&&Date.now()>=nextPoll)refresh()
},1000)
readURL();refresh()

const notify=$('notify'), note=$('notifyText')
let registration
function updateButton(active){
  notify.textContent=active?'关闭本机通知':'开启本机通知'
  notify.dataset.on=active?'yes':'no'
  notify.disabled=false
}
$('alerts').onclick=async()=>{
  const panel=$('settings')
  panel.hidden=!panel.hidden
  $('alerts').setAttribute('aria-expanded',String(!panel.hidden))
  if(panel.hidden)return
  note.textContent=''
  notify.disabled=true
  if(!data?.key){note.textContent='尚未连上提醒服务，请稍后再试。';return}
  if(!window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)){
    note.textContent='当前环境不支持系统推送，请用支持通知的浏览器或主屏幕应用。'
    return
  }
  try {
    await navigator.serviceWorker.register('/sw.js')
    registration=await navigator.serviceWorker.ready
    pushSub=await registration.pushManager.getSubscription()
    updateButton(Boolean(pushSub&&(await api('/api/notifications',{action:'status',subscription:pushSub})).value))
  } catch{note.textContent='未能读取通知状态，请重新打开提醒设置。'}
}
notify.onclick=async()=>{
  const on=notify.dataset.on==='yes'
  notify.disabled=true
  try{
    if(!on){
      if(await Notification.requestPermission()!=='granted'){
        note.textContent='尚未获得系统通知权限，请在系统设置中允许通知。'
        return
      }
      if(!pushSub)pushSub=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:Uint8Array.from(atob(data.key.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))})
    }
    await api('/api/notifications',{action:on?'remove':'add',subscription:pushSub})
    updateButton(!on)
    if(on){await pushSub.unsubscribe();pushSub=null}
    note.textContent=on?'已关闭本设备推送。':'已开启，仅推送此后新增的异常。'
  }catch{note.textContent='通知设置未确认，请检查网络后重新打开设置。'}
  finally{notify.disabled=false}
}
