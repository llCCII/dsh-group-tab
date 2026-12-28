import test from 'node:test'
import assert from 'node:assert/strict'
import {projector,wgActions} from '../client/wg1.js'
import * as core from '../client/ds-core/index.mjs'

const root='R',members=[{sid:root,name:'主控'},{sid:'worker',name:'秃头哥'},{sid:'s3',name:'审稿哥'}]
const row=(id,kind,text,extra={})=>({id:'M'+id,kind,text,at:100+id,sid:'worker',name:'秃头哥',taskId:'T17',to:'all',...extra})
const ticket=(extra={})=>({id:'T17',title:'[WG-0123456789abcdef] 验证连续派单',ownerId:'worker',owner:'秃头哥',state:'执行中',...extra})
const snapshot=(chat,extra={})=>({root,chat,rev:1,members,tasks:[ticket()],...extra})
const project=(chat,extra)=>projector(root,core)(snapshot(chat,extra),200)
const auto=v=>v.messages.filter(m=>m.kind==='activity')
const find=(v,id)=>auto(v).find(m=>m.evidence.some(e=>e.id===id))

test('旧格式回放：算术交付不等于自动派单成功；压住领票和接单噪音，保留原始依据',()=>{
  const report=row(3,'progress','已提交 T18 · 算出 17 + 25 = 42，已交给主控核对。',{taskId:'T18'})
  const rows=[row(1,'claim','[WG-0123456789abcdef] 验证连续派单'),row(2,'chat','已接单 T17「验证连续派单」，开工后按 checkpoint 报进度',{to:root}),report,
    row(4,'done','交付 T18 · 两项检查都通过了，结果是 42。',{taskId:'T18'}),
    row(5,'block','员工已经上线，正式任务还没发出去。',{to:root}),row(6,'progress','记录断点 T17 · 已修正对时间提示的误判，下一步要让同一员工连续接两单。')]
  const update=projector(root,core),s=snapshot(rows,{tasks:[ticket(),ticket({id:'T18',title:'核对算术结果',state:'已交付'})]})
  const v=update(s,200)
  assert.deepEqual(find(v,'M1').evidence.map(e=>e.id),['M1','M2'])
  assert.match(find(v,'M3').text,/17 \+ 25 = 42/)
  assert.match(find(v,'M4').text,/已交付/)
  assert.equal(v.highlights[0].category,'block')
  assert.match(v.highlights[0].text,/正式任务还没发出去/)
  assert.equal(find(v,'M5').resolved,undefined)
  assert.match(find(v,'M6').text,/连续接两单/)
  assert.doesNotMatch(auto(v).map(x=>x.text).join('\n'),/WG-|\bT\d+\b|checkpoint|整票/)
  const replay=update({...s,replay:true,chat:[...rows,report]},201)
  assert.deepEqual(replay.messages,v.messages)
  assert.equal(replay.effects.length,0)
  assert.equal(v.unread,0)
})

test('同名任务、不同责任人和轮次分开；新复审、退回、提交和验收均只显示一次',()=>{
  const rows=[row(1,'claim','验证连续派单',{round:0}),row(2,'progress','记录断点 T17 · 已完成第一项读数。',{round:0}),
    row(3,'claim','验证连续派单',{taskId:'T19',round:0}),row(4,'progress','已提交 T17 · 已完成两份汇报。',{round:0,action:'submit'}),
    row(5,'system','异源复审 T17 · 核对原图是否完整。',{round:0,action:'review',sid:'s3',name:'审稿哥'})]
  const update=projector(root,core),other=ticket({id:'T19'}),s=snapshot(rows,{tasks:[ticket({state:'待验收',approved:true,rework:0}),other]})
  const reviewed=update(s,112)
  assert.deepEqual(find(reviewed,'M1').evidence.map(e=>e.id),['M1','M2'])
  assert.equal(find(reviewed,'M3').taskId,'T19')
  assert.equal(auto(reviewed).filter(m=>m.taskId==='T17'&&m.category==='result').length,2)
  const rework=[...rows,row(6,'system','复审退回 T17 · 第三份缺原始图。',{round:1,action:'reject',sid:'s3',name:'审稿哥'})]
  const reversed=update({...s,rev:2,chat:rework,tasks:[ticket({rework:1,review:'第三份缺原始图'}),other]},120)
  assert.equal(reversed.highlights[0].category,'rework')
  assert.match(reversed.highlights[0].text,/第三份缺原始图/)
  assert.equal(auto(reversed).filter(m=>m.category==='rework').length,1)
  const accepted=update({...s,rev:3,chat:[...rework,row(7,'system','主控验收 T17 · 原图已补齐。',{round:1,action:'accept',sid:root,name:'主控'})],
    tasks:[ticket({state:'已验收',rework:1}),other]},130)
  assert.equal(auto(accepted).filter(m=>m.synthetic).length,0)
  assert.equal(find(accepted,'M6').category,'rework')
  assert.ok(!accepted.highlights.some(m=>m.id==='M6'))
})

