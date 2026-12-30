import test from 'node:test'
import assert from 'node:assert/strict'
import { installCrew } from '../lib/crew/crew-host.mjs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'workgroup-topic-')), agents=new Map(), hooks={}, inbox=[]
  let tool
  const ctx={on:(k,f)=>hooks[k]=f,effect:f=>{const end=f();if(typeof end==='function')t.after(end)},
    get:k=>k==='agents'?agents:k==='tools'?{register:x=>{tool=x}}:null,
    subagents:{rootOf:()=>agents.get('R'),namesOf:a=>({self:a.id}),
      prompt:async q=>inbox.push({sid:q.childSessionId,text:q.content[0].text})}}
  const host=installCrew(ctx,dir)
  for(const sid of ['R','A','B']){
    const receive=m=>inbox.push({sid,text:m.content[0].text})
    const a={id:sid,session:{id:sid,header:{cwd:dir}},status:'idle',options:{provider:sid,model:'test'},model:{current:()=>({provider:sid,model:'test'})},steer:receive,followup:receive}
    agents.set(sid,a);hooks['session/event'](a.session,{type:'turn/start',data:{}})
  }
  const view=()=>host.control({sid:'R',action:'view'})
  const control=values=>host.control({sid:'R',rev:view().rev,...values})
  const act=(sid,args)=>tool.execute(args,{agent:agents.get(sid)})
  const coordinate=async clientId=>(await control({action:'say',to:'R',coordinate:true,clientId,text:'这页图太密，大家怎么看？'})).chat.at(-1)
  return {view,control,act,coordinate,inbox}
}
test('普通群聊只入记录；协作问题只交主控，无参加者也可写单人纪要',async t=>{
  const f=fixture(t)
  const s=await f.control({action:'say',to:'all',passive:true,clientId:'ordinary-1',text:'大家好'})
  assert.equal(s.chat.at(-1).status,'shown')
  assert.deepEqual(f.inbox,[])
  const q=await f.coordinate('coord-1')
  assert.equal(q.thread,'coordinated')
  assert.deepEqual(f.inbox.map(x=>x.sid),['R'])
  assert.equal(f.view().topics[0].status,'coordinating')
  assert.equal((await f.act('R',{action:'say',taskId:q.id+':end',text:'图太密，先删次要标注'})).ok,true)
  const v=f.view()
  assert.equal(v.topics[0].status,'solo')
  assert.equal(v.topics[0].summary.conclusion,'图太密，先删次要标注')
  assert.equal(v.tasks.length,0)
})

test('主控一次邀请，独立观点与单一纪要，行动项只交主控一次且以真实票据回填',async t=>{
  const f=fixture(t)
  const q=await f.coordinate('coord-2')
  assert.equal((await f.act('R',{action:'discuss',taskId:q.id,targets:['A','B']})).ok,true)
  assert.equal(f.view().topics[0].status,'collecting')
  assert.deepEqual(f.inbox.map(x=>x.sid),['R','A','B'])
  assert.ok(f.inbox.slice(1).every(x=>x.text.includes('仅讨论，不执行操作、不派工')))
  assert.equal((await f.act('A',{action:'say',taskId:q.id,text:'先删英文缩略'})).ok,true)
  assert.equal((await f.act('B',{action:'say',taskId:q.id,text:'先改字号'})).ok,true)
  assert.equal(f.view().topics[0].status,'summarizing')
  assert.equal(f.inbox.at(-1).sid,'R')
  const summary={conclusion:'保留图例，放大字号',evidence:['标题和注释字号差距小'],disagreements:['是否删去缩略'],actions:[{title:'放大字号',owner:'编排负责人'}]}
  assert.equal((await f.act('R',{action:'say',taskId:q.id+':end',text:'两人均建议降低密度',summary})).ok,true)
  assert.equal(f.view().topics[0].status,'summarized')
  assert.equal(f.view().topics[0].summary.actions[0].title,'放大字号')
  assert.equal(f.view().tasks.length,0)
  const convert=()=>f.control({action:'discussionTask',topicId:q.id,actionItemId:'A1'})
  await convert();await convert()
  assert.equal(f.inbox.filter(x=>x.text.includes('明确选择转任务')).length,1)
  assert.equal(f.view().topics[0].conversions.A1.status,'requested')
  assert.equal((await f.act('R',{action:'start',text:'放大字号'})).ok,true)
  const task=f.view().tasks.at(0).id
  assert.equal((await f.act('R',{action:'discussionLinked',topicId:q.id,actionItemId:'A1',taskId:task})).ok,true)
  assert.equal(f.view().topics[0].conversions.A1.taskId,task)
})

test('未发言者可见且超时不阻塞；晚到仅补记不重复邀请总结',async t=>{
  const start=Date.now()
  const now=t.mock.method(Date,'now',()=>start)
  const f=fixture(t)
  const q=await f.coordinate('coord-3')
  assert.equal((await f.act('R',{action:'discuss',taskId:q.id,targets:['A','B']})).ok,true)
  assert.equal((await f.act('A',{action:'say',taskId:q.id,text:'意见一'})).ok,true)
  now.mock.mockImplementation(()=>start+600001)
  assert.equal(f.view().topics[0].status,'incomplete')
  assert.ok(f.view().topics[0].unanswered.some(x=>x.sid==='B'))
  assert.equal((await f.act('R',{action:'say',taskId:q.id+':end',text:'依据已收到的一条意见先小改'})).ok,true)
  assert.equal(f.view().topics[0].status,'incomplete')
  const previous=f.inbox.length
  assert.equal((await f.act('B',{action:'say',taskId:q.id,text:'晚到的意见'})).ok,true)
  assert.equal(f.view().chat.at(-1).late,true)
  assert.equal(f.inbox.length,previous)
  assert.equal(f.view().topics[0].summary.conclusion,'依据已收到的一条意见先小改')
})
