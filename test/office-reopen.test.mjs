import test from 'node:test'
import assert from 'node:assert/strict'
import {createOfficeEncounters} from '../client/wg1.js'

const root='controller', worker='research', reviewer='reviewer'
const members=[root,worker,reviewer].map(sid=>({sid}))
const ticket=(other={})=>({id:'T7',ownerId:worker,title:'成果页检查',state:'待验收',rework:0,updatedAt:100,...other})
const opened=(other={})=>ticket({state:'执行中',rework:1,updatedAt:110,...other})
const row=(id,at,other={})=>({id,at,sid:root,kind:'system',action:'rework',round:1,
  taskId:'T7',to:'all',status:'shown',text:'局部返工 T7 · 请补测窄栏换行。',...other})
const claim=(other={})=>row('M1',101,{kind:'claim',action:'start',round:0,sid:worker,text:'成果页检查',...other})
const submit=(other={})=>row('M3',120,{kind:'progress',action:'submit',sid:worker,text:'已提交 T7 · 已完成窄栏复测。',...other})
const snap=(chat,tasks,other={})=>({root,members,chat,tasks,...other})

test('host claim is a solo owner event, then root rework and the next submission preserve real directions',()=>{
  const update=createOfficeEncounters(root)
  update(snap([],[]),100)
  const [work]=update(snap([claim()],[ticket({state:'执行中'})]),101)
  assert.deepEqual([work.from,work.to,work.mode,work.text,work.ref],[worker,null,'say','已领：成果页检查','M1'])
  const firstSubmit=submit({id:'M2',at:106,round:0})
  assert.ok(update(snap([claim(),firstSubmit],[ticket()]),106).some(x=>x.ref==='M2'&&x.animate))
  const rootRework=row('M4',110)
  const [rework]=update(snap([rootRework],[opened()]),110)
  assert.deepEqual([rework.from,rework.to,rework.mode,rework.text,rework.ref],[root,worker,'handoff','请补测窄栏换行。','M4'])
  assert.equal(rework.animate,true)
  const again=update(snap([firstSubmit,rootRework,submit()],[opened({state:'待验收',updatedAt:120})]),120)
  assert.deepEqual(again.map(e=>e.ref),['M4','M3'])
  assert.ok(again[1].animate)
  assert.notEqual(again[0].id,again[1].id)
})

test('reject uses actual public author, cannot impersonate owner or treat a member rework as root action',()=>{
  const update=createOfficeEncounters(root)
  update(snap([],[ticket()]),100)
  const reject=row('M2',110,{action:'reject',sid:reviewer,text:'复审退回 T7 · 原图待核对。'})
  const [rework]=update(snap([reject],[opened()]),110)
  assert.deepEqual([rework.from,rework.to,rework.mode,rework.ref],[reviewer,worker,'handoff','M2'])
  const forged={...reject,id:'M4',sid:worker}
  assert.deepEqual(update(snap([forged],[opened()]),111),[])
  assert.deepEqual(update(snap([row('M5',112,{sid:reviewer})],[opened()]),112),[])
})

test('state first: neutral task only, later real ref coalesces onto the same new-round ID',()=>{
  const update=createOfficeEncounters(root)
  update(snap([],[ticket()]),100)
  const [notice]=update(snap([],[opened({checkpoint:'机密背景不得冒充发言'})]),111)
  assert.deepEqual([notice.from,notice.to,notice.mode,notice.text,notice.ref,notice.taskId],
    [null,null,'board','任务已重开',null,'T7'])
  assert.equal(notice.animate,true)
  const real=row('M8',110)
  const now=update(snap([real],[opened()]),113)
  assert.equal(now.length,1)
  assert.equal(now[0].id,notice.id)
  assert.equal(now[0].ref,'M8')
  assert.equal(now[0].from,root)
  assert.deepEqual(update(snap([{...real,withdrawn:true}],[opened()]),114),[])
  assert.deepEqual(update(snap([],[opened()]),115),[])
})

test('journal first waits for the authoritative next round, emits once, and state cannot retrigger',()=>{
  const update=createOfficeEncounters(root)
  update(snap([],[ticket()]),100)
  const real=row('M6',110)
  const before=update(snap([real],[ticket()]),110)
  assert.deepEqual(before,[])
  const [after]=update(snap([real],[opened()]),112)
  assert.equal(after.ref,'M6')
  assert.equal(after.animate,true)
  const [duplicate]=update(snap([real,real],[opened()]),113)
  assert.equal(duplicate.id,after.id)
  assert.deepEqual(update(snap([],[opened()]),114),[])
})

test('state-only reopen needs adjacent authorized task revisions, stable owner, exact increment and current timestamp',()=>{
  const tryNext=(prior,after,options={})=>{
    const update=createOfficeEncounters(root)
    update(snap([],[ticket(prior)]),100)
    return update(snap([],[opened(after)],options),110)
  }
  assert.equal(tryNext({state:'执行中'},{})[0]?.mode,'board')
  assert.deepEqual(tryNext({}, {rework:2}),[])
  assert.deepEqual(tryNext({}, {state:'待验收'}),[])
  assert.deepEqual(tryNext({}, {ownerId:reviewer}),[])
  assert.deepEqual(tryNext({}, {updatedAt:99}),[])
  assert.deepEqual(tryNext({}, {updatedAt:null}),[])
  assert.deepEqual(tryNext({}, {},{paused:true}),[])
  assert.deepEqual(tryNext({}, {},{readOnly:true}),[])
  assert.deepEqual(tryNext({}, {},{blind:true}),[])
})

test('new scopes and history never animate; hidden source does not turn into a task-only hint',()=>{
  const fresh=createOfficeEncounters(root)
  assert.deepEqual(fresh(snap([],[opened()]),110),[])
  const [historical]=fresh(snap([row('M9',108,{replay:true})],[opened()]),111)
  assert.equal(historical,undefined)
  const update=createOfficeEncounters(root)
  update(snap([],[ticket()]),100)
  const hidden=row('M5',110,{restricted:true})
  assert.deepEqual(update(snap([hidden],[opened()]),110),[])
  assert.deepEqual(update(snap([],[opened()]),111),[])
  const pause=createOfficeEncounters(root)
  pause(snap([],[ticket()]),100)
  pause(snap([],[ticket()],{paused:true}),105)
  assert.deepEqual(pause(snap([],[opened()]),110),[])
})

test('later rounds, unrelated or invalid claim rows do not substitute a task owner',()=>{
  const update=createOfficeEncounters(root)
  update(snap([],[]),100)
  const invalid=[
    claim({id:'M23',sid:root}),claim({id:'M24',groupId:'other'}),claim({id:'M25',hidden:true}),
    claim({id:'M26',action:'checkpoint'}),claim({id:'M27',round:2})
  ]
  assert.deepEqual(update(snap(invalid,[ticket({state:'执行中'})]),102),[])
  assert.deepEqual(update(snap([claim({id:'M28',sid:root})],[ticket({ownerId:worker})]),103),[])
})
