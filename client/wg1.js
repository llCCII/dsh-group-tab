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
  return list(s.tasks).filter(t=>local(t,s.root)&&valid(t.id)&&valid(t.ownerId)&&t.ownerId!==s.root).flatMap(t=>{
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
const sourceRow=(m,root)=>local(m,root)&&!m.catchup&&valid(m.id)&&valid(m.sid)&&(users(m)||automatic(m))&&sees(m,root,root)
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
    const card=folded?previous.card:{id:m.id,kind:'activity',text:summary,summary,author,authorRole,at:m.at,to:[],unread:false,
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
    latest.set(JSON.stringify([card.taskId||card.author,action?card.category:'latest']),card)
  }
  const rank=c=>priority[c.category]<=2?priority[c.category]:3
  const current=[...latest.values()]
  const blocked=new Set(current.filter(c=>c.taskId&&rank(c)<3).map(c=>c.taskId))
  const highlights=current.filter(c=>!(blocked.has(c.taskId)&&c.category==='result')).sort((a,b)=>rank(a)-rank(b)||(b.at??0)-(a.at??0)).slice(0,3)
  return {cards,highlights}
}

export function projector(root,core){
  let bridge=createWG1(root),events=[],rev=-1,paused,targets=new Map(),tasks=new Map(),members=new Map(),last
  const observations=new Map(),memberRoles=new Map()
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
    const taskRows=new Map(list(s.tasks).filter(t=>local(t,root)&&valid(t.id)).map(t=>[t.id,t]))
    if(events.length>1800){
      bridge=createWG1(root);events=[];targets.clear();members.clear();tasks.clear()
    }
    const delta=bridge.update({...s,chat:rows.filter(m=>!ack(m))},now),fresh=[],fx=[]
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
          if(old?.fault)add('fault.recovered',a,{memberId:a})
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
    const activity=new Map(list(s.members).filter(m=>local(m,root)).map(m=>[m.sid,m]))
    for(const [id,m] of activity){
      const role=firstTitle(m.role,m.duty,m.employeeId==='dsh-default-08'?'演示设计师':'',core.SEAT_ROLES?.[id===root?0:/^dsh-default-0[1-6]$/.test(m.employeeId)?Number(m.employeeId.slice(-1)):-1])
      if(role)memberRoles.set(id,role)
    }
    const authors=m=>{
      const name=firstTitle(activity.get(m.sid)?.name,m.name,'成员')
      return {name,role:firstTitle(memberRoles.get(m.sid),m.role,m.duty,core.SEAT_ROLES?.includes(name)?name:'')}
    }
    const people=next.members.map(person=>{
      const m=activity.get(person.id)
      if(!m)return person
      const visual=m.employeeId===EMPLOYEE_LEAD_PPT?{...person,benchPriority:1}:person
      if(s.readOnly||s.paused||m.wgFault)return visual
      // An open ticket survives turn/end. Only explicit runtime evidence overrides it.
      const stopped=m.live===false&&['working','thinking'].includes(person.state)
      const state=m.state==='卡住'?'blocked':stopped?'idle':m.live&&['idle','resting'].includes(person.state)?'working':person.state
      const progress=stopped?null:state==='working'&&Number.isFinite(m.progress)&&m.progress>=0&&m.progress<=1?m.progress:person.progress
      const latest=s.replay?null:rows.findLast(c=>!c.replay&&visible.has(c.id)&&(!replyKey(c)||visibleReply(c))&&(
        c.kind==='user'&&receives(c,m.sid)||c.kind==='chat'&&c.sid===m.sid))
      let signal=null
      if(latest&&latest.at<=now&&now-latest.at<90000){
        const own=latest.kind==='chat',typing=!own&&latest.thread&&m.live&&state==='working'
        const until=latest.at+(typing?90000:8500)
        if(now<until)signal={id:latest.id,until,typing:!!typing,text:own?latest.text.slice(0,16):typing?'正在回复':'收到消息'}
      }
      return {...visual,state,progress,signal,reason:state==='blocked'?m.reason||person.reason:person.reason}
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
      const lastRow=rows.findLast(m=>m.taskId===id&&automatic(m)&&(m.round==null||m.round===(t.rework??0)))
      const changedOwner=prior?.stamp===stamp?prior.changedOwner:prior&&prior.ownerId!==t.ownerId
      const reworking=t.state==='执行中'&&(t.review&&!t.approved||t.rework>0||prior?.stamp===stamp&&prior.reworking||prior&&prior.state!=='执行中')
      const action=changedOwner?'owner':reworking?'rework':t.state==='已交付'?'delivered':t.state==='待验收'||t.state==='已验收'?'result':t.state==='执行中'?'started':'notice'
      const updatedAt=time(t.updatedAt)??(typeof t.updatedAt==='string'?time(Date.parse(t.updatedAt)):null)
      const at=updatedAt??(prior?.stamp===stamp?prior.at:prior&&!s.replay?now:null)
      const represented=rows.some(m=>m.taskId===id&&automatic(m)&&(m.round==null||m.round===(t.rework??0))&&(
        action==='owner'&&takeover(m)&&m.sid===t.ownerId||action==='delivered'&&(m.kind==='done'||m.action==='deliver')||
        action==='started'&&m.sid===t.ownerId||action==='rework'&&workType(m)==='rework'&&(m.round!=null||updatedAt==null||m.at>=updatedAt)||
        action==='result'&&(t.state==='已验收'&&m.action==='accept'||t.state==='待验收'&&(t.approved?m.action==='review':submitted(m)&&m.sid===t.ownerId))))
      if(!represented){
        const heading=action==='rework'?'任务退回或返工':action==='owner'?'新负责人已接手':t.approved&&t.state==='待验收'?'已复审，待主控验收':valid(t.state)?t.state:'状态尚未确认'
        const m={id:'task-state:'+id,kind:'system',taskId:id,sid:t.ownerId||root,name:t.owner,at:at??lastRow?.at??null,
          synthetic:true,category:action==='delivered'?'result':action==='started'?'start':action,heading,
          text:[heading,action==='rework'?t.review:null,['delivered','result'].includes(action)?t.evidence:null].filter(Boolean).join(' · '),round:t.rework}
        work.push([m,action==='rework'?t:{...t,review:null}])
      }
      observations.set(id,{stamp,ownerId:t.ownerId,state:t.state,changedOwner,reworking,at})
    }
    work.sort(([a],[b])=>byTime(a,b))
    const {cards,highlights}=activityCards(work,taskRows,authors)
    messages.push(...cards)
    for(const f of files)messages.push({id:'artifact:'+f.id,kind:'file',fileId:f.id,text:f.name+' · '+f.version,from:f.sid,to:[],at:f.at,unread:false,status:null})
    messages.sort(byTime)
    const coordinatedDiscussion=s.coordinatedDiscussion===true
    const topics=coordinatedDiscussion?list(s.topics).filter(t=>local(t,root)&&visible.has(t.id)):[]
    return last={...next,coordinatedDiscussion,topics,highlights,members:people,unread:messages.filter(m=>m.unread).length,delivered:!s.readOnly&&!s.paused,messages,files:files.map(f=>({id:f.id,name:f.name,version:f.version,at:f.at,authorId:f.sid,state:'审核未知'})),effects:[...effects,...fx]}
  }
}

// Created only when both reviewed factories are present in the same build.
export function createRoom(R,core,scene,paint){
  const Chat=core.createChat(R,{Avatar:scene.createAvatar(R),requireReceipt:true}),Scene=scene.createScene(R,paint)
  return function Room({snapshot,ops,page}){
    const session=R.useMemo(()=>projector(snapshot.root,core),[snapshot.root])
    const live=R.useRef(null),[view,setView]=R.useState(null)
    R.useLayoutEffect(()=>{
      if(snapshot.blind||snapshot.err){setView(null);return}
      live.current=snapshot
      setView(session(snapshot))
      return ()=>{live.current=null}
    },[session,snapshot])
    if(!view||snapshot.blind||snapshot.err||view.selfId!=='user:'+snapshot.root)return null
    const onAction=wgActions(snapshot.root,()=>live.current,{...ops,markRead:(id,ids)=>setView(session(snapshot,Date.now(),ids||[id]))})
    return R.createElement(page==='工位'?Scene:Chat,{view,onAction,openBoard:ops.openBoard,openCabinet:ops.openCabinet,tasks:snapshot.board??[],focusMessageId:snapshot.focusMessageId,reducedMotion:globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches??false})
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
    if(type==='openMessage'&&original(id))return ops.openMessage(id)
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
    const quoteText=quote?(automatic(quote)?workBrief(quote,list(s.tasks).find(t=>local(t,root)&&t.id===quote.taskId)):quote.text):''
    const result=await ops.send({groupId:root,thread:!coordinate&&targets.length>0,...(coordinate?{coordinate:true}:passive?{passive:true}:{}),text:quote?`「引用：${String(quoteText||'工作记录').slice(0,100)}」\n${text}`:text,to,targets:targets.length?targets:undefined,clientId})
    if(!result?.ok)return result||fail('未收到回执')
    if(result.receipt?.clientId!==clientId||result.receipt.status!=='delivered'&&!(passive&&result.receipt.status==='shown'))return {...fail('未确认全部送达，请核对群记录'),receipt:result.receipt}
    return result
  }
}
