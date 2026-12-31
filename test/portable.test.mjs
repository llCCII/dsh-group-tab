import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtempSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {apply} from '../index.js'

for(const external of [false,true])test('isolated profile: '+(external?'existing backend':'bundled backend'),async t=>{
  const home=mkdtempSync(join(tmpdir(),'wg45-'))
  process.env.DSH_HOME=home;process.env.DSH_WORKGROUP_STORE=home;process.env.DSH_PROFILE_DIR=home
  process.env.WORKGROUP_APPS=join(home,'apps.json')
  const sid='session-test0001',root={id:sid,session:{id:sid,header:{cwd:home},snapshotEvents:()=>[]},model:{current:()=>({provider:'test',model:'model'})}}
  const tools=new Map(),services={agents:new Map([[sid,root]]),tools:{get:k=>tools.get(k),register:v=>{assert.ok(!tools.has(v.name));tools.set(v.name,v)}}}
  if(external)tools.set('crew_task',{existing:true})
  let handler,guard
  const first={provider:'fixture',model:'one'},second={provider:'fixture',model:'two'}
  let routes=[first,second]
  services.subagentModelSelection={allowedRoutes:()=>routes,defaultRoute:()=>second}
  services.webServer={register:r=>{handler=r.handler}}
  const ctx={get:k=>services[k],provide:(k,v)=>services[k]=v,on(){},effect:f=>{const off=f();if(typeof off==='function')t.after(off)},subagents:{rootOf:a=>a,listDescendants:()=>[]}}
  ctx.on=(name,fn)=>{if(name==='tools/pre-execute')guard=fn}
  apply(ctx)
  const server=createServer(handler);await new Promise(done=>server.listen(0,'127.0.0.1',done));t.after(()=>server.close())
  const origin='http://127.0.0.1:'+server.address().port
  const post=(path,extra={},from=origin)=>fetch(origin+'/workgroup-room3/api/'+path,{method:'POST',headers:{Origin:from,'X-Crew-UI':'1','X-Room':'1','Content-Type':'application/json'},body:JSON.stringify({sid,action:'view',...extra})})
  assert.equal((await post('crew',{},'https://example.org')).status,403)
  const settings=(op,row={},from)=>post('harness',{sessionId:sid,action:'ai',op,row},from)
  const initial=await (await settings('list')).json()
  assert.equal(initial.rev,'0');assert.deepEqual(initial.catalog.find(x=>x.name==='fixture').routes,routes)
  const selection={mode:'group',name:'fixture',routes:[first],rev:'0'}
  assert.equal((await settings('models',selection,'https://example.org')).status,403)
  assert.equal((await settings('models',{...selection,routes:[{provider:'fixture',model:'gone'}]})).status,400)
  const saved=await (await settings('models',selection)).json()
  assert.deepEqual(saved.apps.fixture,[first]);assert.notEqual(saved.rev,'0')
  const ready=async()=> (await (await post('crew')).json()).ready
  if(!external)assert.deepEqual(await ready(),['宿主允许，未探测 fixture/one'])
  assert.equal((await settings('models',{mode:'all',rev:'0'})).status,409)
  const decision=(route,kind='allow')=>guard({name:'subagent',agent:root,arguments:{description:'检查 [WG-1234567890abcdef]',...route}},async()=>({kind}))
  assert.equal((await decision(first)).kind,'allow');assert.equal((await decision(second)).kind,'deny')
  assert.equal((await decision({})).kind,'deny');assert.equal((await decision(first,'deny')).kind,'deny')
  routes=[second];assert.equal((await decision(first)).kind,'deny')
  if(!external)assert.deepEqual(await ready(),[])
  assert.equal((await settings('models',{mode:'inherit',name:'missing',rev:saved.rev})).status,400)
  const reset=await (await settings('models',{mode:'inherit',name:'fixture',rev:saved.rev})).json()
  assert.deepEqual(reset.apps,{});assert.equal((await decision(second)).kind,'allow')
  assert.equal((await decision(first)).kind,'deny')
  if(!external){
    routes=[...Array.from({length:10},(_,i)=>({provider:'workbuddy-main',model:'m'+i})),{provider:'workbuddy-hub',model:'other'},{provider:'workbuddy-inter',model:'alt'},second]
    const choices=await ready()
    assert.equal(choices.length,8)
    assert.deepEqual(choices.slice(0,4),['workbuddy-main/m0','workbuddy-inter/alt','fixture/two','workbuddy-main/m1'].map(id=>'宿主允许，未探测 '+id))
  }
  routes=[]
  const none=await (await settings('models',{mode:'none',rev:reset.rev})).json()
  assert.equal(none.none,true)
  routes=[first,second]
  if(!external)assert.deepEqual(await ready(),[])
  assert.equal((await decision(first)).kind,'deny')
  assert.equal((await settings('models',{mode:'all',rev:none.rev})).status,200)
  if(!external)assert.deepEqual(await ready(),['宿主允许，未探测 fixture/one','宿主允许，未探测 fixture/two'])
  assert.equal((await decision(second)).kind,'allow')
  const beforeLoss=await (await settings('list')).json()
  const fixed=await (await settings('models',{...selection,rev:beforeLoss.rev})).json()
  routes=[]
  const remove={mode:'forget',name:'fixture',route:first,rev:fixed.rev}
  assert.equal((await settings('models',{...remove,route:second})).status,400)
  const removed=await (await settings('models',remove)).json()
  assert.equal(removed.apps.fixture,false)
  assert.equal((await settings('models',remove)).status,409)
  routes=[first,second]
  assert.equal((await decision(first)).kind,'deny');assert.equal((await decision(second)).kind,'deny')
  assert.equal((await settings('models',{mode:'all',rev:removed.rev})).status,200)
  const desktop=async(extra={})=>fetch(origin+'/workgroup-room3/api/crew',{method:'POST',headers:{'X-Crew-UI':'1','X-Room':'1','Content-Type':'application/json',...extra},body:JSON.stringify({sid,action:'view'})})
  const bridged=await desktop()
  assert.equal(bridged.status,external?409:403)
  if(external)assert.deepEqual(await bridged.json(),{externalCrew:true})
  assert.equal((await desktop({'X-Crew-UI':'0'})).status,403)
  const res=await post('crew'),room=await res.json()
  if(external){assert.equal(res.status,409);assert.equal(room.externalCrew,true);assert.ok(tools.get('crew_task').existing);return}
  assert.equal(res.status,200,JSON.stringify(room));assert.equal(room.root,sid);assert.ok(Array.isArray(room.chat))
  assert.ok(Array.isArray((await (await post('thread')).json()).members))
  assert.equal((await post('crew',{sid:'other'})).status,404)
  assert.equal((await post('crew',{action:'pause',rev:-1})).status,409)
  const task=await tools.get('crew_task').execute({action:'start',text:'检查独立工作群安装',criteria:'通过回归测试'},{agent:root})
  assert.equal(task.ok,true,task.note)
  assert.equal((await (await post('crew')).json()).tasks.length,1)
})
