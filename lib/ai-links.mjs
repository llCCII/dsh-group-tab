import {readFileSync,writeFileSync,renameSync,statSync} from 'node:fs'
import {join,isAbsolute} from 'node:path'
import {randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'
import {detect,resolveLaunch} from './headless.mjs'
const fail=()=>{throw Object.assign(Error('AI 接入配置或响应无效'),{code:'EAICONFIG'})}
import {folder,desktop,exchange,postMail,reply} from './inbox.mjs'
const kinds=['ollama','lmstudio','api','cli','acp','mail']
function clean(x){
  if(!x||!kinds.includes(x.kind)||typeof x.id!=='string'||!/^ai-[a-z][a-z0-9]{0,19}$/.test(x.id)||typeof x.name!=='string'||! /^[\p{L}\p{N} ._-]{1,32}$/u.test(x.name)||!x.name.trim())fail()
  const model=x.model??''
  if(x.kind==='acp'&&x.pin&&/^[a-f0-9]{64}$/.test(x.pin))return {id:x.id,name:x.name,kind:x.kind,pin:x.pin,model:'',enabled:x.enabled===true}
  if(x.kind==='mail'){if(desktop[x.id.slice(3)]!==x.name||model)fail();return {id:x.id,name:x.name,kind:'mail',model:'',enabled:x.enabled===true}}
  if(typeof model!=='string'||(['cli','acp'].includes(x.kind)?model!=='':!/^[-a-zA-Z0-9_./:]{1,100}$/.test(model))||/sk-[a-z0-9_-]{16}/i.test(model+x.name))fail()
  return {id:x.id,name:x.name,kind:x.kind,model,enabled:x.enabled===true}
}
import {profileDir} from './profile.mjs'
function file(){const p=profileDir();if(!p||!isAbsolute(p))fail();return join(p,'workgroup-ai.json')}
function load(){try{const v=JSON.parse(readFileSync(file(),'utf8'));if(!Array.isArray(v.rows)||v.rows.length>32||typeof v.rev!=='string'||('apps' in v&&(!v.apps||typeof v.apps!=='object'||Array.isArray(v.apps)))||('none' in v&&typeof v.none!=='boolean'))fail();return {rev:v.rev,rows:v.rows.map(clean),apps:v.apps||{},none:v.none===true}}catch(e){if(e.code==='ENOENT')return {rev:'0',rows:[],apps:{},none:false};fail()}}
export function preferences(){const {apps,none,rev}=load();return {apps,none,rev}}
function connection(x){
  if(x.pin)return resolveLaunch(x.id,x.pin)
  if(x.kind==='mail')return {dir:folder(x.id)}
  const prefix='WORKGROUP_AI_'+x.id.slice(3).toUpperCase()+'_',env=k=>process.env[prefix+k]
  if(['cli','acp'].includes(x.kind)){
    const exe=env('EXE'),args=JSON.parse(env('ARGS')||'[]')
    if(!exe||!isAbsolute(exe)||/^[/\\]{2}/.test(exe)||!Array.isArray(args)||args.some(a=>typeof a!=='string')||!statSync(exe).isFile())fail()
    return {exe,args}
  }
  const base=({ollama:'http://127.0.0.1:11434/v1',lmstudio:'http://127.0.0.1:1234/v1'})[x.kind]||env('BASE')
  if(!base||!/^https?:\/\//.test(base))fail()
  const url=new URL(base.replace(/\/+$/,'')+'/chat/completions')
  if(url.username||url.password||url.search||url.hash||!(url.hostname==='127.0.0.1'||url.hostname==='[::1]'||url.protocol==='https:'&&/^(api\.deepseek\.com|dashscope\.aliyuncs\.com|open\.bigmodel\.cn|api\.moonshot\.cn|api\.minimax\.chat|api\.siliconflow\.cn)$/.test(url.hostname)))fail()
  const key=x.kind==='api'?env('KEY'):null
  if(url.protocol==='https:'&&!key)fail()
  return {url,key}
}
function info(x){let ready=false;try{connection(x);ready=true}catch{}
  return {...x,ready,status:!x.enabled?'已停用':ready?'已配置':'待配置',capabilities:['文本',x.kind],reason:ready?'未探测，可能计费':'请检查宿主变量'}
}
export function links(action='list',a={},host=false){
  const v=load()
  if(action!=='list'){
    if(a.rev!==v.rev)fail()
    const i=v.rows.findIndex(r=>r.id===a.id)
    if(host&&action==='connect'){
      const p=detect().find(x=>x.id===a.id)
      if(!p?.launch||p.pin!==a.pin||i>=0&&!v.rows[i].pin||i<0&&v.rows.length>=32)fail()
      v.rows[i<0?v.rows.length:i]=clean({...p,kind:'acp',enabled:true})
    }else if(host&&action==='mail'){
      if(i>=0||v.rows.length>=32)fail()
      const item=clean({id:a.id,kind:'mail',name:desktop[a.id.slice(3)],enabled:true});folder(item.id,true);v.rows.push(item)
    }else if(host&&['sendMail','readMail'].includes(action)){
      if(!v.rows[i]?.enabled||v.rows[i].kind!=='mail')fail()
      return {...links('list',{},true),mail:action==='sendMail'?{key:postMail(a.id,a.text)}:{key:a.key,answer:reply(a.id,a.key)}}
    }else if(action==='models'&&host){
      if(['all','none'].includes(a.mode)){v.apps={};v.none=a.mode==='none'}
      else if(a.mode==='inherit'&&typeof a.name==='string'&&Object.hasOwn(v.apps,a.name))delete v.apps[a.name]
      else if(a.mode==='forget'&&typeof a.name==='string'&&Object.hasOwn(v.apps,a.name)){
        // Removal only: never accept a replacement list or fall back to default-all.
        if(typeof a.route?.provider!=='string'||typeof a.route.model!=='string')fail()
        const saved=[v.apps[a.name]].flat()
        const kept=saved.filter(r=>r?.provider!==a.route.provider||r.model!==a.route.model)
        if(kept.length===saved.length)fail()
        v.apps[a.name]=kept.length?kept:false
      }
      else if(a.mode==='group'&&typeof a.name==='string'&&a.name&&Array.isArray(a.routes)){
        const routes=a.routes.map(({provider,model})=>({provider,model}))
        v.apps={...v.apps,[a.name]:routes.length?routes:false}
      }else fail()
    }else if(action==='app'&&host){
      if(!['WorkBuddy','TRAE CN','TRAE','MiniMax','GPT Dot'].includes(a.name))fail()
      v.apps[a.name]=a.route===false?false:{provider:a.route.provider,model:a.route.model}
    }else if(action==='save'||action==='draft'){
      if(a.kind==='mail'||a.pin||v.rows[i]?.kind==='mail'||v.rows[i]?.pin)fail()
      if(!host&&action!=='draft'||action==='draft'&&i>=0||i<0&&v.rows.length>=32)fail()
      v.rows[i<0?v.rows.length:i]=clean({...a,enabled:false})
    }else if(host&&i>=0&&action==='remove')v.rows.splice(i,1)
    else if(host&&i>=0&&action==='toggle'){const r=v.rows[i];if(!r.enabled)connection(r);r.enabled=!r.enabled}
    else fail()
    v.rev=randomUUID();const tmp=file()+'.'+v.rev;writeFileSync(tmp,JSON.stringify(v),{flag:'wx',mode:0o600});renameSync(tmp,file())
  }
  return {ok:true,rev:v.rev,rows:v.rows.map(info),apps:v.apps,none:v.none,...host?{desktop:Object.entries(desktop).map(([key,name])=>{const id='ai-'+key;let dir;try{if(v.rows.some(r=>r.id===id&&r.kind==='mail'))dir=folder(id)}catch{}return {id,name,dir}})}:{}}
}
async function chat({url,key},model,text,signal){
  const r=await fetch(url,{method:'POST',redirect:'error',signal,headers:{'Content-Type':'application/json',...(key?{Authorization:'Bearer '+key}:{})},body:JSON.stringify({model,stream:false,messages:[{role:'user',content:text}]})})
  if(!r.ok){await r.body?.cancel();fail()}
  let size=0;const chunks=[];for await(const b of r.body){if((size+=b.length)>1048576)fail();chunks.push(b)}
  const answer=JSON.parse(Buffer.concat(chunks)).choices?.[0]?.message?.content
  return key&&typeof answer==='string'?answer.replaceAll(key,'[redacted]'):answer
}
function program({exe,args},acp,text,cwd,signal){return new Promise((resolve,reject)=>{
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|systemroot|windir|temp|tmp|home|userprofile|appdata|localappdata|lang)$/i.test(k)))
  const p=spawn(exe,args,{cwd,env,windowsHide:true,shell:false,stdio:['pipe','pipe','ignore']})
  let done=false,buf='',answer='',sid,step=1,size=0
  const stop=out=>{if(done)return;done=true;signal.removeEventListener('abort',abort);p.kill();out?resolve(out):reject(Error('AI 程序未返回有效结果'))}
  const abort=()=>stop();signal.addEventListener('abort',abort,{once:true});p.on('error',abort);p.stdin.on('error',abort);p.stdout.on('error',abort);p.on('close',code=>stop(!acp&&code===0?buf:null))
  const send=obj=>p.stdin.write(JSON.stringify({jsonrpc:'2.0',...obj})+'\n')
  const rpc=(method,params)=>send({id:step,method,params})
  p.stdout.setEncoding('utf8').on('data',part=>{
    if(done)return
    if((size+=part.length)>1048576)return abort()
    buf+=part;if(!acp)return
    try{let n;while(!done&&(n=buf.indexOf('\n'))>=0){const m=JSON.parse(buf.slice(0,n));buf=buf.slice(n+1)
      if(m.method){if(m.id!=null)send({id:m.id,error:{code:-32601,message:'Not supported'}})
        else if(sid&&m.method==='session/update'&&m.params.sessionId===sid){const u=m.params.update;if(u.sessionUpdate==='agent_message_chunk'&&u.content.type==='text'&&typeof u.content.text==='string')answer+=u.content.text}
        continue}
      if(m.error||m.id!==step){if(text===undefined&&m.error?.code===-32000)return stop('需要登录');return abort()}
      if(step===1){if(m.result.protocolVersion!==1)return abort();if(text===null)return stop('ACP v1');step++;rpc('session/new',{cwd,mcpServers:[]})}
      else if(step===2){sid=m.result.sessionId;if(!sid||typeof sid!=='string')return abort();if(text===undefined)return stop('已建会话'+(Array.isArray(m.result.models?.availableModels)?' · 列出 '+m.result.models.availableModels.length+' 个模型':''));step++;rpc('session/prompt',{sessionId:sid,prompt:[{type:'text',text}]})}
      else stop(m.result.stopReason==='end_turn'?answer:null)
    }}catch{abort()}
  })
  if(acp)rpc('initialize',{protocolVersion:1,clientCapabilities:{}});else p.stdin.end(text+'\n')
})}
import {tmpdir} from 'node:os'
import {mkdtempSync,rmdirSync} from 'node:fs'
export async function handshake(id,pin,session=false){
  const launch=resolveLaunch(id,pin),dir=mkdtempSync(join(tmpdir(),'wg-acp-'))
  try{return await program(launch,true,session?undefined:null,dir,AbortSignal.timeout(12000))}finally{try{rmdirSync(dir)}catch{}}
}
export const linkAdapter={matches:id=>/^ai-[a-z][a-z0-9]{0,19}$/.test(id),members(){try{return links().rows.filter(x=>x.enabled)}catch{return []}},
  async send(ctx,id,text,cwd,signal,receipt,files){
    const x=load().rows.find(r=>r.id===id&&r.enabled);if(!x||files||signal?.aborted||typeof text!=='string'||!text.trim())fail()
    const timed=AbortSignal.any([AbortSignal.timeout(120000),...signal?[signal]:[]]);let result
    try{const c=connection(x);result=await (c.dir?exchange(id,text,timed):c.exe?program(c,x.kind==='acp',text,cwd,timed):chat(c,x.model,text,timed))}catch{fail()}
    if(typeof result!=='string'||!result.trim()||timed.aborted)fail();receipt('local-completion:'+randomUUID());return result
  }}
