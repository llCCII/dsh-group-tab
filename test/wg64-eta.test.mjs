import test from 'node:test'
import assert from 'node:assert/strict'
import {submissionEta,boardRows,roleHistory,repeatedReturns,experienceHistory} from '../client/task-board.js'

test('采用后结果按来源区分，排除未声明、跨群、盲审和接手前退回',()=>{
  const ref={id:'m',source:'profile',reason:'任务匹配'}
  const t={id:'T1',ownerId:'a',state:'已交付',experienceRefs:[ref,{id:'other',source:'scope'}],lastReturn:{ownerId:'a',declared:[ref]}}
  const tasks=[t,t,{...t,id:'T2',root:'elsewhere'},{...t,id:'T3',ownerId:'b',state:'待验收',experienceRefs:[{...ref,source:'scope'}]}]
  assert.deepEqual(experienceHistory({tasks},'room'),[['通用 · m',1,1,0],['本范围 · m',0,0,1]])
  assert.deepEqual(experienceHistory({tasks,blind:true},'room'),[])
})

test('重复退回按本群同岗位独立工单统计，排除接手前记录和盲审',()=>{
  const t={id:'T1',kind:'开发',owner:'工程师',employeeId:'role',ownerId:'a',state:'已交付',lastReturn:{ownerId:'a',action:'reject',text:'缺少 回归'}}
  const tasks=[t,t,{...t,id:'T2',state:'执行中',ownerId:'b',lastReturn:{ownerId:'b',action:'rework',text:' 缺少\n回归 '}},
    {...t,id:'T3',root:'other'},{...t,id:'T4',ownerId:'c'},{...t,id:'T5',employeeId:'other'},{...t,id:'T6',kind:'调研'}]
  assert.deepEqual(repeatedReturns({tasks},'room'),[['工程师 · 开发','缺少 回归','T1、T2','1/2']])
  assert.deepEqual(repeatedReturns({tasks,blind:true},'room'),[])
  assert.deepEqual(repeatedReturns({tasks:[t,t]},'room'),[])
})

test('同岗位不同实例按验收统计，不把加载、未验收或其他群算作采用',()=>{
  const t={state:'已交付',kind:'开发',owner:'工程师',ownerId:'a',employeeId:'role',rework:0,loaded:['x','y'],used:['x','x','z']}
  const tasks=[t,{...t,ownerId:'b',rework:1,state:'已验收'},{...t,state:'待验收'},{...t,root:'other'}].map((x,i)=>({...x,id:'T'+i}))
  assert.deepEqual(roleHistory({tasks},'room'),[['工程师','开发','1/2','x ×2']])
  assert.deepEqual(roleHistory({tasks,blind:true},'room'),[])
})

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