test('旧任务状态反转、无结果、正向恢复与随后新失败；保留尚未确认',()=>{
  const update=projector(root,core)
  const init=snapshot([row(1,'progress','已提交 T17 · 交给主控核对。')],{tasks:[ticket({state:'待验收'})]})
  update(init,110)
  const reworked=update({...init,rev:2,tasks:[ticket({review:'数据仍不完整，第三组缺少原图。'})]},120)
  assert.match(reworked.highlights[0].text,/第三组缺少原图/)
  assert.equal(reworked.highlights[0].category,'rework')
  const incomplete=row(4,'progress','记录断点 T17 · node D:/private/secret.mjs · 技能加载 success')
  const v=project([row(1,'block','导入图片遇到故障'),row(2,'progress','已修复导入故障。'),row(3,'block','导出仍失败'),incomplete])
  assert.equal(find(v,'M1').resolved,true)
  assert.equal(find(v,'M3').resolved,undefined)
  assert.equal(v.highlights[0].text,find(v,'M3').text)
  assert.match(find(v,'M4').text,/结果尚未确认/)
  assert.doesNotMatch(find(v,'M4').text,/private|技能加载/)
  assert.match(find(v,'M4').evidence[0].text,/private/)
})

test('真实讨论逐字保留；离线可定位而不加入收件人；盲审、跨群、私聊、补读及暂停封闭',async()=>{
  const long='原始分歧：图例应该放右侧。'.repeat(80)
  const chat=[row(1,'user','大家怎么看？',{sid:root,taskId:null}),
    row(2,'chat',long,{sid:'offline',name:'离线审稿人',replyKey:'M1',late:true,taskId:null}),
    row(3,'progress','旧提交',{sid:'offline',name:'离线审稿人'}),
    row(4,'chat','私聊',{to:'s3',replyKey:'M1'}),row(5,'progress','外国群',{groupId:'foreign'}),
    row(6,'chat','补读不公开',{catchup:true}),row(7,'progress','定向员工',{to:'all',targets:['s3']}),
    row(8,'progress','明确的主控收件',{to:root})]
  const s=snapshot(chat,{files:[{id:'f',sid:'worker',name:'报告',version:'rc.20',at:109,path:'D:/private/file'}]})
  const p=projector(root,core),v=p(s,200)
  assert.equal(v.messages.find(m=>m.id==='M2').text,long)
  const discussion=core.buildChatItems(v).find(m=>m.id==='M2')
  assert.equal(discussion.reply.id,'M1');assert.equal(discussion.senderName,'离线审稿人');assert.ok(discussion.message.late)
  assert.ok(find(v,'M3'));assert.ok(find(v,'M8'))
  assert.doesNotMatch(JSON.stringify(v),/私聊|外国群|补读不公开|定向员工|private/)
  assert.ok(core.buildChatItems(v).some(m=>m.file?.id==='f'&&m.file.version==='rc.20'))
  assert.ok(!v.members.some(m=>m.id==='offline'))
  assert.throws(()=>p({...s,blind:true},201),/不可用/)
  assert.throws(()=>p({...s,root:'S'},201),/不可用/)
  let current=s
  const onAction=wgActions(root,()=>current,{openMessage:x=>({ok:true,id:x}),send:d=>({ok:true,receipt:{clientId:d.clientId,status:'delivered'}})})
  assert.deepEqual(await onAction({type:'openMessage',id:'M3'}),{ok:true,id:'M3'})
  assert.equal((await onAction({type:'openMessage',id:'M4'})).ok,false)
  assert.equal((await onAction({type:'send',payload:{text:'不要发给离线席',mentionIds:['offline']}})).ok,false)
  current={...s,paused:true}
  assert.equal((await onAction({type:'send',payload:{text:'不要在暂停期间发送',replyTo:'M3'}})).ok,false)
  current={...s,blind:true}
  assert.equal((await onAction({type:'openMessage',id:'M3'})).ok,false)
})

test('真实 Chat 默认收起技术原文；按折叠前 ID 逐条定位、展开并可用原 ID 引用',()=>{
  const raw='记录断点 T17 · node D:/private/secret.mjs'
  const view=project([row(1,'claim','验证连续派单'),row(2,'progress',raw),row(3,'progress','记录断点 T17 · 已等到员工上线。')])
  const hooks=[],actions=[],touched=[];let cursor=0,nodes=[],after=[]
  const R={useRef:v=>hooks[cursor++]??(hooks[cursor-1]={current:v}),useState:v=>{
    const p=cursor++;if(!(p in hooks))hooks[p]=v;return [hooks[p],next=>{hooks[p]=typeof next==='function'?next(hooks[p]):next}]
  },useMemo:f=>f(),useEffect:f=>after.push(f),createElement:(type,props,...children)=>{
    const node={...props,type,children};nodes.push(node)
    if(typeof props?.ref==='function')props.ref({scrollIntoView:()=>touched.push(props.key)})
    return node
  }}
  const Chat=core.createChat(R,{injectStyles:false});const render=focusMessageId=>{cursor=0;nodes=[];after=[];Chat({view,focusMessageId,onAction:a=>{actions.push(a);return {ok:true}}})}
  const content=()=>nodes.flatMap(n=>n.children.filter(c=>typeof c==='string')).join(' ')
  render();assert.doesNotMatch(content(),/private|secret|T17/)
  assert.match(content(),/查看依据/)
  render('M2');after.at(-2)();render('M2')
  assert.ok(nodes.some(n=>n['data-ref']==='M2'&&n['data-located']==='true'))
  assert.ok(touched.length>0)
  assert.match(content(),/private\/secret/)
  nodes.find(n=>n.type==='button'&&n.children[0]==='引用').onClick()
  render('M2');assert.match(content(),/引用 秃头哥：/)
  assert.deepEqual(actions,[])
})
