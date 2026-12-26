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
function observedBusy(agent){
  try{return agent?.status==='running'?true:agent?.status==='idle'?false:null}catch{return null}
}
import {artifacts} from './artifacts.mjs'
import {teamConfig} from './lib/team.mjs'
async function professional(cwd,id){
  const {extensions}=teamConfig()
  if(!extensions.length&&!existsSync(new URL('./professional.mjs',import.meta.url)))return null
  const mod=await import('./professional.mjs')
  const p=await mod.professional(cwd,id)
  return p?.blind||extensions.includes(p?.kind==='教研'?'auto-jiaoyan':'modeling-group')?p:null
}
import {open,realpath} from 'node:fs/promises'
import {resolve,extname} from 'node:path'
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
    return projectRoom({sessionId:id,snapshot:{project:project||null,members:list},state})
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
export async function thread(ctx,id,record){
  if(!/^session-[a-z0-9-]{8,80}$/i.test(id))throw Error('id')
  const sessions=ctx.get('sessions'), agents=ctx.get('agents'), messages=[],members=[]
  const duties=new Map(),assignedPlans=new Map(),pending=new Map()
  let history,project,cwd
  const files=[]
  const children=await Promise.resolve().then(()=>ctx.subagents.listDescendants(id)).catch(()=>[])
  for(const item of [{id,label:'主控'},...children.filter(x=>x.kind==='child'&&!x.label?.startsWith('Side: ')).slice(-60)]){
    const a=agents?.get(item.id),s=a?.session||sessions?.get(item.id)
    const events=s?.snapshotEvents?.()||[]
    const bridge={sessionId:item.id,observedBusy:observedBusy(a),timeEvents:memberTimes(item.id,events)}
    if(item.id===id){cwd=s?.header?.cwd;if(cwd)project=await professional(cwd,id).catch(()=>({kind:'教研',stage:'项目状态待核对，请在流程页重新连接',blind:true,paused:true,roles:[],rows:[]}))}
    if(cwd&&!project?.blind&&files.length<60&&events.length&&(!s.header?.cwd||s.header.cwd===cwd))files.push(...await artifacts(events,cwd,item.id).catch(()=>[]))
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
    let model=a?.model?.id,tool='',last=0,latest='',assigned=0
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
    const busy=a?.status==='running'||item.activity==='running'
    for(const step of steps.slice(0,item.id===id?4:2))messages.push({id:step.id,sid:item.id,kind:'activity',at:step.at,text:step.label+(step.count>1?' · '+step.count+' 次':'')})
    if(item.id!==id&&busy&&item.description&&assigned)messages.push({kind:'assignment',id:'assign:'+item.id,sid:item.id,at:assigned,text:'负责：'+item.description})
    const duty=duties.get(item.id)||duties.get(item.name)||duties.get(item.label)||item.description?.slice?.(0,60)||item.label
    const info=signals(events)
    if(!info.plan&&assignedPlans.has(item.id)&&events.filter(e=>e.type==='user/message'&&e.data?.source?.kind==='user').length<=1){
      info.plan=assignedPlans.get(item.id)
      info.planSource='assignment'
    }
    const skills=[...new Set(events.filter(e=>e.type==='tool/call'&&e.data?.name==='skill').map(e=>params(e.data)?.name).filter(n=>typeof n==='string'&&/^[a-z0-9-]{1,64}$/i.test(n)))].slice(-8)
    members.push({sid:item.id,name:item.name||item.label,...bridge,duty,skills,model:typeof model==='string'?model:'',busy,tool,last,latest,...info,description:typeof item.description==='string'?item.description.slice(0,220):''})
  }
  const recent=messages.reverse().sort((a,b)=>a.at-b.at).slice(-120)
  for(const row of [...members,...recent]){
    for(const key of ['name','duty','description','text','focus','next','result','latest','model'])if(typeof row[key]==='string')row[key]=redact(row[key])
    for(const step of row.plan||[])step.label=redact(step.label)
  }
  chinese(members,recent)
  return {members,messages:recent,history,professional:project,files:files.slice(0,60),room:roomView(ctx,id,members,project)}
}
const teamPath=(root,id)=>resolve(root,'teams',createHash('sha256').update(id).digest('hex'))
const failTeam=code=>{throw Object.assign(new Error(code),{code})}
import {bridge} from './lib/harness.mjs'
const teamActions=['sync','bind','create','rename','editProfile','disable','restore','delegate','status','harness','external','rework','verify','takeover','cancel']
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
      function verify(s){
        const a=live(s.id)
        if(!current(a)||s.groupId!==sid||s.projectId!==null)return false
        const m=route(a)
        return s.modelId===m.modelId&&s.providerId===m.providerId
      }
      const attester={attest(input){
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
      if(['sync','bind'].includes(args.action))return {ok:true,employees:directory.list().map(e=>({id:e.id,name:e.name,role:e.role,status:e.status,session:joined.get(e.id)?.id??null})),children:[...children.values()].filter(x=>live(x.id)).map(x=>({id:x.id,job:x.label}))}
      const delivery={mode:'real',awaitReceipt:true,async dispatch(r){
        const target=joined.get(r.toEmployeeId)
        if(!target||target.id===sid||!current(lead)||!verify(target)||!verify(store.getSession(sid))||exec.signal?.aborted)return {ok:false,definitive:true,code:'ESTALE'}
        if(observedBusy(live(target.id))===true)return {ok:false,definitive:true,code:'EBUSY'}
        const text=`工作群任务 ${r.taskId}：${r.title}\n${r.payload.requirement}`
        const messageId=await tree.sendMessage(lead,target.id,[{type:'text',text}],{signal:exec.signal??new AbortController().signal})
        if(typeof messageId!=='string'||!messageId.trim())throw Error('missing inbox receipt')
        return {ok:true,messageId,receiptId:messageId,taskId:r.taskId,toEmployeeId:r.toEmployeeId}
      }}
      const authorize=({groupId,targetEmployeeId})=>groupId===sid&&current(lead)&&targetEmployeeId!==owner
      const host=await workgroupHost(ctx,{sessionId:sid,store,directory,attester,authorize,delivery})
      if(!host.bound)return host.describe()
      const {action,childId,employeeId,...rest}=args
      if(action==='status')return host.act({action:'runtime.status',payload:{taskId:args.taskId}})
      if(action==='delegate'){
        const excludeEmployeeIds=[owner,...[...joined.values()].filter(s=>observedBusy(live(s.id))===true).map(s=>s.employeeId)]
        const payload={requirement:args.requirement,title:args.title||args.requirement?.slice(0,150),excludeEmployeeIds,toEmployeeId:employeeId,idempotencyKey:args.idempotencyKey}
        return await host.act({action:'runtime.delegate',payload})
      }
      if(action!=='create')rest.employeeId=employeeId
      return host.act({action:'directory.'+action,payload:rest})
    }finally{busy.delete(sid)}
  }
  return {name:'workgroup_staff',description:'工作群主控：sync 列目录，bind 绑定 childId 到 employeeId，delegate 派已绑定成员。混合调度先 harness 查本群范围、外部成员和任务；external 用 employeeId、公开短标题 title、获准外发的纯文本 requirement 和唯一 idempotencyKey 异步派工；status 按 taskId 收件，cancel 停本地等待。rework 原票返工需新键，verify 核验、takeover 接管均须 taskId 和 requirement 依据，不代替 crew_task 复审交付。',
    parameters:{type:'object',properties:{action:{type:'string',enum:teamActions},waitSec:{type:'integer',minimum:0,maximum:90},offset:{type:'integer',minimum:0},format:{type:'string',enum:['csv','md','txt','json'],description:'豆包文件任务的输入及输出格式。status 返回 artifact 后独立读文件复验。'},inputText:{type:'string',maxLength:100000,description:'文件任务的已允许外发材料正文，不传路径。'},...Object.fromEntries(['employeeId','childId','name','role','duties','title','requirement','taskId','idempotencyKey'].map(k=>[k,{type:'string'}]))},required:['action'],additionalProperties:false},
    output:{schema:{type:'object',properties:{ok:{type:'boolean'},note:{type:'string'}},required:['ok','note'],additionalProperties:false},render:(_,v)=>[{type:'text',text:v.note}]},
    async execute(args,exec){try{const v=await run(args,exec);return {ok:v.ok===true,note:JSON.stringify(v)}}catch(e){return {ok:false,note:e.code||'工作群操作未确认，请先查状态'}}}}
}
export function apply(ctx,config={}){
  const tools=ctx.get('tools')
  if(tools?.register)ctx.effect(()=>tools.register(teamTool(ctx)))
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
      if(req.url.split('?')[0].endsWith('/harness')){
        try{
          let body='';req.setEncoding('utf8');for await(const chunk of req){body+=chunk;if(body.length>8192)throw Error()}
          const a=JSON.parse(body),sid=a.sessionId,location=roomStoreRoot()
          if(!location||typeof sid!=='string'||!sid||!['view','scope'].includes(a.action))throw Error()
          const agent=ctx.get('agents')?.get(sid),session=agent?.session||ctx.get('sessions')?.get(sid)
          if(!session||session.header?.origin==='subagent'||(agent&&ctx.subagents.rootOf(agent)!==agent))throw Error()
          if(a.action==='scope'&&(!agent||!h.origin))throw Error()
          const v=bridge(ctx,teamPath(location.root,sid),redact).view(a)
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
