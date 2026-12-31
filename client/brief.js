// Display only. Keep original evidence on the source record.
const clean=x=>typeof x==='string'?x.replace(/\[WG-[\da-f]+\]|\bT\d+\b|\bsession-[a-z0-9-]+|\b[\da-f]{8}-[\da-f-]{27,}\b/gi,'').trim():''
const noise=/(?:[a-z]:[\\/]|\/(?:[^\s/]+\/)+|```|\b(?:node|bun|npm|pwsh|python|git|crew_task|workgroup_staff|checkpoint|dispatchId|requestId|taskId|workItemId|stdout|stderr)\b|用 skill|技能加载|^at |[{}])/i
export function taskSummary(value){
 const text=clean(value).replace(/^(?:当前任务|正在|任务|本轮)[:： ]*/,'')
 if(/^\d+[.、）]|^\s*[-*] |\n\s*\d+[.、]/.test(text))return ''
 const action=text.split(/[。；\n]/)[0].trim()
 if(noise.test(action))return ''
 const chars=[...action]
 return chars.length<=72?action:chars.slice(0,44).join('')+'…'+chars.slice(-27).join('')
}
export function officeTaskTitle(value){
 const visible=clean(value).replace(/^(?:当前任务|正在|任务|本轮)[:： ]*/,'')
 const variants=(visible.match(/(?:旧版|新版)[A-Za-z0-9]+[：:]/g)||[]).length>=2
 const title=variants?visible:visible.split(/[。；\n]/)[0]
 const lines=title.replace(/[ \t]+(?:旧版|新版)(?=[A-Za-z0-9])/g,m=>'\n'+m.trim()).replace(/\n{3,}/g,'\n\n').trim()
 if(!lines||noise.test(lines)||/^\d+[.、）]|^\s*[-*] |\n\s*\d+[.、]/.test(lines))return ''
 const chars=[...lines]
 return chars.length>180?chars.slice(0,179).join('')+'…':lines
}
export function workBrief(m,t){
 const raw=clean(m?.text), title=taskSummary(t?.title)
 if(m?.kind==='claim')return '开始处理'+(taskSummary(raw)||title||'任务')
 if(m?.kind==='chat'&&/^已接单.*开工后按 checkpoint/.test(raw))return '已接单'+(title?'：'+title:'')
 const submit=/^已提交/.test(raw),done=m?.kind==='done'
 const detail=raw.replace(/^(已提交|记录断点|交付|断点接手)\s*(?:·\s*)?/,'')
 const body=clean(m?.brief)||detail.match(/^摘要[:：]\s*([^\r\n]{1,160})(?:\r?\n|$)/)?.[1]||detail
 const parts=body.split(/(?:\r?\n|\s+·\s+|[；。])/).map(x=>x.trim()).filter(Boolean)
 const facts=parts.filter(x=>!noise.test(x)&&x.length<=108&&!/^(?:验收标准|回执|命令|测试输出|工具参数|已加载)/.test(x))
 const risk=x=>/失败|未通过|未验证|未完成|尚未|还没|缺少|待确认|退回|阻塞|没有|未发|不通过|异常|错误|\b(?:failed|fail|error)\b/i.test(x.replace(/(?:^|[^\d])0\s*(?:失败|failed\b|errors?\b)|\b(?:fail|errors?)\s*[:=]?\s*0\b/gi,''))
 const omitted=detail.replace(body,'')
 const safe=facts.join('').length<=160&&!parts.some(x=>!facts.includes(x)&&risk(x))&&!risk(omitted)
 const result=safe?facts.join('。'):facts.filter(risk).slice(-1).join('')
 const prefix=done?'已交付':submit?'已提交，待核对':m?.kind==='block'?'遇到阻碍':/^断点接手/.test(raw)?'已接手':m?.brief&&({reject:'复审退回',rework:'重新处理',accept:'主控已验收',review:'复审意见'})[m.action]||''
 const subject=title&&!result.includes(title)?title:''
 return [subject,prefix,result||(!safe||!prefix?'结果尚未确认':'')].filter(Boolean).join(' · ')
}
