import test from 'node:test'
import assert from 'node:assert/strict'
import {runCli} from '../lib/providers.mjs'
test('CLI exit, timeout, cancellation and recovery',async()=>{
  const run=(js,options={},ms)=>runCli(process.execPath,['-e',js],options,'资料整理',ms)
  await assert.rejects(run('process.exit(7)'),{code:7})
  await assert.rejects(run('setInterval(()=>{},1000)',{},60),{code:'ETIMEDOUT'})
  await assert.rejects(run('setInterval(()=>{},1000)',{signal:AbortSignal.timeout(60)}),{code:'ABORT_ERR'})
  assert.equal(await run('process.stdin.pipe(process.stdout)'),'资料整理')
})
