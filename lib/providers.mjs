import {randomUUID} from 'node:crypto'
import {linkAdapter,preferences} from './ai-links.mjs'
import {existsSync,readFileSync} from 'node:fs'
import {join,isAbsolute} from 'node:path'
import {spawn} from 'node:child_process'
export function runCli(exe,args,options,text,timeout=180000){
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{...options,windowsHide:true,shell:false,stdio:['pipe','pipe','ignore']})
    const chunks=[];let size=0,done=false
    const timer=setTimeout(()=>finish('ETIMEDOUT'),timeout)
    function finish(code){
      if(done)return
      done=true;clearTimeout(timer)
      if(code!==0){try{child.kill()}catch{};reject(Object.assign(Error('豆包进程失败'),{code:code??'ESIGNAL'}))}
      else resolve(Buffer.concat(chunks).toString('utf8'))
    }
    const error=e=>finish(e.code||'EIO')
    child.on('error',error);child.on('close',finish)
    child.stdout?.on('error',error).on('data',b=>{if(!done){if((size+=b.length)>4194304)finish('EOVERFLOW');else chunks.push(b)}})
    try{if(!child.stdin||!child.stdout)return finish('EIO');child.stdin.on('error',error).end(text)}catch(e){error(e)}
  })
}
import {setTimeout as delay} from 'node:timers/promises'

import {profileDir} from './profile.mjs'
function localApps(){
  const root=profileDir(),p=process.env.WORKGROUP_APPS || (root&&join(root,'workgroup-apps.json'))
  try{return p&&isAbsolute(p)?read(p)??{}:{}}catch{return {invalid:true}}
}
function tools(){const p=process.env.WORKGROUP_TOOLS||localApps().tools;return isAbsolutePath(p)?p:null}
const isAbsolutePath=p=>typeof p==='string'&&isAbsolute(p)&&!/^[/\\]{2}/.test(p)
export function nativeApps(ctx,all=false){
  const cfg=localApps(),groups=new Map([
    ['WorkBuddy',/^workbuddy(?:[-_.]|$)/i],['TRAE CN',/^trae[-_.]?cn(?:[-_.]|$)/i],
    ['TRAE',/^trae(?:[-_.]|$)/i],['MiniMax',/^minimax(?:[-_.]|$)/i],['GPT Dot',/^gpt-dot$/i]
  ])
  let rows=[],warning=cfg.invalid?'应用配置读取失败':''
  try{rows=ctx.get?.('subagentModelSelection')?.allowedRoutes?.()||[]}catch{warning='宿主路由读取失败'}
  const aliases=new Map(Object.entries(cfg.providers||{}).slice(0,20).filter(([key,val])=>/^[\w.-]+$/.test(key)&&typeof val==='string'&&/^[\p{L}\p{N} ._-]{1,32}$/u.test(val)))
  const byName=new Map([...groups.keys(),...aliases.values()].map(name=>[name,[]]))
  const seen=new Set()
  for(const {provider,model} of rows){
    if(typeof provider!=='string'||typeof model!=='string'||!model)continue
    const key=JSON.stringify([provider,model]);if(seen.has(key))continue
    seen.add(key)
    const source=provider==='ofm-gateway'&&model.includes('/')?model.split('/')[0]:provider
    const builtin=[...groups].find(([,re])=>re.test(source))
    const name=builtin?.[0]||aliases.get(provider)||provider
    if(!byName.has(name))byName.set(name,[])
    byName.get(name).push({provider,model})
  }
  let prefs={},none=false
  if(!all&&profileDir())try{({apps:prefs,none}=preferences())}catch{return {warning:'无法读取应用设置',apps:[]}}
  return {warning,apps:[...byName].map(([name,options])=>{
    const pref=Object.hasOwn(prefs,name)?prefs[name]:none?false:undefined
    const list=Array.isArray(pref)?pref:[pref]
    const routes=pref===undefined?options:options.filter(r=>list.some(p=>r.provider===p?.provider&&r.model===p?.model))
    return {name,routes,status:pref===false?'已停用':!routes.length?'未开放子代理路由':name==='GPT Dot'?'逐账号核对登录与授权':'宿主允许 · 未探测'}
  })}
}
export function matchesApp(ctx,name,route){return nativeApps(ctx).apps.some(a=>a.name===name&&a.routes.some(r=>r.provider===route?.provider&&r.model===route?.model))}
export function modelDenied(ctx,route){
  if(!profileDir())return false
  try{
    const {apps,none}=preferences()
    if(!none&&!Object.keys(apps).length){
      // Legacy hosts without an explicit route catalog still own default routing.
      const allowed=ctx.get?.('subagentModelSelection')?.allowedRoutes?.()
      return allowed!==undefined&&!allowed.some(r=>r.provider===route?.provider&&r.model===route?.model)
    }
    return !nativeApps(ctx).apps.some(a=>a.routes.some(r=>r.provider===route?.provider&&r.model===route?.model))
  }catch{return true}
}
export function modelGuard(ctx,exec){
  if(!['subagent','subagent_fork','spawn_teammate'].includes(exec.name))return
  let args=exec.arguments
  if(typeof args==='string')try{args=JSON.parse(args)}catch{return}
  if(!/\[WG-[a-f0-9]{16}\]/i.test(args?.description))return
  const route=args.provider||args.model?args:ctx.get('subagentModelSelection')?.defaultRoute?.()??exec.agent?.model?.current?.()
  if(modelDenied(ctx,route))return '工作群未选中该内部模型，请在设置中核对后再派遣'
}
const fromTools=relative=>tools()?join(tools(),relative):null
const doubaoExe=()=>process.env.WORKGROUP_DOUBAO_EXE || fromTools('doubao-cli/bin/doubao-cli-2.41.1-win-x64/doubao.exe')
export const isDot=id=>/^dot-(0[1-9]|[1-9]\d)$/.test(id)
const fail=code=>{throw Object.assign(Error(code),{code})}
function read(file){if(!file)return {};try{return JSON.parse(readFileSync(file,'utf8'))}catch(e){if(e.code==='ENOENT')return {};fail('外部成员台账读取异常')}}
export function dumateStatus(env=process.env){
  const missing=[],invalid=[]
  for(const [name,re] of Object.entries({DUMATE_API_KEY:/^[!-~]+$/,DUMATE_USER_ID:/^[!-~]+$/,DUMATE_ROUTE:/^[\w-]+$/,DUMATE_DEVICE_ID:/^[\w.-]{16,128}$/})){
    const v=env[name]
    if(!v?.trim())missing.push(name)
    else if(!re.test(v))invalid.push(name)
  }
  return {ready:!missing.length&&!invalid.length,missing,invalid}
}
function config(){
  if(!dumateStatus().ready)return null
  const {DUMATE_API_KEY:key,DUMATE_USER_ID:user,DUMATE_ROUTE:route,DUMATE_DEVICE_ID:device}=process.env
  return {key,user,route,device}
}

