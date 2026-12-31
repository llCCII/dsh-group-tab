import test from 'node:test'
import assert from 'node:assert/strict'
import {bridge} from '../lib/harness.mjs'
import {mkdtempSync,writeFileSync,rmSync,realpathSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const dir=realpathSync(dirname(fileURLToPath(import.meta.url)))
test('未结不丢，已结单独翻页，旧执行单转待核对，统计不跟页码变化',async t=>{
 const root=mkdtempSync(join(dir,'room-'))
 t.after(()=>{if(dirname(realpathSync(root))===dir&&root.startsWith(join(dir,'room-')))rmSync(root,{recursive:true})})
 const tasks=['执行中','待复审',...Array(81).fill('主控已核验'),'已打回'].map((status,at)=>({status,at,id:String(at),member:'dot-03',secret:'private'}))
 writeFileSync(join(root,'external.json'),JSON.stringify({scope:'mixed',selected:[],tasks}))
 const b=bridge({},root,x=>x,()=>[{id:'dot-03',status:'可用'}])
 const pages=[0,40,80].map(offset=>b.view({offset}))
 for(const p of pages){assert.equal(p.openCount,2);assert.equal(p.closedTotal,82);assert.deepEqual(p.tasks.slice(0,2).map(x=>x.status),['状态未知','待复审']);assert.equal(p.members[0].decided,82);assert.equal(p.members[0].status,'待核对');assert.ok(!JSON.stringify(p).includes('private'))}
 assert.equal(new Set(pages.flatMap(p=>p.tasks.map(t=>t.id))).size,84)
 assert.match(pages[0].tasks[0].summary,/本地等待已中断/)
 assert.equal((await b.act({action:'harness',offset:999})).offset,80)
 assert.equal(b.view({offset:-20}).offset,0)
 assert.match(b.hint(),/未结外部任务 2/)
 assert.match(b.view({action:'scope',scope:'native',selected:[]}).members[0].reason,/仅用内部/)
})
test('取消后迟到的回执不覆盖接管，重放同键不重发',async t=>{
 const root=mkdtempSync(join(dir,'room-'))
 t.after(()=>{if(dirname(realpathSync(root))===dir&&root.startsWith(join(dir,'room-')))rmSync(root,{recursive:true})})
 let finish,report,calls=0,releases=0
 const agent={id:'lead'},ctx={serial:()=>({release(){releases++}}),get:()=>new Map([['lead',agent]]),on:()=>()=>{}}
 const b=bridge(ctx,root,x=>x,()=>[{id:'dot-03',status:'可用'}],(_ctx,_id,_msg,_work,_signal,receipt)=>new Promise(resolve=>{calls++;finish=resolve;report=receipt}))
 const req={action:'external',employeeId:'dot-03',requirement:'fixture',idempotencyKey:'one'}
 const {taskId}=await b.act(req,{agent})
 assert.ok(b.view().tasks[0].elapsedMs>=0)
 await b.act({action:'cancel',taskId})
 assert.match(b.view().tasks[0].summary,/本地等待已停止/)
 await assert.rejects(b.act({action:'verify',taskId,requirement:'fixture'}))
 await b.act({action:'takeover',taskId,requirement:'已核对原会话'})
 report('late');finish('late reply');await new Promise(setImmediate)
 const row=await b.act(req,{agent})
 assert.equal(row.status,'主控接管');assert.equal(row.hasReceipt,false);assert.equal(calls,1);assert.equal(releases,1)
})
test('拒派提示只属于当前群，保留账号状态且不暴露原始报错',async()=>{
 const ctx={serial:async()=>({reason:'冷却中 demo-private'})}
 const make=id=>bridge(ctx,join(dir,id),x=>x,()=>[{id:'dot-03',status:'可用'}])
 const a=make('one'),b=make('two')
 await assert.rejects(a.act({action:'external',employeeId:'dot-03',requirement:'sample',idempotencyKey:'key'},{agent:{}}),/冷却/)
 assert.match(a.view().members[0].reason,/上次派遣：冷却中/)
 assert.doesNotMatch(JSON.stringify(a.view()),/demo-private/)
 assert.doesNotMatch(b.view().members[0].reason,/冷却/)
})
