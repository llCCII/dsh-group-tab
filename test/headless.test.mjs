import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {detect} from '../lib/headless.mjs'
import {links,handshake,linkAdapter} from '../lib/ai-links.mjs'
test('background: detection, trust, handshake, send, revoke',async t=>{
 const dir=fs.mkdtempSync(join(tmpdir(),'wg-bg-')),old=process.env.PATH
 process.env.DSH_PROFILE_DIR=dir;process.env.PATH=dir
 t.after(()=>{process.env.PATH=old;fs.rmSync(dir,{recursive:true,force:true,maxRetries:5})})
 assert(!detect().some(x=>['gemini','qwen'].includes(x.cmd)&&x.launch))
 const win=process.platform==='win32',file=win?join(dir,'node_modules/@google/gemini-cli/dist/index.js'):join(dir,'gemini')
 if(win){fs.copyFileSync(process.execPath,join(dir,'node.exe'));fs.mkdirSync(join(dir,'node_modules/@google/gemini-cli/dist'),{recursive:true})}
 fs.writeFileSync(file,(win?'':'#!'+process.execPath+'\n')+`require('node:readline').createInterface({input:process.stdin}).on('line',l=>{const {id}=JSON.parse(l);if(id===3)console.log(JSON.stringify({method:'session/update',params:{sessionId:'s',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'pong'}}}}));console.log(JSON.stringify({id,result:{protocolVersion:1,sessionId:'s',stopReason:'end_turn'}}))})`,{mode:0o700})
 const {id,pin}=detect()[1];assert(pin);assert.throws(()=>links('connect',{id,pin,rev:'0'}));assert.throws(()=>links('connect',{id,pin:'x',rev:'0'},true))
 assert.equal(await handshake(id,pin),'ACP v1');assert.equal(await handshake(id,pin,true),'已建会话');const v=links('connect',{id,pin,rev:'0'},true)
 assert.throws(()=>links('save',{id,rev:v.rev,name:'测试',kind:'cli'},true),{code:'EAICONFIG'})
 assert.equal(links().rev,v.rev)
 assert.equal(await linkAdapter.send({},id,'ping',dir,null,()=>{}),'pong');process.env.PATH='';assert(!links().rows[0].ready);links('toggle',{id,rev:v.rev},true);assert(!linkAdapter.members().length)
})
