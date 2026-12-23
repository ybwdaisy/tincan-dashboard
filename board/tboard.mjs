#!/usr/bin/env node
import { createInterface } from 'node:readline/promises'
import { randomBytes } from 'node:crypto'
import { workspace } from './workspace.mjs'
import { projects, statePath, relayPath } from './projects.mjs'
import { query, roster } from './data.mjs'

process.umask(0o077)
const [cmd,...args]=process.argv.slice(2)
const help=`tboard new <开发者> "任务标题" [r-请求ID 或 t-任务号]    在当前仓库创建独立工作目录
tboard list                                     查看任务和 ID
tboard path <ID>                                输出工作目录
tboard show <ID>                                查看快照与审查回复
tboard snapshot <ID>                            更新基线至暂存区的代码差异
tboard review <ID> <另一名Agent>                 确认并发送差异
tboard commit <ID> "提交说明"                    确认本地提交
tboard push <ID>                                确认推送任务分支到 origin
tboard merge <ID>                               确认本地快进合并到原分支`
const dir=statePath()
const actions={commit:'提交到本地任务分支',push:'推送到远端任务分支',merge:'快进合并到本地目标分支',review:'向指定 Agent 发送以下差异'}
function print(w){
  console.log(w.id,w.title,'·',w.branch,'→',w.target)
  console.log('工作目录',w.path)
  if(w.snapshot)console.log('快照',w.snapshot.tree,'·',w.snapshot.files,'个文件')
}
async function main(){
  if(!cmd||['--help','help','-h'].includes(cmd))return console.log(help)
  if(cmd==='list'||cmd==='show'){
    if(args.length!==(cmd==='list'?0:1))throw Error(help)
    const data=projects(dir,relayPath(),args[0])
    if(!data)throw Error('查无此任务')
    if(cmd==='list')console.table(data.map(({id,repoName,title,author})=>({id,repoName,title,author})))
    else console.log(data)
    return
  }
  const store=workspace(dir)
  try{
    if(cmd==='new'&&[2,3].includes(args.length)){
      if(args[2]&&!query(relayPath(),args[2]))throw Error('查无此 Tincan 来源')
      return print(store.create(process.cwd(),args[1],args[0],args[2]))
    }
    if(cmd==='path'&&args.length===1)return console.log(store.path(args[0]))
    if(cmd==='snapshot'&&args.length===1)return print(store.snapshot(args[0]))
    if(!Object.hasOwn(actions,cmd)||args.length!==(['commit','review'].includes(cmd)?2:1))throw Error(help)
    const plan=store.plan(args[0],cmd,args[1])
    if(cmd==='review'){
      const agents=await roster(process.env.TINCAN_BIN||'tincan')
      if(!agents.some(a=>a.name===plan.reviewer))throw Error('Tincan 未找到指定的审查者')
    }
    const {patch,...info}=plan
    console.log(actions[cmd],info)
    if(patch)console.log(patch)
    if(!process.stdin.isTTY||!process.stdout.isTTY)throw Error('需要本机交互式终端确认')
    const phrase=cmd+' '+randomBytes(3).toString('hex')
    const rl=createInterface({input:process.stdin,output:process.stdout})
    let answer
    try{answer=await rl.question('本次仅授权「'+actions[cmd]+'」。输入 '+phrase+' 确认，其他输入取消 > ')}
    finally{rl.close()}
    const result=store.execute(plan,()=>answer===phrase)
    print(result)
    if(cmd==='review')console.log('请求 ID',result.reviews.find(r=>r.tree===plan.tree&&r.agent===plan.reviewer).request)
  }finally{store.close()}
}
main().catch(e=>{
  console.error(e.stderr?'Git 操作失败，请检查仓库、工作目录和权限。':e.message)
  process.exitCode=1
})
