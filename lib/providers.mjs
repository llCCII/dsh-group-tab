import {randomUUID} from 'node:crypto'
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {setTimeout as delay} from 'node:timers/promises'

const tools=()=>process.env.WORKGROUP_TOOLS || null
const fromTools=relative=>tools()?join(tools(),relative):null
const doubaoExe=()=>process.env.WORKGROUP_DOUBAO_EXE || fromTools('doubao-cli/bin/doubao-cli-2.41.1-win-x64/doubao.exe')
export const isDot=id=>/^dot-(0[1-9]|[1-9]\d)$/.test(id)
const fail=code=>{throw Object.assign(Error(code),{code})}
function read(file){if(!file)return {};try{return JSON.parse(readFileSync(file,'utf8'))}catch(e){if(e.code==='ENOENT')return {};fail('外部成员台账读取异常')}}
const config=()=>{const {DUMATE_API_KEY:key,DUMATE_USER_ID:user,DUMATE_ROUTE:route,DUMATE_DEVICE_ID:device}=process.env;return key&&user&&/^[\w-]+$/.test(route||'')&&/^[\w.-]{16,128}$/.test(device||'')?{key,user,route,device}:null}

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

const adapters=new Set()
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
export async function deliver(ctx,id,text,cwd,signal,receipt,files=false){
  const adapter=provider(id)
  if(!adapter)fail('未知成员')
  let acknowledged=false
  const result=await adapter.send(ctx,id,text,cwd,signal,value=>{
    if(typeof value!=='string'||!value.trim())fail('外部成员回执异常')
    receipt(value);acknowledged=true
  },files)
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

registerProvider({
  matches:id=>id==='doubao',
  members(){
    const db=read(process.env.WORKGROUP_DOUBAO_STATUS || fromTools('quota-claim/doubao-work-status.json')),age=Date.now()-Date.parse(db.at)
    return [{id:'doubao',name:'豆包工作',status:existsSync(doubaoExe())&&db.ok===true&&age>=0&&age<26*3600000?'可用':'待复测',capabilities:['文本','文件读写','DeepSeek V4.1 Flash']}]
  },
  async send(_ctx,_id,text,cwd,signal,receipt,files){
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|systemroot|windir|temp|tmp|appdata|localappdata|userprofile|home|homedrive|homepath|programdata|comspec|username|computername|programfiles|pathext)$/i.test(k)))
    const exe=doubaoExe(); if(!exe)fail('豆包待配置')
    const job=promisify(execFile)(exe,['-p','-','--json','--permission-mode',files?'ask_risky':'ask_always','--model','person-deepseek-v4-1-flash-261017','--effort','low'],{cwd,env,signal,windowsHide:true,timeout:180000,maxBuffer:4194304})
    job.child.stdin.on('error',()=>{}).end(text)
    const r=JSON.parse((await job).stdout)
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
