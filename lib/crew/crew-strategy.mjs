import {teamConfig,skillChoices} from '../team.mjs'
import {normalizeExtension,extensionPlan} from './academic.mjs'
import {skillAdvice} from './role-index.mjs'
// Offline policy only: no dispatch, model access, persistence, or host calls.
const MODES = ['智能调度', '调度审查', '协同执行', '亲自执行']
const TEMPLATES = ['开发', '科研', '写作', '调研', '辩论']
const MAX_ROLES = 8
const HALF_LIFE_MS = 30 * 86400000
const LAPLACE_PRIOR = 2
// Token usage is a proxy, not a bill. A 60k median gives a neutral adjustment.
const COST_WEIGHT = 8
const COST_SCALE = 60000
// A zero-weight neutral prior would ignore recency when a route has only old samples.
const weightedRate = (g) => 100 * (g.passed.reduce((sum, s) => sum + s.weight, 0) + 0.5 * LAPLACE_PRIOR) / (g.weight + LAPLACE_PRIOR)
// Unit cost from measured samples; negative or non-finite tokens are treated as unknown.
const unitCost = (g) => median(g.evaluated.map(s => s.tokens).filter(n=>Number.isFinite(n)&&n>0))
const costFactor = (g) => {
  const tokens = unitCost(g)
  return Number.isFinite(tokens) && tokens > 0 ? 1 / (1 + tokens / COST_SCALE) : null
}
const routeScore = (g) => {
  const base = 0.8 * weightedRate(g) + 12 * g.weight / (g.weight + LAPLACE_PRIOR) + 8 / (1 + median(g.evaluated.map(s => s.ms)) / 60000)
  const cf = costFactor(g)
  // Missing cost is neutral (no bonus/penalty) so ranking falls back to success/speed/confidence.
  return cf == null ? base : base + COST_WEIGHT * (cf - 0.5)
}

function validateMode(mode) {
  if (mode != null && !MODES.includes(mode)) throw new RangeError('未知调度模式')
}

function validateTemplate(template) {
  if (template != null && !['自动', ...TEMPLATES].includes(template)) throw new RangeError('未知团队模板')
}

function goalProfile(goal) {
  const text = String(goal ?? '').trim()
  const count = (pattern) => [...text.matchAll(new RegExp(pattern.source, pattern.flags.replace('g', '') + 'g'))].length
  const words = count(/[\p{Script=Han}]|[A-Za-z0-9]+(?:[-_.][A-Za-z0-9]+)*/gu)
  const facts = {
    words,
    paragraphs: count(/[^\n]+/g),
    branches: count(/\b(?:and|or|but|while|except|unless|otherwise|also|then)\b|但是|但|同时|以及|而且|另外|除非|否则|或者|如果|分别|最后|然后|还要|并且|并且还|兼|和|与|或|及/giu),
    constraints: count(/\b(?:must|only|within|without|before|after|require[ds]?|test(?:s|ing)?|verify|acceptance|evidence|bounds?|limit(?:s)?)\b|必须|要求|验收|仅|只|禁止|范围|边界|约束|门槛|证据|测试|保证|兼容|复现/giu),
    domains: count(/\b(?:frontend|backend|database|devops|algorithm|machine learning|statistics|simulation|proof|manuscript|literature|interview|experiment|security|API|SQL|UI|UX|ML)\b|前端|后端|数据库|算法|统计|建模|实验|仿真|论文|文献|写作|叙事|编辑|访谈|问卷|市场|安全|协议|机器学习|证明|推导/giu),
    conflicts: count(/\b(?:pros and cons|compare|versus|vs\.?|trade-?offs?|debate|challenge|opposing|counterargument)\b|比较|对比|辩论|争议|取舍|反驳|正反|利弊|争鸣|反方|正方/giu),
    novelty: count(/\b(?:research|survey|investigate|hypothesis|experiment|novel|literature|uncertain|unknown)\b|调研|研究|查证|调查|实证|探索|未知|假设|综述/giu),
  }
  return facts
}

