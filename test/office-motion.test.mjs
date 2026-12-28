import test from 'node:test'
import assert from 'node:assert/strict'
import {createEncounters,syncEncounters,encounterFrame,holdEncounter,encounterPath,TRANSFER_MS,RETURN_MS} from '../client/dumate-scene/src/encounters.mjs'
import {SEATS,STAGE,pathHitsWall} from '../client/dumate-scene/src/geometry.mjs'
import {layoutEncounterBubbles,measureLines} from '../client/dumate-scene/src/bubbles.mjs'

const makeActors=()=>SEATS.map(a=>({...a,id:a.key,member:{state:'idle'}}))
const event=(id='m1',from='search',to='boss',fields={})=>({id,from,to,mode:'handoff',text:'长名换行已测，320px 实机待验。',ref:'real:'+id,...fields})
function harness(){
  const engine=createEncounters(),actors=makeActors()
  const update=(now,events,options={})=>syncEncounters(engine,{scope:'g',events,actors,now,...options})
  const frame=(now,events,{roster=actors,hidden=new Set(),reduced=false,scope='g'}={})=>encounterFrame(engine,now,events,roster,hidden,reduced,scope)
  return {engine,actors,update,frame}
}

test('historical inventory, backfill, remount, duplicate reports and group switches stay silent',()=>{
  const {engine,update,frame}=harness()
  const history=Array.from({length:6},(_,i)=>event('past'+i))
  update(0,history)
  update(100,history.slice().reverse())
  update(200,[...history,event('backfilled','search','boss',{animate:false})])
  assert.equal(engine.active.length,0)
  const next=event()
  update(300,[...history,next])
  update(400,[...history,next,next])
  assert.equal(engine.active.length,1)
  assert.equal(engine.queue.length,0)
  assert.equal(frame(400,[next],{scope:'other'}).live,false)
  update(500,[next],{scope:'other'})
  update(550,[next],{scope:'other'})
  assert.equal(engine.active.length,0)
  const reopened=harness()
  reopened.update(0,[...history,next])
  assert.equal(reopened.engine.active.length,0)
})

test('reporter walks the corridor, transfers once, speaks at arrival, then returns to seat',()=>{
  const h=harness(), e=event()
  h.update(0,[])
  h.update(100,[e])
  assert.equal(h.engine.active.length,1)
  const [item]=h.engine.active
  assert.ok(item.arrive>=1000&&item.arrive<=1900)
  assert.equal(pathHitsWall(item.path),null)
  assert.ok(item.path.some(([x,y])=>x>84&&x<116&&y>=176&&y<=202))
  const a=h.frame(700,[e])
  assert.equal(a.actorEdits.get('search').phase,'approach')
  assert.equal(a.actorEdits.get('search').pose,'carry')
  assert.notDeepEqual([a.actorEdits.get('search').x,a.actorEdits.get('search').y],item.path[0])
  assert.deepEqual(a.bubbles,[])
  const t=h.frame(item.started+item.arrive+100,[e])
  assert.equal(t.actorEdits.get('search').pose,'give')
  assert.equal(t.actorEdits.get('boss').pose,'take')
  assert.equal(t.papers[0].from,'search')
  assert.equal(t.papers[0].to,'boss')
  assert.ok(t.papers[0].p>0&&t.papers[0].p<1)
  assert.deepEqual(t.bubbles.map(({memberId,ref,text})=>[memberId,ref,text]),[['search',e.ref,e.text]])
  const r=h.frame(item.started+item.readEnd+RETURN_MS/2,[e])
  assert.equal(r.actorEdits.get('search').phase,'return')
  assert.equal(r.actorEdits.get('search').pose,'walk')
  assert.deepEqual(r.bubbles,[])
  assert.equal(h.frame(item.started+item.end,[e]).live,false)
})

