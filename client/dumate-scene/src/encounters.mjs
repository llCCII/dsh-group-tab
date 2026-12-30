// Visual-only office encounters. No state changes in the host.
import { STAGE, WALLS, obstacleBoxes, pointAlong, polylineLength } from './geometry.mjs'
import { bubbleDuration } from './bubbles.mjs'

const obstacles = [...WALLS, ...obstacleBoxes()].map(r=>r.x1===undefined?{x1:r.x,y1:r.y,x2:r.x+r.w,y2:r.y+r.h}:r)
const inBox=(b,x,y,m)=>x>b.x1-m&&x<b.x2+m&&y>b.y1-m&&y<b.y2+m
const badState = new Set(['quota','token-limit','offline','limited','failed','blocked'])
const STEP = 8, W = 90, H = 58
const key = (x,y) => x + W*y
const cell = (x,y) => y >= 0 && y < H && x >= 0 && x < W
const grid = n => [n % W * STEP + 4, Math.floor(n / W) * STEP]
const occupied = (x,y,margin=6) => x < 12 || x > STAGE.w - 12 || y < 42 || y > STAGE.h - 6 ||
  obstacles.some(b=>inBox(b,x,y,margin))
const dist = (a,b) => Math.hypot(a.x-b.x, a.y-b.y)

function clearSegment(a,b) {
  const steps=Math.max(1,Math.ceil(Math.hypot(a[0]-b[0],a[1]-b[1])/4))
  for(let i=0;i<=steps;i++){
    if(occupied(a[0]+(b[0]-a[0])*i/steps,a[1]+(b[1]-a[1])*i/steps))return false
  }
  return true
}

// Keep the brief egress from a seated anchor separate: only that seat may be crossed.
function exitOf(a) {
  if(!occupied(a.x,a.y))return [a.x,a.y]
  const origin=obstacles.filter(b=>inBox(b,a.x,a.y,6))
  const directions=[[0,1],[-1,0],[1,0],[0,-1],[-1,1],[1,1],[-1,-1],[1,-1]]
  for(let n=10;n<=92;n+=2)for(const [dx,dy] of directions){
    const p=[a.x+n*dx,a.y+n*dy]
    if(occupied(...p))continue
    let clear=true
    for(let d=4;d<n;d+=4)if(obstacles.some(b=>!origin.includes(b)&&inBox(b,a.x+d*dx,a.y+d*dy,5))){clear=false;break}
    if(clear)return p
  }
  return null
}

function route(start, finish) {
  const near = p => {
    const cells=[]
    const x=Math.floor(p[0]/STEP), y=Math.floor(p[1]/STEP)
    for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
      if(!cell(x+dx,y+dy))continue
      const k=key(x+dx,y+dy), q=grid(k)
      if(clearSegment(p,q))cells.push(k)
    }
    return cells.sort((a,b)=>Math.hypot(grid(a)[0]-p[0],grid(a)[1]-p[1])-Math.hypot(grid(b)[0]-p[0],grid(b)[1]-p[1]))
  }
  if(clearSegment(start,finish))return [start,finish]
  const starts=near(start), ends=new Set(near(finish))
  if(!starts.length||!ends.size)return null
  const prev=new Map(), pending=[]
  for(const n of starts){pending.push(n);prev.set(n,-1)}
  for(let i=0;i<pending.length;i++){
    const n=pending[i], x=n%W,y=Math.floor(n/W), p=grid(n)
    if(ends.has(n)){
      const path=[finish]
      for(let k=n;k!==-1;k=prev.get(k))path.push(grid(k))
      path.push(start);path.reverse()
      const compact=[path[0]]
      for(let from=0;from<path.length-1;){
        let j=path.length-1
        while(j>from+1&&!clearSegment(path[from],path[j]))j--
        compact.push(path[j]);from=j
      }
      return compact
    }
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
      if(!cell(x+dx,y+dy))continue
      const k=key(x+dx,y+dy)
      if(!prev.has(k)&&clearSegment(p,grid(k))){prev.set(k,n);pending.push(k)}
    }
  }
  return null
}

export function encounterPath(from,to,actors=[]) {
  const start=exitOf(from)
  if(!start)return null
  const stops=[]
  for(const dy of [0,10,18,28])for(const dx of [34,-34,42,-42,50,-50]) {
    const x=to.x+dx,y=to.y+dy
    if(occupied(x,y)||actors.some(a=>dist(a,{x,y})<27))continue
    stops.push({x,y,score:Math.abs(dx)+dy*.8+dist(from,{x,y})*.07})
  }
  for(const stop of stops.sort((a,b)=>a.score-b.score).slice(0,5)){
    const found=route(start,[stop.x,stop.y])
    if(found){const home=[from.x,from.y];return home.every((v,i)=>v===start[i])?found:[home,...found]}
  }
  return null
}

