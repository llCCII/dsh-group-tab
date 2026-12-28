import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {projector,handoffs} from '../client/wg1.js'
import * as core from '../client/ds-core/index.mjs'
import {boardTasks} from '../client/office.js'
test('board omits dispatch codes, details and live noise',()=>{
 const tasks=[{title:'[WG-123abc] 核算。完整细节',state:'执行中'}]
 assert.deepEqual(boardTasks([{live:true,focus:'读取文件'}],{tasks},'r'),['核算'])
 assert.doesNotMatch(readFileSync(new URL('../client.js',import.meta.url),'utf8'),/data-office-current-work/)
})
test('meeting replays historical ticket events and desk retains handoff without an online worker',()=>{
 const tasks=[{id:'T4',ownerId:'w',state:'已交付',title:'核算'}]
 const chat=['claim','progress','progress','done','chat'].map((kind,i)=>({id:'M'+i,kind,at:i+1,sid:i===3?'r':'w',name:'成员',to:'all',taskId:'T4',text:['核算','检查中','已提交 T4 · 42','交付 T4','已收到'][i]}))
 const s={root:'r',rev:1,members:[{sid:'r'}],tasks,chat:[...chat,{...chat[2],id:'x',root:'other',text:'已提交 假'},{...chat[1],id:'y',catchup:true}]}
 const update=projector('r',core)
 for(let i=0;i<2;i++){
  const {messages}=update(s,10)
  assert.deepEqual(messages.map(m=>m.id),['M0','M2','M3','M4'])
  assert.deepEqual(messages.flatMap(m=>m.evidence?.map(e=>e.id)??[m.id]),chat.map(m=>m.id))
 }
 assert.equal(handoffs(s)[0].result,'已提交 T4 · 42')
 assert.deepEqual(handoffs({...s,blind:true}),[])
})
