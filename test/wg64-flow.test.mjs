import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {installCrew} from '../lib/crew/crew-host.mjs'
import {updateTask} from '../lib/crew/crew-review.mjs'
import {startFields,categoryEvidence} from '../lib/crew/wg-flow.mjs'

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'wg64-flow-')),agents=new Map(),hooks={},dispose=[]
  let tool,seq=0
  const host=installCrew({on:(k,f)=>hooks[k]=f,effect:f=>dispose.push(f()),
    get:k=>k==='agents'?agents:k==='tools'?{register:x=>{tool=x}}:null,
    subagents:{rootOf:()=>agents.get('R'),namesOf:a=>({self:a.id})}},dir)
  t.after(()=>{for(const fn of dispose)if(typeof fn==='function')fn();rmSync(dir,{recursive:true,force:true})})
  const emit=(sid,type,data)=>hooks['session/event'](agents.get(sid).session,{type,data,seq:++seq})
  for(const id of ['R','A','B','C']){
    agents.set(id,{id,status:'idle',session:{id,header:{cwd:dir}},model:{current:()=>({provider:id,model:'test'})},followup(){}})
    emit(id,'turn/start',{})
  }
  const view=()=>host.control({sid:'R',action:'view'})
  const act=(id,action,taskId,extra)=>tool.execute({action,taskId,...extra},{agent:agents.get(id)})
  const ok=async(...args)=>{const r=await act(...args);assert.equal(r.ok,true,r.note);return r.note}
  const start=async(id,options)=> (await ok(id,'start',undefined,{text:'[WG-0123456789abcdef] '+id,...options})).split(' ')[0]
  function receipt(id,name,args,text){
    const callId=String(seq)
    emit(id,'tool/call',{name,callId,arguments:args})
    emit(id,'tool/result',{message:{toolCallId:callId,content:[{type:'text',text}]}})
  }
  const proof=id=>receipt(id,'pwsh',{command:'node.exe --test'},'# pass 2')
  const accept=async(id,ticket,extra)=>{
    proof(id);await ok(id,'submit',ticket,extra)
    proof('C');await ok('C','review',ticket,{text:'独立复测'})
    proof('R');await ok('R','accept',ticket)
  }
  return {view,act,ok,start,receipt,proof,accept,host,agents,emit}
}

test('只展示当前工单备选经验的编号和来源，不带原文、不把准备当采用',async t=>{
  const {view,start,receipt,act,ok,proof}=fixture(t),crewTaskId=await start('A')
  const args={action:'workPrepare',requestId:'req',workItemId:'item',employeeId:'dsh-default-01'}
  const work={...args,tag:'WG-0123456789abcdef',crewTaskId,childSid:'A'}
  const prepare=childSid=>receipt('R','workgroup_staff',args,JSON.stringify({ok:true,work:{...work,childSid},experienceRefs:[
    {id:'m-1',source:'profile',state:'verified',text:'private'},{id:'e-2',source:'scope',state:'reference'},{id:'bad',source:'profile',state:'reference'}]}))
  prepare('B');assert.deepEqual(view().tasks[0].experienceRefs,[])
  prepare('A');const row=view().tasks[0]
  assert.deepEqual(row.experienceRefs,[{id:'m-1',source:'profile'},{id:'e-2',source:'scope'}]);assert.deepEqual(row.used,[])
  assert.match(await ok('A','view',crewTaskId),/m-1/);assert.doesNotMatch(await ok('B','view',crewTaskId),/m-1/)
  const choice={id:'m-1',reason:'复用验证步骤'}
  proof('A')
  for(const experienceUse of [[choice,choice],[{...choice,id:'other'}],[{...choice,reason:'private'}]])assert.equal((await act('A','submit',crewTaskId,{experienceUse})).ok,false)
  await ok('A','submit',crewTaskId,{experienceUse:[choice]})
  assert.equal(view().tasks[0].experienceRefs[0].reason,choice.reason)
  await ok('R','rework',crewTaskId,{text:'补测'})
  assert.deepEqual(view().tasks[0].experienceRefs,[])
  assert.deepEqual(view().tasks[0].lastReturn.declared,[{...choice,source:'profile'}])
})

