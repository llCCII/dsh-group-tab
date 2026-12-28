import test from 'node:test'
import assert from 'node:assert/strict'
import {fitEncounterText,layoutEncounterBubbles,measureLines,wrapEncounterText} from '../client/dumate-scene/src/bubbles.mjs'
import {createEncounters,encounterFrame,syncEncounters} from '../client/dumate-scene/src/encounters.mjs'
import {SEATS} from '../client/dumate-scene/src/geometry.mjs'

const long='已完成成果页消息来源标注和全部长名称换行检查，真机尚未验。'
const alternatives=['长名称换行已测，真机尚未验。','真机尚未验。']
const head={x:155,y:185}
const advance=(text,size)=>[...text].reduce((n,c)=>n+(/[A-Za-z0-9]/.test(c)?.66:/\s/.test(c)?.35:1.03)*size,0)

test('R1 former third-line negation is visible at every required width without reducing font',()=>{
  assert.equal(measureLines(long,169,13)[2],'未验。','old 720px layout clipped the third line')
  for(const width of [280,320,420,720]){
    const scale=width/720
    const [bubble]=layoutEncounterBubbles([{...head,id:'long',text:long,alternatives,ref:'native-1'}],[head],720,scale,advance)
    assert.equal(bubble.ref,'native-1')
    assert.ok(bubble.visualLines.length<=2)
    assert.equal(bubble.visualLines.join(''),bubble.text)
    assert.match(bubble.visualLines.join(''),/真机尚未验。$/u)
    assert.ok(bubble.fontPx>=10.5)
    assert.ok(bubble.rect.x>=0&&bubble.rect.x+bubble.rect.w<=720&&bubble.rect.y>=0)
    const contentWidth=bubble.rect.w*scale-2*(bubble.padX+bubble.border)
    const contentHeight=bubble.rect.h*scale-2*(bubble.padY+bubble.border)
    for(const line of bubble.visualLines)assert.ok(advance(line,bubble.fontPx)<=contentWidth)
    assert.ok(bubble.visualLines.length*bubble.linePx<=contentHeight)
  }
})

test('R1 keeps a whole primary candidate when it fits and selects a whole alternative when metrics grow',()=>{
  const msg={text:'长名称换行已测，真机尚未验。',alternatives:['真机尚未验。'],ref:'real'}
  assert.equal(fitEncounterText(msg,16,s=>[...s].length).text,msg.text)
  assert.equal(fitEncounterText(msg,6,s=>[...s].length).text,'真机尚未验。')
  assert.deepEqual(wrapEncounterText('测试通过？',5,s=>[...s].length),['测试通过？'])
  assert.equal(fitEncounterText({...msg,alternatives:[]},4,s=>[...s].length).text,'查看原文')
})

test('R1 task navigation reserves its own row and never consumes either body line',()=>{
  for(const width of [280,320,420,720]){
    const scale=width/720
    const [bubble]=layoutEncounterBubbles([{...head,id:'task',text:long,alternatives,taskId:'T31'}],[head],720,scale,advance)
    const inner=bubble.rect.h*scale-2*(bubble.padY+bubble.border)
    assert.ok(bubble.showTask)
    assert.ok(inner>=bubble.visualLines.length*bubble.linePx+bubble.actionGap+bubble.actionLinePx)
    assert.match(bubble.visualLines.join(''),/未验。$/u)
  }
})

test('R1 state-only reopen is neutral and late authoritative reference does not replay a walk',()=>{
  const state=createEncounters()
  const actors=SEATS.map(s=>({...s,id:s.key,member:{state:'idle'}}))
  const board={id:'reopen',from:null,to:null,mode:'board',text:'任务已重开',taskId:'T1'}
  const update=(now,events,scope='group')=>syncEncounters(state,{now,actors,scope,events})
  const frame=(now,events,scope='group')=>encounterFrame(state,now,events,actors,new Set(),false,scope)
  update(0,[board])
  assert.equal(frame(0,[board]).live,false)
  const next={...board,id:'new-round'}
  update(100,[next])
  let f=frame(200,[next])
  assert.equal(f.bubbles[0].board,true)
  assert.equal(f.bubbles[0].memberId,null)
  assert.equal(f.bubbles[0].text,'任务已重开')
  assert.equal(f.bubbles[0].taskId,'T1')
  assert.equal(f.actorEdits.size,0)
  assert.equal(f.papers.length,0)
  const raw={...next,from:'boss',to:'search',mode:'handoff',text:'请补测窄栏换行。',ref:'rework-real-id'}
  update(250,[raw])
  f=frame(260,[raw])
  assert.equal(f.bubbles[0].text,'任务已重开')
  assert.equal(f.bubbles[0].ref,'rework-real-id')
  assert.equal(f.actorEdits.size,0)
  assert.ok(frame(270,[]).bubbles.length===0)
  assert.ok(frame(270,[raw],'other').bubbles.length===0)
  update(7000,[raw])
  assert.equal(state.active.length,0)
})

test('R1 claim is the task owner’s stationary start gesture, with no impersonated dispatcher',()=>{
  const state=createEncounters()
  const actors=SEATS.map(s=>({...s,id:s.key,member:{state:'idle'}}))
  const e={id:'claim',from:'search',to:null,mode:'say',action:'start',text:'已领：成果页检查',ref:'claim-real-id',taskId:'T31'}
  syncEncounters(state,{now:0,actors,scope:'group',events:[]})
  syncEncounters(state,{now:50,actors,scope:'group',events:[e]})
  const f=encounterFrame(state,200,[e],actors,new Set(),false,'group')
  assert.equal(f.actorEdits.get('search').pose,'attention')
  assert.equal(f.actorEdits.get('search').move,undefined)
  assert.equal(f.actorEdits.has('boss'),false)
  assert.equal(f.papers.length,0)
  assert.equal(f.bubbles[0].ref,'claim-real-id')
})
