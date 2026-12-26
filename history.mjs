import {readFile,stat,mkdir,rename,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
const safe=id=>typeof id==='string'&&/^session-[a-z0-9-]{8,80}$/i.test(id)
const phases={complete:'目标已完成',blocked:'受阻',paused:'已暂停',active:'进行中'}
export function role(label){
 for(const [r,re] of [['复核员',/复算|核验|复核|审查|校验|核对|验证/],['报告撰写',/讲稿|总结|报告|论文/],['绘图师',/图表|画图|绘图/],['数据分析师',/数据|统计|分析/],['工程师',/实现|代码|修复|脚本/]])if(re.test(label))return r
 return '协作成员'
}
export function archive(home,redact){
 const locks=new Map(),cache=new Map()
 const clean=s=>typeof s==='string'?redact(s).replace(/\s+/g,' ').trim().slice(0,150):''
 async function update(id,events){
  const dir=join(home,'storages','workgroup-desk'),file=join(dir,id+'.json'),source=join(home,'storages','session_projcache','sessions',id+'.json')
  let old={root:id,items:[]},rows,stamp
  try{old=JSON.parse(await readFile(file,'utf8'));if(old.root!==id||!Array.isArray(old.items))throw Error('archive')}catch(e){if(e.code!=='ENOENT')throw e}
  try{stamp=(await stat(source)).mtimeMs;if(stamp!==cache.get(id))rows=JSON.parse(await readFile(source,'utf8')).record.rows}catch(e){if(e.code!=='ENOENT')throw e}
  const items=new Map(old.items.map(x=>[x.id,x]))
  function add(key,at,kind,text,extra={}){if(Number(at)>0&&text)items.set(key,{id:key,at:Number(at),kind,text,...extra})}
  function child(x,at){if(x?.childId&&x.label)add('member:'+x.childId,x.childCreatedAt||at,'member',clean(x.label),{sid:x.childId,role:role(x.label)})}
  for(const e of events){
   if(e.type==='subagent/catalog')child(e.data,e.time)
   if(e.type==='assistant/message'&&!e.data?.interrupted&&e.data?.message?.source?.kind==='model'){
    const parts=e.data.message.content
    if(Array.isArray(parts)&&!parts.some(b=>b.type==='tool-call')){
     const text=clean(parts.find(b=>b.type==='text')?.text)
     if(text&&!text.startsWith('<'))add('reply:'+e.time,e.time,'reply',text)
    }
   }
  }
  for(const x of rows?.subagentCatalog?.val?.head?.values||[])child(x)
  const current=rows?.goal?.val?.current,g=current?.goal
  if(g?.id&&phases[g.phase]){
   add('start:'+g.id,current.createdAt,'start',clean(g.objective),{task:g.id})
   add('state:'+g.id,current.updatedAt,'state',phases[g.phase],{task:g.id,phase:g.phase})
  }
  const all=[...items.values()].sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id))
  const data={root:id,items:all}
  if(JSON.stringify(data)!==JSON.stringify(old)){
   await mkdir(dir,{recursive:true});const tmp=file+'.'+randomUUID()+'.tmp'
   await writeFile(tmp,JSON.stringify(data),{flag:'wx',mode:0o600});await rename(tmp,file)
  }
  if(stamp)cache.set(id,stamp)
  return data
 }
 return (id,events=[])=>{
  if(!safe(id))return Promise.reject(Error('invalid root'))
  const next=(locks.get(id)||Promise.resolve()).catch(()=>{}).then(()=>update(id,events))
  locks.set(id,next);return next.finally(()=>{if(locks.get(id)===next)locks.delete(id)})
 }
}
