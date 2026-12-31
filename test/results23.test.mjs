import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import * as artifactPanel from '../client/artifact-panel.js'
import * as timelineKit from '../client/timeline.js'

const shell=readFileSync(new URL('../client/room-shell.js',import.meta.url),'utf8')
const index=runInNewContext(shell.slice(shell.indexOf('  function artifactMessageRef('),shell.indexOf('  function ResultsPanel('))+'\nresultIndex',{timelineKit,wgr3:{artifactPanel}})
const shown=Object.freeze({groupId:'g',name:'Review.pdf',path:'a/Review.pdf',type:'present',authorName:'林老师',version:'1700-99',task:{id:'T8',title:'质量核查'},messageId:'M41'})
const link=Object.freeze({name:'Review.pdf',path:'b/Review.pdf',type:'link',version:'1699-77',stale:true})

test('盲审不读文件；异群记录不参与统计、搜索或来源筛选',()=>{
  assert.equal(index(null,'g',true,'','all').counts.all,0)
  const files=[shown,{...link,groupId:'x'},{...link,targetGroupId:'x'}]
  const result=index(files,'g',false,'1699','link')
  assert.deepEqual({...result.counts},{all:1,present:1,link:0})
  assert.equal(result.rows.length,0)
})
test('同名异路径各自保留原件；过期标志、版本和来源均不重写',()=>{
  const files=Object.freeze([shown,link,{name:'无来源',version:0}])
  const {counts,rows}=index(files,'g',false,'','all')
  assert.deepEqual({...counts},{all:3,present:1,link:1})
  assert.notEqual(rows[0].key,rows[1].key)
  assert.equal(rows[0].origin,'已展示')
  assert.equal(rows[1].origin,'消息链接')
  assert.equal(rows[2].origin,'来源未记录')
  assert.equal(rows[2].version,'0')
  assert.equal(index(files,'g',false,'review','link').rows[0].file,link)
  assert.equal(index(files,'g',false,'b/','present').rows.length,0)
})
test('跨字段组合搜索不区分大小写，空词与无匹配可区分',()=>{
  const files=[shown,link]
  const query='  REVIEW.pdf 林老师  1700 t8 核查 M41 '
  assert.equal(index(files,'g',false,query,'').rows[0].file,shown)
  assert.equal(index(files,'g',false,'   ','').rows.length,2)
  assert.equal(index(files,'g',false,'[.*]','').rows.length,0)
  assert.equal(index(files,'g',false,'1700 1699','').rows.length,0)
})
test('长名和路径完整保留；旧提交不是可独立预览的当前版本',()=>{
  const name='LongName'.repeat(70)+'完稿.pdf'
  const file=artifactPanel.withTrace({path:'output\\'+name,version:'new'}, {artifacts:[{path:'output/'+name,version:'old'}]},()=> '主控')
  const row=index([file],'g',false,'完稿.pdf','').rows[0]
  assert.equal(row.name,name)
  assert.equal(row.path,file.path)
  assert.deepEqual(row.file.revisions,['old'])
  assert.equal(index([file],'g',false,'old','').rows.length,0)
})
test('同路径只比较本群连续版本，大小相同不推断内容相同，缺摘要不猜测',()=>{
  const file={path:'report',groupId:'g',taskId:'T1'}
  const row={path:'report',version:'v1',revision:1,size:10,digest:'a'.repeat(64)}
  const current={...row,version:'v2',revision:2,digest:'b'.repeat(64)}
  const trace=(artifacts,blind=false)=>artifactPanel.withTrace(file,{root:'g',blind,artifacts,tasks:[{id:'T1',root:'other',review:'private'}]},()=> '主控')
  const shown=trace([current,{...row,root:'other',version:'private'},row])
  assert.equal(shown.revisionChange,'changed');assert.equal(trace([current,row],true).revisionChange,'none')
  assert.equal(trace([{...current,digest:null},row]).revisionChange,'unverified')
  assert.deepEqual(shown.revisions,['v2 · 相比 v1：内容不同，大小变化 0 B','v1']);assert.equal(shown.audit,'')
  assert.match(trace([{...current,digest:null,size:14},row]).revisions[0],/内容未核对，大小变化 \+4 B/)
  assert.equal(trace([{...current,revision:3},row]).revisions[0],'v2')
  assert.deepEqual(trace([current,row],true).revisions,[])
})
test('图表按可见记录筛选、取消和定位，不把新版推断成定稿',()=>{
  let cursor=0
  const slots=[],R={Fragment:'fragment',useState(v){const k=cursor++;if(!(k in slots))slots[k]=v;return [slots[k],x=>slots[k]=x]}}
  const h=(type,p,...children)=>({type,p,children})
  const Panel=runInNewContext(shell.slice(shell.indexOf('  function artifactMessageRef('),shell.indexOf('  const roomStyle='))+'\nResultsPanel',{R,h,timelineKit,wgr3:{artifactPanel},ArtifactPanel:'file'})
  const sample={...shown,stage:'final',revisions:['v2','v1']}
  const render=(blind=false)=>{cursor=0;return Panel({blind,groupId:'g',files:[sample,link,{name:'private.png',groupId:'x'}]})}
  const nodes=x=>x?.type?[x,...x.children.flatMap(nodes)]:[]
  const chart=label=>nodes(render()).find(n=>n.p?.['aria-label']===label)
  assert.ok(chart('文件类型 · 文档 2 条'));assert.ok(chart('交付阶段 · 未标注 1 条'));assert.ok(chart('同路径最近两次提交 · 未核对 1 条'))
  assert.doesNotMatch(JSON.stringify(render(true)),/成果概览|Review|private/)
  const final='交付阶段 · 定稿 1 条'
  chart(final).p.onClick();assert.equal(chart(final).p['aria-pressed'],true)
  const matches=nodes(render()).filter(n=>n.type==='button'&&n.children[0]?.type==='strong')
  assert.equal(matches.length,1);matches[0].p.onClick()
  assert.equal(nodes(render()).filter(n=>n.type==='file').at(-1).p.files[0],sample)
  nodes(render()).find(n=>n.type==='button'&&String(n.children[0]).startsWith('‹ 返回')).p.onClick()
  chart(final).p.onClick();assert.equal(chart(final).p['aria-pressed'],false)
})
test('表格预览：零轴、正负数、百分数、引号转义及不完整数据降级',()=>{
  const parse=text=>artifactPanel.previewSeries('比较.csv',text)
  const [profit,rate]=parse('\uFEFF项目,利润,占比,编号\r\n"南,区",-5,20%,01\r\n"北""区",15,80%,02')
  assert.equal(profit.zero,25);assert.equal(profit.points[0].name,'南,区');assert.equal(profit.points[1].name,'北"区')
  assert.equal(profit.points[0].start,0);assert.equal(profit.points[1].width,75);assert.equal(rate.points[0].text,'20%')
  assert.equal(artifactPanel.previewSeries('a.tsv','组\t分数\na\t0\nb\t0')[0].points[1].width,0)
  for(const text of ['a,值\nx,1\ny,2…','a,值\nx,1\ny,2%','a,值\nx,1\ny,','a,值\nx,1\n"y,2','a,值\nx,=2\ny,3','a,值\nx,1\ny,2,3'])assert.deepEqual(parse(text),[])
  assert.deepEqual(artifactPanel.previewSeries('a.md','a,b\nx,1\ny,2'),[])
  assert.deepEqual(parse('一,10\n二,20\n三,30'),[])
})
test('实际成果预览：点击后才绘图，保留原文，版本改变立即撤图',()=>{
  const slots=[],text='方案,得分\n甲,25\n乙,50'
  let cursor=0,calls=0
  const R={createElement:(type,p,...children)=>({type,p,children:children.flat()}),useEffect(){},useRef(v){return R.useState({current:v})[0]},useState(v){const k=cursor++;if(!(k in slots))slots[k]=v;return [slots[k],x=>slots[k]=typeof x==='function'?x(slots[k]):x]}}
  const Panel=artifactPanel.createArtifactPanel(R)
  const nodes=x=>Array.isArray(x)?x.flatMap(nodes):x?.type?[x,...x.children.flatMap(nodes)]:[]
  const render=(version='1')=>{cursor=0;return nodes(Panel({groupId:'g',files:[{name:'分数.csv',path:'分数.csv',version,type:'present'}],onPreview(){calls++;return {text}}}))}
  const before=render();assert.equal(calls,0);before.find(x=>x.p?.['data-action']==='preview').p.onClick()
  const after=render();assert.equal(calls,1);assert.equal(after.filter(x=>x.type==='figure').length,1)
  assert.equal(after.find(x=>x.p?.['data-preview-text']).children[0],text)
  assert.equal(render('2').some(x=>x.type==='figure'),false)
})
test('成果视图契约：复用原回调和原文件，检索不触发自动预览，窄栏保留换行',()=>{
  const view=shell.slice(shell.indexOf('  function ResultsPanel('),shell.indexOf('  const roomStyle='))
  assert.match(view,/hidden:active\},h\(ArtifactPanel,props\)/)
  assert.match(view,/h\(ArtifactPanel,\{\.\.\.props,key:hit.key,files:\[hit.file\],previewId:null\}\)/)
  assert.doesNotMatch(view,/\b(?:fetch|post|onOpenFile|onOpenFolder|innerHTML)\b/)
  assert.match(view,/overflowWrap:'anywhere'/)
  assert.match(view,/whiteSpace:'normal'/)
  assert.doesNotMatch(view,/#[\da-f]{3,8}\b|textOverflow:'ellipsis'/i)
  assert.match(shell,/h\(ResultsPanel,\{key:sid\+':artifacts',groupId:sid,files,previewId,blind:!!pro\?\.blind/)
})
