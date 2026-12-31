import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {runInNewContext} from 'node:vm'
import {links} from '../lib/ai-links.mjs'
import {nativeApps,modelGuard,modelDenied} from '../lib/providers.mjs'

const shell=readFileSync(new URL('../client/room-shell.js',import.meta.url),'utf8')
const a={provider:'sample',model:'a'},b={provider:'sample',model:'b'},c={provider:'other',model:'b'}
test('内部全选、限定组、清空与恢复；按实时目录拦截工作群派工，不影响外接或普通工具',()=>{
  const dir=process.env.DSH_PROFILE_DIR=mkdtempSync(join(tmpdir(),'wg-selection-'))
  let rows=[a,b,c]
  const ctx={get:()=>({allowedRoutes:()=>rows,defaultRoute:()=>b})}
  const selected=()=>nativeApps(ctx).apps.flatMap(g=>g.routes)
  const save=(mode,routes)=>links('models',{mode,name:'sample',routes,rev:links().rev},true)
  const guard=args=>modelGuard(ctx,{name:'subagent',arguments:JSON.stringify(args)})
  const description='处理 [WG-1234567890abcdef]'
  assert.deepEqual(selected(),rows)
  links('draft',{id:'ai-demo',name:'外接',kind:'ollama',model:'test',rev:'0'})
  assert.throws(()=>links('models',{mode:'none',rev:'0'},true))
  assert.throws(()=>links('models',{mode:'none',rev:links().rev}))
  save('group',[a]);assert.deepEqual(selected(),[a,c])
  assert.ok(guard({...b,description}));assert.ok(guard({description}))
  assert.equal(guard({...a,description}),undefined);assert.equal(guard({...b,description:'普通任务'}),undefined)
  rows=[b,c];assert.ok(modelDenied(ctx,a));assert.deepEqual(selected(),[c])
  save('none');assert.deepEqual(selected(),[]);save('group',[b]);assert.deepEqual(selected(),[b])
  save('inherit');assert.deepEqual(selected(),[]);assert.equal(links().none,true)
  save('all');assert.deepEqual(selected(),rows);assert.equal(links().rows[0].enabled,false)
  const file=join(dir,'workgroup-ai.json')
  writeFileSync(file,JSON.stringify({rev:'old',rows:[],apps:{sample:a,other:false}}));rows=[a,b,c]
  assert.deepEqual(selected(),[a]);save('inherit');assert.deepEqual(selected(),[a,b]);assert.equal(links().apps.other,false)
  save('group',[a,b]);rows=[]
  const forget=route=>links('models',{mode:'forget',name:'sample',route,rev:links().rev,routes:[c]},true)
  assert.throws(()=>forget(c));forget(a);assert.deepEqual(links().apps.sample,[b]);rows=[a,b,c]
  assert.deepEqual(selected(),[b]);forget(b);assert.equal(links().apps.sample,false);assert.deepEqual(selected(),[])
  writeFileSync(file,'{');assert.ok(modelDenied(ctx,a));assert.deepEqual(selected(),[])
})

test('成员页保留本群原生路由、丢弃额外字段，拒绝跨群输入',()=>{
  const hx=runInNewContext('('+shell.match(/function hxRead\(out,s\)\{[\s\S]*?\n    \}/)[0]+')')
  const value={root:'s',scope:'mixed',members:[],tasks:[],native:{apps:[{name:'sample',routes:[{...a,extra:'private'},null]},null]}}
  assert.equal(hx(value,'x'),null)
  assert.deepEqual(JSON.parse(JSON.stringify(hx(value,'s').native.apps[0].routes)),[a])
})

