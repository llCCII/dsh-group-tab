import test from 'node:test'
import assert from 'node:assert/strict'
import {projector,wgActions} from '../client/wg1.js'
import * as core from '../client/ds-core/index.mjs'
import {computeLayout} from '../client/dumate-scene/src/layout.mjs'
import {paint} from '../client/office.js'
test('同员工休眠工位折叠，保留同名异人和活跃并发',()=>{
 const update=projector('A',core)
 const run=(n)=>update({...s,chat:[],tasks:[],members:members.slice(1,4).map((m,i)=>({...m,name:'pp小t',employeeId:i===2?'other':'dsh-default-08',live:i<2&&i>=2-n}))},120+n).members.map(m=>m.id).filter(id=>id!=='A').sort()
 assert.equal(run(0).length,2);assert.deepEqual(run(1),['p1','p2']);assert.equal(run(2).length,3)
})
import {createScene} from '../client/dumate-scene/index.mjs'
import {progressOf} from '../client/dumate-scene/src/scene.mjs'
test('live members have independent progress, blocked and idle states; messages stay attributed',()=>{
  const update=projector('A',core)
  const crew=members.map((m,i)=>({...m,live:i<5,state:i===4?'卡住':'',progress:[0,.25,.75,null,.3][i]}))
  const chat=crew.slice(0,5).map((m,i)=>({...msg,id:'msg'+i,sid:m.sid,at:100+i,text:'对话'+i}))
  const v=update({...s,members:crew,chat},120)
  const bars=crew.map(m=>{const p=v.members.find(x=>x.id===m.sid);return progressOf(p,p.state)})
  assert.deepEqual(bars.slice(0,3).map(b=>b.value),[0,.25,.75]);assert.equal(bars[3].mode,'flow');assert.equal(bars[4].mode,'paused');assert.equal(bars[5],null)
  for(const m of chat)assert.ok(v.messages.some(x=>x.from===m.sid&&x.text===m.text))
  const changed=update({...s,members:crew.map((m,i)=>i===1?{...m,progress:1}:m),chat},130)
  assert.equal(changed.members.find(m=>m.id==='p0').progress,1)
  assert.equal(changed.members.find(m=>m.id==='p1').progress,.75)
  assert.equal(changed.messages.filter(m=>m.id.startsWith('msg')).length,5)
})
test('one warm canvas, real scene controls and file rail outside people',()=>{
  const nodes=[],effects=[],labels=[],colors=new Set()
  const c={setTransform(){},fillRect(){colors.add(this.fillStyle)},fillText(t){labels.push(t)}}
  const R={createElement:(type,p,...children)=>{if(type==='canvas')p.ref.current={getContext:()=>c};const n={type,...p,children};nodes.push(n);return n},useRef:current=>({current}),useState:v=>[v,()=>{}],useMemo:f=>f(),useEffect(){},useLayoutEffect:f=>effects.push(f)}
  const view=projector('A',core)({...s,files:[{sid:'p0',id:'F',name:'报告',version:'v1'}]},100)
  const clicks=[]
  createScene(R,paint)({view,tasks:['检查','复核'],openBoard:()=>clicks.push('board'),onAction:a=>clicks.push(a.type),reducedMotion:false});effects.forEach(f=>f())
  const board=nodes.find(n=>n['aria-label']==='任务白板'),table=nodes.find(n=>n.title==='打开会议室')
  assert.equal(board.title,'检查\n复核')
  const wideBoard=nodes.find(n=>n['aria-label']==='当前任务清单')
  assert.ok(wideBoard)
  const captions=nodes.filter(n=>n.type==='li').map(n=>n.children[0])
  assert.deepEqual(captions,['检查','复核'])
  assert.ok(labels.includes('检查')&&labels.includes('复核')&&!labels.includes('见上方任务清单'))
  assert.equal(wideBoard.style.clipPath,'inset(50%)')
  assert.ok(parseFloat(board.style.left)>40 && parseFloat(board.style.top)+parseFloat(board.style.height)<parseFloat(table.style.top))
  assert.ok(!nodes.some(n=>n.key==='hot-proj'))
  board.onClick();table.onClick();assert.deepEqual(clicks,['board','openChat'])
  assert.equal(nodes.filter(n=>n.type==='canvas').length,1);assert.ok(colors.has('#eab17f'))
  for(const t of ['当前任务','成果柜','茶水间','会议室','协作区'])assert.ok(labels.includes(t),t)
  assert.equal(nodes.filter(n=>n['data-member']).length,11)
  assert.ok(parseFloat(nodes.find(n=>n.className==='dms-file').style.left)>85)
  const plates=nodes.filter(n=>n.className==='dms-actorlabel'&&parseFloat(n.style.maxWidth)>20)
  assert.equal(plates.length,7)
  const cabinet=parseFloat(nodes.find(n=>n.title==='成果柜').style.left)
  for(const {style} of plates){
    const x=parseFloat(style.left),half=parseFloat(style.maxWidth)/2
    assert.ok(x>half&&x+half<cabinet,'固定席姓名不得越界或压住成果柜')
  }
})
test('group default follows inbox capability',async()=>{
  let to
  await wgActions('A',()=>({...s,inboxVersion:2}),{send:d=>{to=d.to;return {ok:false}}})({type:'send',payload:{text:'群发'}})
  assert.equal(to,'all')
})
const members=[{sid:'A',name:'主控'},...Array.from({length:6},(_,i)=>({sid:'p'+i,employeeId:`dsh-default-0${i+1}`})),{sid:'b'},{sid:'c'},{sid:'d',parentId:'b'},{sid:'e',parentId:'b'}]
const msg={kind:'chat',sid:'p0',id:'M1',at:100,text:'请确认',to:'A',deliveredTo:[]}
const s={root:'A',members,chat:[msg],tasks:[],rev:1}
test('点名投递只在真实接收席显示，回复替换动画并过期',async()=>{
  const now=Date.now(),q={...msg,kind:'user',sid:'A',at:now,thread:'discussion',targets:['p0','p1'],deliveredTo:['p0']}
  const x=projector('A',core),input={...s,chat:[q],members:members.map(m=>({...m,live:true}))}
  const view=x(input,now),p=v=>v.members.find(m=>m.id==='p0')
  assert.ok(p(view).signal.typing);assert.equal(view.members.find(m=>m.id==='p1').signal,null)
  const nodes=[],R={createElement:(type,props,...children)=>{nodes.push(props);return null},useRef:current=>({current}),useState:v=>[v,()=>{}],useMemo:f=>f(),useEffect(){},useLayoutEffect(){}}
  createScene(R,paint)({view});assert.ok(nodes.some(n=>n?.className==='dms-typing'))
  input.chat.push({...msg,id:'M2',at:now+1,text:'好的'});assert.equal(p(x(input,now+2)).signal.text,'好的');assert.equal(p(x(input,now+9000)).signal,null)
  let sent;await wgActions('A',()=>s,{send:d=>{sent=d;return {ok:false}}})({type:'send',payload:{text:'讨论',mentionIds:['p0','p1']}})
  assert.equal(sent.thread,true);assert.deepEqual(sent.targets,q.targets)
})
const task=state=>({id:'T',ownerId:'p0',title:'检查',state})
test('会议室手输点名、多选顺序及陌生名字不广播',async()=>{
 const view=projector('A',core)({...s,chat:[],members:[members[0],{sid:'b',name:'阿明'}]})
 const state=[],sent=[];let nodes=[],i=0
 const R={createElement:(type,p,...children)=>{nodes.push({...p,type,children});return null},useState:v=>{const j=i++;if(j>=state.length)state.push(v);return [state[j],x=>state[j]=x]},useRef:current=>({current}),useMemo:f=>f(),useEffect(){}}
 const Chat=core.createChat(R,{requireReceipt:true})
 const render=()=>{i=0;nodes=[];Chat({view,onAction:a=>{sent.push(a.payload);return {ok:true}}})}
 const send=async value=>{render();nodes.find(n=>n.type==='textarea').onChange({target:{value}});render();await nodes.find(n=>n.className==='dsc-send').onClick()}
 await send('@阿明 你好');await send('@阿明 @主控 讨论');await send('@不存在 私聊')
 assert.deepEqual(sent.map(x=>x.mentionIds),[['b'],['b','A']])
})
test('real DS view feeds scene and chat; seven fixed, two guests and two interns',()=>{
  const v=projector('A',core)(s,100)
  assert.equal(v.members.filter(m=>m.seat!=null).length,7)
  assert.equal(v.members.filter(m=>m.mentorId==='b').length,2)
  assert.equal(computeLayout(v).actors.length,11)
  assert.ok(core.buildChatItems(v).some(i=>i.type==='message'))
})
test('receipt, local read, replay, rolling window and foreign group',()=>{
  const x=projector('A',core),after={...s,chat:[{...msg,deliveredTo:['A']}]}
  assert.equal(x(s,101).effects.length,0)
  assert.equal(x(after,102).effects.length,1)
  assert.equal(x(after,103,['M1']).unread,0)
  assert.equal(x(after,104).effects.length,0)
  assert.equal(projector('A',core)(after,105).effects.length,0)
  assert.throws(()=>x({...s,root:'B'},106))
  const rolled=x({...s,chat:[{...msg,id:'M2',at:107,deliveredTo:['A']}]},108)
  assert.deepEqual(rolled.messages.map(m=>m.id),['M2']);assert.equal(rolled.effects.length,1)
})
test('work clock, pause, pending, ticket delivery only once, no file stamp',()=>{
  const x=projector('A',core),run={...s,tasks:[task('执行中')],files:[{sid:'p0',id:'F',name:'报告',version:'v1',path:'private'}]}
  const person=v=>v.members.find(m=>m.id==='p0')
  x(run,100);assert.equal(person(x({...run,paused:true},60100)).activeMs,60000)
  assert.equal(person(x({...run,paused:true},120100)).activeMs,60000)
  const wait=x({...run,tasks:[task('待验收')]},120200)
  assert.equal(person(wait).state,'waiting');assert.ok(!JSON.stringify(wait).includes('private'))
  const end={...run,tasks:[task('已交付')]}
  assert.equal(x(end,120300).effects.filter(e=>e.type==='celebrate').length,1)
  assert.equal(x(end,120400).effects.length,0);assert.equal(projector('A',core)(end,120500).effects.length,0)
})
test('quote only visible original; fallback to text; read-only never dispatches',async()=>{
  let sent,cur=s
  const act=wgActions('A',()=>cur,{send:d=>{sent=d;return {ok:true,receipt:{clientId:d.clientId,status:'delivered'}}}})
  const send=replyTo=>act({type:'send',payload:{replyTo,text:'已核对'}})
  assert.equal((await send('hidden')).ok,false);assert.equal(sent,undefined)
  assert.ok((await send('M1')).ok);assert.match(sent.text,/请确认/)
  cur={...s,readOnly:true};assert.equal((await send('M1')).ok,false)
})
