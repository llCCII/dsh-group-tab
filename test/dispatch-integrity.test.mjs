import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {bridge} from '../lib/harness.mjs'
test('handoff: role, receipt, rework overrides, revocation and artifact integrity',async t=>{
 const root=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'wg-proof-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 const agent={id:'a'},ctx={serial:async()=>({release(){},rework:true}),get:k=>k==='agents'?new Map([['a',agent]]):null,on:()=>()=>{}}
 let sends=0
 const b=bridge(ctx,root,x=>x,()=>[{id:'doubao',status:'可用'}],async(_,id,text,dir,signal,receipt)=>{sends++;fs.writeFileSync(join(dir,'result.md'),'ok');receipt('r');return 'verified'})
 const run=a=>b.act(a,{agent}),grant=rev=>b.view({action:'pool',rev,available:[{id:'m'}],models:['m'],primary:'m',skills:[]})
 const rev=grant('0').members[0].allocation.rev
 const {taskId}=await run({action:'external',employeeId:'doubao',aiModel:'m',main:true,role:'数据分析',requirement:'test',inputText:'x',format:'md',idempotencyKey:'1'})
 const r=await run({action:'status',taskId});assert.equal(r.dispatch.role,'数据分析');assert.equal(r.dispatch.requestedModel,'m');assert.equal(r.artifactHash.length,64)
 const redo={action:'rework',taskId,requirement:'again',idempotencyKey:'2'}
 await assert.rejects(run({...redo,role:'撰稿'}),/覆盖/)
 b.view({action:'pool',rev,available:[],models:[],skills:[]});await assert.rejects(run(redo),/批准/)
 fs.writeFileSync(r.artifact,'changed');await assert.rejects(run({action:'verify',taskId,requirement:'ok'}),/变化/);assert.equal(sends,1)
})
