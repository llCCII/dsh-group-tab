  flowPlugins.push({id:'auto-jiaoyan',kind:'教研',panel:TeachingFlow,blind:true})
  function TeachingFlow({sid,sidebar,initial}){
    const [data,set]=R.useState(null),[dir,path]=R.useState(initial),[text,edit]=R.useState(''),[target,aim]=R.useState(0),[err,note]=R.useState(''),[busy,lock]=R.useState(false)
    const active=R.useRef(false),pending=R.useRef(false),bound=R.useRef(initial)
    async function run(op='view',extra={}){
      if(pending.current)return
      pending.current=true;if(op!=='view')lock(true)
      try{
        const out=await post(sidebar,'group-tab/api/crew',{sid,action:'teaching',op,dir:op==='bind'?dir.trim()||'.':bound.current,expectedStage:data?.stage,...extra})
        if(!active.current)return
        if(out.sid!==sid||!Number.isInteger(out.stage))throw Error('请重新打开流程')
        bound.current=out.dir;set(out);note('');if(['say','approve','rework','bind'].includes(op))edit('');if(op==='bind')aim(0)
      }catch(e){if(active.current){note(e.message);if(op==='view')set(null)}}finally{pending.current=false;if(active.current)lock(false)}
    }
    R.useEffect(()=>{active.current=true;run();return()=>{active.current=false}},[])
    R.useEffect(()=>{if(!data)return;const t=setInterval(()=>{if(!document.hidden)run()},6000);return()=>clearInterval(t)},[data])
    const labels=['收题','调研','研究设计','大纲与图单','写作与制图','学术编辑','排版与校样','独立盲审','交付核验','返修']
    const duties=['主控 · 核实课程与证据','调研手、审稿哥 · 对标与反证','调研手、审稿哥 · 收敛研究设计','论文手、绘图手 · 规划图文','论文手、绘图手、调研手 · 核实证据','审稿哥 · 编辑与过程审稿分人，论文手修订','论文手 · 切换出版编辑，逐页校样','审稿哥 · 独立新会话，只收匿名包','主控 · 核验签审与交付版本','论文手、主控 · 逐条回复']
    const button=(label,op,extra={},disabled=false)=>h('button',{type:'button',disabled:busy||disabled,onClick:()=>run(op,extra)},label)
    const s=data?.stage,empty=!text.trim()
    return h('div',null,h('article',null,h('strong',null,'教研项目 · ',data?.dir||'待连接'),h('div',null,h('input',{'aria-label':'项目相对目录',value:dir,onChange:e=>path(e.target.value),placeholder:'项目相对目录'}),button('连接','bind')),h('small',null,'填工作区内已初始化的项目目录，“.”表示当前根目录。新项目请在主会话说“启动自动教研群”。')),
      err&&h('div',{role:'alert'},err),data&&h(R.Fragment,null,h('article',null,h('strong',null,`S${s} · ${labels[s]}${data.paused?' · 已暂停':''}`),h('div',null,duties[s]),h('details',null,h('summary',null,'查看流程与分工'),...labels.map((l,i)=>h('div',{key:l,style:{color:s===i?'#83e6d0':undefined}},`S${i} ${l} ｜ ${duties[i]}`))),
      h('div',null,button(data.paused?'继续':'暂停',data.paused?'resume':'pause'),button('刷新','view'),h('select',{'aria-label':'教研确认模式',disabled:busy,value:data.mode,onChange:e=>run('mode',{mode:e.target.value})},...['adaptive','guided','auto'].map((m,i)=>h('option',{key:m,value:m},['按需确认','逐步确认','自动'][i])))),
      data.blind?h('p',null,'盲审隔离中，讨论与历史隐藏。'):data.pending.map((x,i)=>h('p',{key:i},'待处理 · '+x)),
      h('textarea',{maxLength:300,value:text,placeholder:'输入意见、返工原因或作者决定',onChange:e=>edit(e.target.value)}),button('插话','say',{text},empty),[2,3,7].includes(s)&&button('确认当前阶段','approve',{text},empty||data.paused),
      h('details',null,h('summary',null,'局部返工'),h('select',{'aria-label':'返工至',value:target,onChange:e=>aim(Number(e.target.value))},...labels.slice(0,s+1).map((l,i)=>h('option',{key:l,value:i},`S${i} ${l}`))),button('提交返工','rework',{text,stage:target},empty||target>s))),
      !data.blind&&h('article',null,h('strong',null,'近期播报'),...data.messages.map((m,i)=>h('div',{key:i},h('small',null,({'教研手':'调研手','学术编辑':'审稿哥 · 编辑','审稿人':'审稿哥','出版编辑':'论文手 · 排版','总控':'主控'}[m.role]||m.role)+' ｜ '),m.text)))))
  }
