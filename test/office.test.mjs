import test from 'node:test'
import assert from 'node:assert/strict'
import {movements,seat,aisle} from '../client/office.js'
const msg={sid:'A',id:'M4',kind:'chat',to:'B',status:'delivered'}
const run=(chat,seen=[],tasks=[],previous=[])=>movements(chat,new Set(seen),tasks,new Map(previous),'root')
test('单人传话按消息编号去重，失败不演，会议只点名参与人',()=>{
 assert.deepEqual(run([msg]),[['A','B','传话']]);assert.deepEqual(run([msg],['M4']),[])
 assert.deepEqual(run([{...msg,status:'undelivered'}]),[])
 assert.deepEqual(run([{...msg,targets:['B','C']}]).map(e=>e[0]),['A','B','C'])
})
test('提交、退回与交付按工单状态变化触发',()=>{
 const task=state=>run([],[],[{ownerId:'A',id:'T',state}],[['T','待验收']]);assert.deepEqual(task('待验收'),[]);assert.deepEqual(task('执行中'),[['root','A','返工']]);assert.deepEqual(task('已交付'),[['A','archive','已交付']])
 assert.deepEqual(run([],[],[{ownerId:'B',id:'T',state:'待验收'}]),[['B','root','待验收']])
})
test('跨排传递走桌间通道，直线段不穿工位',()=>{
 for(let i=0;i<12;i++)for(let j=0;j<12;j++){
  const dock=k=>[seat(k)[0],seat(k)[1]+40];let [x,y]=dock(i)
  for(const [u,v] of aisle([x,y],dock(j))){assert.ok(y===v||x===u&&x%128===0);x=u;y=v}
  assert.deepEqual([x,y],dock(j))
 }
})
import {readFileSync} from 'node:fs'
test('正式包滚轮只解除跟随，不改变比例或拦截原生滚动',()=>{
 const code=readFileSync(new URL('../client.js',import.meta.url),'utf8')
 const handler=code.match(/onWheel:([^\n]+?),onPointerDown:/)?.[1]
 assert.ok(handler);assert.doesNotMatch(handler,/\bZ\(|deltaY|preventDefault/)
 assert.match(code,/button\('\+',\(\)=>Z/);assert.doesNotMatch(code,/滚轮缩放/)
})
import {boardTasks,fixture} from '../client/office.js'
test('白板只显示进行中的工单与活动步骤，去重并忽略历史成员',()=>{
 const team=[{sid:'r',live:true,steps:{list:[{label:'校对',status:'in_progress'},{label:'旧事',status:'completed'}]}},{live:false,focus:'历史'}]
 assert.deepEqual(boardTasks(team,{tasks:[{state:'执行中',title:'校对'},{state:'已交付',title:'完成'},{state:'执行中',title:'复核'}]},'r'),['校对','复核'])
 assert.deepEqual(boardTasks([],{goal:'历史'},'r'),[])
})
test('会议桌直达会议室，白板、柜子、复审台与入口随地图正确定位',()=>{
 for(const H of [392,592])assert.deepEqual([[63,72],[192,32],[320,72],[68,H-39],[192,H-18],[18,15]].map(([x,y])=>fixture(x,y,H)),['会议室','board','成果','review','hire',''])
 const code=readFileSync(new URL('../client/office.js',import.meta.url),'utf8');assert.doesNotMatch(code,/定位成员|＋ 拉人|发起讨论|像素办公室 ·/)
})
