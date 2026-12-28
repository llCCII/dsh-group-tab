import test from 'node:test'
import assert from 'node:assert/strict'
import {projector} from '../client/wg1.js'
import * as core from '../client/ds-core/index.mjs'
import {CHAT_CSS} from '../client/ds-core/src/styles.mjs'

test('未结工单不代表成员仍在运行，恢复时无需改票',()=>{
  const show=projector('R',core),task={id:'T27',title:'核对',state:'执行中',ownerId:'W'}
  const member=(live,state)=>show({root:'R',rev:1,chat:[],tasks:[task],members:[{sid:'R'},{sid:'W',name:'审稿',state,live}]}).members.find(m=>m.id==='W')
  assert.equal(member(true,'执行中').state,'working')
  const stopped=member(false,'本轮结束')
  assert.equal(stopped.state,'idle');assert.equal(stopped.progress,null)
  assert.equal(member(false,'卡住').state,'blocked')
  assert.equal(member(true,'执行中').state,'working')
  assert.equal(task.state,'执行中')
})
test('会议摘要保留自身高度，聊天列表只用剩余空间',()=>{
  assert.match(CHAT_CSS,/\.dsc-latest\s*\{[^}]*flex:\s*none;/)
  assert.match(CHAT_CSS,/\.dsc-list\s*\{[^}]*flex:\s*1 1 0%;/)
})
