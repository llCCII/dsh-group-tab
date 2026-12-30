export function normalizeExtension(text){return text
    .replace(/(?:不要|不用|无需|别|不需要|不)(?:再|跑|用|走|启动|开启|调用|进入|\s)*(?:auto-jiaoyan|自动教研群|教研群|教研工作台|建模群|ultramath)/gi,'')
}
export function extensionPlan(text,mode,parallel,team,add,extensions){
  const teaching=extensions.includes('auto-jiaoyan')&&/auto-jiaoyan|教研群|教研工作台/i.test(text)
  const modeling=extensions.includes('modeling-group')&&/建模群|ultramath|数模赛题|建模赛题|数学建模.{0,12}求解|求解.{0,12}数学建模|(?:赛题文件|题目文件).{0,12}求解/i.test(text)
  if(teaching!==modeling&&!/插件|按钮|按键|界面|怎么用|如何使用|不要跑/.test(text)){
    if(teaching){
      add(4,['jiaoyan-researcher']);add(2,['jiaoyan-writer','jiaoyan-typesetter'])
      add(3,['jiaoyan-figure']);add(5,['jiaoyan-editor','jiaoyan-reviewer'])
    }else{
      add(6,['modeling-modeler']);add(1,['modeling-coder']);add(5,['modeling-reviewer'])
      add(2,['modeling-paper-hand']);add(3,['modeling-figure-hand'])
    }
    return {kind:'科研',workflow:teaching?'auto-jiaoyan':'modeling-group',mode:mode??(parallel===false?'亲自执行':'调度审查'),team,roles:team.map(t=>t.name),assistantLimit:0,independent:true,reason:teaching?'教研按阶段分工，编辑、过程审稿和盲审独立派人。':'按初判、大纲、执行与验收阶段依次加入成员。'}
  }
}
