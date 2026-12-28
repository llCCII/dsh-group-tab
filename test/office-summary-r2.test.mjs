import test from 'node:test'
import assert from 'node:assert/strict'
import {createOfficeEncounters} from '../client/wg1.js'
import {layoutEncounterBubbles} from '../client/dumate-scene/src/bubbles.mjs'

const widths=[280,320,420,720]
function exhibit(text,brief){
  const show=createOfficeEncounters('r')
  const base={root:'r',members:[{sid:'r'},{sid:'m'}],tasks:[],chat:[]}
  show(base,99)
  const [e]=show({...base,chat:[{id:'M1',at:100,sid:'m',status:'shown',to:'all',kind:'chat',text,brief}]},100)
  assert.equal(e.ref,'M1')
  assert.equal(e.animate,true)
  return widths.map(width=>{
    const [bubble]=layoutEncounterBubbles([{...e,x:140,y:120}],[],720,width/720)
    assert.ok(bubble, String(width))
    assert.equal(bubble.ref,'M1')
    assert.ok(bubble.visualLines.length<=2)
    return [width,bubble.text]
  })
}
for (const [input,ending] of [
  ['初检通过。复检不合格。','复检不合格'],
  ['测试通过。更正：不合格。','更正：不合格'],
  ['可以上线。请不要上线。','请不要上线'],
  ['验收通过。撤回上一条。','撤回上一条'],
]) {
  test('R2 renders correction at each width: '+input,()=>{
    for(const [width,text] of exhibit(input)){
      assert.ok(text.includes(ending),JSON.stringify({width,text}))
      assert.equal(text,input)
    }
  })
}
test('R2 two ordinary affirmative sentences retain visible original order and punctuation',()=>{
  const original='文档整理好了！摘要已发。'
  for(const [w,t] of exhibit(original))assert.equal(t,original,String(w))
  for(const [w,t] of exhibit('测试通过。'))assert.equal(t,'测试通过。',String(w))
})
test('R2 long message prefers final operational restriction over stale brief and technical noise',()=>{
  const body='可以上线。'+('说明材料都按部门顺序整理以后来核对清单的补充材料。'.repeat(5))+'复测结论参见 build/check.mjs。以最后一次核对为准：暂停上线。'
  for(const [w,t] of exhibit(body,'可以上线。')){
    assert.match(t,/暂停上线/,String(w))
    assert.doesNotMatch(t,/可以上线|check\.mjs/,String(w))
  }
})
test('R2 if the decisive wording cannot be safely extracted or fit, navigate rather than claim success',()=>{
  for(const body of [
    '初检通过。更正：最终结果见 build/check.mjs。',
    '可以上线。'+('请在正式窗口里保留每一个流程相关岗位负责人逐个签字确认否则不可上线'.repeat(6))+'。',
    '验收通过。'+('记录内容和附件正在按公开版本的核对顺序集中整理文号列表。'.repeat(6)),
  ])for(const [w,t] of exhibit(body,'验收通过。'))assert.equal(t,'查看原文',JSON.stringify({w,t}))
})
test('R2 contrast can revise a positive statement even without an explicit negative term',()=>{
  const body='上线时间是四点。'+('为了让大家清楚整体安排，准备材料的顺序仍按上周会签先后的安排执行。'.repeat(4))+'但最终时间是六点。'
  for(const [w,t] of exhibit(body,'上线时间是四点。')){
    assert.match(t,/六点/,String(w));assert.doesNotMatch(t,/四点/)
  }
})