export async function dumate(text,signal,receipt,credentials=config(),request=fetch){
  if(!credentials)fail('DuMate 待配置')
  const {key,user,route,device}=credentials
  async function post(path,headers,body){
    const r=await request('https://www.dumate.cn/'+path,{method:'POST',redirect:'error',signal,headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)})
    if(!r.ok)fail('DuMate HTTP '+r.status)
    return r.status===204?null:JSON.parse((await r.text())||'null')
  }
  const auth={Authorization:'Bearer '+key}
  const {token}=await post('openapi?Action=DescribeToken',{...auth,'X-Dumate-User-Id':user})
  if(!token)fail('DuMate 凭证无效')
  const headers={Authorization:'Bearer '+token,'X-Dumate-Device-Id':'1|windows.'+device}
  const base=`dispatch/${route}/session`
  const {id}=await post(base,headers,{title:'DSH 工作群任务',permission:[{permission:'*',pattern:'*',action:'deny'}]})
  if(!/^ses_[\w-]+$/.test(id||''))fail('DuMate 缺会话回执')
  receipt(id)
  await post(`${base}/${id}/prompt_async`,headers,{model:{providerID:'default',modelID:'default'},parts:[{type:'text',text}]})
  for(let i=0;i<60;i++){
    const {result}=await post(`openapi?Action=DescribeSessionMessages&sessionID=${id}&limit=10`,{...auth,'X-Dumate-Token':token})
    const m=result.find(x=>x.info?.sessionID===id&&x.info.role==='assistant'&&x.info.finish==='stop'&&x.info.time?.completed&&!x.info.error)
    if(m)return m.parts.filter(p=>p.type==='text').map(p=>p.text).join('\n')
    await delay(3000,null,{signal})
  }
  fail('DuMate 等待超时')
}

const adapters=new Set([linkAdapter])
export function registerProvider(adapter){
  if(!adapter || !['matches','members','send'].every(k=>typeof adapter[k]==='function') || adapters.has(adapter))throw new TypeError('外部适配器无效或已注册')
  adapters.add(adapter)
  return ()=>adapters.delete(adapter)
}
function provider(id){
  const matches=[...adapters].filter(a=>a.matches(id))
  if(matches.length>1)fail('外部成员目录冲突')
  return matches[0]
}