const numberToken = '(?:[0-9]{1,3}|[零一二两三四五六七八九十]{1,3})'
const slideToken = '(?:PPTX?|PowerPoint|幻灯片|演示文稿)'
function deckCount(text) {
  const perItem = new RegExp('('+numberToken+')\\s*(?:篇|种|份|项|组|个)\\s*[^；。！？\\n]{0,14}?(?:各自?|分别|每[篇种份项组个])\\s*(?:都|要|做|制作|生成|输出|交|转成|成|各)?\\s*(?:一|1)\\s*(?:份|套|个)\\s*[^；。！？\\n]{0,10}?'+slideToken,'i').exec(text)
  const direct = new RegExp('('+numberToken+')\\s*(?:份|套|个)\\s*[^，。；、和及份套]{0,10}?'+slideToken,'i').exec(text)
  return countOf((perItem || direct)?.[1] ?? '一')
}
function countOf(n){
  if (/^\d+$/.test(n)) return Math.max(1,Number(n))
  const digit = ch => '零一二三四五六七八九'.indexOf(ch === '两' ? '二' : ch)
  if (!n.includes('十')) return n.length === 1 ? Math.max(1,digit(n)) : 1
  const [a,b,...other] = n.split('十')
  return other.length || a.length>1 || b.length>1 ? 1 : Math.max(1,(a ? digit(a) : 1)*10+(b ? digit(b) : 0))
}
function debateRequested(text) {
  text=text.replace(/(?:组织|开展|进行|举行)过[^，。；]{0,15}(?:辩论|对辩)/g,'')
  if (/(?:不要|不需要|不用|无需|别)[^，。；]{0,8}(?:辩论|对辩)/.test(text)) return false
  if (/(?:辩论|对辩)(?:模式|功能|入口|按钮|机制|界面|规则|设计)/.test(text) && !/正反(?:两|双)方.{0,10}(?:辩论|对辩)|(?:实际|现场|现在)\s*(?:开展|进行|来一场)?\s*(?:辩论|对辩)/.test(text)) return false
  return /^\s*(?:请|帮我)?(?:辩论|对辩)|(?:请|让|组织|召集|开展|进行|来一场|举行)[^，。；]{0,15}(?:辩论|对辩)|正反(?:两|双)方.{0,10}(?:辩论|对辩)|^\s*(?:please\s+)?debate\b/i.test(text)
}
function designOnly(text) {
  return /(?:写|起草|整理|输出|给(?:我)?|生成)[^，。；]{0,16}(?:(?:MD|Markdown)\s*)?(?:方案|说明|建议|规划)(?:书|稿|文档)?/i.test(text) &&
    /(?:模式|功能|界面|流程|工作群)/.test(text) && !/(?:并|然后|再|同时|另外)\s*(?:开发|实现|修改代码|制作\s*PPT|绘制|联网)/i.test(text)
}
const localPlan = (kind, reason) => ({kind,mode:'亲自执行',roles:[],team:[],assistantLimit:0,independent:false,reason})
// Never treat an example, a suggestion or an old decision as permission.
const discussionOnly = text => /(?:仅|只|先)(?:是|做|作)?讨论|(?:先|暂时?|目前)?(?:不|别|勿)(?:用|要)?(?:执行|动手|开工|派单|派工)/.test(text)&&!/(?:现在|接下来|改为)(?:就|开始|直接)?(?:执行|动手|开工|实施|制作|解决)|现在开始做/.test(text)
const exampleOnly = text => /(?:比如|例如|举例|假如|假设|我可能会说)[^。！？\n]{0,40}(?:画|绘制|制作|生成|做|开发|写|修复|改)/.test(text) && !/(?:现在|接下来|直接|实际|请你|帮我)\s*(?:用|制作|做|生成|修改|开发|实现|画|绘制)/.test(text)
const meaningQuestion = text => /(?:审稿|评审|复核|盲审)(?:是(?:什么|啥)(?:意思)?|的意思|是什么意思|指什么|含义|定义|怎么理解|如何理解)|(?:什么是|何为|解释一下|介绍一下)\s*审稿/.test(text)
// 盘点要求/差距或要清单是咨询；句中出现真实交付、改动或批量动作时仍走执行路线。
function gapReviewOnly(text) {
  const building = /(?:开发|编程|编码|实现|修复|修改|改动|重构|编写|撰写|制作|生成|绘制|搭建|部署|上线|发布|安装|卸载|迁移|接入|批量|新增|添加|增加|补齐|补上|解决|落地)(?!能力|人员|岗位|流程|体验|方面|这块|相关|团队|环节|程度|情况)|设计(?:一个|出|新)|写(?:一|个|份|成|出)|加(?:一个|个|上|入)?[^，。；\n]{0,10}(?:功能|模块|技能|按钮|入口|接口|插件)|(?:请|帮我|帮忙|直接|立刻|立即|开始|动手|给我|把)[^，。；\n]{0,20}(?:改造|升级|优化|完善|改进|补齐|补上|解决|实现|开发|修复|重构|落地|写|做)|(?:写|做|输出|生成|制作|整理|转|起草|撰写)(?:一|个|份|成|出|为)?[^，。；\n]{0,8}(?:PPT|幻灯片|演示|Word|文档|报告|表格|Excel|思维导图|脚本|代码|程序)|(?:列|汇总|整理|转)(?:成|为)[^，。；\n]{0,8}(?:PPT|幻灯片|演示|Word|文档|报告|表格|Excel|思维导图|清单文件)/i
  if (building.test(text)) return false
  const gap = /(?:还(?:有)?(?:哪些|什么|多少)|缺(?:什么|哪些|口)|不足|短板|差距|遗漏|没(?:有)?(?:达到|满足|做到|覆盖|实现)|未(?:达到|满足|做到|覆盖|实现)|不符合|(?:需要|需|有待)(?:改进|完善|优化|补齐|加强|提升)|改进空间|优化空间)/.test(text)
  const object = /(?:要求|标准|需求|目标|预期|工作群|团队|产品|功能|体验|能力|表现|交付|缺口|差距)/.test(text)
  const asking = /(?:想想|盘点|梳理|分析|评估|检查|对照|看看|找找|列|总结|归纳|整理|说说|规划|告诉|哪些|什么|是否|有没有|吗|呢|[？?])/.test(text)
  return gap && object && asking
}

