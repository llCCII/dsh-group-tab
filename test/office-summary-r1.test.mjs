import test from 'node:test'
import assert from 'node:assert/strict'
import {createOfficeEncounters} from '../client/wg1.js'

const root='r', members=[{sid:root},{sid:'w'}], task={id:'T9',title:'成果页检查',state:'待验收',rework:0,ownerId:'w'}
const project=(text,brief,work=false)=>{
  const update=createOfficeEncounters(root), s={root,members,chat:[],tasks:work?[task]:[]}
  update(s,100)
  const row={id:'m',at:110,sid:'w',kind:work?'progress':'chat',action:work?'submit':undefined,
    taskId:work?'T9':undefined,to:'all',status:'shown',text,brief}
  const out=update({...s,chat:[row]},110)
  assert.equal(out.length,1)
  return out[0]
}
const original='results23 与 pre23 仅差 client/room-shell.js 和 test/results23.test.mjs。长名保留和换行样式已测试，320px 实机画面未验。下一步：①补可见原消息来源（当前 artifacts.mjs:346-354 缺消息号）。②缓解成员顺序导致的截断（index.js:'

test('R1-01 questions remain questions in the primary and narrowed copy',()=>{
  for(const q of ['测试通过？','原图找到了吗？','测试通过?']){
    const {text,alternatives}=project(q)
    assert.match(text,/[？?]$/)
    assert.doesNotMatch(text,/[？?]。$/)
    for(const line of alternatives||[])assert.doesNotMatch(line,/测试通过。|原图找到了吗。/)
  }
})
test('R1-01 compound question is not a positive conclusion; keep denial and request intact',()=>{
  const q=project('测试通过？还没拿到报告。')
  for(const copy of [q.text,...(q.alternatives||[])]){assert.doesNotMatch(copy,/测试通过。/);assert.match(copy,/还没拿到报告/)}
  const response=project('复审未通过，请补测。')
  assert.equal(response.text,'复审未通过，请补测。')
})
test('R1-02 verbatim long report, with no brief and long brief, retains results and real-screen limitation',()=>{
  for(const brief of [undefined,original]){
    const {text,alternatives}=project(original,brief,true)
    assert.match(text,/长名.*换行.*已(?:测|测试)/)
    assert.match(text,/320px 实机(?:画面)?未验/)
    assert.doesNotMatch(text,/\.mjs|下一步|消息号|\.js/)
    assert.ok(alternatives.some(x=>/^320px 实机(?:画面)?未验。$/.test(x)))
  }
})
test('R1-02 very long successful clause still offers a complete narrow limitation',()=>{
  const {text,alternatives}=project('已完成成果页消息来源标注和全部长名称换行检查，真机尚未验。',undefined,true)
  assert.match(text,/真机尚未验/)
  assert.ok(alternatives.some(x=>/^真机(?:尚)?未验。$/.test(x)))
})
