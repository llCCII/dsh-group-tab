import test from 'node:test'
import assert from 'node:assert/strict'
import {recentArtifacts} from '../artifacts.mjs'

test('后加入的成员不被前两人挤掉，余位按时间补齐',()=>{
  const many=Array.from({length:80},(_,i)=>({sid:i%2?'A':'B',at:100-i}))
  const last={sid:'C',at:1}, newest={sid:'D',at:150}
  const src=[...many,last,newest]
  const out=recentArtifacts(src)
  assert.deepEqual(out,[newest,...many.slice(0,58),last])
  assert.equal(src[0],many[0]);assert.equal(out.at(-1),last)
})
test('成员超过容量时按最新记录取舍；空集、同毫秒稳定',()=>{
  const files=Array.from({length:61},(_,i)=>({sid:String(i),at:i===60?2:1}))
  assert.deepEqual(recentArtifacts(files),[files[60],...files.slice(0,59)])
  assert.deepEqual(recentArtifacts([]),[])
  assert.deepEqual(recentArtifacts(files,0),[])
})
