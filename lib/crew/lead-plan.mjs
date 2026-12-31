// The model resolves references and exclusions. Never infer permission from a stored plan.
import {selectSkills} from './role-index.mjs'
export const decisionSchema={type:'object',additionalProperties:false,required:['turn','intent','objective'],properties:{
  turn:{type:'integer'},intent:{type:'string',enum:['discuss','direct','execute']},objective:{type:'string'},
  constraints:{type:'string'},acceptance:{type:'string'},independent:{type:'boolean'},count:{type:'integer'},assistants:{type:'integer'},
  team:{type:'array',maxItems:7,items:{type:'object',additionalProperties:false,required:['employeeId'],properties:{employeeId:{type:'string'},requiredSkillIds:{type:'array',maxItems:12,items:{type:'string'}},skillIds:{type:'array',maxItems:8,items:{type:'string'}}}}}
}}
export function rememberRequest(d,goal){
  d.requestTurn=(d.requestTurn||0)+1
  d.previousDecision=d.decision||d.previousDecision
  delete d.decision
  const follow=/^(?:行[，, ]*)?(继续|接着做|继续执行|恢复执行|接着来|开始做吧|开始吧|就这样做|按上面的方案执行|resume|continue)[。！!\s]*$/i.test(goal)
  d.requestTrail=[...(d.requestTrail||[]),goal].slice(-6)
  if(!follow||!d.goal)d.goal=goal
  d.rev++
}
const check=(v,msg)=>{if(!v)throw Error(msg)}
export function decisionFor(d,raw,cfg,clean){
  check(raw&&raw.turn===d.requestTurn&&raw.turn>0,'请先 view 核对当前用户轮次，不能复用旧决定')
  check(['execute','direct','discuss'].includes(raw.intent),'未知任务意图')
  const field=(v,n)=>{check(typeof v==='string'&&v.length<=n,'计划字段超长或格式不符');return clean(v,n)}
  const objective=field(raw.objective,2400),constraints=field(raw.constraints??'',1600),acceptance=field(raw.acceptance??'',800)
  check(objective,'目标不能为空')
  const execute=raw.intent==='execute',rows=raw.team??[],count=raw.count??1,assistants=raw.assistants??0
  check(Array.isArray(rows)&&rows.length<=7&&(execute?rows.length&&acceptance:!rows.length&&!assistants),'执行计划须有岗位和验收标准，咨询/直办不派人')
  check(Number.isSafeInteger(count)&&count>0&&count<=10000&&Number.isInteger(assistants)&&assistants>=0&&assistants<=7&&assistants<count,'核对交付物数量和助手数量')
  const skills=(ids,n)=>{check(Array.isArray(ids)&&ids.length<=n&&ids.every(x=>typeof x==='string'&&/^[a-z0-9_-]{1,64}$/i.test(x)),'技能 ID 无效');return [...new Set(ids)]}
  const team=rows.map(r=>{
    if(['doubao','dumate'].includes(r?.employeeId)){
      check(!skills(r.requiredSkillIds??[],12).length&&!skills(r.skillIds??[],8).length,'外部岗位不加载本机技能')
      return {employeeId:r.employeeId,external:true,requiredSkillIds:[],skillIds:[]}
    }
    check(cfg.roles.some(x=>'dsh-default-0'+x.key===r?.employeeId),'岗位不在固定目录，请先 sync')
    return {employeeId:r.employeeId,requiredSkillIds:skills(r.requiredSkillIds??[],12),skillIds:skills(r.skillIds??[],8)}
  })
  check(new Set(team.map(r=>r.employeeId)).size===team.length,'同一岗位不重复派，使用助手或分批')
  return {turn:raw.turn,intent:raw.intent,objective,constraints,acceptance,count,assistants,team,independent:raw.independent===true}
}
export function resolveDecision(base,decision,cfg,history,capacity,parallel){
  if(!decision)return {...base,source:'candidate'}
  const {intent,team,count,assistants,objective}=decision
  if(intent!=='execute')return {kind:intent==='discuss'?'咨询':'直办',mode:'亲自执行',source:'lead',roles:[],team:[],assistantLimit:0,independent:false,reason:'主控决定不派单'}
  if(base.workflow)return {...base,source:'workflow'}
  const members=team.map(row=>{
    if(row.external)return {employeeId:row.employeeId,external:true,name:row.employeeId==='doubao'?'豆包':'DuMate',skills:[],requiredSkillIds:[]}
    const key=row.employeeId.slice(-1),matching=base.team?.find(x=>x.employeeId===row.employeeId)
    const requiredSkillIds=[...new Set([...row.requiredSkillIds,...(matching?.requiredSkillIds||[])])]
    const skills=selectSkills(cfg,key,key==='5'?'独立核验':objective,[...requiredSkillIds,...row.skillIds,...(matching?.skills||[])],history)
    return {employeeId:row.employeeId,name:cfg.names[key],skills,requiredSkillIds}
  })
  const independent=!!(base.independent||decision.independent||team.length>1||assistants||/跨模块|高影响|生产环境|正式上线/.test(objective))
  if(independent&&!members.some(r=>r.employeeId==='dsh-default-05'))members.push({employeeId:'dsh-default-05',name:cfg.names[5],skills:selectSkills(cfg,'5','独立核验',base.kind==='开发'?['ponytail-review']:[],history)})
  const assistantLimit=parallel?Math.max(0,Math.min(assistants,capacity-members.length)):0
  return {...base,source:'lead',team:members,roles:members.map(x=>x.name),independent,deliverableCount:count,assistantLimit,
    reason:`主控计划：${count} 份，最多 ${assistantLimit} 名助手，容量不足分批；以实际绑定和验收为准。`}
}
