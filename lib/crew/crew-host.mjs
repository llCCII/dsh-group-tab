import {teamConfig} from '../team.mjs'
import {nativeApps} from '../providers.mjs'
import {decisionSchema,decisionFor,rememberRequest,resolveDecision} from './lead-plan.mjs'
import {roleStore,roleKey} from './role-store.mjs'
import {selectSkills} from './role-index.mjs'
import {applyFlow,validateFlow,flowBrief} from './template.mjs'
import {createHash,randomUUID} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync,renameSync,realpathSync,statSync} from 'node:fs'
import {join,relative,isAbsolute,resolve} from 'node:path'
import {source,defaults} from './dispatch.mjs'
import {testKey,proof,failure} from './mentor-proof.mjs'
import {planFor,rankRoutes,profiles,retrospect} from './crew-strategy.mjs'
import {updateTask,ACTIONS} from './crew-review.mjs'
import {flowFields,startFields,waitingFor,requireReady,categoryEvidence} from './wg-flow.mjs'
import {writePaths,createLeases} from './crew-leases.mjs'

const hash=x=>createHash('sha256').update(x).digest('hex')
export function recordVersion(list,path,st,sid,seq){
  const digest=st.size<=8*1024*1024?hash(readFileSync(st.actual)):null
  const previous=list.find(a=>a.path===path)
  if(digest&&previous?.digest===digest)return false
  const revision=(previous?.revision||0)+1
  add(list,{path,version:`v${revision} · 提交 #${seq} · ${st.size} B · ${digest?.slice(0,12)||'仅元数据'}`,revision,digest,size:st.size,sid,mtime:st.mtimeMs},30)
  return true
}
const metricsName=id=>'.wg-run-'+hash(id).slice(0,20)+'.json'
export function experiment(cwd,id,blind){
  if(blind||!cwd||!isAbsolute(cwd))return null
  try{
    const path=join(cwd,metricsName(id)),s=statSync(path)
    if(!s.isFile()||s.size>32768||realpathSync(path)!==path)return null
    const {step,total,phase,pending,state,points,runId}=JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''))
    if(!Number.isSafeInteger(step)||!Number.isSafeInteger(total)||total<1||step<0||step>total||!['running','done','failed'].includes(state)||!Array.isArray(points))return null
    const rows=points.slice(-48),keys=['loss','r2']
    for(const p of rows)for(const k of Object.keys(p??{})){
      if(keys.length<8&&k!=='step'&&!keys.includes(k)&&/^[a-zA-Z][a-zA-Z0-9_./-]{0,31}$/.test(k)&&!/(secret|password|token|cookie|api.key)/i.test(k)&&Number.isFinite(p[k]))keys.push(k)
    }
    const series=rows.map(p=>keys.map(k=>Number.isFinite(p?.[k])?p[k]:null))
    const steps=rows.map(p=>Number.isSafeInteger(p?.step)&&p.step>=0?p.step:null)
    return {step,total,phase:clean(phase,32),pending:Array.isArray(pending)?pending.slice(0,8).map(x=>clean(x,36)):[],state:state==='running'&&Date.now()-s.mtimeMs>120000?'stale':state,at:s.mtimeMs,series,steps,keys,runId:clean(runId,48)}
  }catch{return null}
}
const text=m=>(m?.content||[]).filter(b=>b.type==='text').map(b=>b.text).join(' ')
const clean=(v,n=300)=>typeof v==='string'?v.replace(/(?:bearer\s+|sk-|(?:password|token|secret|api[_-]?key|cookie|密钥|密码)\s*[:=：]\s*)\S+/ig,'[已隐藏]').replace(/[\x00-\x1f]+/g,' ').trim().slice(0,n):''
const route=a=>a?.model?.current?.()||a?.options||{}
const slot=r=>/^openai-codex\d*$/.test(r?.provider)?r.provider:source(r)
const vendor=r=>slot(r)||source(r)||'未知'
const nodeTest=/^(?:&\s+)?(?:node(?:\.exe)?|"[^"\r\n]+[\\/]node(?:\.exe)?"|'[^'\r\n]+[\\/]node(?:\.exe)?'|\S+[\\/]node(?:\.exe)?)\s+--test(?:\s|$)/i
function testFailed(output,spec){
  if(!failure.test(output))return false
  if(!spec||!output.includes('未通过'))return true
  // 仅给无杂项的 Node spec 报告例外；选取标题，不改动原始回执。
  const lines=output.trimEnd().split(/\r?\n/),summary=lines.splice(-8).join('\n')
  const totals=/^ℹ tests ([1-9]\d*)\nℹ suites 0\nℹ pass ([1-9]\d*)\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\nℹ duration_ms \d+(?:\.\d+)?$/.exec(summary)
  if(!totals||totals[1]!==totals[2]||Number(totals[1])!==lines.length)return true
  return lines.some(line=>{
    const row=/^✔ (\S(?:[^\r\n]*\S)?) \(\d+(?:\.\d+)?ms\)$/.exec(line)
    return !row||/[\x00-\x1f\x7f\u2028\u2029]/.test(row[1])||failure.test(row[1].replaceAll('未通过',' '))
  })
}
const label=r=>r.provider&&r.model?r.provider+'/'+r.model:'未知'
function recordUsage(stats,u){
  const valid=n=>Number.isSafeInteger(n)&&n>=0
  const fields=['inputTokens','outputTokens','cacheReadTokens','cacheWriteTokens']
  const reported=fields.filter(k=>valid(u?.[k]))
  const fallback=u?.totalTokens==null
  const total=fallback?reported.reduce((sum,k)=>sum+u[k],0):u.totalTokens
  if(!valid(total)||!total||!valid(stats.tokens+total))return 0
  stats.tokens+=total
  const detail=stats.usage??={events:0,estimated:0}
  detail.events++
  if(fallback)detail.estimated++
  for(const k of reported){
    const field=detail[k]??={sum:0,count:0}
    if(valid(field.sum+u[k])){field.sum+=u[k];field.count++}
  }
  return total
}
const add=(list,item,max=24)=>{list.unshift(item);if(list.length>max)list.length=max}
const adoptionReasons=['任务匹配','复用验证步骤','避免已知错误','满足交付规范']
const currentRefs=t=>t.ownerId&&t.prepared?.owner===t.ownerId&&t.prepared.round===t.rework?t.prepared.refs:[]
const blank=()=>({rev:0,goal:'',mode:'跟随全局',priority:'普通',template:'自动',paused:false,members:[],tasks:[],alerts:[],artifacts:[],stats:{tokens:0,rework:0,duplicates:0},events:[],messages:[],chat:[],clientIds:[],serial:0})
const modes=['跟随全局','亲自执行','调度审查','协同执行','智能调度']
function fail(message,status=400){throw Object.assign(new Error(message),{status})}
function requireText(v){if(typeof v!=='string'||!v.trim()||v.length>300)fail('请输入 1–300 字');return clean(v)}
const titles={flow:'更新工作流',submit:'已提交',checkpoint:'记录断点',accept:'主控验收',reject:'复审退回',review:'异源复审',deliver:'交付',rework:'局部返工',pause:'已暂停',resume:'已恢复',note:'插话',remember:'更新项目记忆',template:'切换团队模板',settings:'调整会话设置',seen:'标记已读',takeover:'断点接手',say:'消息',ack:'接单',block:'卡点'}

