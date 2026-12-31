import test from 'node:test'
import assert from 'node:assert/strict'
import * as core from '../client/ds-core/index.mjs'
import {projector} from '../client/wg1.js'
import {taskSummary} from '../client/brief.js'

const member={sid:'R',name:'主控',live:true,modelTask:'[WG-deadbeef] 对照工作群交付流程和成员协作记录逐项核实关键验收条件',stageLabel:'核实依据'}
const snap=done=>({root:'R',rev:done,chat:[],tasks:[],members:[{...member,steps:{done,n:3},progress:done/3}]})
const render=view=>{
  const text=[]
  const R={useRef:current=>({current}),useState:x=>[x,()=>{}],useMemo:f=>f(),useEffect:f=>f(),
    createElement:(type,props,...children)=>{text.push(...children.filter(x=>typeof x==='string'));return {type,props}}}
  core.createChat(R,{injectStyles:false})({view,onAction:()=>{}})
  return text.join(' ')
}
test('无发言无票：同一张当前计划简报更新，无假时间、未读、引用或动画',()=>{
  const p=projector('R',core),first=p(snap(1),100),second=p(snap(2),200)
  assert.match(first.messages[0].text,/1\/3/)
  assert.equal(first.messages[0].id,second.messages[0].id)
  assert.equal(second.messages.length,1)
  assert.equal(second.messages[0].at,null)
  assert.equal(second.unread,0);assert.deepEqual(second.encounters,[])
  assert.deepEqual(core.buildChatItems(second).map(x=>x.type),['activity'])
  assert.match(second.officeMembers[0].taskHint,/进行中 · 2\/3 · 核实依据/)
  const text=render(second)
  assert.match(text,/阶段简报/);assert.match(text,/2\/3.*关键验收条件.*核实依据/)
  assert.doesNotMatch(text,/引用|WG-|还没有消息|已交付/)
  assert.match(taskSummary('核验'+'重点'.repeat(50)+'未通过'),/^核验.*….*未通过$/)
})
test('盲审、异群、无效进度、暂停与回放不生成阶段简报；旧版比例不推断分母',()=>{
  const p=projector('R',core),s=snap(1)
  for(const patch of [{blind:true},{root:'X'}])assert.throws(()=>p({...s,...patch}),/不可用/)
  for(const patch of [{paused:true},{readOnly:true},{replay:true}])assert.deepEqual(p({...s,...patch}).messages,[])
  for(const patch of [{groupId:'X'},{live:false},{hidden:true},{steps:null},{steps:{done:4,n:3}}]){
    const v=p({...s,members:[{...s.members[0],...patch}]})
    assert.deepEqual(v.messages,[])
  }
  assert.match(p({...s,members:[{...member,progress:2/3}]}).messages[0].text,/66%/)
})
test('技术发言可展开原文，普通发言不改，撤回不再显示；离开回顾只存本群依据 ID',t=>{
  const cache=new Map(),old=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage')
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:k=>cache.get(k),setItem:(k,v)=>cache.set(k,v)}})
  t.after(()=>{if(old)Object.defineProperty(globalThis,'sessionStorage',old);else delete globalThis.sessionStorage})
  const p=projector('R',core),s={...snap(1),members:[member]}
  const row=(id,kind,text,at)=>({sid:'R',id,kind,text,at,to:'all'})
  const chat=[row('A','progress','核实第一步',10),row('B','chat','请核对第二项',11),row('C','chat','node D:/private/test.js --test',12)]
  const first=p({...s,chat},20)
  assert.equal(first.messages[2].text,chat[2].text)
  assert.match(render(first),/请核对第二项.*展开全文/)
  assert.doesNotMatch(render(first),/private/)
  assert.deepEqual([...cache],[['wg1:visit:user:R','A']])
  const next=p({...s,rev:2,chat:[...chat,{...chat[2],withdrawn:true},row('D','block','缺原图',13)]},21)
  assert.doesNotMatch(JSON.stringify(next.messages),/private/)
  assert.match(render(next),/上次查看后新增 1 条工作记录.*卡点/)
})
