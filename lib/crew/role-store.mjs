import {createHash,randomUUID} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync,renameSync} from 'node:fs'
import {join} from 'node:path'
import {roleIndex} from './role-index.mjs'

export const roleKey=id=>/^dsh-default-0[0-68]$/.test(id)?id.slice(-1):null
const digest=s=>createHash('sha256').update(s).digest('hex').slice(0,32)
const day=86400000
export function roleStore(dir,config){
  const folder=join(dir,'skill-index'),path=join(folder,'outcomes.json')
  let history=[],warning='',dirty=false,signature='',indexes=new Map()
  try{
    const rows=JSON.parse(readFileSync(path,'utf8'))
    if(!Array.isArray(rows))throw Error()
    history=rows.slice(-2000).filter(r=>r&&typeof r.task==='string'&&typeof r.id==='string'&&Number.isFinite(r.at)&&r.at>=Date.now()-30*day)
  }catch(e){if(e.code!=='ENOENT')warning='岗位反馈文件异常，保留原件，暂停写入'}
  const atomic=(file,data)=>{
    const tmp=file+'.'+randomUUID()+'.tmp'
    writeFileSync(tmp,data,{flag:'wx',mode:0o600});renameSync(tmp,file)
  }
  function record(role,key,ids,outcome){
    if(!role||warning||!ids?.length)return
    const task=digest(key),at=Date.now()
    for(const id of new Set(ids)){
      if(!config().catalog.has(id))continue
      const old=history.find(x=>x.task===task&&x.role===role&&x.id===id)
      if(old&&(old.outcome===outcome||outcome==='loaded'))continue
      if(old)history.splice(history.indexOf(old),1)
      history.push({task,role,id,at,outcome});dirty=true
    }
    if(dirty)history=history.filter(x=>at-x.at<=30*day).slice(-2000)
  }
  let lastConfig,dayKey
  function refresh(){
    const cfg=config(),today=Math.floor(Date.now()/day)
    if(lastConfig===cfg&&!dirty&&dayKey===today)return
    const key=digest(JSON.stringify([today,cfg.roles,[...cfg.catalog],history]))
    if(signature!==key){
      indexes=new Map(['0',...cfg.roles.map(r=>r.key)].map(k=>[k,roleIndex(cfg,k,history)]))
      mkdirSync(folder,{recursive:true})
      if(dirty&&!warning)atomic(path,JSON.stringify(history))
      for(const [role,tiers] of indexes){
        const sub=join(folder,'dsh-default-0'+role);mkdirSync(sub,{recursive:true})
        for(const [tier,ids] of Object.entries(tiers)){
          const file=join(sub,tier.toUpperCase()+'.md')
          const text=['# '+(cfg.names[role]||'主控')+' · '+tier+'（自动生成，候选不等于已加载）',...ids.map(id=>'- `'+id+'` '+String(cfg.catalog.get(id)||'').replace(/\s+/g,' ').slice(0,110)),''].join('\n')
          let old;try{old=readFileSync(file,'utf8')}catch(e){if(e.code!=='ENOENT')throw e}
          if(old!==text)atomic(file,text)
        }
      }
      signature=key
    }
    lastConfig=cfg;dayKey=today;dirty=false
  }
  let error=''
  function flush(){try{refresh();error=''}catch{error='岗位索引未写入，已退回内存目录'}}
  return {record,flush,get history(){return history},get warning(){return warning||error},folder,
    list(role){return indexes.get(role)??roleIndex(config(),role,history)}}
}
