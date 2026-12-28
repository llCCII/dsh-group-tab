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
export function fixture({blind=false,crewBlind=false,wrongRoot=false,wrongThread=false,failed=false}={}){
  let def,tab,sid=A,slots,i,effects
  let directory={...byId},hostId=A
  const window=new EventTarget(),appState=[],threadState=[]
  window.__ModuleLoader__={load:x=>def=x}
  const fetch=async path=>({ok:true,json:async()=>({
    thread:failed?{}:{root:wrongThread?B:sid,messages:[],files:[],members:[],professional:{blind,roles:[],rows:[]}},
    crew:{root:wrongRoot?'other':sid,blind:crewBlind,chat:[],members:[],plan:{},tasks:[{id:'T1',title:'内容-'+sid,state:'执行中'}]},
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
