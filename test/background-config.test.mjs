import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {detect,resolveLaunch} from '../lib/headless.mjs'
import {dumateStatus} from '../lib/providers.mjs'
test('DuMate diagnostics expose field names only',()=>{
 const env={DUMATE_API_KEY:'secret-marker',DUMATE_USER_ID:'user',DUMATE_ROUTE:'r-1',DUMATE_DEVICE_ID:'1234567890abcdef'}
 assert.deepEqual(dumateStatus(env),{ready:true,missing:[],invalid:[]})
 assert.equal(dumateStatus({}).missing.length,4)
 assert.deepEqual(dumateStatus({...env,DUMATE_API_KEY:'secret-marker\n',DUMATE_ROUTE:'../',DUMATE_DEVICE_ID:' '}),{ready:false,missing:['DUMATE_DEVICE_ID'],invalid:['DUMATE_API_KEY','DUMATE_ROUTE']})
})
test('TRAE explicit path wins over PATH; no fallback on invalid config',t=>{
 const dir=mkdtempSync(join(tmpdir(),'wg cli ')),old=process.env.PATH,prev=process.env.WORKGROUP_TRAECLI_EXE
 t.after(()=>{process.env.PATH=old;if(prev===undefined)delete process.env.WORKGROUP_TRAECLI_EXE;else process.env.WORKGROUP_TRAECLI_EXE=prev;rmSync(dir,{recursive:true,force:true})})
 const exe=join(dir,process.platform==='win32'?'traecli.exe':'traecli');writeFileSync(exe,'fixture',{mode:0o700})
 process.env.PATH='';process.env.WORKGROUP_TRAECLI_EXE=exe
 const p=detect().find(x=>x.cmd==='traecli');assert.deepEqual(resolveLaunch(p.id,p.pin),{exe:realpathSync(exe),args:['acp','serve']})
 process.env.PATH=dir;process.env.WORKGROUP_TRAECLI_EXE='relative';assert.throws(()=>resolveLaunch(p.id,p.pin),/重新确认/)
})
