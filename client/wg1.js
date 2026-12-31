import {taskSummary,workBrief} from './brief.js'
// WG1 boundary. Only pass the active, authorized crew snapshot, never thread logs.
const local=(row,root)=>row && ['root','groupId'].every(k=>row[k]==null||row[k]===root)
const list=x=>Array.isArray(x)?x:[]
const valid=x=>typeof x==='string'&&x.length>0
const time=x=>Number.isSafeInteger(x)&&x>=0?x:null
const users=m=>m.kind==='user'||m.kind==='chat'
export function handoffs(s){
  if(!valid(s?.root)||s.blind||s.readOnly)return []
  const visible=currentRows(s.chat,s.root)
  const next={'待验收':'主控核对','已验收':'主控交付','已交付':'','退回':'执行者修改'}
  return list(s.tasks).filter(t=>local(t,s.root)&&!offHidden(t)&&valid(t.id)&&valid(t.ownerId)&&t.ownerId!==s.root).flatMap(t=>{
    const state=t.state==='执行中'&&(t.rework||t.review)?'退回':t.state
    if(!Object.hasOwn(next,state))return []
    const row=state!=='退回'&&visible.findLast(m=>valid(m.text)&&m.taskId===t.id&&m.sid===t.ownerId&&(m.round??0)===(t.rework??0)&&submitted(m))
    const result=row?.text||(state==='退回'?t.review||t.checkpoint:t.evidence)||''
    const brief=workBrief({text:row?result.replace(/^已提交\s*T\d+\s*·?\s*/,''):state==='退回'?result:'',brief:row?.brief,kind:'progress'})
    return [{...t,state,result,brief,ref:row?.id,next:next[state],at:time(t.updatedAt)||row?.at||0}]
  }).sort((a,b)=>Number(!!b.next)-Number(!!a.next)||b.at-a.at)
}
const EMPLOYEE_LEAD_PPT='dsh-default-08'
const firstTitle=(...terms)=>terms.find(x=>typeof x==='string'&&x.trim())?.trim()||''
const finished=new Set(['已验收','已交付','已取消','已关闭','completed','delivered','cancelled'])

export function memberSupervisor(member, members, root){
  if(member.sid===root||member.employeeId===EMPLOYEE_LEAD_PPT)return null
  const ids=new Map(members.map(m=>[m.sid,m]))
  const validParent=x=>valid(x)&&x!==root&&x!==member.sid&&ids.has(x)
  if(validParent(member.supervisorSid)&&valid(member.supervisorEmployeeId)&&ids.get(member.supervisorSid).employeeId===member.supervisorEmployeeId)return member.supervisorSid
  if(/^dsh-default-0[1-6]$/.test(member.employeeId))return null
  return validParent(member.parentId)?member.parentId:null
}

// Only bound employee IDs fold cards; an inactive historical instance never becomes an on-duty worker.
export function staffingView({root,team,room,reachable,blind=false}){
  const binding=new Map(blind?[]:list(room?.members).filter(m=>m.employee?.id).map(m=>[m.sid,m.employee]))
  const present=team.filter(m=>m.sid===root||m.live||reachable.has(m.sid))
  const relation=present.map(m=>({...m,employeeId:binding.get(m.sid)?.id}))
  const assistants=new Set(blind?[]:relation.filter(m=>memberSupervisor(m,relation,root)).map(m=>m.sid))
  const onDuty=new Set(present.filter(m=>!assistants.has(m.sid)&&binding.get(m.sid)?.status!=='disabled')
    .map(m=>m.sid===root?'session:'+root:binding.has(m.sid)?'employee:'+binding.get(m.sid).id:'session:'+m.sid))
  const roster=blind||room?.bound!==true?[]:[...new Map(list(room.employees).filter(e=>e?.id&&e.status==='active'&&e.id!=='dsh-default-07').map(e=>[e.id,e])).values()]
  const standby=roster.filter(e=>!onDuty.has('employee:'+e.id)&&e.id!==binding.get(root)?.id&&e.id!=='dsh-default-00')
  const groups=new Map()
  for(const m of team){
    const id=binding.get(m.sid)?.id
    const key=m.sid===root?'session:'+root:id&&!assistants.has(m.sid)?'employee:'+id:'session:'+m.sid
    if(!groups.has(key))groups.set(key,[])
    groups.get(key).push(m)
  }
  const rows=[...groups].sort(([,a],[,b])=>Number(b.some(m=>m.live||m.issue))-Number(a.some(m=>m.live||m.issue)))
  return { rows, standby, onDuty:onDuty.size, assistants:assistants.size, binding }
}

// The goal is a stable work-item title; the activity line is separately evidenced.
export function currentWork(team,crew,root,activity,label){
  const lead=team.find(m=>m.sid===root)
  const open=list(crew?.tasks).filter(t=>t&&!finished.has(t.state))
  const ticket=open.find(t=>t.state==='执行中')||open[0]
  if(!ticket)return {title:'暂无分派单',action:lead?.live?firstTitle(activity(lead),'主控处理中'):'',controllerWorking:!!lead?.live}
  const owner=team.find(m=>m.sid===ticket.ownerId)
  const title=firstTitle(crew?.goal,ticket.title,'任务目标未记录')
  const action=owner&&owner.live?firstTitle(activity(owner)):''
  return {title,action:action?(label(owner.sid)+' · '+action):'',controllerWorking:false}
}
export function createWG1(root){
  if(!valid(root))throw Error('缺少群标识')
  const seen=new Map()
  let seq=0,rev=-1,first=true,watermark=-1,previous=new Set()
  function update(s,now=Date.now()){
    if(!s||s.root!==root||s.blind||!Array.isArray(s.chat))throw Error('工作群不可用')
    if(Number.isSafeInteger(s.rev)&&s.rev<rev)return []
    const batch=[],history=first||s.replay===true
    function emit(type,key,actorId,taskId,payload,at,replay=history){
      const hash=JSON.stringify([actorId,taskId,payload])
      if(seen.get(key)===hash)return
      seen.set(key,hash)
      batch.push({id:JSON.stringify([root,++seq]),seq,at:time(at)??now,type,actorId,taskId,payload,replay})
    }
    emit('self','self','user:'+root,null,{})
    const members=list(s.members).filter(m=>local(m,root)&&valid(m.sid))
    const ids=new Set([root,...members.map(m=>m.sid)])
    for(const id of previous)if(!ids.has(id)){
      emit('leave','leave:'+id,id,null,{},now)
      seen.delete('member:'+id)
    }
    previous=ids
    for(const m of members){
      seen.delete('leave:'+m.sid)
      const mentorId=memberSupervisor(m,members,root)
      const seat=m.sid===root?0:/^dsh-default-0[1-6]$/.test(m.employeeId)?Number(m.employeeId.slice(-1)):null
      emit('member','member:'+m.sid,m.sid,null,{name:m.name??null,seat:mentorId?null:seat,mentorId,state:m.state??null,paused:s.paused===true,reason:m.reason||null,progress:null,fault:m.wgFault??null},null)
    }
    for(const t of list(s.tasks))if(local(t,root)&&valid(t.id)){
      // A ticket review is not an approval of any individual artifact.
      emit('task','task:'+t.id,t.ownerId||null,t.id,{scope:'ticket',title:t.title,state:t.state,review:t.review||null,reviewed:t.approved===true},null)
    }
    for(const f of list(s.files))if(local(f,root)&&ids.has(f.sid)&&valid(f.id)&&valid(f.version)){
      emit('artifact','artifact:'+f.id,f.sid,null,{id:f.id,name:f.name,version:f.version},f.at)
    }
    let newest=watermark
    for(const m of s.chat){
      if(!local(m,root)||!valid(m.id)||!valid(m.sid)||!ids.has(m.sid)||m.catchup||!valid(m.text)||time(m.at)==null)continue
      const replay=history||m.at<watermark||m.replay===true
      newest=Math.max(newest,m.at)
      const actor=m.kind==='user'?'user:'+root:m.sid
      if(m.kind==='block')emit('block','block:'+m.id,actor,m.taskId||null,{reason:m.text},m.at,replay)
      if(!users(m))continue
      const key='message:'+m.id
      const to=list(m.targets??(m.to?[m.to]:[])).filter(x=>x==='all'||ids.has(x))
      const receipt={status:m.status||null,deliveredTo:list(m.deliveredTo).filter(x=>ids.has(x))}
      if(!seen.has(key))emit('message',key,actor,m.taskId||null,{id:m.id,text:m.text,to,...receipt},m.at,replay)
      else emit('delivery','receipt:'+m.id,actor,m.taskId||null,{id:m.id,...receipt},now,history)
      seen.set('receipt:'+m.id,JSON.stringify([actor,m.taskId||null,{id:m.id,...receipt}]))
    }
    watermark=newest;first=false
    if(Number.isSafeInteger(s.rev))rev=s.rev
    return batch
  }
  return {update}
}

