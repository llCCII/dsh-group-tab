import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync,readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createStaffingLedger,hasCrewStart} from '../lib/staffing-ledger.mjs'
const intent={requestId:'user-1',workItemId:'ppt-2',employeeId:'dsh-default-08'}
const fixture=t=>{
 const dir=mkdtempSync(join(tmpdir(),'room-staffing-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 return ()=>createStaffingLedger(dir,'root-1')
}
test('已绑定成员的一项制作任务关联到实例、投递和工票，重复投递不执行',async t=>{
 const reopen=fixture(t), ledger=reopen()
 const p=ledger.plan(intent)
 assert.equal(ledger.plan(intent).key,p.key)
 ledger.bind(intent,{childSid:'child-1',employeeId:intent.employeeId})
 let count=0
 const send=async(key,tag)=>{count++;assert.equal(key,p.key);assert.equal(tag,p.tag);return {ok:true,delivered:true,taskId:'delivery-1'}}
 assert.equal((await ledger.deliver(intent,send)).row.dispatchId,'delivery-1')
 assert.equal((await reopen().deliver(intent,send)).replayed,true)
 const row=ledger.link(intent,{crewTaskId:'T1',childSid:'child-1',tag:p.tag,verified:true})
 assert.equal(row.state,'executing');assert.equal(row.crewTaskId,'T1');assert.equal(count,1)
})
test('带任务启动的成员只绑定，不再投递',async t=>{
 const ledger=fixture(t)();ledger.plan({...intent,launchMode:'with-task'})
 ledger.bind(intent,{childSid:'child-1',employeeId:intent.employeeId})
 const result=await ledger.deliver(intent,()=>assert.fail('must not send'))
 assert.equal(result.code,'EWORK_STARTED_AT_CREATION');assert.equal(result.row.state,'bound')
})
test('超时等待核实，明确未接收才允许新尝试',async t=>{
 const ledger=fixture(t)()
 ledger.plan(intent);ledger.bind(intent,{childSid:'child-1',employeeId:intent.employeeId})
 assert.equal((await ledger.deliver(intent,()=>{throw Error('timeout')})).row.state,'unknown')
 assert.throws(()=>ledger.plan({...intent,attempt:2}),{code:'EWORK_RETRY_UNVERIFIED'})
 const other={...intent,workItemId:'ppt-3'}
 ledger.plan(other);ledger.bind(other,{childSid:'child-1',employeeId:intent.employeeId})
 await ledger.deliver(other,async()=>({ok:false,status:'failed',code:'EBUSY'}))
 assert.equal(ledger.plan({...other,attempt:2}).attempt,2)
})
test('忙碌回执属于占用单，不串入新单；重开旧账本只读纠偏',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'room-busy-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const ledger=createStaffingLedger(dir,'root-1')
 const setup=input=>{ledger.plan(input);ledger.bind(input,{childSid:'child-1',employeeId:input.employeeId})}
 setup(intent)
 const blocked=await ledger.deliver(intent,()=>({ok:false,status:'blocked',code:'EBUSY',notExecuted:true,dispatched:false,taskId:'other'}))
 assert.equal(blocked.row.state,'not-received');assert.equal(blocked.row.dispatchId,null)
 const path=join(dir,readdirSync(dir)[0]),legacy=JSON.stringify({...blocked.row,dispatchId:'other'})
 writeFileSync(path,legacy)
 assert.equal(ledger.get(intent).dispatchId,null);assert.equal(ledger.list()[0].dispatchId,null)
 assert.equal(readFileSync(path,'utf8'),legacy)
 assert.throws(()=>ledger.link(intent,{crewTaskId:'T8',childSid:'child-1',verified:true,tag:blocked.row.tag}),{code:'EWORK_TICKET_UNVERIFIED'})
 const retry={...intent,attempt:2};setup(retry)
 assert.equal((await ledger.deliver(retry,()=>({ok:true,delivered:true,taskId:'mine'}))).row.dispatchId,'mine')
 assert.equal((await ledger.deliver(retry,()=>assert.fail())).replayed,true)
})
test('实际发出后的失败与待核实保留编号，明确未发出时清空',async t=>{
 const ledger=fixture(t)()
 for(const [i,status,flags,expected] of [[1,'failed',{dispatched:true},'own'],[2,'pending_verification',{dispatched:true},'own'],[3,'blocked',{dispatched:false},null],[4,'blocked',{notExecuted:true},null]]){
   const input={...intent,workItemId:'item-'+i};ledger.plan(input);ledger.bind(input,{childSid:'child-1',employeeId:intent.employeeId})
   const {row}=await ledger.deliver(input,()=>({status,taskId:'own',...flags}))
   assert.equal(row.dispatchId,expected);assert.equal(ledger.get(input).dispatchId,expected)
   if(i===2)assert.throws(()=>ledger.plan({...input,attempt:2}),{code:'EWORK_RETRY_UNVERIFIED'})
 }
})
test('真实开始回复与指定实例的 tagged start 关联',()=>{
 const tag='WG-0123456789abcdef'
 const events=[
  {type:'tool/call',sessionId:'child-1',data:{name:'crew_task',callId:'c1',args:{action:'start',text:'['+tag+'] PPT制作'}}},
  {type:'tool/result',sessionId:'child-1',data:{message:{toolCallId:'c1',content:[{type:'text',text:'T3 · 执行中'}]}}}
 ]
 assert.equal(hasCrewStart(events,{childSid:'child-1',tag,crewTaskId:'T3'}),true)
 assert.equal(hasCrewStart(events.slice(0,1),{childSid:'child-1',tag,crewTaskId:'T3'}),false)
})

import {teamTool,wakeConfirmed} from '../index.js'
test('time context follows real handshake; later input blocks dispatch',()=>{
 const events=['agent-message','runtime-context','time-context'].map((kind,id)=>({type:'user/message',data:{id:String(id),source:{kind}}}))
 assert.equal(wakeConfirmed(events,'0'),true)
 assert.equal(wakeConfirmed(events,'1'),false)
 for(const kind of ['agent-message','user','unknown'])assert.equal(wakeConfirmed([...events,{type:'user/message',data:{id:'new',source:{kind}}}],'0'),false)
})

for(const transfer of [false,true])test(transfer?'cold handoff preserves employee and avoids duplicate delivery':'mock host: selected PPT role resolves to verified child, private load candidates, one transport and real ticket association',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'dsh-staff-longterm-'))
 const profile=process.env.DSH_PROFILE_DIR
 process.env.DSH_PROFILE_DIR=dir
 t.after(()=>{if(profile===undefined)delete process.env.DSH_PROFILE_DIR;else process.env.DSH_PROFILE_DIR=profile})
 const old=process.env.DSH_WORKGROUP_STORE
 process.env.DSH_WORKGROUP_STORE=dir
 t.after(()=>{if(old===undefined)delete process.env.DSH_WORKGROUP_STORE;else process.env.DSH_WORKGROUP_STORE=old;rmSync(dir,{recursive:true,force:true})})
 const root='root-synthetic', child='child-synthetic', emp='dsh-default-08'
 const events=[{type:'user/message',sessionId:child,data:{source:{kind:'skill-catalog',form:'catalog',entries:[{name:'dataset-health-audit',description:'available from host, not disk'},{name:'old-retired',description:'stale'}]}}}]
 const agent=id=>({id,status:'idle',model:{current:()=>({provider:'fake',model:'fake'})},session:{id,header:{cwd:dir},snapshotEvents:()=>id===child?events:[]}})
 const lead=agent(root),worker=agent(child)
 worker.model.current=()=>({provider:'workbuddy-test',model:'fake'})
 const agents=new Map([[root,lead],[child,worker]])
 const sent=[]
 let verified=false
 const ctx={get(name){
  if(name==='subagentModelSelection')return {allowedRoutes:()=>[worker.model.current()]}
  if(name==='agents')return agents
  if(name==='profileContext')return {dir:join(dir,'test-profile')}
  if(name==='workgroupCrewEvidence')return {verifiedDelivery:(from,ticket,to,tag)=>verified&&from===lead&&ticket==='T1'&&to===child&&tag.startsWith('WG-'),verifiedAcceptance:(from,ticket,to,tag)=>verified&&from===lead&&ticket==='T1'&&to===child&&tag.startsWith('WG-')?{eventId:'accepted-test-1'}:null}
  if(name==='sessions')return new Map([[root,lead.session],[child,worker.session]])
  if(name==='tools')return {get:(n,a)=>a===worker&&n==='skill'?{name:n}:undefined,getAll:a=>a===worker?[{name:'skill'}]:[]}
  if(name==='skills')return {list:async({scope})=>scope===worker?[{name:'dataset-health-audit',invocation:{modelInvocable:true}},{name:'disk-only',invocation:{modelInvocable:true}}]:[]}
 }, subagents:{
  rootOf:a=>a===lead||a===worker||a?.id==='failed-launch'?lead:null,
  listDescendants:async()=>[{id:child,kind:'child',mode:'continuable',label:'PPT',activity:worker.activity}],
  sendMessage:async(from,to,[body])=>{assert.equal(from,lead);assert.equal(to,child);sent.push(body.text);return 'mock-msg-1'}
 }}
 const tool=teamTool(ctx)
 const invoke=async args=>{const r=await tool.execute(args,{agent:lead});return r.note.startsWith('{')?JSON.parse(r.note):r}
 const work={requestId:'u1',workItemId:'ppt-2',employeeId:emp}
 const selected=await invoke({action:'workPlan',...work})
 assert.ok(selected.ok,JSON.stringify(selected));assert.equal(selected.work.state,'selected')
 assert.equal(selected.reuseChildId,null)
 const bound=await invoke({action:'workBind',...work,childId:child})
 assert.ok(bound.ok,JSON.stringify(bound));assert.equal(bound.work.childSid,child)
 const prepared=await invoke({action:'workPrepare',...work,requirement:'制作PPT',requiredSkillIds:['dataset-health-audit','disk-only']})
 assert.ok(prepared.ok,JSON.stringify(prepared))
 assert.deepEqual(prepared.skills.required,['dataset-health-audit'])
  assert.deepEqual(prepared.skills.requiredMissing,['disk-only']);assert.equal(prepared.experienceText,undefined)
  worker.status=undefined
  for(const [status,activity] of [[undefined,undefined],['running','inactive'],['idle','running']]){
    Object.assign(worker,{status,activity})
    assert.equal((await invoke({action:'delegate',...work,requirement:'制作PPT'})).note,'EWORK_OCCUPANCY')
    assert.equal(sent.length,0)
  }
  Object.assign(worker,{status:undefined,activity:'inactive'})
  assert.equal((await invoke({action:'workPlan',...work})).reuseChildId,child)
 assert.equal((await invoke({action:'delegate',...work,nativeApp:'TRAE',requirement:'制作PPT'})).note,'EAPP_ROUTE')
 assert.equal(sent.length,0)
 const delivered=await invoke({action:'delegate',...work,nativeApp:'WorkBuddy',requirement:'制作PPT',requiredSkillIds:['dataset-health-audit']})
 assert.ok(delivered.ok,JSON.stringify(delivered));assert.ok(delivered.row.dispatchId)
 assert.match(sent[0], /dataset-health-audit/)
 const competing={...work,workItemId:'competing'}
 await invoke({action:'workPlan',...competing})
 assert.ok((await invoke({action:'workBind',...competing,childId:child})).ok)
 const refused=await invoke({action:'delegate',...competing,requirement:'另一单'})
 assert.equal(refused.result?.code,'EBUSY',JSON.stringify(refused))
 assert.equal(refused.result.blockingTaskId,delivered.row.dispatchId)
 assert.equal(refused.result.taskId,undefined);assert.equal(refused.row.dispatchId,null)
 assert.equal((await invoke({action:'workView',...competing})).work.dispatchId,null)
 assert.equal((await invoke({action:'delegate',...work,requirement:'制作PPT'})).replayed,true)
 assert.equal(sent.length,1)
 events.push({type:'tool/call',data:{callId:'crew-1',name:'crew_task',args:{action:'start',text:'['+selected.work.tag+'] PPT'}}},
   {type:'tool/result',data:{message:{toolCallId:'crew-1',content:[{type:'text',text:'T1 · 执行中'}]}}})
 const linked=await invoke({action:'workLink',...work,crewTaskId:'T1'})
 assert.ok(linked.ok,JSON.stringify(linked));assert.equal(linked.work.crewTaskId,'T1')
 assert.equal(linked.work.dispatchId,delivered.row.dispatchId)
 assert.equal((await invoke({action:'workPublishMethod',...work,methodKind:'ppt-batch'})).note,'EWORK_METHOD_UNVERIFIED')
  verified=true
  const status=()=>invoke({action:'status',taskId:delivered.row.dispatchId})
  const done=await status()
  assert.equal(done.crewState,'已交付');assert.equal(done.crewTaskId,'T1')
  assert.equal(done.acceptance.accepted,false,'crew evidence must not forge transport receipts')
  assert.equal((await invoke({action:'workView',...work})).work.crewState,'已交付')
  const method=await invoke({action:'workPublishMethod',...work,methodKind:'ppt-batch'})
 assert.ok(method.ok,JSON.stringify(method))
 assert.equal((await invoke({action:'workPublishMethod',...work,methodKind:'ppt-batch'})).id,method.id)
 assert.equal((await invoke({action:'workRevokeMethod',...work})).affected,1)
 events.push(
   {type:'tool/call',data:{name:'skill',callId:'s1',args:{name:'dataset-health-audit'}}},
   {type:'tool/result',data:{message:{toolCallId:'s1',isError:false,content:[{type:'text',text:'offline fixture'}]}}},
   {type:'tool/call',data:{name:'skill',callId:'s2',args:{name:'office'}}},
   {type:'tool/result',data:{message:{toolCallId:'s2',isError:true,content:[{type:'text',text:'fixture error'}]}}},
   {type:'tool/call',data:{name:'skill',callId:'s3',args:{name:'ppt-master'}}}
 )
 const receipts=await invoke({action:'workPrepare',...work,requirement:'制作PPT'})
 assert.ok(receipts.ok,JSON.stringify(receipts))
  assert.deepEqual(Object.fromEntries(receipts.skillReceipts.map(e=>[e.callId,e.status])),{s1:'loaded',s2:'failed',s3:'pending'})
  agents.delete(child)
  const next={...work,requestId:'u2'}
   verified=false
   assert.equal((await status()).crewState,undefined,'revoked delivery must not be cached')
  const busy=await invoke({action:'workPlan',...next})
  assert.equal(busy.reuseChildId,null);assert.equal(busy.provisioningAllowed,false)
   verified=true
   const stale=agent('failed-launch')
   const list=ctx.subagents.listDescendants
   ctx.subagents.listDescendants=async()=>[...await list(),{id:stale.id,kind:'child',mode:'continuable',label:'old',activity:'inactive'}]
   agents.set(stale.id,stale)
   const oldWork={...work,requestId:'unlinked'}
   await invoke({action:'workPlan',...oldWork})
   assert.equal((await invoke({action:'workBind',...oldWork,childId:stale.id})).ok,true)
   agents.delete(stale.id)
   assert.equal((await invoke({action:'workPlan',...next})).reuseChildId,child)
  assert.equal((await invoke({action:'workBind',...next,childId:child})).parked,true)
  assert.equal(sent.length,1)
  ctx.subagents.sendMessage=async(from,to,[body])=>{
    sent.push(body.text)
    if(!agents.has(child)){
      agents.set(child,worker);worker.status=worker.activity='running'
      events.push({seq:100,type:'user/message',data:{id:'wake',source:{kind:'agent-message'}}},{seq:101,type:'user/message',data:{id:'clock',source:{kind:'time-context'}}})
      return 'wake'
    }
    return 'accepted'
  }
  const request={action:'delegate',...next,requirement:'第二份PPT'}
  const resumed=await invoke(request)
  assert.ok(resumed.ok,JSON.stringify(resumed))
  assert.equal((await invoke(request)).replayed,true)
  assert.equal(sent.length,3);assert.doesNotMatch(sent[1],/第二份/);assert.match(sent[2],/第二份/)
  agents.delete(child);worker.activity='inactive'
  const link={action:'workLink',...next,crewTaskId:'T2'}
  if(transfer){
    const job={...work,requestId:'transfer',taskId:resumed.row.dispatchId}
    assert.equal((await invoke({...job,action:'workPlan',taskId:'dt_missing'})).ok,false)
    worker.activity='running'
    assert.equal((await invoke({...job,action:'workPlan'})).ok,false)
    worker.activity='inactive'
    assert.equal(sent.length,3)
    assert.equal((await invoke({...job,action:'workPlan',taskId:undefined})).provisioningAllowed,false)
    const before=ctx.get
    let claimed=true
    ctx.get=n=>n==='workgroupCrewEvidence'?{...before(n),unclaimed:(a,tag)=>a===lead&&tag===resumed.row.tag&&!claimed}:before(n)
    assert.equal((await invoke({...job,action:'workPlan'})).ok,false)
    claimed=false
    const plan=await invoke({...job,action:'workPlan'})
    assert.equal(plan.provisioningAllowed,true,JSON.stringify(plan))
    agents.set(stale.id,stale)
    assert.ok((await invoke({...job,action:'workBind',childId:stale.id})).ok)
    ctx.subagents.sendMessage=async(from,to,[body])=>{assert.equal(to,stale.id);sent.push(body.text);return 'received'}
    const send={...job,action:'delegate',requirement:'接续验收'}
    claimed=true
    assert.equal((await invoke(send)).ok,false)
    claimed=false
    assert.equal((await invoke({...send,taskId:undefined})).ok,false)
    assert.equal(sent.length,3)
    agents.delete(stale.id)
    const wakeEvents=[]
    stale.session.snapshotEvents=()=>wakeEvents
    ctx.subagents.sendMessage=async(from,to,[body])=>{
      assert.equal(to,stale.id)
      if(!agents.has(to)){
        assert.match(body.text,/握手/);agents.set(to,stale)
        wakeEvents.push({seq:1,type:'user/message',data:{id:'wake2',source:{kind:'agent-message'}}})
        return 'wake2'
      }
      sent.push(body.text);return 'received'
    }
    assert.equal((await invoke(send)).note,'EAPP_ROUTE')
    assert.equal(wakeEvents.length,0);assert.equal(sent.length,3)
    const limited=ctx.get
    ctx.get=n=>n==='subagentModelSelection'?{allowedRoutes:()=>[worker.model.current(),stale.model.current()]}:limited(n)
    const ret=await invoke(send);assert.ok(ret.ok,JSON.stringify(ret))
    assert.equal((await invoke(send)).replayed,true)
    assert.equal(sent.length,4);assert.match(sent[3],/转交/)
    assert.equal((await invoke({action:'status',taskId:job.taskId})).state,'ended')
    agents.delete(stale.id)
    const original=ctx.get
    ctx.get=n=>n==='workgroupCrewEvidence'?{verifiedTicket:(a,id,c,tag)=>a===lead&&id==='T3'&&c===stale.id&&tag===ret.row.tag}:original(n)
    assert.equal((await invoke({...job,action:'workLink',crewTaskId:'T2'})).ok,false)
    assert.equal((await invoke({...job,action:'workLink',crewTaskId:'T3'})).ok,true);return
  }
  assert.equal((await invoke(link)).ok,false)
  const get=ctx.get
  ctx.get=n=>n==='workgroupCrewEvidence'?{verifiedTicket:(a,id,c,tag)=>a===lead&&id==='T2'&&c===child&&tag===resumed.row.tag}:get(n)
  assert.equal((await invoke(link)).ok,true)
  // T2 已交付，但 T1 的交付被撤销：忙碌提示应指向 T1 而非最后创建的 T2。
  ctx.get=n=>n==='workgroupCrewEvidence'?{verifiedDelivery:(a,id,c)=>a===lead&&id==='T2'&&c===child}:get(n)
  worker.status='idle';agents.set(child,worker)
  const third={...work,requestId:'u3'}
  await invoke({action:'workPlan',...third})
  assert.ok((await invoke({action:'workBind',...third,childId:child})).ok)
  const blocked=await invoke({action:'delegate',...third,requirement:'第三份PPT'})
  assert.equal(blocked.result?.blockingTaskId,delivered.row.dispatchId,JSON.stringify(blocked))
  assert.equal(sent.length,3)
 })