export const TRANSFER_MS = 520
export const RETURN_MS = 1200
export const createEncounters = () => ({ scope:null, hydrated:false, seen:new Set(), queue:[], active:[], routes:new Map() })
const board=e=>e?.mode==='board'&&e.from==null&&e.taskId!=null
const valid = e => e && typeof e.id==='string' && e.id && (board(e)||typeof e.from==='string'&&e.from) && typeof e.text==='string' && e.text.trim()
const alive = (a,hidden) => a && !hidden.has(a.id)
const mobile = a => a && !badState.has(a.member?.state)
const same = (a,b) => a?.x===b?.x&&a?.y===b?.y
const pair = (a,b) => !!(a.to&&b.to&&(a.from===b.from&&a.to===b.to||a.from===b.to&&a.to===b.from))
const matches=(now,original)=>now&&(board(original)?now.taskId===original.taskId:now.from===original.from&&now.to===original.to&&now.mode===original.mode)
const lock = (e,a) => board(e)||board(a)?board(e)&&board(a):e.from===a.from||e.from===a.to||e.to===a.from||!!e.to&&e.to===a.to
const hasSender=(e,actors,hidden)=>board(e)||alive(actors.get(e.from),hidden)
const boxOf=pts=>({minX:Math.min(...pts.map(p=>p[0]))-18,maxX:Math.max(...pts.map(p=>p[0]))+18,minY:Math.min(...pts.map(p=>p[1]))-22,maxY:Math.max(...pts.map(p=>p[1]))+22})
const collide=(a,b)=>a&&b&&a.minX<b.maxX&&a.maxX>b.minX&&a.minY<b.maxY&&a.maxY>b.minY

export function encounterClock(item,now) {
  return Math.max(0,(item.heldAt??now)-item.started-item.paused)
}
export function holdEncounter(engine,id,name,on,now) {
  const item=engine.active.find(x=>x.event.id===id)
  if(!item)return
  if(on)item.holds.add(name)
  else item.holds.delete(name)
  const holding=item.holds.size>0, el=encounterClock(item,now)
  if(holding&&item.heldAt==null&&el>=item.arrive&&el<item.readEnd)item.heldAt=now
  if(!holding&&item.heldAt!=null){item.paused+=Math.max(0,now-item.heldAt);item.heldAt=null}
}

export function syncEncounters(engine,{scope,events,actors,hidden=new Set(),reduced=false,now,walking}) {
  const inventory=new Map((events||[]).filter(valid).map(e=>[e.id,e]))
  if(!engine.hydrated||engine.scope!==scope){
    engine.hydrated=true;engine.scope=scope;engine.seen=new Set(inventory.keys());engine.queue=[];engine.active=[];engine.routes.clear()
    return
  }
  const byId=new Map(actors.map(a=>[a.id,a]))
  engine.queue=engine.queue.filter(e=>matches(inventory.get(e.id),e)&&hasSender(e,byId,hidden)).map(e=>inventory.get(e.id))
  engine.active=engine.active.filter(item=>{
    const e=item.event, from=byId.get(e.from), to=byId.get(e.to)
    return matches(inventory.get(e.id),e)&&hasSender(e,byId,hidden)&&(!item.to||alive(to,hidden))&&encounterClock(item,now)<item.end
  })
  for(const event of inventory.values()){
    if(engine.seen.has(event.id))continue
    engine.seen.add(event.id)
    if(event.animate!==false&&hasSender(event,byId,hidden)&&engine.queue.length<24)engine.queue.push(event)
  }
  for(const item of engine.active){
    if(!item.path||encounterClock(item,now)<item.readEnd||item.returnPath)continue
    const home=byId.get(item.mover), last=item.path[item.path.length-1], egress=exitOf(home)
    const back=egress&&!same(home,item.mover===item.event.from?item.from:item.to)?route(last,egress):null
    item.returnPath=back?[...back,[home.x,home.y]]:item.path.slice().reverse()
  }
  for(let i=0;i<engine.queue.length&&engine.active.length<3;){
    const event=engine.queue[i], from=byId.get(event.from), possible=byId.get(event.to)
    if(walking?.has(event.from)||walking?.has(event.to)){i++;continue}
    const to=alive(possible,hidden)?possible:null
    let reuse=null
    if(to)reuse=engine.active.find(x=>x.path&&pair(x.event,event)&&encounterClock(x,now)>=x.arrive+TRANSFER_MS&&encounterClock(x,now)>=x.readEnd&&encounterClock(x,now)<x.readEnd+170)
    if(engine.active.some(x=>x!==reuse&&lock(x.event,event))){i++;continue}
    let path=null
    if(!reduced&&mobile(from)&&mobile(to)){
      if(reuse)path=reuse.path
      else if(event.mode==='handoff'){
        const k=JSON.stringify([event.id,actors.map(a=>[a.id,a.x,a.y])])
        if(!engine.routes.has(k)){
          if(engine.routes.size>64)engine.routes.clear()
          engine.routes.set(k,encounterPath(from,to,actors))
        }
        path=engine.routes.get(k)
      }
    }
    const bounds=path?boxOf(path):null
    if(engine.active.some(x=>x!==reuse&&collide(x.bounds,bounds))){i++;continue}
    if(reuse)engine.active=engine.active.filter(x=>x!==reuse)
    const arrive=path&&!reuse?Math.max(1000,Math.min(1900,Math.round(polylineLength(path)*4.2))):0
    const transfer=path&&event.mode==='handoff'?TRANSFER_MS:0
    const readEnd=arrive+bubbleDuration(event.text)+transfer
    const mover=path?(reuse?.mover||event.from):null
    engine.queue.splice(i,1)
    engine.active.push({event,from:reuse?(event.from===reuse.event.from?reuse.from:reuse.to):from,to:reuse?(event.from===reuse.event.from?reuse.to:reuse.from):to,path,bounds,mover,reduced,arrive,transfer,readEnd,end:readEnd+(path?RETURN_MS:0),started:now,paused:0,heldAt:null,holds:new Set()})
    if(engine.active.length>=3)break
  }
  if(reduced) for(const item of engine.active){
    if(!item.path)continue
    const el=encounterClock(item,now)
    item.path=null;item.bounds=null;item.mover=null;item.arrive=0;item.transfer=0;item.started=now;item.paused=0;item.heldAt=null
    item.readEnd=item.end=Math.max(800,item.readEnd-el);item.reduced=true
  }
}

