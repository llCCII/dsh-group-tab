import test from 'node:test'
import assert from 'node:assert/strict'
import {foldMessage} from '../client/chat-list.js'
import {withTrace} from '../client/artifact-panel.js'
import {teamConfig} from '../lib/team.mjs'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
for(const mode of ['modern','legacy','unsupported','external','desktop','denied'])test(mode+'：首次同步、路由兼容和六栏切换',async()=>{
 let def,tab,i=0;const effects=[],state=[],win=new EventTarget()
 win.__ModuleLoader__={load:x=>def=x}
 const data={thread:{messages:[],members:[],files:[]},crew:{root:'s',chat:[],tasks:[],members:[],plan:{}},harness:{scope:'mixed',members:[{id:'x',name:'测试员',advice:'样本建议'}],tasks:[]}}
 const sandbox={window:win,document:new EventTarget(),AbortSignal,clearTimeout,setTimeout:()=>0,fetch:async path=>({ok:true,json:async()=>data[path.split('/').pop()]})}
 runInNewContext(readFileSync(new URL('../client.js',import.meta.url),'utf8'),sandbox)
 const React={createElement:(type,p,...children)=>({type,p,children}),useState(v){const k=i++;if(!(k in state))state[k]=typeof v==='function'?v():v;return [state[k],x=>state[k]=typeof x==='function'?x(state[k]):x]},useRef:v=>React.useState({current:v})[0],useEffect:f=>effects.push(f),useLayoutEffect(){},useMemo:f=>f(),useCallback:f=>f,useSyncExternalStore:(_,get)=>get()}
 const sidebar={registerTab:t=>tab=t},requests=[]
 win.location=new URL(mode==='unsupported'?'https://example.org/':'http://127.0.0.1:43129/app')
 if(mode==='modern')sidebar.hostRouteUrl=async p=>'host://app/'+p
 const serve=sandbox.fetch
 if(mode==='desktop'){win.location=new URL('dsh-app://app/');sidebar.hostRouteUrl=()=>{throw Error('wrong transport')};data.thread.externalCrew=true}
 sandbox.fetch=async p=>{requests.push(p);if(mode==='external'&&p.endsWith('workgroup-room3/api/crew'))return {status:409,ok:false,json:async()=>({externalCrew:true})};return serve(p)}
 if(mode==='denied')sandbox.fetch=async p=>{requests.push(p);return {status:403,ok:false,json:async()=>({issue:'来源'})}}
 def.factory(()=>React).apply({get:()=>({list:{getSnapshot:()=>({byId:{s:{id:'s',title:'样本'}}})}}),plugin:x=>x.apply({effect:f=>f(),betterSidebar:sidebar})})
 const app=tab.component({sessionId:'s'}),thread=app.type(app.p).children.at(-1);state.length=effects.length=0
 const render=()=>{i=0;return thread.type(thread.p)}
 const scene=()=>{ const main=render().children.find(c=>c?.p?.className==='wg-stage');return main.children.find(c=>c?.p?.snapshot&&c.p.page) }
 const crew=data.crew;data.crew=null
 let reload;sandbox.setTimeout=fn=>{reload=fn;return 0}
 assert.match(JSON.stringify(render()),/正在同步群状态/)
 const cleanups=effects.slice().map(fn=>fn());await new Promise(setImmediate)
 if(mode==='unsupported'){assert.deepEqual(requests,[]);assert.match(JSON.stringify(render()),/侧栏缺少路由接口/);assert.equal(reload,undefined);return}
 if(mode==='denied'){assert.equal(requests.length,1);assert.equal(reload,undefined);assert.match(JSON.stringify(render()),/403 来源/);return}
 assert.ok(requests.includes((mode==='modern'?'host://app/':mode==='desktop'?'dsh-app://app/':win.location.origin+'/')+'workgroup-room3/api/thread'))
 assert.equal(requests.some(p=>p.endsWith('group-tab/api/crew')),['desktop','external'].includes(mode))
 if(mode==='desktop')assert.ok(!requests.some(p=>p.endsWith('workgroup-room3/api/crew')))
 const first=scene();assert.equal(first.p.page,'工位');assert.equal(first.p.snapshot.readOnly,true)
 data.crew=crew;win.dispatchEvent(new Event('focus'));await reload()
 const ready=scene();assert.equal(ready.type,first.type);assert.equal(ready.p.snapshot.readOnly,false)
 ready.p.ops.openChat();assert.equal(scene().p.page,'会议室')
 render().children[1].children[0].p.onClick();assert.equal(scene().type,first.type);assert.equal(scene().p.page,'工位')
 for(const button of render().children[1].children){button.p.onClick();const tree=render();if(button.children[0]==='成员')assert.match(JSON.stringify(tree),/样本建议/)}
 render().children[1].children[0].p.onClick()
 crew.experiment={phase:'验证 RMSE',step:3,total:5,state:'running',at:Date.now(),pending:['测试集'],series:[[1,0],[null,null],[0.5,0.8]]}
 win.dispatchEvent(new Event('focus'));await reload()
 assert.equal(scene().p.snapshot.experiment,undefined)
 const strip=render().children.at(-1);assert.match(JSON.stringify(strip),/指标详情/);strip.p.onClick()
 const results=JSON.stringify(render());assert.match(results,/成果视图.*RMSE 趋势.*R² 趋势.*测试集.*成果文件/);assert.doesNotMatch(results,/"type":"line"/)
 crew.experiments=[{...crew.experiment,state:'failed',runId:'baseline'}]
 crew.experiment={...crew.experiment,state:'done',runId:'early',keys:['loss','r2','val_loss'],steps:[1,3],series:[[1,null,0.9],[0.3,null,0.4]]}
 win.dispatchEvent(new Event('focus'));await reload()
 assert.match(JSON.stringify(render()),/提前结束.*val_loss 趋势.*Step 3.*历史实验.*baseline.*失败/)
 data.thread.professional={roles:[],rows:[],blind:true};crew.blind=true;win.dispatchEvent(new Event('focus'));await reload();assert.doesNotMatch(JSON.stringify(render()),/RMSE 趋势/)
 for(const off of cleanups)if(typeof off==='function')off()
})
test('三档消息密度不折叠告警、直接消息、交付卡或用户指令',()=>{
 for(const mode of ['详细','精简','协作']){
  for(const msg of [{kind:'agent',text:'待确认'},{kind:'progress',text:'交付完成'},{kind:'user'},{kind:'activity',targets:['me']},{kind:'activity',id:'file'}])assert.equal(foldMessage(msg,mode,new Map([['file',1]])),false)
  assert.equal(foldMessage({kind:'progress'},mode),mode==='精简');assert.equal(foldMessage({kind:'activity'},mode),mode!=='详细')
 }
})
test('提交按路径关联，复审只按明确任务号，不按同名文件猜测',()=>{
 const crew={artifacts:[{path:'a/b',version:'1'},{path:'d/b',version:'2'}],tasks:[{id:'T1',state:'待验收',review:'复核'}]}
 const file={sid:'x',path:'a\\b'}
 const a=withTrace(file,crew,()=> '成员');assert.equal(a.audit,'');assert.deepEqual(a.revisions,['1']);assert.equal(file.authorName,undefined)
 assert.equal(withTrace({...file,taskId:'T1'},crew,()=> '成员').audit,'待验收 · 复核')
})
test('直接加载实际产物验证侧栏注册协议，未安装技能时通用配置有效',()=>{
 let def,tab
 runInNewContext(readFileSync(new URL('../client.js',import.meta.url),'utf8'),{window:{__ModuleLoader__:{load:x=>{def=x}}}},{timeout:3000})
 assert.equal(def.id,'dsh-workgroup-room3')
 const client=def.factory(name=>{assert.equal(name,'react');return {createElement(){throw Error('unexpected render')}}})
 client.apply({plugin:x=>x.apply({effect:f=>f(),betterSidebar:{registerTab:t=>{tab=t}}})})
 assert.equal(tab.title(),'工作群');assert.equal(typeof tab.component,'function');assert.deepEqual(teamConfig('').extensions,[])
})
