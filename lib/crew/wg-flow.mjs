const checks={code:'测试命令与覆盖范围',paper:'引文和数据核对',presentation:'逐页渲染检查',research:'来源交叉核对',other:'验收方法'}
export const flowFields={
  dependsOn:{type:'array',maxItems:12,items:{type:'string'},description:'start 引用同群已有票号，全部验收后放行'},
  evidenceType:{type:'string',enum:Object.keys(checks),description:'start 指定分类后，submit 还须填写 evidenceDetails'},
  evidenceDetails:{type:'object',additionalProperties:false,required:['artifact','check','result'],
    description:'产物、分类检查（测试命令/引文核实/逐页渲染/来源交叉核对）、结果；不代替宿主回执',
    properties:{artifact:{type:'string'},check:{type:'string'},result:{type:'string'}}}
}

// 仅领票时引用旧票，不可追加反向边。
export function startFields(tasks,{dependsOn=[],evidenceType}){
  if(!Array.isArray(dependsOn)||dependsOn.length>12||dependsOn.some(id=>typeof id!=='string'||!tasks.some(t=>t.id===id)))throw Error('依赖须为本群已有工单，至多 12 张')
  if(evidenceType!==undefined&&!flowFields.evidenceType.enum.includes(evidenceType))throw Error('未知验收类型')
  return {...(dependsOn.length?{dependsOn:[...new Set(dependsOn)]}:{}),...(evidenceType?{evidenceType}:{})}
}

export function waitingFor(tasks,t){
  return (t.dependsOn||[]).filter(id=>!tasks.some(p=>p.id===id&&['已验收','已交付'].includes(p.state)&&p.acceptProof))
}

export function requireReady(tasks,t){
  const ids=waitingFor(tasks,t)
  if(ids.length)throw Error('等待前置工单验收：'+ids.join('、'))
}

export function categoryEvidence(type,details,clean){
  const artifact=clean(details?.artifact),check=clean(details?.check),result=clean(details?.result)
  if(!artifact||!check||!result)throw Error('请提供分类证据：产物、'+checks[type]+'、结果')
  return {artifact,check,result}
}
