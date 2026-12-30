import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const bundle=readFileSync(new URL('../client.js',import.meta.url),'utf8')
const A='room-A1234',B='room-B1234',title='同名群长标题'.repeat(10)
const byId={[A]:{id:A,title},[B]:{id:B,title},solo:{id:'solo',title:'独立群'}}
const walk=n=>Array.isArray(n)?n.flatMap(walk):n?.type?[n,...n.children.flatMap(walk)]:[]
const text=n=>Array.isArray(n)?n.map(text).join(''):n?.type?text(n.children):typeof n==='string'?n:''
const attr=(n,k,v)=>walk(n).find(x=>x.p?.[k]===v)
const button=(n,label)=>walk(n).find(x=>x.type==='button'&&text(x)===label)
const component=(n,name)=>walk(n).find(x=>x.type?.name===name)

// Keep App and Thread hook slots independent so switching roots reuses the mounted Thread.
export function fixture({blind=false,crewBlind=false,wrongRoot=false,wrongThread=false,failed=false,chat=[],tasks,files=[]}={}){
  let def,tab,sid=A,slots,i,effects
  let directory={...byId},hostId=A
  const window=new EventTarget(),appState=[],threadState=[]
  window.__ModuleLoader__={load:x=>def=x}
  const fetch=async path=>({ok:true,json:async()=>({
    thread:failed?{}:{root:wrongThread?B:sid,messages:[],files,members:[],professional:{blind,roles:[],rows:[]}},
    crew:{root:wrongRoot?'other':sid,blind:crewBlind,chat,members:[],plan:{},tasks:tasks??[{id:'T1',ownerId:'worker',title:'内容-'+sid,state:'执行中'}]},
    harness:{scope:'mixed',members:[],tasks:[]},
  })[path.split('/').pop()]})
  runInNewContext(bundle,{window,document:new EventTarget(),AbortSignal,clearTimeout,setTimeout:()=>0,fetch})
  const R={Fragment:Symbol(),createElement:(type,p,...children)=>({type,p,children}),
    useState(v){const s=slots,k=i++;if(!(k in s))s[k]=typeof v==='function'?v():v;return [s[k],x=>s[k]=typeof x==='function'?x(s[k]):x]},
    useRef:v=>R.useState({current:v})[0],useEffect(f,deps){const k=i++;if(!deps||!slots[k]||deps.some((v,j)=>!Object.is(v,slots[k][j])))effects.push(f);slots[k]=deps},
    useLayoutEffect(){},useMemo:f=>f(),useCallback:f=>f,useSyncExternalStore:(_,get)=>get()}
  const sidebar={hostRouteUrl:p=>p,registerTab:t=>tab=t}
  def.factory(()=>R).apply({get:()=>({list:{getSnapshot:()=>({byId:directory})}}),plugin:x=>x.apply({effect:f=>f(),betterSidebar:sidebar})})
  function mount(node,state=[],extra={}){slots=state;i=0;effects=[];return node.type({...node.p,...extra})}
  function render(){
    const host=mount(tab.component({sessionId:hostId}),appState),thread=host.children.at(-1)
    if(!thread?.p?.g){threadState.length=0;return {tree:thread,flush:async()=>{}}}
    sid=thread.p.g.sid
    const tree=mount(thread,threadState),pending=effects
    return {tree,css:text(host.children[0]),flush:async()=>{pending.forEach(f=>f());await new Promise(setImmediate)}}
  }
  return {render,mount,update(entries,active=hostId){directory={...entries};hostId=active}}
}

test('员工档案只定位本群成员原文，异群同号不能指向其他成员',async()=>{
  const chat=[{sid:'worker',root:B,id:'X',text:'异群记录'},{sid:'other',id:'X',text:'另一位成员'},{sid:'worker',id:'Y',text:'本群员工记录'}]
  const {render}=fixture({chat})
  await render().flush();button(render().tree,'成员').p.onClick()
  const locate=()=>component(render().tree,'MemberPanel').p.onLocate
  locate()('missing')
  assert.match(text(render().tree),/未找到该成员可定位的原消息/)
  locate()('worker')
  assert.match(text(attr(render().tree,'data-located-original','Y')),/本群员工记录/)
})

