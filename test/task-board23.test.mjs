import {test} from 'node:test'
import assert from 'node:assert/strict'
import {TaskBoard,boardRows,pendingCount} from '../client/task-board.js'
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
 const R={useState:v=>v===-1?[filter,x=>filter=x]:[v,()=>{}],useEffect:f=>f(),createElement(tag,p,...kids){if(tag==='button')buttons.push(p);return kids.flat().join(' ')}}
 const render=tasks=>TaskBoard({R,crew:{tasks},sid:'a',brief:workBrief,name:()=> '执行者'})
 const all=render(tasks);assert.match(all,/已交付 1 \/ 6/);assert.match(all,/已验收 · 待交付/)
 buttons[1].onClick();assert.doesNotMatch(render(tasks),/任务0/);assert.match(render([]),/暂无任务单/);assert.equal(filter,-1)
  assert.match(render([{...tasks[2],checkpoint:'摘要：已整理资料\nnode test.js'}]),/进展：已整理资料/)
 const recap=render([{...tasks[2],blocked:true,progress:'缺数据',submission:'旧结果',rework:1},{...tasks[3],submission:'已整理',independent:true},tasks[4],tasks[0]])
  assert.match(recap,/阻塞.*进展：缺数据.*下一步：主控核实卡点.*下一步：主控交付.*待复审.*结果：已整理.*下一步：异源复审.*查看其余 1 项/)
  assert.doesNotMatch(recap,/卡点：缺数据/)
  assert.match(render([{...tasks[2],blocked:'缺附件',progress:'已整理'}]),/阻塞.*卡点：缺附件/)
 assert.doesNotMatch(recap,/旧结果/)
 assert.doesNotMatch(render([{...tasks[3],checkpoint:'验收：必须完成'}]),/进展：验收/)
})
test('recap badge uses same scoped pending set after rework, delivery and switching',()=>{
 const crew={root:'a',tasks:[...tasks,{...tasks[2],blocked:true},{id:'old',root:'b',state:'阻塞'}]}
 assert.equal(pendingCount(crew,'a'),3)
 assert.equal(pendingCount(crew,'b'),0)
 assert.equal(pendingCount({...crew,blind:true},'a'),0)
 crew.tasks.push({...tasks[2],state:'已交付'})
 assert.equal(pendingCount(crew,'a'),2)
})
test('large board mounts only requested rows; scoped search reaches last card and resets limit',()=>{
 const state=[],buttons=new Map(),crew={root:'a',tasks:Array.from({length:500},(_,i)=>({id:'T'+i,title:'校对'+i,state:'已交付',ownerId:'m'}))}
 crew.tasks.push({id:'T4990',root:'b',title:'外群'})
 let index,input,cards
 const R={useState(v){const i=index++;return [state[i]??v,x=>state[i]=x]},useEffect:f=>f(),createElement(tag,p,...kids){
   if(tag==='input')input=p
   if(tag==='button')buttons.set(kids[0],p.onClick)
   if(tag==='strong')cards++
   return kids.flat().join(' ')
 }}
 function render(){index=0;cards=-1;buttons.clear();return TaskBoard({R,crew,sid:'a',name:()=> '小王'})}
 assert.doesNotMatch(render(),/校对499/);assert.equal(cards,3)
 buttons.get('再看 20 项（余 497 项）')();render();assert.equal(cards,23)
 input.onChange({target:{value:'t499 小王'}});assert.match(render(),/匹配 1 项.*校对499/);assert.equal(cards,1)
 input.onChange({target:{value:'外群'}});assert.match(render(),/没有匹配任务/);assert.equal(cards,0)
 input.onChange({target:{value:''}});render();assert.equal(cards,3)
})
test('explicit block events follow the current owner and ticket, not array order or a different group',()=>{
 const ticket=Object.freeze({id:'T',state:'执行中',ownerId:'w',startedAt:20})
 const block={sid:'w',taskId:'T',kind:'block',text:'缺样本',at:25}
 const crew={root:'a',tasks:[ticket,{...ticket,id:'U'}],chat:[block]}
 assert.equal(pendingCount(crew,'a'),1)
 assert.equal(boardRows(crew,'a')[0].blocked,'缺样本')
 for(const extra of [{taskId:'U'},{taskId:null},{sid:'x'},{groupId:'b'},{at:22}]){
   crew.chat=[{...block,kind:'progress',at:30,...extra},block]
   assert.equal(pendingCount(crew,'a'),1)
 }
 crew.chat=[{...block,kind:'progress',at:30},block]
 assert.equal(pendingCount(crew,'a'),0)
 for(const extra of [{sid:'x'},{taskId:null},{root:'b'},{at:15}]){
   crew.chat=[{...block,...extra}];assert.equal(pendingCount(crew,'a'),0)
 }
 crew.chat=[block];crew.tasks=[{...ticket,state:'已交付'}];assert.equal(pendingCount(crew,'a'),0)
})