// Names are presentation labels. Bind by stable employee id, never by model or list position.
function specialists(goal, mode, parallel, difficult, capacity) {
  const config=teamConfig(),names=config.names
  const text = normalizeExtension(String(goal ?? ''))
    .replace(/(?:不要|不需要|不用|无需|别|禁止)(?:再|使用|用|加载|调用|\s)*(?:ccppt|ppt-master|cell-ppt-edited|nature-paper2ppt)(?![a-z0-9_-])/gi,'')
    .replace(/(?:不要|不需(?:要)?|不用|无需|别|不)(?:再|另|重新|做|写|制作|生成|进行|给我|\s)*(?:PPTX?|Word|软件开发|开发|编程|报告|绘图|画图|调研|审稿|联网|代码|分析数据|配图)/gi,'')
    .replace(/(?:幻灯片|PPTX?|演示文稿)(?:说明|制作指南|教程)/gi,'')
    .replace(/(?:PPTX?|Word|论文)\s*(?:只是|仅作|作为|仅为)参考(?:资料)?|(?:沿用|使用)?已有配图|以现有\s*Word\s*报告为素材/gi,'')
    .replace(/(?:把|将|从|根据|用)\s*(?:已有|现有|这份)?\s*(?:PPTX?|Word)(?=.{0,12}(?:改写成|转为|转成|做成|整理成|生成))/gi,'')
  const team = []
  const gaps = [], gapSeen = new Set(), advised = new Set()
  const named=n=>config.roles.some(r=>r.key===String(n)&&[r.name,r.base,...r.keywords].some(s=>text.toLowerCase().includes(s.toLowerCase())))
  const deckSkills=['ccppt','ppt-master','cell-ppt-edited','nature-paper2ppt']
  const mentions=[...text.toLowerCase().matchAll(/[a-z0-9_-]+/g)].filter(m=>deckSkills.includes(m[0]))
  const requested=(mentions.findLast(m=>/(?:改用|换成|换用|切换到)\s*$/u.test(text.slice(0,m.index)))??mentions[0])?.[0]
  const add=(n,preferred)=>{
    const member={employeeId:'dsh-default-0'+n,name:names[n],skills:skillChoices(config,n,text,preferred)}
    if(requested && n===8){
      member.requiredSkillIds=[requested]
      member.skills=[requested,...member.skills.filter(s=>s==='office')].filter(s=>config.catalog.has(s))
    }else if(n!==8)member.skills=member.skills.filter(s=>!deckSkills.includes(s))
    team.push(member)
    const wanted = [...(Array.isArray(preferred) ? preferred : typeof preferred === 'string' ? [preferred] : []), ...(requested && n===8 ? [requested] : [])]
    const advice = skillAdvice(config, String(n), text, wanted)
    for (const hint of advice.hints) {
      advised.add(n)
      if (gapSeen.has(hint)) continue
      gapSeen.add(hint); gaps.push(`${names[n] ?? `岗位${n}`}：${hint}`)
    }
  }
  const finish = p => {
    const hints = [...gaps]
    const empty = (p.team ?? []).filter(t => !t.skills.length && !advised.has(Number(String(t.employeeId).slice(-2))))
    if (empty.length) hints.push(`${empty.map(t => t.name).join('、')}：现有目录未匹配到可直接选用的技能；建议主控用 crew_task skills 按任务关键词检索 direct/level1/level2，核实岗位可加载的技能后再定分工；仍缺时由主控补位或缩小范围。仅检索现有目录，不改动技能配置。`)
    return hints.length ? { ...p, hints, reason: `${p.reason} 能力缺口提示：${hints.join(' ')}` } : p
  }
  const special=extensionPlan(text,mode,parallel,team,add,config.extensions)
  if(special)return finish(special)
  const slides = named(8) || /pptx?|幻灯片|演示文稿|演示设计|powerpoint/i.test(text)
  const paper = /论文|文献|组会|学术/.test(text)
  const review = named(5) || /审稿|盲审|独立(?:审|复核|核验)|评审|代码审查|复审|只审不写/.test(text)
  const pureReview = review && !/再做|并(?:写|制作|开发|生成)|后(?:写|做|制作)|写一|撰写|写报告|先做|修改并|实现并|一边写|制作.{0,8}PPT/i.test(text)
  if (!pureReview || named(4)) {
    if (named(4) || /调研|联网(?:核对|核查|查|搜)|上网查|查资料|搜索|检索/.test(text)) add(4,/登录态|翻页|动态网页/.test(text)?['ego-browser']:[])
  }
  if (named(1) || (!pureReview && /编程|软件开发|开发|写.{0,6}(?:代码|脚本|程序)|修复|调试|重构|python|bug|插件|后端|前端/i.test(text))) add(1,/插件|cordis/i.test(text)?['ponytail','cordis-plugin-development']:['ponytail'])
  const model = /数学建模|数模赛题|建模求解/.test(text)
  if (named(6) || (!pureReview && (/数据核对|数据分析|分析.{0,10}(?:数据|excel|表格)|统计分析|回归分析|回归建模|缺失值分析|清洗数据|求解|仿真/i.test(text) || (model && !slides)))) add(6,model&&config.extensions.includes('modeling-group')?['modeling-group']:['dataset-health-audit'])
  const figures=!slides&&new RegExp('('+numberToken+')\\s*张\\s*(?:相互|互相)?(?:独立|不同|同模板|相同模板|同一模板)?的?图').exec(text)
  const bulk=!slides&&/同一?模板|相同模板|批量.{0,8}(?:尺寸|缩放|大小|分辨率)|统一.{0,8}(?:尺寸|缩放|大小|分辨率)/.test(text)&&/图/.test(text)
  if (named(3) || (!pureReview && (figures||/绘图|作图|画图|绘制.{0,8}图|画.{0,6}(?:图|曲线)|配图|数据可视化|架构图|流程图|(?:修改|改)(?:同|这)?(?:一|1)张图/.test(text)))) add(3,[/架构图|流程图|示意图/.test(text)?'diagram-design':paper?'nature-figure':'data-viz-gen'])
  const document = /(?:写|起草|撰写|生成|整理成|制作|另交|输出|和|以及|、|另附)\s*(?:[一两二三四五六七八九十\d]+份)?\s*(?:word|公告|报告|论文|通知|公文)|论文排版/i.test(text)
  if (named(2) || (!pureReview && (document || (!slides && /\bword\b|docx|公告|论文|公文|报告|文档排版/i.test(text))))) add(2,['office',...(/公告|通知|公文/.test(text)?['gov-doc-writing']:paper?['paper-writer']:[])])
  if (slides && (!pureReview || named(8))) add(8,['office',/精修|改字|修改|改色|微调|对齐/.test(text)?'cell-ppt-edited':paper?'nature-paper2ppt':'ppt-master'])
  if(bulk&&!pureReview&&!team.some(t=>t.employeeId==='dsh-default-03'))add(3,[])
  if (!team.length && !review) return null
  const decks = team.some(t=>t.employeeId==='dsh-default-08') ? deckCount(text) : figures&&!pureReview&&!/同一(?:张图|文件)|合成一张|串行/.test(text)?countOf(figures[1]):1
  const batch = decks > 1
  if((bulk||batch&&figures&&!/独立/.test(figures[0]))&&team.length===1&&!review&&!difficult&&!/跨模块|高影响|生产环境/.test(text))return finish({kind:'绘图',mode:mode??'调度审查',team,roles:team.map(t=>t.name),independent:false,deliverableCount:decks,assistantLimit:0,reason:bulk?'同类图优先脚本批处理，不按数量派助手。':`共${decks}张，独立性待主控确认，不自动并行。`})
  const excluded = /(?:不要|不需(?:要)?|不用|无需|别)(?:再|另|安排|做)?(?:审稿|复核|审核)/.test(String(goal??''))
  const independent = !excluded && (review || difficult || batch || team.length>1 || model || /跨模块|高影响|上线|生产环境/.test(text))
  const kind = team.some(t=>t.employeeId==='dsh-default-08')?'演示':({'dsh-default-01':'开发','dsh-default-02':'写作','dsh-default-06':'科研','dsh-default-04':'调研','dsh-default-03':'绘图'}[team.at(-1)?.employeeId] || '审稿')
  if (independent) add(5,paper?['nature-reviewer']:kind==='开发'||/代码/.test(text)?['ponytail-review']:[])
  const resolved = mode ?? (parallel===false?'亲自执行':'调度审查')
  const slots = !batch || parallel===false || resolved==='亲自执行' ? 0 : Math.max(0,Math.min(capacity-team.length,decks-1))
  const roles = team.map(t=>t.name)
  const split = batch?`共${decks}份，${names[figures?3:8]} 负责一份，${slots?`最多 ${slots} 名临时助手，按可用名额分批`:'串行制作'}；每份独立目录，共享文件写入串行。`:''
  return finish({kind,mode:resolved,roles,team,independent,assistantLimit:slots,deliverableCount:decks,reason:`按交付物选岗：${roles.join('、')}。${split}${independent?'审核岗异源只读复核，主控验收。':''}${parallel===false?'串行执行。':''}`})
}