test('实际设置组件：默认全选、外接隔离、勾选后携带修订号保存、搜索',async()=>{
  let i=0,request
  const state=[],effects=[],data={ok:true,rows:[],rev:'r1',apps:{},catalog:[{name:'sample',routes:[a,b]}]}
  const R={useState(v){const id=i++;if(!(id in state))state[id]=v;return [state[id],x=>state[id]=x]},useEffect:f=>effects.push(f)}
  const h=(type,p,...children)=>({type,p,children}),btn=(label,onClick,_,disabled)=>h('button',{onClick,disabled},label)
  const calls=[]
  const Component=runInNewContext('('+shell.match(/function AiLinks\([\s\S]*?\n  \}/)[0]+')',{R,h,btn,field:{},post:async(_,url,v)=>{
    request=v;calls.push(v)
    if(v.op==='models'&&data.rev!==v.row.rev)throw Object.assign(Error(),{status:409})
    return {...data}
  }})
  const render=()=>{i=0;return Component({sid:'s',refresh(){}})}
  const inputs=x=>[...(x?.type==='input'?[x.p]:[]),...(x?.children||[]).flatMap(inputs)]
  render();effects[0]();await new Promise(setImmediate)
  const page=render(),boxes=inputs(page).filter(p=>p.type==='checkbox')
  assert.match(JSON.stringify(page),/跟随宿主/);assert.match(JSON.stringify(page),/恢复默认全选/)
  assert.match(JSON.stringify(page),/外接模型与应用/);assert.deepEqual(boxes.map(b=>b.checked),[true,true])
  boxes[1].onChange({target:{checked:false}});await new Promise(setImmediate)
  assert.equal(request.op,'models');assert.equal(request.row.rev,'r1');assert.equal(request.row.routes.length,1);assert.equal(request.row.routes[0].model,'a')
  inputs(page).find(v=>v.type==='search').onChange({target:{value:'missing'}})
  assert.match(JSON.stringify(render()),/没有匹配的模型/)
  inputs(page).find(v=>v.type==='search').onChange({target:{value:'sample b'}})
  const findButton=x=>x?.type==='button'&&x.children[0]==='取消匹配项'?x:x?.children?.map(findButton).find(Boolean)
  const filtered=render()
  assert.doesNotMatch(JSON.stringify(filtered),/恢复默认全选|全部取消/)
  assert.match(JSON.stringify(filtered),/清除搜索，显示全部模型/)
  assert.equal(inputs(filtered).filter(p=>p.type==='checkbox').length,1)
  data.rev='r2';data.apps={sample:[b]}
  await findButton(filtered).p.onClick()
  assert.deepEqual(calls.slice(-2).map(x=>x.op),['models','list'])
  assert.deepEqual(Array.from(calls.at(-2).row.routes,x=>x.model),['a'])
  assert.match(JSON.stringify(render()),/本次更改未保存/)
  assert.match(JSON.stringify(render()),/固定选择/)
  assert.equal(inputs(render()).find(p=>p.type==='checkbox').checked,true)
  await findButton(render()).p.onClick();assert.equal(request.row.rev,'r2');assert.equal(request.row.routes.length,0)
  assert.doesNotMatch(JSON.stringify(render()),/本组恢复/)
  inputs(render()).find(v=>v.type==='search').onChange({target:{value:''}})
  assert.match(JSON.stringify(render()),/本组恢复跟随宿主/)
  const button=(x,label)=>x?.type==='button'&&x.children[0]===label?x.p:x?.children?.map(y=>button(y,label)).find(Boolean)
  data.catalog=[]
  await button(render(),'重新检测').onClick()
  assert.match(JSON.stringify(render()),/目录恢复后也不自动启用/)
  assert.equal(button(render(),'恢复默认全选').disabled,true)
  assert.match(JSON.stringify(render()),/目录未列出的固定选择/)
  await button(render(),'撤回此选择').onClick()
  assert.equal(request.row.mode,'forget');assert.equal(request.row.route.model,'b');assert.equal(request.row.name,'sample')
  assert.equal(button(render(),'全部取消').disabled,false)
  await button(render(),'全部取消').onClick();assert.equal(request.row.mode,'none')
})

test('外接直发长回复：翻页失败保留首段，重试仅查询原任务，不重新外发',async()=>{
  let i=0
  const state=[],calls=[],answers=[{taskId:'T1'},{taskId:'T1',answer:'前段',nextOffset:4000,more:true},{taskId:'T2',answer:'其他任务'},{taskId:'T1',answer:'后段',nextOffset:null,more:false}]
  const R={useState(v){const id=i++;if(!(id in state))state[id]=v;return [state[id],x=>state[id]=typeof x==='function'?x(state[id]):x]},useEffect(){}}
  const h=(type,p,...children)=>({type,p,children}),btn=(label,onClick)=>h('button',{onClick},label)
  const post=async(_,url,v)=>{calls.push(v);return {ok:true,...answers.shift()}}
  const Component=runInNewContext('('+shell.match(/function AiLinks\([\s\S]*?\n  \}/)[0]+')',{R,h,btn,field:{},post,crypto:{randomUUID:()=>'key'}})
  const render=()=>{i=0;return Component({sid:'s',refresh(){}})}
  const find=(x,type,label)=>x?.type===type&&(!label||x.children[0]===label)?x:x?.children?.map(y=>find(y,type,label)).find(Boolean)
  find(render(),'textarea').p.onChange({target:{value:'问题'}})
  const click=label=>find(render(),'button',label).p.onClick()
  const drafts=x=>[...(x?.type==='textarea'?[x.p]:[]),...(x?.children||[]).flatMap(drafts)]
  const sending=click('确认发送')
  drafts(render())[1].onChange({target:{value:'另一张卡片的草稿'}})
  await sending;assert.equal(drafts(render())[1].value,'另一张卡片的草稿')
  await click('读取结果');await click('读取下一段')
  assert.match(JSON.stringify(render()),/读取失败/);assert.equal(drafts(render())[1].value,'另一张卡片的草稿')
  assert.match(JSON.stringify(render()),/前段/);assert.doesNotMatch(JSON.stringify(render()),/其他任务/)
  await click('读取下一段');assert.match(JSON.stringify(render()),/前段后段/)
  assert.deepEqual(calls.map(c=>c.op),['direct','checkDirect','checkDirect','checkDirect'])
  assert.deepEqual(calls.slice(1).map(c=>c.row.offset),[0,4000,4000])
  assert.ok(calls.slice(1).every(c=>c.row.taskId==='T1'&&!('text' in c.row)))
})

