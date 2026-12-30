import test from 'node:test'
import assert from 'node:assert/strict'
import {createAvatar} from '../client/dumate-scene/index.mjs'
import {pixels} from '../client/dumate-scene/src/brand-pixels.mjs'
import {lookOf, poseAsset, modelLabel} from '../client/dumate-scene/src/people.mjs'
import {computeLayout} from '../client/dumate-scene/src/layout.mjs'
import {createScene} from '../client/dumate-scene/src/scene.mjs'
import {paint} from '../client/office.js'
const nodes=[]
const R={createElement:(type,props,...children)=>{const node={type,props:props||{},children};nodes.push(node);return node},useRef:current=>({current}),useState:v=>[typeof v==='function'?v():v,()=>{}],useMemo:f=>f(),useEffect(){},useLayoutEffect(){}}
const peers=['01','02','03'].map((modelNumber,seat)=>({id:'m'+seat,name:'员工'+seat,modelName:'deepseek-v4',modelNumber,taskHint:'任务'+seat,state:'working',seat}))
test('十个品牌优先显示像素胸像，角标保留品牌',()=>{
 const avatar=createAvatar(R)
 for(const modelName of Object.keys(pixels)){
  nodes.length=0;const member={...peers[0],modelName};const p=avatar({member,size:36})
  assert.equal(p.type,'svg');assert.equal(p.props['data-brand'],modelName);assert.ok(p.children.length>20)
  assert.ok(nodes.some(x=>x.type==='image'&&x.props.href===pixels[modelName]));assert.match(p.props.title,/任务0/)
 }
})
test('同模型实例可区分，旧成员保留原有形象',()=>{
 assert.equal(new Set(peers.map(m=>JSON.stringify(poseAsset('stand',lookOf(m)).runs))).size,3)
 assert.equal(new Set(peers.map(m=>modelLabel(m).name)).size,3)
 assert.equal(lookOf({seat:2,id:'a'}).key,lookOf({seat:2,id:'b'}).key)
})
test('从布局到场景渲染保留模型、编号和任务',()=>{
 nodes.length=0;const view={selfId:'m0',root:'m0',members:peers,chat:[],tasks:[],files:[],effects:[],now:Date.now()}
 const layout=computeLayout(view);assert.equal(layout.actors.length,3)
 createScene(R,paint)({view,reducedMotion:true})
 for(const m of peers){
  const actor=nodes.find(n=>n.props['data-member']===m.id && n.props['data-model-number']===m.modelNumber)
  assert.ok(actor);assert.equal(actor.props['data-model-brand'],'deepseek');assert.ok(actor.props['aria-label'].includes(m.taskHint));assert.ok(nodes.some(n=>n.props.className==='dms-plate__sub'&&n.props.title===m.taskHint))
 }
})