export function planFor({ goal, mode, template, parallel, capacity = MAX_ROLES } = {}) {
  validateMode(mode)
  validateTemplate(template)
  if (parallel != null && typeof parallel !== 'boolean') throw new TypeError('parallel 须为布尔值')
  const config=teamConfig()
  capacity=Number.isInteger(capacity)?Math.min(capacity,config.maxParallel):0
  const text=String(goal??'')
  if((!template||template==='自动') && /工作群|长期成员|自动召集|自动派单/.test(text) && /比如|举例|例如|假如|有没有实现|我可能会说/.test(text) && !/(?:现在|接下来|直接|实际|请你|帮我)\s*(?:用|制作|做|生成|修改|开发|实现)/.test(text))return localPlan('咨询','工作群能力举例，不派单。')
  const debate=debateRequested(text)
  const auto=!template || template==='自动'
  if(auto&&!debate&&gapReviewOnly(text))return localPlan('咨询','能力缺口盘点属于咨询：主控直接对照用户要求与工作群现状逐项列清单，标明已满足、未满足、未验证及依据，并为每项缺口给出下一步、优先级和建议负责岗（需用户决定的单列）；不发工作单、不派助手。技能缺口只建议用 crew_task skills 检索现有目录并核对实际加载，由主控决定替代方案或缩小范围，不改动技能配置。')
  if (mode==='亲自执行') return localPlan('通用','主控亲自执行，不派遣。')
  if(discussionOnly(text)||!debate&&(exampleOnly(text)||meaningQuestion(text)))return localPlan('咨询','仅讨论、举例或解释，不派单。')
  if(auto&&!debate&&/^\s*(?:请|帮我)?(?:介绍|说明|解释)(?:一下)?(?:工作群的?)?辩论(?:功能|模式|机制)[。！]?\s*$/.test(text))return localPlan('咨询','只介绍功能，不发起讨论。')
  if (auto && !debate && designOnly(text)) return localPlan('写作','仅交方案，功能名不是启动指令。')
  if (auto && !debate && /(?:^\s*(?:请问|什么是|怎么|如何|能否|可不可以)|[？?]\s*$)/.test(text) &&
    !/(?:帮我|请你|请(?:做|改|写|查|画|生成|制作)|给我|出一份|产出|我需要你)/.test(text))
    return localPlan('咨询','主控直接答疑；不发工作单。')
  const facts = goalProfile(text)
  const chosen = template && template !== '自动' ? template : debate ? '辩论' : /建模|科研|实验|仿真|复现|统计分析|simulation/iu.test(goal) ? '科研' : /写作|撰写|论文|润色|报告|综述|小说|manuscript/iu.test(goal) ? '写作' : facts.novelty ? '调研' : /插件|开发|代码|程序|后端|前端|修复|模块|bug|\bapi\b/iu.test(goal) ? '开发' : facts.words < 36 && facts.branches < 2 && !facts.constraints ? '通用' : '开发'
  // Short production goals stay single-owner; large or cross-discipline ones keep a lead.
  const difficult = facts.constraints >= 2 || facts.branches >= 2 || facts.domains >= 2 || facts.words >= 90
  if (auto && !debate) {
    // 和/或 can join exclusions (e.g. 不交脚本或图), not independent work.
    const team = specialists(goal,mode,parallel,facts.constraints >= 2 || facts.words >= 90 || facts.domains >= 2,Number.isInteger(capacity)?Math.min(MAX_ROLES,capacity):0)
    if (team) return team
  }
  const small = facts.words < 36 && facts.constraints <= 1 && facts.domains <= 1
  const preset = chosen === '开发' ? {
    goal: '实现和验证可复现产物', roles: ['实现', '独立复核', '测试/文档'], risk: '跨模块/高影响任务由主审裁决并保留复验证据',
  } : chosen === '科研' ? {
    goal: '形成可核验的研究结论', roles: ['问题/方法', '实验/数据', '独立复核', '写作/图表'], risk: '假设、实验与结论须对应；缺数据时保留未验状态',
  } : chosen === '写作' ? {
    goal: '形成证据一致的可编辑稿件', roles: ['证据/结构', '初稿', '编辑/校对'], risk: '事实、引文与审校分责；同源审校只算自检',
  } : chosen === '调研' ? {
    goal: '用来源与反证支撑判断', roles: ['独立检索', '独立检索', '证据核验', '综合/建议'], risk: '检索独立、反证独立，合并时不把同一来源当多份证据',
  } : chosen === '辩论' ? {
    goal: '找出决定结论的冲突证据', roles: ['正方论证', '反方论证', '事实核验', '主持人/裁决'], risk: '正反分别取证；核验与裁决分开，不以票数替代证据',
  } : { goal: '明确并交付一个结果', roles: ['执行', '独立复核'], risk: '单一责任面；仅明确验收要求时增加独立复核' }
  const roles = chosen === '通用'
    ? (facts.constraints || facts.words >= 22 ? ['执行', '独立复核'] : ['执行'])
    : !difficult && small && !/开发|插件|调研|比较|研究|建模|论文|实验|辩论|复现|审查/u.test(goal) && (!template||template==='自动') ? ['执行'] : preset.roles.slice(0, MAX_ROLES)
  const resolvedMode = mode ?? (parallel === false || roles.length === 1 ? '亲自执行' : '调度审查')
  // The reviewer still needs a separate verifier; main ownership alone is not independent review.
  const independent = difficult || chosen === '辩论' || chosen === '科研' || chosen === '调研' || preset.roles.includes('独立复核') && roles.length > 1 || (chosen === '写作' && facts.constraints > 0)
  const reason = `目标${facts.words}词、${facts.branches}个关联/分支、${facts.constraints}项约束、${facts.domains}个专业面；按${chosen}预设取${roles.length}角色（上限${MAX_ROLES}）。${independent ? '独立检索、论证或核验单列。' : '单责任面优先；需要独立验收时再拆分。'}${preset.goal}。预设风险提示：${preset.risk}。${resolvedMode === '亲自执行' && roles.length > 1 ? '主代理亲自执行，独立角色不因此被取消。' : ''}${parallel === false && roles.length > 1 ? 'parallel=false：保留角色分工，串行执行。' : ''}`
  const plan = { kind: chosen, mode: resolvedMode, roles, reason, independent }
  const roleKey = { 开发: '1', 科研: '6', 写作: '2', 调研: '4', 辩论: '5' }[chosen] ?? '0'
  const advice = skillAdvice(config, roleKey, text, [])
  if (!advice.hints.length) return plan
  const hints = advice.hints.map(h => `主管分工提示：${h}`)
  return { ...plan, hints, reason: `${reason} 能力缺口提示：${hints.join(' ')}` }
}