const autoKinds=new Set(['claim','progress','done','block','system','activity','agent'])
const ack=m=>m.kind==='chat'&&!m.replyKey&&valid(m.taskId)&&(m.action==='ack'||valid(m.text)&&m.text.startsWith('已接单 '+m.taskId+'「')&&m.text.endsWith('，开工后按 checkpoint 报进度'))
const automatic=m=>autoKinds.has(m.kind)||ack(m)
const recipients=(m,root)=>{
  const targets=list(m.targets)
  if(targets.includes('all')||!targets.length&&(m.to==='all'||m.to==null))return null
  return new Set([...targets,m.to].filter(x=>valid(x)&&x!=='all').map(x=>x==='root'?root:x))
}
const sees=(m,root,sid)=>{const to=recipients(m,root);return !to||sid===m.sid||to.has(sid)}
const sourceRow=(m,root)=>local(m,root)&&!hiddenOriginal(m)&&!m.catchup&&valid(m.id)&&valid(m.sid)&&(users(m)||automatic(m))&&sees(m,root,root)
const currentRows=(chat,root)=>[...new Map(list(chat).filter(m=>local(m,root)&&valid(m.id)).map(m=>[m.id,m])).values()].filter(m=>sourceRow(m,root))
const replyKey=m=>typeof(m.replyTo||m.replyKey)==='string'?(m.replyTo||m.replyKey).replace(/:end$/,''):null
const quoteFits=(original,reply,root)=>{
  if(!original)return false
  const source=recipients(original,root)
  if(!source)return true
  const dest=recipients(reply,root)
  return !!dest&&[reply.sid,...dest].every(sid=>sid===original.sid||source.has(sid))
}
const submitted=m=>m.action==='submit'||m.kind==='progress'&&/^已提交(?:\s|$)/.test(m.text)
const takeover=m=>m.action==='takeover'||m.kind==='system'&&/^断点接手(?:\s|$)/.test(m.text)


const receiptStates=new Set(['delivered','partial','deferred'])
const hiddenOriginal=m=>m?.withdrawn||m?.retracted||m?.revoked||m?.recalled||m?.redacted||m?.deleted||
  m?.hidden||m?.restricted||m?.visible===false||['withdrawn','retracted','revoked','recalled','deleted'].includes(m?.status)
const offHidden=m=>hiddenOriginal(m)||['undelivered','queued'].includes(m?.status)
const activityAction=m=>m.kind==='progress'&&submitted(m)?'submit':
  m.kind==='claim'&&m.action==='start'?'start':m.kind==='system'&&['reject','rework','review','accept'].includes(m.action)?m.action:null
