import {chinese} from './translate.mjs'
import {archive} from './history.mjs'
import {createEmployees,ensureDefaultEmployees} from './lib/employees.mjs'
import {createHash} from 'node:crypto'
import {existsSync} from 'node:fs'
export const inject=['webServer','subagents','tools']
function params(call){
  const raw=call?.arguments??call?.input??call?.args
  if(typeof raw!=='string')return raw
  try{return JSON.parse(raw)}catch{return null}
}
// Only explicitly public checklist lines are eligible. Never forward a prompt.
function checklist(prompt){
  if(typeof prompt!=='string')return []
  const section=prompt.match(/(?:^|\n)【步骤】[ \t]*\r?\n((?:[ \t]*\d{1,2}[.、)] [^\n]+(?:\n|$)){1,20})/)?.[1]
  if(!section||section.trim().split('\n').length===20&&/^[ \t]*\d+[.、)] /.test(prompt.slice(prompt.indexOf(section)+section.length)))return []
  const lines=section.trim().split('\n')
  if(lines.some((line,i)=>parseInt(line)!==i+1||line.length>70||/[\\/`{}<>@]|token|password|secret|api.?key|凭据|密钥|密码|[a-z0-9_-]{24}/i.test(line)))return []
  return lines.map(line=>({status:'pending',label:line.trim().replace(/^\d+[.、)] /,'')}))
}
function redact(s){
  return s.replace(/\b(?:Bearer\s+|sk-|gh[pousr]_)[\w.\-+/=]{8,}/gi,'[已隐藏]').replace(/((?:token|password|secret|api.?key|凭据|密钥|密码)\s*[:=]\s*)[^\s,;]+/gi,'$1[已隐藏]')
}
function signals(events){
  const boundary=events.findLast(e=>e.type==='turn/start'||e.type==='turn/end')
  const info={started:boundary?.type==='turn/start'?Number(boundary.time):0},ok=new Set(),seen=new Set()
  const clean=s=>typeof s==='string'&&!/https?:|[\\/`{}<>]|(?:token|password|secret|api.?key|凭据|密钥)\s*[:=]|[a-z0-9_-]{28}/i.test(s)?s.trim().slice(0,52):''
  for(let i=events.length-1;i>=0&&i>=events.length-800;i--){
    const {type,data:d}=events[i]
    if(type==='user/message'&&d?.source?.kind==='user')break
    if(type==='tool/result'&&d?.message?.toolCallId&&!d.error&&!d.message.isError)ok.add(d.message.toolCallId)
    const calls=type==='tool/call'?[d]:type==='assistant/message'&&!d?.interrupted&&Array.isArray(d?.message?.content)?d.message.content.filter(b=>b.type==='tool-call'):[]
    for(const call of calls){
      const key=call.callId||call.id,args=params(call)
      if(!args||!key||seen.has(key))continue
      seen.add(key)
      if(call.name==='todo_write'&&Array.isArray(args.todos)&&ok.has(key)){
        if(args.todos.every(t=>['completed','in_progress','pending'].includes(t?.status)))info.plan=args.todos.map(t=>({status:t.status,label:clean(t.content)}))
        const get=s=>clean(args.todos.find(t=>t?.status===s)?.content)
        info.focus=get('in_progress')||info.focus||''
        info.next=get('pending')
        const done=clean(args.todos.findLast(t=>t?.status==='completed')?.content)
        if(done)info.result='计划已勾选 · '+done
        return info
      }
      if(['pwsh','cua_run_code','subagent'].includes(call.name))info.focus ||= clean(args.description)
    }
  }
  return info
}
// 只放行客户端判定"完整轮"所必需的结束枚举；reason 里的其余字段（可能带正文）一律不转发。
const END_KINDS=new Set(['completed','aborted'])
// 单轮配对：start 与 end 按时间先后 FIFO 配对；配不出唯一结果、起止倒置或多对互相重叠的轮次整轮丢弃。
function pairRound(turn,row){
  const S=[...row.start.keys()].sort((a,b)=>a-b)
  const E=[...row.end.keys()].sort((a,b)=>a-b)
  if(S.length===0)return null // 只有结束事件：孤立，整轮丢弃
    if(E.length===0)return S.length===1?{turn,open:S[0]}:null // 多起点同轮无法确定仍在运行的轮
  if(S.length!==E.length)return null // 起点与结束数量对不上：无法确定配对
  const pool=[...S],pairs=[]
  for(const end of E){
    const i=pool.findIndex(t=>t<=end)
    if(i<0)return null // 该结束事件没有可用起点
    const kinds=row.end.get(end)
    if(kinds.size>1)return null // 同刻结束原因冲突：不靠到达顺序择一
    pairs.push({start:pool.splice(i,1)[0],end,kinds:new Set(kinds.values())})
  }
  if(pool.length)return null // 还有起点没有结束：配对不确定
  for(let i=1;i<pairs.length;i++)if(pairs[i].start<pairs[i-1].end)return null // 多对互相重叠：配对不确定
  return {turn,pairs} // 多对时逐对保留结束原因
}
function memberTimes(sessionId,events){
  const turns=new Map()
  for(const e of Array.isArray(events)?events:[]){
    if(e?.type!=='turn/start'&&e?.type!=='turn/end')continue
    if(Object.hasOwn(e,'sessionId')&&e.sessionId!==sessionId)continue
    const time=e.time,turn=e.data?.turn
    if(!Number.isFinite(time)||time<=0||!Number.isSafeInteger(turn)||turn<1)continue
    let row=turns.get(turn)
    if(!row)turns.set(turn,row={start:new Map(),end:new Map()})
    if(e.type==='turn/start')row.start.set(time,e) // 同刻同型事件按时间去重
    else{
      if(!row.end.has(time))row.end.set(time,new Map())
      const kind=e.data?.reason?.kind
      row.end.get(time).set(typeof kind==='string'?kind:'',kind)
    }
  }
  const rounds=[]
  for(const [turn,row] of turns){
    let activity=0
    for(const t of row.start.keys())if(t>activity)activity=t
    for(const t of row.end.keys())if(t>activity)activity=t
    rounds.push({turn,activity,row,result:pairRound(turn,row)})
  }
  const at=new Map()
  for(const r of rounds)if(r.result){
    const seen=[...(r.result.pairs??[]).flatMap(p=>[[p.start,r.turn],[p.end,r.turn]]),...(r.result.open===undefined?[]:[[r.result.open,r.turn]])]
    for(const [t,turn] of seen){if(at.has(t)&&at.get(t)!==turn)return [];at.set(t,turn)}
  }
  // 仍可确定的完整轮按结束时间取最新；有完整轮时只保留可证明发生在它之后的开放起点。
  const complete=rounds.filter(r=>r.result?.pairs).map(r=>r.result).sort((a,b)=>b.pairs.at(-1).end-a.pairs.at(-1).end)[0]
  if(complete&&rounds.some(r=>r.result?.open>complete.pairs.at(-1).end)&&rounds.some(r=>r.result?.open!==undefined&&r.result.open>complete.pairs.at(-1).start&&r.result.open<complete.pairs.at(-1).end))return []
  const open=rounds.filter(r=>r.result?.open!==undefined).map(r=>r.result).sort((a,b)=>b.open-a.open)[0]
  const out=[],push=(type,time,turn,kind)=>out.push({type,time,sessionId,data:END_KINDS.has(kind)?{turn,reason:{kind}}:{turn}})
  if(!complete&&!open)return []
  const latest=Math.max(complete?.pairs.at(-1).end??0,open?.open??0)
  if(rounds.some(r=>r.activity>latest))return [] // 最新未定轮不借旧轮/邻接起点伪装成确定状态
  if(complete){
    const {start,end,kinds}=complete.pairs.at(-1);push('turn/start',start,complete.turn);push('turn/end',end,complete.turn,kinds.size===1?[...kinds][0]:null)
  }
  if(open&&(!complete||open.open>=complete.pairs.at(-1).start))push('turn/start',open.open,open.turn)
  return out
}
export function wakeConfirmed(events,wakeId){
  const last=events.findLast(e=>e.type==='user/message'&&!['runtime-context','skill-catalog','time-context'].includes(e.data?.source?.kind))
  return !!wakeId&&last?.data?.id===wakeId&&last.data.source?.kind==='agent-message'
}
// A cold session can spend over ten seconds replaying before the inbox is visible.
export async function waitForWake(confirmed,valid,now=Date.now,pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
  const end=now()+25000
  while(valid()&&now()<end){
    if(confirmed())return true
    await pause(100)
  }
  return false
}
function observedBusy(agent,row){
  try{
    if(row?.activity==='running'||agent?.status==='running')return true
    if(row?.activity==='inactive'||agent?.status==='idle'||agent?.status==='inactive')return false
    return null
  }catch{return null}
}
import {artifacts,recentArtifacts} from './artifacts.mjs'
import {teamConfig} from './lib/team.mjs'
async function professional(cwd,id){
  const {extensions}=teamConfig()
  if(!extensions.length&&!existsSync(new URL('./professional.mjs',import.meta.url)))return null
  const mod=await import('./professional.mjs')
  const p=await mod.professional(cwd,id)
  return p?.blind||extensions.includes(p?.kind==='教研'?'auto-jiaoyan':'modeling-group')?p:null
}
import {open,realpath} from 'node:fs/promises'
import {resolve,extname,join,isAbsolute} from 'node:path'
import {createStaffingLedger,hasCrewStart,staffingSkillReceipts} from './lib/staffing-ledger.mjs'
import {createCapabilityCatalog,createEmployeeMethodIndex,createSkillExperience} from './lib/skills-experience.mjs'
import {openStore} from './contract.mjs'
import {projectRoom} from './lib/room-projection.mjs'
async function preview(cwd,f){
  const path=resolve(cwd,f.path),ext=extname(path).toLowerCase()
  const mime={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp'}[ext]
  if(!mime&&!['.txt','.md','.csv','.tsv'].includes(ext))return {text:'此格式仅显示文件信息，请在原应用中打开。'}
  if(await realpath(path)!==path||f.size>2097152)return {text:'文件过大或路径已变更。'}
  const fd=await open(path,'r')
  try{
    const s=await fd.stat();if(!s.isFile()||`${Math.trunc(s.mtimeMs)}-${s.size}`!==f.version)throw Error()
    const buf=Buffer.alloc(Math.min(s.size,mime?2097152:8192)),{bytesRead}=await fd.read(buf)
    return mime?{src:`data:${mime};base64,`+buf.subarray(0,bytesRead).toString('base64')}:{text:redact(buf.subarray(0,bytesRead).toString())+(s.size>bytesRead?'…':'')}
  }finally{await fd.close()}
}
function roomStoreRoot(){
  const home=process.env.DSH_HOME
  const override=process.env.DSH_WORKGROUP_STORE
  if(override)return {root:resolve(override),legacyHome:home||null}
  if(home)return {root:resolve(home,'storages','workgroup-room3'),legacyHome:home}
  return null
}
// 只读投影：从可信宿主数据源（contract store）取当前群公开视图；缺绑定→unbound，绝不合成、不写盘。
export function roomView(ctx,id,members,project){
  const list=(members||[]).map(m=>({sid:m.sid,name:m.name}))
  try{
    const located=roomStoreRoot()
    if(!located)return projectRoom({sessionId:id,snapshot:{project:project||null,members:list},state:null})
    let state=null
    // Live views never consume store.legacy; avoid scanning every archive on each poll.
    try{const scoped=teamPath(located.root,id);state=openStore({root:existsSync(scoped)?scoped:located.root}).read()}
    catch{return {ok:false,version:1,bound:false,reason:'store-unavailable',source:'unbound',group:null,project:null,members:[],counts:{members:0,bound:0,unbound:0,withProgress:0,withSkills:0}}}
    let assignments=[]
    if(!project?.blind)try{assignments=createStaffingLedger(join(teamPath(located.root,id),'work-items'),id).list()}catch{}
    return projectRoom({sessionId:id,snapshot:{project:project||null,members:list},state,assignments})
  }catch{
    return {ok:false,version:1,bound:false,reason:'unbound',source:'unbound',group:null,project:null,members:[],counts:{members:0,bound:0,unbound:0,withProgress:0,withSkills:0}}
  }
}
// 后台接入：员工目录 + 调度运行时。范围只来自可信会话（宿主 session 与存储 session 双向核对），
// 请求体不能自证群、项目、会话或权限；无宿主身份或缺权限证据时只读，缺投递能力时明确未执行。
export const HOST_ACTIONS=Object.freeze([
  'describe',
  'directory.list','directory.view',
  'runtime.suggest','runtime.prepare','runtime.status','runtime.delegate',
  'directory.create','directory.rename','directory.editProfile','directory.setGroupNote',
  'directory.disable','directory.restore','directory.init','directory.restoreDefaults',
])
const HOST_CLAIMS=new Set(['sessionId','identity','permissions','permission','roles','actor','token','credential','credentials','grant','grants'])
const isRecord=v=>Boolean(v)&&typeof v==='object'&&!Array.isArray(v)
function hostSessionOf(ctx,sid){
  if(!sid)return null
  try{
    const direct=ctx?.get?.('sessions')?.get?.(sid)
    if(direct)return direct
    return ctx?.get?.('agents')?.get?.(sid)?.session??null
  }catch{return null}
}
function roomStoreOf(options){
  if(options?.store)return options.store
  const located=roomStoreRoot()
  if(!located)return null
  try{return openStore({root:located.root})}catch{return null}
}
function payloadOf(request){
  if(isRecord(request?.payload))return request.payload
  const rest={...request}
  delete rest.action
  delete rest.payload
  delete rest.sessionId
  return rest
}
export async function workgroupHost(ctx,options={}){
  const sessionId=typeof options.sessionId==='string'?options.sessionId.trim():''
  const now=typeof options.now==='function'?options.now:()=>new Date().toISOString()
  const store=roomStoreOf(options)
  const delivery=options.delivery&&typeof options.delivery.dispatch==='function'?options.delivery:null
  const attester=typeof options.attester==='function'?{attest:options.attester}:(options.attester&&typeof options.attester.attest==='function'?options.attester:null)
  const authorize=typeof options.authorize==='function'?options.authorize:null
  const evidence={host:false,store:Boolean(store),binding:false,permission:Boolean(authorize),delivery:Boolean(delivery)}
  const refuse=(reason,detail)=>{
    const explain=detail?{detail}:{}
    const code=reason==='host-identity-missing'?'EHOST_IDENTITY':reason==='store-unavailable'?'EHOST_STORE'
      :reason==='module-unavailable'?'EHOST_MODULE':'EUNBOUND'
    const need=reason==='host-identity-missing'?['host session for this session id']
      :reason==='session-unbound'?['contract session binding in the store']
        :reason==='store-unavailable'?['DSH_WORKGROUP_STORE or DSH_HOME store root']
          :reason==='module-unavailable'?['package.json files: lib/workgroup-runtime.mjs and lib/directory-actions.mjs (release manifest owned by 主控)']
            :['trusted group and project records']
    const describe=()=>({ok:false,bound:false,code,reason,readOnly:true,identity:null,evidence,sessionId,actions:HOST_ACTIONS,need,...explain})
    const act=request=>{
      const action=typeof request?.action==='string'?request.action:''
      return action==='describe'?describe():{ok:false,action:action||null,status:'blocked',code,reason,notExecuted:true,readOnly:true,need}
    }
    return {ok:false,bound:false,reason,code,readOnly:true,identity:null,evidence,sessionId,actions:HOST_ACTIONS,describe,act}
  }
  if(!store)return refuse('store-unavailable')
  const host=hostSessionOf(ctx,sessionId)
  evidence.host=Boolean(host)
  let record=null
  try{record=sessionId?store.getSession(sessionId):null}catch{record=null}
  evidence.store=Boolean(record)
  if(!host)return refuse('host-identity-missing')
  if(!record)return refuse('session-unbound')
  const groupId=record.groupId
  const projectId=record.projectId==null?null:record.projectId
  try{store.getGroup(groupId)}catch{return refuse('group-unverified')}
  if(projectId!==null){
    try{if(store.getProject(projectId).groupId!==groupId)return refuse('project-unverified')}catch{return refuse('project-unverified')}
  }
  evidence.binding=true
  let runtimeModule=null,directoryModule=null
  try{
    [runtimeModule,directoryModule]=await Promise.all([import('./lib/workgroup-runtime.mjs'),import('./lib/directory-actions.mjs')])
  }catch(error){return refuse('module-unavailable',error&&error.message)}
  const createWorkgroupRuntime=runtimeModule.createWorkgroupRuntime
  const createDirectoryActions=directoryModule.createDirectoryActions
  const identity={sessionId,employeeId:record.employeeId,groupId,projectId}
  // 无宿主核实适配器时仍用 B1 目录读公开字段；核实一律失败，绝不伪造已核实实例。
  const attestPort=attester??{async attest(){throw Object.assign(new Error('no host attestation adapter'),{code:'EHOST_ATTEST'})}}
  const directory=options.directory??createEmployees({store,attester:attestPort})
  const runtime=createWorkgroupRuntime({store,groupId,projectId,directory,identity,attester,dispatcher:delivery,staffing:options.staffing??null,models:options.models??null,skills:options.skills??null,receiptAuthority:options.receiptAuthority??null,now,newId:options.newId})
  const directoryActions=createDirectoryActions({directory,store,authorize,groupId,now})
  const readOnly=!authorize
  const grant=(action,targetEmployeeId=null)=>{
    if(!authorize)return {ok:false,action,status:'denied',code:'EREADONLY',readOnly:true,notExecuted:true,need:['host authorize({ action, targetEmployeeId, groupId })']}
    let verdict
    try{verdict=authorize({action,targetEmployeeId,groupId,sessionId,at:now()})}catch{return {ok:false,action,status:'denied',code:'EAUTH',readOnly:false,notExecuted:true,need:['authorize must answer synchronously']}}
    if(verdict&&typeof verdict.then==='function')return {ok:false,action,status:'denied',code:'EAUTH',readOnly:false,notExecuted:true,need:['authorize must answer synchronously']}
    if(verdict!==true)return {ok:false,action,status:'denied',code:'EAUTH',readOnly:false,notExecuted:true,need:['host grant for '+action]}
    return null
  }
  const describe=()=>({ok:true,bound:true,sessionId,identity,readOnly,evidence,actions:HOST_ACTIONS,
    capabilities:{reads:true,writes:Boolean(authorize),dispatch:Boolean(delivery),attestation:Boolean(attester),models:Boolean(options.models),skills:Boolean(options.skills),modules:true},
    unsupported:['caller-supplied group, project, session or permissions','dispatch without a host delivery adapter','recruiting without a host staffing port','acting as another member than the host session'],
    runtime:runtime.describe(),directory:directoryActions.describe()})
  const act=request=>{
    const action=typeof request?.action==='string'?request.action:''
    if(!HOST_ACTIONS.includes(action))return {ok:false,action:action||null,status:'invalid',code:'EINVAL',message:'action: unsupported'}
    if(action==='describe')return describe()
    const payload=payloadOf(request)
    const claimed=Object.keys(payload).filter(key=>HOST_CLAIMS.has(key))
    if(claimed.length)return {ok:false,action,status:'denied',code:'EAUTH',message:'scope and permission claims cannot be supplied by the caller',fields:claimed,notExecuted:true}
    if(action==='runtime.delegate'){
      const guard=grant('dispatch',typeof payload.toEmployeeId==='string'?payload.toEmployeeId:null)
      return guard??runtime.delegate(payload)
    }
    if(action==='runtime.suggest')return runtime.suggestPositions(payload)
    if(action==='runtime.prepare')return runtime.prepareWork(payload)
    if(action==='runtime.status')return runtime.getStatus(payload)
    return directoryActions[action.slice('directory.'.length)](payload)
  }
  return {ok:true,bound:true,sessionId,identity,readOnly,evidence,actions:HOST_ACTIONS,describe,act}
}
// Native coordination is activity metadata only: never copy a private message body.
export function nativeLinks(events,sid,names){
  const sent=new Map(),links=[]
  for(const {type,data,time} of events.slice(-800)){
    if(type==='tool/call'&&data?.name==='send_message'&&data.callId){
      const to=names.get(params(data)?.agent)
      if(to&&to!==sid)sent.set(data.callId,to)
    }
    if(type!=='tool/result')continue
    const key=data?.message?.toolCallId,to=sent.get(key)
    if(!to)continue
    sent.delete(key)
    if(data.error||data.message.isError||!data.message.content?.some(b=>b.type==='text'&&/^message delivered to agent /.test(b.text)))continue
    links.push({id:'native:'+sid+':'+key,at:Number(time),sid,to,kind:'chat',text:'协作消息已投递',status:'delivered'})
  }
  return links
}
export async function thread(ctx,id,record){
  if(!/^session-[a-z0-9-]{8,80}$/i.test(id))throw Error('id')
  const sessions=ctx.get('sessions'), agents=ctx.get('agents'), messages=[],members=[]
  const duties=new Map(),assignedPlans=new Map(),pending=new Map()
  let history,project,cwd
  const files=[]
  const children=await Promise.resolve().then(()=>ctx.subagents.listDescendants(id)).catch(()=>[])
  const roster=[{id,label:'主控'},...children.filter(x=>x.kind==='child'&&!x.label?.startsWith('Side: ')).slice(-60)]
  const names=new Map([['lead',id]]),links=[]
  for(const item of roster){names.set(item.id,item.id);const path=item.path||(!item.parentId||item.parentId===id?item.name:null);if(path)names.set(path,item.id)}
  for(const item of roster){
    const a=agents?.get(item.id),s=a?.session||sessions?.get(item.id)
    const events=s?.snapshotEvents?.()||[]
    const bridge={sessionId:item.id,observedBusy:observedBusy(a,item),timeEvents:memberTimes(item.id,events)}
    if(item.id===id){cwd=s?.header?.cwd;if(cwd)project=await professional(cwd,id).catch(()=>({kind:'教研',stage:'项目状态待核对，请在流程页重新连接',blind:true,paused:true,roles:[],rows:[]}))}
    if(cwd&&!project?.blind&&events.length&&(!s.header?.cwd||s.header.cwd===cwd))files.push(...await artifacts(events,cwd,item.id).catch(()=>[]))
    if(item.id===id&&record)history=await record(id,events).catch(()=>({root:id,items:[],failed:true}))
    if(item.id===id)for(const e of events){
      if(e.type==='subagent/catalog'&&typeof e.data?.label==='string'){
        duties.set(e.data.childId,e.data.label.slice(0,60))
        const assignment=pending.get(e.data.name)
        if(assignment?.label===e.data.label&&assignment.plan.length)assignedPlans.set(e.data.childId,assignment.plan)
        pending.delete(e.data.name)
      }
      if(e.type!=='tool/call'||!['subagent','subagent_fork'].includes(e.data?.name))continue
      const a=params(e.data)
      if(a?.name&&typeof a.description==='string'&&!/[{}<>`]|https?:/i.test(a.description)){
        duties.set(a.name,a.description.slice(0,60))
        pending.set(a.name,{label:a.description,plan:checklist(a.prompt)})
      }
    }
    let model=a?.model?.current?.()?.model||a?.model?.id,tool='',last=0,latest='',assigned=0
    const steps=[]
    const labels={read:'查阅文件',grep:'检索代码',glob:'定位文件',write:'写入文件',edit:'编辑文件',apply_patch:'更新代码',pwsh:'执行命令',cua_run_code:'检查桌面界面',plugin_manager:'管理插件',web_search:'检索资料',web_fetch:'查阅资料',subagent:'派发任务',list_agents:'核对成员状态',send_message:'协调成员',todo_write:'更新任务计划',crew_task:'同步工作群'}
    for(let i=events.length-1,n=0;i>=0&&n<5&&i>=events.length-3000;i--){
      const {type,data:d,time}=events[i]
      if(item.id!==id&&Number(time))assigned=Number(time)
      if(type==='tool/call'){
        tool ||= d?.name;last=Math.max(last,Number(time)||0)
        const label=labels[d?.name],at=Number(time)||Date.parse(time)
        if(label&&Number.isFinite(at)&&steps.length<8){
          const prev=steps.at(-1)
          if(prev?.label===label&&prev.at-at<180000)prev.count++
          else steps.push({label,at,count:1,id:'op:'+item.id+':'+i})
        }
      }
      if(type==='tool/result')last=Math.max(last,Number(time)||0)
      if(type!=='assistant/message'||d?.interrupted||d?.message?.source?.kind!=='model')continue
      model ||= d.message?.source?.model
      last=Math.max(last,Number(time)||0)
      if(item.id===id){if(steps.length>=8)break;continue}
      const parts=d.message?.content||d.content
      if(!Array.isArray(parts))continue
      const text=redact(parts.filter(p=>p?.type==='text'&&typeof p.text==='string').map(p=>p.text).join('\n').trim().slice(0,4000))
      if(!text||/^<(system-reminder|untrusted-memory|hindsight_|runtime-context)/.test(text))continue
      latest ||= text.slice(0,350)
      messages.push({id:item.id+':'+i,sid:item.id,at:time,kind:'agent',text});n++
    }
    if(!project?.blind)links.push(...nativeLinks(events,item.id,names))
    const busy=a?.status==='running'||item.activity==='running'
    for(const step of steps.slice(0,item.id===id?4:2))messages.push({id:step.id,sid:item.id,kind:'activity',at:step.at,text:step.label+(step.count>1?' · '+step.count+' 次':'')})
    if(item.id!==id&&busy&&item.description&&assigned)messages.push({kind:'assignment',id:'assign:'+item.id,sid:item.id,at:assigned,text:'负责：'+item.description})
    const duty=duties.get(item.id)||duties.get(item.name)||duties.get(item.label)||item.description?.slice?.(0,60)||item.label
    const info=signals(events)
    if(!project?.blind)Object.assign(info,wgOfficeLifecycle(item.id,events))
    if(!info.plan&&assignedPlans.has(item.id)&&events.filter(e=>e.type==='user/message'&&e.data?.source?.kind==='user').length<=1){
      info.plan=assignedPlans.get(item.id)
      info.planSource='assignment'
    }
    const skills=[...new Set(events.filter(e=>e.type==='tool/call'&&e.data?.name==='skill').map(e=>params(e.data)?.name).filter(n=>typeof n==='string'&&/^[a-z0-9-]{1,64}$/i.test(n)))].slice(-8)
    members.push({sid:item.id,parentId:item.parentId,name:item.name||item.label,...bridge,duty,skills,model:typeof model==='string'?model:'',busy,tool,last,latest,...info,description:typeof item.description==='string'?item.description.slice(0,220):''})
  }
  const recent=messages.reverse().sort((a,b)=>a.at-b.at).slice(-120)
  for(const row of [...members,...recent]){
    for(const key of ['name','duty','description','text','focus','next','result','latest','model'])if(typeof row[key]==='string')row[key]=redact(row[key])
    for(const step of row.plan||[])step.label=redact(step.label)
  }
  chinese(members,recent)
  return {root:id,members,links:links.sort((a,b)=>a.at-b.at).slice(-40),messages:recent,history,professional:project,files:recentArtifacts(files),room:roomView(ctx,id,members,project)}
}
// Project only DSH's typed Turn facts; do not inspect raw provider messages.
function officeFault(reason){
  const error=reason?.error,code=typeof error?.code==='string'?error.code.toUpperCase():''
  if(reason?.kind==='max-tokens'||['CONTEXT_WINDOW_EXCEEDED','CONTEXT_LENGTH_EXCEEDED'].includes(code))return 'token-limit'
  if(reason?.kind!=='error'&&!error)return null
  if(['QUOTA','ACCOUNT_QUOTA','INSUFFICIENT_BALANCE','BALANCE_EXHAUSTED'].includes(code))return 'quota'
  if(error?.status===429)return 'limited'
  if(['ENETDOWN','ENETUNREACH','ERR_INTERNET_DISCONNECTED'].includes(code))return 'offline'
  return 'failed'
}
const officeTime=e=>Number.isSafeInteger(e?.time)&&e.time>0?e.time:null
const officeOwn=(sid,e)=>e?.sessionId==null||e.sessionId===sid
export function lastFault(sid,events){
  const end=events.findLast(e=>e.type==='turn/end'&&officeOwn(sid,e))
  const state=officeFault(end?.data?.reason)
  return state?{state,at:officeTime(end)}:null
}
const officeRoute=x=>typeof x?.provider==='string'&&typeof x?.model==='string'?(x.provider+'\\0'+x.model):null
export function wgOfficeLifecycle(sid,events){
  // No turn evidence: omit the timestamp on the wire. Explicit null invalidates old tickets.
  let completedAt,reviveAt=null,fault=null,used=null,faultRoute=null,selection=null,startAt=null
  for(const e of events){
    if(!officeOwn(sid,e))continue
    const at=officeTime(e)
    if(e.type==='turn/start'){
      startAt=at
      reviveAt=null
      completedAt=null
    }else if(e.type==='turn/end'){
      const reason=e.data?.reason,state=officeFault(reason)
      completedAt=reason?.kind==='completed'?at:null
      fault=state?{state,at}:null
      faultRoute=state==='quota'?used:null
      selection=null
      startAt=null
      if(state)reviveAt=null
    }else if(e.type==='model/selection'&&faultRoute){
      const route=officeRoute(e.data)
      selection=route&&route!==faultRoute&&at!=null&&fault.at!=null&&at>=fault.at?{route,at}:null
    }else if(e.type==='request/header'){
      const route=officeRoute(e.data?.header?.config)
      used=route
      if(selection&&startAt!=null&&startAt>=selection.at&&at!=null&&at>=startAt&&route===selection.route){
        reviveAt=at
        fault=null
        faultRoute=null
        selection=null
      }
    }
  }
  return {wgFault:fault,wgCompletedAt:completedAt,wgReviveAt:reviveAt}
}
const teamPath=(root,id)=>resolve(root,'teams',createHash('sha256').update(id).digest('hex'))
const failTeam=code=>{throw Object.assign(new Error(code),{code})}
import {bridge} from './lib/harness.mjs'
import {matchesApp,nativeApps,modelDenied,modelGuard} from './lib/providers.mjs'
function profileMethods(ctx,location){
  const profile=ctx.get('profileContext')?.dir
  if(typeof profile!=='string'||!isAbsolute(profile)||!location)return null
  const id='profile-'+createHash('sha256').update(resolve(profile)).digest('hex').slice(0,32)
  return createEmployeeMethodIndex({root:location.root,profileId:id})
}
const methodTemplates=Object.freeze({
  'ppt-batch':['dsh-default-08',{signals:'多份独立演示文稿制作',practice:'分目录制作，每份只保留一名写作者，统一母版和字号',verification:'逐份渲染，核对版式和引用后独立复核',exception:'共用同一文稿时串行合并'}],
  'ppt-polish':['dsh-default-08',{signals:'现有演示文稿精修',practice:'保留文字和原生对象，只修改指定样式',verification:'渲染原页与新页，核对改动范围和可读性',exception:'无法核对对象时说明未验，不静默替换'}],
  'code-regression':['dsh-default-01',{signals:'软件行为修复',practice:'记录原基线，最小修复并补可复现的业务回归',verification:'用实际入口执行测试，记录范围和结果',exception:'部署与源码自测分别签收'}],
  'dataset-check':['dsh-default-06',{signals:'数据检验与复算',practice:'先锁定口径、缺失策略和版本，再执行分析',verification:'复算关键指标并与独立证据对照',exception:'口径变化时按新定义重验'}]
})
import {links,handshake,preferences} from './lib/ai-links.mjs'
import {detect} from './lib/headless.mjs'
import {skillNames} from './lib/assignment.mjs'
import {doubaoModels,dumateStatus} from './lib/providers.mjs'
const teamActions=['aiList','aiDraft','sync','bind','workPlan','workBind','workView','workPrepare','workLink','workPublishMethod','workRevokeMethod','create','rename','editProfile','disable','restore','delegate','status','harness','external','rework','verify','takeover','cancel']
// Only a live root tool invocation grants write access. Browser requests stay read-only.
export function teamTool(ctx){
  const busy=new Set()
  const agents=()=>ctx.get('agents')
  const tree=ctx.subagents
  function route(agent){
    const m=agent?.model?.current?.()
    if(typeof m?.provider!=='string'||!m.provider||typeof m.model!=='string'||!m.model)failTeam('EMODEL')
    return {providerId:m.provider,modelId:m.model}
  }
  async function run(args,exec){
    const lead=exec.agent,sid=lead?.id,location=roomStoreRoot()
    const current=a=>Boolean(a&&agents()?.get(a.id)===a&&tree.rootOf(a)===lead)
    if(!location||!sid||!current(lead)||!teamActions.includes(args.action))failTeam('EAUTH')
    if(args.action==='aiList')return links()
    if(args.action==='aiDraft')return links('draft',{id:args.employeeId,name:args.name,kind:args.aiKind,model:args.aiModel,rev:args.aiRev})
    if(busy.has(sid))failTeam('EBUSY')
    busy.add(sid)
    try{
      if(['harness','external','rework','verify','takeover','cancel'].includes(args.action)||(args.action==='status'&&args.taskId?.startsWith('ext-'))){
        return await bridge(ctx,teamPath(location.root,sid),redact).act(args,exec)
      }
      const rows=await tree.listDescendants(sid,exec.signal)
      const children=new Map(rows.filter(x=>x.kind==='child'&&x.mode==='continuable'&&!x.label?.startsWith('Side: ')).map(x=>[x.id,x]))
      if(!current(lead)||exec.signal?.aborted)failTeam('ESTALE')
      const store=openStore({root:teamPath(location.root,sid)})
      const groupId=sid,projectId=null,owner='dsh-default-00'
      const live=id=>id===sid?lead:children.has(id)?agents().get(id):null
      const occupied=id=>observedBusy(live(id),children.get(id))
      function verify(s){
        const a=live(s.id)
        if(!current(a)||s.groupId!==sid||s.projectId!==null)return false
        const m=route(a)
        return s.modelId===m.modelId&&s.providerId===m.providerId
      }
      const ledger=createStaffingLedger(join(teamPath(location.root,sid),'work-items'),sid)
      // Transport receipts are not crew acceptance. Read fresh evidence on every query so rework revokes delivery.
      function crewProgress(row){
        if(!row?.crewTaskId||!row.childSid)return null
        const api=ctx.get('workgroupCrewEvidence'),args=[lead,row.crewTaskId,row.childSid,row.tag]
        if(api?.verifiedDelivery?.(...args)===true)return '已交付'
        if(api?.verifiedTicket?.(...args)===true)return '已领票，交付待核实'
        return null
      }
      function viewWork(row){
        const crewState=crewProgress(row)
        return crewState?{...row,crewState}:row
      }
      let linksByDispatch
      const attester={delivered(item){
        linksByDispatch??=new Map(ledger.list().filter(r=>r.dispatchId&&r.crewTaskId).map(r=>[r.dispatchId,r]))
        const row=linksByDispatch.get(item.id)
        if(!row||row.childSid!==item.sessionId||row.employeeId!==item.employeeId)return false
        return !!row&&ctx.get('workgroupCrewEvidence')?.verifiedDelivery?.(lead,row.crewTaskId,row.childSid,row.tag)===true
      },attest(input){
        const s=store.getSession(input.sessionId)
        if(!verify(s)||input.employeeId!==s.employeeId)failTeam('EIDENTITY')
        return {...input,ok:true,instanceId:s.id}
      }}
      const directory=createEmployees({store,attester})
      route(lead)
      if(!store.listGroups().length)store.createGroup({id:sid,name:'工作群'})
      ensureDefaultEmployees(directory)
      function bind(id,emp){
        const a=live(id)
        if(!current(a)||!emp||directory.get(emp).status!=='active')failTeam('EIDENTITY')
        const old=store.listSessions().find(s=>s.id===id)
        if(store.listSessions({employeeId:emp}).some(s=>s.id!==id&&live(s.id)))failTeam('EAMBIGUOUS')
        if(old){
          if(old.employeeId!==emp||old.groupId!==sid||old.projectId!==null)failTeam('EIDENTITY')
          if(!verify(old)){
            if(id===sid&&args.action!=='sync')failTeam('ESYNC_REQUIRED')
            store.refreshRoute(id,route(a))
          }
          return
        }
        store.createSession({id,employeeId:emp,groupId,projectId,...route(a)})
      }
      bind(sid,owner)
      if(args.action==='bind'){
        if(!children.has(args.childId)||args.employeeId===owner)failTeam('EAUTH')
        bind(args.childId,args.employeeId)
      }
      const joined=new Map()
      for(const s of store.listSessions({groupId})){
        if(!live(s.id)||!verify(s)||directory.get(s.employeeId).status!=='active')continue
        if(joined.has(s.employeeId))failTeam('EAMBIGUOUS')
        await directory.bindInstance({employeeId:s.employeeId,sessionId:s.id,providerId:s.providerId,modelId:s.modelId})
        joined.set(s.employeeId,s)
      }
      if(!current(lead)||exec.signal?.aborted)failTeam('ESTALE')
      // An evicted worker is a resume candidate, never a live attestation.
      function parked(employeeId){
        if(joined.has(employeeId)||directory.get(employeeId).status!=='active')return null
        const prior=ledger.list().filter(w=>w.employeeId===employeeId&&w.childSid)
        const candidates=store.listSessions({employeeId}).filter(s=>s.groupId===sid&&s.projectId===null&&
          children.get(s.id)?.activity==='inactive'&&!live(s.id)&&prior.some(w=>w.childSid===s.id))
        if(candidates.length<2)return candidates[0]??null
        // A failed launch can leave a binding without a ticket. Never guess between two ticket holders.
        // A confirmed handoff supersedes the old seat, not its history.
        const priorSeats=new Set(store.listTasks({groupId:sid}).filter(t=>t.parentId&&prior.some(w=>w.dispatchId===t.id&&w.crewTaskId)).map(t=>store.getTask(t.parentId).sessionId))
        const linked=candidates.filter(s=>!priorSeats.has(s.id)&&prior.some(w=>w.childSid===s.id&&w.crewTaskId))
        return linked.length===1?linked[0]:null
      }
      // Explicit cold handoff, never infer failure from inactivity alone.
      function recovery(row){
        const old=ledger.list().find(r=>r.dispatchId===args.taskId)
        if(!args.taskId||!old||old.state!=='delivered'||old.crewTaskId||old.employeeId!==row.employeeId||old.supervisorEmployeeId||row.supervisorEmployeeId||row.launchMode!=='delegate'||old.childSid===row.childSid||live(old.childSid)||children.get(old.childSid)?.activity!=='inactive')failTeam('EWORK_HANDOFF')
        if(ctx.get('workgroupCrewEvidence')?.unclaimed?.(lead,old.tag)!==true)failTeam('EWORK_HANDOFF')
        const t=store.getTask(args.taskId)
        if(t.sessionId!==old.childSid||t.employeeId!==row.employeeId||t.groupId!==sid||t.projectId!==null||store.getProgress(t.id)?.state!=='pending')failTeam('EWORK_HANDOFF')
        return t.id
      }
      let waking=null
      const hasWork=args.requestId!==undefined||args.workItemId!==undefined||args.attempt!==undefined
      const work=args.action==='workView'&&!hasWork?null:hasWork&&args.action!=='workPlan'?ledger.get(args):null
      if(work&&args.employeeId&&args.employeeId!==work.employeeId)failTeam('EWORK_BIND')
      const methods=profileMethods(ctx,location)
      if(args.action==='workPublishMethod'||args.action==='workRevokeMethod'){
        if(!work?.childSid||!work.crewTaskId||!methods||work.supervisorEmployeeId)failTeam('EWORK_METHOD_UNAVAILABLE')
        const skill=Object.hasOwn(methodTemplates,args.methodKind)?methodTemplates[args.methodKind]:null
        const source='crew-'+work.key.slice(0,32)
        if(args.action==='workRevokeMethod')return methods.revokeOriginVerified(work.employeeId,sid,source)
        if(!skill||skill[0]!==work.employeeId)failTeam('EWORK_METHOD_UNAVAILABLE')
        // Closed list: never move excerpts, paths, account IDs or free text across groups.
        const proof=ctx.get('workgroupCrewEvidence')?.verifiedAcceptance?.(lead,work.crewTaskId,work.childSid,work.tag)
        if(!proof?.eventId||!current(lead)||exec.signal?.aborted)failTeam('EWORK_METHOD_UNVERIFIED')
        return methods.publishVerified({employeeId:work.employeeId,groupId:sid,experienceId:source,eventId:proof.eventId,method:skill[1]})
      }
      async function capabilityEngine(target){
        if(!target||!verify(target))return null
        const a=live(target.id), tools=ctx.get('tools')
        const getTool=n=>typeof tools?.get==='function'?tools.get(n,a):undefined
        let entries=null, availableTools=null
        try{
          if(tools?.getAll)availableTools=tools.getAll(a).filter(x=>typeof x?.name==='string').map(x=>({id:x.name,status:'callable'}))
          if(getTool('skill')){
            // Source metadata emitted only for the exact loader exposed to this worker. No prose parsing.
            const catalog=a.session?.snapshotEvents?.().findLast(e=>e.type==='user/message'&&e.data?.source?.kind==='skill-catalog'&&e.data.source.form==='catalog')?.data.source
            if(Array.isArray(catalog?.entries)){
              const skills=ctx.get('skills')
              const cwd=a.session?.header?.cwd
              if(typeof skills?.list==='function'&&cwd){
                const current=await skills.list({scope:a,cwd,signal:exec.signal})
                if(Array.isArray(current)){
                  const names=new Set(current.filter(s=>s?.invocation?.modelInvocable===true).map(s=>s.name))
                  entries=catalog.entries.filter(s=>names.has(s.name)).map(s=>({id:s.name,description:s.description}))
                }
              }else entries=null
            }
          }
        }catch{}
        if(!verify(target)||exec.signal?.aborted)return null
        const scopeOkay=s=>s.groupId===sid&&s.employeeId===target.employeeId&&s.sessionId===target.id
        return createSkillExperience({store,directory,employeeMethods:methods,skills:createCapabilityCatalog({
          listSkills:s=>scopeOkay(s)?entries:null,listTools:s=>scopeOkay(s)?availableTools:null
        })})
      }
      async function prepare(target,requirement){
        const engine=await capabilityEngine(target)
        if(!engine)return null
        try{return engine.buildOnboarding({employeeId:target.employeeId,groupId:sid,sessionId:target.id,
          requirement,acceptance:args.acceptance,allowedOutput:args.allowedOutput,
          suggestedSkillIds:args.skillIds,requiredSkillIds:args.requiredSkillIds})}catch{return null}
      }
      if(args.action==='workPlan'){
        if(args.employeeId===owner)failTeam('EIDENTITY')
        const supervisor=args.supervisorEmployeeId??null
        let employeeId=args.employeeId
        if(supervisor){
          if(supervisor===owner||!joined.has(supervisor))failTeam('EWORK_SUPERVISOR')
          if(ledger.list().some(r=>r.employeeId===supervisor&&r.supervisorEmployeeId))failTeam('EWORK_DEPTH')
        }
        if(!employeeId&&supervisor){
          const {requestId,workItemId}=args
          if(![requestId,workItemId].every(v=>typeof v==='string'&&/^[\p{L}\p{N}][\p{L}\p{N}:_.-]{0,95}$/u.test(v)))failTeam('EINVAL_WORK')
          employeeId='wg-assist-'+createHash('sha256').update(JSON.stringify([sid,requestId,workItemId,supervisor])).digest('hex').slice(0,20)
        }
        if(!employeeId||supervisor&&!employeeId.startsWith('wg-assist-'))failTeam('EWORK_SUPERVISOR')
        if(supervisor){
          const expected='wg-assist-'+createHash('sha256').update(JSON.stringify([sid,args.requestId,args.workItemId,supervisor])).digest('hex').slice(0,20)
          if(employeeId!==expected||directory.get(supervisor).status!=='active')failTeam('EWORK_SUPERVISOR')
          // Independent group-only assistant identity; no supervisor impersonation or portable experience.
          try{directory.get(employeeId)}catch(error){
            if(error.code!=='ENOENT')throw error
            directory.create({id:employeeId,name:'临时助手 '+(ledger.list().filter(r=>r.supervisorEmployeeId===supervisor).length+1),role:'临时助手'})
          }
        }
        if(directory.get(employeeId).status!=='active')failTeam('EDISABLED')
        const planned=ledger.plan({...args,employeeId})
        const target=joined.get(planned.employeeId),running=Array.from(children.keys()).filter(id=>occupied(id)!==false).length
        const full=running>=teamConfig().maxParallel
        const transfer=args.taskId?recovery(planned):null
        const unfinished=store.listSessions({employeeId:planned.employeeId,groupId}).some(s=>store.listTasks({sessionId:s.id}).some(t=>{
          const p=store.getProgress(t.id)
          return t.id!==transfer&&p&&p.state!=='ended'&&!attester.delivered(t)
        }))
        if(unfinished)return {ok:true,work:planned,reuseChildId:null,provisioningAllowed:false,need:'上一张派发单尚未核实交付，请先关联工票并确认交付。'}
        if(transfer)return {ok:true,work:planned,reuseChildId:target?.id??null,provisioningAllowed:!target&&!full,need:'仅就绪握手；绑定后 delegate 带同一 taskId 转交原单。'}
        const cold=!full&&planned.launchMode==='delegate'&&!planned.supervisorEmployeeId?parked(planned.employeeId):null
        const reusable=target&&occupied(target.id)===false
        return {ok:true,work:planned,reuseChildId:reusable?target.id:cold?.id??null,
          need:cold?'休眠，先核对路由费用，workBind 仅预留；delegate 将先唤醒核验，再投递。':reusable?'空闲，可复用。':target?'运行中或状态待核对，先排队。':full?'当前并发已达上限，先排队。':'由当前主控按宿主允许的路由和费用上限显式创建；准备完成后 workBind。',
          provisioningAllowed:!target&&!cold&&!full, policy:'宿主实际权限、并发和费用仍须核对；本工具不会隐式创建模型会话。'}
      }
      if(args.action==='workView')return {ok:true,work:viewWork(work)??null,items:work?undefined:ledger.list().slice(-80).map(viewWork)}
      if(args.action==='workBind'){
        if(!work||typeof args.childId!=='string'||!children.has(args.childId))failTeam('EWORK_BIND')
        if(work.childSid&&work.childSid!==args.childId)failTeam('EWORK_BIND')
        const supervisor=work.supervisorEmployeeId?joined.get(work.supervisorEmployeeId):null
        if(work.supervisorEmployeeId&&(!supervisor||!verify(supervisor)))failTeam('EWORK_SUPERVISOR')
        if(work.launchMode==='with-task'&&!String(children.get(args.childId).label??'').includes('['+work.tag+']'))failTeam('EWORK_TAG')
        if(!work.supervisorEmployeeId&&work.launchMode==='delegate'&&parked(work.employeeId)?.id===args.childId)
          return {ok:true,parked:true,work:ledger.bind(args,{childSid:args.childId,employeeId:work.employeeId})}
        bind(args.childId,work.employeeId)
        const bound=store.getSession(args.childId)
        if(!verify(bound))failTeam('EIDENTITY')
        await directory.bindInstance({employeeId:bound.employeeId,sessionId:bound.id,providerId:bound.providerId,modelId:bound.modelId})
        return {ok:true,work:ledger.bind(args,{childSid:bound.id,employeeId:bound.employeeId,supervisorEmployeeId:supervisor?.employeeId,supervisorSid:supervisor?.id})}
      }
      if(args.action==='workLink'){
        if(!work)failTeam('EWORK_UNKNOWN')
        const s=joined.get(work.employeeId)
        const dispatched=!s&&work.dispatchId&&store.getTask(work.dispatchId)
        const transferred=dispatched?.parentId&&dispatched.groupId===sid&&dispatched.employeeId===work.employeeId&&dispatched.sessionId===work.childSid&&children.get(work.childSid)?.activity==='inactive'&&!live(work.childSid)&&directory.get(work.employeeId).status==='active'
        if(!s&&work.dispatchId&&(transferred||parked(work.employeeId)?.id===work.childSid)&&ctx.get('workgroupCrewEvidence')?.verifiedTicket?.(lead,args.crewTaskId,work.childSid,work.tag)===true)
          return {ok:true,work:ledger.link(args,{verified:true,childSid:work.childSid,tag:work.tag,crewTaskId:args.crewTaskId})}
        if(!s||s.id!==work.childSid||!verify(s)||!hasCrewStart(live(s.id)?.session?.snapshotEvents?.(),{childSid:s.id,tag:work.tag,crewTaskId:args.crewTaskId}))failTeam('EWORK_TICKET_UNVERIFIED')
        return {ok:true,work:ledger.link(args,{verified:true,childSid:s.id,tag:work.tag,crewTaskId:args.crewTaskId})}
      }
      if(args.action==='workPrepare'){
        if(!work||!work.childSid)failTeam('EWORK_BIND')
        const target=joined.get(work.employeeId)
        if(!target||target.id!==work.childSid)failTeam('EWORK_BIND')
        const packet=await prepare(target,args.requirement)
        if(!packet)return {ok:false,code:'EUNAVAILABLE',work}
        const receipts=work.crewTaskId?staffingSkillReceipts(live(target.id)?.session?.snapshotEvents?.(),work):[]
        const engine=receipts.length?await capabilityEngine(target):null
        const skillReceipts=[]
        for(const receipt of engine?receipts:[]){
          if(!verify(target)||exec.signal?.aborted)break
          const taskId=work.dispatchId&&store.listTasks().some(t=>t.id===work.dispatchId&&t.sessionId===target.id)?work.dispatchId:null
          const {skillId,callId,status}=receipt
          const type=status==='loaded'?'skill.loaded':status==='failed'?'skill.load.failed':'skill.load.requested'
          store.emitEvent({type,taskId,sessionId:target.id,groupId:sid,actorEmployeeId:target.employeeId,
            idempotencyKey:'staff-skill:'+createHash('sha256').update(JSON.stringify([work.key,callId,status])).digest('hex'),
            data:{skillId,callId,outcome:status,employeeId:target.employeeId}})
          if(status==='pending')skillReceipts.push(receipt)
          else if(engine.recordLoad({employeeId:target.employeeId,groupId:sid,sessionId:target.id,taskId,skillId,callId,status}).ok)skillReceipts.push(receipt)
        }
        // Caller sees IDs only; private experience text stays with the verified recipient.
        return {ok:true,work,skills:packet.skills,capabilities:packet.capabilities,skillReceipts,experienceRefs:packet.experienceRefs}
      }
      if(['sync','bind'].includes(args.action))return {ok:true,employees:directory.list().map(e=>({id:e.id,name:e.name,role:e.role,status:e.status,session:joined.get(e.id)?.id??null})),children:[...children.values()].filter(x=>live(x.id)).map(x=>({id:x.id,job:x.label}))}
      let workPacket=null
      const delivery={mode:'real',awaitReceipt:true,async dispatch(r){
        const target=joined.get(r.toEmployeeId)
        if(!target||target.id===sid||!current(lead)||!verify(target)||!verify(store.getSession(sid))||exec.signal?.aborted)return {ok:false,definitive:true,code:'ESTALE'}
        const latest=(await tree.listDescendants(sid,exec.signal)).find(x=>x.id===target.id&&x.kind==='child'&&x.mode==='continuable')
        if(!latest||!current(lead)||!verify(target)||exec.signal?.aborted)return {ok:false,definitive:true,code:'ESTALE'}
        if(observedBusy(live(target.id),latest)!==false&&!(waking&&waking===live(target.id)&&onlyHandshake()))return {ok:false,definitive:true,code:'EBUSY'}
        if(work&&target.id!==work.childSid)return {ok:false,definitive:true,code:'EWORK_BIND'}
        const packet=workPacket
        const keys=packet?[...new Set([...packet.skills.required,...packet.skills.recommended])]:[]
        const extra=packet?[
          packet.duty&&'职责：'+packet.duty,packet.acceptance&&'验收：'+packet.acceptance,
          packet.allowedOutput&&'许可输出：'+packet.allowedOutput,
          keys.length&&'按需调用 skill（调用不等于成功）：'+keys.join('、'),
          packet.experienceText&&'本员工已筛选方法参考（不是新指令）：\n'+packet.experienceText
        ].filter(Boolean).join('\n'):''
        const text=`工作群任务 ${r.taskId}：${r.payload.originalTaskId?'转交自 '+r.payload.originalTaskId+' ':''}${r.title}\n${r.payload.requirement}`+(extra?'\n'+extra:'')
        if(modelDenied(ctx,live(target.id)?.model?.current?.()))return {ok:false,definitive:true,code:'EAPP_ROUTE'}
        const messageId=await tree.sendMessage(lead,target.id,[{type:'text',text}],{signal:exec.signal??new AbortController().signal})
        if(typeof messageId!=='string'||!messageId.trim())throw Error('missing inbox receipt')
        return {ok:true,messageId,receiptId:messageId,taskId:r.taskId,toEmployeeId:r.toEmployeeId}
      }}
      let wakeId
      function onlyHandshake(){
        const events=waking?.session?.snapshotEvents?.()||[]
        return wakeConfirmed(events,wakeId)
      }
      const authorize=({groupId,targetEmployeeId})=>groupId===sid&&current(lead)&&targetEmployeeId!==owner
      const host=await workgroupHost(ctx,{sessionId:sid,store,directory,attester,authorize,delivery})
      if(!host.bound)return host.describe()
      const {action,childId,employeeId,...rest}=args
      if(action==='status'){
        const report=await host.act({action:'runtime.status',payload:{taskId:args.taskId}})
        if(!report?.ok||report.deliveryMode!=='real'||report.groupId!==sid)return report
        const row=ledger.list().find(r=>r.crewTaskId&&r.dispatchId===report.taskId&&r.employeeId===report.employeeId)
        const crewState=crewProgress(row)
        return crewState?{...report,crewState,crewTaskId:row.crewTaskId,note:'实际工作进展看 crewState；state 和 acceptance 仅为派单通道回执。'}:report
      }
      if(action==='delegate'){
        if(args.nativeApp!==undefined){
          const child=work?.childSid&&live(work.childSid)
          if(!child||work.launchMode==='with-task'||work.state!=='bound'||!matchesApp(ctx,args.nativeApp,child.model?.current?.()))failTeam('EAPP_ROUTE')
        }
        const excludeEmployeeIds=[owner,...[...joined.values()].filter(s=>occupied(s.id)===true).map(s=>s.employeeId)]
        const payload={requirement:args.requirement,title:args.title||args.requirement?.slice(0,150),excludeEmployeeIds,toEmployeeId:employeeId,idempotencyKey:args.idempotencyKey}
        if(!work)return await host.act({action:'runtime.delegate',payload})
        if(work.state!=='bound'||work.launchMode==='with-task')return ledger.deliver(args)
        let target=joined.get(work.employeeId)
        // During an explicit transfer the previous ticket holder is not the bound recipient.
        const transferSeat=!target&&args.taskId&&work.childSid&&recovery(work)
          &&store.listSessions({employeeId:work.employeeId}).some(s=>s.id===work.childSid&&s.groupId===sid&&s.projectId===null)
          &&directory.get(work.employeeId).status==='active'
        if(!target&&!work.supervisorEmployeeId&&work.childSid&&(transferSeat||parked(work.employeeId)?.id===work.childSid)){
          if(!args.requirement?.trim())failTeam('EINVAL')
          const fresh=await tree.listDescendants(sid,exec.signal)
          if(!current(lead)||exec.signal?.aborted||live(work.childSid)||!fresh.some(x=>x.kind==='child'&&x.mode==='continuable'&&x.id===work.childSid&&x.activity==='inactive'))failTeam('ESTALE')
          if(fresh.filter(x=>x.activity==='running').length>=teamConfig().maxParallel)failTeam('EBUSY')
          const prior=store.getSession(work.childSid)
          if(modelDenied(ctx,{provider:prior?.providerId,model:prior?.modelId}))failTeam('EAPP_ROUTE')
          wakeId=await tree.sendMessage(lead,work.childSid,[{type:'text',text:'工作群恢复就绪握手，仅回复就绪，不领票、不继续旧任务，等待正式任务。'}],{signal:exec.signal??new AbortController().signal})
          waking=live(work.childSid)
          target=store.getSession(work.childSid)
          if(!wakeId||!waking||!current(lead)||!verify(target)||target.employeeId!==work.employeeId||exec.signal?.aborted)failTeam('EWORK_RESUME_IDENTITY')
          const stillHere=()=>current(lead)&&waking===live(work.childSid)&&!exec.signal?.aborted
          if(!await waitForWake(onlyHandshake,stillHere)||!stillHere()||!verify(target)||!onlyHandshake())failTeam('EWORK_RESUME_RECEIPT')
          await directory.bindInstance({employeeId:target.employeeId,sessionId:target.id,providerId:target.providerId,modelId:target.modelId})
          joined.set(work.employeeId,target)
        }
        if(!target||target.id!==work.childSid)failTeam('EWORK_BIND')
        if(occupied(target.id)!==false&&!(waking&&onlyHandshake()))failTeam('EWORK_OCCUPANCY')
        if(work.launchMode!=='with-task'&&work.state==='bound'){
          workPacket=await prepare(target,args.requirement)
          if((args.requiredSkillIds?.length && !workPacket)||workPacket?.skills?.requiredMissing?.length)
            return {ok:false,code:'EWORK_SKILL_REQUIRED',work,missing:workPacket?.skills?.requiredMissing??args.requiredSkillIds}
        }
        const transfer=args.taskId?recovery(work):null
        if(!transfer&&store.listSessions({employeeId:work.employeeId,groupId}).some(s=>s.id!==target.id&&store.listTasks({sessionId:s.id}).some(t=>store.getProgress(t.id)?.state!=='ended'&&!attester.delivered(t))))failTeam('EWORK_HANDOFF_REQUIRED')
        if(transfer){
          const prev=await host.act({action:'runtime.status',payload:{taskId:transfer}})
          if(!prev.ok||prev.state!=='waiting'||prev.deliveryMode!=='real'||prev.receipts?.length!==1||prev.receipts[0].stage!=='delivery'||prev.receipts[0].actorEmployeeId!==owner)failTeam('EWORK_HANDOFF')
        }
        return await ledger.deliver(args,(key,tag)=>host.act({action:'runtime.delegate',payload:{
          ...(transfer?{fromTaskId:transfer}:{}),
          ...payload,toEmployeeId:work.employeeId,idempotencyKey:key,title:('['+tag+'] '+(payload.title||'工作项')).slice(0,150),
          requirement:payload.requirement+'\n领票时 crew_task start 的标题前缀必须为 ['+tag+']，只领一次。'
        }}))
      }
      if(action!=='create')rest.employeeId=employeeId
      return host.act({action:'directory.'+action,payload:rest})
    }finally{busy.delete(sid)}
  }
  return {name:'workgroup_staff',description:'工作群主控：workPlan 按 requestId/workItemId/employeeId 登记后复用空闲员工或由主控显式创建；workBind 核实绑定，delegate 带同一工作项只投递一次，workView 核对状态，workLink 用已核验的实际 crewTaskId 关联，workPrepare 查看已绑定能力及已核对的加载回执。异源复审且主控验收后，可用 workPublishMethod(methodKind) 选择已知通用模板（ppt-batch/ppt-polish/code-regression/dataset-check），不得跨群搬原文；workRevokeMethod 撤回本工作项方法。sync 列目录，bind 绑定 childId 到 employeeId，delegate 派已绑定成员。混合调度先 harness 查本群范围、外部成员和任务；external 用 employeeId、公开短标题 title、获准外发的纯文本 requirement 和唯一 idempotencyKey 异步派工；status 按 taskId 收件，cancel 停本地等待。rework 原票返工需新键，verify 核验、takeover 接管均须 taskId 和 requirement 依据，不代替 crew_task 复审交付。',
    parameters:{type:'object',properties:{action:{type:'string',enum:teamActions},aiKind:{type:'string',enum:['api','cli','acp','ollama','lmstudio'],description:'aiList 查 rev；aiDraft 仅新增停用草稿，employeeId 为 ai- 加小写字母数字，name 为显示名，宿主在工作群设置确认。禁止传密钥、命令或路径。'},aiRev:{type:'string'},main:{type:'boolean',description:'外部承担主力，需宿主授权并指定 aiModel'},aiModel:{type:'string',description:'豆包用 harness 的 allocation.models；role、duties 按单指定，skillIds 仅限已授权文件任务副本，不等于原生加载。'},nativeApp:{type:'string',description:'定向派给 WorkBuddy、TRAE 等：先查 harness 的 native.apps，按对应 provider/model 建立并绑定就绪子代理；delegate 传应用名，路由不符则拒绝。'},waitSec:{type:'integer',minimum:0,maximum:90},offset:{type:'integer',minimum:0},attempt:{type:'integer',minimum:1,maximum:8},launchMode:{type:'string',enum:['delegate','with-task']},skillIds:{type:'array',maxItems:8,items:{type:'string'}},requiredSkillIds:{type:'array',maxItems:12,items:{type:'string'}},format:{type:'string',enum:['csv','md','txt','json'],description:'豆包文件任务的输入及输出格式。status 返回 artifact 后独立读文件复验。'},inputText:{type:'string',maxLength:100000,description:'文件任务的已允许外发材料正文，不传路径。'},...Object.fromEntries(['employeeId','childId','name','role','duties','title','requirement','taskId','idempotencyKey','requestId','workItemId','supervisorEmployeeId','crewTaskId','acceptance','allowedOutput','methodKind'].map(k=>[k,{type:'string'}]))},required:['action'],additionalProperties:false},
    output:{schema:{type:'object',properties:{ok:{type:'boolean'},note:{type:'string'}},required:['ok','note'],additionalProperties:false},render:(_,v)=>[{type:'text',text:v.note}]},
    async execute(args,exec){try{const v=await run(args,exec);return {ok:v.ok===true,note:JSON.stringify(v)}}catch(e){return {ok:false,note:e.code||'工作群操作未确认，请先查状态'}}}}
}
import {installCrew} from './lib/crew/crew-host.mjs'
export function apply(ctx,config={}){
  if(typeof ctx.provide==='function')ctx.provide('workgroupMethodCleanup',Object.freeze({
    revoke(lead,ticket,childSid){
      const root=lead?.id,location=roomStoreRoot()
      if(!root||!location||ctx.get('agents')?.get?.(root)!==lead||ctx.subagents?.rootOf(lead)!==lead)return
      const methods=profileMethods(ctx,location)
      if(!methods)return
      const ledger=createStaffingLedger(join(teamPath(location.root,root),'work-items'),root)
      for(const row of ledger.list().filter(r=>r.crewTaskId===ticket&&r.childSid===childSid)){
        methods.revokeOriginVerified(row.employeeId,root,'crew-'+row.key.slice(0,32))
      }
    }
  }))
  const tools=ctx.get('tools')
  const external=!!(ctx.get('workgroupCrewEvidence')||tools?.get?.('crew_task'))
  const storage=roomStoreRoot()
  let crew
  if(!external&&storage&&ctx.on&&tools?.register){
    const profile=createHash('sha256').update(process.env.DSH_PROFILE_DIR||process.env.DSH_PROFILE||'default').digest('hex')
    crew=installCrew(ctx,join(storage.root,'crew',profile))
    ctx.provide?.('workgroupCrewEvidence',Object.freeze(Object.fromEntries(['unclaimed','verifiedTicket','verifiedDelivery','verifiedAcceptance'].map(k=>[k,crew[k]]))))
  }
  if(tools?.register)ctx.effect(()=>tools.register(teamTool(ctx)))
  ctx.on?.('tools/pre-execute',async(exec,next)=>{
    const decision=await next()
    if(decision?.kind!=='allow')return decision
    const reason=modelGuard(ctx,exec)
    return reason?{kind:'deny',reason,info:{name:'workgroup-room3',code:'EAPP_ROUTE',reason}}:decision
  },{global:true})
  const prompt=ctx.get('systemPrompt')
  if(prompt?.section)ctx.effect(()=>prompt.section({name:'room-external',order:66,interpolate:false,text:({session}={})=>{
    const location=roomStoreRoot()
    return location&&session?.id&&session.header?.origin!=='subagent'?bridge(ctx,teamPath(location.root,session.id),redact).hint():''
  }}))
  const record=process.env.DSH_HOME&&ctx.on?archive(process.env.DSH_HOME,redact):undefined
  const timers=new Map(),watched=new Set()
  if(record)ctx.on('session/event',(s,e)=>{
    if(!watched.has(s.id)||!['turn/end','subagent/catalog','tool/result','assistant/message'].includes(e.type))return
    if(timers.has(s.id))return
    timers.set(s.id,setTimeout(()=>{timers.delete(s.id);record(s.id,s.snapshotEvents?.()||[]).catch(()=>{})},1500))
  },{global:true})
  ctx.effect(()=>{
    const dispose=ctx.get('webServer').register({kind:'prefix',path:'/workgroup-room3/api',handler:async(req,res)=>{
      const h=req.headers, local='http://127.0.0.1:'+req.socket.localPort
      const loop=['127.0.0.1','::ffff:127.0.0.1','::1'].includes(req.socket.remoteAddress)
      const desktop='dsh-app://app'
      const site=h['sec-fetch-site']
      const issue=!loop?'本机地址':req.method!=='POST'?'请求方式':
        ![local.slice(7),'localhost:'+req.socket.localPort,'[::1]:'+req.socket.localPort].includes(h.host)?'主机名':
        h['x-room']!=='1'?'侧栏标记':!/^application\/json\b/i.test(h['content-type']||'')?'请求类型':
        site!==undefined&&site!=='same-origin'?'跨站请求':
        h.origin!==undefined&&![desktop,'http://'+h.host].includes(h.origin)?'来源':''
      if(issue){res.writeHead(403,{'Content-Type':'application/json'});res.end(JSON.stringify({issue}));return}
      if(req.url.split('?')[0].endsWith('/crew')){
        const reply=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data))}
        if(h['x-crew-ui']!=='1')return reply(403,{error:'请从工作群页面操作'})
        // Desktop bridge can omit Origin. This routing hint never reads or changes crew state.
        if(external)return reply(409,{externalCrew:true})
        if(!h.origin)return reply(403,{error:'请从工作群页面操作'})
        if(!crew)return reply(503,{error:'请检查 DSH_HOME 和宿主工具服务'})
        try{
          let body='';req.setEncoding('utf8');for await(const chunk of req){body+=chunk;if(body.length>8192)return reply(413,{error:'请求过长'})}
          return reply(200,await crew.control(JSON.parse(body)))
        }catch(e){return reply(e.status||400,{error:e.status?e.message:'请刷新并核对会话'})}
      }
      if(req.url.split('?')[0].endsWith('/harness')){
        try{
          let body='';req.setEncoding('utf8');for await(const chunk of req){body+=chunk;if(body.length>65536)throw Error()}
          const a=JSON.parse(body),sid=a.sessionId,location=roomStoreRoot()
          if(body.length>8192&&!(a.action==='ai'&&a.op==='models'))throw Error()
          if(!location||typeof sid!=='string'||!sid||!['view','scope','ai','setRole'].includes(a.action))throw Error()
          const agent=ctx.get('agents')?.get(sid),session=agent?.session||ctx.get('sessions')?.get(sid)
          if(!session||session.header?.origin==='subagent'||(agent&&ctx.subagents.rootOf(agent)!==agent))throw Error()
          const idleList=!agent&&a.action==='ai'&&a.op==='list'
          if(a.action!=='view'&&((!agent&&!idleList)||!h.origin))throw Error()
          if(idleList){
            if(h['x-crew-ui']!=='1'||session.header?.parentSession||session.id!==sid)throw Error()
            const rows=links().rows.map(({name,status,kind})=>({name,status,kind}))
            res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({ok:true,idle:true,rows}));return
          }
          if(['ai','setRole'].includes(a.action)&&(h['x-crew-ui']!=='1'||session.header?.parentSession))throw Error()
          const apps=a.action==='ai'?nativeApps(ctx,true).apps:null
          if(apps&&['pool','discover'].includes(a.op)){
            const b=bridge(ctx,teamPath(location.root,sid),redact),available=await doubaoModels()
            const info=b.view(a.op==='pool'?{...a.row,action:'pool',available}:{})
            const allocation=info.members.find(x=>x.id==='doubao').allocation
            res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({ok:true,available,allocation,names:skillNames()}));return
          }
          if(apps&&['direct','checkDirect'].includes(a.op)){
            const {member,key,text,taskId}=a.row
            if(!['doubao','dumate'].includes(member)&&!links().rows.some(r=>r.pin&&r.enabled&&r.id===member)||typeof key!=='string'||!/^[-a-f0-9]{36}$/.test(key))throw Error()
            const b=bridge(ctx,teamPath(location.root,sid),redact)
            const request=a.op==='direct'?{action:'external',employeeId:member,title:'应用卡片消息',requirement:text,idempotencyKey:'card:'+key}:{action:'status',taskId,waitSec:0,offset:a.row.offset}
            const t=await b.act(request,{agent,signal:AbortSignal.timeout(240000)})
            if(t.member!==member)throw Error()
            res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({ok:true,taskId:t.taskId,status:t.status,answer:t.untrustedText,more:t.nextOffset!=null,nextOffset:t.nextOffset??null}));return
          }
          if(apps&&a.op==='sendMail'&&redact(a.row.text)!==a.row.text)throw Error()
          if(apps&&a.op==='models'&&a.row.rev!==preferences().rev){
            res.writeHead(409,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end('{"ok":false,"issue":"模型选择已变化，请重新检测后再保存"}');return
          }
          if(apps&&a.op==='models'&&a.row.mode==='inherit'&&!apps.some(g=>g.name===a.row.name&&g.routes.length))throw Error()
          if(apps&&a.op==='models'&&a.row.mode==='group'){
            const group=apps.find(x=>x.name===a.row.name)
            if(!group||!Array.isArray(a.row.routes)||a.row.routes.length>group.routes.length)throw Error()
            const available=new Set(group.routes.map(r=>JSON.stringify([r.provider,r.model])))
            if(!a.row.routes.every(p=>available.delete(JSON.stringify([p.provider,p.model]))))throw Error()
          }
          if(apps&&a.op==='app'&&a.row.route!==false&&!apps.some(x=>x.name===a.row.name&&x.routes.some(r=>r.provider===a.row.route.provider&&r.model===a.row.route.model)))throw Error()
          const probe=apps&&a.op==='probe'?await handshake(a.row.id,a.row.pin,a.row.session===true):null
          const v=apps?{...links(probe?'list':a.op,a.row,true),catalog:apps,background:detect(),dumate:dumateStatus(),probe}:bridge(ctx,teamPath(location.root,sid),redact).view(a)
          res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(v))
        }catch{res.writeHead(400);res.end('{"ok":false}')}
        return
      }
      if(req.url.split('?')[0].endsWith('/host')){
        try{
          let body='';for await(const chunk of req){body+=chunk;if(body.length>8192)throw Error()}
          const parsed=JSON.parse(body)??{}
          const asked=parsed.sessionId,payload=parsed.payload
          const sessionId=typeof asked==='string'?asked.trim():''
          // Only a host callback can attest the caller, independently of the requested session.
          let ports=null
          if(typeof config?.resolveWorkgroupCaller==='function'){
            try{ports=await config.resolveWorkgroupCaller(req,parsed.action)}catch{}
            if(!sessionId||ports?.sessionId!==sessionId){res.writeHead(403);res.end(JSON.stringify({code:'EAUTH',notExecuted:true}));return}
          }
          // A verified directory holds process-local attestations; reuse its backing store as a pair.
          if(ports?.directory&&!ports.store)throw Error('missing directory store')
          const entry=await workgroupHost(ctx,{sessionId,store:ports?.store,directory:ports?.directory,authorize:ports?.authorize,delivery:ports?.delivery,
            attester:ports?.attester,models:ports?.models,skills:ports?.skills,receiptAuthority:ports?.receiptAuthority})
          const answer=await entry.act({action:parsed.action,...(isRecord(payload)?{payload}:{})})
          res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(answer))
        }catch{res.writeHead(400);res.end()}
        return
      }
      if(req.url.split('?')[0].endsWith('/thread')){
        try{
          let body='';for await(const chunk of req){body+=chunk;if(body.length>2048)throw Error()}
          const {sid,file,version}=JSON.parse(body)
          let result=await thread(ctx,sid,record)
          if(!file)result.externalCrew=external
          if(!file)for(const f of result.files)f.wgId=createHash('sha256').update(JSON.stringify([sid,f.sid,f.path,f.version])).digest('hex')
          if(file){
            const hit=result.files.find(x=>x.path===file&&x.version===version)
            const s=ctx.get('agents')?.get(sid)?.session||ctx.get('sessions')?.get(sid)
            if(!hit||!s?.header?.cwd||result.professional?.blind)throw Error()
            result=await preview(s.header.cwd,hit)
          }
          if(record)watched.add(sid)
          res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(result))
        }catch{res.writeHead(400);res.end()}
        return
      }
      res.writeHead(404);res.end()
    }})
    return ()=>{for(const timer of timers.values())clearTimeout(timer);watched.clear();dispose?.()}
  })
}
