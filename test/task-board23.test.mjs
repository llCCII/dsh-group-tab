import {test} from 'node:test'
import assert from 'node:assert/strict'
import {TaskBoard,boardRows} from '../client/task-board.js'
import {workBrief} from '../client/brief.js'
const tasks=['已交付','已取消','执行中','待验收','已验收','暂停'].map((state,i)=>({id:'T'+(i+1),state,ownerId:'w',title:'[WG-abcd] 任务'+i,updatedAt:i}))
test('whiteboard: latest revision, action before archive, group and blind isolation',()=>{
 const crew={root:'a',tasks:[...tasks,{...tasks[0],state:'执行中',rework:1},{id:'x',groupId:'b'},{id:'y',root:'b'}]}
 assert.deepEqual(boardRows(crew,'a').map(t=>t.id),['T5','T4','T1','T3','T6','T2'])
 assert.equal(tasks[0].state,'已交付')
 assert.deepEqual(boardRows(crew,'b'),[]);assert.deepEqual(boardRows({...crew,blind:true},'a'),[])
})
test('board filter, delivery count excludes canceled, empty group resets',()=>{
 let filter=-1,buttons=[]
 const R={useState:()=>[filter,x=>filter=x],useEffect:f=>f(),createElement(tag,p,...kids){if(tag==='button')buttons.push(p);return kids.flat().join(' ')}}
 const render=tasks=>TaskBoard({R,crew:{tasks},sid:'a',brief:workBrief,name:()=> '执行者'})
 const all=render(tasks);assert.match(all,/已交付 1 \/ 6/);assert.match(all,/已验收 · 待交付/)
 buttons[1].onClick();assert.doesNotMatch(render(tasks),/任务0/);assert.match(render([]),/暂无任务单/);assert.equal(filter,-1)
  assert.match(render([{...tasks[2],checkpoint:'摘要：已整理资料\nnode test.js'}]),/进展：已整理资料/)
 const recap=render([{...tasks[2],blocked:true,progress:'缺数据',submission:'旧结果',rework:1},{...tasks[3],submission:'已整理',independent:true},tasks[4],tasks[0]])
 assert.match(recap,/卡点：缺数据.*下一步：主控核实卡点.*下一步：主控交付.*结果：已整理.*下一步：异源复审.*查看其余 1 项/)
 assert.doesNotMatch(recap,/旧结果/)
 assert.doesNotMatch(render([{...tasks[3],checkpoint:'验收：必须完成'}]),/进展：验收/)
})