export function encounterFrame(engine,now,events,actors,hidden,reduced,scope) {
  const inventory=new Map((events||[]).filter(valid).map(e=>[e.id,e]))
  const byId=new Map(actors.map(a=>[a.id,a])), actorEdits=new Map(), bubbles=[], papers=[]
  if(engine.scope!==scope)return {actorEdits,bubbles,papers,live:false}
  let live=false
  for(const item of engine.active){
    const e=item.event, current=inventory.get(e.id), from=byId.get(e.from), to=byId.get(e.to)
    const el=encounterClock(item,now)
    if(!matches(current,e)||!hasSender(e,byId,hidden)||item.to&&!alive(to,hidden)||el>=item.end)continue
    if(board(e)){
      // Late authoritative row may add navigation, but never changes a played neutral marker into speech.
      bubbles.push({id:e.id,memberId:null,board:true,ref:current.ref,taskId:current.taskId,text:e.text,alternatives:e.alternatives,phase:'speak',start:item.started})
      live=true
      continue
    }
    const walk=item.path&&!reduced, phase=walk&&el<item.arrive?'approach':walk&&el>=item.readEnd?'return':walk&&el<item.arrive+item.transfer?'transfer':'speak'
    live=true
    const travelling=phase==='approach'||phase==='return'
    let source=from, target=to
    if(walk){
      source=item.from;target=item.to
      const points=phase==='return'?(item.returnPath||item.path.slice().reverse()):item.path
      const ratio=phase==='approach'?el/item.arrive:phase==='return'?(el-item.readEnd)/RETURN_MS:1
      const p=pointAlong(points,ratio)
      const next=pointAlong(points,ratio+.02)
      const facing=travelling?Math.sign(next.x-p.x)||1:Math.sign((item.mover===e.from?target.x:source.x)-p.x)||1
      actorEdits.set(item.mover,{...p,phase,move:true,face:facing,
        pose:travelling?(phase==='approach'?'carry':'walk'):undefined,role:item.mover===e.from?'speaker':'receiver'})
      if(item.mover===e.from)source=p;else target=p
    }
    if(phase!=='return'){
      const talking=e.action==='start'&&!target?(el<350?'attention':el<850?'writeA':null):'stand'
      for(const [a,role,face,pose] of [[source,'speaker',target?Math.sign(target.x-source.x):0,phase==='transfer'?'give':phase==='speak'?talking:null],[target,'receiver',target?Math.sign(source.x-target.x):0,phase==='transfer'?'take':null]]){
        const id=role==='speaker'?e.from:to?.id
        if(!a||!id)continue
        const prev=actorEdits.get(id)
        actorEdits.set(id,{...a,...prev,position:walk,phase,role,peer:role==='speaker'?to?.id:e.from,face:prev?.face||face,pose:prev?.pose||pose})
      }
      for(const id of Array.isArray(current.targets)?current.targets:[])if(id!==e.from&&alive(byId.get(id),hidden)&&!actorEdits.has(id))actorEdits.set(id,{phase,role:'receiver'})
    }
    if(walk&&phase==='transfer')papers.push({id:e.id,from:e.from,to:e.to,p:Math.max(0,Math.min(1,(el-item.arrive)/TRANSFER_MS))})
    if(phase==='transfer'||phase==='speak'){
      // Render current projection; never revive a withdrawn or newly concealed body.
      bubbles.push({id:e.id,memberId:e.from,ref:current.ref,taskId:current.taskId,text:current.text,alternatives:current.alternatives,phase,start:item.started})
    }
  }
  return {actorEdits,bubbles,papers,live}
}