test('历程成果定位只使用原消息引用，不把文件编号当消息号',async()=>{
  const files=[{id:'F1',taskId:'T1',name:'报告',messageId:'M1'},{id:'F2',name:'附件',sourceMessageId:'M2'},{id:'F3',name:'无来源'}]
  const chat=[{id:'F1',text:'无关消息'},{id:'M1',groupId:A,root:B,text:'异群同号'},{id:'M1',text:'报告原文'},{id:'M2',text:'附件原文'}]
  const {render,mount}=fixture({files,chat})
  await render().flush();button(render().tree,'成果').p.onClick()
  const panel=component(render().tree,'HistoryDisclosure'),target={open:true},state=[]
  mount(panel,state).p.onToggle({target,currentTarget:target})
  const timeline=component(mount(panel,state),'WorkgroupTimeline')
  assert.equal(timeline.p.messages.find(m=>m.id==='M1').text,'报告原文')
  const tree=mount(timeline)
  const links=walk(tree).filter(x=>x.type==='li'&&x.p?.className==='wgtl-item').map(x=>button(x,'定位')?.p?.['data-locate'])
  assert.deepEqual(links,['M1','M2',undefined])
  attr(tree,'data-locate','M1').p.onClick()
  assert.match(text(attr(render().tree,'data-located-original','M1')),/报告原文/)
})

test('成果页按需挂载历程，收起释放，外群同号工单不影响本群',async()=>{
  const tasks=Array.from({length:500},(_,i)=>({id:'T'+i,title:'本群'+i}))
  tasks.push({id:'T0',title:'外群',groupId:B})
  const {render,mount}=fixture({tasks})
  await render().flush();button(render().tree,'成果').p.onClick()
  const state=[],panel=()=>mount(component(render().tree,'HistoryDisclosure'),state)
  const timeline=()=>component(panel(),'WorkgroupTimeline')
  const toggle=open=>{const target={open};panel().p.onToggle({target,currentTarget:target})}
  assert.ok(!timeline());toggle(true)
  assert.equal(timeline().p.tasks.length,500)
  assert.equal(timeline().p.tasks[0].title,'本群0')
  panel().p.onToggle({target:{open:false},currentTarget:{open:true}})
  assert.ok(timeline());toggle(false);assert.ok(!timeline())
})

test('工位直达折叠区的指定工单，区分 T9 和 T90，可回到全板',async()=>{
  const tasks=['T90','T91','T92','T9'].map(id=>({id,state:'已交付',title:'样本-'+id}))
  const {render,mount}=fixture({tasks})
  await render().flush()
  const ops=walk(render().tree).find(x=>x.p?.ops?.openTask).p.ops
  assert.equal(ops.openTask('T99'),false)
  assert.equal(ops.openTask('T9'),true)
  const board=()=>mount(component(mount(component(render().tree,'ProjectFlow')),'TaskBoard'))
  assert.match(text(board()),/样本-T9(?!\d)/)
  assert.doesNotMatch(text(board()),/样本-T90/)
  button(board(),'返回全部任务').p.onClick()
  assert.match(text(board()),/样本-T90/)
})

