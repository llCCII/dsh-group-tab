import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {links} from '../lib/ai-links.mjs'
import {deliver,members} from '../lib/providers.mjs'
import {bridge} from '../lib/harness.mjs'
const dir=process.env.DSH_PROFILE_DIR=mkdtempSync(join(tmpdir(),'wg-links-'))
const change=(op,row,host=true)=>links(op,{...row,rev:links().rev},host)
const run=async id=>{let receipt;const out=await deliver({},id,'hello',dir,new AbortController().signal,r=>receipt=r);assert.ok(receipt);return out}
test('AI 草稿与启用权限、冲突、停用',async()=>{
  const x={id:'ai-local',kind:'ollama',model:'qwen:7b',name:'本地',enabled:true}
  change('draft',x,false);assert.equal(links().rows[0].enabled,false)
  assert.throws(()=>change('draft',x,false));assert.throws(()=>change('toggle',x,false));assert.throws(()=>links('save',{...x,rev:'0'},true))
  change('toggle',x);assert.ok(members().some(r=>r.id===x.id));change('save',{...x,kind:'lmstudio'});await assert.rejects(run(x.id));change('remove',x)
})
test('兼容 API 正文与凭据隔离',async t=>{
  const x={id:'ai-echo',kind:'api',name:'接口',model:'demo'}
  const server=createServer(async(req,res)=>{let b='';for await(const c of req)b+=c
    assert.equal(req.url,'/v1/chat/completions');assert.equal(req.headers.authorization,'Bearer fake-example-key');assert.equal(JSON.parse(b).model,'demo')
    res.end(JSON.stringify({choices:[{message:{content:JSON.parse(b).messages[0].content}}]}))})
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close())
  process.env.WORKGROUP_AI_ECHO_KEY='fake-example-key';process.env.WORKGROUP_AI_ECHO_BASE='http://example.org'
  change('save',x);assert.throws(()=>change('toggle',x));process.env.WORKGROUP_AI_ECHO_BASE='http://127.0.0.1:'+server.address().port+'/v1';change('toggle',x)
  assert.equal(await run(x.id),'hello');assert.ok(!readFileSync(join(dir,'workgroup-ai.json'),'utf8').includes('fake-example-key'));change('remove',x)
})
for(const kind of ['cli','acp'])test(kind+' 本地进程回收',async()=>{
  const x={id:'ai-test',name:'测试',kind}
  process.env.WORKGROUP_AI_TEST_EXE=process.env.WG_TEST_NODE||process.execPath
  if(process.versions.electron&&!process.env.WG_TEST_NODE)throw Error('Set WG_TEST_NODE to standalone Node')
  process.env.WORKGROUP_AI_TEST_ARGS=JSON.stringify(['-e',kind==='cli'?"process.stdin.pipe(process.stdout)":`require('readline').createInterface({input:process.stdin}).on('line',line=>{
    const {id,params}=JSON.parse(line),send=m=>console.log(JSON.stringify({jsonrpc:'2.0',...m}))
    if(id===3)send({method:'session/update',params:{sessionId:'s',update:{sessionUpdate:'agent_message_chunk',content:params.prompt[0]}}})
    send({id,result:[null,{protocolVersion:1},{sessionId:'s'},{stopReason:'end_turn'}][id]})})`])
  change('save',x);change('toggle',x);assert.equal((await run(x.id)).trim(),'hello')
  if(kind==='cli'){
    const agent={id:'fixture'},exec={agent},agents=new Map([[agent.id,agent]])
    let allow=false,released=false
    const b=bridge({get:()=>agents,on:()=>()=>{},serial:(event,who,id)=>{
      assert.equal(event,'workgroup/external-slot');assert.equal(who,agent);assert.equal(id,x.id)
      return allow?{release(){released=true}}:{reason:'未开放该派遣路径'}
    }},dir,s=>s)
    b.view({action:'scope',scope:'mixed',selected:[]})
    const a={action:'external',employeeId:x.id,requirement:'hello',idempotencyKey:'unique'}
    await assert.rejects(b.act(a,exec),/未开放该派遣路径/);allow=true
    const {taskId}=await b.act(a,exec),out=await b.act({action:'status',taskId,waitSec:5},exec)
    assert.equal(out.status,'待复审');assert.match(out.receipt,/^local-completion:/);assert.match(out.untrustedText,/hello/);assert.ok(released)
  }
  change('remove',x)
})
