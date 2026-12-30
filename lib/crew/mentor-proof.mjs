// mentor-proof.mjs — 严格多类型自动验收判定。
// 只采信两类证据：① 真·单项测试命令的通过摘要；② 可靠结构化工具结果（Office 渲染校验、
// 审稿、建模门 fig_gate/paper_gap、独立子任务结果）。裸文本「PASS / 通过 / 全部通过」、
// 零测试、失败、复合命令、仅保存/仅启动一律不算证据。
import {createHash} from 'node:crypto'

const hash=x=>createHash('sha256').update(x).digest('hex').slice(0,24)

// 通过摘要必须带明确正数计数，避免 grep/echo 一个 PASS 冒充验收。
export const proof=/^\s*(?:Tests?:\s+[1-9]\d* passed\b|test result: ok\. [1-9]\d* passed; 0 failed\b|ok\s+\S+\s+(?:\d+(?:\.\d+)?s|\(cached\))\s*$|Passed!\s+-\s+Failed:\s*0,\s+Passed:\s*[1-9]|PASS(?:ED)?:\s*[1-9]\d*\s+tests?\b|(?:#|ℹ)\s*pass\s+[1-9]\d*|(?:=+\s*)?[1-9]\d* (?:tests? )?passed\b)/im

// 复合命令：分号、管道、&&、重定向、命令替换一律不认（单 & 调用操作符先剥离再判）。
const compound=/[;|<>`$\r\n]|&&|\s-(?:e|c|p|eval|print)\b|\b(?:then|else|foreach)\b/i

function firstToken(s){
 const q=s[0]
 if(q==='"'||q==="'"){const j=s.indexOf(q,1);if(j>0)return [s.slice(1,j),s.slice(j+1).trim()]}
 const m=s.match(/^(\S+)\s*([\s\S]*)$/)
 return m?[m[1],m[2]]:[s,'']
}
const baseName=tok=>{const p=tok.split(/[\\/]/);return (p[p.length-1]||'').toLowerCase()}

// 单项测试命令：绝对路径解释器（node / python.exe / py）+ 测试脚本、-m pytest/unittest、
// 或 npm test 类。PowerShell 的 `& 'D:/python.exe' -m pytest` 也认。
export function testCommand(b){
 const raw=b?.arguments
 let args=raw
 if(typeof raw==='string'){try{args=JSON.parse(raw)}catch{return {gate:'reject'}}}
 if(!args||typeof args!=='object')return {gate:'reject'}
 if(!Object.prototype.hasOwnProperty.call(args,'command'))return {gate:'unknown'}
 let cmd=String(args.command||'').trim()
 if(!cmd)return {gate:'unknown'}
 if(/^&\s+/.test(cmd))cmd=cmd.replace(/^&\s+/,'').trim() // PowerShell 调用操作符，非复合
 if(compound.test(cmd))return {gate:'reject'}
 const [tok,rest0]=firstToken(cmd)
 const rest=rest0.replace(/^-(?:\d+(?:\.\d+)?|V:[\d.]+)\s+/,'') // py 启动器版本开关
 const bn=baseName(tok)
 let okcmd=false
 if(/^node(?:\.exe)?$/.test(bn)){
  okcmd=/^(?:--test\b|-m\s+(?:pytest|unittest)\b)/i.test(rest)||/(?:^|\s)[^\s]*\b(?:test|check|verify|spec)[^\s]*\.(?:m?js|cjs)\b/i.test(rest)
 }else if(/^(?:py|python[0-9.]*)(?:\.exe)?$/.test(bn)){
  if(/^(?:fig_gate|paper_gap)\.py$/i.test(baseName(firstToken(rest)[0])))return {gate:'modeling'}
  okcmd=/^-m\s+(?:pytest|unittest)\b/i.test(rest)||/(?:^|\s)[^\s]*\b(?:test|check|verify|spec|validate)[^\s]*\.py\b/i.test(rest)
 }
 if(!okcmd)okcmd=/^(?:npm|pnpm|yarn|cargo|go|dotnet)(?:\s+run)?\s+test\b/i.test(cmd)||/^pytest\b/i.test(cmd)
 if(!okcmd)return {gate:'reject'}
 return {gate:'ok',key:hash([b.name,args.workdir||'',cmd].join('\n'))}
}
export function testKey(b){return testCommand(b).key}

const officeName=/^(?:document_(?:render|convert|recalculate)|office_template(?:_write)?|pptx_master_(?:export|revise_deck|apply_native_file)|pptd_(?:render|check)|cell_ppt)/i
const modelingName=/fig_?gate|figure_gate|paper[_-]?gap|gap_score|modeling_?gate|modeling-group/i
const reviewName=/^(?:cell[-_]?review(?:er)?|reviewer|review)(?:$|[-_])/i
const subtaskName=/^(?:subagent|subagent_fork|workflow)$/i

export function structuredKind(name){
 const n=String(name||'')
 if(!n)return
 if(officeName.test(n))return 'office'
 if(modelingName.test(n))return 'modeling'
 if(reviewName.test(n))return 'review'
 if(subtaskName.test(n))return 'subtask'
}

// 任何结构化结果都先过这层硬失败词：命中即拒绝，不被下面的宽松规则救回。
const hardFail=/(?:not\s+passed|not\s+a\s+pass|needs?[_\s-]?revision|未通过|不通过|打回|failed\s*[:：]\s*[1-9]|[1-9]\d*\s*(?:tests?\s+)?failed\b|\bfail(?:ed|ure)?\b\s*[:：]?\s*[1-9])/i

const BADSTATE=/^(?:fail(?:ed|ure)?|error|needs?[_-]?revision|blocked|reject(?:ed)?|incomplete|not[_-]?passed)$/i

// JSON 结果：只有「正数通过计数 + 零失败」或「总数>0 且零失败」可放行；
// 单独的 ok:true / errors:0 / DONE 都不算验收。
function jsonVerdict(text){
 const s=String(text||'').trim()
 for(const cand of [s,s.split('\n').pop()]){
  let o;try{o=JSON.parse(cand)}catch{continue}
  if(!o||typeof o!=='object'||Array.isArray(o))continue
  for(const k of ['status','state','result','verdict']){
   if(typeof o[k]==='string'&&BADSTATE.test(o[k].trim()))return false
  }
  if(o.ok===false||o.success===false||o.pass===false||o.passed===false)return false
  const num=(...ks)=>{for(const k of ks){const v=o[k];if(typeof v==='number'&&Number.isFinite(v))return v}return null}
  const pass=num('passed','passes','pass','successes','succeeded','okCount','checksPassed','numPassed','passing')
  const fail=num('failed','failures','errors','errorCount','error_count','blocks','block','numFailed','numErrors')
  const total=num('total','tests','count','checks','cases','assertions','numTotal')
  if(fail!==null&&fail>0)return false
  if(fail===0&&(pass!=null?pass>0:total>0))return true
 }
 return false
}

// Office：保存/导出本身不算验收；必须有渲染或校验证据且零问题。
const offArtifact=/(?:pages?|slides?|sheets?|\.(?:docx|pptx|xlsx|pdf)\b|页|张幻灯片|工作表)/i
const offVerify=/(?:render(?:ed|ing)?\b[^\n]*(?:ok|clean|no\s+error)|render(?:ed)?["']?\s*[:：=]\s*true|render(?:ed)?\s+[1-9]\d*\s+pages?|pages?\s+(?:ok|verified|checked?|rendered)|layout\s+(?:ok|verified)|no\s+errors?|0\s+errors?|zero\s+errors?|errors?["']?\s*[:：=]\s*0\b|校验通过|渲染(?:检查)?(?:通过|无异常|无错误)|无错误|无异常|检查通过)/i
const offBad=/(?:[1-9]\d*\s*errors?|errors?\s*[:：=]\s*[1-9]|有[^\n]{0,6}错误)/i

function officePass(t){
 if(/(?:未渲染|未校验|未检查|not rendered|render failed|"(?:rendered|ok|success)"\s*:\s*false|"(?:errors|failed)"\s*:\s*[1-9]|\b0 pages?\b)/i.test(t))return false
 return /(?:rendered|layout|verified|checked|渲染|校验|检查)/i.test(t)&&offArtifact.test(t)&&offVerify.test(t)&&!offBad.test(t)
}

function modelingPass(t){
 if(/(?:BLOCK\s*[:：]?\s*[1-9]|[1-9]\d*\s*(?:个)?\s*BLOCK|needs_revision|未通过)/i.test(t))return false
 if(/\bBLOCK\b|fig[_\s-]?gate/i.test(t))return /BLOCK\s*[:：]?\s*0\b|(?:^|\s)0\s*BLOCK|全部通过|all\s+(?:checks?\s+)?passed/i.test(t)
 if(/gap[_\s-]?score|paper[_\s-]?gap/i.test(t))return /converg(?:ed|ence)|gap[_\s-]?score\s*[:：=]\s*0(?:\.0+)?\b|no\s+(?:further\s+)?improvement|无(?:进一步)?(?:改善|差距)|[:：]\s*PASS\b/i.test(t)
 return /(?:^|\n)\s*PASS\b|全部通过|all\s+(?:checks?\s+)?passed/i.test(t)
}

// 结构化工具自身的成功语义；宁可少认，不认「done / 保存 / 已启动」这类空话。
export function acceptStructured(kind,text){
 const t=String(text||'');if(!t.trim())return false
 if(hardFail.test(t))return false
 if(kind==='office')return officePass(t)
 if(kind==='modeling')return modelingPass(t)
 if(kind==='review')return /(?:^|[^a-z])(?:PASS|passed|approve[d]?|通过)(?:[^a-z]|$)/i.test(t)&&!/(?:BLOCK|FAIL|needs_revision|不通过|打回|reject)/i.test(t)
 if(kind==='subtask')return /(?:^|[\s【\[])(?:PASS|passed|通过)(?:$|[\s】\]，,。.：:])/i.test(t)&&!/(?:started|running|queued|已启动|运行中|job\s*id|task\s*id|失败)/i.test(t)
 if(jsonVerdict(t))return true
 return false
}
export const failure=/^\s*(?:FAIL(?:ED|URE)?\b(?![ :]*0\b)|(?:#|ℹ)\s*fail\s+[1-9]|not ok\b|AssertionError|Error:|测试失败|验证失败)|\b[1-9]\d* (?:tests? )?(?:failed|errors?)\b|\[exit code: (?!0\])|未通过/im
