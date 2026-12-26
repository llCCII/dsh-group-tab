  const ufModes = {dynamic:'动态分工',parallel:'并行交付',review:'独立复核',compare:'方案择优'}
  const ufStage = (role,after=[],check='核验阶段产物',skills=[])=>({role,skills,after,check})
  const ufBuiltins = [
    ['dynamic',[ufStage('数据分析师'),ufStage('执行',[0])]],
    ['parallel',[ufStage('执行甲'),ufStage('执行乙'),ufStage('主控',[0,1],'汇总独立产物')]],
    ['review',[ufStage('执行'),ufStage('质量审核员',[0],'独立复核产物'),ufStage('主控',[1],'确认复核结论')]],
    ['compare',[ufStage('方案甲'),ufStage('方案乙'),ufStage('数据分析师',[0,1],'按同一标准比较'),ufStage('主控',[2],'记录选择依据')]]
  ].map(([mode,stages])=>({version:1,name:ufModes[mode],mode,stages}))
  const ufKey='dsh.workgroup.flow-templates.v1'
  const ufLabel=/^[\p{Script=Han}A-Za-z0-9 _-]+$/u, ufCheck=/^[\p{Script=Han}A-Za-z0-9 _.,;:()，。、：（）-]+$/u
  function ufValidate(t){
    const must=x=>{if(!x)throw Error('模板格式错误：请核对字段、文字长度及阶段依赖。')}
    const keys=(x,names)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===names.length&&names.every(k=>Object.hasOwn(x,k))
    const text=(v,max,re)=>typeof v==='string'&&v.length>0&&v.length<=max&&v.trim()===v&&re.test(v)&&!/[\r\n]/.test(v)
    must(keys(t,['version','name','mode','stages'])&&t.version===1&&text(t.name,32,ufLabel)&&typeof t.mode==='string'&&Object.hasOwn(ufModes,t.mode)&&Array.isArray(t.stages)&&t.stages.length>0&&t.stages.length<=8)
    t.stages.forEach((s,i)=>{
      must(keys(s,['role','skills','after','check'])&&text(s.role,24,ufLabel)&&text(s.check,80,ufCheck))
      must(Array.isArray(s.skills)&&s.skills.length<=8&&s.skills.every(v=>text(v,48,/^[a-z][a-z0-9-]*$/))&&new Set(s.skills).size===s.skills.length)
      must(Array.isArray(s.after)&&s.after.length<=i&&s.after.every(n=>Number.isInteger(n)&&n>=0&&n<i)&&new Set(s.after).size===s.after.length)
    })
    return t
  }
  function ufLibrary(){
    const raw=window.localStorage.getItem(ufKey)
    if(raw===null)return []
    if(raw.length>400000)throw Error('本地模板库过大，已停止读取。')
    const list=JSON.parse(raw)
    if(!Array.isArray(list)||list.length>24)throw Error('本地模板库格式错误。')
    const names=new Set(ufBuiltins.map(t=>t.name));for(const t of list){ufValidate(t);if(names.has(t.name))throw Error('模板名称重复。');names.add(t.name)}
    return list
  }
  function UniversalFlow({sid,crew,team,plan,name,applyTemplate}){
    const [lib,setLib]=R.useState([]),[selected,select]=R.useState(ufBuiltins[0].name),[json,setJSON]=R.useState(''),[msg,report]=R.useState(''),[busy,setBusy]=R.useState(false)
    R.useEffect(()=>{function sync(){try{setLib(ufLibrary())}catch{setLib([]);report('本地模板库不可读，原数据未更改。')}}sync();window.addEventListener('storage',sync);return()=>window.removeEventListener('storage',sync)},[])
    const all=[...ufBuiltins,...lib],current=all.find(x=>x.name===selected)||all[0]
    const arr=x=>Array.isArray(x)?x:[],str=x=>typeof x==='string'?x:''
    plan=plan||crew?.plan||{}
    const stages=arr(plan.stages),roles=arr(plan.roles),planned=arr(plan.team),tasks=arr(crew?.tasks),members=arr(team).filter(m=>arr(m?.steps?.list).length)
    const stageInfo=s=>[s.role,arr(s.after).length?'依赖 '+s.after.map(n=>n+1).join('、'):'未列前置',arr(s.skills).join('、'),s.check].filter(Boolean).join(' · ')
    const who=id=>id&&typeof name==='function'?str(name(id)):''
    const group=(title,rows,empty)=>h('section',null,h('strong',null,title),rows.length?h('ol',null,rows.map((row,i)=>h('li',{key:i},row))):h('p',null,empty))
    const button=(label,fn,disabled=false)=>h('button',{type:'button',disabled:disabled||busy,onClick:async()=>{setBusy(true);try{await fn()}catch(e){report(e instanceof SyntaxError?'JSON 解析失败，请核对格式。':e.message||'操作失败。')}finally{setBusy(false)}}},label)
    function persist(update){const next=update(ufLibrary());if(next.length>24)throw Error('最多保存 24 个自定义模板。');const encoded=JSON.stringify(next);if(encoded.length>400000)throw Error('本地模板库已满。');window.localStorage.setItem(ufKey,encoded);setLib(next)}
    function add(t){ufValidate(t);persist(list=>{if([...ufBuiltins,...list].some(x=>x.name===t.name))throw Error('模板名称已存在，请换名。');return [...list,t]});select(t.name);report('已保存到本机模板库。')}
    function snapshot(){
      const catalog=new Set(['执行','独立复核','主控','开发工程师','内容创作者','视觉设计师','信息研究员','质量审核员','数据分析师','演示设计师',...ufBuiltins.flatMap(t=>t.stages.map(s=>s.role))])
      const skills=new Set('ponytail ponytail-review cordis-plugin-development office ppt-master cell-ppt-edited nature-paper2ppt nature-figure diagram-design dataset-health-audit data-viz-gen ego-browser nature-reviewer paper-writer gov-doc-writing modeling-group'.split(' '))
      const checks=new Set(ufBuiltins.flatMap(t=>t.stages.map(s=>s.check)))
      const source=stages.length?stages:planned.length?planned:roles.length?roles.map(role=>({role})):tasks.length?tasks.map(()=>({})):members.flatMap(m=>m.steps.list.map(()=>({})))
      if(!source.length||source.length>8)throw Error('仅可保存有 1–8 个阶段的当前流程。')
      const sanitized=source.map((s,i)=>ufStage(({1:'开发工程师',2:'内容创作者',3:'视觉设计师',4:'信息研究员',5:'质量审核员',6:'数据分析师',8:'演示设计师'})[Number(s.employeeId?.split('-').pop())]||(catalog.has(s.role||s.name)?s.role||s.name:'岗位 '+(i+1)),stages.length?arr(s.after):[],checks.has(s.check)?s.check:'核验阶段产物',arr(s.skills).filter(v=>skills.has(v))))
      const used=ufLibrary();let i=1;while(used.some(x=>x.name==='工作流 '+i))i++
      add({version:1,name:'工作流 '+i,mode:Object.hasOwn(ufModes,plan.flowMode)?plan.flowMode:'dynamic',stages:sanitized})
    }
    return h('article',{'aria-label':'通用流程',style:{padding:12,overflowWrap:'anywhere'}},
      h('h3',null,'当前流程'),h('p',null,[str(plan.flowName),Object.hasOwn(ufModes,plan.flowMode)?ufModes[plan.flowMode]:'',str(plan.mode)].filter(Boolean).join(' · ')),
      plan.missing?.length?h('p',{role:'status'},'未发现技能：'+plan.missing.join('、')):null,
      plan.flowName?button('恢复自动规划',async()=>{await applyTemplate(null);report('已恢复自动规划。')},!applyTemplate):null,
      group('计划分工（非执行记录）',stages.length?stages.map(stageInfo):planned.length?planned.map(s=>[str(s.name),arr(s.skills).join('、')].filter(Boolean).join(' · ')):roles.map(str),'尚无计划分工。'),
      group('实际任务单',tasks.map(t=>[str(t.title)||'未命名任务',str(t.state)||'状态未上报',who(t.ownerId)].filter(Boolean).join(' · ')),'暂无实际任务单。'),
      group('成员步骤',members.map(m=>h('div',null,who(m.sid)||'成员',m.planSource==='assignment'?' · 已分配，等待上报':m.live?' · 运行中':' · 当前未运行',h('ul',null,m.steps.list.map((s,i)=>h('li',{key:i},[str(s.labelZh)||str(s.label)||'未命名步骤',m.planSource==='assignment'?'待上报':({in_progress:m.live?'进行中':'停在此步',pending:'待处理',completed:'已完成'})[s.status]||'状态未上报'].join(' · ')))))), '暂无已记录的成员步骤。'),
      h('details',null,h('summary',null,'模板库 · '+all.length+' 个'),h('p',null,'保存时只保留阶段、公开岗位、已知技能和依赖；不保存成员、任务正文或会话信息。'),
        h('label',null,'选择模板 ',h('select',{value:current.name,onChange:e=>{select(e.target.value);setJSON('');report('')}},all.map(t=>h('option',{key:t.name,value:t.name},t.name)))),
        group('模板预览 · '+ufModes[current.mode],current.stages.map(stageInfo),''),
        button('应用模板',async()=>{await applyTemplate(ufValidate(JSON.parse(JSON.stringify(current))));report('已应用到本群，下一轮主控读取；不会自动派工。')},typeof applyTemplate!=='function'||!sid),
        button('脱敏保存当前流程',snapshot,!stages.length&&!roles.length&&!planned.length&&!tasks.length&&!members.length),
        button('删除所选模板',()=>{persist(list=>list.filter(x=>x.name!==current.name));select(ufBuiltins[0].name);setJSON('');report('已删除模板。')},!lib.includes(current)),
        h('p',null,'JSON 仅在本机处理。导出后复制文本；导入前请移除项目名称、凭据和个人信息。'),
        h('textarea',{'aria-label':'模板 JSON',maxLength:16384,value:json,onChange:e=>setJSON(e.target.value),style:{width:'100%',boxSizing:'border-box'},rows:4}),
        button('导出 JSON',()=>{setJSON(JSON.stringify(ufValidate(current),null,2));report('JSON 已就绪，可复制。')}),
        button('导入 JSON',()=>{if(new TextEncoder().encode(json).length>16384)throw Error('模板超过 16 KiB。');add(JSON.parse(json));setJSON('')},!json.trim())),
      h('p',{role:'status','aria-live':'polite'},msg))
  }