export function members(){
  const seen=new Set(),list=[]
  for(const adapter of adapters)for(const m of adapter.members()){
    if(typeof m.id!=='string'||!m.id||provider(m.id)!==adapter||seen.has(m.id))fail('外部成员目录冲突')
    seen.add(m.id);list.push({...m})
  }
  return list
}
export async function deliver(ctx,id,text,cwd,signal,receipt,files=false,model){
  const adapter=provider(id)
  if(!adapter)fail('未知成员')
  let acknowledged=false
  const result=await adapter.send(ctx,id,text,cwd,signal,value=>{
    if(typeof value!=='string'||!value.trim())fail('外部成员回执异常')
    receipt(value);acknowledged=true
  },files,model)
  if(!acknowledged)fail('外部成员回执异常')
  return result
}

function historyAdvice(kind,tasks){
  const decided=tasks.filter(t=>['主控已核验','已打回','主控接管'].includes(t.status))
  if(!decided.length)return `${kind}暂无主控核验记录`
  const verified=decided.filter(t=>t.status==='主控已核验').length
  return `${kind}历史实测：已核验 ${verified}/${decided.length} 单`
}
export function advice(m,history){
  const files=m.id==='doubao'
  return [files?'适合文本或文件任务':'适合文本任务，文件任务请选支持文件的成员',historyAdvice('文本',history.filter(t=>!t.format)),...(files?[historyAdvice('文件',history.filter(t=>t.format))]:[]),m.reason,'建议不代表派遣授权'].filter(Boolean).join('；')
}

export async function doubaoModels(){
  const exe=doubaoExe();if(!exe||!isAbsolutePath(exe))return []
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|systemroot|windir|temp|tmp|appdata|localappdata|userprofile|home|homedrive|homepath|programdata|comspec|username|computername|programfiles|pathext)$/i.test(k)))
  const r=JSON.parse(await runCli(exe,['model','list','--json'],{env},'',15000))
  return r.result.models.filter(x=>/^[a-z0-9][a-z0-9.-]{1,99}$/i.test(x.id)&&x.efforts?.includes('low')).map(({id,name})=>({id,name}))
}
registerProvider({
  matches:id=>id==='doubao',
  members(){
    const db=read(process.env.WORKGROUP_DOUBAO_STATUS || fromTools('quota-claim/doubao-work-status.json')),age=Date.now()-Date.parse(db.at)
    const exe=doubaoExe()
    return [{id:'doubao',name:'豆包工作',status:!exe||!existsSync(exe)?'待配置 CLI':db.ok===true&&age>=0&&age<26*3600000?'可用':'待复测',capabilities:['文本','文件读写','DeepSeek V4.1 Flash']}]
  },
  async send(_ctx,_id,text,cwd,signal,receipt,files,model){
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|systemroot|windir|temp|tmp|appdata|localappdata|userprofile|home|homedrive|homepath|programdata|comspec|username|computername|programfiles|pathext)$/i.test(k)))
    const exe=doubaoExe(); if(!exe)fail('豆包待配置')
    const r=JSON.parse(await runCli(exe,['-p','-','--json','--permission-mode',files?'ask_risky':'ask_always','--model',model||'person-deepseek-v4-1-flash-261017','--effort','low'],{cwd,env,signal},text))
    if(r.is_error||r.subtype!=='success'||(!files&&r.tool_calls?.length)||r.tool_calls_truncated||!r.message_id)fail('豆包回执异常')
    receipt(String(r.message_id));return r.result?.content
  },
})

registerProvider({
  matches:isDot,
  members(){
    const path=process.env.WORKGROUP_DOT_REGISTRY || (process.env.DSH_HOME && join(process.env.DSH_HOME,'storages','gpt-dot','registry.json'))
    const reg=path?read(path):{}
    return (reg.accounts||[]).filter(a=>isDot(a.model)).map(a=>({id:a.model,name:'GPT '+a.model.slice(4)+' · Dot',status:a.status==='ok'?'可用':a.status==='auth'?'需登录':'待复测',capabilities:['云端文本','跨账号按会话授权']}))
  },
  async send(ctx,id,text,_cwd,signal,receipt){
    const nonce=randomUUID().slice(0,12)
    let result='',done=false
    for await(const c of ctx.get('llm').stream({provider:'gpt-dot',model:id,purpose:'workgroup',signal,messages:[{role:'user',content:[{type:'text',text:text+'\n回复第一行必须单独写 '+nonce+'，然后换行输出正文。'}]}]})){
      if(c.type==='text-delta')result+=c.text
      if(c.type==='finish')done=c.reason.kind==='stop'
    }
    if(!done||result.trim().split(/\r?\n/)[0]!==nonce)fail('Dot 回执未匹配')
    receipt(nonce);return result.trim().slice(nonce.length).trim()
  },
})

registerProvider({
  matches:id=>id==='dumate',
  members:()=>[{id:'dumate',name:'DuMate',status:config()?'已配置':'待配置 OpenAPI',capabilities:['云端文本']}],
  send:(_ctx,_id,text,_cwd,signal,receipt)=>dumate(text,signal,receipt),
})
