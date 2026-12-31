import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
const raw=readFileSync(new URL('../client/room-shell.js',import.meta.url),'utf8')
const start=raw.indexOf('    R.useEffect(()=>{\n      let dead=false,timer,loading=false,hxLoading=false')
const end=raw.indexOf('\n    const [page,view]',start)
assert.ok(start>0&&end>start)
const settle=()=>new Promise(setImmediate)
test('短暂断线保留同群，超时与权限变动清屏',async()=>{
 for(const [age,status,keep] of [[100,503,true],[31000,503,false],[100,403,false]]){
  const old={sid:'room',t:{members:[],messages:[]},c:{root:'room',chat:[]},at:Date.now()-age}
  const f=fixture({old,status});await settle();assert.equal(f.input.last===old,keep);f.cleanup()
 }
})
function fixture({failure=false,old,status}={}){
  let resolveHarness,cleanup,value=old
  const writes=[], timers=new Map(), handlers=new Map()
  const doc={hidden:false,addEventListener:(k,v)=>handlers.set(k,v),removeEventListener:k=>handlers.delete(k)}
  const input={R:{useEffect:f=>{cleanup=f()}},document:doc,window:doc,sid:'room',sidebar:{},g:{busy:true},officeSync:0,tick:0,hxOffset:0,
    crewRoute:{current:null},wakeRef:{},busy:{current:false},hxGate:{current:{epoch:0,pending:false}},hxSid:{current:'room'},
    setTimeout:(fn,ms)=>{const id=Symbol();timers.set(id,{fn,ms});return id},clearTimeout:id=>timers.delete(id),
    post:(_,path)=>path.endsWith('/harness')?new Promise(r=>{resolveHarness=r}):failure?Promise.reject(Error('unavailable')):Promise.resolve({root:'room'}),
    crew:()=>Promise.resolve({root:'room'}),snapshot:(_,t,c)=>({err:t.status==='rejected'?'retry':'',c:c.value}),
    set:f=>{value=f(value);writes.push('room')},hxRead:x=>x,setHxState:()=>writes.push('harness')}
  if(old){
    input.snapshot=runInNewContext('('+raw.slice(raw.indexOf('function snapshot(old'),raw.indexOf('  function Review('))+')')
    input.post=()=>Promise.reject({status});input.crew=async()=>old.c
    input.set=f=>{input.last=f(old)}
  }
  runInNewContext(raw.slice(start,end),input)
  return {input,writes,timers,cleanup,finishHarness:()=>resolveHarness({scope:'native'})}
}
test('slow external harness does not block core room commit and recovery polling',async()=>{
  const f=fixture();await settle()
  assert.deepEqual(f.writes,['room'])
  assert.equal([...f.timers.values()][0].ms,1500)
  f.finishHarness();await settle()
  assert.deepEqual(f.writes,['room','harness'])
  f.cleanup()
})
test('failed core automatically backs off; outstanding supplemental result cannot commit after unmount',async()=>{
  const f=fixture({failure:true});await settle()
  assert.equal([...f.timers.values()][0].ms,650)
  f.cleanup();f.finishHarness();await settle()
  assert.deepEqual(f.writes,['room'])
})
