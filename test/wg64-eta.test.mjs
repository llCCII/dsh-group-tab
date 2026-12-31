import test from 'node:test'
import assert from 'node:assert/strict'
import {submissionEta,boardRows} from '../client/task-board.js'

test('提交估时只采用本群同路由同类、已验收且无重做的有效样本',()=>{
  const min=60000,now=100*min
  const current={id:'T9',kind:'开发',route:'sample/model',began:now-min,state:'执行中'}
  const history=[4,6,8,10,12].map((n,i)=>({...current,id:'T'+i,state:'已交付',began:min,submittedAt:(1+n)*min}))
  assert.equal(submissionEta(current,history,now),'预计距提交约 3–9 分钟 · 本群同类同模型 5 单')
  assert.match(submissionEta(current,history,now+13*min),/已超过历史/)
  for(const change of [{route:'other'},{kind:'论文'},{evidenceType:'paper'},{rework:1},{attempts:1},{dependsOn:['T1']},{blocked:true},{began:NaN}]){
    assert.equal(submissionEta({...current,...change},history,now),'')
  }
  const tasks=history.map((x,i)=>i<2?x:{...x,root:'another'})
  assert.equal(submissionEta(current,boardRows({tasks},'room'),now),'')
  assert.equal(submissionEta(current,boardRows({tasks:history,blind:true},'room'),now),'')
  assert.equal(submissionEta(current,history.map(x=>({...x,state:'待验收'})),now),'')
})
