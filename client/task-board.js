const groups=['待处理','进行中','其他','已结束']
function group(t){
  if(stuck(t))return 0
  if(['待验收','已验收','卡住','阻塞','待复审','退回'].includes(t.state))return 0
  if(t.state==='执行中')return t.rework>0?0:1
  return ['已交付','已关闭','已取消'].includes(t.state)?3:2
}
function stuck(t){return ['卡住','阻塞'].includes(t.state)||t.state==='执行中'&&(t.recovery||t.blocked)}
function activeBlocks(crew,sid,rows){
  const blocks=new Map(),resumed=new Map(),owners=new Map()
  if(!Array.isArray(crew.chat))return blocks
  for(const t of rows.values())owners.set(t.ownerId,owners.has(t.ownerId)?null:t.id)
  for(const e of crew.chat){
    if(!e?.sid||!Number.isFinite(e.at)||[e.root,e.groupId].some(k=>k!=null&&k!==sid))continue
    const id=e.taskId||owners.get(e.sid),t=rows.get(id)
    if(!t||t.ownerId!==e.sid||!['执行中','卡住','阻塞'].includes(t.state)||e.at<(t.startedAt||0))continue
    if(e.kind==='block'&&e.taskId&&(!blocks.has(id)||blocks.get(id).at<=e.at))blocks.set(id,e)
    if(['progress','done','claim'].includes(e.kind))resumed.set(id,Math.max(resumed.get(id)??0,e.at))
  }
  for(const [id,e] of blocks)if(resumed.get(id)>e.at)blocks.delete(id)
  return blocks
}
function scopedRows(crew,sid){
  const rows=new Map()
  if(!sid||!crew||crew.blind||crew.root!=null&&crew.root!==sid||!Array.isArray(crew.tasks))return rows
  for(const t of crew.tasks)if(t?.id&&[t.root,t.groupId].every(k=>k==null||k===sid))rows.set(t.id,t)
  if(rows.size)for(const [id,event] of activeBlocks(crew,sid,rows)){
    const t=rows.get(id)
    rows.set(id,{...t,blocked:t.blocked||event.text||true,blockEvent:event})
  }
  return rows
}
export function boardRows(crew,sid){
  const rows=scopedRows(crew,sid)
  const rank=t=>stuck(t)?-1:group(t)
  return [...rows.values()].sort((a,b)=>rank(a)-rank(b)||(b.updatedAt||0)-(a.updatedAt||0))
}
export function boardSummary(crew,sid){
  const blocks=new Map()
  let count=0
  for(const t of scopedRows(crew,sid).values()){
    if(group(t)===0)count++
    if(!stuck(t)||!t.ownerId)continue
    const event=t.blockEvent||{at:t.updatedAt||0,text:blockReason(t)||'工单 '+t.id+' 阻塞，需核实'}
    if(!blocks.has(t.ownerId)||blocks.get(t.ownerId).at<=event.at)blocks.set(t.ownerId,event)
  }
  return {count,blocks}
}
export function pendingCount(crew,sid){return boardSummary(crew,sid).count}
export function experienceHistory(crew,sid){
  const groups=new Map()
  function count(refs,outcome){
    for(const ref of Array.isArray(refs)?refs:[]){
      if(!ref?.reason||!ref.id||!['profile','scope'].includes(ref.source))continue
      const key=JSON.stringify([ref.source,ref.id])
      if(!groups.has(key))groups.set(key,{label:(ref.source==='profile'?'通用 · ':'本范围 · ')+ref.id,accepted:0,returned:0,pending:0})
      groups.get(key)[outcome]++
    }
  }
  for(const t of scopedRows(crew,sid).values()){
    if(!t.ownerId)continue
    if(t.lastReturn?.ownerId===t.ownerId)count(t.lastReturn.declared,'returned')
    count(t.experienceRefs,['已验收','已交付'].includes(t.state)?'accepted':'pending')
  }
  return [...groups.values()].map(g=>[g.label,g.accepted,g.returned,g.pending])
}
export function repeatedReturns(crew,sid){
  const groups=new Map()
  for(const t of scopedRows(crew,sid).values()){
    const event=t.lastReturn
    if(!t.kind||!t.ownerId||event?.ownerId!==t.ownerId||!['reject','rework'].includes(event.action)||typeof event.text!=='string')continue
    const reason=event.text.trim().replace(/\s+/g,' ')
    if(!reason)continue
    const key=JSON.stringify([t.employeeId||t.ownerId,t.kind,reason])
    if(!groups.has(key))groups.set(key,{name:t.owner||t.employeeId||'成员',kind:t.kind,reason,ids:[],accepted:0})
    const group=groups.get(key);group.ids.push(t.id)
    if(['已验收','已交付'].includes(t.state))group.accepted++
  }
  return [...groups.values()].filter(g=>g.ids.length>1).sort((a,b)=>b.ids.length-a.ids.length).slice(0,5)
    .map(g=>[g.name+' · '+g.kind,g.reason.length>120?g.reason.slice(0,120)+'…':g.reason,g.ids.slice(0,5).join('、'),g.accepted+'/'+g.ids.length])
}
export function roleHistory(crew,sid){
  const byRole=new Map()
  for(const t of scopedRows(crew,sid).values()){
    if(!t.ownerId||!['已验收','已交付'].includes(t.state))continue
    const key=JSON.stringify([t.employeeId||t.ownerId,t.kind||'未分类'])
    if(!byRole.has(key))byRole.set(key,{owner:t.owner||t.employeeId||'成员',kind:t.kind||'未分类',total:0,first:0,skills:new Map()})
    const row=byRole.get(key);row.total++;if(t.rework===0)row.first++
    for(const id of new Set(t.used||[]))if(t.loaded?.includes(id))row.skills.set(id,(row.skills.get(id)||0)+1)
  }
  return [...byRole.values()].map(r=>[r.owner,r.kind,r.first+'/'+r.total,[...r.skills].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([k,n])=>k+' ×'+n).join('、')||'—'])
}
// Estimate time to submission, not review or delivery. Never pool across rooms or routes.
export function submissionEta(t,rows,now=Date.now()){
  const eligible=x=>x.began>0&&Number.isFinite(x.began)&&x.began<=now&&!x.rework&&!x.attempts&&!x.dependsOn?.length&&!stuck(x)
  if(t.state!=='执行中'||!eligible(t)||!t.kind||!t.route||t.route==='未知')return ''
  const elapsed=now-t.began
  const samples=rows.filter(x=>x.id!==t.id&&x.route===t.route&&x.kind===t.kind&&x.evidenceType===t.evidenceType&&eligible(x)&&
    ['已验收','已交付'].includes(x.state)&&Number.isFinite(x.submittedAt)&&x.submittedAt>x.began&&x.submittedAt<=now)
    .sort((a,b)=>b.submittedAt-a.submittedAt).slice(0,30).map(x=>x.submittedAt-x.began).sort((a,b)=>a-b)
  if(samples.length<3)return ''
  const longer=samples.filter(ms=>ms>elapsed)
  const basis='本群同类同模型 '+samples.length+' 单'
  if(!longer.length)return '已超过历史耗时，暂不估时 · '+basis
  if(longer.length<3)return ''
  const minutes=q=>Math.ceil((longer[Math.floor((longer.length-1)*q)]-elapsed)/60000)
  const low=minutes(.2),high=minutes(.8)
  return '预计距提交约 '+(low===high?low:low+'–'+high)+' 分钟 · '+basis
}
function blockReason(t){return [t.recovery,t.blocked,t.blockEvent?.text].find(v=>typeof v==='string'&&v.trim())}
function nextAction(t){
  if(t.state==='待复审')return '异源复审'
  if(t.state==='退回')return '负责人返工后提交'
  if(t.state==='待验收')return t.independent&&!t.approved?'异源复审':'主控验收'
  if(t.state==='已验收')return '主控交付'
  if(stuck(t))return '主控核实卡点'
  if(t.state==='执行中')return t.rework?'负责人返工后提交':'负责人提交结果'
  return ''
}
export function TaskBoard({R,crew,sid,name,brief,onBlock,focusId,onBack}){
  const h=R.createElement,[filter,set]=R.useState(-1),tasks=boardRows(crew,sid)
  const counts=groups.map((_,i)=>tasks.filter(t=>group(t)===i).length)
  const active=counts[filter]?filter:-1
  R.useEffect(()=>{if(active!==filter)set(-1)},[active,filter])
  const [query,search]=R.useState(''),[limit,show]=R.useState(3)
  const words=query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const shown=tasks.filter(t=>{
    if(active>=0&&group(t)!==active)return false
    if(!words.length)return true
    const source=[t.id,t.title,t.ownerId?name(t.ownerId):'',nextAction(t)].join(' ').toLowerCase()
    return words.every(word=>source.includes(word))
  })
  const remaining=shown.length-limit
  const row={display:'flex',alignItems:'baseline',flexWrap:'wrap',gap:6}
  if(focusId!=null){
    const target=tasks.find(t=>t.id===focusId)
    return h('section',{style:{overflowWrap:'anywhere',minWidth:0}},
      h('div',{style:{...row,justifyContent:'space-between'}},h('strong',null,'工单 · '+focusId),h('button',{type:'button',onClick:onBack},'返回全部任务')),
      target?card(target):h('p',{role:'status'},'这张工单已不在当前群记录中。'))
  }
  const tab=(title,i,n)=>h('button',{type:'button',key:i,style:{fontSize:13,margin:0,padding:'5px 7px',flex:'1 0 auto'},'aria-pressed':i===active,onClick:()=>{set(i);show(3)}},title+' '+n)
  return h('section',{style:{overflowWrap:'anywhere',minWidth:0}},
    h('div',{style:{...row,justifyContent:'space-between'}},h('strong',null,'本群复盘'),h('small',null,'已交付 '+tasks.filter(t=>t.state==='已交付').length+' / '+tasks.length)),
    !tasks.length?h('p',null,'暂无任务单。成员领票后，这里会显示负责人和进展。'):
    h('div',{role:'group','aria-label':'按任务状态筛选',style:{...row,gap:2,marginBlock:8}},tab('全部',-1,tasks.length),groups.map((g,i)=>counts[i]?tab(g,i,counts[i]):null)),
    tasks.length>0&&h('input',{type:'search','aria-label':'搜索本群任务',placeholder:'任务号、标题、负责人或下一步',value:query,style:{width:'100%',boxSizing:'border-box'},onChange:e=>{search(e.target.value);show(3)}}),
    tasks.length>0&&words.length>0&&h('small',{role:'status'},shown.length?'匹配 '+shown.length+' 项':'当前筛选下没有匹配任务'),
    shown.slice(0,limit).map(card),
    remaining>0&&h('button',{type:'button',onClick:()=>show(limit+20)},remaining>20?'再看 20 项（余 '+remaining+' 项）':'查看其余 '+remaining+' 项'),
    limit>3&&shown.length>3&&h('button',{type:'button',onClick:()=>show(3)},'收起至前三项'))
    function card(t){
      const title=String(t.title||'').replace(/^\[WG-[\da-f]+\]\s*/i,'')||'未命名任务'
      const tone=['#ffd18b','var(--mint)','#b7c5d9','#b7c5d9'][group(t)]
      const status=stuck(t)?'阻塞':t.state==='待验收'&&t.independent&&!t.approved?'待复审':t.state==='已验收'?'已验收 · 待交付':t.state||'状态未知'
      const submitted=['待验收','已验收','已交付'].includes(t.state)
      const result=submitted&&t.submission
      const reason=stuck(t)&&blockReason(t)
      const text=reason||result||(t.progress??(/^验收[:：]/.test(t.checkpoint)?'':t.checkpoint))
      const next=nextAction(t)
      const eta=!crew.paused&&submissionEta(t,tasks)
      return h('div',{key:t.id,style:{marginBlock:10,padding:'2px 10px',borderInlineStart:'3px solid '+tone}},
        h('div',{style:row},h('b',{style:{color:tone}},status),h('small',null,t.ownerId?name(t.ownerId):'未指定负责人'),t.rework>0?h('small',null,'返工 '+t.rework+' 次'):null),
        h('strong',null,title),text&&h('div',null,(reason?'卡点：':result?'结果：':'进展：')+brief({kind:'progress',text})),
        eta&&h('small',null,eta),
        t.dependsOn?.length>0&&h('div',null,t.waitingFor?.length?'等待验收：'+t.waitingFor.join('、'):'前置已通过：'+t.dependsOn.join('、')),
        t.request?.status==='pending'&&h('div',null,(t.request.kind==='handoff'?'申请交接：':'申请增援：')+t.request.text),
        t.evidenceDetails&&h('details',null,h('summary',null,'分类核验记录'),h('div',null,t.evidenceDetails.artifact),h('div',null,t.evidenceDetails.check+' · '+t.evidenceDetails.result)),
        !result&&h('div',null,h('small',null,'结果：未上报')),
        next&&h('div',null,'下一步：'+next),
        onBlock&&t.blockEvent?.id&&stuck(t)&&h('button',{type:'button',onClick:()=>onBlock(t.blockEvent)},'查看卡点原消息'),
        h('details',null,h('summary',null,'原始记录 · '+t.id),h('div',{style:{whiteSpace:'pre-wrap'}},t.title),
          t.tokens>0&&h('small',null,'可归属用量：'+t.tokens.toLocaleString()+' Token'),
          t.lastReturn&&h('div',null,'最近退回或重开：'+(t.lastReturn.text||'未附说明')),
          t.loaded?.length>0&&h('div',null,'已加载：'+t.loaded.join('、')),
          t.experienceRefs?.length>0&&h('div',null,'本轮经验（验收结果不证明方法有效）：',t.experienceRefs.map(r=>(r.source==='profile'?'已验证通用方法 ':'本范围参考 ')+r.id+(r.reason?' · 声明采用：'+r.reason:' · 仅备选')).join('、')),
          t.loadFailed?.length>0&&h('div',null,'加载失败：'+t.loadFailed.join('、')),
          t.used?.length>0&&h('div',null,'提交时声明采用：'+t.used.join('、')),
          result&&h('div',null,'提交原文：',result),t.checkpoint&&h('div',null,'检查点：',t.checkpoint),t.review&&h('div',null,'整票意见：',t.review),t.evidence&&h('div',null,'核验依据：',t.evidence)))
    }
}
