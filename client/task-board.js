const groups=['待处理','进行中','其他','已结束']
function group(t){
  if(stuck(t))return 0
  if(['待验收','已验收','卡住','阻塞','待复审','退回'].includes(t.state))return 0
  if(t.state==='执行中')return t.rework>0?0:1
  return ['已交付','已关闭','已取消'].includes(t.state)?3:2
}
function stuck(t){return ['卡住','阻塞'].includes(t.state)||t.state==='执行中'&&(t.recovery||t.blocked)}
export function boardRows(crew,sid){
  if(!sid||!crew||crew.blind||crew.root!=null&&crew.root!==sid||!Array.isArray(crew.tasks))return []
  const rows=new Map()
  for(const t of crew.tasks)if(t?.id&&[t.root,t.groupId].every(k=>k==null||k===sid))rows.set(t.id,t)
  const rank=t=>stuck(t)?-1:group(t)
  return [...rows.values()].sort((a,b)=>rank(a)-rank(b)||(b.updatedAt||0)-(a.updatedAt||0))
}
function nextAction(t){
  if(t.state==='待验收')return t.independent&&!t.approved?'异源复审':'主控验收'
  if(t.state==='已验收')return '主控交付'
  if(stuck(t))return '主控核实卡点'
  if(t.state==='执行中')return t.rework?'负责人返工后提交':'负责人提交结果'
  return ''
}
export function TaskBoard({R,crew,sid,name,brief}){
  const h=R.createElement,[filter,set]=R.useState(-1),tasks=boardRows(crew,sid)
  const counts=groups.map((_,i)=>tasks.filter(t=>group(t)===i).length)
  const active=counts[filter]?filter:-1
  R.useEffect(()=>{if(active!==filter)set(-1)},[active,filter])
  const shown=active<0?tasks:tasks.filter(t=>group(t)===active)
  const row={display:'flex',alignItems:'baseline',flexWrap:'wrap',gap:6}
  const tab=(title,i,n)=>h('button',{type:'button',key:i,style:{fontSize:13,margin:0,padding:'5px 7px',flex:'1 0 auto'},'aria-pressed':i===active,onClick:()=>set(i)},title+' '+n)
  return h('section',{style:{overflowWrap:'anywhere',minWidth:0}},
    h('div',{style:{...row,justifyContent:'space-between'}},h('strong',null,'本群复盘'),h('small',null,'已交付 '+tasks.filter(t=>t.state==='已交付').length+' / '+tasks.length)),
    !tasks.length?h('p',null,'暂无任务单。成员领票后，这里会显示负责人和进展。'):
    h('div',{role:'group','aria-label':'按任务状态筛选',style:{...row,gap:2,marginBlock:8}},tab('全部',-1,tasks.length),groups.map((g,i)=>counts[i]?tab(g,i,counts[i]):null)),
    shown.slice(0,3).map(card),
    shown.length>3?h('details',{key:sid+':'+active},h('summary',null,'查看其余 '+(shown.length-3)+' 项'),shown.slice(3).map(card)):null)
    function card(t){
      const title=String(t.title||'').replace(/^\[WG-[\da-f]+\]\s*/i,'')||'未命名任务'
      const tone=['#ffd18b','var(--mint)','#b7c5d9','#b7c5d9'][group(t)]
      const status=t.state==='已验收'?'已验收 · 待交付':t.state||'状态未知'
      const submitted=['待验收','已验收','已交付'].includes(t.state)
      const result=submitted&&t.submission
      const text=stuck(t)&&t.recovery||result||(t.progress??(/^验收[:：]/.test(t.checkpoint)?'':t.checkpoint))
      const next=nextAction(t)
      return h('div',{key:t.id,style:{marginBlock:10,padding:'2px 10px',borderInlineStart:'3px solid '+tone}},
        h('div',{style:row},h('b',{style:{color:tone}},status),h('small',null,t.ownerId?name(t.ownerId):'未指定负责人'),t.rework>0?h('small',null,'返工 '+t.rework+' 次'):null),
        h('strong',null,title),text&&h('div',null,(stuck(t)?'卡点：':result?'结果：':'进展：')+brief({kind:'progress',text})),
        !result&&h('div',null,h('small',null,'结果：未上报')),
        next&&h('div',null,'下一步：'+next),
        h('details',null,h('summary',null,'原始记录 · '+t.id),h('div',{style:{whiteSpace:'pre-wrap'}},t.title),
          result&&h('div',null,'提交原文：',result),t.checkpoint&&h('div',null,'检查点：',t.checkpoint),t.review&&h('div',null,'整票意见：',t.review),t.evidence&&h('div',null,'核验依据：',t.evidence)))
    }
}