const isReopenAction=action=>action==='reject'||action==='rework'
const eventAt=x=>time(x)??(typeof x==='string'?time(Date.parse(x)):null)
const officeNoise=/(?:[a-z]:[\\/]|\\\\|(?:^|\s)\/[^\s/]+\/|https?:\/\/|[{}<>]|`{1,}|\b(?:node|npm|bun|npx|powershell|pwsh|python|git|crew_task|workgroup_staff|stdout|stderr|checkpoint|requestId|dispatchId|traceback)\b|(?:^|\s)at\s+\S+\s*\(|^(?:命令|测试输出|日志|报错栈|调试记录|验收标准)\s*[：:]?)/iu
const officeRisk=/(?:未|待|不通过|没|尚|仍|缺|失败|退回|阻塞|异常|不一致|暂不能)/u
const cleanOfficeText=x=>x.replace(/\[WG-[\da-f]+\]|\bT\d+\b|\bsession-[a-z\d-]+\b|\b[\da-f]{8}-[\da-f-]{27,}\b|\b[a-f\d]{17,}\b/gi,'')
  .replace(/[#*_]+/g,'').replace(/\s+/g,' ').replace(/^[\s·：:,，-]+|[\s·：:,，-]+$/g,'')
const embeddedPath=/(?:[\w.-]+[\\/][\w./\\-]+\.[a-z]{1,8}|\b[\w-]+\.(?:[cm]?js|tsx?|py|log|json|md)(?::\d+(?:-\d+)?)?)/iu
const nextOnly=/^(?:下一步|后续建议|后续计划|建议下一步|验收标准)\s*[:：]/u
const terminal=/[。！？!?；;]$/u
const limitation=/未验|待验|尚未|还没|没有拿到|未通过|不通过|失败|待确认|卡点|缺少|待核对/u
const correctionCue=/(?:更正|订正|纠正|改口|收回|撤销|撤回|作废|取消|以[^。！？!?；;]{0,24}为准|改为|改成|(?:^|[，,])\s*(?:但是|但|不过|然而|其实|实际上|相反|最终|现改))/u
const stopCue=/(?:不(?:合格|达标|成立|允许|予|准|得|要|宜|建议|可|能|通过)|(?:切勿|请勿|禁止|暂停|暂缓|停止)|未(?:能|完成|确认|验证|验|通过)|不能|另行确认)/u
function sceneSummaryOptions(row,task,action){
  const safe=x=>x&&!officeNoise.test(x)&&!embeddedPath.test(x)
  const end=x=>terminal.test(x)?x:x+'。'
  const stripped=String(row?.text||'').replace(/^「引用：[^\r\n]*」\s*/u,'')
    .replace(/^(?:已提交|复审退回|局部返工|退回|主控验收|异源复审)\s+T\d+\s*·\s*/u,'')
  const ordinary=row?.kind==='chat'&&!action
  const technicalLead=/^(?:(?:命令|测试输出|日志|调试记录|构建输出|工具输出|stdout|stderr|error output)\s*[:：]|[$>]\s+|[✖✗×ℹ]\s*|(?:node|npm|bun|npx|git|pwsh|powershell|python)\s+\S|(?:not ok\s+\d+|FAIL(?:ED)?(?:\s|[:：;；]|$)|exit(?: code)?\s*[:=]?\s*\d+|at\s+\S+\s*\())/iu
  const reportParts=(input,includeNotes=false)=>{
    const parts=[]
    for(const line of String(input||'').split(/\r?\n/u)){
      const first=cleanOfficeText(line.replace(/^\s*摘要[:：]\s*/u,''))
      if(technicalLead.test(first))continue
      if(!includeNotes&&nextOnly.test(first))break
      let notes=false
      for(const part of first.match(/[^。！？!?；;]+[。！？!?；;]*/gu)||[]){
        const x=cleanOfficeText(part)
        if(technicalLead.test(x))break
        if(!includeNotes&&nextOnly.test(x)){notes=true;break}
        if(x)parts.push(x)
      }
      if(notes)break
    }
    return parts
  }
  const usable=parts=>parts.flatMap(x=>safe(x)?[x]:x.split(/[，,]/u).map(cleanOfficeText).filter(c=>safe(c)&&officeRisk.test(c)))
  const parts=reportParts(stripped,ordinary), raw=usable(parts), briefs=usable(reportParts(row?.brief))
  const decisive=x=>correctionCue.test(x)||stopCue.test(x)||limitation.test(x)
  const lastNeed=parts.findLastIndex(decisive)
  const compact=x=>x.replace(/换行样式/gu,'换行').replace(/实机画面/gu,'实机').replace(/已测试/gu,'已测')
  // The same policy applies to every visible source, not only chat and explicitly
  // labelled corrections. Ignore a stale brief when the actual body has the decision.
  if(ordinary||row&&(lastNeed>=0||parts.length>1)){
    const options=[]
    const add=x=>{if(x&&[...x].length<=68&&!options.includes(x))options.push(x)}
    const need=parts[lastNeed]
    if(!need||safe(need)){
      const clean=cleanOfficeText(stripped.replace(/^\s*摘要[:：]\s*/u,''))
      if(safe(clean)&&parts.every(safe)&&parts.join('').replace(/\s+/gu,'')===clean.replace(/\s+/gu,''))add(clean)
      // For task reports, non-decisive technical notes can be excluded without
      // hiding the original result or its limitation.
      if(!ordinary&&parts.length&&parts.every(x=>safe(x)||!decisive(x)))add(parts.filter(safe).join(''))
      if(need){
        const tail=parts.slice(lastNeed)
        if(tail.every(safe)){
          add(tail.join(''))
          if(!ordinary)add(compact(tail.join('')))
          const clauses=need.split(/[，,]/u).map(cleanOfficeText).filter(Boolean)
          const lastClause=clauses.findLastIndex(decisive)
          if(lastClause>0&&clauses.slice(lastClause).every(safe)&&!correctionCue.test(clauses.slice(0,lastClause).join(''))){
            const whole=end(clauses.slice(lastClause).join('，'))+tail.slice(1).join('')
            add(whole)
            if(!ordinary)add(compact(whole))
          }
        }
      }
    }
    if(!options.length)return {text:!need&&!raw.length&&parts.length<=1?'有一条群内发言。':'查看原文',alternatives:[]}
    return {text:options[0],alternatives:options.slice(1)}
  }
  const referred=raw.some(x=>/[？?]$/u.test(x))?raw:briefs.length?briefs:raw
  const source=raw.concat(briefs)
  // Prefer the first evidenced test limitation, not a later "missing" in implementation notes.
  const limited=source.find(x=>limitation.test(x))||source.find(x=>officeRisk.test(x)&&!/[？?]$/u.test(x))
  const conditions=limited?.split(/[，,]/u).map(cleanOfficeText).filter(x=>safe(x)&&officeRisk.test(x))||[]
  const first=referred[0]
  const safeTitle=taskSummary(task?.title)
  const fallback=({submit:safe(safeTitle)&&[...safeTitle].length<=19?'已提交'+safeTitle:'已提交任务材料',
    reject:'已说明退回原因',rework:'任务已返工',review:'已提交复审意见',accept:'已记录验收结果'})[action]||'有一条群内发言'
  const options=[]
  const add=x=>{if(x&&[...x].length<=68&&!options.includes(x))options.push(x)}
  if(limited){
    const firstSeparate=first&&first!==limited&&!limited.includes(first)&&!officeRisk.test(first)
    if(firstSeparate){
      const both=(/[？！?!]$/u.test(first)?first:first.replace(/[。；;]+$/u,'')+'，')+end(limited)
      add(compact(both));add(both)
    }else add(end(limited))
    add(end(limited))
    for(const c of conditions){add(end(c));add(end(compact(c)))}
    if(!options.some(x=>[...x].length<=18))add('仍有事项待核对。')
  }else if(first){
    add(first);add(compact(first))
    add(/[？?]$/u.test(first)?'正在询问，结论待确认。':/^(?:请|麻烦)/u.test(first)?'提出一项请求。':end(fallback))
  }else add(end(fallback))
  return {text:options[0],alternatives:options.slice(1)}
}
const encounterTaskKey=(root,taskId,round,action)=>JSON.stringify([root,'task',taskId,round,action])

// Snapshot inventory, never an action writer. The scene also baselines on mount (tab reopen).
// Revisions schedule display only; the host receipt and current audience determine eligibility.
export function createOfficeEncounters(root){
  let initial=true,watermark=-1,priorTasks=new Map()
  const observed=new Map(),animated=new Map(),recordedSubmission=new Set(),recordedReopen=new Set(),neutralReopens=new Map()
  return function officeEncounters(s,now=Date.now()){
    if(s?.root!==root||s.blind||s.err){
      initial=true; priorTasks.clear(); neutralReopens.clear(); animated.clear(); return []
    }
    const disabled=!!(s.paused||s.readOnly||s.replay), reached=disabled||initial
    const actors=new Set([root,...list(s.members).filter(m=>local(m,root)&&valid(m.sid)).map(m=>m.sid)])
    const all=[...new Map(list(s.chat).filter(m=>local(m,root)&&valid(m.id)).map(m=>[m.id,m])).values()]
    const rows=currentRows(all,root).filter(m=>!offHidden(m)&&time(m.at)!=null&&valid(m.text))
    const byId=new Map(rows.map(m=>[m.id,m]))
    const taskRows=new Map(list(s.tasks).filter(t=>local(t,root)&&valid(t.id)&&!offHidden(t)).map(t=>[t.id,t]))
    const inventory=new Map()
    function observe(key,at,replay=false){
      if(!observed.has(key))observed.set(key,!reached&&!replay&&at>=watermark&&at<=now&&now-at<=12000)
      else if(reached||replay)observed.set(key,false)
      return observed.get(key)
    }
    function add({id,from,to,targets,mode,text,alternatives,ref,taskId,at},key,replay=false,action=null){
      if(mode==='board'?from!==null||to!==null||!valid(taskId):!actors.has(from))return
      if(!inventory.has(id)){
        const animate=observe(key,at,replay)
        if(!animated.has(id))animated.set(id,animate)
        else if(reached||replay)animated.set(id,false)
        inventory.set(id,{id,from,to,targets,mode,text,alternatives,ref,taskId,at,animate:animated.get(id),action})
      }
    }
    // Observe hidden, pending and old IDs as well, so late eligibility is not a history replay.
    for(const m of all)if(time(m.at)!=null)observe('message:'+m.id,m.at,m.replay===true||m.catchup===true||
      (offHidden(m)&&!['queued','undelivered'].includes(m.status)))
    const hasSubmission=new Set(all.filter(m=>valid(m.taskId)&&submitted(m)).map(m=>encounterTaskKey(root,m.taskId,m.round??0,'submit')))
    for(const id of hasSubmission)recordedSubmission.add(id)
    for(const m of all)if(m.kind==='system'&&isReopenAction(m.action)&&valid(m.taskId)&&Number.isSafeInteger(m.round)&&m.round>0)
      recordedReopen.add(encounterTaskKey(root,m.taskId,m.round,'reopen'))
    // If a real row exists for a task round, never reconstruct it from mutable task state.
    for(const m of rows){
      if(m.kind==='user'||m.synthetic||m.replay||!actors.has(m.sid))continue
      const t=taskRows.get(m.taskId), round=m.round??0
      const action=activityAction(m)
      const scope=recipients(m,root), key='message:'+m.id
      if(action&&t&&!['queued','undelivered','partial','deferred'].includes(m.status)&&Number.isSafeInteger(round)&&round===(t.rework??0)){
        if((action==='submit'||action==='start')&&m.sid!==t.ownerId||(action==='accept'||action==='rework')&&m.sid!==root||
          ['reject','review'].includes(action)&&m.sid===t.ownerId||action==='start'&&round!==0||
          isReopenAction(action)&&(!Number.isSafeInteger(m.round)||round<1))continue
        // Automatic durable task journal posts are public. An explicit audience needs a real receipt.
        if(scope&&!receiptStates.has(m.status))continue
        const dest=scope?[...scope].filter(id=>id!==m.sid&&list(m.deliveredTo).includes(id)):[]
        if(scope&&!dest.length)continue
        const id=encounterTaskKey(root,t.id,round,isReopenAction(action)?'reopen':action)
        if(action==='start'){
          const title=taskSummary(t.title)||taskSummary(m.text)
          add({id,from:m.sid,to:null,targets:[],mode:'say',text:title&&[...title].length<=65&&!embeddedPath.test(title)?'已领：'+title:'已领取任务',
            alternatives:['已领取任务'],ref:m.id,taskId:t.id,at:m.at},key,false,action)
          continue
        }
        const target=dest.length===1?dest[0]:!scope?(action==='submit'?root:t.ownerId):null
        const to=valid(target)&&target!==m.sid?target:null
        add({id,from:m.sid,to,targets:to?[to]:dest,mode:to?'handoff':'say',...sceneSummaryOptions(m,t,action),
          ref:m.id,taskId:t.id,at:m.at},key,false,action)
        continue
      }
      if(m.kind!=='chat'||automatic(m))continue
      const quoted=replyKey(m), quote=quoted?byId.get(quoted):null
      if(quoted&&(!quote||!quoteFits(quote,m,root)))continue
      let targets=[...new Set(list(m.deliveredTo).filter(id=>valid(id)&&id!==m.sid&&(!scope||scope.has(id))))]
      let to=scope?.size===1&&targets.length===1?targets[0]:null
      if(!receiptStates.has(m.status)||!targets.length){
        // Discussion replies are durable visible posts; no downstream receipt is invented.
        const publicPost=m.status==='shown'&&!scope&&!quoted
        const discussionReply=!!quoted&&quote&&list(quote.deliveredTo).includes(m.sid)&&['shown',null,undefined].includes(m.status)
        if(!publicPost&&!discussionReply)continue
        targets=[];to=null
      }
      const material=to&&/^\s*(?:摘要[:：]\s*)?(?:(?:已)?(?:提交|送审|移交|交接|递交|转交)|(?:请|麻烦|请帮忙)(?:核对|复核|复审|补测|审查|验收|修改|返工|处理|核验|实现|完成|整理|负责))/u.test(m.text)
      add({id:JSON.stringify([root,'message',m.id]),from:m.sid,to,targets,mode:material?'handoff':'say',
        ...sceneSummaryOptions(m,null,null),ref:m.id,taskId:t?.id??null,at:m.at},key)
    }
    // The native task projection omits submittedAt. Only a pending task with recorded submission and verification evidence may use updatedAt.
    for(const t of taskRows.values()){
      const at=eventAt(t.submittedAt)??(valid(t.submission)&&valid(t.evidence)?eventAt(t.updatedAt):null), round=t.rework??0
      if(at==null||!Number.isSafeInteger(round)||!actors.has(t.ownerId)||t.ownerId===root||t.state!=='待验收')continue
      const id=encounterTaskKey(root,t.id,round,'submit')
      if(recordedSubmission.has(id))continue
      add({id,from:t.ownerId,to:root,targets:[root],mode:'handoff',...sceneSummaryOptions(null,t,'submit'),ref:null,taskId:t.id,at},id,false,'submit')
    }
    // The native snapshot may contain reopened task state without a public journal row (panel action).
    for(const t of taskRows.values()){
      const round=t.rework??0, before=priorTasks.get(t.id), at=eventAt(t.updatedAt)
      if(!Number.isSafeInteger(round)||round<1||t.state!=='执行中'||!valid(t.ownerId))continue
      const id=encounterTaskKey(root,t.id,round,'reopen')
      if(recordedReopen.has(id))continue // includes withdrawn/hidden journal rows; never manufacture an alternate story
      if(!reached&&before&&before.round+1===round&&before.ownerId===t.ownerId&&at!=null&&
        at>=watermark&&at>=(before.at??0)&&at<=now&&now-at<=12000)neutralReopens.set(id,at)
      if(!reached&&neutralReopens.has(id)){
        const priorAt=neutralReopens.get(id)
        add({id,from:null,to:null,targets:[],mode:'board',text:'任务已重开',ref:null,taskId:t.id,at:priorAt},id,false,'reopen')
      }
    }
    for(const id of neutralReopens.keys())if(!inventory.has(id)||inventory.get(id).mode!=='board')neutralReopens.delete(id)
    priorTasks=disabled?new Map():new Map([...taskRows.values()].map(t=>[t.id,{ownerId:t.ownerId,round:t.rework??0,at:eventAt(t.updatedAt)}]))
    watermark=Math.max(watermark,...all.map(m=>time(m.at)??-1),...Array.from(inventory.values(),m=>m.at))
    const retained=new Set(all.map(m=>'message:'+m.id))
    for(const id of inventory.keys())retained.add(id)
    // Keep tombstones across temporary removal so receipt changes or reappearance cannot reanimate.
    if(observed.size>1800)for(const key of observed.keys())if(!retained.has(key)){observed.delete(key);if(observed.size<=900)break}
    if(animated.size>1800)for(const key of animated.keys())if(!retained.has(key)){animated.delete(key);if(animated.size<=900)break}
    initial=disabled
    return disabled?[]:[...inventory.values()].sort((a,b)=>a.at-b.at||(a.ref?.localeCompare(b.ref||'','en',{numeric:true})??0))
  }
}
function workType(m){
  if(m.replyKey)return 'notice'
  if(m.kind==='claim'||ack(m))return 'start'
  if(m.kind==='block')return 'block'
  if(m.kind==='done'||submitted(m)||['deliver','review','accept'].includes(m.action))return 'result'
  if(takeover(m))return 'owner'
  if(m.requiresDecision===true)return 'decision'
  const text=m.brief||m.text.replace(/^记录断点\s+\S+\s+·\s*/u,'').replace(/^摘要[:：]\s*/,'')
  if(['reject','rework'].includes(m.action)||/^(?:复审退回|局部返工|撤回|取消交付)/u.test(text))return 'rework'
  if(/^(?:已(?:解决|修复|恢复|排除|解除)|(?:卡点|故障|阻塞)已(?:消除|修复))/u.test(text)&&!/仍(?:有|卡|未解决)|尚未|还未/u.test(text))return 'resolved'
  if(/^(?:仍(?:有|卡|未解决)|失败|出错|卡点|阻塞|不通过|未通过|缺少|中断|故障)|(?:中断，|验证失败|测试失败|结论不一致|意见不一致)/u.test(text))return 'block'
  return m.kind==='progress'?'progress':'notice'
}

function activityCards(rows,taskRows,authors){
  const cards=[],openBlocks=new Map()
  let previous
  for(const [m,t] of rows){
    if(!automatic(m)){previous=null;continue}
    const category=m.category||workType(m),{name:author,role:authorRole}=authors(m)
    const summary=(m.synthetic?[m.heading,taskSummary(t?.title),valid(t?.review)?workBrief({kind:'system',text:t.review},null):''].filter(Boolean).join(' · '):workBrief(m,t))||'有一条工作记录，具体结果尚未确认。'
    const taskId=m.taskId||null,key=taskId&&JSON.stringify([taskId,m.sid,m.round??m.rework??null])
    const folded=key&&previous?.key===key&&(category==='start'&&(previous.card.category==='start'||ack(m))||
      category==='progress'&&['start','progress'].includes(previous.card.category))
    const card=folded?previous.card:{id:m.id,kind:'activity',text:summary,summary,author,authorRole,at:m.at,to:[],unread:false,plan:m.synthetic&&m.category==='progress',
      category,taskId,round:m.round,evidence:[],synthetic:!!m.synthetic}
    if(!folded)cards.push(card)
    card.evidence.push({id:m.id,at:m.at,author,authorRole,text:m.text,taskId,summary})
    // An acknowledgement should not replace the title from a real claim.
    if(folded&&!ack(m)&&summary!==card.summary)Object.assign(card,{at:m.at,text:summary,summary,category})
    const incident=JSON.stringify([taskId,m.sid,m.round??m.rework??null])
    if(category==='block'){
      if(!openBlocks.has(incident))openBlocks.set(incident,[])
      openBlocks.get(incident).push(card)
    }
    else if(category==='resolved'&&openBlocks.has(incident)){
      // A current success does not settle unrelated or previous-round issues.
      for(const blocked of openBlocks.get(incident))blocked.resolved=true
      openBlocks.delete(incident)
    }
    previous=key&&!m.synthetic&&['start','progress'].includes(category)?{key,card}:null
  }
  const priority={decision:0,block:1,rework:2,owner:3,result:4,resolved:5,progress:6,start:7,notice:8}
  const latest=new Map()
  for(const card of cards){
    const task=taskRows.get(card.taskId),state=task?.state,ended=finished.has(state)
    const action=['decision','block','rework'].includes(card.category)
    if(card.resolved||ended&&action||card.category==='rework'&&state&&state!=='执行中'||card.round!=null&&card.round<(task?.rework??0))continue
    const oldBlock=card.category==='block'&&task&&cards.some(c=>c.taskId===card.taskId&&c.category==='result'&&c.at>card.at&&
      (state==='待验收'||c.round!=null&&c.round>(card.round??0)))
    if(oldBlock)continue
    if(!card.taskId&&card.category==='block'&&cards.some(x=>x.author===card.author&&x.at>card.at&&x.taskId))continue
    latest.set(JSON.stringify([card.taskId||card.author,card.plan?card.id:action?card.category:'latest']),card)
  }
  const rank=c=>priority[c.category]<=2?priority[c.category]:3
  const current=[...latest.values()]
  const blocked=new Set(current.filter(c=>c.taskId&&rank(c)<3).map(c=>c.taskId))
  const highlights=current.filter(c=>!(blocked.has(c.taskId)&&c.category==='result')).sort((a,b)=>rank(a)-rank(b)||(b.at??0)-(a.at??0)).slice(0,3)
  return {cards,highlights}
}

export const TEA_IDLE_MS=120000
export function teaState(state,member,at,now,open){
  if(member.live||open||!['idle','resting'].includes(state))return state==='resting'?'idle':state
  return Number.isSafeInteger(at)&&at>=0&&now-at>=TEA_IDLE_MS?'resting':'idle'
}
function stepCount(m){
  const {done,n}=m.steps||{}
  if(Number.isSafeInteger(n)&&n>0&&Number.isSafeInteger(done)&&done>=0&&done<=n)return done+'/'+n
  if(m.steps!==undefined)return ''
  return Number.isFinite(m.progress)&&m.progress>=0&&m.progress<=1?Math.floor(m.progress*100)+'%':''
}
export function modelSeats(people,activity,blind){
  if(blind)return people
  const groups=new Map()
  for(const {id} of people){
    const key=activity.get(id)?.modelName?.toLowerCase()
    if(!key||key==='未知')continue
    if(!groups.has(key))groups.set(key,[])
    groups.get(key).push(id)
  }
  for(const ids of groups.values())ids.sort()
  return people.map(p=>{
    const m=activity.get(p.id),ids=groups.get(m?.modelName?.toLowerCase())
    if(!m)return p
    const state=({working:'进行中',thinking:'思考中',blocked:'卡住',waiting:'等待',paused:'暂停',offline:'离线',limited:'限流','token-limit':'已达上限'})[p.state]
    const taskHint=[state,m.live&&p.state==='working'&&stepCount(m),m.live&&taskSummary(m.stageLabel)||taskSummary(m.modelTask)].filter(Boolean).join(' · ')
    return {...p,...(ids?{modelName:m.modelName,modelNumber:ids.length>1?String(ids.indexOf(p.id)+1).padStart(2,'0'):''}:{}),taskHint}
  })
}
export function placeOfficeMembers(members){
  const claimed=new Set(), extras=[]
  const result=members.map((m,i)=>{
    if(m.mentorId)return {...m,seat:null}
    if(Number.isInteger(m.seat)&&m.seat>=0&&m.seat<=6&&!claimed.has(m.seat)){claimed.add(m.seat);return m}
    extras.push(i);return {...m,seat:null}
  })
  let seat=1
  for(const i of extras){
    while(seat<=6&&claimed.has(seat))seat++
    if(seat>6)break
    claimed.add(seat)
    result[i]={...result[i],seat:seat++,seatPromoted:true}
  }
  return result
}
export function officeSeats(rows,activity,root,previous){
  const keys=new Set(),next=new Map(),used=new Set()
  const active=rows.filter(m=>!m.officeDone&&m.state!=='resting').map(m=>{
    const employee=activity.get(m.id)?.employeeId
    const key=employee&&!keys.has(employee)?employee:'sid:'+m.id
    keys.add(key)
    const seat=m.id===root?0:m.mentorId?null:previous.get(key)??null
    if(seat!=null)used.add(seat)
    return {m,key,seat}
  })
  const out=active.map(({m,key,seat})=>{
    if(seat==null&&!m.mentorId)seat=[1,2,3,4,5,6].find(n=>!used.has(n))??null
    if(seat){used.add(seat);next.set(key,seat)}
    return {...m,seat,roleSeat:m.seat,seatPromoted:m.seat==null&&seat!=null,signal:null}
  })
  previous.clear();for(const [key,n] of next)previous.set(key,n)
  return out
}
export function projector(root,core){
  const assigned=new Map()
  let bridge=createWG1(root),events=[],rev=-1,paused,targets=new Map(),tasks=new Map(),members=new Map(),last
  const observations=new Map(),memberRoles=new Map(),officeEncounters=createOfficeEncounters(root),revivals=new Map()
  const readKey='wg1:read:'+root
  let read=[]
  try{read=list(JSON.parse(sessionStorage.getItem(readKey)))}catch{}
  return function update(s,now=Date.now(),mark=[]){
    if(s.root!==root||s.blind||s.err)throw Error('工作群不可用')
    if(s.rev<rev)return last
    const rows=currentRows(s.chat,root).filter(m=>valid(m.text)&&time(m.at)!=null).sort((a,b)=>a.at-b.at)
    const posted=new Map(rows.map(m=>[m.id,m]))
    const order=new Map(rows.map((m,i)=>[m.id,i]))
    const byTime=(a,b)=>(a.at??0)-(b.at??0)||(order.get(a.id)??rows.length)-(order.get(b.id)??rows.length)
    const visibleReply=m=>{const id=replyKey(m);return id&&quoteFits(posted.get(id),m,root)?id:null}
    const receives=(m,id)=>id!==m.sid&&sees(m,root,id)&&list(m.deliveredTo).includes(id)
    const visible=new Set(rows.filter(m=>users(m)&&!automatic(m)).map(m=>m.id))
    const taskRows=new Map(list(s.tasks).filter(t=>local(t,root)&&valid(t.id)&&!offHidden(t)).map(t=>[t.id,t]))
    if(events.length>1800||[...tasks.keys()].some(id=>!taskRows.has(id))){
      bridge=createWG1(root);events=[];targets.clear();members.clear();tasks.clear()
    }
    const activity=new Map(list(s.members).filter(m=>local(m,root)&&valid(m.sid)&&!offHidden(m)).map(m=>[m.sid,m]))
    const delta=bridge.update({...s,members:[...activity.values()],tasks:[...taskRows.values()],chat:rows.filter(m=>!ack(m))},now),fresh=[],fx=[]
    const add=(type,actorId,payload={},taskId=null,at=now,replay=true)=>{
      const seq=events.length+fresh.length+1
      fresh.push({type,actorId,payload,taskId,at,replay,seq,id:JSON.stringify([root,seq])})
    }
    if(!events.length)add('session.bound',root,{selfId:'user:'+root,controllerId:root,delivered:true})
    for(const {type,actorId:a,taskId:t,payload:p,at,replay} of delta){
      if(type==='leave'){members.delete(a);add('member.left',a,{},null,at,replay)}
      if(type==='member'){
        const old=members.get(a)
        if(!old||old.name!==p.name||old.mentorId!==p.mentorId||old.seat!==p.seat)
          add(old?'member.updated':'member.joined',a,{memberId:a,name:p.name,seat:p.seat,mentorId:p.mentorId},null,at,replay)
        if(old?.fault?.state!==p.fault?.state){
          if(old?.fault)add('fault.recovered',a,{memberId:a,kind:old.fault.state,evidenced:true})
          if(p.fault)add('fault.'+({offline:'network',limited:'rate_limited'}[p.fault.state]||p.fault.state),a,{memberId:a,reason:p.reason})
        }
        members.set(a,p)
      }
      if(type==='task'&&members.has(a)){
        const old=tasks.get(t)
        if(!old||old.a!==a)add('task.assigned',a,{assigneeId:a,title:p.title},t)
        const done=['已验收','已交付'].includes(p.state)
        add(done?'task.completed':s.paused?'task.paused':p.state==='执行中'?'task.started':'task.waiting',a,{memberId:a,reason:p.review||p.state},t)
        tasks.set(t,{a,...p})
        if(!replay&&old&&old.state!==p.state&&p.state==='已交付')fx.push({type:'celebrate',id:'celebrate:'+t,refId:t,from:root,to:null,at})
      }
      if(type==='block'&&t&&tasks.get(t)?.a===a&&!replay)add('task.blocked',a,{memberId:a,reason:p.reason},t)
      if(type==='message'||type==='delivery'){
        if(type==='message'){
          const row=posted.get(p.id),scope=recipients(row,root)
          const to=scope?[...scope].filter(id=>id!==row.sid):[...members.keys()].filter(id=>id!==row.sid)
          targets.set(p.id,to)
          add('message.sent',a,{messageId:p.id,text:p.text,to,exactTargets:true,replyTo:visibleReply(row)},t,at)
        }
        const to=targets.get(p.id)||[]
        const deliveredTo=p.deliveredTo.filter(id=>receives(posted.get(p.id),id))
        if(deliveredTo.length)add('message.delivered',a,{messageId:p.id,to:deliveredTo},t,at,replay)
        if(p.status==='undelivered')add('message.failed',a,{messageId:p.id,to:to.filter(x=>!deliveredTo.includes(x))},t,at)
      }
    }
    if(paused!==undefined&&paused!==!!s.paused)for(const [id,t] of tasks)if(t.state==='执行中')add(s.paused?'task.paused':'task.resumed',t.a,{memberId:t.a},id)
    paused=!!s.paused;rev=s.rev??rev
    read=[...new Set([...read,...mark])].filter(id=>targets.has(id))
    if(mark.length)try{sessionStorage.setItem(readKey,JSON.stringify(read))}catch{}
    if(read.length&&(mark.length||!events.length))add('messages.read','user:'+root,{messageIds:read})
    if(fresh.length)events=events.concat(fresh)
    const next=core.project(events,now)
    // Session activity may exist without a ticket. Keep task faults and pauses authoritative.
    for(const [id,m] of activity){
      const role=firstTitle(m.role,m.duty,m.employeeId==='dsh-default-08'?'演示设计师':'',core.SEAT_ROLES?.[id===root?0:/^dsh-default-0[1-6]$/.test(m.employeeId)?Number(m.employeeId.slice(-1)):-1])
      if(role)memberRoles.set(id,role)
    }
    const authors=m=>{
      const name=firstTitle(activity.get(m.sid)?.name,m.name,'成员')
      return {name,role:firstTitle(memberRoles.get(m.sid),m.role,m.duty,core.SEAT_ROLES?.includes(name)?name:'')}
    }
    const openOwners=new Set(),completed=new Map()
    for(const t of taskRows.values()){
      if(!finished.has(t.state)){openOwners.add(t.ownerId);continue}
      if(!['已验收','已交付','completed','delivered'].includes(t.state))continue
      const stamp=time(t.updatedAt)
      completed.set(t.ownerId,Math.max(stamp??-1,completed.get(t.ownerId)??-1))
    }
    // Fold only idle duplicates in the visual layer. Keep ticket owners and concurrent live sessions addressable.
    const desks=new Map()
    for(const person of next.members){
      const m=activity.get(person.id)
      if(!m?.employeeId||m.sid===root||m.supervisorSid||s.blind)continue
      const priority=m.live||openOwners.has(m.sid)?2:1
      const prev=desks.get(m.employeeId)
      if(!prev||priority>prev.priority)desks.set(m.employeeId,{priority,id:m.sid})
    }
    const people=next.members.filter(({id})=>{
      const m=activity.get(id),winner=desks.get(m?.employeeId)
      return !winner||id===root||m.supervisorSid||m.live||openOwners.has(id)||winner.id===id
    }).map(person=>{
      const m=activity.get(person.id)
      if(!m)return person
      const visual=m.employeeId===EMPLOYEE_LEAD_PPT?{...person,benchPriority:1}:person
      if(s.readOnly||s.paused)return visual
      const reviveAt=time(m.wgReviveAt)
      const known=revivals.get(m.sid)
      if(reviveAt!=null){
        revivals.set(m.sid,Math.max(reviveAt,known??-1))
        if(last&&known!==reviveAt&&reviveAt>(known??-1)&&!s.replay&&m.live&&reviveAt<=now&&now-reviveAt<10000)
          fx.push({type:'revive',id:'revive:'+m.sid+':'+reviveAt,refId:m.sid,from:m.sid,to:m.sid,at:reviveAt})
      }
      if(m.wgFault)return m.wgFault.state==='token-limit'?{...visual,state:'token-limit',progress:null,reason:'已达 Token 上限'}:visual
      // An open ticket survives turn/end. Only explicit runtime evidence overrides it.
      const stopped=m.live===false&&['working','thinking'].includes(person.state)
      const prior=m.state==='卡住'?'blocked':stopped?'idle':m.live&&['idle','resting'].includes(person.state)?'working':person.state
      // A started or unsuccessful turn supersedes historical ticket completions.
      const ticketAt=m.wgCompletedAt===null?-1:completed.get(m.sid)??-1
      const stamp=Math.max(time(m.wgCompletedAt)??-1,ticketAt)
      const open=openOwners.has(m.sid)
      const state=teaState(prior,m,stamp,now,open)
      const teaAt=!m.live&&!open&&state==='idle'&&stamp>=0?stamp+TEA_IDLE_MS:null
      const progress=stopped?null:state==='working'&&Number.isFinite(m.progress)&&m.progress>=0&&m.progress<=1?m.progress:person.progress
      const latest=s.replay?null:rows.findLast(c=>!c.replay&&visible.has(c.id)&&(!replyKey(c)||visibleReply(c))&&(
        c.kind==='user'&&receives(c,m.sid)||c.kind==='chat'&&c.sid===m.sid))
      let signal=null
      if(latest&&latest.at<=now&&now-latest.at<90000){
        const own=latest.kind==='chat',typing=!own&&latest.thread&&m.live&&state==='working'
        const until=latest.at+(typing?90000:8500)
        if(now<until)signal={id:latest.id,until,typing:!!typing,text:own?latest.text.slice(0,16):typing?'正在回复':'收到消息'}
      }
      const finishedWork=stamp>=0||completed.has(m.sid)||['已完成','已交付','已收工'].includes(m.state)
      const officeDone=m.sid!==root&&!m.live&&!open&&finishedWork&&['idle','resting'].includes(state)
      return {...visual,state,progress,signal,teaAt,officeDone,workTime:s.blind?null:m.workTime,reason:state==='blocked'?m.reason||person.reason:person.reason}
    })
    const live=new Set(fresh.filter(e=>!e.replay).map(e=>e.payload.messageId||e.actorId))
    const effects=next.effects.filter(e=>live.has(e.refId)&&e.at>=now-6000&&!last?.effects.some(x=>x.id===e.id)&&
      (e.type!=='bubble'||visible.has(e.refId)&&receives(posted.get(e.refId),e.to)))
    const files=list(s.files).filter(f=>local(f,root)&&members.has(f.sid)&&valid(f.id))
    const messages=next.messages.filter(m=>visible.has(m.id)&&members.has(m.from==='user:'+root?root:m.from)).map(m=>{
      const row=posted.get(m.id)
      const scope=recipients(row,root)
      return {...m,text:row.text,summary:row.text,displayAuthor:row.name||null,replyTo:visibleReply(row),
        ...(scope?{to:[...scope].filter(id=>id!==row.sid),bubble:'点名消息'}:{}),
        ...(row.kind==='user'&&row.status==='shown'?{status:'shown'}:{}),...(row.late?{late:true}:{})}
    })
    // Read-only crew history survives worker eviction; never create a selectable recipient for it.
    const displayed=new Set(messages.map(m=>m.id))
    for(const m of rows){
      if(!visible.has(m.id)||displayed.has(m.id))continue
      const {name,role}=authors(m)
      messages.push({id:m.id,kind:'chat',text:m.text,summary:m.text,from:m.kind==='user'?'user:'+root:m.sid,
        displayAuthor:name,displayRole:role,to:[],at:m.at,unread:false,late:!!m.late,status:null,replyTo:visibleReply(m)})
    }
    const work=rows.map(m=>[m,taskRows.get(m.taskId)])
    for(const id of observations.keys())if(!taskRows.has(id))observations.delete(id)
    for(const [id,t] of taskRows){
      const prior=observations.get(id),stamp=JSON.stringify([t.ownerId,t.state,t.review,t.approved,t.rework])
      const changedOwner=prior?.stamp===stamp?prior.changedOwner:prior&&prior.ownerId!==t.ownerId
      const reworking=t.state==='执行中'&&(t.review&&!t.approved||t.rework>0||prior?.stamp===stamp&&prior.reworking||prior&&prior.state!=='执行中')
      const action=changedOwner?'owner':reworking?'rework':t.state==='已交付'?'delivered':t.state==='待验收'||t.state==='已验收'?'result':t.state==='执行中'?'started':'notice'
      const updatedAt=eventAt(t.updatedAt)
      const represented=rows.some(m=>m.taskId===id&&automatic(m)&&(m.round==null||m.round===(t.rework??0))&&(
        action==='owner'&&takeover(m)&&m.sid===t.ownerId||action==='delivered'&&(m.kind==='done'||m.action==='deliver')||
        action==='started'&&m.sid===t.ownerId||action==='rework'&&workType(m)==='rework'&&(m.round!=null||updatedAt==null||m.at>=updatedAt)||
        action==='result'&&(t.state==='已验收'&&m.action==='accept'||t.state==='待验收'&&(t.approved?m.action==='review':submitted(m)&&m.sid===t.ownerId))))
      if(!represented){
        const heading=action==='rework'?'任务退回或返工':action==='owner'?'新负责人已接手':t.approved&&t.state==='待验收'?'已复审，待主控验收':valid(t.state)?t.state:'状态尚未确认'
        const m={id:'task-state:'+id,kind:'system',taskId:id,sid:t.ownerId||root,name:t.owner,at:updatedAt,
          synthetic:true,category:action==='delivered'?'result':action==='started'?'start':action,heading,
          text:[heading,action==='rework'?t.review:null,['delivered','result'].includes(action)?t.evidence:null].filter(Boolean).join(' · '),round:t.rework}
        work.push([m,action==='rework'?t:{...t,review:null}])
      }
      observations.set(id,{stamp,ownerId:t.ownerId,state:t.state,changedOwner,reworking})
    }
    // A live plan is current state, not a journal entry. Never invent a speaker, clock or receipt.
    if(!s.paused&&!s.readOnly&&!s.replay)for(const m of activity.values()){
      if(!m.live||m.wgFault||m.state==='卡住'||openOwners.has(m.sid))continue
      const count=stepCount(m)
      if(!count)continue
      const title=taskSummary(m.modelTask),stage=taskSummary(m.stageLabel)
      const heading=['计划进度 '+count,title,stage&&stage!==title?'当前：'+stage:''].filter(Boolean).join(' · ')
      work.push([{id:'plan-state:'+m.sid,kind:'system',sid:m.sid,at:null,category:'progress',synthetic:true,heading,text:'成员计划 · '+heading},null])
    }
    work.sort(([a],[b])=>byTime(a,b))
    const {cards,highlights}=activityCards(work,taskRows,authors)
    for(const m of messages){
      const row=posted.get(m.id)
      if(row?.kind==='chat'&&!replyKey(row)&&(officeNoise.test(row.text)||embeddedPath.test(row.text))){
        const {text}=sceneSummaryOptions(row,null,null)
        m.summary=text==='有一条群内发言。'?'技术详情':text
      }
    }
    messages.push(...cards)
    for(const f of files)messages.push({id:'artifact:'+f.id,kind:'file',fileId:f.id,text:f.name+' · '+f.version,from:f.sid,to:[],at:f.at,unread:false,status:null})
    messages.sort((a,b)=>Number(!!a.plan)-Number(!!b.plan)||byTime(a,b))
    const coordinatedDiscussion=s.coordinatedDiscussion===true
    const topics=coordinatedDiscussion?list(s.topics).filter(t=>local(t,root)&&visible.has(t.id)):[]
    const numbered=modelSeats(people,activity,s.blind)
    const officeMembers=officeSeats(numbered,activity,root,assigned)
    return last={...next,officeMembers,encounters:officeEncounters(s,now),coordinatedDiscussion,topics,highlights,members:numbered,unread:messages.filter(m=>m.unread).length,delivered:!s.readOnly&&!s.paused,messages,files:files.map(f=>({id:f.id,name:f.name,version:f.version,at:f.at,authorId:f.sid,state:'审核未知'})),effects:[...effects,...fx]}
  }
}

// Created only when both reviewed factories are present in the same build.
export function createRoom(R,core,scene,paint){
  const Chat=core.createChat(R,{Avatar:scene.createAvatar(R),requireReceipt:true}),Scene=scene.createScene(R,paint)
  return function Room({snapshot,ops,page}){
    const quarantined=!!(snapshot.blind||snapshot.err)
    const session=R.useMemo(()=>projector(snapshot.root,core),[snapshot.root,quarantined])
    const live=R.useRef(null),[view,setView]=R.useState(null)
    R.useLayoutEffect(()=>{
      if(snapshot.blind||snapshot.err){setView(null);return}
      live.current=snapshot
      setView(session(snapshot))
      return ()=>{live.current=null}
    },[session,snapshot])
    R.useEffect(()=>{
      if(page!=='工位'||!view||snapshot.blind||snapshot.err||snapshot.paused||snapshot.readOnly)return
      const next=Math.min(...view.members.map(m=>m.teaAt??Infinity))
      if(!Number.isFinite(next))return
      const timer=setTimeout(()=>{if(live.current===snapshot)setView(session(snapshot))},Math.max(0,next-Date.now()))
      return ()=>clearTimeout(timer)
    },[page,view,session,snapshot])
    if(!view||snapshot.blind||snapshot.err||view.selfId!=='user:'+snapshot.root)return null
    const office=page==='工位'
    const act=wgActions(snapshot.root,()=>live.current,{...ops,markRead:(id,ids)=>setView(session(snapshot,Date.now(),ids||[id]))})
    const onAction=a=>office&&a?.type==='openMessage'?act({...a,payload:{office:true}}):act(a)
    // One delivered ticket must not trigger the whole team's finale.
    const sceneView=office?{...view,members:view.officeMembers,effects:view.effects.filter(e=>!['bubble','arrive','leave','celebrate','recall'].includes(e.type))}:view
    return R.createElement(office?Scene:Chat,{view:sceneView,onAction,openBoard:ops.openBoard,openCabinet:ops.openCabinet,tasks:snapshot.board??[],focusMessageId:snapshot.focusMessageId,reducedMotion:!office&&(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches??false),
      ...(office?{encounters:view.encounters,encounterScope:JSON.stringify([snapshot.root,snapshot.encounterEpoch??null])}:{})})
  }
}

export function wgActions(root,current,ops){
  return async function onAction({type,id,payload}={}){
    const s=current(),fail=error=>({ok:false,error})
    if(!s||s.root!==root||s.blind||s.err)return fail('群状态已变化')
    const member=x=>x===root||list(s.members).some(m=>local(m,root)&&m.sid===x)
    const original=x=>currentRows(s.chat,root).find(m=>m.id===x)
    const message=x=>{const m=original(x);return m&&!automatic(m)&&users(m)?m:null}
    if(type==='openChat')return ops.openChat()
    if(!valid(id)&&type!=='send')return fail('缺少标识')
    if(type==='openMember'&&member(id))return ops.openMember(id)
    if(type==='openFile'&&list(s.files).some(f=>local(f,root)&&member(f.sid)&&f.id===id))return ops.openFile(id)
    if(type==='openMessage'){
      const row=original(id)
      if(row&&!hiddenOriginal(row)&&(!payload?.office||!s.paused&&!s.readOnly&&!offHidden(row)))return ops.openMessage(id)
      return fail('原消息已不可见')
    }
    if(type==='openTask'&&!s.paused&&!s.readOnly&&ops.openTask&&list(s.tasks).some(t=>local(t,root)&&t.id===id&&!offHidden(t)))return ops.openTask(id)
    if(type==='markRead'&&message(id)&&ops.markRead)return ops.markRead(id,list(payload?.messageIds).filter(message))
    if(type==='discussionTask'){
      const topic=list(s.topics).find(t=>local(t,root)&&t.id===id&&message(t.id))
      if(!s.coordinatedDiscussion||s.readOnly||s.paused||!ops.discussionTask||!topic?.summary?.actions?.some(a=>a.id===payload?.actionItemId))return fail('行动项或群状态已变化')
      return ops.discussionTask(id,payload.actionItemId)
    }
    if(type!=='send')return fail('操作未接入或目标不可见')
    const {text,mentionIds=[],replyTo,coordinate=false}=payload||{}
    if(s.paused||!valid(text)||!text.trim()||!Array.isArray(mentionIds)||mentionIds.length>8||!mentionIds.every(member))return fail('请核对内容、目标及暂停状态')
    if(s.readOnly)return fail('只读模式')
    const quote=replyTo!=null?original(replyTo):null
    if(replyTo!=null&&!quote)return fail('引用原文已不可见')
    const retry=message(id)
    const targets=[...new Set(retry?.kind==='user'&&retry.to==='all'?[]:mentionIds)],clientId=globalThis.crypto.randomUUID()
    if(coordinate&&(!s.coordinatedDiscussion||targets.length))return fail('请将协作请求交给主控，不同时点名成员')
    const to=coordinate?root:targets[0]||(s.inboxVersion>=2?'all':root)
    if(quote&&!quoteFits(quote,{sid:root,to:coordinate?'all':to,targets},root))return fail('引用仅限原消息受众，请调整发送对象')
    const passive=s.coordinatedDiscussion===true&&!coordinate&&targets.length===0&&s.inboxVersion>=2
    const quoteText=quote?(automatic(quote)?workBrief(quote,list(s.tasks).find(t=>local(t,root)&&!offHidden(t)&&t.id===quote.taskId)):quote.text):''
    const result=await ops.send({groupId:root,thread:!coordinate&&targets.length>0,...(coordinate?{coordinate:true}:passive?{passive:true}:{}),text:quote?`「引用：${String(quoteText||'工作记录').slice(0,100)}」\n${text}`:text,to,targets:targets.length?targets:undefined,clientId})
    if(!result?.ok)return result||fail('未收到回执')
    if(result.receipt?.clientId!==clientId||result.receipt.status!=='delivered'&&!(passive&&result.receipt.status==='shown'))return {...fail('未确认全部送达，请核对群记录'),receipt:result.receipt}
    return result
  }
}
