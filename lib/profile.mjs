import {basename,dirname,isAbsolute,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {readdirSync,realpathSync} from 'node:fs'
export function profileDir(env=process.env,source=fileURLToPath(import.meta.url)){
  if(env.DSH_PROFILE_DIR&&isAbsolute(env.DSH_PROFILE_DIR))return env.DSH_PROFILE_DIR
  if(env.DSH_HOME&&isAbsolute(env.DSH_HOME)&&/^[\w-]+$/.test(env.DSH_PROFILE||''))return join(env.DSH_HOME,'profiles',env.DSH_PROFILE)
  for(let d=dirname(source);d!==dirname(d);d=dirname(d))if(basename(dirname(d))==='profiles'){
    if(!basename(d).startsWith('.'))return d
    const root=dirname(d),matches=[]
    for(const name of readdirSync(root,{withFileTypes:true}))if(name.isDirectory()&&!name.name.startsWith('.'))try{
      const p=join(root,name.name)
      if(realpathSync(join(p,'node_modules','dsh-workgroup-room3','lib','profile.mjs'))===source)matches.push(p)
    }catch{}
    if(matches.length===1)return matches[0]
  }
}
