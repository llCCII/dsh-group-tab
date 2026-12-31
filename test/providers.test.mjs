import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {bridge,deliver,dumate,members} from '../lib/harness.mjs'
import {registerProvider,nativeApps,matchesApp} from '../lib/providers.mjs'

test('应用只映射宿主授权路由，撤回立即失效，配置不暴露',t=>{
  const p=join(fixture(t),'apps.json')
  env(t,{WORKGROUP_APPS:p})
  writeFileSync(p,JSON.stringify({providers:{studio:'TRAE',custom:'助手'},tools:'not-shared'}))
  let rows=[{provider:'workbuddy-main',model:'m',other:'not-shared'},{provider:'studio',model:'x'},{provider:'custom',model:'z'}]
  const ctx={get:()=>({allowedRoutes:()=>rows})}
  assert.ok(matchesApp(ctx,'WorkBuddy',rows[0]))
  assert.ok(matchesApp(ctx,'TRAE',rows[1]))
  assert.ok(matchesApp(ctx,'助手',rows[2]))
  assert.ok(!matchesApp(ctx,'TRAE',rows[0]))
  assert.ok(!JSON.stringify(nativeApps(ctx)).includes('not-shared'))
  const old=rows[1];rows=[];assert.ok(!matchesApp(ctx,'TRAE',old))
  writeFileSync(p,'{');assert.ok(nativeApps(ctx).warning)
})

const base=realpathSync(dirname(fileURLToPath(import.meta.url)))
function fixture(t){
  const root=mkdtempSync(join(base,'providers-'))
  t.after(()=>{if(dirname(realpathSync(root))===base&&root.startsWith(join(base,'providers-')))rmSync(root,{recursive:true})})
  return root
}
function env(t,values){
  for(const [key,value] of Object.entries(values)){
    const before=process.env[key]
    if(value===undefined)delete process.env[key];else process.env[key]=value
    t.after(()=>{if(before===undefined)delete process.env[key];else process.env[key]=before})
  }
}

test('全量发现包含未知供应商，TRAE CN 不并入国际，网关拆分且去重',t=>{
  env(t,{WORKGROUP_APPS:join(fixture(t),'none.json')})
  const rows=['trae-cn-direct','trae','ofm-gateway','gpt-dot','new-vendor','new-vendor'].map(provider=>({provider,model:provider==='ofm-gateway'?'minimax/MiniMax-M3':'m'}))
  const ctx={get:()=>({allowedRoutes:()=>rows})}
  for(const [i,name] of ['TRAE CN','TRAE','MiniMax','GPT Dot','new-vendor'].entries())assert.ok(matchesApp(ctx,name,rows[i]))
  assert.equal(matchesApp(ctx,'TRAE',rows[0]),false)
  assert.equal(nativeApps(ctx).apps.find(a=>a.name==='new-vendor').routes.length,1)
  assert.ok(nativeApps({get(){throw Error()}}).warning)
})

test('目录支持配置路径，默认仍查旧路径；读目录不发送',t=>{
  const root=fixture(t),state=join(root,'storages','gpt-dot'),status=join(root,'quota-claim'),bin=join(root,'doubao-cli','bin','doubao-cli-2.41.1-win-x64')
  for(const dir of [state,status,bin])mkdirSync(dir,{recursive:true})
  const fresh=JSON.stringify({ok:true,at:new Date().toISOString()})
  writeFileSync(join(bin,'doubao.exe'),'fake, never executed')
  writeFileSync(join(status,'doubao-work-status.json'),fresh)
  writeFileSync(join(state,'registry.json'),JSON.stringify({accounts:[{model:'dot-03',status:'ok'},{model:'invalid',status:'ok'}]}))
  env(t,{DSH_HOME:root,WORKGROUP_TOOLS:root,WORKGROUP_DOUBAO_EXE:undefined,WORKGROUP_DOUBAO_STATUS:undefined,WORKGROUP_DOT_REGISTRY:undefined})
  assert.deepEqual(members().map(m=>m.id),['doubao','dot-03','dumate'])
  assert.equal(members()[0].status,'可用')
  const customExe=join(root,'custom.exe'),customStatus=join(root,'custom-status.json'),customRegistry=join(root,'custom-registry.json')
  writeFileSync(customExe,'fake, never executed')
  writeFileSync(customStatus,'{}')
  writeFileSync(customRegistry,JSON.stringify({accounts:[{model:'dot-04',status:'auth'}]}))
  Object.assign(process.env,{WORKGROUP_DOUBAO_EXE:customExe,WORKGROUP_DOUBAO_STATUS:customStatus,WORKGROUP_DOT_REGISTRY:customRegistry})
  assert.deepEqual(members().slice(0,2).map(m=>[m.id,m.status]),[['doubao','待复测'],['dot-04','需登录']])
  writeFileSync(customStatus,fresh)
  assert.equal(members()[0].status,'可用')
})

