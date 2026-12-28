import test from 'node:test'
import assert from 'node:assert/strict'
import {createOfficeEncounters} from '../client/wg1.js'
import {layoutEncounterBubbles} from '../client/dumate-scene/src/bubbles.mjs'

const widths=[280,320,420,720]
const group={root:'r',members:['r','m','v'].map(sid=>({sid})),tasks:[{id:'T1',state:'待验收',ownerId:'m',rework:0,title:'检查'}],chat:[]}
const sources={
  chat:['chat','say','m',''],
  submit:['progress','submit','m','已提交 T1 · 摘要：'],
  review:['system','review','v','异源复审 T1 · 摘要：'],
}
function rendered(source,body,w,brief){
  const [kind,action,sid,prefix]=sources[source]
  const update=createOfficeEncounters('r')
  update(group,0)
  const [e]=update({...group,chat:[{id:'M1',kind,action,sid,text:prefix+body,brief,at:100,to:'all',status:'shown',round:0,taskId:'T1'}]},100)
  assert.ok(e?.animate)
  const [b]=layoutEncounterBubbles([{...e,x:140,y:120}],[],720,w/720)
  assert.equal(b?.ref,'M1')
  assert.ok(b.visualLines.length<=2)
  return b.text
}
for (const [body,need] of [
  ['初检通过。复检不合格。','复检不合格'],
  ['测试通过。更正：不合格。','更正：不合格'],
  ['可以上线。请不要上线。','请不要上线'],
  ['验收通过。撤回上一条。','撤回上一条'],
])for(const source of Object.keys(sources))for(const w of widths){
  test('R3 matrix '+source+' '+w+' '+body,()=>{
    assert.ok(rendered(source,body,w,source==='chat'?undefined:body).includes(need))
  })
}

for(const source of ['submit','review']){
  test('R3 '+source+' preserves later restrictions with no brief',()=>{
    for(const w of widths)assert.equal(rendered(source,'可以上线。还未完成核对，暂缓上线。',w),'可以上线。还未完成核对，暂缓上线。')
  })
  test('R3 '+source+' prefers a final restraint over a stale brief',()=>{
    const body='可以上线。'+('材料整理并同步了各个负责人原始记录与内容索引，另附校对顺序。'.repeat(4))+'目前仍不得上线。'
    for(const w of widths){
      const text=rendered(source,body,w,'可以上线。')
      assert.match(text,/不得上线/);assert.doesNotMatch(text,/可以上线/)
    }
  })
  test('R3 '+source+' keeps business restriction, not command output failure',()=>{
    const logs='\n命令：node build/check.mjs\n测试输出：失败 1 项；不通过：命令执行超时。\n✖ 子进程退出\nstderr: Failed to load modules'
    for(const w of widths){
      const visible=rendered(source,'长名保留和换行样式已测试，320px 实机画面未验。'+logs,w,'换行样式已测试。')
      assert.match(visible,/320px.*未验/);assert.doesNotMatch(visible,/子进程|超时|失败|check\.mjs/)
    }
  })
  test('R3 '+source+' does not invent a failure from trailing tool logs',()=>{
    for(const w of widths)assert.equal(rendered(source,'静态检查完成。可以合并。\n日志：FAILED；失败 1 项。\nnode build/check.mjs',w),'静态检查完成。可以合并。')
  })
}

for(const source of ['submit','review'])test('R3 '+source+' log-only text does not claim a business failure',()=>{
  for(const w of widths)assert.doesNotMatch(rendered(source,'测试输出：返回码 1；失败 1 项。\nnode build/check.mjs',w),/失败|返回码|check\.mjs/)
})
