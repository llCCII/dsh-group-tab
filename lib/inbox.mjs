import {join,isAbsolute} from 'node:path'
import {mkdirSync,lstatSync,openSync,fstatSync,closeSync,readSync,writeFileSync,renameSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
export const desktop={doubao:'豆包',workbuddy:'WorkBuddy',traecn:'TRAE CN',minimax:'MiniMax',chatgpt:'ChatGPT',dumate:'DuMate',autoclaw:'AutoClaw',gemini:'Gemini',zhipu:'智谱',qwen:'千问'}
import {profileDir} from './profile.mjs'
export function folder(id,create=false){
  const root=profileDir()
  if(!root||!isAbsolute(root)||!Object.hasOwn(desktop,id.slice(3))||!id.startsWith('ai-'))throw Error('无效应用')
  let p=root
  for(const part of ['workgroup-mail',id]){
    p=join(p,part)
    if(create)try{mkdirSync(p,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
    if(!lstatSync(p).isDirectory())throw Error('非本地目录')
  }
  return p
}
export function postMail(id,text){
  if(typeof text!=='string'||!text.trim()||text.length>100000)throw Error('无效消息')
  const key=randomUUID(),p=join(folder(id),key)
  writeFileSync(p+'.tmp',text,{flag:'wx',mode:0o600});renameSync(p+'.tmp',p+'.task.txt');return key
}
export function reply(id,key){
  if(typeof key!=='string'||!/^[-a-f0-9]{36}$/.test(key))throw Error('无效编号')
  const p=join(folder(id),key+'.reply.txt'),s=lstatSync(p,{throwIfNoEntry:false})
  if(!s)return null
  if(!s.isFile()||s.nlink!==1||s.size>65536)throw Error('无效回复')
  const fd=openSync(p,'r')
  try{const t=fstatSync(fd);if(t.dev!==s.dev||t.ino!==s.ino||t.nlink!==1||t.size!==s.size)throw Error('文件已变化')
    const b=Buffer.alloc(t.size);return readSync(fd,b)===t.size?b.toString().trim()||null:null
  }finally{closeSync(fd)}
}
export async function exchange(id,text,signal){
  const key=postMail(id,text)
  while(true){await delay(750,null,{signal});const out=reply(id,key);if(out)return out}
}
