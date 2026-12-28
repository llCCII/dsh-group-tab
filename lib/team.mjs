import {readFileSync,readdirSync,openSync,readSync,closeSync,fstatSync,existsSync} from 'node:fs'
import {join} from 'node:path'
export const standard={1:'开发工程师',2:'内容创作者',3:'视觉设计师',4:'信息研究员',5:'质量审核员',6:'数据分析师',8:'演示设计师'}
const valid=/^[\p{L}\p{N}_.-]{1,24}$/u
const skill=/^[a-z0-9][a-z0-9_-]{0,63}$/i
const values=(x,re)=>Array.isArray(x)?[...new Set(x.filter(v=>typeof v==='string'&&re.test(v)))].slice(0,16):[]
let cached
export function teamConfig(home=process.env.DSH_HOME){
  if(cached&&cached.home===home&&cached.until>Date.now())return cached.value
  let cfg={},warning=''
  if(home)try{const raw=readFileSync(join(home,'workgroup-team.json'),'utf8');if(raw.length>65536)throw Error();cfg=JSON.parse(raw.replace(/^\uFEFF/,''));if(!cfg||typeof cfg!=='object'||Array.isArray(cfg))throw Error()}catch(e){cfg={};if(e.code!=='ENOENT')warning='团队配置异常，使用通用预设'}
  const names={...standard},roles=[]
  for(const [key,base] of Object.entries(standard)){
    const r=cfg.roles?.[key],name=typeof r?.name==='string'&&valid.test(r.name)?r.name:base
    names[key]=name;roles.push({key,name,base,keywords:values(r?.keywords,valid),skills:values(r?.skills,skill)})
  }
  if(new Set(Object.values(names)).size!==roles.length||Object.values(names).includes('主控')){warning='角色名重复，使用通用名称';Object.assign(names,standard);for(const r of roles)r.name=r.base}
  const catalog=new Map()
  if(home)try{const dir=join(home,'skills');for(const key of readdirSync(dir).filter(k=>skill.test(k)).slice(0,512)){
    let fd;try{fd=openSync(join(dir,key,'SKILL.md'),'r');if(!fstatSync(fd).isFile())continue
      const buf=Buffer.alloc(4096),head=buf.toString('utf8',0,readSync(fd,buf)).replace(/^\uFEFF/,'').match(/^---\r?\n([\s\S]*?)\r?\n---/s)?.[1]
      if(!head||/^disable-model-invocation:\s*true/im.test(head))continue
      const name=head.match(/^name:\s*['"]?([\w-]+)/m)?.[1];if(!name||!skill.test(name)||name!==key)continue
      catalog.set(name,head.match(/^description:[ \t]*(.*)/m)?.[1]?.slice(0,360)||'')
    }catch{}finally{if(fd!=null)closeSync(fd)}
  }}catch{}
  if(process.resourcesPath&&existsSync(join(process.resourcesPath,'app','node_modules','@deepseek-ai','dsh-skill-office','assets','office','SKILL.md')))catalog.set('office','Office')
  const cap=cfg.policy?.maxParallel,maxParallel=Number.isInteger(cap)&&cap>=1&&cap<=8?cap:8
  const extensions=values(cfg.extensions,skill).filter(x=>catalog.has(x))
  const value={names,roles,catalog,extensions,maxParallel,warning};cached={home,value,until:Date.now()+15000};return value
}
export function skillChoices(config,number,goal,preferred){
  const r=config.roles.find(x=>x.key===String(number)),text=String(goal).toLowerCase()
  const matched=[],terms={1:['编程','后端','前端','代码'],2:['公文','报告','文档','写作'],3:['绘图','配图','可视化'],4:['调研','搜索','检索'],5:['审稿','复核','审查'],6:['分析数据','统计分析','数据分析'],8:['ppt','演示文稿','幻灯片']}
  for(const [id,desc] of config.catalog){
    if(new RegExp('(?:^|[^a-z0-9_-])'+id+'(?:$|[^a-z0-9_-])','i').test(text))matched.unshift(id)
    else if(r&&[r.base,...r.keywords,...(terms[number]||[])].some(k=>text.includes(k.toLowerCase())&&desc.toLowerCase().includes(k.toLowerCase()))&&desc.toLowerCase().split(/[\s，。；、,;：:]+/u).some(w=>w.length>=4&&text.includes(w)))matched.push(id)
  }
  return [...new Set([...(r?.skills||[]),...preferred,...matched.slice(0,3)])].filter(x=>config.catalog.has(x)).slice(0,8)
}
