import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const bundle=readFileSync(new URL('../client.js',import.meta.url),'utf8')
const walk=node=>Array.isArray(node)?node.flatMap(walk):node?.type?[node,...node.children.flatMap(walk)]:[]
const text=node=>Array.isArray(node)?node.map(text).join(''):node?.type?text(node.children):typeof node==='string'?node:''
const find=(node,key,value)=>walk(node).find(x=>Object.hasOwn(x.p||{},key)&&(value===undefined||x.p[key]===value))
const button=(node,label)=>walk(node).find(x=>x.type==='button'&&text(x)===label)
const cards=node=>walk(node).filter(x=>x.p?.['data-member-status'])

async function fixture({blind=false,bound=true,prepare}={}){
  let def,tab,index=0
  const state=[],effects=[],window=new EventTarget(),notes=new Map()
  window.__ModuleLoader__={load:value=>def=value}
  window.localStorage={getItem:k=>notes.get(k),setItem:(k,v)=>notes.set(k,v)}
  const employee={id:'e',name:'赵工',role:'分析',status:'active'}
  const members=[
    {sid:'running',name:'赵工',observedBusy:true,duty:'汇总业务样本',focus:'归纳最新变化',plan:[{status:'in_progress',label:'归纳变化'}]},
    {sid:'old',name:'赵工上一轮',observedBusy:false,state:'已停止'},
    {sid:'blocked',name:'复核甲',observedBusy:true,duty:'核对来稿'},
    {sid:'idle',name:'写作乙',observedBusy:false,state:'本轮结束'},
  ]
  const data={
    thread:{messages:[],files:[],members,professional:{blind,roles:[],rows:[]},room:{bound,members:[{sid:'running',employee},{sid:'old',employee}],employees:[employee,{id:'e2',name:'待命丙',role:'资料',status:'active'}]}},
    crew:{root:'s',chat:[{id:'k',sid:'blocked',kind:'block',taskId:'T1',at:Date.now(),text:'缺少样本'}],tasks:[{id:'T1',ownerId:'blocked',state:'执行中',title:'核对材料',checkpoint:'样本待收'}],members:[],plan:{}},
    harness:{scope:'mixed',members:[{id:'ext',name:'外部成员甲'}],tasks:[]},
  }
  prepare?.(data.crew)
  runInNewContext(bundle,{window,document:new EventTarget(),AbortSignal,clearTimeout,setTimeout:()=>0,fetch:async path=>({ok:true,json:async()=>data[path.split('/').pop()]})})
  const R={Fragment:Symbol('Fragment'),createElement:(type,p,...children)=>({type,p,children}),useState(v){const i=index++;if(!(i in state))state[i]=typeof v==='function'?v():v;return [state[i],x=>state[i]=typeof x==='function'?x(state[i]):x]},useRef:v=>R.useState({current:v})[0],useEffect:f=>effects.push(f),useLayoutEffect(){},useMemo:f=>f(),useCallback:f=>f,useSyncExternalStore:(_,get)=>get()}
  const sidebar={hostRouteUrl:p=>p,registerTab:t=>tab=t}
  def.factory(()=>R).apply({get:()=>({list:{getSnapshot:()=>({byId:{s:{id:'s',title:'测试'}}})}}),plugin:x=>x.apply({effect:f=>f(),betterSidebar:sidebar})})
  const app=tab.component({sessionId:'s'}),thread=app.type(app.p).children.at(-1)
  state.length=effects.length=0
  const render=()=>{index=0;return thread.type(thread.p)}
  render();effects.slice().forEach(f=>f());await new Promise(setImmediate)
  button(render(),'成员').p.onClick()
  const page=()=>find(render(),'data-members-page')
  const filter=value=>walk(page()).find(n=>n.type==='select').p.onChange({target:{value}})
  return {page,filter,render}
}

test('取消、换人、跨群及重新领票均解除旧负责人警报，独立求助仍可见',async()=>{
  for(const prepare of [c=>c.tasks[0].state='已取消',c=>c.tasks[0].ownerId='running',c=>c.chat[0].groupId='other',c=>c.chat.push({...c.chat[0],kind:'claim',at:c.chat[0].at+1})]){
    const {page,render}=await fixture({prepare})
    assert.equal(button(render(),'本群复盘').p['data-pending'],undefined)
    assert.doesNotMatch(text(cards(page())),/缺少样本/)
  }
  const {page}=await fixture({prepare:c=>delete c.chat[0].taskId})
  assert.match(text(cards(page())),/缺少样本/)
})

test('状态筛选按真实轮次：卡点优先、归并卡仍可找历史轮次，待命不当作空闲',async()=>{
  const {page,filter,render}=await fixture()
  assert.equal(button(render(),'本群复盘').p['data-pending'],1)
  assert.equal(cards(page()).length,4)
  assert.match(text(cards(page())[0]),/卡住.*核对来稿.*待处理.*缺少样本/)
  filter('active');assert.equal(cards(page()).length,1);assert.match(text(page()),/执行中.*职责汇总业务样本.*当前动作归纳最新变化/)
  assert.ok(walk(page()).some(x=>x.type==='progress'))
  filter('attention');assert.equal(cards(page()).length,1);assert.match(text(cards(page())[0]),/缺少样本/)
  filter('idle');assert.ok(cards(page()).some(c=>text(c).includes('本轮结束')));assert.ok(cards(page()).every(c=>c.p['data-member-status']==='idle'))
  filter('offline');assert.equal(cards(page()).length,1);assert.match(text(cards(page())[0]),/已停止.*派遣 2 次/)
  filter('standby');assert.equal(cards(page()).length,0);assert.equal(find(page(),'data-standby-roster').p.open,true);assert.match(text(page()),/待命丙/)
})

test('成员卡保留详情、原轮次定位与本地备注；色彩取宿主主题，窄栏字段可换行',async()=>{
  const {page,filter}=await fixture()
  filter('active');button(cards(page())[0],'详情').p.onClick()
  assert.equal(find(page(),'data-member-detail','running').p.style.gridTemplateColumns,'minmax(0, 1fr)')
  const card=cards(page())[0]
  assert.match(card.p.style.background,/--dsw-alias-bg-layer-1/);assert.equal(card.p.style.minWidth,0)
  assert.equal(page().p.style.overflowWrap,'anywhere');assert.equal(button(card,'备注').p.style.maxWidth,'100%')
  const old=walk(card).find(x=>x.type==='button'&&text(x).endsWith(' · 已停止'))
  old.p.onClick();assert.ok(find(page(),'data-member-detail','old'))
  button(cards(page()).find(c=>find(c,'data-member-detail','old')),'备注').p.onClick()
  const input=find(page(),'aria-label','本群显示名');input.p.onChange({target:{value:'新备注'}})
  button(page(),'保存').p.onClick();assert.match(text(page()),/新备注/)
  assert.ok(find(page(),'data-harness-member','ext'))
})

test('盲审隐藏过滤、待命名册和职责详情；目录未绑定不展示待命选项',async()=>{
  const {page,render}=await fixture({blind:true})
  assert.equal(page(),undefined)
  assert.equal(find(render(),'data-standby-roster'),undefined);assert.equal(button(render(),'备注'),undefined)
  assert.match(text(render()),/盲审隔离中/);assert.doesNotMatch(text(render()),/缺少样本|汇总业务样本|待命丙/)
  assert.equal(find(render(),'data-member-detail'),undefined)
  const unbound=await fixture({bound:false})
  assert.equal(walk(unbound.page()).find(x=>x.type==='option'&&x.p?.value==='standby'),undefined)
})
