import test from 'node:test'
import assert from 'node:assert/strict'
import {paint} from '../client/office.js'
test('pixel board paints three complete actions without losing the final object',()=>{
 const actions=['逐条核对会议室原始消息和交付时间','整理本轮进展','确认员工收件']
 for(const studio of [null,{desks:[],seatIds:new Set(),guests:new Set()}]){
  const labels=[]
  paint({fillRect(){},fillText(s){labels.push(s)}},360,[],0,0,null,actions,studio)
  assert.deepEqual(labels.filter(s=>actions.includes(s)),actions)
 }
})
