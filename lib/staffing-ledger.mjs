// Local root-scoped staffing ledger. Never calls the harness by itself.
import {createHash,randomUUID} from 'node:crypto'
import {mkdirSync,readFileSync,readdirSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
const safe=/^[\p{L}\p{N}][\p{L}\p{N}:_.-]{0,95}$/u
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const fail=code=>{throw Object.assign(new Error(code),{code})}
const missing=(e)=>e?.code==='ENOENT'
function id(x){if(typeof x!=='string'||!safe.test(x))fail('EINVAL_WORK');return x}
const stateSet=new Set(['selected','bound','sending','unknown','delivered','not-received','executing'])
export function createStaffingLedger(directory,rootSid){
  id(rootSid)
  const key=(value)=>{
    const requestId=id(value.requestId),workItemId=id(value.workItemId)
    const attempt=value.attempt??1
    if(!Number.isInteger(attempt)||attempt<1||attempt>8)fail('EINVAL_ATTEMPT')
    return {key:digest([rootSid,requestId,workItemId,attempt]),requestId,workItemId,attempt}
  }
  const path=k=>join(directory,k+'.json')
  function read(k){
    let row
    try{row=JSON.parse(readFileSync(path(k),'utf8'))}catch(e){if(missing(e))return null;throw e}
    if(!row||row.key!==k||row.rootSid!==rootSid||!stateSet.has(row.state))fail('EWORK_STORE')
    // Older busy replies carried the other work item's ID. Normalize in memory only.
    if(row.state==='not-received'&&row.reason==='EBUSY'&&row.dispatched!==true)row.dispatchId=null
    return row
  }
  function create(row){
    mkdirSync(directory,{recursive:true})
    try{writeFileSync(path(row.key),JSON.stringify(row),{flag:'wx',mode:0o600})}
    catch(e){if(e.code==='EEXIST')return null;throw e}
    return row
  }
  function update(row,data){
    const next={...row,...data}
    const tmp=join(directory,row.key+'.'+randomUUID()+'.tmp')
    try{writeFileSync(tmp,JSON.stringify(next),{flag:'wx',mode:0o600});renameSync(tmp,path(row.key))}
    finally{rmSync(tmp,{force:true})}
    return next
  }
  function list(){
    try{return readdirSync(directory).filter(n=>/^[a-f0-9]{64}\.json$/.test(n)).map(n=>read(n.slice(0,-5))).filter(Boolean)}
    catch(e){if(missing(e))return [];throw e}
  }
  function plan(input){
    const part=key(input),employeeId=id(input.employeeId)
    const supervisorEmployeeId=input.supervisorEmployeeId==null?null:id(input.supervisorEmployeeId)
    if(supervisorEmployeeId===employeeId)fail('EWORK_SUPERVISOR')
    const launchMode=input.launchMode??'delegate'
    if(!['delegate','with-task'].includes(launchMode))fail('EINVAL_WORK')
    const check=r=>{
      if(!r||r.employeeId!==employeeId||r.launchMode!==launchMode||r.supervisorEmployeeId!==supervisorEmployeeId)fail('EWORK_CONFLICT')
      return r
    }
    const existing=read(part.key)
    if(existing)return check(existing)
    if(part.attempt>1){
      const previous=read(key({...input,attempt:part.attempt-1}).key)
      if(previous?.state!=='not-received')fail('EWORK_RETRY_UNVERIFIED')
    }
    if(list().length>=512)fail('EWORK_CAPACITY')
    const row={...part,rootSid,employeeId,supervisorEmployeeId,supervisorSid:null,childSid:null,
      dispatchId:null,crewTaskId:null,launchMode,tag:'WG-'+part.key.slice(0,16),state:'selected',reason:null}
    return create(row)??check(read(part.key))
  }
  function get(input){
    const row=read(key(input).key)
    if(!row)fail('EWORK_UNKNOWN')
    return row
  }
  function bind(input,binding){
    const row=get(input),childSid=id(binding.childSid)
    if(binding.employeeId!==row.employeeId||row.childSid&&row.childSid!==childSid)fail('EWORK_BIND')
    if(row.supervisorEmployeeId&&binding.supervisorEmployeeId!==row.supervisorEmployeeId)fail('EWORK_SUPERVISOR')
    const supervisorSid=row.supervisorEmployeeId?id(binding.supervisorSid):null
    if(supervisorSid===childSid)fail('EWORK_SUPERVISOR')
    if(row.childSid)return row
    return update(row,{childSid,supervisorSid,state:'bound',reason:null})
  }
  async function deliver(input,send){
    const row=get(input)
    if(row.launchMode==='with-task')return {ok:false,replayed:true,row,code:'EWORK_STARTED_AT_CREATION'}
    if(!row.childSid || row.state!=='bound')return {ok:false,replayed:true,row,code:'EWORK_CHECK_STATUS'}
    const sending=update(row,{state:'sending'})
    try{
      const result=await send(row.key,row.tag)
      const unsent=result?.notExecuted===true||result?.dispatched===false
      const dispatchId=!unsent&&typeof result?.taskId==='string'?id(result.taskId):null
      const state=unsent||result?.status==='failed'?'not-received':result?.ok&&result?.delivered===true?'delivered':'unknown'
      const reason=typeof result?.code==='string'&&/^[A-Z0-9_]{2,64}$/.test(result.code)?result.code:null
      return {ok:state==='delivered',row:update(sending,{state,dispatchId,reason,dispatched:unsent?false:result?.dispatched}),result}
    }catch{return {ok:false,code:'EWORK_CHECK_STATUS',row:update(sending,{state:'unknown',reason:'EWORK_CHECK_STATUS'})}}
  }
  function link(input,proof){
    const row=get(input),crewTaskId=id(proof.crewTaskId)
    if(row.state==='not-received'||!row.childSid||proof.childSid!==row.childSid||proof.tag!==row.tag||proof.verified!==true)fail('EWORK_TICKET_UNVERIFIED')
    if(row.crewTaskId&&row.crewTaskId!==crewTaskId)fail('EWORK_TICKET_CONFLICT')
    if(list().some(r=>r.crewTaskId===crewTaskId&&r.key!==row.key))fail('EWORK_TICKET_CONFLICT')
    if(row.crewTaskId)return row
    return update(row,{crewTaskId,state:'executing',reason:null})
  }
  return {list,plan,get,bind,deliver,link}
}

// Reads only same-session runtime metadata for one approved correlation tag, never exports event bodies.
export function hasCrewStart(events,{childSid,tag,crewTaskId}){
  if(!Array.isArray(events)||!/^T[1-9]\d{0,12}$/.test(crewTaskId)||!/^WG-[a-f0-9]{16}$/.test(tag))return false
  const calls=new Set()
  const eventsInScope=events.slice(-2400).filter(e=>e?.sessionId==null||e.sessionId===childSid)
  function visit(call){
    if(call?.name!=='crew_task')return
    let args=call.arguments??call.input??call.args
    if(typeof args==='string'){try{args=JSON.parse(args)}catch{return}}
    if(args?.action==='start'&&typeof args.text==='string'&&args.text.includes('['+tag+']')){
      const id=call.callId??call.id
      if(typeof id==='string')calls.add(id)
    }
  }
  for(const e of eventsInScope){
    const d=e.data
    if(e.type==='tool/call')visit(d)
    if(e.type==='assistant/message'&&!d?.interrupted&&Array.isArray(d?.message?.content)){
      for(const c of d.message.content)if(c?.type==='tool-call')visit(c)
    }
    if(e.type!=='tool/result'||d?.error||d?.message?.isError)continue
    const m=d?.message??d
    if(!calls.has(m?.toolCallId??m?.callId))continue
    const texts=Array.isArray(m.content)?m.content.filter(p=>p?.type==='text').map(p=>p.text):[]
    if(texts.some(t=>typeof t==='string'&&t.trim()===crewTaskId+' · 执行中'))return true
  }
  return false
}

// Only skill calls after the verified tagged start and before the next start.
// Returns proof metadata, not tool bodies, arguments, or paths.
export function staffingSkillReceipts(events,work){
 if(!work?.crewTaskId||!hasCrewStart(events,work))return []
 const pending=new Map(),settled=new Map(),start=new Set()
 const expected=work.crewTaskId+' · 执行中'
 let opened=false
 for(const e of events.slice(-2400).filter(e=>e?.sessionId==null||e.sessionId===work.childSid)){
  const d=e.data
  const calls=e.type==='tool/call'?[d]:e.type==='assistant/message'&&!d?.interrupted&&Array.isArray(d?.message?.content)?d.message.content.filter(p=>p?.type==='tool-call'):[]
  for(const c of calls){
   const callId=c?.callId??c?.id
   if(typeof callId!=='string'||!safe.test(callId))continue
   let args=c?.arguments??c?.input??c?.args
   if(typeof args==='string')try{args=JSON.parse(args)}catch{continue}
   if(c?.name==='crew_task'&&args?.action==='start'){
    if(opened&&!start.has(callId))return [...settled.values(),...pending.values()].slice(-12)
    if(typeof args.text==='string'&&args.text.includes('['+work.tag+']'))start.add(callId)
   }
   if(opened&&c?.name==='skill'&&typeof args?.name==='string'&&/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(args.name)&&!pending.has(callId)&&!settled.has(callId))
     pending.set(callId,{callId,skillId:args.name,status:'pending'})
  }
  if(e.type!=='tool/result')continue
  const m=d?.message??d,callId=m?.toolCallId??m?.callId
  const text=Array.isArray(m?.content)?m.content.filter(p=>p?.type==='text'):null
  if(start.has(callId)&&!d?.error&&!m?.isError&&text?.some(p=>p.text?.trim()===expected)){opened=true;continue}
  const row=pending.get(callId)
  if(!row)continue
  // A typed non-error result (or actual non-error rendered loader output) establishes load, never actual use.
  const status=d?.error||m?.isError===true?'failed':m?.isError===false||text?.length?'loaded':null
  if(status){pending.delete(callId);settled.set(callId,{...row,status})}
 }
 return [...settled.values(),...pending.values()].slice(-12)
}
