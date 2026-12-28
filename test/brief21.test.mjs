import test from 'node:test'
import assert from 'node:assert/strict'
import {waitForWake,wakeConfirmed} from '../index.js'
import {workBrief} from '../client/brief.js'
import {boardTasks} from '../client/office.js'
import {handoffs} from '../client/wg1.js'
test('cold wake: observed 10564 ms splice delay, cancellation, intervening human and timeout',async()=>{
 for(const mode of ['cold','cancel','human','absent']){
  let clock=0
  const e=(id,kind)=>({type:'user/message',data:{id,source:{kind}}})
  const got=await waitForWake(()=>wakeConfirmed(clock<10564||mode==='absent'?[]:[e('a','agent-message'),e('b',mode==='human'?'user':'runtime-context')],'a'),()=>mode!=='cancel'||clock<500,()=>clock,async ms=>{clock+=ms})
  assert.equal(got,mode==='cold');assert.equal(clock,mode==='cold'?10600:mode==='cancel'?500:25000)
 }
})
test('work brief preserves scope, numbers, blockers; no inferred decision',()=>{
 const render=text=>workBrief({kind:'progress',text})
 assert.equal(render('记录断点 T5 · 摘要：17 + 25 = 42，自动派单尚未验证\nnode test.js'),'17 + 25 = 42，自动派单尚未验证')
 assert.equal(render('三份汇报交了两份。第三份缺原图'),'三份汇报交了两份。第三份缺原图')
 assert.match(render('已提交 T5 · node test.js · 17 + 25 = 42'),/42/)
 assert.doesNotMatch(render('通过。node test.js 失败'),/通过/)
 assert.doesNotMatch(render('摘要：验证通过\nnode test.js 失败'),/通过/)
 assert.doesNotMatch(workBrief({text:'node test.js 10 failed',brief:'已成功'}),/成功/)
 assert.equal(render('摘要：验证通过\nnode test.js 0 failed'),'验证通过')
 assert.equal(render('x'.repeat(500)),'结果尚未确认')
})
test('board uses live action instead of request; closed work clears',()=>{
 const team=[{sid:'r',live:true,steps:{list:[{status:'in_progress',label:'整理会议室进展'}]}}]
 const t={title:'1.工位下方…2.会议室',ownerId:'r',state:'执行中'}
 assert.deepEqual(boardTasks(team,{tasks:[t]},'r'),['整理会议室进展'])
 assert.deepEqual(boardTasks(team,{tasks:[{...t,state:'已交付'}]},'r'),[])
})
test('return supersedes prior submission; no private, foreign or blind evidence',()=>{
 const t={id:'T1',ownerId:'w',state:'待验收'},row={id:'M1',sid:'w',taskId:t.id,kind:'progress',text:'已提交 T1 · 42',to:'all'}
 const s={root:'r',tasks:[t],chat:[row,{...row,id:'M2',to:'other',text:'已提交 私聊'},{...row,root:'x',text:'已提交 跨群'}]}
 assert.equal(handoffs(s)[0].brief,'42');assert.equal(handoffs(s)[0].ref,'M1')
 const revoked=handoffs({...s,chat:[...s.chat,{...row,to:'other'}]})[0]
 assert.equal(revoked.ref,undefined);assert.equal(revoked.result,'');assert.doesNotMatch(revoked.brief,/42/)
 Object.assign(t,{state:'执行中',rework:1,review:'缺原图'})
 assert.equal(handoffs(s)[0].brief,'缺原图');assert.equal(handoffs(s)[0].state,'退回')
 assert.deepEqual(handoffs({...s,blind:true}),[])
})
