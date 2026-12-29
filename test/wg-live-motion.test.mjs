import test from 'node:test'
import assert from 'node:assert/strict'
import {projector,placeOfficeMembers,teaState} from '../client/wg1.js'
import * as core from '../client/ds-core/index.mjs'
import {computeLayout} from '../client/dumate-scene/src/layout.mjs'

test('six ordinary desks fill, controller fixed; assistants never reserve a desk',()=>{
 const members=[{id:'boss',seat:0},{id:'s2',seat:2},{id:'helper',mentorId:'s2',seat:3},
 ...Array.from({length:7},(_,i)=>({id:'m'+i,seat:null}))].map(m=>({...m,state:'idle'}))
 const sorted=placeOfficeMembers(members)
 const rendered=computeLayout({members:sorted})
 assert.equal(rendered.seatsTaken.size,7)
 assert.equal(rendered.actors.find(a=>a.id==='helper')?.kind,'intern')
 assert.equal(sorted.filter(m=>m.seatPromoted).length,5)
 assert.equal(rendered.actorByMember.get('m5').place,'bench')
 assert.equal(rendered.actorByMember.get('m6').place,'bench')
 assert.deepEqual(members.at(-1).seat,null)
})
test('tea room only after verified completion and exactly two idle minutes',()=>{
 const idle={live:false}
 assert.equal(teaState('idle',idle,1000,120999,false),'idle')
 assert.equal(teaState('idle',idle,1000,121000,false),'resting')
 assert.equal(teaState('idle',idle,-1,999999,false),'idle')
 assert.equal(teaState('resting',idle,1000,121000,true),'idle')
 assert.equal(teaState('working',{live:true},1000,121000,false),'working')
 assert.equal(teaState('token-limit',idle,1000,121000,false),'token-limit')
})
test('token limit remains separate from quota, and a witnessed revive fires once',()=>{
 const now=500000, root='session-local'
 const project=projector(root,core)
 const s=(rev,info)=>({root,rev,chat:[],tasks:[],members:[{sid:root,name:'主控',...info}]})
 assert.equal(project(s(1,{wgFault:{state:'token-limit',at:now},live:false}),now).members[0].state,'token-limit')
 assert.equal(project(s(2,{wgFault:{state:'quota',at:now+1},live:false}),now+1).members[0].state,'quota')
 let view=project(s(3,{wgReviveAt:now+20,live:true}),now+21)
 assert.equal(view.members[0].state,'working')
 assert.equal(view.effects.filter(e=>e.type==='revive').length,1)
 assert.equal(project(s(4,{wgReviveAt:now+20,live:true}),now+22).effects.filter(e=>e.type==='revive').length,0)
 assert.equal(projector(root,core)(s(4,{wgReviveAt:now+20,live:true}),now+22).effects.filter(e=>e.type==='revive').length,0)
})
