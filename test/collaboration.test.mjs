import test from 'node:test'
import assert from 'node:assert/strict'
import {nativeLinks} from '../index.js'
import {movements} from '../client/office.js'
const run=m=>movements([m],new Set(),[],new Map(),'root')
test('仅已确认收件人参与，未投递不走动',()=>{
 const m={id:'1',sid:'agent',kind:'chat',to:'a',targets:['a','b','c']}
 for(const status of ['queued','undelivered','shown','partial'])assert.deepEqual(run({...m,status}),[])
 assert.deepEqual(run({...m,status:'partial',deliveredTo:['b']}),[['agent','b','传话']])
 assert.deepEqual(run({...m,status:'partial',deliveredTo:['a','c']}).map(x=>x[0]),['agent','a','c'])
})
test('原生跨级投递只显示收件回执，不展示私聊或失败',()=>{
 const names=new Map([['engine/helper','h']]);const call={type:'tool/call',data:{name:'send_message',callId:'12',arguments:JSON.stringify({agent:'engine/helper',message:'private'})}}
 const result={type:'tool/result',time:12,data:{message:{toolCallId:'12',content:[{type:'text',text:'message delivered to agent engine/helper'}]}}}
 const events=[call,result,result],links=nativeLinks(events,'engine',names)
 assert.equal(links.length,1);assert.equal(links[0].to,'h');assert.ok(!JSON.stringify(links).includes('private'))
 assert.deepEqual(nativeLinks(events,'engine',new Map()),[]);result.data.message.isError=true;assert.deepEqual(nativeLinks(events,'engine',names),[])
})
