import test from 'node:test'
import assert from 'node:assert/strict'
import {modelSeats} from '../client/wg1.js'
import {brandFor,pixels} from '../client/dumate-scene/src/brand-pixels.mjs'
test('same model numbered by session; swap and blind reset',()=>{
 const p=[{id:'b'},{id:'a'}],a=new Map(p.map(({id})=>[id,{modelName:'deepseek-v4',modelTask:id}]))
 assert.deepEqual(modelSeats(p,a,false).map(x=>x.modelNumber+x.taskHint),['02b','01a'])
 a.get('a').modelName='gpt-6.2'
 assert.deepEqual(modelSeats(p,a,false).map(x=>brandFor(x.modelName)+x.modelNumber),['deepseek','openai'])
 assert.equal(modelSeats(p,a,true),p)
 assert.equal(new Set(Object.values(pixels)).size,10)
})
