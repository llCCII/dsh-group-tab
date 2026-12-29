import test from 'node:test'
import assert from 'node:assert/strict'
import {wgOfficeLifecycle} from '../index.js'
import {projector} from '../client/wg1.js'
import * as core from '../client/ds-core/index.mjs'

function office(){
  const root='self', project=projector(root,core), events=[]
  let rev=0
  return (now,kind,live=false,state='已交付')=>{
    if(kind)events.push({sessionId:root,type:kind==='start'?'turn/start':'turn/end',time:now,data:{reason:{kind}}})
    const member={sid:root,name:'主控',live,...JSON.parse(JSON.stringify(wgOfficeLifecycle(root,events)))}
    const ticket={root,id:'old',ownerId:root,state,updatedAt:1000,title:'旧任务'}
    return project({root,rev:++rev,chat:[],tasks:[ticket],members:[member]},now).members[0]
  }
}

test('aborted turn invalidates old delivery until a fresh success starts a new two-minute wait',()=>{
  const at=office()
  at(1000,'completed')
  assert.equal(at(120000).state,'idle')
  assert.equal(at(121000).state,'resting')
  assert.equal(at(122000,'start',true).state,'working')
  const stopped=at(123000,'aborted')
  assert.equal(stopped.state,'idle')
  assert.equal(stopped.teaAt,null)
  assert.equal(at(300000).state,'idle')
  at(301000,'start',true)
  assert.equal(at(302000,'completed').teaAt,422000)
  assert.equal(at(421999).state,'idle')
  assert.equal(at(422000).state,'resting')
})

test('ticket fallback survives missing turn history but not an unfinished turn or open task',()=>{
  const at=office()
  assert.equal(at(121000).state,'resting')
  assert.equal(at(122000,'start',false).state,'idle')
  assert.equal(at(123000).teaAt,null)
  assert.notEqual(office()(200000,null,false,'执行中').state,'resting')
})
