import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import {join} from 'node:path'
import {links,linkAdapter} from '../lib/ai-links.mjs'
test('desktop mailbox: host only, isolation, bounded reply, cancellation',async t=>{
 const p=fs.mkdtempSync(join(os.tmpdir(),'wg-mail-'));process.env.DSH_PROFILE_DIR=p
 t.after(()=>fs.rmSync(p,{recursive:true,force:true}))
 const id='ai-doubao',act=(op,a={})=>links(op,{rev:links().rev,id,...a},true)
 assert.throws(()=>links('mail',{rev:'0',id}));assert.throws(()=>act('mail',{id:'ai-../x'}))
 const v=act('mail'),dir=v.desktop[0].dir;assert.equal(v.desktop.length,10)
 assert.throws(()=>act('save',{name:'测试',kind:'ollama',model:'demo'}),{code:'EAICONFIG'})
 assert.equal(links().rev,v.rev)
 const {key}=act('sendMail',{text:'ping'}).mail
 assert.equal(act('readMail',{key}).mail.answer,null);assert.throws(()=>act('readMail',{key:'../x'}))
 const file=join(dir,key+'.reply.txt');fs.writeFileSync(file,'pong');assert.equal(act('readMail',{key}).mail.answer,'pong')
 act('mail',{id:'ai-qwen'});assert.equal(act('readMail',{key,id:'ai-qwen'}).mail.answer,null)
 fs.writeFileSync(file,'x'.repeat(65537));assert.throws(()=>act('readMail',{key}))
 await assert.rejects(linkAdapter.send({},id,'ping',p,AbortSignal.timeout(50),()=>{}))
 act('toggle');assert.throws(()=>act('sendMail',{text:'ping'}))
})
