import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {policy,assignment} from '../lib/assignment.mjs'
test('per-job role, approved model, pinned skill and revocation',t=>{
 const p=fs.mkdtempSync(join(tmpdir(),'wg-assignment-'));process.env.DSH_HOME=p;t.after(()=>fs.rmSync(p,{recursive:true,force:true}))
 const dir=join(p,'skills','sample'),file=join(dir,'SKILL.md');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(file,'test')
 const a={aiModel:'x',role:'工程开发',skillIds:['sample'],main:true},get=(v,s,fmt='md')=>assignment(v,'doubao',{role:'资料整理'},s,fmt,x=>x)
 assert.throws(()=>get(a));const s=policy({primary:'x',models:['x'],skills:['sample']},[{id:'x'}],x=>x)
 assert.throws(()=>get({...a,aiModel:'y'},s));assert.throws(()=>get(a,s,null));assert.throws(()=>get({...a,requiredSkillIds:['sample']},s));assert.throws(()=>get(a,{...s,primary:''}))
 const j=get(a,s);j.stage(p);assert.match(j.prompt,/工程开发/);assert.equal(fs.readFileSync(join(p,'skill-sample.md'),'utf8'),'test');fs.writeFileSync(file,'changed');assert.throws(()=>get(a,s))
})
