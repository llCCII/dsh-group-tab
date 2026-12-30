import test from 'node:test'
import assert from 'node:assert/strict'
import {projector} from '../client/wg1.js'
import * as core from '../client/ds-core/index.mjs'
import {computeLayout} from '../client/dumate-scene/src/layout.mjs'
import {createEngine,syncOfficeWalks,activeWalk,prune} from '../client/dumate-scene/src/fx.mjs'
import {createEncounters,syncEncounters,encounterPath,encounterFrame} from '../client/dumate-scene/src/encounters.mjs'
const {actors}=computeLayout({members:Array.from({length:7},(_,seat)=>({seat,id:String(seat),modelName:'deepseek-v4',state:'working'}))})
const [boss,a,b]=actors
test('all 42 directed desk pairs have a handoff route',()=>{
  for(const from of actors)for(const to of actors)if(from!==to)assert.ok(encounterPath(from,to,actors))
})
test('entry, addressed transfer, then deferred departure without occupying a desk',()=>{
  const eng=createEngine(),enc=createEncounters(),scope='r',hidden=new Set()
  const events=[{id:'send',mode:'handoff',text:'交接',from:a.id,to:b.id}]
  syncOfficeWalks(eng,[boss,b],enc,0,false)
  syncEncounters(enc,{scope,events:[],actors:[boss,b],now:0})
  assert.equal(eng.walks.length,0)
  syncEncounters(enc,{scope,events,actors,walking:new Set([a.id]),now:10})
  syncOfficeWalks(eng,[boss,a,b],enc,10,false)
  assert.equal(enc.queue.length,1)
  assert.ok(activeWalk(eng,a.id,10).x>720)
  const entry=eng.walks[0]
  assert.deepEqual(entry.points.at(-1),[a.x,a.y])
  const start=5000
  prune(eng,start,{})
  syncEncounters(enc,{scope,events,actors,now:start})
  const item=enc.active[0]
  const frame=t=>encounterFrame(enc,t,events,actors,hidden,false,scope)
  assert.equal(frame(start+100).actorEdits.get(a.id).pose,'carry')
  const give=frame(start+item.arrive+50)
  assert.equal(give.actorEdits.get(a.id).pose,'give')
  assert.equal(give.actorEdits.get(b.id).pose,'take')
  assert.equal(give.papers[0].to,b.id)
  syncOfficeWalks(eng,[boss,b],enc,start+item.arrive+50,false)
  assert.ok(eng.officeRoster.has(a.id))
  const end=start+item.end+1
  syncEncounters(enc,{scope,events,actors,now:end})
  syncOfficeWalks(eng,[boss,b],enc,end,false)
  const exit=activeWalk(eng,a.id,end+100)
  assert.equal(exit.walk.kind,'out');assert.equal(exit.walk.actor,a)
  assert.ok(exit.walk.points.at(-1)[0]>720)
  assert.equal(eng.officeRoster.has(a.id),false)
  prune(eng,end+5000,{})
  assert.equal(eng.walks.length,0)
})
test('rapid redispatch reverses at the current position; reduced motion clears walks',()=>{
  const eng=createEngine(),enc=createEncounters()
  syncOfficeWalks(eng,actors,enc,0,false)
  syncOfficeWalks(eng,[boss],enc,50,false)
  const before=activeWalk(eng,a.id,650)
  syncOfficeWalks(eng,actors,enc,650,false)
  assert.deepEqual(activeWalk(eng,a.id,650).walk.points[0],[before.x,before.y])
  syncOfficeWalks(eng,[],enc,710,true)
  assert.equal(eng.walks.length,0)
})
test('only completed workers leave; pending reviews, controller and redispatch remain visible',()=>{
  const p=projector('r',core)
  let rev=0
  for(const [state,done] of [['执行中',false],['待验收',false],['已验收',true],['已交付',true],['执行中',false]]){
    const v=p({root:'r',rev:++rev,chat:[],members:[{sid:'r'},{sid:'a',live:state==='执行中',wgCompletedAt:null}],tasks:[{id:'t',title:'验算',ownerId:'a',state,updatedAt:100}]},200+rev)
    assert.equal(v.members.find(m=>m.id==='a').officeDone,done)
    assert.equal(v.members.find(m=>m.id==='r').officeDone,false)
  }
})