function validCount(value) {
  return Number.isFinite(value) && value >= 0
}

function median(values) {
  if (!values.length) return null
  const sorted = values.slice().sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function observations(samples) {
  if (!Array.isArray(samples)) throw new TypeError('samples 须为数组')
  return samples.filter(s => s && typeof s.route === 'string' && s.route.length > 0 && typeof s.kind === 'string'
    && Number.isFinite(s.at) && validCount(s.ms) && validCount(s.rework) && (s.tokens==null||validCount(s.tokens)))
}

function routeKey(sample) {
  return JSON.stringify([sample.kind, sample.route])
}

function bucket(samples, now) {
  const groups = new Map()
  for (const sample of observations(samples)) {
    const key = routeKey(sample)
    if (!groups.has(key)) groups.set(key, { kind: sample.kind, route: sample.route, rows: [] })
    groups.get(key).rows.push(sample)
  }
  const result = new Map()
  for (const [key, group] of groups) {
    // Half-life 30 days: recent independent results count more, without hiding missing evaluations.
    const evaluated = group.rows.filter(s => typeof s.passed === 'boolean').map(s => ({ ...s, weight: 2 ** (-Math.max(0, now - s.at) / HALF_LIFE_MS) }))
    const passed = evaluated.filter(s => s.passed === true)
    const weight = evaluated.reduce((sum, s) => sum + s.weight, 0)
    result.set(key, { ...group, evaluated, passed, weight })
  }
  return result
}

export function profiles(samples, now = Date.now()) {
  if (!Number.isFinite(now)) throw new TypeError('now 须为有限毫秒时间戳')
  return [...bucket(samples, now).values()].map(g => {
    const n = g.evaluated.length
    const rate = n ? weightedRate(g) : null
    const confidence = g.weight / (g.weight + LAPLACE_PRIOR)
    const latency = median(g.evaluated.map(s => s.ms))
    const score = rate == null ? 0 : Math.round(100 * routeScore(g))
    return { route: g.route, kind: g.kind, n, rate, ms: latency, score, tokens: unitCost(g), weight: g.weight, confidence }
  }).sort((a, b) => a.kind.localeCompare(b.kind) || a.route.localeCompare(b.route))
}

export function rankRoutes(rows, kind, samples, now = Date.now()) {
  if (!Array.isArray(rows)) throw new TypeError('rows 须为数组')
  const stats = new Map([...bucket(samples, now).values()].filter(g => g.kind === kind).map(g => [g.route, g]))
  // Opaque grade is a hard partition; no canonical ordering of grades is assumed.
  const byGrade = new Map()
  for (const row of rows) {
    if (!byGrade.has(row.grade)) byGrade.set(row.grade, [])
    byGrade.get(row.grade).push(row)
  }
  const result = []
  for (const group of byGrade.values()) {
    result.push(...group.slice().sort((a, b) => {
      const x = stats.get(a.id), y = stats.get(b.id)
      const rx = x?.evaluated.length ? x : null, ry = y?.evaluated.length ? y : null
      // Unmeasured, or only pending/null observations, stays neutral behind measured routes.
      if (Boolean(rx) !== Boolean(ry)) return rx ? -1 : 1
      if (rx && ry) {
        const delta = routeScore(ry) - routeScore(rx)
        if (delta) return delta
      }
      const expiry=r=>r.quotaExpiry>now&&r.quotaExpiry-now<=86400000?r.quotaExpiry:Infinity
      return expiry(a)-expiry(b)||0
    }))
  }
  return result
}

export function retrospect({ samples = [], tokens, rework, duplicates, kind } = {}) {
  const notes = []
  if (!Array.isArray(samples)) throw new TypeError('samples 须为数组')
  const rows = observations(samples).filter(s => kind == null || s.kind === kind)
  const passed = rows.filter(s => s.passed === true).length
  const failed = rows.filter(s => s.passed === false).length
  const pending = rows.filter(s => s.passed == null).length
  if (rows.length) {
    const reworked = rows.reduce((sum, s) => sum + s.rework, 0)
    notes.push(`已核验 ${passed} 次通过、${failed} 次未通过，另有 ${pending} 次未评价。`)
    notes.push(`样本返工共 ${reworked} 轮；重复劳动仅作历史观测，复用前核对目标与证据。`)
    if (pending < rows.length) {
      if (passed === 0) notes.push('暂无已核验通过；建议缩小任务、补充验收条件后试跑，不据此升档。')
      else if (passed / (passed + failed) < 0.8 || reworked > 0) notes.push('有返工或未通过记录；建议补充验收样本，优先改善验收条件。')
      else notes.push('现有验收样本通过且无返工；维持当前分工，继续观察。')
    }
  } else notes.push('当前范围没有可比较样本，先留作探索性分工。')
  if (validCount(rework) && validCount(rows.length) && rework > 0) notes.push(`累计返工 ${rework} 轮；先修订验收契约，再决定是否升档。`)
  if (validCount(duplicates) && duplicates > 0) notes.push(`重复劳动 ${duplicates} 次；复用成果或合并任务，避免额外派遣。`)
  if (validCount(tokens) && tokens > 0) notes.push(`累计消耗 ${tokens} tokens；比较同档等量样本的单位成本，不以低价替代质量。`)
  if (!rows.length && !(validCount(tokens) && tokens > 0) && !(validCount(rework) && rework > 0) && !(validCount(duplicates) && duplicates > 0)) notes.push('尚无足够数据给出经验是否有效的建议。')
  return notes
}
