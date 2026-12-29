import test from 'node:test'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {lastFault,wgOfficeLifecycle} from '../index.js'
const route=(model='a')=>({provider:'fixture',model})
const ev=(type,time,data={},sessionId='self')=>({type,time,data,sessionId})
const request=(t,m)=>ev('request/header',t,{header:{config:route(m)}})
const end=(time,kind,error)=>ev('turn/end',time,{reason:{kind,error}})
const quota=[request(10,'a'),end(20,'error',{code:'ACCOUNT_QUOTA',status:429})]
test('typed context, output, quota, and rate limit facts are distinct',()=>{
  for(const [last,want] of [[end(20,'max-tokens'),'token-limit'],[end(20,'error',{code:'CONTEXT_WINDOW_EXCEEDED'}),'token-limit'],[quota.at(-1),'quota'],[end(20,'error',{status:429}),'limited'],[end(20,'error',{message:'已达 token 上限'}),'failed']])
    assert.deepEqual(lastFault('self',[last]),{state:want,at:20})
})
test('revival requires quota, explicit different selection and actual request with that route',()=>{
  const select=ev('model/selection',22,route('b')),fromOther={...select,sessionId:'other'},start=ev('turn/start',24,{turn:2})
  for(const suffix of [[select],[select,start],[fromOther,start,request(25,'b')],[select,start,request(25,'a')],[ev('model/selection',22,route('a')),start,request(25,'a')]]) {
    assert.equal(wgOfficeLifecycle('self',[...quota,...suffix]).wgReviveAt,null)
    assert.equal(wgOfficeLifecycle('self',[...quota,...suffix]).wgFault.state,'quota')
  }
  assert.deepEqual(wgOfficeLifecycle('self',[...quota,select,start,request(25,'b')]),{wgFault:null,wgCompletedAt:null,wgReviveAt:25})
  assert.equal(wgOfficeLifecycle('self',[end(20,'max-tokens'),select,start,request(25,'b')]).wgReviveAt,null)
})
test('completed timestamp is not inferred for aborted work or foreign ends',()=>{
  const completed=end(30,'completed')
  assert.equal(wgOfficeLifecycle('self',[completed,{...end(31,'completed'),sessionId:'other'}]).wgCompletedAt,30)
  assert.equal(wgOfficeLifecycle('self',[completed,ev('turn/start',35)]).wgCompletedAt,null)
  assert.equal(wgOfficeLifecycle('self',[completed,end(40,'aborted')]).wgCompletedAt,null)
})

test('the built DSH room forwards lifecycle facts to the scene projection',()=>{
  const code=readFileSync(new URL('../client.js',import.meta.url),'utf8')
  assert.match(code,/wgFault:m.wgFault,wgCompletedAt:m.wgCompletedAt,wgReviveAt:m.wgReviveAt/)
  assert.match(code,/const reviveAt=time\(m.wgReviveAt\)/)
  assert.match(code,/const stamp=Math.max\(time\(m.wgCompletedAt\)/)
})