test('群头与白板排除外群卡点、外群工单和外群恢复消息',async()=>{
  const event={sid:'worker',kind:'block',taskId:'T1',text:'需确认',at:100}
  for(const local of [false,true]){
    const tasks=[{id:'T1',ownerId:'worker',state:'执行中',title:'本地'},{id:'T2',state:'待验收',roomId:B,title:'外部工单'}]
    const chat=[{...event,id:'k',to:{groupId:local?A:B}},{...event,id:'p',kind:'progress',at:110,targetGroupId:B}]
    const {render,mount}=fixture({tasks,chat});await render().flush()
    const recap=button(render().tree,'本群复盘')
    assert.equal(recap.p['data-pending'],local?1:undefined)
    recap.p.onClick()
    const board=mount(component(mount(component(render().tree,'ProjectFlow')),'TaskBoard'))
    assert.doesNotMatch(text(board),/外部工单/)
    assert.equal(!!button(board,'查看卡点原消息'),local)
  }
})

test('卡点原消息只定位同一工单的最新阻塞，不跳到别人的报告',async()=>{
  const event={sid:'worker',kind:'block',taskId:'T1',text:'缺少附件',id:'k',at:100}
  const {render,mount}=fixture({chat:[event,{...event,id:'other',sid:'other',at:101}]})
  await render().flush()
  button(render().tree,'本群复盘').p.onClick()
  const board=mount(component(mount(component(render().tree,'ProjectFlow')),'TaskBoard'))
  button(board,'查看卡点原消息').p.onClick()
  const next=render().tree
  assert.equal(button(next,'会议室').p['aria-pressed'],true)
  assert.match(text(attr(next,'data-located-original','k')),/缺少附件/)
})

test('群头直达现有流程白板，重复点击回顶并聚焦，不增页签',async()=>{
  const {render,mount}=fixture(),loading=render()
  assert.ok(!button(loading.tree,'本群复盘'));await loading.flush()
  for(let i=0;i<2;i++){
    const {tree}=render(),nav=attr(tree,'className','r-tabs')
    assert.equal(nav.children.length,6);assert.ok(!button(nav,'本群复盘'))
    button(attr(tree,'data-group-head',A),'本群复盘').p.onClick()
    const next=render(),flow=component(next.tree,'ProjectFlow')
    assert.equal(button(next.tree,'流程').p['aria-pressed'],true)
    const board=attr(mount(flow),'data-recap-group',A),target={dataset:{recapGroup:A},parentElement:{scrollTop:900},focus(){this.focused=true}}
    assert.equal(board.p.tabIndex,-1);board.p.ref.current=target;await next.flush()
    assert.ok(target.focused);assert.equal(target.parentElement.scrollTop,0)
    assert.match(text(mount(component(board,'TaskBoard'))),/本群复盘.*内容-room-A1234/)
  }
})