test('routes reverse between real speakers, and corresponding reply stays where they met',()=>{
  const h=harness(), first=event('a','analyst','review'), reply=event('b','review','analyst',{mode:'say',text:'第二列单位需统一。'})
  for(const [a,b] of [[4,0],[6,5],[0,4]]){
    const pts=encounterPath(h.actors[a],h.actors[b],h.actors)
    assert.ok(pts)
    assert.equal(pathHitsWall(pts),null)
  }
  h.update(0,[])
  h.update(50,[first])
  const initial=h.engine.active[0]
  h.update(100,[first,reply])
  assert.equal(h.engine.queue.length,1)
  const at=initial.started+initial.readEnd+2
  h.update(at,[first,reply])
  const f=h.frame(at+50,[first,reply])
  assert.equal(f.actorEdits.get('analyst').move,true)
  assert.equal(f.actorEdits.get('review').role,'speaker')
  assert.equal(f.bubbles[0].memberId,'review')
  assert.deepEqual(f.papers,[])
})

test('shared recipient queues visits, absent actors and withdrawn rows do not linger',()=>{
  const h=harness(), a=event('a'), b=event('b','analyst','boss')
  h.update(0,[])
  h.update(10,[a,b])
  assert.equal(h.engine.active.length,1)
  assert.equal(h.engine.queue.length,1)
  assert.equal(h.frame(200,[b]).actorEdits.has('search'),false)
  h.update(220,[b])
  assert.equal(h.engine.active[0].event.id,'b')
  const hidden=new Set(['boss'])
  assert.equal(h.frame(250,[b],{hidden}).live,false)
  const absent=event('absent','search','retired')
  h.update(300,[absent],{hidden})
  const f=h.frame(700,[absent],{hidden})
  assert.equal(f.bubbles.length,1)
  assert.equal(f.bubbles[0].memberId,'search')
  assert.equal(f.actorEdits.has('retired'),false)
})

test('low motion never walks or transfers; expiry pauses for hover and keyboard focus',()=>{
  const h=harness(), e=event('a','search','boss',{ref:null,taskId:'t1'})
  h.update(0,[],{reduced:true})
  h.update(20,[e],{reduced:true})
  const first=h.frame(40,[e],{reduced:true})
  assert.equal(first.actorEdits.get('search').phase,'speak')
  assert.equal(first.actorEdits.get('search').move,undefined)
  assert.equal(first.bubbles[0].taskId,'t1')
  assert.equal(first.papers.length,0)
  holdEncounter(h.engine,'a','hover',true,60)
  holdEncounter(h.engine,'a','focus',true,70)
  holdEncounter(h.engine,'a','hover',false,10000)
  h.update(10010,[e],{reduced:true})
  assert.equal(h.frame(10010,[e],{reduced:true}).bubbles.length,1)
  holdEncounter(h.engine,'a','focus',false,10020)
  assert.equal(h.frame(16010,[e],{reduced:true}).bubbles.length,0)
})

test('multicast displays a single sender bubble with recipient hints, no walk',()=>{
  const h=harness(), e=event('group','search',null,{mode:'say',targets:['review','boss','absent']})
  h.update(0,[])
  h.update(50,[e])
  const f=h.frame(100,[e])
  assert.equal(f.actorEdits.get('review').role,'receiver')
  assert.equal(f.actorEdits.get('boss').role,'receiver')
  assert.equal(f.actorEdits.has('absent'),false)
  assert.equal(f.bubbles.length,1)
  assert.equal(f.bubbles[0].memberId,'search')
  assert.equal(f.papers.length,0)
})

test('narrow and regular stages place bubble by current head, retain two lines and flip at edge',()=>{
  for(const width of [280,320,420,720]){
    const scale=width/STAGE.w
    const head={x:670,y:200}
    const body='长名换行已测，320px 实机待验。'
    const [bubble]=layoutEncounterBubbles([{id:'m',ref:'original',text:body,...head}],[head],720,scale)
    const {x,y,w,h}=bubble.rect
    assert.ok(x>=0&&x+w<=STAGE.w&&y>=0&&y+h<=720)
    assert.ok(x+w<head.x)
    assert.deepEqual(bubble.tail[2],[head.x,head.y+2])
    assert.ok(measureLines(body,w-12,bubble.font).length<=2)
    const [moved]=layoutEncounterBubbles([{id:'m',text:body,x:140,y:140}],[],720,scale)
    assert.ok(moved.rect.x>140)
    assert.equal(moved.tail[2][0],140)
  }
})
