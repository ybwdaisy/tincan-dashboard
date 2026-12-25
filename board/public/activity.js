'use strict'
// The relay only records the size of old progress updates. Never invent their text.
const activityLabels={
  created:'发起派单',queued:'进入队列',held:'等待审批',approved:'已批准',denied:'未获批准',
  delivered:'送达接收端',claimed:'已接单',requeued:'重新排队',rerouted:'改派',progress:'上报进度',
  needs_input:'请求补充信息',answered_input:'已补充信息',replied:'收到回执',answered:'收到答复',
  failed:'收到失败回执',declined:'接收端拒绝',expired:'请求过期',hold_expired:'审批超时',
  cancelled:'已撤回',task_auto_filed:'自动登记任务',untaken:'长时间无人接单',stale_claim:'接单后未及时续期',
  worker_start:'准备启动只读进程',thread_start:'后台会话已建立',turn_start:'开始处理',
  message_ready:'生成一条回复',plan_updated:'更新执行计划',tool_start:'开始调用工具',
  tool_end:'工具调用结束',tool_error:'工具调用失败',turn_done:'本轮执行结束',turn_error:'后台执行失败',
  worker_timeout:'本机执行超时',empty_result:'没有返回文字',reply_start:'开始回传',reply_error:'回传未确认',
  desktop_queue:'准备投递到桌面',desktop_start:'桌面会话已启动',desktop_done:'桌面会话已完成',desktop_error:'桌面投递或回执异常'
}
function elapsed(ms){
  if(!Number.isFinite(ms)||ms<0)return '—'
  if(ms<1000)return '<1 秒'
  const n=Math.floor(ms/1000),m=Math.floor(n/60),h=Math.floor(m/60)
  if(h)return h+' 小时 '+m%60+' 分'
  return m?m+' 分 '+n%60+' 秒':n+' 秒'
}
function traceClock(at,start){
  const d=new Date(at)
  const prefix=d.toDateString()===new Date(start).toDateString()?'':(d.getMonth()+1)+'/'+d.getDate()+' '
  return prefix+d.toTimeString().slice(0,8)
}
function activeRow(r){return ['active','confirm'].includes(r.group)&&r.id.startsWith('r-')}
function rowHint(r){
  if(r.retries)return '重排 '+r.retries+' 次'
  if(activeRow(r)&&r.worker&&r.worker.at>=r.updated)return activityLabels[r.worker.kind]
  return r.task?'#'+r.task:''
}
function updateClock(){
  for(const el of document.querySelectorAll('[data-since]'))el.textContent=elapsed(Date.now()-Number(el.dataset.since))
}
function tracePanel(r,steps,expand){
  const panel=el('section','trace')
  const title=el('div','trace-title')
  const local=steps.some(e=>e.source==='worker')
  const desktop=steps.some(e=>e.kind==='desktop_start')||r.note.startsWith('GUI 已启动')
  const source=desktop?'桌面会话':local||r.note.startsWith('Mac 后台只读')?'本机后台':'中继记录'
  title.append(el('h3','','执行过程'),el('span','origin',source))
  const info=el('div','metrics')
  function metric(label,text,since){
    const part=el('div')
    const value=el('strong','',text)
    if(since)value.dataset.since=since
    part.append(el('span','',label),value)
    info.append(part)
  }
  const start=r.created,first=steps.find(e=>e.kind==='claimed')?.at
  const end=steps.find(e=>['answered','failed','declined','expired','hold_expired','denied','cancelled','replied'].includes(e.kind))?.at
  const live=activeRow(r)&&!end
  const retry=steps.filter(e=>e.kind==='requeued').length
  metric('首次接单',first?elapsed(first-start):live?'等待中':'未记录')
  metric(live?'已用时':'总耗时',elapsed((end||(live?Date.now():r.updated))-start),live?start:0)
  metric('重新排队',retry+' 次')
  panel.append(title,info)
  if(retry){
    const stale=steps.filter(e=>e.kind==='stale_claim').length
    panel.append(el('p','diagnosis','同一请求重新排队 '+retry+' 次。'+(stale?'中继记录了 '+stale+' 次接单后未及时续期。':'')+(live?'请先查原单，避免重复派发。':'' )))
  }else if(steps.some(e=>e.kind==='hold_expired')){
    panel.append(el('p','diagnosis','审批超时，任务没有进入执行阶段。'))
  }else if(live){
    const latest=steps.at(-1)
    let text=activityLabels[latest.kind]||'等待回执'
    if(r.status==='needs_input')text='等待你补充信息'
    else if(r.status==='held')text='正在等待审批'
    else if(r.status==='claimed'&&!local&&!desktop&&!r.progressAt)text='接收端已接单，尚未上报执行进度'
    const p=el('p','waiting',text+'。距上次事件 ')
    const ago=el('span','',elapsed(Date.now()-latest.at))
    ago.dataset.since=latest.at
    p.append(ago)
    panel.append(p)
  }
  function list(items){
    const ol=el('ol','line trace-line')
    for(const e of items){
      const li=el('li',e.source==='worker'?'local-step':'')
      const name=e.kind==='created'?display(r.from)+' 发给 '+display(r.to):activityLabels[e.kind]
      const ts=el('time','',traceClock(e.at,start))
      ts.title=time(e.at,true)
      if(['requeued','stale_claim','turn_error','worker_timeout','reply_error','failed','expired','hold_expired'].includes(e.kind))li.classList.add('bad-step')
      li.append(el('span','',name),ts);ol.append(li)
    }
    return ol
  }
  if(steps.length>7){
    panel.append(list(steps.slice(0,1)))
    const fold=el('details','earlier')
    fold.open=expand
    fold.append(el('summary','','中间 '+(steps.length-5)+' 条事件'),list(steps.slice(1,-4)))
    panel.append(fold,list(steps.slice(-4)))
  }else panel.append(list(steps))
  if(!local&&!live&&!r.progressAt){
    panel.append(el('p','limits','仅有中继事件，接收端未上报内部步骤。'))
  }
  return panel
}