test('同名 ID 末四位碰撞：群头、下拉和展开列表一致；切群与恢复跟随先隐藏旧白板',async()=>{
  const {render,mount}=fixture();await render().flush()
  const first=render().tree,select=attr(first,'aria-label','选择会话群')
  const opts=walk(select).filter(x=>x.type==='option').map(text)
  assert.match(opts[0],/^#A1234/);assert.match(opts[1],/^#B1234/);assert.doesNotMatch(opts[2],/#/)
  assert.equal(text(attr(first,'className','r-code')),'#A1234')
  const list=mount(component(first,'SessionList'))
  assert.match(text(attr(list,'data-session-choose',B)),/#B1234/)
  const stale=button(first,'本群复盘');stale.p.onClick()
  select.p.onChange({target:{value:B}})
  const changing=render();assert.ok(!component(changing.tree,'ProjectFlow'));assert.ok(!button(changing.tree,'本群复盘'))
  stale.p.onClick();await changing.flush()
  const second=render().tree;assert.equal(text(attr(second,'className','r-code')),'#B1234')
  button(second,'本群复盘').p.onClick()
  const panel=mount(component(render().tree,'ProjectFlow')),body=text(mount(component(panel,'TaskBoard')))
  assert.match(body,/内容-room-B1234/);assert.doesNotMatch(body,/内容-room-A1234/)
  button(second,'恢复跟随').p.onClick();const following=render()
  assert.ok(!component(following.tree,'ProjectFlow'));await following.flush()
  assert.equal(text(attr(render().tree,'className','r-code')),'#A1234')
})

test('盲审、群快照不一致或同步失败时不展示快捷入口',async()=>{
  for(const mode of ['blind','crewBlind','wrongRoot','wrongThread','failed']){
    const {render}=fixture({[mode]:true});await render().flush()
    assert.ok(!button(render().tree,'本群复盘'),mode)
    assert.match(text(render().tree),/blind/i.test(mode)?/盲审隔离中/:/同步异常/,mode)
    for(const name of ['Room','TaskBoard','ChatBridge'])assert.ok(!component(render().tree,name),mode)
  }
})

async function pinB(){
  const f=fixture();await f.render().flush()
  attr(f.render().tree,'aria-label','选择会话群').p.onChange({target:{value:B}})
  await f.render().flush()
  assert.ok(attr(f.render().tree,'data-group-head',B))
  return f
}

test('固定群消失或目录暂空，不展示其他群及写入口；原群重现时重新同步',async()=>{
  const {render,update}=await pinB()
  for(const entries of [{[A]:byId[A]}, {}, {solo:{...byId.solo,running:true}}]){
    update(entries);const {tree}=render()
    assert.match(text(tree),/固定会话暂不可用.*#B1234/)
    assert.ok(button(tree,'恢复跟随'));assert.ok(!button(tree,'本群复盘'))
    assert.ok(!walk(tree).some(n=>n.p?.['data-group-head']||n.p?.snapshot||n.p?.ops||n.type==='nav'))
    assert.equal(!!attr(tree,'aria-label','另选会话群'),Object.keys(entries).length>0)
  }
  update(byId);const back=render();assert.match(text(back.tree),/正在同步群状态/);await back.flush()
  assert.equal(walk(render().tree).find(n=>n.p?.snapshot).p.snapshot.root,B)
})

test('固定群失联后改选 A，B 恢复也不能抢回；未选之前不默认操作 A',async()=>{
  const {render,update}=await pinB()
  update({[A]:byId[A]});const pick=attr(render().tree,'aria-label','另选会话群')
  assert.equal(pick.p.value,'');pick.p.onChange({target:{value:A}});await render().flush()
  update(byId,B);const {tree}=render()
  assert.ok(attr(tree,'data-group-head',A));assert.match(text(attr(tree,'aria-label','搜索与切换会话')),/已固定/)
})

test('目录为空时可主动恢复跟随；后续按宿主会话与原运行群兜底选择',async()=>{
  const {render,update}=await pinB()
  update({});button(render().tree,'恢复跟随').p.onClick()
  assert.match(text(render().tree),/等待 DSH 会话/)
  update(byId,A);await render().flush();assert.ok(attr(render().tree,'data-group-head',A))
  update(byId,'solo');assert.ok(attr(render().tree,'data-group-head','solo'))
  update({...byId,[A]:{...byId[A],running:true}},'missing');assert.ok(attr(render().tree,'data-group-head',A))
  assert.match(text(attr(render().tree,'aria-label','搜索与切换会话')),/跟随中/)
})

test('有回调才渲染对应动作，无选择回调保留会话名而非空按钮',()=>{
  const {render,mount}=fixture(),node=component(render().tree,'SessionList')
  const list=mount(node);assert.ok(attr(list,'data-session-choose',A));assert.ok(!attr(list,'className','wgs-actions'))
  for(const action of ['pin','rename','resume']){
    const callback='on'+action[0].toUpperCase()+action.slice(1)
    const partial=mount(node,[],{[callback]:()=>true})
    assert.equal(walk(attr(partial,'className','wgs-actions')).filter(n=>n.type==='button').length,1)
    assert.match(attr(partial,'data-action',action).p['aria-label'],/#A1234/)
  }
  const plain=mount(node,[],{onChoose:null});assert.match(text(plain),/#A1234/);assert.ok(!walk(plain).some(n=>n.type==='button'))
})
