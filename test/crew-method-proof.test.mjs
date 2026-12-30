import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {installCrew} from '../lib/crew/crew-host.mjs'

test('跨插件只证明同群、本工作项已异源复审并由主控验收，不返回项目内容',t=>{
 const dir=mkdtempSync(join(tmpdir(),'crew-accepted-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const root='test-root',child='test-worker',tag='WG-0123456789abcdef'
 const lead={id:root,session:{id:root,header:{cwd:dir}}}
 const agents=new Map([[root,lead]])
 const next={id:'T1',ownerId:child,title:'['+tag+'] fixture',state:'已交付',vendor:'source-a',
  reviewBy:{sid:'reviewer-1',vendor:'source-b'},reviewProof:'synthetic review',acceptProof:'synthetic accept',reviewedAt:5,acceptedAt:6}
 const fallback={...next,id:'T2',reviewBy:null,state:'待验收',acceptProof:null}
 const store=join(dir,createHash('sha256').update('root:'+root).digest('hex')+'.json')
 writeFileSync(store,JSON.stringify({tasks:[next,fallback],members:[],chat:[],clientIds:[]}))
 const crew=installCrew({get:k=>k==='agents'?agents:null,subagents:{rootOf:()=>lead},on(){},effect(){}},dir)
 const result=crew.verifiedAcceptance(lead,'T1',child,tag)
 assert.match(result.eventId,/^accept-[a-f0-9]{32}$/)
 assert.deepEqual(Object.keys(result),['eventId'])
 assert.equal(crew.verifiedAcceptance(lead,'T2',child,tag),null)
})