test('用量优先宿主总数，区分缓存零值和缺报，异常来源不计入工单',async t=>{
  const {view,start,emit}=fixture(t)
  await start('A')
  const send=(usage,provider='A',interrupted=false)=>emit('A','assistant/message',{usage,interrupted,message:{source:{kind:'model',provider,model:'test'},content:[]}})
  send({totalTokens:100,inputTokens:90,outputTokens:10,cacheReadTokens:80,cacheWriteTokens:0})
  send({inputTokens:3,outputTokens:2,cacheWriteTokens:4,cacheReadTokens:-5})
  send({totalTokens:11},'B');send({totalTokens:7},'A',true);send({totalTokens:'10'})
  const {stats,tasks}=view()
  assert.equal(stats.tokens,127);assert.equal(tasks[0].tokens,109)
  assert.deepEqual(stats.usage,{events:4,estimated:1,inputTokens:{sum:93,count:2},outputTokens:{sum:12,count:2},cacheReadTokens:{sum:80,count:1},cacheWriteTokens:{sum:4,count:2}})
})
test('同人多票用量只计群总数，不猜归属；待解锁不分摊',async t=>{
  const {start,view,emit}=fixture(t)
  const usage=()=>emit('A','assistant/message',{usage:{totalTokens:37},message:{source:{kind:'model',provider:'A',model:'test'},content:[]}})
  const a=await start('A');await start('A',{dependsOn:[a]});usage()
  await start('A');usage()
  const s=view();assert.equal(s.stats.tokens,74);assert.equal(s.tasks.find(v=>v.id===a).tokens,37)
  assert.equal(s.tasks.filter(v=>v.tokens).length,1)
})

test('实际快照保留估时依据、已加载与采用记录，返工保留原因而清除旧凭据',async t=>{
  const {view,start,accept,ok,receipt}=fixture(t)
  const id=await start('A'),row=()=>view().tasks.find(x=>x.id===id)
  receipt('A','skill',{name:'example'},'<skill_content name="example">demo</skill_content>')
  assert.deepEqual(row().loaded,['example']);assert.deepEqual(row().used,[])
  await accept('A',id,{usedSkillIds:['example']})
  assert.ok(row().kind);assert.equal(row().route,'A/test');assert.ok(Number.isFinite(row().submittedAt)&&row().submittedAt>=row().began)
  assert.deepEqual(row().used,['example'])
  await ok('R','rework',id,{text:'重新核对样本'})
  assert.equal(row().lastReturn.text,'重新核对样本');assert.deepEqual(row().used,[]);assert.equal(row().submittedAt,undefined)
})
const evidenceDetails={artifact:'图表',check:'逐页核对',result:'文字未溢出'}
test('解锁只排除本票旧回执，不影响同一执行者其他任务',async t=>{
  const {start,proof,accept,ok,act}=fixture(t)
  const a=await start('A'),b=await start('B',{dependsOn:[a]}),other=await start('B')
  proof('B');await accept('A',a)
  assert.match((await act('B','submit',b)).note,/宿主核实/)
  await ok('B','submit',other)
})
for(const via of ['panel','tool'])test(via+'：依赖验收解锁，重开多级依赖清除旧证据，不波及独立票',async t=>{
  const {view,act,start,accept,ok,host,proof}=fixture(t)
  const a=await start('A'),b=await start('B',{dependsOn:[a,a],evidenceType:'presentation'}),c=await start('A',{dependsOn:[a,b]})
  const other=await start('B')
  const row=id=>view().tasks.find(t=>t.id===id)
  assert.deepEqual(row(b).waitingFor,[a]);assert.equal(row(b).blocked,true)
  assert.match((await act('B','ack',b)).note,/等待前置/)
  assert.match((await act('B','submit',b,{evidenceDetails})).note,/等待前置/)
  proof('B');await accept('A',a);await ok('B','ack',b)
  assert.match((await act('B','submit',b,{evidenceDetails})).note,/宿主核实/)
  assert.deepEqual(row(c).waitingFor,[b]);assert.equal(row(b).blocked,false)
  await accept('B',b,{evidenceDetails});await accept('A',c);await ok('R','deliver',c)
  assert.deepEqual(row(b).evidenceDetails,evidenceDetails)
  if(via==='panel')host.control({sid:'R',rev:view().rev,action:'rework',taskId:a,text:'修改数据'})
  else await ok('R','rework',a)
  for(const id of [b,c]){
    assert.equal(row(id).state,'执行中');assert.equal(row(id).rework,1);assert.equal(row(id).evidence,'')
    assert.equal(row(id).approved,false);assert.equal(row(id).evidenceDetails,undefined);assert.equal(row(id).blocked,true)
  }
  assert.equal(row(other).rework,0);assert.equal(row(other).blocked,false)
  assert.equal((await act('R','deliver',c)).ok,false)
})

