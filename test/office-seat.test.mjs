import test from 'node:test'
import assert from 'node:assert/strict'
import {officeSeats} from '../client/wg1.js'
test('选人从左入座，绑定及领票不换位，休息后优先填空位',()=>{
  const seats=new Map(),activity=new Map([['a',{employeeId:'dsh-default-05'}],['bound',{employeeId:'dsh-default-05'}]])
  const show=(...rows)=>officeSeats(rows,activity,'lead',seats).map(m=>[m.id,m.seat])
  const a={id:'a',seat:5},b={id:'b',seat:1},c={id:'c',seat:3}
  assert.deepEqual(show(a,b,c),[['a',1],['b',2],['c',3]])
  const claimed={id:'bound',seat:5,state:'working'}
  assert.deepEqual(show(c,claimed,b),[['c',3],['bound',1],['b',2]])
  assert.deepEqual(show(c,claimed,{...b,state:'resting'},{id:'d'}),[['c',3],['bound',1],['d',2]])
})
