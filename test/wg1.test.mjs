import test from 'node:test'
import assert from 'node:assert/strict'
import {lastFault} from '../index.js'
import {createWG1,wgActions,createRoom} from '../client/wg1.js'
const msg={sid:'b',kind:'chat',id:'M1',text:'检查',at:10,status:'queued',targets:['a','b']}
const group={root:'A',rev:1,chat:[msg],members:[{sid:'a',employeeId:'dsh-default-01',parentId:'A'},{sid:'b',parentId:'a'}],tasks:[]}
const events=(a,t)=>a.filter(e=>e.type===t)
test('explicit fault evidence only; do not expose raw errors',()=>{
  const end=error=>({type:'turn/end',time:42,sessionId:'a',data:{reason:{kind:'error',error:{...error,message:'private'}}}})
  for(const [error,state] of [[{status:429},'limited'],[{code:'insufficient_balance'},'quota'],[{code:'ENETDOWN'},'offline'],[{status:402},'failed'],[{code:'ETIMEDOUT'},'failed']]){
    assert.deepEqual(lastFault('a',[end(error)]),{state,at:42})
    assert.equal(lastFault('b',[end(error)]),null)
    assert.equal(lastFault('a',[end(error),{type:'turn/end',data:{reason:{kind:'completed'}}}]),null)
  }
})
test('leaving and returning emit distinct events',()=>{
  const b=createWG1('A');b.update(group)
  assert.equal(events(b.update({...group,members:[]}), 'leave').length,2)
  assert.equal(events(b.update(group),'member').length,2)
})
test('same ids across groups; reject foreign, blind and stale',()=>{
  const a=createWG1('A'),b=createWG1('B')
  assert.throws(()=>a.update({...group,blind:true}))
  assert.throws(()=>a.update({...group,root:'B'}))
  const x=a.update(group),y=b.update({...group,root:'B'})
  assert.notEqual(x[0].id,y[0].id)
  assert.equal(events(x,'member')[0].payload.seat,1)
  assert.equal(events(x,'member')[1].payload.mentorId,'a')
  assert.deepEqual(a.update({...group,rev:0,chat:[{...msg,id:'M2'}]}),[])
})
test('partial receipts, replay and repeated snapshots',()=>{
  const b=createWG1('A');b.update(group)
  const s={...group,chat:[{...msg,status:'partial',deliveredTo:['a']},{...msg,id:'M2',at:9},{...msg,id:'M3',at:12,catchup:true}]}
  const d=b.update(s)
  assert.deepEqual(events(d,'delivery')[0].payload.deliveredTo,['a'])
  assert.deepEqual(events(d,'message').map(m=>m.replay),[true])
  assert.deepEqual(b.update(s),[])
  assert.equal(events(b.update({...s,replay:true,chat:[{...msg,id:'M4',at:50}]}),'message')[0].replay,true)
})
test('task review stays ticket scoped; attachment metadata excludes path',()=>{
  const b=createWG1('A'),s={...group,tasks:[{id:'T',state:'待验收',approved:true,ownerId:'a'}],files:[{id:'f',sid:'a',version:'1',path:'secret'},{id:'x',sid:'b',version:'1',root:'B'}]}
  const d=b.update(s)
  assert.equal(events(d,'task')[0].payload.scope,'ticket');assert.equal(events(d,'artifact').length,1)
  assert(!JSON.stringify(d).includes('secret'))
  for(const state of ['执行中','待验收','已验收','已交付']){
    s.tasks[0].state=state
    assert.deepEqual(b.update(s).map(e=>[e.type,e.payload.state]),[['task',state]])
  }
})
test('send requires matching receipt; invalid targets and stale callbacks fail closed',async()=>{
  let current=group,count=0,status='partial'
  const act=wgActions('A',()=>current,{send:async d=>{count++;assert.equal(d.to,'a');return {ok:true,receipt:{status,clientId:d.clientId}}}})
  const send=mentionIds=>act({type:'send',payload:{text:'检查',mentionIds}})
  assert.equal((await send(['x'])).ok,false);assert.equal((await send(['a'])).ok,false)
  status='delivered';assert.equal((await send(['a','b'])).ok,true)
  current={...group,root:'B'};assert.equal((await send(['a'])).ok,false);assert.equal(count,2)
})
test('action whitelist and file lookup',async()=>{
  const act=wgActions('A',()=>({...group,chat:[msg,{...msg,id:'M2',targets:['A']}],files:[{sid:'a',id:'f'}]}),{openFile:id=>id,openMessage:id=>id,openMember:id=>id,openChat:()=>true})
  assert.equal((await act({type:'openMessage',id:'M1'})).ok,false)
  for(const [type,id] of [['openFile','f'],['openMember','b'],['openMessage','M2']])assert.equal(await act({type,id}),id)
  assert.equal(await act({type:'openChat'}),true)
  for(const type of ['openFile','markRead','approve'])assert.equal((await act({type,id:'secret'})).ok,false)
})
test('factory contract injects shared avatar and React without registering UI',()=>{
  const R={},avatar=()=>null
  const Room=createRoom(R,{createChat:(react,o)=>{assert.equal(react,R);assert.equal(o.Avatar,avatar)}},{createAvatar:()=>avatar,createScene:r=>assert.equal(r,R)})
  assert.equal(typeof Room,'function')
})
