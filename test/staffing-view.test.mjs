import test from 'node:test'
import assert from 'node:assert/strict'
import { currentWork, createWG1, projector, staffingView } from '../client/wg1.js'
import { projectRoom } from '../lib/room-projection.mjs'
import { computeLayout } from '../client/dumate-scene/src/layout.mjs'

const root='room-a'
const employee=(n,name,status='active')=>({id:'dsh-default-0'+n,name,role:name,status})
const lead=employee(0,'主控'),ppt=employee(8,'改名的演示主管'),draw=employee(3,'绘图手')
const disabled=employee(4,'停用', 'disabled')
const room={bound:true,employees:[lead,ppt,draw,disabled,employee(7,'退役')],members:[
  {sid:root,employee:lead},{sid:'old',employee:ppt},{sid:'current',employee:ppt},
]}
test('当前岗位用稳定员工绑定合并；同名未绑定和实际助手各独立',()=>{
  const team=[
    {sid:root,name:'主控'},{sid:'old',name:ppt.name},{sid:'current',name:'改名二',live:true},
    {sid:'unbound',name:ppt.name},{sid:'helper',name:'整理数据',parentId:'current'},
  ]
  const result=staffingView({root,team,room,reachable:new Set([root,'current','helper'])})
  assert.deepEqual(result.rows[0][1].map(m=>m.sid),['old','current'])
  assert.equal(result.rows.length,4)
  assert.equal(result.onDuty,2)
  assert.equal(result.assistants,1)
  assert.deepEqual(result.standby.map(e=>e.id),[draw.id])
})
test('单人首屏显示启用待命岗位；盲审不给名册或绑定分组',()=>{
  const team=[{sid:root,name:'主控'}]
  const result=staffingView({root,team,room,reachable:new Set([root])})
  assert.equal(result.onDuty,1);assert.deepEqual(result.standby.map(e=>e.id),[ppt.id,draw.id])
  const blind=staffingView({root,team:[...team,{sid:'old'},{sid:'current'}],room,reachable:new Set([root]),blind:true})
  assert.equal(blind.rows.length,3);assert.equal(blind.binding.size,0);assert.deepEqual(blind.standby,[])
})
test('转瞬可见状态不代替稳定任务目标或真实分派计数',()=>{
  const team=[{sid:root,live:true},{sid:'current',live:true}]
  const activity=m=>m.sid===root?'正在整理需求':'正在校对第 2 份'
  assert.deepEqual(currentWork(team,{},root,activity,x=>x),{
    title:'暂无分派单',action:'正在整理需求',controllerWorking:true
  })
  const work=currentWork(team,{goal:'三份组会 PPT',tasks:[{ownerId:'current',title:'第 2 份',state:'执行中'}]},root,activity,()=>ppt.name)
  assert.deepEqual(work,{title:'三份组会 PPT',action:ppt.name+' · 正在校对第 2 份',controllerWorking:false})
})
test('真实主管关系优先于进程父级，PPT 主管保留非助手和弹性首席',()=>{
  const s={root,chat:[],members:[{sid:root,employeeId:lead.id},{sid:'d',employeeId:draw.id},
      {sid:'p',name:ppt.name,employeeId:ppt.id,parentId:'d'},
      {sid:'a',parentId:'d',supervisorSid:'p',supervisorEmployeeId:ppt.id}]}
  const events=createWG1(root).update(s).filter(e=>e.type==='member')
  assert.equal(events.find(e=>e.actorId==='p').payload.mentorId,null)
  assert.equal(events.find(e=>e.actorId==='p').payload.seat,null)
  assert.equal(events.find(e=>e.actorId==='a').payload.mentorId,'p')
  const project=projector(root,{project:()=>({members:[{id:'p',name:ppt.name}],effects:[],messages:[]})})
  const view=project(s,100)
  assert.equal(view.members[0].benchPriority,1)
  const layout=computeLayout({members:[{id:'x',name:'临时成员',state:'idle'},{...view.members[0],state:'idle'}]})
  assert.equal(layout.actors.find(m=>m.id==='p').benchIndex,0)
})
test('房间公开名册输出固定身份；合法主管关系与真实会话匹配',()=>{
  const helper=employee(9,'助手')
  const state={sessions:[{id:root,employeeId:lead.id,groupId:root},{id:'p',employeeId:ppt.id,groupId:root},{id:'a',employeeId:helper.id,groupId:root}],
    groups:[{id:root}],employees:[lead,ppt,helper,disabled],events:[
      {type:'skill.loaded',groupId:root,sessionId:'p',actorEmployeeId:ppt.id,data:{skillId:'office',outcome:'loaded'}},
      {type:'skill.load.requested',groupId:root,sessionId:'p',actorEmployeeId:ppt.id,data:{skillId:'ppt-master',outcome:'pending'}}
    ]}
  const snapshot={members:[{sid:root},{sid:'p'},{sid:'a'}]}
  const input={sessionId:root,state,snapshot,assignments:[{rootSid:root,workItemId:'ppt-2',employeeId:helper.id,childSid:'a',supervisorSid:'p',supervisorEmployeeId:ppt.id}]}
  const view=projectRoom(input)
  assert.equal(view.members.find(m=>m.sid==='a').supervisorSid,'p')
  assert.deepEqual(view.employees.map(e=>e.id),[lead.id,ppt.id,helper.id])
  assert.deepEqual(view.members.find(m=>m.sid==='p').skillReceipts,[{skillId:'office',status:'loaded'},{skillId:'ppt-master',status:'pending'}])
  assert.deepEqual(projectRoom({...input,snapshot:{...snapshot,blind:true}}).employees,[])
})
