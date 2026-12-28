import test from 'node:test'
import assert from 'node:assert/strict'
import {createOfficeEncounters,projector,wgActions} from '../client/wg1.js'
import * as core from '../client/ds-core/index.mjs'

const root='root-id', research='research', analyst='analyst', review='review'
const members=[root,research,analyst,review].map((sid,i)=>({sid,name:sid,employeeId:'dsh-default-0'+i,live:true}))
const ticket=(extra={})=>({id:'T7',ownerId:research,title:'成果页检查',state:'待验收',rework:0,...extra})
const row=(id,at,extra={})=>({id,at,sid:research,kind:'progress',action:'submit',round:0,taskId:'T7',
  to:'all',status:'shown',text:'已提交 T7 · 摘要：长名换行已测，320px 实机待验。\nnode C:\\test\\verify.mjs',...extra})
const chat=(id,at,sid,to,text,extra={})=>({id,at,sid,to,text,kind:'chat',status:'delivered',
  deliveredTo:[to],...extra})
const snap=(chat,tasks=[ticket()],extra={})=>({root,members,rev:1,chat,tasks,...extra})

test('six older submissions establish baseline; current real submission owns one encounter and retains limitation',()=>{
  const next=createOfficeEncounters(root)
  const tasks=Array.from({length:7},(_,i)=>ticket({id:'T'+(i+1),submittedAt:i<6?10+i:22}))
  const old=tasks.slice(0,6).map((t,i)=>row('M'+i,10+i,{taskId:t.id}))
  assert.deepEqual(next(snap(old,tasks.slice(0,6)),20).map(x=>x.animate),Array(6).fill(false))
  const fresh=row('M11',22)
  // Task state and journal entry refer to the same round. Do not double-animate.
  const result=next(snap([...old,fresh],tasks),22)
  const one=result.filter(x=>x.animate)
  assert.equal(one.length,1)
  assert.deepEqual([one[0].from,one[0].to,one[0].mode,one[0].ref,one[0].taskId],
    [research,root,'handoff','M11','T7'])
  assert.equal(one[0].text,'长名换行已测，320px 实机待验。')
  assert.ok(next(snap([fresh,...old.reverse()],tasks.slice().reverse()),23).filter(x=>x.animate).length===1)
  assert.equal(result.some(x=>x.text.includes('node')||x.text.includes('已通过')),false)
})

test('state-only confirmed submission provides task fallback, later source merges into same key, withdrawal stays silent',()=>{
  const next=createOfficeEncounters(root)
  next(snap([],[ticket({state:'执行中'})]),100)
  const tasks=[ticket({submittedAt:110})]
  const [taskOnly]=next(snap([],tasks),110)
  assert.equal(taskOnly.ref,null)
  assert.equal(taskOnly.taskId,'T7')
  assert.equal(taskOnly.animate,true)
  const [attributed]=next(snap([row('M19',110)],tasks),112)
  assert.equal(attributed.id,taskOnly.id)
  assert.equal(attributed.ref,'M19')
  assert.deepEqual(next(snap([row('M19',110,{withdrawn:true})],tasks),114),[])
  assert.deepEqual(next(snap([],tasks),115),[])
})

test('rework invalidates the old round; real reverse feedback and resubmission have different keys',()=>{
  const next=createOfficeEncounters(root)
  const sent=row('M20',110)
  next(snap([sent]),110)
  const reject=row('M21',115,{sid:root,action:'reject',round:1,kind:'system',text:'复审退回 T7 · 请补测 320px 下的换行。'})
  const [feedback]=next(snap([sent,reject],[ticket({rework:1,state:'执行中'})]),115)
  assert.deepEqual([feedback.from,feedback.to,feedback.mode,feedback.ref],[root,research,'handoff','M21'])
  const again=row('M22',120,{round:1})
  const pair=next(snap([reject,again,sent],[ticket({rework:1,submittedAt:120})]),120)
  assert.deepEqual(pair.map(x=>x.ref),['M21','M22'])
  assert.notEqual(pair[1].id,feedback.id)
  assert.equal(pair[1].animate,true)
})

test('real peer directions, conversational reply, single broadcast and partial receipt never imply extra recipients',()=>{
  const next=createOfficeEncounters(root)
  const group=[root,analyst,review]
  next(snap([],[]),100)
  // These peer-directed messages are valid only because the host includes the controller in the original audience.
  const ask=chat('M1',110,analyst,root,'请核对这组统计口径。',{targets:[root,review],deliveredTo:[review],status:'partial'})
  const reply=chat('M2',111,review,analyst,'第二列的单位需要统一。',{targets:[analyst,root],deliveredTo:[analyst],status:'partial'})
  const broadcast=chat('M3',112,research,'all','补充说明。',{deliveredTo:group})
  const direct=chat('M4',113,root,review,'请补测宽度。')
  const actual=next(snap([broadcast,ask,reply,direct],[]),113)
  assert.deepEqual(actual.map(x=>[x.from,x.to,x.mode,x.targets]),[
    [analyst,null,'say',[review]],[review,null,'say',[analyst]],[research,null,'say',group],[root,review,'handoff',[review]]
  ])
  assert.equal(actual[1].text,'第二列的单位需要统一。')
})

