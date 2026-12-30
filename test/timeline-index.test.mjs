import test from 'node:test'
import assert from 'node:assert/strict'
import {buildTimelineModel} from '../client/timeline.js'

test('历程保留版本顺序、消息补建的工单及无归属成果，排除外群',()=>{
  const model=buildTimelineModel({groupId:'a',tasks:[{id:'1'}],messages:[{taskId:'T2',id:'m'}],artifacts:[
    {taskId:1,name:'报告',version:'1'},{task:'T2',name:'原稿'},{name:'未归类'},
    {taskId:'1',name:'报告',version:'2'},{taskId:'1',name:'外群',groupId:'b'},{taskId:'T3',name:'旧档'}
  ]})
  assert.deepEqual(model.tasks.map(t=>t.artifacts.map(a=>a.name+(a.version||''))),[['报告1','报告2'],['原稿']])
  assert.deepEqual(model.looseArtifacts.map(a=>a.name),['未归类','旧档'])
})

test('历程按成果数线性读取归属，不为每张工单重复扫描',()=>{
  let reads=0
  const tasks=Array.from({length:500},(_,i)=>({id:'T'+i}))
  const artifacts=Array.from({length:1000},(_,i)=>({name:'a'+i,get taskId(){reads++;return 'T'+(i%500)}}))
  const model=buildTimelineModel({tasks,artifacts})
  assert.equal(reads,1000)
  assert.ok(model.tasks.every(t=>t.artifacts.length===2))
})
