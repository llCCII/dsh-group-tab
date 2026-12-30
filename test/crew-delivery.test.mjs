import test from 'node:test'
import assert from 'node:assert/strict'
import {installCrew} from '../lib/crew/crew-host.mjs'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
test('主子、子子、多助理逐人回执与盲审隔离',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'crew14-')), agents=new Map(),received=[],hooks={}
 let tool
 const ctx={on:(key,f)=>hooks[key]=f,effect:f=>{const end=f();if(typeof end==='function')t.after(end)},get:k=>k==='agents'?agents:k==='tools'?{register:x=>{tool=x}}:null,subagents:{rootOf:a=>agents.get('R'),namesOf:a=>({self:a.id}),sendMessage:async(a,to,c)=>{if(to==='D')throw Error();received.push([a.id,to]);return 'receipt'}}}
 const host=installCrew(ctx,dir)
 for(const id of 'RABCD'){
  const a={id,session:{id,header:{cwd:dir}},status:'running',options:{provider:id,model:'test'},steer:m=>received.push(['user',id])}
  agents.set(id,a);hooks['session/event'](a.session,{type:'turn/start',data:{}})
 }
 const say=(id,args)=>tool.execute({action:'say',text:'hello',...args},{agent:agents.get(id)})
 assert.match((await say('R',{to:'A'})).note,/delivered/)
 assert.match((await say('A',{targets:['B','B','C','D']})).note,/partial/)
 assert.deepEqual(received,[['R','A'],['A','B'],['A','C']])
 const view=()=>host.control({sid:'R',action:'view'})
 const v=await view();assert.deepEqual(v.chat.at(-1).deliveredTo,['B','C'])
 assert.equal((await say('A',{targets:['B','X']})).ok,false)
 assert.equal((await say('A',{targets:['B'],to:'C'})).ok,false)
 assert.equal((await say('A',{targets:['A']})).ok,false)
 const u=await host.control({sid:'R',action:'say',rev:v.rev,to:'B',targets:['B','C'],text:'check'})
 assert.equal(u.chat.at(-1).status,'delivered');assert.deepEqual(received.slice(-2),[['user','B'],['user','C']])
 writeFileSync(join(dir,'state.json'),'{"stage":7}')
 assert.equal((await say('A',{targets:['R','C']})).ok,false)
 assert.match((await say('A',{to:'root'})).note,/delivered/)
  assert.deepEqual(received.slice(5),[['A','R']])
})
test('定向唤醒、独立作答、一次汇总、禁止越权与回环',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'room-')),agents=new Map(),hooks={},inbox=[]
 let tool
 const ctx={on:(k,f)=>hooks[k]=f,effect:f=>{const end=f();if(typeof end==='function')t.after(end)},get:k=>k==='agents'?agents:k==='tools'?{register:x=>{tool=x}}:null,subagents:{rootOf:()=>agents.get('R'),namesOf:a=>({self:a.id}),prompt:async q=>inbox.push([q.childSessionId,q.content[0].text])}}
 const host=installCrew(ctx,dir)
 for(const id of 'RABC'){
   const a={id,session:{id,header:{cwd:dir}},status:'running',options:{provider:id,model:'test'},followup:m=>inbox.push([id,m.content[0].text])}
   agents.set(id,a);hooks['session/event'](a.session,{type:'turn/start',data:{}});a.status='inactive'
 }
 const view=()=>host.control({sid:'R',action:'view'})
 const ask=async targets=>(await host.control({sid:'R',action:'say',rev:(await view()).rev,targets,to:targets[0],thread:true,text:'你好'})).chat.at(-1)
 const reply=async(id,taskId)=>(await tool.execute({action:'say',taskId,text:id+'的观点'},{agent:agents.get(id)})).ok
 const one=await ask(['B']);assert.deepEqual(one.deliveredTo,['B']);assert.ok(await reply('B',one.id));assert.equal(inbox.length,1)
 const q=await ask(['A','B']);assert.deepEqual(q.deliveredTo,['A','B']);assert.match(inbox[1][1],new RegExp(q.id))
 assert.equal(await reply('C',q.id),false);assert.ok(await reply('B',q.id));assert.equal(await reply('B',q.id),false)
 assert.equal(await reply('A',q.id+':end'),false);assert.ok(await reply('A',q.id));assert.match(inbox.at(-1)[1],/B的观点/)
 assert.ok(await reply('A',q.id+':end'));assert.equal(await reply('A',q.id+':end'),false);assert.deepEqual(inbox.map(i=>i[0]),['B','A','B','A'])
 assert.match((await view()).chat.at(-1).text,/讨论总结/)
})
