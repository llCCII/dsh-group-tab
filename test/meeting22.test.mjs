import test from 'node:test'
import assert from 'node:assert/strict'
import {projector,wgActions} from '../client/wg1.js'
import * as core from '../client/ds-core/index.mjs'

const root='R',worker={sid:'W',name:'阿齐',employeeId:'dsh-default-06',live:true},other={sid:'V',name:'阿文',live:true}
const members=[{sid:root,name:'主控'},worker,other]
const row=(id,kind,text,extra={})=>({id,kind,text,at:100,sid:worker.sid,name:worker.name,to:'all',...extra})
const ticket=(state,extra={})=>({id:'T1',ownerId:worker.sid,owner:worker.name,title:'分析样本',state,...extra})
const snapshot=(chat,tasks=[],extra={})=>({root,rev:1,members,chat,tasks,inboxVersion:2,...extra})
const ids=view=>view.messages.map(m=>m.id)

test('首次冷开、重复与反转：快照当前态不累积为历史，真实提交保留，卡点优先',()=>{
  const submit=row('S1','progress','已提交 T1 · 首批样本已核对。',{taskId:'T1',at:110,action:'submit',round:0})
  const stale=row('B0','block','旧轮次问题',{taskId:'T1',at:101})
  const block=row('B1','block','第二批样本仍缺原图',{taskId:'T1',at:121,round:1})
  const first=snapshot([stale,submit],[ticket('待验收',{rework:0,updatedAt:110})])
  const reopened=snapshot([stale,submit,block],[ticket('执行中',{rework:1,review:'需要补原图',updatedAt:120,evidence:'第一轮旧结论'})],{rev:2})
  const p=projector(root,core);p(first,150)
  const warm=p(reopened,151),cold=projector(root,core)({...reopened,replay:true},151)
  assert.deepEqual(warm.highlights,cold.highlights)
  assert.deepEqual(warm.highlights.map(c=>c.id),['B1','task-state:T1'])
  assert.ok(ids(warm).includes('S1'))
  assert.doesNotMatch(warm.messages.find(m=>m.synthetic).evidence[0].text,/第一轮旧结论/)
  assert.deepEqual(p({...reopened,replay:true},152).messages,warm.messages)
  const finalRow=row('S2','system','主控验收 T1 · 原图已补齐。',{taskId:'T1',sid:root,at:130,action:'accept',round:1})
  const accepted=p(snapshot([...reopened.chat,finalRow],[ticket('已验收',{rework:1,updatedAt:130})],{rev:3}),153)
  assert.deepEqual(accepted.highlights.map(m=>m.id),['S2'])
  assert.ok(!accepted.messages.some(m=>m.synthetic))
  assert.ok(ids(accepted).includes('B1'))
})

test('点名信号只应答实际受众，修订后旧私聊内容与引用 ID 均撤掉',()=>{
  const bad=row('A','user','仅发给阿齐',{sid:root,to:worker.sid,targets:[worker.sid],deliveredTo:[worker.sid,other.sid],thread:'discussion'})
  const hidden=row('B','chat','另一条私聊正文',{to:other.sid,at:105})
  const reply=row('C','chat','已收到',{replyKey:'B',at:106})
  const p=projector(root,core);p(snapshot([]),99)
  const view=p(snapshot([bad,hidden,reply],[],{rev:2}),108)
  assert.equal(view.members.find(m=>m.id===other.sid).signal,null)
  assert.ok(view.members.find(m=>m.id===worker.sid).signal.typing)
  assert.deepEqual(view.effects.filter(e=>e.type==='bubble').map(e=>e.to),[worker.sid])
  assert.equal(view.messages.find(m=>m.id==='A').bubble,'点名消息')
  assert.equal(view.messages.find(m=>m.id==='C').replyTo,null)
  assert.doesNotMatch(JSON.stringify(view),/另一条私聊正文/)
  const changed=p(snapshot([bad,reply,{...reply,to:other.sid}],[],{rev:3}),109)
  assert.ok(!ids(changed).includes('C'))
  assert.equal(p(snapshot([bad],[],{rev:4,replay:true}),110).members.find(m=>m.id===worker.sid).signal,null)
})

test('引文不扩私聊受众：拒绝群发与协调，原对象可回复，旧公告仍可群发',async()=>{
  const s=snapshot([row('P','chat','仅主控可读正文',{to:root}),row('G','chat','通用事实')])
  const sent=[],action=wgActions(root,()=>s,{send:d=>{sent.push(d);return {ok:true,receipt:{status:'delivered',clientId:d.clientId}}}})
  const send=(replyTo,extra={})=>action({type:'send',payload:{text:'已经核对',replyTo,...extra}})
  assert.equal((await send('P')).ok,false)
  assert.equal((await send('P',{mentionIds:[other.sid]})).ok,false)
  assert.equal((await send('P',{coordinate:true})).ok,false)
  assert.equal(sent.length,0)
  assert.equal((await send('P',{mentionIds:[worker.sid]})).ok,true)
  assert.match(sent[0].text,/仅主控可读正文/)
  assert.equal((await send('G')).ok,true)
  assert.equal(sent[1].to,'all')
})

test('同一毫秒的真人消息也是分界；退出只保留岗位和原始 ID，不新增可点名席',()=>{
  const initial=row('S1','claim','分析样本',{taskId:'T1'})
  const question=row('A','user','想确认数据口径。',{sid:root})
  const later=row('S2','progress','记录断点 T1 · 已核对样本。',{taskId:'T1'})
  const reply=row('B','chat','只比较原始样本。',{replyKey:'A'})
  const p=projector(root,core),task=ticket('执行中')
  p(snapshot([initial,question,later,reply],[task]),110)
  const offline=p(snapshot([initial,question,later,reply],[task],{rev:2,members:members.filter(m=>m!==worker)}),111)
  assert.deepEqual(ids(offline),['S1','A','S2','B'])
  assert.equal(offline.messages.find(m=>m.id==='S2').evidence[0].authorRole,'分析师')
  const item=core.buildChatItems(offline).find(m=>m.id==='B')
  assert.equal(item.senderName,'阿齐');assert.equal(item.senderRole,'分析师');assert.equal(item.reply.id,'A')
  assert.ok(!offline.members.some(m=>m.id===worker.sid))
  const cold=projector(root,core)(snapshot([{...reply,role:'分析师'}],[],{members:[members[0]],replay:true}),112)
  assert.equal(core.buildChatItems(cold).find(m=>m.id==='B').senderRole,'分析师')
})
