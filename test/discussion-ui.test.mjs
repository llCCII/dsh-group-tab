import test from 'node:test'
import assert from 'node:assert/strict'
import { wgActions } from '../client/wg1.js'
import { requestsGroupInput } from '../client/ds-core/src/chat.mjs'

const base=()=>({root:'R',inboxVersion:2,coordinatedDiscussion:true,chat:[{id:'M1',kind:'user',sid:'R'}],
  members:[{sid:'R'},{sid:'A'}],topics:[{id:'M1',summary:{actions:[{id:'A1'}]}}]})
test('显式征求多人意见是协作，单纯描述讨论和普通寒暄不是',()=>{
 assert.equal(requestsGroupInput('这页图太密，大家怎么看？'),true)
 assert.equal(requestsGroupInput('大家有什么意见？'),true)
 for(const s of ['大家好','讨论一下工作群的辩论模式，写一份MD方案','不要问大家怎么看','这句只是举例，大家怎么看？'])assert.equal(requestsGroupInput(s),false,s)
})
test('新版群聊无点名被动显示；协作只交主控；旧服务仍走旧回执',async()=>{
 let view=base()
 const seen=[]
 const onAction=wgActions('R',()=>view,{send:async d=>{seen.push(d);return {ok:true,receipt:{clientId:d.clientId,status:d.passive?'shown':'delivered'}}}})
 const send=payload=>onAction({type:'send',payload:{text:'讨论',...payload}})
 assert.equal((await send({})).ok,true)
 assert.equal((await send({coordinate:true})).ok,true)
 assert.equal((await send({mentionIds:['A']})).ok,true)
 assert.deepEqual(seen.map(d=>[d.to,d.thread,d.passive||false,d.coordinate||false]),[
   ['all',false,true,false],['R',false,false,true],['A',true,false,false]])
 view={...view,coordinatedDiscussion:false}
 assert.equal((await send({})).ok,true)
 assert.equal(seen.at(-1).passive,undefined)
})
test('转任务只定位当前可见话题中的行动项',async()=>{
 let view=base()
 const seen=[]
 const onAction=wgActions('R',()=>view,{discussionTask:(...args)=>{seen.push(args);return {ok:true}}})
 assert.equal((await onAction({type:'discussionTask',id:'M1',payload:{actionItemId:'A1'}})).ok,true)
 assert.deepEqual(seen,[['M1','A1']])
})