test('分类不能代替测试、异源复核或主控授权，旧票仍可沿用原路径',async t=>{
  const {act,start,ok,proof}=fixture(t)
  const id=await start('A',{evidenceType:'presentation'})
  assert.match((await act('A','submit',id,{evidenceDetails})).note,/宿主核实/)
  proof('A');assert.match((await act('A','submit',id)).note,/逐页渲染/)
  await ok('A','submit',id,{evidenceDetails})
  assert.equal((await act('B','review',id,{text:'已核对'})).ok,false)
  proof('A');assert.equal((await act('A','review',id,{text:'已核对'})).ok,false)
  proof('B');assert.equal((await act('B','accept',id)).ok,false)
  const task={id:'T1',ownerId:'A',vendor:'V',state:'待验收'}
  assert.throws(()=>updateTask(task,{action:'review',root:'R',sid:'B',vendor:'V',text:'检查',proof:'test'}),/异源/)
  assert.throws(()=>updateTask(task,{action:'accept',sid:'R',root:'R',proof:'test',independent:true}),/异源/)
  assert.deepEqual(startFields([],{}),{})
  assert.throws(()=>startFields([],{dependsOn:['T1']}),/已有工单/)
  assert.throws(()=>startFields([],{evidenceType:'fake'}),/未知/)
  for(const type of ['paper','code','presentation','research','other']){
    assert.throws(()=>categoryEvidence(type,{artifact:'成果'},v=>v),/分类证据/)
    assert.deepEqual(categoryEvidence(type,evidenceDetails,v=>v),evidenceDetails)
  }
})

test('主管增援与交接只上报，主控核实停工后才能接手',async t=>{
  const {view,act,ok,start,receipt,agents}=fixture(t)
  const id=await start('A'),note={text:'当前断点 password=hidden'}
  assert.equal((await act('A','requestHelp',id,note)).ok,false)
  const work={workItemId:'item',requestId:'req',employeeId:'dsh-default-01',childSid:'A',tag:'WG-0123456789abcdef',crewTaskId:id}
  receipt('R','workgroup_staff',{action:'workLink',...work},JSON.stringify({work}))
  assert.equal((await act('B','handoff',id,note)).ok,false)
  for(const action of ['requestHelp','handoff']){
    await ok('A',action,id,note)
    const row=view().tasks[0]
    assert.equal(row.ownerId,'A');assert.equal(row.request.kind,action);assert.doesNotMatch(row.request.text,/hidden/)
    assert.equal(JSON.parse(await ok('R','view')).flowTasks[0].request.status,'pending')
  }
  agents.get('A').status='running';assert.equal((await act('R','takeover',id)).ok,false)
  agents.get('A').status='idle';await ok('R','takeover',id)
  assert.equal(view().tasks[0].request.status,'takenOver')
})