test('ignores denied audience, invisible replies, user-as-controller, phantom sender, pending receipts and log text',()=>{
  const next=createOfficeEncounters(root)
  next(snap([],[]),100)
  const denied=chat('M1',101,analyst,review,'隐藏原文')
  const forged=chat('M2',102,research,root,'坏回执',{deliveredTo:[review]})
  const pending=chat('M3',103,research,root,'未送达',{status:'queued'})
  const viewer=chat('M4',104,root,review,'我不是主控',{kind:'user'})
  const phantom=chat('M5',105,'absent',root,'不存在')
  const quote=chat('M6',106,review,root,'不扩大受众',{replyTo:'M1'})
  const logged=chat('M7',107,research,root,'npm run C:\\tmp\\x')
  const foreign={...logged,id:'M8',groupId:'other'}
  const hidden={...logged,id:'M9',restricted:true}
  const valid=next(snap([denied,forged,pending,viewer,phantom,quote,logged,foreign,hidden],[]),107)
  assert.deepEqual(valid.map(x=>[x.ref,x.text]),[['M7','有一条群内发言。']])
  const ok={...pending,status:'delivered',text:'已核对。'}
  assert.ok(next(snap([ok],[]),108).some(x=>x.ref==='M3'&&x.animate))
})

test('pause, read-only, replay, backfill and group changes rebaseline without forwarding actions',()=>{
  const next=createOfficeEncounters(root)
  const live=chat('M1',120,root,research,'当前发言')
  next(snap([],[]),100)
  assert.equal(next(snap([live],[]),120)[0].animate,true)
  assert.deepEqual(next(snap([live],[],{paused:true}),121),[])
  const resume={...live,id:'M2',at:122}
  assert.deepEqual(next(snap([resume],[]),122).map(x=>x.animate),[false])
  const backfill={...live,id:'M3',at:115}
  assert.deepEqual(next(snap([backfill,resume],[]),123).map(x=>x.animate),[false,false])
  assert.deepEqual(next(snap([resume],[],{readOnly:true}),124),[])
  assert.deepEqual(next(snap([resume],[],{replay:true}),125),[])
  assert.deepEqual(next(snap([resume],[],{root:'foreign'}),126),[])
})

test('office event keeps real message link; fallback revalidates group and task when clicked',async()=>{
  const event=row('M1',110)
  let state=snap([event])
  const open=wgActions(root,()=>state,{openMessage:id=>['message',id],openTask:id=>['task',id]})
  assert.deepEqual(await open({type:'openMessage',id:'M1'}),['message','M1'])
  assert.deepEqual(await open({type:'openTask',id:'T7'}),['task','T7'])
  state=snap([{...event,retracted:true}],[ticket({groupId:'foreign'})])
  assert.equal((await open({type:'openMessage',id:'M1'})).ok,false)
  assert.equal((await open({type:'openTask',id:'T7'})).ok,false)
  state=snap([event],[ticket()],{readOnly:true})
  assert.equal((await open({type:'openTask',id:'T7'})).ok,false)
  const view=projector(root,core)(snap([event]),110)
  assert.equal(view.encounters[0].ref,event.id)
  assert.equal(view.encounters[0].animate,false)
  assert.ok(view.messages.some(m=>m.evidence?.some(e=>e.id===event.id)))
})

test('native task snapshot without submittedAt requires recorded submission and evidence; no acceptance recital',()=>{
  const next=createOfficeEncounters(root)
  next(snap([],[]),100)
  const noProof=ticket({updatedAt:110,submission:'结果',evidence:''})
  assert.deepEqual(next(snap([],[noProof]),110),[])
  const complete={...noProof,evidence:'independent proof from host'}
  const [display]=next(snap([],[complete]),111)
  assert.equal(display.ref,null)
  assert.equal(display.taskId,'T7')
  assert.match(display.text,/已提交/)
  assert.doesNotMatch(display.text,/通过|验收|proof/)
})

test('visible peer review goes directly to ticket owner and never impersonates controller',()=>{
  const next=createOfficeEncounters(root)
  next(snap([],[ticket()]),100)
  const peer=row('M10',110,{sid:review,kind:'system',action:'review',
    text:'异源复审 T7 · 第二列的单位需要统一。'})
  const [e]=next(snap([peer],[ticket({approved:true})]),110)
  assert.deepEqual([e.from,e.to,e.ref,e.mode,e.text],[review,research,'M10','handoff','第二列的单位需要统一。'])
  const spoof={...peer,id:'M11',at:120,sid:research}
  assert.deepEqual(next(snap([spoof]),120),[])
})

test('durably shown unaddressed public speaker posts once without suggesting delivery to anyone',()=>{
  const next=createOfficeEncounters(root)
  next(snap([],[]),100)
  const shown=chat('M1',110,research,'all','会议材料已整理。',{status:'shown',deliveredTo:[]})
  const deferred=chat('M2',111,research,'all','尚未投递。',{status:'deferred',deliveredTo:[]})
  const directed=chat('M3',112,research,root,'定向但未投递。',{status:'shown',deliveredTo:[]})
  const [only,...extra]=next(snap([shown,deferred,directed],[]),112)
  assert.deepEqual(extra,[])
  assert.deepEqual([only.ref,only.from,only.to,only.mode,only.targets],[shown.id,research,null,'say',[]])
})
