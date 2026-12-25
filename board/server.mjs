import http from 'node:http'
import { readFileSync } from 'node:fs'
import { projects, relayPath, statePath } from './projects.mjs'
import { pathToFileURL } from 'node:url'
import { query,roster } from './data.mjs'
import { notifier } from './alerts.mjs'

const mime={html:'text/html; charset=utf-8',css:'text/css',js:'text/javascript',png:'image/png',webmanifest:'application/manifest+json'}
const assets=new Set(['index.html','app.js','activity.js','style.css','tokens.css','base.css','work.html','work.js','work.css','sw.js','icon.png','app.webmanifest'])
export function allowed(headers,host,login,document=false){
  if(headers.host!==host) return false
  if(login && headers['tailscale-user-login']!==login) return false
  if(!document && headers['sec-fetch-site'] && !['same-origin','none'].includes(headers['sec-fetch-site'])) return false
  return !headers.origin || headers.origin===(login?'https://':'http://')+host
}

export function server({host,login,db,push,readState,dir}) {
  return http.createServer(async (req,res)=>{
    const reply=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(data))}
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'")
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    try{
      const path=req.url.split('?')[0]
      const document=req.method==='GET' && ['/','/work.html'].includes(path) && req.headers['sec-fetch-mode']==='navigate'
      if(!allowed(req.headers,host,login,document)) return reply(403,{error:'forbidden'})
      if(req.method==='POST' && path==='/api/notifications'){
        if(req.headers['x-tincan-board']!=='1'|| !req.headers.origin || req.headers['content-type']!=='application/json')return reply(403,{})
        let s=''
        req.setEncoding('utf8')
        for await (const chunk of req){ s+=chunk; if(s.length>8192)return reply(413,{}) }
        const {action,subscription}=JSON.parse(s)
        const value=push.change(action,subscription,action==='add'?query(db):[])
        return reply(value||action==='status'?200:400,{value})
      }
      if(req.method!=='GET')return reply(405,{})
      if(path.startsWith('/api/')){
        if(req.headers['x-tincan-board']!=='1')return reply(403,{})
        if(dir&&path==='/api/projects')return reply(200,projects(dir,db))
        if(dir&&/^\/api\/projects\/[0-9a-f]{12}$/.test(path)){
          const project=projects(dir,db,path.split('/').at(-1))
          return project?reply(200,project):reply(404,{})
        }
        if(path==='/api/board')return reply(200,{...await readState(),key:push.key})
        if(/^\/api\/item\/[rt]-[a-zA-Z0-9_-]{1,100}$/.test(path)){
          const detail=query(db,path.split('/').at(-1),Date.now(),dir)
          return detail?reply(200,detail):reply(404,{})
        }
        return reply(404,{})
      }
      const file=path==='/'?'index.html':path.slice(1)
      if(!assets.has(file))return reply(404,{})
      const content=readFileSync(new URL('./public/'+file,import.meta.url))
      res.writeHead(200,{'Content-Type':mime[file.split('.').pop()]})
      res.end(content)
    }catch(e){reply(e instanceof SyntaxError?400:503,{error:'unavailable'})}
  })
}

export function main(env=process.env){
  process.umask(0o077)
  const local=Number(env.BOARD_PORT||17681)
  const db=env.TINCAN_DB||relayPath()
  const dir=env.BOARD_STATE||statePath()
  const host=env.BOARD_HOST,login=env.BOARD_LOGIN
  if((host||login)&&!(host&&login))throw Error('Set BOARD_HOST and BOARD_LOGIN together')
  const push=notifier(dir,host?'https://'+host:'https://localhost')
  let last=0,agents=null,reading
  async function readState(){
    if(Date.now()-last>10000){
      reading??=roster(env.TINCAN_BIN||'tincan').catch(()=>null).finally(()=>{last=Date.now();reading=null})
      agents=await reading
    }
    return {rows:query(db,undefined,Date.now(),dir),agents,now:Date.now()}
  }
  async function monitor(){
    try {await push.tick(query(db))} catch { console.error('Monitor could not read or deliver this update') }
    setTimeout(monitor,15000).unref()
  }
  const options={db,push,readState,dir}
  server({...options,host:'127.0.0.1:'+local}).listen(local,'127.0.0.1')
  if(host) server({...options,host,login}).listen(local+1,'127.0.0.1')
  monitor()
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)main()
