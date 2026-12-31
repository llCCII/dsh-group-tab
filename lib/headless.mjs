import {delimiter,isAbsolute,join} from 'node:path'
import {statSync,realpathSync} from 'node:fs'
import {createHash} from 'node:crypto'
const specs=[['traecli','TRAE CLI','acp serve'],['gemini','Gemini CLI','--acp','@google/gemini-cli/dist/index.js'],['qwen','Qwen Code','--acp','@qwen-code/qwen-code/cli.js'],['codebuddy','WorkBuddy Code CLI','--acp'],['dumate','DuMate OpenCode','acp']]
function localFile(path){
  if(!path||!isAbsolute(path)||/^[/\\]{2}/.test(path))return
  try{const p=realpathSync(path),st=statSync(p);if(st.isFile()&&!/^[/\\]{2}/.test(p)&&(process.platform==='win32'||st.mode&0o111))return p}catch{}
}
export function detect(){
  const win=process.platform==='win32',dirs=[...new Set((process.env.PATH||'').split(delimiter).filter(p=>isAbsolute(p)&&!/^[/\\]{2}/.test(p)&&p!==process.cwd()))].slice(0,128)
  function find(name){for(const d of dirs)try{const p=join(d,name);if(statSync(p).isFile()&&(win||statSync(p).mode&0o111))return realpathSync(p)}catch{}}
  const node=win&&find('node.exe')
  return specs.map(([cmd,name,args,entry])=>{
    const id='ai-bg'+cmd,override=['traecli','codebuddy','dumate'].includes(cmd)&&process.env['WORKGROUP_'+cmd.toUpperCase()+'_EXE']
    let bin,script
    if(override){
      const allowed={traecli:/\\(?:traecli|traex)\.exe$/i,codebuddy:/\\(?:codebuddy|cbc)\.exe$/i,dumate:/\\dumate-opencode\.exe$/i}
      bin=localFile(override)
      if(!bin||win&&!allowed[cmd].test(bin))return {id,name,cmd,invalidPath:true}
    }else{
      const programs=win&&process.env.LOCALAPPDATA&&join(process.env.LOCALAPPDATA,'Programs')
      bin=find((cmd==='dumate'?'dumate-opencode':cmd)+(win?'.exe':''))
      if(!bin&&win&&cmd==='traecli')bin=find('traex.exe')||localFile(programs&&join(programs,'TraeCLI/bin/traex.exe'))
      if(!bin&&win&&cmd==='dumate')bin=localFile(programs&&join(programs,'DuMate/resources/extra-resource/opencode/bin/dumate-opencode.exe'))
      if(!bin&&node&&cmd==='codebuddy'&&process.env.WORKGROUP_CODEBUDDY_JS){
        script=localFile(process.env.WORKGROUP_CODEBUDDY_JS)
        if(!script||!/[\\/]codebuddy-lite-wb\.mjs$/i.test(script))return {id,name,cmd,invalidPath:true}
      }else script=!bin&&node&&entry&&find(join('node_modules',entry))
    }
    if(!bin&&!script)return {id,name,cmd}
    const launch={exe:bin||node,args:[...script?[script]:[],...args.split(' ')]}
    return {id,name,cmd,launch,pin:createHash('sha256').update(JSON.stringify(launch)).digest('hex')}
  })
}
export function resolveLaunch(id,pin){const p=detect().find(x=>x.id===id);if(!p?.launch||p.pin!==pin)throw Error('请重新确认启动路径');return p.launch}