test('共享收件箱：写入和检查回复期间保留下一条草稿，查询不附草稿',async()=>{
  let i=0
  const state=[],calls=[],effects=[],id='ai-demo'
  const R={useState(v){const k=i++;if(!(k in state))state[k]=v;return [state[k],x=>state[k]=typeof x==='function'?x(state[k]):x]},useEffect:f=>effects.push(f)}
  const h=(type,p,...children)=>({type,p,children}),btn=(label,onClick)=>h('button',{onClick},label)
  const post=async(_,url,v)=>{
    calls.push(v)
    return {ok:true,rev:'1',rows:[{id,kind:'mail',enabled:true}],desktop:[{id,name:'演示',dir:'sample'}],mail:['sendMail','readMail'].includes(v.op)?{key:'k',answer:v.op==='readMail'?'收到':null}:null}
  }
  const Component=runInNewContext('('+shell.match(/function AiLinks\([\s\S]*?\n  \}/)[0]+')',{R,h,btn,field:{},post})
  const render=()=>{i=0;return Component({sid:'s',refresh(){}})}
  const find=(x,label)=>x?.p?.placeholder===label||x?.type==='button'&&x.children[0]===label?x.p:x?.children?.map(y=>find(y,label)).find(Boolean)
  render();effects[0]();await new Promise(setImmediate)
  const draft=()=>find(render(),'输入消息，留空发送测试'),edit=value=>draft().onChange({target:{value}})
  edit('第一条');const write=find(render(),'写入消息').onClick();edit('新草稿');await write
  assert.equal(draft().value,'新草稿');assert.equal(calls.at(-1).row.text,'第一条')
  const read=find(render(),'检查回复').onClick();edit('第二条');await read
  assert.equal(draft().value,'第二条');assert.equal(calls.at(-1).row.key,'k');assert.ok(!('text' in calls.at(-1).row))
  await find(render(),'写入消息').onClick();assert.equal(draft().value,'')
  find(render(),'添加其他 AI · 高级设置').onClick()
  const fields=x=>[...(x?.type==='input'&&x.p.type===undefined?[x.p]:[]),...(x?.children||[]).flatMap(fields)]
  fields(render())[0].onChange({target:{value:id}})
  assert.match(JSON.stringify(render()),/请更换标识/);assert.doesNotMatch(JSON.stringify(render()),/保存修改并停用/)
  fields(render())[0].onChange({target:{value:'ai-another'}})
  await find(render(),'停用').onClick();assert.equal(fields(render())[0].value,'ai-another')
})

test('外接授权：目录缺失项可见且可撤回，保留其他模型，取消失效主力不自动改派',async()=>{
  let i=0
  const state=[],calls=[],allocation={rev:'r',models:['old','keep'],skills:['gone'],primary:'old'}
  const R={useState(v){const k=i++;if(!(k in state))state[k]=v;return [state[k],x=>state[k]=x]},useEffect(){}}
  const h=(type,p,...children)=>({type,p,children}),btn=(label,onClick,_,disabled)=>h('button',{onClick,disabled},label)
  const post=async(_,url,v)=>{calls.push(v);return {ok:true,available:[{id:'keep',name:'有效'}],names:[],allocation:v.op==='pool'?v.row:allocation}}
  const Component=runInNewContext('('+shell.match(/function AiLinks\([\s\S]*?\n  \}/)[0]+')',{R,h,btn,field:{},post})
  const render=()=>{i=0;return Component({sid:'s',refresh(){}})}
  const find=(x,label)=>x?.children?.includes(label)?x:x?.children?.map(y=>find(y,label)).find(Boolean)
  const save=()=>find(render(),'保存本群授权').p
  await find(render(),'读取豆包模型与授权').p.onClick()
  for(const label of ['目录未列出 · 模型 old（主力）','目录未列出 · 技能 gone']){
    assert.equal(save().disabled,true);find(render(),label).children[0].p.onChange({target:{checked:false}})
  }
  assert.equal(calls.length,1);assert.equal(save().disabled,false);await save().onClick()
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1].row)),{rev:'r',models:['keep'],skills:[],primary:''})
})