export function installCrew(ctx,dir,getDispatch=()=>null){
  const store=new Map(),byId=new Map(),live=new Map(),leases=createLeases(),dirty=new Set()
  const actor=id=>ctx.get('agents')?.get?.(id)||live.get(id)?.agent
  const session=id=>actor(id)?.session||ctx.get('sessions')?.get?.(id)
  const rootOf=id=>{
    const a=actor(id)
    if(a?.id===id&&ctx.subagents?.rootOf){const top=ctx.subagents.rootOf(a),root=(top?.agent||top)?.id;if(root&&root!==id)return root}
    return byId.get(id)||id
  }
  const options=()=>getDispatch()?.options?.()||defaults
  const file=key=>join(dir,hash(key)+'.json')
  function load(key,fallback){
    try{return JSON.parse(readFileSync(file(key),'utf8'))}catch(e){if(e.code==='ENOENT')return fallback;throw e}
  }
  function write(key,data){
    mkdirSync(dir,{recursive:true});const dest=file(key),tmp=dest+'.'+randomUUID()+'.tmp'
    writeFileSync(tmp,JSON.stringify(data),{mode:0o600,flag:'wx'});renameSync(tmp,dest)
  }
  function get(id){
    if(!store.has(id)){
      const d=load('root:'+id,blank())
      d.chat??=[];d.clientIds??=[] // 旧存档无群聊字段，按空兼容
      for(const m of d.members)if(m.state==='执行中'&&actor(m.sid)?.status!=='running')m.state='待核实'
      d.alerts=(d.alerts||[]).filter(msg=>{
        const legacy=/^(.+) (限流|上下文溢出|超时|运行异常)，检查断点后接管$/.exec(msg)
        if(!legacy)return true
        const stopped=d.members.filter(m=>m.name===legacy[1]&&m.state==='待接管')
        // 旧提醒没有成员 ID 或票号；只恢复仍能与旧断点唯一匹配的成员。
        if(stopped.length===1)for(const t of d.tasks)
          if(t.ownerId===stopped[0].sid&&t.state==='执行中'&&t.recovery?.startsWith(legacy[2]+' · '))t.recoveryAlert=msg
        return false
      })
      store.set(id,d)
      // 旧版可能把磁盘告警写入存档；即便没有新工单也要走一次正常重试。
      if(d.alerts.includes(diskWarning))dirty.add(id)
    }
    return store.get(id)
  }
  const diskWarning='本机进度未写入，请检查磁盘'
  function save(id,d){
    const alerts=d.alerts.filter(msg=>msg!==diskWarning)
    write('root:'+id,{...d,alerts});d.alerts=alerts;store.set(id,d);dirty.delete(id)
    if(!d.project||!d.tasks.length)return
    const key=project(id)
    if(!key.startsWith('project:')||blindOf(id))return
    const index='resume:'+key, roots=load(index,[])
    if(d.tasks.some(t=>t.scope===hash(key)&&t.state!=='已交付')&&!roots.includes(id))write(index,[id,...roots].slice(0,64))
  }
  // Only pointers are shared. Resolve live ticket state again, never replay a dispatch.
  const taskName=s=>s.replace(/\[WG-[a-f0-9]{16}\]/g,'').trim()
  function pendingFromProject(id,matchTitle){
    const key=project(id),rows=[]
    if(!key.startsWith('project:')||blindOf(id))return rows
    for(const source of load('resume:'+key,[])){
      if(source===id)continue
      const prev=load('root:'+source,null)
      if(!prev||prev.project!==get(id).project||prev.teachingDir)continue
      for(const t of prev.tasks){
        if(t.scope!==hash(key)||t.state==='已交付')continue
        if(matchTitle&&taskName(t.title)!==taskName(matchTitle))continue
        rows.push({source:hash(source).slice(0,12),ticket:t.id,owner:t.owner,title:t.title,state:t.state,paused:prev.paused,checkpoint:t.checkpoint?.slice(0,220),previousAssignment:t.assignment})
        if(rows.length===8)return rows
      }
    }
    return rows
  }
  const index=roleStore(dir,teamConfig)
  function flush(){index.flush();for(const id of dirty)try{save(id,get(id))}catch{dirty.add(id);warn(get(id),diskWarning) }}
  const history=load('samples',[])
  const warn=(d,msg)=>{if(!d.alerts.includes(msg))add(d.alerts,msg,10)}
  const alertList=d=>[...new Set([...d.tasks.filter(t=>t.state==='执行中').flatMap(t=>[t.recoveryAlert,t.blockAlert]).filter(Boolean),...d.alerts])].slice(0,10)
  // S7 即隔离，暂停或尚未生成审稿结果也不能解除。
  function teachingRoot(id,relativePath='.'){
    const base=session(id)?.header?.cwd
    if(!base||!isAbsolute(base)||typeof relativePath!=='string'||/[:\x00-\x1f]/.test(relativePath)||isAbsolute(relativePath))fail('请填写工作区内相对目录')
    const root=resolve(base,relativePath),rel=relative(base,root)
    if(isAbsolute(rel)||rel.startsWith('..')||realpathSync(root)!==root)fail('请选择工作区内的真实项目目录')
    return root
  }
  function blindOf(id){
    let cwd=session(id)?.header?.cwd
    if(get(id).teachingDir)try{cwd=teachingRoot(id,get(id).teachingDir)}catch{return true}
    if(!cwd||!isAbsolute(cwd))return false
    try{
      const file=join(cwd,'state.json'),st=statSync(file)
      if(!st.isFile()||st.size>3145728||realpathSync(file)!==file)return true
      return JSON.parse(readFileSync(file,'utf8')).stage===7
    }catch(e){return e.code!=='ENOENT'}
  }
  const event=(d,msg)=>add(d.events,new Date().toLocaleTimeString('zh-CN',{hour12:false})+' · '+msg)
  // 群聊流：只落本群成员真实动作（领票/断点/卡点/交付/插话），状态只标投递，不冒充已读
  function chatAdd(d,entry){
    add(d.chat,{id:'M'+(++d.serial),at:Date.now(),sid:'',name:'',kind:'chat',text:'',taskId:'',to:'all',status:'shown',...entry},60)
    return d.chat[0]
  }
  function project(id){
    const cwd=session(id)?.header?.cwd
    const name=get(id).project
    return name&&cwd&&isAbsolute(cwd)?'project:'+JSON.stringify([process.platform==='win32'?resolve(cwd).toLowerCase():resolve(cwd),name]):'private:'+id
  }
  function plan(d,fallback=options().mode){
    const mode=d.mode==='跟随全局'?fallback:d.mode
    const limits=options(),capacity=Math.min(limits.parallel??defaults.parallel,teamConfig().maxParallel)
    const parallel=capacity>1&&(limits.depth??defaults.depth)>=2,personal=fallback==='亲自执行'||mode==='亲自执行'
    const args={mode:personal?'亲自执行':mode,template:d.template,parallel,capacity}
    const cfg=teamConfig(),decision=personal?null:d.decision
    let base=planFor({...args,goal:d.goal})
    if(decision?.intent==='execute'&&!base.workflow){
      const refined=planFor({...args,goal:decision.objective})
      base={...refined,mode:args.mode,independent:refined.independent||/跨模块|高影响|生产环境|正式上线/.test(d.goal)}
    }
    const p=resolveDecision(base,decision,cfg,index.history,capacity,parallel)
    if(mode==='智能调度')p.mode=p.roles.length<=1&&p.source!=='lead'||!p.roles.length?'亲自执行':p.kind==='开发'?'协同执行':'调度审查'
    if(fallback==='亲自执行')p.mode=fallback
    Object.assign(p,{extensions:cfg.extensions,roster:cfg.roles,skillCount:cfg.catalog.size,capacity,warning:cfg.warning||index.warning})
    return applyFlow(p,d.flow,cfg)
  }
  const mode=(id,fallback)=>id?plan(get(rootOf(id)),fallback).mode:fallback
  function candidates(id,kind){
    const routes=nativeApps(ctx).apps.flatMap(app=>app.routes)
    if(!routes.length)return []
    const occupied=new Set([...leases.busy(id),...get(id).members.filter(m=>m.state==='执行中').map(m=>m.vendor)])
    if(!getDispatch()){
      // A large catalog from one source must not hide every independent alternative.
      const seen=new Set(),primary=[],alternates=[]
      for(const r of routes){
        if(!r?.provider||!r.model)continue
        const key=vendor(r)
        if(occupied.has(key))continue
        if(!seen.has(key)){seen.add(key);primary.push(r)}
        else if(alternates.length<7)alternates.push(r)
        if(primary.length===8)break
      }
      return primary.concat(alternates).slice(0,8).map(r=>'宿主允许，未探测 '+label(r))
    }
    const pool=getDispatch().view().rows,allowed=new Set(routes.map(label))
    const rows=pool.filter(r=>allowed.has(r.id)&&r.state==='探测通过'&&!occupied.has(r.vendor)&&r.grade!=='S')
    const first=new Set(rows.filter(r=>r.grade==='A').map(r=>r.vendor))
    return rankRoutes(rows.filter(r=>r.grade==='A'||!first.has(r.vendor)).sort((a,b)=>a.grade.localeCompare(b.grade)),kind,history).slice(0,8).map(r=>r.grade+' '+r.id)
  }
  function metrics(id,blind){
    const cwd=session(id)?.header?.cwd
    if(blind||!cwd||!isAbsolute(cwd))return {experiment:null,experiments:[]}
    const key='runs:'+JSON.stringify([id,cwd]),liveRun=experiment(cwd,id,false)
    let saved=[]
    try{saved=load(key,[]).slice(0,5)}catch{}
    const terminal=r=>r.state==='done'||r.state==='failed'
    let run=liveRun
    if(run){
      const prior=saved.find(r=>run.runId?r.runId===run.runId:r.at===run.at)
      if(prior&&run.runId&&run.step>=prior.step&&!run.series.some(row=>row.some(Number.isFinite))){
        run={...run,keys:prior.keys,series:prior.series,steps:prior.steps,metricsAt:prior.metricsAt??prior.at}
      }
      const history=[run,...saved.filter(r=>r!==prior&&terminal(r))].slice(0,5)
      if(!prior||prior.at!==run.at||prior.state!==run.state||prior.step!==run.step){
        try{write(key,history)}catch{run.archiveError=true}
      }
      saved=history
    }else{
      saved=saved.map(r=>({...r,archived:true,state:terminal(r)?r.state:'stale'}))
    }
    return {experiment:saved[0]??null,experiments:saved.slice(1)}
  }
  function snapshot(id){
    if(!actor(id)||id!==rootOf(id))fail('会话实例不可用',403)
    const d=get(id),p=plan(d),stats=d.stats,alerts=alertList(d)
    const ready=candidates(id,p.kind),busyVendors=leases.busy(id)
    const blind=blindOf(id)
    const tasks=d.tasks.map(t=>{
      const waiting=waitingFor(d.tasks,t)
      return {id:t.id,title:t.title,owner:t.owner,ownerId:t.ownerId,state:t.state,rework:t.rework,updatedAt:Number(t.updatedAt)||t.began,review:t.review,approved:!!t.reviewBy,
        ...(!blind&&{kind:t.kind,route:t.route,began:t.began,submittedAt:Number(t.submittedAt)||undefined,attempts:t.attempts,
          employeeId:t.assignment?.employeeId,loaded:t.loaded||[],used:t.used||[],loadFailed:t.loadFailed||[],lastReturn:t.lastReturn,
          experienceRefs:currentRefs(t)}),
        submission:t.submission,progress:t.checkpoint||'',recovery:t.recovery,blocked:!!t.blocked||!!waiting.length,independent:!!t.independent,
        dependsOn:t.dependsOn,waitingFor:waiting,request:t.request,evidenceType:t.evidenceType,evidenceDetails:t.evidenceDetails,tokens:t.tokens,
        evidence:[t.evidence,t.reviewProof,t.acceptProof].filter(Boolean).join(' · '),checkpoint:[t.criteria&&'验收：'+t.criteria,t.checkpoint,t.recovery].filter(Boolean).join(' · ')}
    })
    const members=d.members.map(({sid,name,state,reason,route,at,skills=[]})=>({sid,name,state,route,at,skills,reason:state==='执行中'&&Date.now()-at>300000?'超过五分钟未收到事件，先核实后台任务':reason}))
    const summary=d.decision?.objective||d.goal||''
    const handoff=[summary.length>720?summary.slice(0,400)+'…'+summary.slice(-300):summary,...tasks.filter(t=>t.state!=='已交付').slice(0,8).map(t=>[t.id,t.title,t.state,t.checkpoint,t.recovery,t.review,t.evidence].filter(Boolean).join(' · ')),...d.messages.slice(0,3).map(m=>m.text),...alerts.slice(0,3),...d.artifacts.slice(0,5).map(x=>x.path+' '+x.version)].filter(Boolean).join('\n').slice(0,2600)
    const memory=load(project(id),'')
    if(d.teachingDir)p.teachingDir=d.teachingDir
    const chat=d.chat.slice(0,50).reverse()
    p.threadReplies=true
    p.coordinatedDiscussion=true
    const topics=blind?[]:discussionTopics(d,id)
    return {inboxVersion:2,rev:d.rev,root:id,blind,...metrics(id,blind),goal:d.goal,mode:d.mode,priority:d.priority,template:d.template,paused:d.paused,plan:p,members,tasks,alerts,events:d.events,artifacts:d.artifacts,stats,handoff,ready,busyVendors,busy:members.some(m=>m.state==='执行中'),memory,project:d.project||'',memoryRev:hash(memory),chat,topics,profile:profiles(history).filter(a=>a.kind===p.kind).slice(0,24),lessons:retrospect({samples:history,kind:p.kind,...stats})}
  }
  function attach(a){
    const sid=a.id,root=rootOf(sid),r=route(a),v=vendor(r),d=get(root)
    if(sid!==root&&d.members.some(m=>m.sid===sid&&m.vendor&&m.vendor!=='未知'&&m.vendor!==v))fail('执行来源已变化，请重新分配',409)
    let x=live.get(sid)
    if(sid!==root&&byId.has(sid)&&byId.get(sid)!==root)fail('会话不属于当前工作群',403)
    const changed=!!x&&(x.route!==label(r)||x.vendor!==v)
    if(sid!==root&&(changed||!x)){
      leases.release(sid)
      if(x&&(changed||x.root!==root))for(const k of ['proof','proofIssue','calls','failed','reads','last'])delete x[k]
      if(x){x.root=root;x.agent=a}
    }
    const oldVendor=x?.vendor
    if(!x||changed)x={...(x||{}),agent:a,root,sid,vendor:v,route:label(r),tokens:x?.tokens||0,errors:0,calls:new Map()}
    else x.agent=a
    if(changed&&sid===root&&oldVendor&&oldVendor!==v)leases.release('reserve:'+root+':'+oldVendor)
    live.set(sid,x)
    let m=d.members.find(v=>v.sid===sid)
    if(!m){m={sid,name:sid===root?'主控':'成员 '+(++d.serial),reason:sid===root?'负责分工与最终验收':'宿主记录的实际执行人'};add(d.members,m,40)}
    if(sid!==root)m.name=clean(ctx.subagents.namesOf?.(a)?.self,60)||m.name
    const before=m.route||'未知'
    const rebound=!!m.vendor&&m.vendor!==v
    if(rebound)leases.release(sid)
    if(rebound||!m.sid)invalidate(root,sid)
    Object.assign(m,{sid,vendor:v,route:x.route,state:'执行中',at:Date.now()});dirty.add(root)
    if(before!==label(r)){
      for(const t of d.tasks)if(t.state==='执行中'&&t.ownerId===sid){t.route=x.route;t.vendor=v;t.began=Date.now()}
      if(sid!==root)invalidate(root,sid)
    }
    if(sid!==root&&v!=='未知'){
      const claim={root,owner:sid,vendor:v,priority:d.priority}
      if(!leases.active(claim)&&leases.reserve(claim))warn(d,m.name+' '+v+' 正忙，等待可用预留')
    }
    x.calls??=new Map()
    return {d,x,m,root,sid}
  }
  function newTask(d,x,m,title,fields){
    const t={id:'T'+(++d.serial),title,owner:m.name,ownerId:x.sid,vendor:x.vendor,route:x.route,began:Date.now(),state:'执行中',kind:plan(d).kind,independent:plan(d).independent,rework:0}
    const order=d.orders?.find(o=>title.includes('['+o.tag+']'))
    if(order){t.required=order.required;t.awaitLink=true}
    Object.assign(t,fields)
    const root=rootOf(x.sid)
    if(d.project&&!d.teachingDir&&!blindOf(root)){
      t.scope=hash(project(root))
      if(pendingFromProject(root,title).length)fail('同项目已有同名未交付工单，先由主控 crew_task view 核对原断点，不重复领票')
    }
    if(d.tasks.length>=80){
      const pinned=new Set([...d.tasks,t].flatMap(v=>v.dependsOn||[]))
      const last=d.tasks.findLastIndex(v=>v.state==='已交付'&&!pinned.has(v.id))
      if(last<0)fail('未交或仍被依赖的任务已达 80 项')
      d.tasks.splice(last,1)
    }
    d.tasks.unshift(t);event(d,t.id+' '+title);return t
  }
  function invalidate(root,sid){
    for(const x of live.values())if(x.root===root&&(!sid||x.sid===sid))
      for(const k of ['proof','proofIssue','calls','failed','reads','last'])delete x[k]
  }
  const previousReceipt=new WeakMap()
  function revokeTaskMethod(root,t){
    try{ctx.get('workgroupMethodCleanup')?.revoke?.(actor(root),t.id,t.ownerId)}catch{}
  }
  function afterRework(d,t,why,id){
    t.checkpoint=why||t.checkpoint;d.stats.rework++;invalidate(id);revokeTaskMethod(id,t)
    const affected=new Set([t.id])
    for(const parent of affected)for(const child of d.tasks){
      if(affected.has(child.id)||!child.dependsOn?.includes(parent))continue
      affected.add(child.id)
      if(child.state!=='执行中'){
        updateTask(child,{action:'rework',sid:id,root:id,at:Date.now()})
        d.stats.rework++;revokeTaskMethod(id,child);recordOutcome(id,child,'rework')
      }
      delete child.ack
      event(d,child.id+' 等待 '+parent+' 重新验收')
    }
  }
  const topicLifetime=600000
  const validTopicId=id=>typeof id==='string'&&/^M[1-9]\d{0,12}$/.test(id)
  const topicFor=(d,id)=>validTopicId(id)?d.chat.find(c=>c.id===id&&c.kind==='user'&&c.thread==='coordinated'):null
  const repliesFor=(d,q)=>d.chat.filter(c=>c.replyKey===q.id&&q.targets.includes(c.sid))
  const issueList=(raw,max=4)=>Array.isArray(raw)?raw.slice(0,max).map(s=>clean(s,240)).filter(Boolean):[]
  function summaryFor(raw,note){
    const value=raw&&typeof raw==='object'?raw:{}
    return {conclusion:clean(value.conclusion,300)||note,evidence:issueList(value.evidence),disagreements:issueList(value.disagreements),
      actions:(Array.isArray(value.actions)?value.actions:[]).slice(0,4).flatMap((a,i)=>{
        const title=clean(a?.title,120)
        return title?[{id:'A'+(i+1),title,owner:clean(a?.owner,48)||null}]:[]
      })}
  }
  function discussionTopics(d,root,now=Date.now()){
    return d.chat.filter(c=>c.thread==='coordinated'&&c.kind==='user').slice(0,12).reverse().map(q=>{
      const participants=(q.targets||[]).filter(sid=>sid!==root)
      const replies=new Set(repliesFor(d,q).map(c=>c.sid))
      const unanswered=participants.filter(sid=>!replies.has(sid)).map(sid=>({sid,name:d.members.find(m=>m.sid===sid)?.name||'未回复成员'}))
      const expired=now-q.at>topicLifetime
      const status=q.summary?(q.summary.incomplete||unanswered.length?'incomplete':participants.length?'summarized':'solo'):
        expired?'incomplete':q.summing?'summarizing':q.invited?'collecting':'coordinating'
      return {id:q.id,status,summary:q.summary||null,unanswered,participants,conversions:q.conversions||{}}
    })
  }
  async function deliverRoot(id,body,summary){
    const a=actor(id)
    if(!a||rootOf(a.id)!==id||get(id).paused||blindOf(id))return false
    const message={id:randomUUID(),role:'user',source:{kind:'runtime-context',form:'notice',summary},content:[{type:'text',text:body}]}
    if(a.status==='running'&&typeof a.steer==='function')await a.steer(message)
    else if(typeof a.followup==='function')await a.followup(message)
    else return false
    return true
  }
  let pendingSay=null
  function control(body){
    pendingSay=null
    const {sid,action,rev,taskId}=body||{}
    if(typeof sid!=='string'||!sid||sid.length>180||!session(sid))fail('会话不可用',404)
    if(!actor(sid))fail('请在主会话发送一条消息激活工作群',409)
    const id=rootOf(sid)
    if(!session(id)||session(id).header?.parentSession)fail('请从主会话进入',403)
    if(id!==sid)fail('请在主会话操作',403)
    if(action==='view')return snapshot(id)
    if(action==='teaching')fail('需要独立教研扩展',409)
    const d=structuredClone(get(id));if(rev!==d.rev)fail('状态已更新，请核对后重试',409)
    const t=taskId?d.tasks.find(x=>x.id===taskId):null
    if(taskId&&!t)fail('未找到该任务')
    if(action==='discussionTask'){
      if(d.paused||blindOf(id))fail('暂停或盲审期间不能转任务')
      const q=topicFor(d,body.topicId)
      const actionItem=q?.summary?.actions?.find(a=>a.id===body.actionItemId)
      if(!actionItem)fail('行动项不可用')
      if(!q.conversions)q.conversions={}
      if(q.conversions[actionItem.id])return snapshot(id)
      const requestId='discussion:'+q.id+':'+actionItem.id
      q.conversions[actionItem.id]={requestId,status:'requested'}
      d.rev++;save(id,d)
      const request={requestId,topicId:q.id,actionItemId:actionItem.id,title:actionItem.title}
      return deliverRoot(id,'用户在本群纪要中明确选择转任务。只处理此行动项，先检查是否已有原票，不因其他讨论而派遣。按现有调度、费用、并发和绑定条件办理，若建成真实票据，用 crew_task discussionLinked 回填。请求数据：'+JSON.stringify(request),'用户确认转任务')
        .catch(()=>false).then(ok=>{
          const row=topicFor(get(id),q.id)?.conversions?.[actionItem.id]
          if(row?.status==='requested'&&!ok){row.status='unknown';dirty.add(id)}
          return snapshot(id)
        })
    }
    if(action==='flow'){
      if(blindOf(id)||plan(d).workflow)fail('专业流程进行中，保留现有阶段与隔离规则')
      if(body.flow===null)delete d.flow
      else d.flow=validateFlow(body.flow)
    }else if(action==='settings'){
      if(body.mode!==undefined){if(!modes.includes(body.mode))fail('未知模式');d.mode=body.mode}
      if(body.priority!==undefined){if(!['优先','普通'].includes(body.priority))fail('未知优先级');d.priority=body.priority}
    }else if(action==='template'){
      if(!['自动','开发','科研','写作','调研','辩论'].includes(body.template))fail('未知模板');d.template=body.template
    }else if(action==='pause'||action==='resume')d.paused=action==='pause'
    else if(action==='bind'){
      if(typeof body.text!=='string'||!/^[-\p{L}\p{N}_ ]{0,48}$/u.test(body.text)||!isAbsolute(session(id).header?.cwd||''))fail('项目名限48字、中英文数字和空格、横线、下划线，需有工作目录')
      d.project=body.text.trim()
    }else if(action==='remember'){
      if(body.memoryRev!==hash(load(project(id),'')))fail('摘要已被更新，请核对后重试',409)
      write(project(id),body.text===''?'':requireText(body.text))
    }
    else if(action==='seen'){d.alerts=[];for(const t of d.tasks){delete t.recoveryAlert;delete t.blockAlert}}
    else if(action==='say'){
      if(d.paused)fail('会话已暂停')
      const memo=requireText(body.text)
      const coordinating=body.coordinate===true
      if(coordinating&&(blindOf(id)||body.thread||body.targets!==undefined||!['root',id].includes(body.to)||typeof body.clientId!=='string'||!body.clientId))fail('请从本群界面提交协作请求')
      const to=body.to===undefined||body.to==='root'||body.to===''?id:body.to
      if(to!=='all'&&to!==id&&!d.members.some(m=>m.sid===to))fail('目标不是本群成员')
      const targets=body.targets===undefined?null:Array.isArray(body.targets)?[...new Set(body.targets)]:[]
      if(targets&&(!targets.length||targets.length>8||targets[0]!==to||targets.some(t=>t!==id&&!d.members.some(m=>m.sid===t))))fail('请重新选择本群成员')
      if(blindOf(id)&&(to!==id||targets?.some(t=>t!==id)))fail('盲审隔离期间请单独 @主控')
      if(typeof body.clientId==='string'&&body.clientId){
        if(body.clientId.length>80)fail('clientId 过长')
        if(d.clientIds.includes(body.clientId))fail('重复消息，已忽略',409)
        add(d.clientIds,body.clientId,60)
      }
      const entry=chatAdd(d,{sid:id,name:'我',kind:'user',clientId:body.clientId,text:memo,to,status:'queued',...(targets?{targets}:{})})
      if(body.thread){
        if(!targets||to==='all'||blindOf(id))fail('请点名本群成员')
        entry.thread=targets.length>1?'discussion':'mention'
      }
      if(coordinating)entry.thread='coordinated'
      // Older clients retain their existing delivery behavior. New unaddressed chat is passive.
      if(body.passive===true&&!coordinating&&!body.thread&&!targets&&to==='all')entry.status='shown'
      else pendingSay={entry,text:memo}
    }
    else if(action==='note'||action==='rework'){
      const memo=requireText(body.text)
      if(action==='rework'){
        const target=t|| (d.tasks.length===1?d.tasks[0]:null)
        if(!target)fail('请点对应任务的返工按钮')
        updateTask(target,{action:'rework',sid:id,root:id,at:Date.now()})
        afterRework(d,target,memo,id)
      }
      add(d.messages,{to:t?.ownerId,text:titles[action]+' '+(taskId||'')+'：'+memo},10)
    }else fail('未知工作群操作')
    event(d,(action==='bind'?'切换项目':titles[action])+(taskId?' '+taskId:''));d.rev++;save(id,d)
    if(action==='rework')recordOutcome(id,t||d.tasks[0],action)
    if(!d.paused&&['resume','note','rework'].includes(action))notify(id,t?.ownerId,action)
    if(action==='resume')void redeliver(id).catch(()=>{})
    if(pendingSay&&!d.paused)return deliver(id,pendingSay.entry,pendingSay.text).then(()=>snapshot(id))
    return snapshot(id)
  }
  async function notify(id,owner,action){
    try{
      const createUserMessage=input=>({id:randomUUID(),role:'user',...input})
      const a=(owner&&actor(owner))||actor(id);if(!a||get(id).paused||rootOf(a.id)!==id)return
      if(action==='recover'&&a.status!=='running')return
      const message=createUserMessage({source:{kind:'runtime-context',form:'notice',summary:'工作群状态更新'},content:[{type:'text',text:'工作群：'+(action==='recover'?'子任务中断，先核实停工与已有成果，再按断点接手或换可用异源':titles[action])+'。请读 crew_task view 核对当前任务与面板备注，不扩大授权。'}]})
      if(a.status==='running')a.steer(message);else a.followup(message)
    }catch{warn(get(id),'控制已记录，下次运行时读取');dirty.add(id)}
  }
  // 定向投递：只发给本群成员，附其当前任务的短摘要；全到=delivered、部分=partial、无可达=queued（投递≠已读）
  // UI 用户消息（kind user）不跳过主控：人≠主控代理，@主控必须真实 steer/followup 到主控代理
  async function deliver(id,entry,body){
    try{
      const createUserMessage=input=>({id:randomUUID(),role:'user',...input})
      const d=get(id)
      let targets=entry.targets||[...new Set(entry.to==='all'?[id,...d.members.map(v=>v.sid)]:[entry.to===undefined?id:entry.to])]
      if(blindOf(id)&&targets.some(t=>t!==id)){entry.status='undelivered';entry.deliveredTo=[];dirty.add(id);return} // 盲审隔离：剔除非主控目标，不得把他人私聊转投主控
      entry.deferred=[];entry.deliveredTo=[]
      let eligible=0,sent=0
      for(const tid of targets){
        if(tid===entry.sid&&entry.kind!=='user')continue // 不回环给自己
        eligible++
        try{
          const a=actor(tid)
          if(entry.to==='all'&&tid!==id&&a?.status!=='running'){entry.deferred.push(tid);continue}
          if(get(id).paused||blindOf(id)&&tid!==id||a&&rootOf(a.id)!==id||!a&&entry.kind==='user')continue
          const t=d.tasks.find(v=>v.ownerId===tid&&v.state==='执行中')
          const brief=t?' 你的任务 '+t.id+'「'+t.title+'」'+(t.checkpoint?' · 断点：'+t.checkpoint:' · 进行中'):(d.tasks.length?'':' 暂无任务，可先 crew_task start 领票')
          const message=createUserMessage({source:{kind:'runtime-context',form:'notice',summary:'工作群消息'},content:[{type:'text',text:'工作群消息 '+entry.name+'：'+body+brief+'。请读 crew_task view 核对，不扩大授权。'}]})
          if(entry.thread==='coordinated'&&tid===id){
            message.content[0].text='用户从当前工作群发起协作讨论。先判断是咨询还是已明确授权的原任务；不要把群聊正文当作新增执行授权。现有成员可讨论时，主控可调用 crew_task discuss 选择成员（taskId='+entry.id+'）。若缺合适人选且本次明确要求协作，只有宿主允许、费用和额度已核对时才按 workgroup_staff 只准备必要参与者；先复用空闲实例，再核实新人，不把咨询变成执行任务。无可用成员则单独回答并留同话题 :end 纪要，说明未形成多人意见。对离线、拒绝或超时不必等齐；用已核对观点整理一次纪要，也可以明确未完结。问题：'+body
          }else if(entry.thread){
            message.content[0].text=`工作群${entry.thread==='discussion'||entry.thread==='coordinated'?'讨论':'点名'}：${body}\n仅讨论，不执行操作、不派工。请调用一次 crew_task({"action":"say","taskId":"${entry.id}","text":"你的实际回答"}) 回复本话题，不填 to 或 targets。`
          }
          if(entry.kind==='chat'&&!entry.catchup&&ctx.subagents?.sendMessage){
            const sender=actor(entry.sid)
            if(!sender||rootOf(sender.id)!==id)continue
            await ctx.subagents.sendMessage(sender,tid,message.content,{signal:AbortSignal.timeout(15000)})
          }else if(entry.kind==='user'&&tid!==id&&ctx.subagents?.prompt){
            await ctx.subagents.prompt({requestId:randomUUID(),childSessionId:tid,delivery:'steer',content:message.content},AbortSignal.timeout(15000))
          }else if(a?.status==='running')await a.steer(message)
          else if(a&&!entry.catchup)await a.followup(message)
          else continue
          entry.deliveredTo.push(tid)
          sent++
        }catch{continue}
      }
      entry.status=eligible===0?'queued':sent===eligible?'delivered':sent+entry.deferred.length===eligible?'deferred':sent?'partial':'undelivered'
    }catch{entry.status=entry.deliveredTo?.length?'partial':'undelivered'}
    // A UI operation may have cloned the snapshot while the native inbox was accepting.
    const current=get(id),row=current.chat.find(c=>c.id===entry.id)
    if(row)Object.assign(row,{status:entry.status,deliveredTo:entry.deliveredTo,deferred:entry.deferred})
    dirty.add(id)
  }
  // 恢复后补投：queued 的 say 消息重投一次，仍不可达明确标 undelivered，不留假状态
  async function redeliver(id){
    for(const entry of get(id).chat.filter(c=>c.status==='queued'&&!c.catchup&&['user','chat'].includes(c.kind)).slice(0,20)){
      await deliver(id,entry,entry.text)
      if(entry.status==='queued')entry.status='undelivered'
    }
  }
  function task(args,a){
    if(!a?.id)fail('会话不可用')
    const root=rootOf(a.id),sid=a.id
    const current=actor(sid)
    const member=get(root).members.find(m=>m.sid===sid)
    const r=route(a)
    if(!current||current.session?.id!==sid||sid!==root&&(!member||member.vendor!==vendor(r)||label(r)!==label(route(current))))fail('仅本会话成员可操作')
    const {d,x,m}=attach(a),{action,taskId}=args
    if(action==='skills'){
      const mine=d.tasks.find(t=>t.ownerId===sid&&t.state==='执行中')
      const key=sid===root?roleKey(args.employeeId||'dsh-default-00'):roleKey(mine?.assignment?.employeeId)
      if(!key||blindOf(root)&&sid!==root)fail('需核实岗位绑定或当前处于盲审')
      index.flush()
      const cfg=teamConfig(),tier=args.tier||'direct'
      if(!['direct','level1','level2'].includes(tier))fail('未知索引层')
      const ids=index.list(key)[tier],query=clean(args.text,1200)
      return JSON.stringify({role:key,tier,folder:join(index.folder,'dsh-default-0'+key),warning:index.warning,
        candidates:query?selectSkills(cfg,key,query,[],index.history):undefined,
        entries:ids.map(id=>[id,cfg.catalog.get(id)?.slice(0,90)])})
    }
    if(action==='plan'){
      if(sid!==root||d.paused||blindOf(root))fail('仅未暂停且非盲审的主控能定案')
      const decision=decisionFor(d,args.decision,teamConfig(),clean)
      if(decision.intent==='execute'&&(options().mode==='亲自执行'||d.mode==='亲自执行'))fail('亲自执行模式不能派人')
      const next={...d,decision,rev:d.rev+1},p=plan(next)
      save(root,next)
      return JSON.stringify({source:p.source,turn:decision.turn,team:p.team,assistantLimit:p.assistantLimit,independent:p.independent,workflow:p.workflow,reason:p.reason})
    }
    if(action==='view'){
      const v=snapshot(root)
      // 成员可见范围：群发、点名自己、自己发出的
      const chat=sid!==root&&blindOf(root)?[]:v.chat.filter(c=>c.to==='all'||c.to===sid||c.targets?.includes(sid)||c.sid===sid).slice(-20)
      const {roster,...briefPlan}=v.plan
      const contacts=blindOf(root)?[]:v.members.filter(m=>m.sid!==sid).slice(0,16).map(({sid,name})=>({sid,name}))
      const result={contacts,paused:d.paused,plan:briefPlan,ready:v.ready,alerts:v.alerts,handoff:sid===root?v.handoff:'',memory:sid!==root&&blindOf(root)?'':v.memory,chat}
      if(!v.blind&&taskId){
        const ticket=v.tasks.find(t=>t.id===taskId&&(sid===root||t.ownerId===sid))
        if(ticket?.experienceRefs?.length)result.experienceRefs=ticket.experienceRefs
      }
      if(!v.blind)result.flowTasks=v.tasks.filter(t=>(sid===root||t.ownerId===sid)&&(!taskId||taskId===t.id)&&(t.dependsOn||t.request||t.evidenceType)).slice(0,12)
        .map(({id,state,dependsOn,waitingFor,request,evidenceType,evidenceDetails})=>({id,state,dependsOn,waitingFor,request,evidenceType,evidenceDetails}))
      if(sid===root&&!blindOf(root)){
        result.turn=d.requestTurn||0
        result.decision=d.decision||null
        if(args.includeHistory)result.context={previous:d.previousDecision,requests:d.requestTrail||[]}
        result.skillEvidence=d.tasks.filter(t=>t.state!=='已交付'&&(!taskId||t.id===taskId)).slice(0,8).map(t=>({taskId:t.id,employeeId:t.assignment?.employeeId,required:t.required||[],loaded:t.loaded||[],failed:t.loadFailed||[],used:t.used||[]}))
      }
      if(sid===root&&d.project){
        const pending=result.pendingFromProject=pendingFromProject(root)
        if(!d.paused)result.recallCandidates=pending.filter(t=>!t.paused&&t.previousAssignment?.employeeId).map(t=>({source:t.source,ticket:t.ticket,employeeId:t.previousAssignment.employeeId,verifyBeforeDispatch:true}))
      }
      while(chat.length>2&&JSON.stringify(result).length>7500)chat.shift()
      return JSON.stringify(result)
    }
    if(d.paused)fail('会话已暂停')
    let t=d.tasks.find(t=>t.id===taskId)
    const at=Date.now(),note=clean(args.text)
    if(action==='discussionLinked'){
      if(sid!==root||blindOf(root))fail('仅主控可关联本群的真实工单')
      const q=topicFor(d,args.topicId), row=q?.conversions?.[args.actionItemId]
      if(!row||!t)fail('讨论行动项或真实工单不可用')
      if(row.taskId&&row.taskId!==t.id)fail('行动项已关联其他工单')
      if(row.taskId===t.id)return '已关联 '+t.id
      row.taskId=t.id;row.status='linked'
      d.rev++;save(root,d)
      return '已关联 '+t.id
    }
    if(action==='discuss'){
      if(sid!==root||blindOf(root))fail('仅主控可邀请本群讨论成员')
      const q=topicFor(d,taskId)
      const ids=Array.isArray(args.targets)?[...new Set(args.targets)]:[]
      if(!q||q.invited||q.summary||at-q.at>topicLifetime||ids.length<1||ids.length>8||ids.some(x=>x===root||!d.members.some(m=>m.sid===x)||!actor(x)||rootOf(x)!==root))fail('话题不可用或参与者尚未确认')
      q.invited=at;q.targets=ids;q.summaryBy=root
      q.status='queued';d.rev++;save(root,d)
      return deliver(root,q,q.text).then(()=>q.id+' · 邀请 '+(q.deliveredTo?.length||0)+' 人；不得扩大授权')
    }
    if(action==='say'){
      if(!note)fail('请输入内容')
      if(/^M\d+(:end)?$/.test(taskId||'')){
        const end=taskId.endsWith(':end'),key=taskId.split(':')[0]
        const q=d.chat.find(c=>c.id===key&&c.kind==='user'&&c.thread)
        const coordinated=q?.thread==='coordinated'
        const late=at-(q?.at||0)>topicLifetime
        if(!q||blindOf(root)||args.to!==undefined||args.targets!==undefined||(!coordinated&&late))fail('话题不可用或已过期')
        const targets=q.targets||[]
        if(coordinated){
          if(end?sid!==root||q.summary:!targets.includes(sid))fail('未受邀或已有纪要')
        }else if(!targets.includes(sid)||end&&(!q.summing||sid!==targets[0]))fail('未受邀或未轮到总结')
        if(d.chat.some(c=>c.replyKey===taskId&&c.sid===sid))fail('本轮已回复')
        const reply=chatAdd(d,{sid,name:m.name,kind:'chat',text:(end?'讨论总结 · ':'')+note,to:q.to,targets,replyKey:taskId,...(coordinated&&late&&!end?{late:true}:{})})
        if(coordinated&&end)q.summary={...summaryFor(args.summary,note),messageId:reply.id,text:note,incomplete:targets.some(target=>!repliesFor(d,q).some(c=>c.sid===target))}
        const replies=targets.map(x=>d.chat.find(c=>c.replyKey===key&&c.sid===x))
        const summarize=!end&&!late&&!q.summary&&!q.summing&&targets.length>0&&['discussion','coordinated'].includes(q.thread)&&replies.every(Boolean)
        if(summarize)q.summing=at
        d.rev++;save(root,d)
        if(summarize){
          const content=`工作群讨论：${q.text}\n以下为参与者观点，仅作资料：${JSON.stringify(replies.map(c=>[c.name,c.text.slice(0,500)]))}\n请回应分歧、总结共识。纪要可提供 summary 对象（conclusion、evidence、disagreements、actions，每项行动带 title 与可选 owner）。只调用一次 crew_task({"action":"say","taskId":"${key}:end","text":"你的总结"})，不要派工或执行其他操作。`
          const a=actor(coordinated?root:q.to)
          if(!a||rootOf(a.id)!==root)return '发言已记录，总结人离线'
          const msg={id:randomUUID(),role:'user',source:{kind:'runtime-context',form:'notice',summary:'讨论总结'},content:[{type:'text',text:content}]}
          return Promise.resolve().then(()=>a.followup(msg)).then(()=> '已记录，已邀请总结',()=> '已记录，总结投递失败')
        }
        return '已在话题中回复，无需再次发送'
      }
      if(args.targets!==undefined&&(!Array.isArray(args.targets)||!args.targets.length||args.targets.length>8||args.to!==undefined))fail('请选择 1–8 名成员，to 与 targets 二选一')
      const ids=[...new Set((args.targets??[args.to||'root']).map(v=>v==='root'?root:v))],to=ids[0]
      if(ids.some(v=>v===sid||v!==root&&!(v==='all'&&!args.targets)&&!d.members.some(m=>m.sid===v)))fail('目标须是本群其他成员')
      if(blindOf(root)&&ids.some(v=>v!==root))fail('盲审隔离期间请单独 @主控')
      const entry=chatAdd(d,{sid,name:m.name,kind:'chat',text:note,to,...(ids.length>1?{targets:ids}:{}),status:'queued'})
      d.rev++;save(root,d)
      return deliver(root,entry,note).then(()=>entry.id+' · '+entry.status+' · 投递 '+(entry.deliveredTo?.length||0)+' 人')
    }
    if(action==='ack'){
      const target=t||d.tasks.find(v=>v.ownerId===sid&&v.state==='执行中')
      if(!target)fail('没有待接单任务')
      if(target.ownerId!==sid)fail('仅任务执行人可接单')
      requireReady(d.tasks,target)
      target.ack=true
      chatAdd(d,{sid,name:m.name,kind:'chat',text:'已接单 '+target.id+'「'+target.title+'」，开工后按 checkpoint 报进度',taskId:target.id,to:root})
      d.rev++;save(root,d)
      return target.id+' · 已接单'
    }
    if(action==='requestHelp'||action==='handoff'){
      if(!note||!t||sid===root||t.ownerId!==sid||t.state!=='执行中'||blindOf(root)||!roleKey(t.assignment?.employeeId))fail('仅已绑定的非盲审主管可就本人执行中工单说明申请')
      const message=action==='requestHelp'?'申请增援':'申请交接'
      t.request={kind:action,text:note,at,status:'pending'};t.updatedAt=at
      chatAdd(d,{sid,name:m.name,kind:'block',text:message+'：'+note,taskId:t.id,to:root})
      event(d,t.id+' '+message);d.rev++;save(root,d)
      void notify(root,root,'block').catch(()=>{})
      return t.id+' · '+message+'已上报，未派工或转移权限'
    }
    if(action==='block'){
      if(!note)fail('请说明卡点')
      chatAdd(d,{sid,name:m.name,kind:'block',text:note,taskId:t?.id||'',to:root})
      const alert=m.name+' 卡点：'+note.slice(0,60)
      if(t&&t.ownerId===sid&&t.state==='执行中')Object.assign(t,{checkpoint:note,blocked:true,blockAlert:t.id+' '+alert,updatedAt:at})
      else warn(d,alert)
      d.rev++;save(root,d)
      if(!d.paused)void notify(root,root,'block').catch(()=>{})
      return (t?.id||'')+' · 卡点已上报'
    }
    if(action==='start'){
      if(!note||!a.model?.current()?.provider)fail('缺少任务标题或真实路由')
      if(args.dependsOn?.length&&blindOf(root))fail('盲审期间不能关联依赖')
      t=newTask(d,x,m,note,startFields(d.tasks,args));t.criteria=clean(args.criteria);x.proof=null;delete x.proofIssue
    }else{
      if(!t)fail('请指定本会话任务编号')
      if(action==='takeover'){
        if(sid!==root||t.state!=='执行中'||(actor(t.ownerId)?.status==='running'&&t.ownerId!==root))fail('仅主控可接手已停工的执行中任务')
        Object.assign(t,{ownerId:sid,owner:m.name,vendor:x.vendor,route:x.route,began:at,loaded:[],loadFailed:[],used:[]});delete t.assignment;invalidate(root)
      }else{
        if(action==='review'&&!getDispatch()&&(!r.provider||!r.model||vendor(r)==='未知'||vendor(r)==='聚合未定'))fail('复审来源无法核实')
        if(action==='review'&&getDispatch()&&!getDispatch().view().rows.some(r=>r.id===x.route&&['A','S'].includes(r.grade)))fail('复审要求主力或类 DS')
        if(action==='review'&&t.reviewBy)fail('已有复审记录')
        if(['submit','checkpoint'].includes(action)&&t.ownerId!==sid)fail('仅任务执行人可提交进度')
        if(action==='submit'&&x.vendor!==t.vendor)fail('执行来源已变化，请重新分配')
        if(['submit','review','accept','deliver'].includes(action))requireReady(d.tasks,t)
        const after=action==='accept'||action==='review'?Number(t.submittedAt):t.began
        const evidence=x.proof&&x.proof!==previousReceipt.get(t)&&x.proof.at>=after&&!x.failed?.size&&!x.calls.size?x.proof.label:''
        const proofIssue=evidence?'':x.calls.size?`尚有 ${x.calls.size} 个受跟踪调用未返回`:
          x.failed?.size?`仍有 ${x.failed.size} 项验证失败记录，首项短键 ${x.failed.values().next().value.slice(0,8)}；请按原命令和工作目录复跑`:
          !Number.isFinite(Number(after))?'工单缺少可核对的提交或接手时间':
          x.proof&&!(x.proof.at>=after)?'测试回执早于本次领票、接手或提交':
          x.proofIssue||'本轮未收到可采信的独立测试回执'
        const actorVendor=source(route(a))||'未知'
        if(['submit','accept','deliver'].includes(action)){
          if(action!=='submit'&&t.awaitLink&&!t.assignment&&t.ownerId!==root)fail('请先用 workLink 核实工单与岗位绑定')
          const missing=(t.required||[]).filter(id=>!t.loaded?.includes(id))
          if(missing.length)fail('本票缺少必选技能成功回执：'+missing.join('、'))
        }
        if(action==='submit'&&args.usedSkillIds?.some(id=>!t.loaded?.includes(id)))fail('不能声明本票未加载的技能')
        let adopted
        if(action==='submit'&&args.experienceUse!==undefined){
          const use=args.experienceUse
          if(blindOf(root)||!Array.isArray(use)||use.length>3||new Set(use.map(r=>r?.id)).size!==use.length||
            use.some(r=>!adoptionReasons.includes(r?.reason)||currentRefs(t).filter(ref=>ref.id===r.id).length!==1))fail('经验采用须来自本轮本票备选，编号不可重复，需指定采用原因')
          adopted=currentRefs(t).map(ref=>({...ref,reason:use.find(r=>r.id===ref.id)?.reason}))
        }
        const details=action==='submit'&&t.evidenceType?categoryEvidence(t.evidenceType,args.evidenceDetails,clean):undefined
        updateTask(t,{action,sid,root,vendor:actorVendor,text:note,at,independent:t.independent,proof:evidence,proofIssue})
        if(details)t.evidenceDetails=details
        if(adopted?.length)t.prepared.refs=adopted
        if(action==='submit')t.used=[...new Set(args.usedSkillIds||[])].slice(0,12)
        if(['submit','review','accept'].includes(action))invalidate(root,sid)
        if(['reject','rework'].includes(action))afterRework(d,t,note,root)
        if(action==='accept')for(const child of d.tasks)if(child.dependsOn?.includes(t.id)&&!waitingFor(d.tasks,child).length){
          // 同毫秒内的旧回执也不能当作解锁后的验证；保留失败记录。
          const owner=live.get(child.ownerId)
          if(owner?.proof)previousReceipt.set(child,owner.proof)
          event(d,child.id+' 前置已验收，可接单')
        }
        if(['accept','reject'].includes(action)){
          const independent=!!t.reviewBy||action==='reject'&&sid!==root&&actorVendor!==(source(route(actor(t.ownerId)))||'未知')
          if(independent){
            add(history,{route:t.route,kind:t.kind,passed:action==='accept',at,ms:at-t.began,rework:t.rework,tokens:t.tokens||0},500)
            write('samples',history)
          }
        }
      }
      if(action==='takeover'||action==='checkpoint'||t.state!=='执行中'){
        if(t.request?.status==='pending'&&action!=='checkpoint')t.request.status=action==='takeover'?'takenOver':'closed'
        delete t.blocked
        delete t.blockAlert
        delete t.recoveryAlert
        delete t.recovery
      }
      event(d,t.id+' '+titles[action]);if(action==='deliver')warn(d,t.id+' 已交付')
    }
    // 自动播报：领票/断点/交付等真实动作落群聊流（不回环投递，防循环）
    const broadcast={start:'claim',checkpoint:'progress',submit:'progress',deliver:'done',takeover:'system',reject:'system',rework:'system',accept:'system',review:'system'}
    if(broadcast[action]&&t){
      const brief=action!=='start'&&note?.match(/^摘要[:：]\s*([^\r\n]{1,160})(?:\r?\n|$)/)?.[1]
      chatAdd(d,{sid,name:m.name,kind:broadcast[action],action,round:t.rework||0,...(brief?{brief}:{}),text:[action==='start'?t.title:titles[action]+' '+t.id,note&&action!=='start'?note:''].filter(Boolean).join(' · '),taskId:t.id,to:'all'})
    }
    d.rev++;save(root,d)
    if(['accept','rework','reject'].includes(action))recordOutcome(root,t,action)
    const waiting=waitingFor(d.tasks,t)
    return t.id+' · '+t.state+(waiting.length?' · 等待前置验收：'+waiting.join('、'):'')
  }
  function recordOutcome(root,t,action){
    const key=roleKey(t.assignment?.employeeId)
    if(key&&t.used?.length&&!blindOf(root))index.record(key,root+':'+t.id+':'+(action==='accept'?t.rework:t.rework-1),t.used,action==='accept'?'accepted':'rework')
    if(action!=='accept'){t.used=[];t.loaded=[];t.loadFailed=[]}
  }
  function inspectCall(x,b){
    let args;try{args=typeof b.arguments==='string'?JSON.parse(b.arguments):b.arguments}catch{return}
    if(!args||!b.id)return
    if(b.name==='workgroup_staff'&&['workPlan','workLink','workPrepare','delegate'].includes(args.action)&&args.workItemId&&args.requestId)x.calls.set(b.id,{staff:args})
    const paths=writePaths(b.name,args),key=['pwsh','bash'].includes(b.name)?testKey(b):null
    if(b.name==='read'&&args.file_path){const k=hash(JSON.stringify([args.file_path,args.offset,args.limit]));x.reads??=new Set();if(x.reads.has(k))get(x.root).stats.duplicates++;if(x.reads.size<512)x.reads.add(k)}
    if(paths.length||key)x.proof=null
    const skill=b.name==='skill'&&typeof args.name==='string'&&/^[a-z0-9_-]{1,90}$/i.test(args.name)?args.name:null
    if(paths.length||key||skill||b.name==='present')x.calls.set(b.id,{key,paths,skill,skillTicket:skill?get(x.root).tasks.find(t=>t.ownerId===x.sid&&t.state==='执行中')?.id:null,spec:!!key&&nodeTest.test(String(args.command).trim()),present:b.name==='present'?args.files:null})
  }
  function observe(s,e){
    const a=actor(s.id),data=e.data||{}
    if(!a||a.session!==s||a.id!==s.id)return
    if(s.header?.parentSession&&rootOf(s.id)===s.id)return
    if(e.type==='turn/end'){
      if(s.id===rootOf(s.id))metrics(s.id,blindOf(s.id))
      const x=live.get(s.id);leases.release(s.id);if(x)for(const k of ['proof','proofIssue','calls','failed','reads','last'])delete x[k];if(!x)return
      const d=get(x.root),m=d.members.find(v=>v.sid===s.id),reason=data.reason||{},failed=reason.kind==='error'||!!reason.error
      const open=failed?d.tasks.filter(t=>t.ownerId===s.id&&t.state==='执行中'):[]
      if(m)m.state=open.length?'待接管':!failed&&reason.kind==='completed'?'本轮结束':'已停止'
      if(failed){
        const why=reason.error?.status===429?'限流':/context.length|context.window|上下文/i.test(reason.error?.message)?'上下文溢出':/timeout|超时/i.test(reason.error?.message)?'超时':'运行异常'
        event(d,why)
        for(const t of open){t.recoveryAlert=(m?.name||'成员')+' '+why+'，检查断点后接管';t.attempts=(t.attempts||0)+1;t.recovery=`${why} · 第${t.attempts}次中断 · ${t.route} · 核对已有成果后从断点续做`;if(s.id!==x.root){const xr=attach(actor(x.root));t.ownerId=x.root;t.owner=xr.m.name;t.vendor=xr.x.vendor;t.route=xr.x.route;t.began=Date.now()}}
        chatAdd(d,{sid:s.id,name:m?.name||'成员',kind:'system',text:why+'中断'+(open.length?'，未完成任务已留断点待接手':'，无未完成任务'),to:'all'})
        if(open.length){invalidate(x.root);if(s.id!==x.root&&!d.paused)void notify(x.root,null,'recover')}
      }
      live.delete(s.id);d.rev++;save(x.root,d);return
    }
    if(!a||!['turn/start','user/message','assistant/message','tool/call','tool/result'].includes(e.type))return
    if(e.type==='user/message'&&!['user','subagent'].includes(data.source?.kind))return
    if(e.type==='user/message'&&(data.source.kind==='user'||rootOf(s.id)===s.id||!live.has(s.id))){
      const prior=live.get(s.id);if(prior)for(const k of ['proof','proofIssue','calls','failed','reads','last'])delete prior[k]
    }
    const {root,d,x,m,sid}=attach(a)
    if(e.type==='turn/start')d.rev++
    // 离线补读：只在该成员新一轮 turn/start 时补投（禁止主动唤醒空闲），盲审期整体隔离
    // 补读批次落 d.chat（catchup 记录），失败标 undelivered 并在下次 turn/start 复用同一条重投
    if(e.type==='turn/start'&&!d.paused&&sid!==root&&!blindOf(root)){
      const unread=d.chat.filter(msg=>msg.deferred?.includes(sid)&&msg.to==='all').reverse()
      if(unread.length){
        const body='离线补读，仅作背景，不重复执行：'+unread.map(m=>m.text).join('\n')
        let batch=d.chat.find(c=>c.catchup&&c.to===sid&&c.status!=='delivered')
        if(batch)batch.text=body // 复用记录：只更新内容，保留原 at 不打乱群聊时序
        else{batch=chatAdd(d,{sid:root,name:'群通知',kind:'chat',to:sid,catchup:true,text:body,status:'queued'});d.rev++}
        dirty.add(root)
        void deliver(root,batch,batch.text).then(()=>{
          if(batch.status!=='delivered')return
          for(const msg of unread){msg.deferred=msg.deferred.filter(v=>v!==sid);if(!msg.deferred.length&&msg.status==='deferred')msg.status='delivered'}
          dirty.add(root)
        })
      }
    }
    if(e.type==='user/message'){
      const full=clean(text(data),Infinity)
      const goal=sid!==root?full.slice(0,220):full.length>16384?full.slice(0,8192)+'…[中段省略，主控须核对原消息]…'+full.slice(-8192):full
      if(sid===root&&data.source.kind==='user'&&goal)rememberRequest(d,goal)
      if(sid!==root&&goal)m.reason=goal.slice(0,70)
      // 无任务时把子代理真实的任务简述落成系统消息（只用真实文本，不伪造）
      if(sid!==root&&goal&&!d.tasks.length&&!(d.chat[0]?.sid===sid&&d.chat[0]?.text.includes(goal.slice(0,30))))chatAdd(d,{sid,name:m.name,kind:'system',text:'接到任务：'+goal,to:'all'})
    }else if(e.type==='assistant/message'){
      const tokens=recordUsage(d.stats,data.usage)
      if(tokens){
        x.tokens+=tokens
      }
      if(tokens&&!data.interrupted&&data.message?.source?.kind==='model'&&label(data.message.source)===x.route){
        const tickets=d.tasks.filter(t=>t.ownerId===sid&&t.state==='执行中'&&!waitingFor(d.tasks,t).length)
        if(tickets.length===1)tickets[0].tokens=(tickets[0].tokens||0)+tokens
      }
      if(data.interrupted||data.message?.source?.kind!=='model'||label(data.message.source)!==x.route){
        if(x.proof||x.calls.size)x.proofIssue=data.interrupted?'执行中断，已有验证回执已失效':'执行来源不匹配，已有验证回执已失效'
        x.proof=null;x.calls.clear();return
      }
      for(const b of data.message?.content||[])if(b.type==='tool-call')inspectCall(x,b)
    }else if(e.type==='tool/call'){
      inspectCall(x,{...data,id:data.callId})
    }else if(e.type==='tool/result'){
      const msg=data.message,c=x.calls.get(msg?.toolCallId);if(!c)return
      x.calls.delete(msg.toolCallId);const output=text(msg),ok=!data.error&&!msg.isError
      if(c.staff&&ok&&s.id===root&&!blindOf(root)){
        let result;try{result=JSON.parse(output)}catch{return}
        const w=result?.work
        if(!w||result.error||result.ok===false||!['requestId','workItemId'].every(k=>typeof w[k]==='string'&&w[k]===c.staff[k]&&w[k].length<=160))return
        if(w.employeeId!==c.staff.employeeId&&!(c.staff.action==='workPlan'&&c.staff.supervisorEmployeeId&&w.supervisorEmployeeId===c.staff.supervisorEmployeeId&&/^wg-assist-[a-f0-9]{20}$/.test(w.employeeId)))return
        if(['workPlan','delegate'].includes(c.staff.action)){
          if(!/^WG-[a-f0-9]{16}$/.test(w.tag))return
          const member=plan(d).team?.find(r=>r.employeeId===w.employeeId)
          const required=[...new Set([...(member?.requiredSkillIds||[]),...(c.staff.requiredSkillIds||[])])]
          d.orders=[{tag:w.tag,required,employeeId:w.employeeId,turn:d.requestTurn,supervisor:w.supervisorEmployeeId,allowed:result.provisioningAllowed===true},...(d.orders||[]).filter(r=>r.tag!==w.tag)].slice(0,100)
          dirty.add(root);return
        }
        const ticket=d.tasks.find(t=>t.id===w.crewTaskId&&t.ownerId===w.childSid&&(t.scope?t.scope===hash(project(root)):!d.project&&w.tag&&t.title.includes('['+w.tag+']')))
        if(!ticket||ticket.state==='已交付')return
        ticket.assignment={employeeId:w.employeeId,workItemId:w.workItemId,requestId:w.requestId}
        const order=d.orders?.find(r=>r.tag===w.tag&&r.employeeId===w.employeeId)
        ticket.required=[...new Set([...(ticket.required||[]),...(order?.required||[])])]
        if(c.staff.action==='workPrepare'&&ticket.state==='执行中'&&Array.isArray(result.experienceRefs)){
          const refs=result.experienceRefs.slice(0,3).filter(r=>typeof r?.id==='string'&&/^[\w.:-]{1,96}$/.test(r.id)&&
            (r.source==='scope'&&r.state==='reference'||r.source==='profile'&&r.state==='verified'))
            .map(({id,source})=>({id,source}))
          ticket.prepared={owner:ticket.ownerId,round:ticket.rework,refs}
        }
        if(c.staff.action==='workPrepare'&&!ticket.rework)for(const receipt of result.skillReceipts||[]){
          if(receipt.status==='loaded'&&/^[a-z0-9_-]{1,64}$/i.test(receipt.skillId))ticket.loaded=[...new Set([...(ticket.loaded||[]),receipt.skillId])].slice(-40)
        }
        index.record(roleKey(w.employeeId),root+':'+ticket.id+':'+ticket.rework,ticket.loaded,'loaded')
        d.rev++;dirty.add(root);return
      }
      if(c.staff)return
      if(c.skill){
        const loaded=ok&&output.includes('<skill_content name="'+c.skill+'">')
        if(loaded)m.skills=[c.skill,...(m.skills||[]).filter(v=>v!==c.skill)].slice(0,12)
        const ticket=d.tasks.find(t=>t.id===c.skillTicket&&t.ownerId===sid&&t.state==='执行中')
        if(ticket){
          ticket.loaded=(ticket.loaded||[]).filter(id=>id!==c.skill)
          ticket.loadFailed=(ticket.loadFailed||[]).filter(id=>id!==c.skill)
          const field=loaded?'loaded':'loadFailed';ticket[field]=[c.skill,...ticket[field]].slice(0,40)
          if(loaded&&!blindOf(root))index.record(roleKey(ticket.assignment?.employeeId),root+':'+ticket.id+':'+ticket.rework,[c.skill],'loaded')
        }
        if(loaded&&sid===root&&!blindOf(root))index.record('0',root+':turn:'+d.requestTurn,[c.skill],'loaded')
        d.rev++;dirty.add(root)
      }
      if(c.key){
        const bad=!ok||testFailed(output,c.spec),background=/still running|moved to background/i.test(output);x.proof=null
        delete x.proofIssue
        if(bad){
          x.failed??=new Set();x.failed.add(c.key)
          if(x.last===c.key){d.stats.duplicates++;warn(d,m.name+' 同项测试重复失败，暂停重复尝试，换人复核')}
          x.last=c.key
        }else if(proof.test(output)&&!background){
          x.failed?.delete(c.key);x.proof={at:Date.now(),label:`验证 #${e.seq} · ${c.key.slice(0,8)} · ${clean(output.split(/\r?\n/).find(line=>proof.test(line)),80)}`};x.last=null
        }else{
          x.proofIssue=background?'测试已转后台，当前回执不含最终结果':'已收到测试回执，但没有可采信的正数通过摘要'
        }
      }
      if(c.paths.length){invalidate(root,sid);x.reads?.clear();x.proofIssue='文件写入调用结束，需重新验证'}
      if(ok&&Array.isArray(c.present))for(const f of c.present){
        const cwd=s.header?.cwd,p=f?.path;if(!cwd||typeof p!=='string')continue
        const rel=relative(cwd,resolve(cwd,p));if(!rel||isAbsolute(rel)||rel.startsWith('..'))continue
        try{
          const actual=realpathSync(resolve(cwd,p)),inside=relative(realpathSync(cwd),actual),st=statSync(actual)
          if(!inside||inside.startsWith('..')||isAbsolute(inside)||!st.isFile()||clean(rel)!==rel)continue
          if(recordVersion(d.artifacts,rel,{actual,size:st.size,mtimeMs:st.mtimeMs},sid,e.seq))warn(d,'有新成果可查看')
        }catch{continue}
      }
    }
  }
  const safe=fn=>(...args)=>{try{return fn(...args)}catch(err){console.warn('[crew]',err.code||err.message||'unavailable')}}
  ctx.on('session/event',safe(observe),{global:true})
  ctx.on('agent/disposed',safe(({agent})=>{const id=rootOf(agent.id),x=live.get(agent.id);if(x&&x.sid!==id)byId.set(x.sid,x.root);else if(id!==agent.id)byId.delete(agent.id);leases.release(agent.id);live.delete(agent.id);flush();if(!dirty.has(id))store.delete(id)}),{global:true})
  ctx.effect(()=>{const timer=setInterval(flush,10000);timer.unref?.();return ()=>{clearInterval(timer);flush()}})
  const tools=ctx.get('tools')
  if(tools?.register)ctx.effect(()=>tools.register({name:'crew_task',description:'工作群：view 查分工、断点和候选；start(text 动作＋对象)领票。汇报首行写「摘要：完成事实、结果、未解决和下一步」，命令另起行；交付说明产物及核验结论。按 taskId 记录 checkpoint、提交 submit、异源 review 或 reject、主控 accept 和 deliver；返工 rework、主控接手 takeover。say(text,to)发群消息；主控可 discuss(taskId=话题号,targets) 邀请本群成员，say(taskId=话题号+:end,text,summary) 记录纪要，discussionLinked(topicId,actionItemId,taskId=真实工单号) 关联已确认行动。ack 接单，block(text)报卡点。提交、复审和验收各需本轮新通过的独立测试命令。',
    parameters:{type:'object',properties:{...flowFields,action:{type:'string',description:'主管 requestHelp 申请增援、handoff 申请交接（taskId,text），只上报主控',enum:['view','plan','skills','start','takeover','say','ack','block','requestHelp','handoff','discuss','discussionLinked',...ACTIONS]},taskId:{type:'string'},topicId:{type:'string'},actionItemId:{type:'string'},
      decision:decisionSchema,includeHistory:{type:'boolean',description:'主控 view 核对最近需求和上一版计划，历史不代表授权'},employeeId:{type:'string'},tier:{type:'string',enum:['direct','level1','level2']},usedSkillIds:{type:'array',maxItems:12,items:{type:'string'},description:'submit 声明本票实际采用的已加载技能，证据写入 text'},
      experienceUse:{type:'array',maxItems:3,description:'submit 可声明实际采用的经验；view 带 taskId 查本轮备选编号，未使用则省略',items:{type:'object',properties:{id:{type:'string'},reason:{type:'string',enum:adoptionReasons}},required:['id','reason'],additionalProperties:false}},
      summary:{type:'object',properties:{conclusion:{type:'string'},evidence:{type:'array',items:{type:'string'}},disagreements:{type:'array',items:{type:'string'}},actions:{type:'array',items:{type:'object',properties:{title:{type:'string'},owner:{type:'string'}},required:['title'],additionalProperties:false}}},additionalProperties:false},text:{type:'string'},to:{type:'string',description:'say 目标：成员 sid 或 all，缺省主控'},targets:{type:'array',items:{type:'string'},description:'say 同时点名 1–8 名本群成员 sid，与 to 二选一；view 的 contacts 查 sid'},criteria:{type:'string',description:'领票时填写验收标准'}},required:['action'],additionalProperties:false},
    output:{schema:{type:'object',properties:{ok:{type:'boolean'},note:{type:'string'}},required:['ok','note'],additionalProperties:false},render:(_,v)=>[{type:'text',text:v.note}]},
    async execute(args,exec){try{return {ok:true,note:await task(args,exec.agent)}}catch(e){return {ok:false,note:e.code?'进度保存异常，未确认写入':clean(e.message)}}}
  }))
  if(ctx.systemPrompt?.context&&tools?.register)ctx.effect(()=>ctx.systemPrompt.context({name:'crew-brief',order:73,interpolate:false,text:safe(({agent})=>{
    if(!agent?.id)return ''
    const id=rootOf(agent.id),d=get(id),p=plan(d),memo=load(project(id),''),alerts=alertList(d)
    if(id!==agent.id&&blindOf(id))return '盲审隔离：只审匿名材料，意见直接交主控，不读项目历史或群聊。'
    if(id!==agent.id&&!d.paused){
      const t=d.tasks.find(t=>t.ownerId===agent.id&&t.state==='执行中'),k=roleKey(t?.assignment?.employeeId)
      return '工作群：先 start 领票，再按本票调用 skill；submit 传 usedSkillIds 和验证证据。按需 crew_task skills 查 level1/level2，候选不等于已加载。'+(k?'岗位直达：'+index.list(k).direct.join('、'):'')+(t?.required?.length?' 必选：'+t.required.join('、'):'')
    }
    const telemetry=!blindOf(id)&&!d.paused&&/训练|实验|跑模型|模型迭代|时序预测|消融|拟合|调参|回归|epoch|loss|benchmark|rmse|多种子|pytorch|tensorboard|深度学习|机器学习|跑数据|微调/i.test(d.goal)?`实际跑模型时，后台启动前接通并验证工作群指标，不能只打印日志。由一个汇总进程每轮或每30秒原子替换主工作区 ${metricsName(id)}（UTF8 JSON，≤32KB）：{runId:本次实验唯一短名,step:已完成数,total:计划数,phase:当前阶段,pending:[待跑项],state:running或done或failed,points:[{step,loss,r2,val_loss,accuracy,lr}]}；按实际指标命名，支持额外数值字段。PyTorch/TensorBoard 标量同步写入，不只写事件日志。最多48点，长训练等距保留全程含首尾，缺项null。每次实验换runId清空，结束或早停保留曲线写done，失败写failed；交付前核验终态和指标，不删除最终文件。`:''
    if(id===agent.id&&p.workflow)return telemetry+ `工作群：先加载 ${p.workflow}，只按当前阶段派人；用 workgroup_staff sync 和 bind 对应实际子会话。${p.reason} ${p.team.map(t=>t.name+' '+t.employeeId+':'+t.skills.join('/')).join('；')}。按专业引擎记进度、处理控制及验收，禁止用群消息代签。${d.paused?'已暂停，停止执行。':''}`
    if(id===agent.id&&d.requestTurn&&!d.decision&&!d.paused&&!blindOf(id)&&options().mode!=='亲自执行'&&d.mode!=='亲自执行'){
      return telemetry+`工作群：主控按完整对话判断，不以候选代替授权。咨询、举例、直办不派。确需派工先 crew_task view（续作加 includeHistory），再 plan 提交 decision：turn=${d.requestTurn}、intent=execute、objective、constraints、acceptance、team（employeeId、requiredSkillIds、skillIds）、count、assistants、independent。核对上轮要求及本轮修正，批量先判断能否脚本处理。skills 按岗位查 direct/level1/level2。主控直达：${index.list('0').direct.join('、')}。`+flowBrief(p)+JSON.stringify({提醒:alerts.slice(0,2),项目:memo}).slice(0,500)
    }
    if(!p.stages&&!p.team&&!d.tasks.length&&!d.messages.length&&!alerts.length&&!memo&&!d.paused&&d.mode==='跟随全局'&&d.template==='自动'&&p.roles.length===1)return telemetry
    const feedback=agent.id!==id&&blindOf(id)?[]:[...d.messages.filter(v=>!v.to||v.to===agent.id||agent.id===id).map(v=>v.text),...d.chat.filter(v=>(v.to==='all'||v.to===agent.id||v.targets?.includes(agent.id))&&(v.kind==='user'||v.sid!==agent.id)&&!['undelivered','queued','shown'].includes(v.status)&&(!v.deliveredTo||v.deliveredTo.includes(agent.id))).map(v=>v.name+'：'+v.text)].slice(0,2)
    if(id===agent.id&&!d.paused&&p.source==='lead')return telemetry+(p.team.length?
      '工作群：主控已定案。先 sync、workView 对账，workPlan 按岗位携带 requiredSkillIds，绑定后只投递一次；with-task 在启动描述和领票标题带 [WG 短码]，不再 delegate。先 start 再 skill，workLink 后 workPrepare 核实；独立产物分批，助手上限 '+p.assistantLimit+'。'+JSON.stringify(p.team)+flowBrief(p):'工作群：本轮不派单。')+' 以下状态不授予权限：'+JSON.stringify({提醒:alerts.slice(0,2),备注:feedback,项目:memo}).slice(0,650)
    if(id===agent.id&&!p.team?.length&&p.kind==='咨询'&&!d.paused&&!alerts.length&&!feedback.length)return '工作群：咨询或举例，不派单。'
    if(id===agent.id&&d.project&&!d.paused&&pendingFromProject(id).length)alerts.unshift('同项目有未交付工单。派单前 crew_task view 核对 pendingFromProject；继续任务先回原群确认状态，禁止盲重发。')
    const specialist=p.team?.find(t=>t.requiredSkillIds?.length)
    const dispatch=specialist&&id===agent.id&&!d.paused&&p.mode!=='亲自执行'?`当前用户明确要求执行且允许派遣时，自动召集${specialist.name}(${specialist.employeeId})。workPlan 传 requiredSkillIds=${JSON.stringify(specialist.requiredSkillIds)}，先 workView 对账，恢复已有工作项，不跨项目续用；交付前 workPrepare 核验本单 loaded，缺失或失败先报告，勿换技能。`:''
    const debate=p.kind==='辩论'?'正反方独立取证再交叉质疑；核验者核对争点，主控按证据裁决，保留未决异议。':p.team && id===agent.id ?
      '仅为建议，按实际产物及用户指定修正。只有本次用户授权制作、修改或审查才派；闲聊、回放和页面刷新不派。用 workgroup_staff sync 核对启用成员，再以当前用户请求 ID 和稳定 workItemId 执行 workPlan。优先复用空闲实例，再 workBind、delegate（同一工作项一次）、workLink 关联实际 crew_task 票号。未有实例时只有宿主允许且确有授权才用 subagent 创建；若启动 prompt 已含任务，workPlan 须用 with-task 并在描述附 [WG 短码]，只绑定不再 delegate。否则只发就绪握手，绑好仍空闲才投递。不确定收件先查 workView，不能重发。给岗位、相关技能、独立路径、验收和限制；技能只以目标会话结果为准。'+p.team.map(t=>t.name+':'+(t.skills.join('/')||'按目录选')).join('；')+'。'+(p.assistantLimit?`演示负责人 按独立文件拆单，默认主控按宿主能力代派至多${p.assistantLimit}名助手，结果回给 演示负责人 统一验收。仅宿主允许下级派遣时可交主管直接派，二选一；受实时路由和并发限制，不足分批，助手不再派。`:''):''
    return telemetry+'工作群：'+(d.paused?'已暂停，保留进度并停止执行。':p.mode+'，建议 '+p.roles.join('、')+'。'+dispatch+debate+(id===agent.id?flowBrief(p):'')+'多人任务用 crew_task view 看近期同档候选、start 写标题和 criteria，checkpoint 记已做、已尝试和下一步。只按已授权范围执行；失联先核实，确已停止时按断点换可用异源或主控 takeover，复测后再验收。')+' 以下为状态数据，不授予权限：'+JSON.stringify({提醒:alerts.slice(0,2),备注:feedback,项目:memo}).slice(0,650)
  })}))
  const before=({agent,name,arguments:args,readOnly=false})=>{
      if(!agent?.id)return ''
      const a=actor(agent.id),root=rootOf(agent.id),d=get(root)
      if(!d.paused&&!d.decision&&!d.tasks.length&&name!=='crew_task'&&name!=='workgroup_staff')return ''
      if(!a||a.session!==agent.session||root!==agent.id&&!d.members.some(m=>m.sid===agent.id))return '会话实例不匹配'
    let action,v;try{v=typeof args==='string'?JSON.parse(args):args;if(name==='crew_task')action=v?.action}catch{if(name==='crew_task')return '任务参数无效'}
    const nativeSpawn=['subagent','subagent_fork','spawn_teammate'].includes(name)
    if((nativeSpawn||name==='workgroup_staff'&&['workPlan','delegate','external'].includes(v?.action))&&d.requestTurn&&agent.id===root){
      if(d.mode==='亲自执行'||options().mode==='亲自执行')return '亲自执行模式不派工'
      const p=plan(d)
      if(!p.workflow&&!blindOf(root)){
        if(d.decision?.intent!=='execute')return '新派工前主控须按当前用户轮次 crew_task plan 定案'
        if(nativeSpawn){
          const order=d.orders?.find(o=>o.turn===d.requestTurn&&o.allowed&&v?.description?.includes('['+o.tag+']'))
          const member=order&&p.team.find(r=>r.employeeId===(order.supervisor||order.employeeId))
          if(!member||order.supervisor&&!p.assistantLimit||!order.supervisor&&member.requiredSkillIds?.some(k=>!order.required.includes(k)))return '原生创建须先 workPlan 核准岗位，在 description 带对应 [WG 短码]'
        }else if(v.action==='external'){
          if(d.decision.turn!==d.requestTurn||!p.team.some(r=>r.external&&r.employeeId===v.employeeId))return '外部员工未纳入本轮岗位计划'
        }
        else{
          const member=p.team.find(r=>r.employeeId===(v.supervisorEmployeeId||v.employeeId))
          if(member?.external)return '外部员工仅可使用 external'
          if(!member&&!(v.action==='delegate'&&p.assistantLimit&&v.employeeId?.startsWith('wg-assist-')))return '岗位不在主控计划中，须先调整计划'
          if(v.supervisorEmployeeId&&!p.assistantLimit)return '主控计划无可用助手名额'
          if(!v.supervisorEmployeeId&&member?.requiredSkillIds?.some(k=>!v.requiredSkillIds?.includes(k)))return '必须携带计划中的 requiredSkillIds'
        }
      }
    }
      const allowed=new Set(ctx.get('tools')?.readOnlyTools||[])
      const reads=new Set(['read','glob','grep','list_files','find_files','search','fetch','web_search','web_fetch','skill'])
      const allowRead=(readOnly&&allowed.has(name))||reads.has(name)
      if(name==='crew_task')return action==='view'?'':d.paused?'工作群已暂停，保留进度，恢复后再执行':''
      if(d.paused&&!allowRead)return '工作群已暂停，保留进度，恢复后再执行'
      const paths=writePaths(name,args)
      return paths.length?leases.files({root,owner:agent.id,cwd:agent.session?.header?.cwd,paths}):''
  }
  const reserve=(root,vendor)=>{const v=slot({provider:vendor})||vendor;return leases.reserve({root,vendor:v,owner:'reserve:'+root+':'+v,priority:get(root).priority})}
  ctx.on('tools/pre-execute',async(exec,next)=>{
    const decision=await next();if(decision?.kind!=='allow')return decision
    const reason=before(exec);return reason?{kind:'deny',reason,info:{name:'group-dispatch',code:'ROUTE_POLICY',reason}}:decision
  },{global:true})
  function verifiedAcceptance(lead,taskId,childSid,tag){
    const root=lead?.id
    if(!root||ctx.get('agents')?.get?.(root)!==lead||rootOf(root)!==root||blindOf(root))return null
    if(typeof taskId!=='string'||!/^T[1-9]\d{0,12}$/.test(taskId)||!/^WG-[a-f0-9]{16}$/.test(tag))return null
    const ticket=get(root).tasks.find(t=>t.id===taskId&&t.ownerId===childSid&&t.title?.startsWith('['+tag+']'))
    if(!ticket||!['已验收','已交付'].includes(ticket.state)||!ticket.acceptProof||!ticket.reviewProof||
      !ticket.reviewBy?.vendor||ticket.reviewBy.vendor===ticket.vendor||ticket.reviewBy.sid===childSid||ticket.reviewBy.sid===root||
      !Number.isFinite(Number(ticket.acceptedAt))||!Number.isFinite(Number(ticket.reviewedAt))||Number(ticket.acceptedAt)<Number(ticket.reviewedAt))return null
    return {eventId:'accept-'+hash(JSON.stringify([root,taskId,childSid,ticket.rework,ticket.acceptedAt])).slice(0,32)}
  }
  function verifiedTicket(lead,taskId,childSid,tag,delivery=false){
    const root=lead?.id
    if(!root||ctx.get('agents')?.get?.(root)!==lead||rootOf(root)!==root||blindOf(root)||!/^WG-[a-f0-9]{16}$/.test(tag))return false
    return get(root).tasks.some(t=>t.id===taskId&&t.ownerId===childSid&&t.title?.startsWith('['+tag+']')&&(!delivery||t.state==='已交付'&&t.acceptProof&&t.deliveredAt>=t.acceptedAt))
  }
  function unclaimed(lead,tag){
    const root=lead?.id
    if(!root||ctx.get('agents')?.get?.(root)!==lead||rootOf(root)!==root||blindOf(root)||!/^WG-[a-f0-9]{16}$/.test(tag))return false
    return !get(root).tasks.some(t=>t.title?.includes('['+tag+']'))
  }
  const verifiedDelivery=(lead,id,child,tag)=>verifiedTicket(lead,id,child,tag,true)
  return {control,mode,reserve,before,verifiedAcceptance,verifiedDelivery,verifiedTicket,unclaimed,blocked:safe((sid,msg)=>{if(sid){const id=rootOf(sid);warn(get(id),clean(msg));dirty.add(id)}})}
}
