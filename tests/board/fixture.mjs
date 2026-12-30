import {DatabaseSync} from 'node:sqlite'
export function fixture(db){
const sqlite=new DatabaseSync(db)
sqlite.exec(`
CREATE TABLE tasks (id INTEGER PRIMARY KEY,title,detail,status,filer,assignee,result,result_request,current_request,created_at,named_for,due_at);
CREATE TABLE task_events (id INTEGER PRIMARY KEY,task_id INTEGER,kind,status,created_at,body);
CREATE TABLE requests (id TEXT PRIMARY KEY,created_at,updated_at,claimed_at,from_agent,to_agent,status,body,kind,progress_at,progress_note,expires_at,task_id);
CREATE TABLE replies (request_id,body,created_at);`)
const samples=[
 ['claimed','检查移动端界面在窄屏上的布局','已检查任务列表，正在验证详情页换行与焦点。'],
 ['answered','汇总本周代码审查记录','已按项目分类整理审查记录。'],
 ['held','确认新版本的发布范围',''],
 ['failed','验证登录页面的重定向逻辑','测试环境暂时不可用。'],
 ['answered','核对应用商店的多语言文案','已比对简体中文和英文。'],
 ['queued','运行端到端回归测试',''],
 ['claimed','分析后台任务排队时间',''],
 ['answered','为数据导出工具补充单元测试','边界测试已通过。'],
 ['answered','整理接口文档的请求示例','请求示例已更新。'],
 ['answered','排查浏览器的缓存行为','复测已完成。'],
 ['answered','验证下载文件是否完整','文件已验证。'],
 ['answered','审查页面无障碍标签','已核对按钮文案。'],
 ['expired','整理月度工作记录','']]
const agents=['codex','agy','muse'].map(name=>({name,online:name!=='muse'}))
samples.forEach(([s,title,note],i)=>{
 const now=Date.now()-i*300000
 const id='example'+(10000+i)
 sqlite.prepare('INSERT INTO requests VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,now-120000,now,['queued','held'].includes(s)?0:now-100000,agents[(i+1)%agents.length].name,agents[i%agents.length].name,s,title+'。请整理发现的问题，按优先级汇总，并给出复测结果。','ask',i?0:now,i?'':note,now+86400000,null)
 if(i&&note)sqlite.prepare('INSERT INTO replies VALUES(?,?,?)').run(id,note,now)
})
sqlite.close()
return agents
}