test('注册适配器后可收回测试回执，缺回执、冲突和注销均拒绝',async t=>{
  const descriptor={id:'mock',status:'可用'},count={sent:0}
  const stop=registerProvider({matches:id=>id===descriptor.id,members:()=>[descriptor],send(_ctx,id,text,_cwd,_signal,receipt){
    count.sent++;assert.equal(id,'mock');if(text!=='missing')receipt('local-receipt');return 'local result'
  }})
  t.after(stop)
  const receipts=[]
  const send=text=>deliver({},'mock',text,'unused',undefined,id=>receipts.push(id))
  assert.equal(count.sent,0)
  assert.equal(await send('hello'),'local result')
  assert.deepEqual(receipts,['local-receipt'])
  await assert.rejects(send('missing'),/回执异常/)
  const stopDuplicate=registerProvider({matches:id=>id==='mock',members:()=>[descriptor],send(){assert.fail('must not send')}})
  t.after(stopDuplicate)
  await assert.rejects(send('duplicate'),/目录冲突/)
  stopDuplicate();stop()
  await assert.rejects(send('removed'),/未知成员/)
})

test('Dot 仍要求正常结束及匹配首行回执',async()=>{
  const receipts=[]
  const run=(matches,kind)=>deliver({get:()=>({async *stream({provider,model,messages}){
    assert.equal(provider,'gpt-dot');assert.equal(model,'dot-03')
    const nonce=messages[0].content[0].text.match(/写 (.{12})，/)[1]
    yield {type:'text-delta',text:(matches?nonce:'invalid')+'\nresult'}
    yield {type:'finish',reason:{kind}}
  }})},'dot-03','fixture','unused',undefined,r=>receipts.push(r))
  assert.equal(await run(true,'stop'),'result')
  assert.equal(receipts.length,1)
  await assert.rejects(run(false,'stop'),/Dot 回执未匹配/)
  await assert.rejects(run(true,'length'),/Dot 回执未匹配/)
  assert.equal(receipts.length,1)
})

test('DuMate 使用无工具权限和同一会话回执，仅走模拟协议',async()=>{
  const sent=[],receipts=[]
  const credentials={key:'fixture',user:'fixture',route:'local',device:'fixture-00000000'}
  const responses=[{token:'fixture'},{id:'ses_fixture'},null,{result:[{info:{sessionID:'ses_other',role:'assistant',finish:'stop',time:{completed:1}}},{info:{sessionID:'ses_fixture',role:'assistant',finish:'stop',time:{completed:1}},parts:[{type:'text',text:'fixture result'}]}]}]
  const request=async(url,options)=>{
    sent.push({url,options})
    const body=responses.shift()
    return {ok:true,status:body===null?204:200,text:async()=>JSON.stringify(body)}
  }
  assert.equal(await dumate('fixture',undefined,r=>receipts.push(r),credentials,request),'fixture result')
  assert.deepEqual(receipts,['ses_fixture'])
  assert.deepEqual(JSON.parse(sent[1].options.body).permission,[{permission:'*',pattern:'*',action:'deny'}])
  assert.match(sent[2].url,/ses_fixture\/prompt_async$/)
  await assert.rejects(dumate('fixture',undefined,()=>assert.fail('invalid receipt'),credentials,async()=>({ok:true,status:200,text:async()=>'{"token":"fixture","id":"invalid"}'})),/缺会话回执/)
})

test('推荐区分文本和文件历史，但可用账号仍走权限门，文件仍限豆包',async t=>{
  const root=fixture(t)
  const tasks=[{member:'doubao',format:'csv',status:'主控已核验'},{member:'doubao',status:'已打回'},{member:'dot-03',status:'主控已核验'}]
  writeFileSync(join(root,'external.json'),JSON.stringify({scope:'mixed',selected:[],tasks}))
  let policyChecks=0
  const ctx={serial(name,_agent,id){policyChecks++;assert.equal(name,'workgroup/external-slot');assert.equal(id,'dot-03');return {reason:'缺会话授权'}}}
  const b=bridge(ctx,root,x=>x,()=>['doubao','dot-03'].map(id=>({id,status:'可用'})),()=>assert.fail('must not send'))
  const [doubao,dot]=b.view().members
  assert.match(doubao.advice,/文本.*已核验 0\/1 单.*文件.*已核验 1\/1 单/)
  assert.match(dot.advice,/适合文本.*已核验 1\/1 单.*跨账号授权.*建议不代表派遣授权/)
  const a={action:'external',employeeId:'dot-03',idempotencyKey:'fixture',requirement:'fixture'}
  await assert.rejects(b.act({...a,format:'txt',inputText:'fixture'},{agent:{id:'fixture'}}),/文件任务仅支持豆包/)
  await assert.rejects(b.act(a,{agent:{id:'fixture'}}),/缺会话授权/)
  assert.equal(policyChecks,1)
})
