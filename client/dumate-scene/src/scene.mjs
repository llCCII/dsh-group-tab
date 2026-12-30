// createScene(React)：四区像素办公室场景组件（WG1 接口）。
// props: { view, onAction, reducedMotion }；只消费 view，不造业务事件；真实写操作全部交回宿主。
import {
  STAGE, MIN_STAGE_W, MAX_SCALE, SEATS, FURNITURE, DOORS, FILE_ANCHORS, BENCH_SLOTS, REST_SLOTS,
} from './geometry.mjs'
import { VERSION, periodOf, PERIOD_LABEL } from './theme.mjs'
import {
  lookOf, poseAsset, paletteOf, hashId, modelLabel, SPRITE_W, SPRITE_H, LIE_W, LIE_H,
} from './people.mjs'
import { computeLayout, nameOfMember } from './layout.mjs'
import { buildScenery } from './scenery.mjs'
import {
  createEngine, hydrate, ingest, prune, activeBubbles, activeTokens, activeStamps,
  topGesture, activeWalk, celebrationView, hasFault, FAULT_STATES, effectKey, syncOfficeWalks,
} from './fx.mjs'
import { layoutBubbles, layoutEncounterBubbles } from './bubbles.mjs'
import { createEncounters, syncEncounters, encounterFrame, holdEncounter, encounterClock } from './encounters.mjs'
import {
  tierOf, framesFor, frameAt, jobOf, STATE_LABEL, FILE_STATE_LABEL, formatWait,
} from './actions.mjs'
import { ensureStyle, SCENE_FONT_FAMILY } from './styles.mjs'
import { mix } from './theme.mjs'

export const FILE_CHIP_LABEL = {
  submitted: '待收件', received: '已收件', reviewing: '审核中', returned: '已退回',
  approved: '待验收', accepted: '已验收', delivered: '已交付',
}
const APP_BY_JOB = { boss: 'code', coder: 'code', paper: 'doc', draw: 'art', search: 'doc', review: 'doc', analyst: 'calc', temp: 'code', intern: 'code' }
const CONFETTI_COLORS = ['#ffd35c', '#ff8a5c', '#5cd08a', '#7fb4ff', '#f08bd0', '#ffffff']
const STATE_OK = ['idle', 'working', 'thinking', 'waiting', 'blocked', 'resting', 'quota', 'token-limit', 'offline', 'limited', 'failed']

function nowMs() {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

function normView(view) {
  const v = view && typeof view === 'object' ? view : {}
  const members = Array.isArray(v.members) ? v.members.filter((m) => m && m.id != null) : []
  return {
    now: typeof v.now === 'number' && isFinite(v.now) && v.now > 0 ? v.now : null,
    selfId: v.selfId != null ? String(v.selfId) : null,
    delivered: !!v.delivered,
    unread: Number.isFinite(v.unread) ? Math.max(0, Math.floor(v.unread)) : 0,
    members,
    messages: Array.isArray(v.messages) ? v.messages : [],
    files: Array.isArray(v.files) ? v.files : [],
    effects: Array.isArray(v.effects) ? v.effects : [],
  }
}

function fmtVer(v) { return v == null || v === '' ? '1' : String(v) }
function fmtName(n) { return n == null || n === '' ? '文件' : String(n) }

// 脚下进度：只有可信数字才显示确定比例；null 时 工作中=流动、等待=暂停、空闲隐藏；0 不等于未知
export function progressOf(member, state) {
  const p = member ? member.progress : null
  if (typeof p === 'number' && isFinite(p)) {
    const v = clamp(p, 0, 1)
    return { mode: 'determinate', value: v, zero: p === 0, full: v >= 1 }
  }
  if (p == null) {
    if (state === 'working') return { mode: 'flow' }
    if (state === 'waiting' || state === 'thinking' || state === 'blocked' || state === 'limited') return { mode: 'paused' }
    return null
  }
  return null
}

// 躺地锚点（quota 口吐白沫躺倒时，避免被桌子前景遮住）
function lieAnchor(a) {
  if (a.kind === 'fixed') {
    if (a.seat === 0) return { x: 100, y: 160 }
    if (a.seat >= 1 && a.seat <= 3) return { x: a.x, y: 274 }
    return { x: a.x, y: 340 }
  }
  if (a.kind === 'bench' && a.place === 'bench') return { x: a.x, y: 452 }
  return { x: a.x, y: a.y }
}

// 演员视图：位置、姿势、帧循环、叠加标记（纯函数，便于推理）
function buildActorViews(engine, layout, view, t, reduced, period, cs, gagMap) {
  const views = []
  for (const a of layout.actors) {
    const m = a.member
    const state = STATE_OK.includes(m.state) ? m.state : 'idle'
    const look = a.look
    const flags = {}
    let x = a.x, y = a.y
    let pose = 'stand'
    let frames = null
    let ghost = null
    let w = SPRITE_W, h = SPRITE_H
    let lie = false
    let hidden = false
    let opacity = 1
    let animated = false
    let source = 'state'

    if (engine.hidden.has(a.id)) hidden = true
    const isFault = FAULT_STATES.includes(state) || state === 'blocked'
    if (engine.finale && !isFault) hidden = true
    if (hidden) { views.push({ id: a.id, actor: a, member: m, name: a.name, look, state, hidden: true, x, y, w, h, flags }); continue }

    // 1) 庆祝（彩蛋）覆盖
    let celebrationPose = null
    if (cs) {
      if (cs.phase === 'cheer') {
        const an = engine.celebration && engine.celebration.anchors.get(a.id)
        if (an) { x = an.x; y = an.y }
        celebrationPose = 'cheer'
      } else {
        const ex = engine.celebration && engine.celebration.exits.get(a.id)
        if (!ex) { hidden = true; views.push({ id: a.id, actor: a, member: m, name: a.name, look, state, hidden: true, x, y, w, h, flags }); continue }
        const p = clamp(cs.exitEl / ex.dur, 0, 1)
        if (p >= 1) { hidden = true; views.push({ id: a.id, actor: a, member: m, name: a.name, look, state, hidden: true, x, y, w, h, flags }); continue }
        // 用简单线性插值沿折线行走
        const total = ex.points.reduce((s, p2, i) => i ? s + Math.hypot(p2[0] - ex.points[i - 1][0], p2[1] - ex.points[i - 1][1]) : 0, 0)
        let target = p * total
        for (let i = 1; i < ex.points.length; i++) {
          const ax = ex.points[i - 1][0], ay = ex.points[i - 1][1], bx = ex.points[i][0], by = ex.points[i][1]
          const seg = Math.hypot(bx - ax, by - ay)
          if (target <= seg || i === ex.points.length - 1) {
            const k = seg === 0 ? 0 : Math.min(1, target / seg)
            x = ax + (bx - ax) * k; y = ay + (by - ay) * k
            break
          }
          target -= seg
        }
        celebrationPose = 'walk'
        opacity = p > 0.86 ? Math.max(0, 1 - (p - 0.86) / 0.14) : 1
      }
    }

    // 2) 一次性走位
    const wv = reduced || (isFault&&!engine.officeRoster) || celebrationPose ? null : activeWalk(engine, a.id, t)
    if (wv && wv.walk) {
      x = wv.x; y = wv.y
      source = 'walk'
      if (wv.phase === 'pre') pose = 'startle'
      else {
        frames = wv.walk.carry ? [{ pose: 'carryA', ms: 170 }, { pose: 'carryB', ms: 170 }] : [{ pose: 'walkA', ms: 160 }, { pose: 'walkB', ms: 160 }]
        animated = !reduced
        if (wv.walk.fade && wv.p > 0.8) opacity = clamp(1 - (wv.p - 0.8) / 0.2, 0, 1)
      }
    }

    // 3) 姿势解析
    const g = (!reduced && !isFault && !wv && !celebrationPose) ? topGesture(engine, a.id, t) : null
    if (celebrationPose === 'cheer') {
      frames = [{ pose: 'cheerA', ms: 320 }, { pose: 'cheerB', ms: 320 }]
      animated = !reduced
      source = 'celebrate'
    } else if (celebrationPose === 'walk') {
      frames = [{ pose: 'walkA', ms: 160 }, { pose: 'walkB', ms: 160 }]
      animated = !reduced
      source = 'celebrate'
    } else if (g) {
      source = 'gesture'
      switch (g.kind) {
        case 'shock': frames = [{ pose: 'shockA', ms: 90 }, { pose: 'shockB', ms: 90 }]; flags.sparks = true; animated = !reduced; break
        case 'spiky': pose = 'shockB'; flags.sparks = true; break
        case 'petrify': pose = 'stand'; flags.petrified = true; break
        case 'wipe': frames = [{ pose: 'wipeA', ms: 170 }, { pose: 'wipeB', ms: 170 }]; animated = !reduced; break
        case 'startle': pose = 'startle'; break
        case 'review': frames = [{ pose: 'penA', ms: 190 }, { pose: 'penB', ms: 190 }]; flags.reviewDoc = true; animated = !reduced; break
        case 'receive': pose = 'readA'; break
        case 'attention': pose = 'attention'; break
        default: break
      }
      if (reduced && frames) { pose = frames[0].pose; frames = null }
    } else if (!wv) {
      // 4) 状态驱动
      switch (state) {
        case 'quota': {
          const la = lieAnchor(a)
          lie = true; pose = 'faint'; w = LIE_W; h = LIE_H; x = la.x; y = la.y
          flags.foam = true
          break
        }
        case 'token-limit': frames = [{pose:'think',ms:650},{pose:'sos',ms:650}]; flags.dots=true; animated=!reduced; break
        case 'offline': pose = 'slump'; flags.offline = true; break
        case 'failed': pose = 'fail'; break
        case 'blocked': pose = 'sos'; flags.sos = true; break
        case 'limited': frames = [{ pose: 'watchA', ms: 1000 }, { pose: 'watchB', ms: 1000 }]; flags.limited = true; animated = !reduced; break
        case 'waiting': frames = [{ pose: 'watchA', ms: 450 }, { pose: 'watchB', ms: 450 }]; animated = !reduced; break
        case 'thinking': pose = 'think'; flags.dots = true; break
        case 'resting': {
          const kind = a.restKind || 'phone'
          if (kind === 'sleep') { lie = true; pose = 'sleep'; w = LIE_W; h = LIE_H; flags.zzz = true }
          else if (kind === 'hide') { pose = 'stand'; flags.hide = true }
          else if (kind === 'drink') { frames = [{ pose: 'drinkA', ms: 380 }, { pose: 'drinkB', ms: 380 }]; animated = !reduced }
          else { // sofa-phone / phone
            const guntil = gagMap && gagMap[a.id]
            if (guntil && guntil > t) { pose = 'sneaky'; flags.gag = true }
            else { frames = [{ pose: 'phoneA', ms: 420 }, { pose: 'phoneB', ms: 420 }]; animated = !reduced }
          }
          if (reduced && frames) { pose = frames[0].pose; frames = null }
          break
        }
        case 'working': {
          const job = jobOf(a)
          const tier = tierOf(m.activeMs)
          if (job === 'intern' && typeof m.progress === 'number' && isFinite(m.progress) && m.progress >= 1) {
            pose = 'report'; flags.internReport = true
          } else {
            frames = framesFor(job, tier, period)
            animated = !reduced
            if (tier.sweat) flags.sweat = true
            if (tier.afterimage && !reduced) flags.afterimage = true
            if (tier.smoke) flags.smoke = true
          }
          flags.tier = tier.index
          break
        }
        default: pose = 'stand'
      }
    }

    // 5) 帧解析
    if (frames) {
      if (reduced) { pose = frames[0].pose; frames = null }
      else {
        const off = hashId(a.id) % 997
        const fr = frameAt(frames, t + off)
        pose = fr.pose
        if (flags.afterimage && frames.length > 1) ghost = frames[(fr.index - 1 + frames.length) % frames.length].pose
        if (frames.length <= 1) animated = false
      }
    }

    views.push({
      id: a.id, actor: a, member: m, name: a.name, look, state, hidden: false, x, y, w, h, lie,
      modelName:a.modelName,modelNumber:a.modelNumber,modelBrand:a.modelBrand,taskHint:a.taskHint,
      pose, frames, ghost, animated, opacity, flags, source,
      progress: progressOf(m, state),
      gagActive: !!(flags.gag),
    })
  }
  return views
}

function appForMember(member, a) {
  if (!member) return 'idle'
  const state = STATE_OK.includes(member.state) ? member.state : 'idle'
  if (state === 'working') return APP_BY_JOB[jobOf(a)] || 'code'
  if (state === 'thinking') return 'code'
  if (state === 'offline') return 'blue'
  if (state === 'limited') return 'limit'
  if (state === 'failed' || state === 'quota') return 'dark'
  return 'idle'
}

export function officeElapsed(timer,now){
 if(!timer)return ''
 const running=timer.status==='running'
 if(!running&&timer.status!=='ended')return ''
 if(running&&(!Number.isFinite(timer.started)||timer.started<=0||!Number.isFinite(now)))return ''
 const ms=running?now-timer.started:timer.elapsed
 if(!Number.isFinite(ms)||ms<0)return ''
 const s=Math.floor(ms/1000)
 const duration=s>=3600?Math.floor(s/3600)+'时'+Math.floor(s%3600/60)+'分':s>=60?Math.floor(s/60)+'分'+s%60+'秒':s+'秒'
 return (running?'已工作 ':'上轮 ') + duration
}
export function createScene(React,paint) {
  const h = React.createElement
  const rectCache = new Map()

  function spriteEntry(pose, look) {
    const key = pose + '|' + look.key + '|' + look.hairStyle + '|' + (look.glasses ? 1 : 0)
      + '|' + (look.faceStyle || '') + '|' + (look.accent || '') + '|' + (look.faceStyle === 'calm' ? look.hairLight : '')
    let entry = rectCache.get(key)
    if (entry) return entry
    const asset = poseAsset(pose, look)
    const pal = paletteOf(look)
    const arr = asset.runs.map((r, i) => h('rect', { key: i, x: r.x, y: r.y, width: r.w, height: 1, fill: pal[r.c] || '#ff00ff' }))
    entry = { arr, w: asset.w, h: asset.h }
    rectCache.set(key, entry)
    return entry
  }

  function spriteEl(pose, look, className, style) {
    const e = spriteEntry(pose, look)
    return h('svg', {
      className: className || 'dms-actor__sprite', viewBox: `0 0 ${e.w} ${e.h}`, shapeRendering: 'crispEdges',
      'aria-hidden': 'true', focusable: 'false', style,
    }, ...e.arr)
  }

  const px = (v) => (v / STAGE.w * 100) + '%'
  const floorY = y => !paint ? y : y<186 ? y*156/112-(Math.max(0,y-112)*.69) : y<344 ? 208+(y-186)*1.72+Math.max(0,y-250)*.72 : 548+(y-344)*1.38
  const py = (v) => (floorY(v) / (paint?720:STAGE.h) * 100) + '%'
  const pw = (v) => (v / STAGE.w * 100) + '%'
  const ph = (v) => (v / (paint?720:STAGE.h) * 100) + '%'
  // Share desk anchors between the half-size canvas and the DOM layers.
  const deskX = x => Math.round((x * 92 / 99) / 2) * 2
  const officeX = (x,y) => x + 40*clamp((186-y)/74,0,1)*clamp((220-x)/120,0,1)
  const desks = SEATS.map(s => [s.seat, (s.seat ? deskX(s.x) : officeX(s.x,s.y))/2, Math.round(floorY(s.y)/2)])

  return function Scene(props) {
    const rawView = props ? props.view : null
    const queryMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')
    const [prefersReduced,setPrefersReduced]=React.useState(()=>queryMotion()?.matches??false)
    React.useEffect(()=>{
      const media=queryMotion()
      if(!media)return undefined
      const changed=()=>setPrefersReduced(media.matches)
      changed()
      media.addEventListener?.('change',changed)
      return ()=>media.removeEventListener?.('change',changed)
    },[])
    const reducedMotion = !!props?.reducedMotion || prefersReduced===true
    const onAction = props && props.onAction
    const officeEvents = props?.encounters
    const officeScope = props?.encounterScope ?? props?.view?.encounterScope ?? null
    const view = React.useMemo(() => normView(rawView), [rawView])
    const layout = React.useMemo(() => computeLayout(view), [view])
    const { period } = React.useMemo(() => periodOf(view.now), [view.now])
    const sc = paint ? null : buildScenery(period)
    const canvas = React.useRef(null)
    const [large, enlarge] = React.useState(false)
    React.useLayoutEffect(()=>{
      if(!paint||!canvas.current)return
      const c=canvas.current.getContext('2d')
      c.setTransform(2,0,0,2,0,0)
      paint(c,360,[],0,0,null,props.tasks??[],{period,desks,seatIds:layout.seatsTaken,guests:new Set(layout.actors.filter(a=>a.kind==='bench').map(a=>a.benchIndex))})
    },[period,layout,props.tasks])
    React.useEffect(()=>{
      if(!large)return
      const key=e=>{if(e.key==='Escape')enlarge(false)}
      window.addEventListener('keydown',key);return ()=>window.removeEventListener('keydown',key)
    },[large])

    const rootRef = React.useRef(null)
    const engRef = React.useRef(null)
    if (!engRef.current) engRef.current = createEngine()
    const engine = engRef.current
    const encRef = React.useRef(null)
    if (!encRef.current) encRef.current = createEncounters()
    const encounters = encRef.current
    const epochRef = React.useRef(null)
    if (epochRef.current == null) epochRef.current = nowMs()

    const [scale, setScale] = React.useState(1)
    const measureRef=React.useRef(null)
    // Canvas text metrics come from the same browser font stack as the lines below.
    if(!measureRef.current&&typeof document!=='undefined'){
      try{
        const context=document.createElement('canvas').getContext('2d')
        if(context){
          if('fontKerning' in context)context.fontKerning='normal'
          const seen=new Map()
          measureRef.current=(text,size)=>{
            const key=size+'|'+text
            if(!seen.has(key)){
              if(seen.size>1200)seen.clear()
              context.font='500 '+size+'px '+SCENE_FONT_FAMILY
              seen.set(key,context.measureText(text).width)
            }
            return seen.get(key)
          }
          measureRef.current.clear=()=>seen.clear()
        }
      }catch(_){ /* headless / disabled canvas: conservative metric fallback */ }
    }
    React.useEffect(()=>{
      if(typeof document==='undefined'||!document.fonts?.addEventListener)return undefined
      const refresh=()=>{measureRef.current?.clear();setTick(nowMs()-epochRef.current)}
      document.fonts.addEventListener('loadingdone',refresh)
      return ()=>document.fonts.removeEventListener('loadingdone',refresh)
    },[])
    const [tick, setTick] = React.useState(0)
    const [hint, setHint] = React.useState(null)
    const [gag, setGag] = React.useState({})
    const gagRef = React.useRef(gag)
    gagRef.current = gag

    const t = tick
    const emit = (type, id, payload) => {
      try { if (typeof onAction === 'function') onAction({ type, id, payload: payload || {} }) } catch (err) { /* 宿主回调异常不拖垮绘制 */ }
    }

    // ---- 每帧数据 ----
    const cs = reducedMotion || hasFault(view) ? null : celebrationView(engine, t)
    const managed = paint && Array.isArray(officeEvents)
    const actors = [...layout.actors]
    if(managed && !reducedMotion && engine.officeRoster){
      for(const [id,a] of engine.officeRoster)if(!layout.actorByMember.has(id))actors.push(a)
      for(const w of engine.walks)if(w.kind==='out'&&t<w.start+w.dur&&!layout.actorByMember.has(w.memberId))actors.push(w.actor)
    }
    const views = buildActorViews(engine, {actors}, view, t, reducedMotion, period, cs, gag)
    const office = encounterFrame(encounters,t,officeEvents,actors,engine.hidden,reducedMotion,officeScope)
    const visible = views.filter(v=>!v.hidden).map(v=>{
      const edit=office.actorEdits.get(v.id)
      if(edit){
        const pos=edit.move||edit.position?{x:edit.x,y:edit.y}:{x:v.x,y:v.y}
        const pose=edit.pose==='carry'?(Math.floor(t/155)%2?'carryA':'carryB'):edit.pose==='walk'?(Math.floor(t/155)%2?'walkA':'walkB'):edit.pose||v.pose
        v={...v,...pos,pose,encounter:edit,...(edit.move?{flags:{},ghost:null}:null)}
      }
      if(!paint)return v
      if(v.encounter?.move||v.source==='walk'){
        const y=v.y
        // Blend drawing coordinate bands only between rows; the seat anchors stay unchanged.
        const low=clamp((y-158)/60,0,1), high=clamp((y-323)/50,0,1)
        const x=(officeX(v.x,y)*(1-low)+deskX(v.x)*low)*(1-high)+v.x*high
        return {...v,x}
      }
      return v.y<344?{...v,x:v.y<186?officeX(v.x,v.y):deskX(v.x)}:v
    })
    const posById = new Map(visible.map((v) => [v.id, { x: v.x, y: v.y }]))
    const tokens = reducedMotion ? [] : activeTokens(engine, t)
    const stamps = reducedMotion ? [] : activeStamps(engine, t)
    const officeRefs = new Set((Array.isArray(officeEvents)?officeEvents:[]).map(b=>b?.ref).filter(x=>x!=null).map(String))
    const rawBubbles = activeBubbles(engine,t).filter(b=>b.msgId==null||!officeRefs.has(String(b.msgId)))
    const wall=Date.now(), clock=nowMs()-epochRef.current
    for(const m of view.members){
      const s=m.signal
      if(!s||officeRefs.has(String(s.id))||wall>=s.until||rawBubbles.some(b=>b.memberId===m.id&&b.msgId===s.id))continue
      rawBubbles.push({id:'signal:'+m.id+':'+s.id,msgId:s.id,memberId:m.id,kind:s.typing?'typing':'chat',text:s.text,start:clock,dur:s.until-wall})
    }
    const bubbleItems = []
    for (const b of rawBubbles.slice().sort((a, c) => a.start - c.start)) {
      const p = posById.get(b.memberId)
      if (!p) continue
      const above = p.y > 372
      bubbleItems.push({ id: b.id, msgId: b.msgId, fileId: b.fileId, memberId: b.memberId, text: b.text, kind: b.kind, start: b.start, x: p.x, y: p.y - (above ? 20 : 0) })
    }
    const bubbles = layoutBubbles(bubbleItems)
    const heads = new Map(visible.map(v=>{
      const seated = v.source!=='walk' && !v.encounter?.move && (v.actor.place==='seat'||v.actor.place==='bench'||(v.actor.kind==='bench'&&v.actor.place==='overflow'))
      const spriteScale = paint ? (seated?1.52:v.actor.kind==='intern'?1.2:1.4) : 1
      return [v.id,{x:v.x,y:floorY(v.y)-v.h*spriteScale+8}]
    }))
    const liveBubbles = layoutEncounterBubbles(
      office.bubbles.flatMap(b=>b.board?[{...b,x:paint?460:FURNITURE.meetingScreen.x+FURNITURE.meetingScreen.w/2,y:paint?82:FURNITURE.meetingScreen.y+FURNITURE.meetingScreen.h}]:heads.has(b.memberId)?[{...b,...heads.get(b.memberId)}]:[]),
      [...heads.values()],paint?720:STAGE.h,scale,measureRef.current,
    )

    // 显示器状态
    const screenOff = (cs && cs.phase === 'exit') || (engine.finale && !cs)
    const mons = []
    for (const seat of SEATS) {
      const holderId = layout.seatsTaken.get(seat.seat)
      const actor = holderId ? layout.actorByMember.get(holderId) : null
      let app = 'idle', anim = false
      if (holderId && engine.hidden.has(holderId)) app = 'off'
      else if (screenOff) app = 'off'
      else if (actor) {
        app = appForMember(actor.member, actor)
        anim = !reducedMotion && app === 'code' && actor.member.state === 'working'
      }
      const [,dx,dy]=desks[seat.seat]
      if(!paint||actor) mons.push({ key: 'seat' + seat.seat, screen: paint?{x:2*dx-63,top:2*dy-48,w:36,h:25}:seat.screen, app, anim })
    }
    for (const b of BENCH_SLOTS) {
      const actor = layout.actors.find((a) => a.kind === 'bench' && a.benchIndex === b.index)
      let app = 'idle', anim = false
      if (actor) {
        if (engine.hidden.has(actor.id)) app = 'off'
        else if (screenOff) app = 'off'
        else if (actor.place === 'bench') {
          app = appForMember(actor.member, actor)
          if (actor.member.state === 'resting') app = 'idle'
          anim = !reducedMotion && app === 'code' && actor.member.state === 'working'
        } else app = 'idle'
      }
      if(!paint||actor) mons.push({ key: 'bench' + b.index, screen: paint?{x:b.x-36,top:620,w:18,h:13}:b.screen, app, anim })
    }

    // 文件卡
    const chips = []
    const chipGroups = new Map()
    for (const f of view.files) {
      if (!f || f.id == null) continue
      const st = typeof f.state === 'string' ? f.state : 'unknown'
      let key = 'inbox', anchor = FILE_ANCHORS.inbox
      if (st === 'received' || st === 'reviewing') { key = 'reviewer'; anchor = FILE_ANCHORS.reviewer }
      else if (st === 'returned') {
        const p = posById.get(String(f.authorId))
        key = 'author:' + String(f.authorId)
        anchor = p ? { x: p.x - 52, y: p.y - 2 } : FILE_ANCHORS.returnTray
      } else if (st === 'approved' || st === 'accepted') { key = 'pending'; anchor = FILE_ANCHORS.pending }
      else if (st === 'delivered') { key = 'delivered'; anchor = FILE_ANCHORS.delivered }
      else if (st === 'submitted') { key = 'inbox'; anchor = FILE_ANCHORS.inbox }
      else { key = 'unknown'; anchor = FILE_ANCHORS.reviewer }
      const idx = chipGroups.get(key) || 0
      chipGroups.set(key, idx + 1)
      const cy = Math.max(16, anchor.y - idx * 17)
      chips.push({ file: f, state: st, x: anchor.x, y: cy, label: FILE_CHIP_LABEL[st] || '状态未知' })
    }

    // 彩纸
    const confetti = []
    if (cs && !reducedMotion) {
      for (let i = 0; i < 36; i++) {
        const delay = (i * 137) % 1300
        const local = cs.el - delay
        const dur = 1500 + ((i * 211) % 1300)
        const p = local / dur
        if (local < 0 || p > 1) continue
        const bx = (i * 97 + 31) % 716
        const sway = Math.sin(local / 190 + i) * 12
        confetti.push({ i, x: bx + sway, y: -6 + p * 468, color: CONFETTI_COLORS[i % CONFETTI_COLORS.length] })
      }
    }

    // 是否有需要连续动画的内容（决定 rAF 是否运行）
    const anyActorAnim = !reducedMotion && visible.some((v) => v.animated)
    const anyTransient = engine.gestures.length > 0 || tokens.length > 0 || stamps.length > 0 || confetti.length > 0 || !!cs ||
      engine.walks.length > 0 || engine.stamps.length > 0 || engine.tokens.length > 0
    const anyMotion = !reducedMotion && (anyActorAnim || anyTransient || office.live)
    const bubbleKey = rawBubbles.map(b=>b.id+':'+Math.round((b.start+b.dur)/100)).join('|')

    const refreshEncounters = tNow => {
      const walking=new Set()
      if(managed&&!reducedMotion&&engine.officeRoster){
        for(const a of layout.actors)if(!engine.officeRoster.has(a.id)&&a.seat!==0)walking.add(a.id)
        for(const w of engine.walks)if(tNow<w.start+w.dur)walking.add(w.memberId)
      }
      syncEncounters(encounters,{scope:officeScope,events:officeEvents,actors,hidden:engine.hidden,reduced:reducedMotion,now:tNow,walking})
      if(managed)syncOfficeWalks(engine,layout.actors,encounters,tNow,reducedMotion)
    }
    React.useLayoutEffect(()=>{
      if(!Array.isArray(officeEvents))return
      const time=nowMs()-epochRef.current
      refreshEncounters(time)
      setTick(time)
    },[officeEvents,officeScope,layout,reducedMotion])
    React.useEffect(()=>{
      if(!Array.isArray(officeEvents))return
      const ids=encounters.active.map(x=>x.event.id).join('|')
      const time=nowMs()-epochRef.current
      refreshEncounters(time)
      if(ids!==encounters.active.map(x=>x.event.id).join('|'))setTick(time)
    },[tick])
    React.useEffect(()=>{
      if(!reducedMotion||!office.live)return undefined
      const time=nowMs()-epochRef.current
      const remaining=encounters.active.filter(x=>x.heldAt==null).map(x=>x.end-encounterClock(x,time))
      if(!remaining.length)return undefined
      const timer=setTimeout(()=>setTick(nowMs()-epochRef.current),Math.max(12,Math.min(...remaining)+15))
      return ()=>clearTimeout(timer)
    },[tick,reducedMotion,office.live])

    // ---- 副作用（按声明顺序执行：先 ingest 再记位置） ----
    React.useEffect(() => {
      ensureStyle()
      const eng = engRef.current
      const tNow = nowMs() - epochRef.current
      if (!eng.hydrated) {
        hydrate(eng, view.effects)          // 首帧已存在的 effects = 历史回放：只记账不触发动画
        setTick(tNow)
        return
      }
      const ctx = {
        actors: new Map(layout.actors.map((a) => [a.id, a])),
        reducedMotion,
        files: new Map(view.files.map((f) => [String(f.id), f])),
        messages: new Map(view.messages.map((m) => [String(m.id), m])),
      }
      if (reducedMotion) {
        // 运行中开启低动效：丢弃途中的镜头，但保留状态、气泡与已消费 ID。
        if (eng.celebration && !hasFault(view)) eng.finale = true
        eng.celebration = null
        eng.tokens = []; eng.stamps = []; eng.gestures = []; eng.walks = []; eng.lanes.clear()
      }
      ingest(eng, view, tNow, ctx)
      prune(eng, tNow, view)
      setTick(tNow)
    }, [view, reducedMotion])

    React.useEffect(() => {
      engRef.current.lastAnchors = new Map(layout.actors.map((a) => [a.id, { x: a.x, y: a.y }]))
    }, [layout])

    // 逐帧裁剪过期记录
    React.useEffect(() => {
      const tNow = nowMs() - epochRef.current
      prune(engRef.current, Math.max(tick, tNow - 200), view)
    }, [tick, view])

    // 动画时钟：仅在前台且有动画时运行；后台暂停
    React.useEffect(() => {
      if (reducedMotion || !anyMotion) return undefined
      if (typeof requestAnimationFrame !== 'function') return undefined
      let raf = 0, last = 0, stopped = false
      const loop = () => {
        if (stopped) return
        if (typeof document !== 'undefined' && document.hidden) { raf = 0; return }
        const now = nowMs()
        if (now - last >= 50) { last = now; setTick(now - epochRef.current) }
        raf = requestAnimationFrame(loop)
      }
      raf = requestAnimationFrame(loop)
      const onVis = () => {
        if (stopped) return
        if (typeof document !== 'undefined' && !document.hidden) {
          setTick(nowMs() - epochRef.current)
          if (!raf) { last = 0; raf = requestAnimationFrame(loop) }
        }
      }
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis)
      return () => {
        stopped = true
        if (raf) cancelAnimationFrame(raf)
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis)
      }
    }, [reducedMotion, anyMotion])

    // 气泡到期提醒（低动效或静止画面时用定时器）
    React.useEffect(() => {
      if (!bubbleKey) return undefined
      const tNow = nowMs() - epochRef.current
      let next = Infinity
      for (const b of rawBubbles) next = Math.min(next, b.start + b.dur)
      const delay = clamp(next - tNow + 40, 30, 30000)
      const id = setTimeout(() => { setTick(nowMs() - epochRef.current) }, delay)
      return () => clearTimeout(id)
    }, [bubbleKey])

    // 在首次绘制前量好工位，避免加载快照重新挂载时闪回 720px。
    const useMeasure = React.useLayoutEffect || React.useEffect
    useMeasure(() => {
      const el = rootRef.current
      if (!el) return undefined
      const measure = () => {
        const cw = el.clientWidth
        if (!cw) return
        const stageW = Math.max(paint?(Array.isArray(officeEvents)?1:320):MIN_STAGE_W, Math.min(cw, 720 * MAX_SCALE))
        const s = Math.round((stageW / 720) * 1000) / 1000
        setScale((prev) => (Math.abs(prev - s) > 0.002 ? s : prev))
      }
      measure()
      let ro = null
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(measure)
        ro.observe(el)
      } else if (typeof window !== 'undefined') {
        window.addEventListener('resize', measure)
      }
      return () => {
        if (ro) ro.disconnect()
        else if (typeof window !== 'undefined') window.removeEventListener('resize', measure)
      }
    }, [])

    // 阻塞弹层 Esc 关闭
    React.useEffect(() => {
      if (hint == null || typeof document === 'undefined') return undefined
      const onKey = (ev) => { if (ev.key === 'Escape') setHint(null) }
      document.addEventListener('keydown', onKey)
      return () => document.removeEventListener('keydown', onKey)
    }, [hint])

    // 查岗藏手机：数秒后自动恢复（不触发宿主请求）
    React.useEffect(() => {
      const ids = Object.keys(gag)
      if (!ids.length) return undefined
      const tNow = nowMs() - epochRef.current
      let soonest = Infinity
      for (const id of ids) soonest = Math.min(soonest, gag[id])
      const delay = clamp(soonest - tNow + 60, 60, 12000)
      const timer = setTimeout(() => {
        const now = nowMs() - epochRef.current
        setGag((prev) => {
          const next = {}
          let changed = false
          for (const k of Object.keys(prev)) { if (prev[k] > now) next[k] = prev[k]; else changed = true }
          return changed ? next : prev
        })
        setTick(now)
      }, delay)
      return () => clearTimeout(timer)
    }, [gag])

    // ---- 渲染 ----
    const frameStyle = { '--u': scale + 'px', fontSize: Math.round(11 * scale) + 'px', width: (720 * scale) + 'px',aspectRatio:paint?'1':undefined,minWidth:paint?(Array.isArray(officeEvents)?0:320):undefined,maxWidth:paint?'100%':undefined,margin:'auto' }
    const stageAria = `像素办公室场景 · ${PERIOD_LABEL[period]}${reducedMotion ? ' · 低动效' : ''}`

    const actorEls = visible.map((v) => {
      const { id, name, look, x, y, w: spriteW, h: spriteH, opacity, flags, state, modelName, taskHint } = v
      const cls = 'dms-actor' + (flags.petrified ? ' dms-actor--petrified' : '')
      const member = v.member
      const isFixed = v.actor.kind === 'fixed'
      const roleDesc = isFixed
        ? (member.role ? String(member.role) : (SEATS[v.actor.seat] ? SEATS[v.actor.seat].key : ''))
        : member.benchPriority === 1 ? 'PPT 主管' : v.actor.kind === 'intern' ? `实习生${v.actor.mentorId ? '，跟随' + (nameOfMember(view, v.actor.mentorId, view.selfId) || '带教者') : ''}` : '临时成员'
      const task = taskHint || member.task
      const model = modelName || modelLabel(member).name
      const label = `${name}，${roleDesc}${model ? '，模型：' + model : ''}，${STATE_LABEL[state] || state}${task ? '，任务：' + task : ''}，点击查看成员`
      const moving=v.source==='walk'||v.encounter?.move
      const seated=paint&&!moving&&(v.actor.place==='seat'||(v.actor.kind==='bench'&&v.actor.place==='overflow'))
      const k=paint?(seated?1.52:v.actor.kind==='intern'?1.2:1.4):1
      const style = { left: px(x), top: py(y), width: pw(spriteW*k), height: ph(spriteH*k), opacity, zIndex: Math.round(y),pointerEvents:'auto' }
      const children = []
      if(seated)style.clipPath='inset(0 0 31% 0)'
      if(paint&&v.actor.place==='bench'&&!moving)style.clipPath='inset(0 0 42% 0)'
      if (v.ghost) children.push(spriteEl(v.ghost, look, 'dms-actor__ghost', { left: 'calc(-3 * var(--u))', top: 0 }))
      children.push(spriteEl(v.pose, look, undefined, v.encounter?.face<0?{transform:'scaleX(-1)'}:undefined))
      return h('button', {
        key: 'actor-' + id, type: 'button', className: cls, style,
        disabled:!layout.actorByMember.has(id),
        'data-member': id, 'data-state': state, 'data-pose': v.pose,
        'data-model-brand': v.modelBrand || look.modelBrand,
        'data-model-number': v.modelNumber,
        'data-posture': moving?'walking':seated||v.actor.place==='bench'?'seated':v.actor.kind==='intern'?'assistant':v.actor.place,
        'data-encounter':v.encounter?.role,'data-encounter-phase':v.encounter?.phase,
        'aria-label': label, title: label,
        onClick: () => emit('openMember', member.id),
      }, ...children)
    })

    const labelEls = []
    for (const v of visible) {
      const { id, name, look, x, y, state, modelName, taskHint } = v
      const above = !paint && y > 372
      const labelStyle = above
        ? { left: px(x), top: py(y - 44), '--plate': look.accent, transform: 'translate(-50%, -100%)' }
        : { left: px(paint?clamp(x,55,665):x), top: paint?ph(Math.min(686,floorY(y)+7)):py(y + 2), '--plate': look.accent }
      if(paint){
        const fixed=v.actor.place==='seat'
        labelStyle.maxWidth=pw(fixed?152:86)
        labelStyle.fontSize=fixed?'1.3em':'1em'
        if (taskHint) labelStyle.maxWidth = pw(fixed ? 184 : 132)
        if(fixed)labelStyle.top=ph(floorY(y)+(v.actor.seat===0?9:20))
      }
      const settled=v.encounter?.move&&(v.encounter.phase==='transfer'||v.encounter.phase==='speak')
      if(settled){
        const peer=visible.find(row=>row.id===v.encounter.peer)
        if(peer){
          const scaleSafe=Math.max(.3,scale)
          const maxY=paint?720:STAGE.h
          const peerY=floorY(peer.y)+(paint?(peer.actor.place==='seat'?(peer.actor.seat===0?9:20):7):2)
          const shift=Math.max(29,16/scaleSafe)
          const targetY=peerY+shift+17<maxY?Math.max(floorY(y)+7,peerY+shift):Math.min(floorY(y)-16,peerY-shift)
          labelStyle.left=px(clamp(x,80,STAGE.w-80))
          labelStyle.top=ph(clamp(targetY,7,maxY-23))
          labelStyle.transform='translateX(-50%)'
          labelStyle.maxWidth=pw(156)
          labelStyle.fontSize=Math.max(10,13*scale)+'px'
          labelStyle.zIndex=7
        }
      }
      const prog = v.progress
      let progEl = null
      if (prog) {
        let cls = 'dms-prog '
        let widthStyle
        if (prog.mode === 'flow') cls += 'dms-prog--flow'
        else if (prog.mode === 'paused') cls += 'dms-prog--paused'
        else {
          cls += 'dms-prog--determinate ' + (prog.zero ? 'dms-prog--zero' : prog.full ? 'dms-prog--full' : '')
          widthStyle = { width: (prog.value * 100) + '%' }
        }
        const percent=prog.mode==='determinate'?Math.round(prog.value*100):undefined
        progEl = h('span', { className: cls, role:'progressbar','aria-label':name+' · '+(STATE_LABEL[state]||state),'aria-valuenow':percent,'data-prog': prog.mode,
          style:paint?{width:'calc(62 * var(--u))',height:'calc(6 * var(--u))'}:undefined }, h('span', { className: 'dms-prog__fill', style: widthStyle }))
      }
      const plateChildren = [h('span', { key: 'dot', className: 'dms-plate__dot' }), h('span', { key: 'nm' }, name)]
      const model = modelName || modelLabel(v.member).name
      if (model || v.member.modelName) plateChildren.push(h('span', { key: 'model', className: 'dms-plate__model', title: v.member.modelName || model }, v.modelBrand==='generic'?String(v.member.modelName||'').slice(0,10)+' '+(v.modelNumber||''):model.replace(/^openai/,'GPT').replace(/^deepseek/,'鲸鱼娘')))
      if(paint&&prog?.mode==='determinate')plateChildren.push(h('span',{key:'pct',style:{color:'#86ead3',fontSize:'.86em'}},Math.round(prog.value*100)+'%'))
      if (reducedMotion) plateChildren.push(h('span', { key: 'st', className: 'dms-plate__state' }, STATE_LABEL[state] || state))
      const taskLine = taskHint ? h('span', { key: 'task', className: 'dms-plate__sub', title: taskHint, style: paint ? { maxWidth: pw(120) } : undefined }, taskHint) : null
      const tags = []
      if (state === 'blocked') {
        tags.push(h('button', {
          key: 'sos', type: 'button', className: 'dms-tag dms-tag--sos', 'aria-expanded': hint === id,
          'aria-label': `查看${name}的阻塞原因、等待对象与时长`,
          onClick: (e) => { e.stopPropagation(); setHint(hint === id ? null : id) },
        }, '阻塞原因'))
      }
      if (state === 'limited') tags.push(h('span', { key: 'lim', className: 'dms-tag dms-tag--limit' }, '限流等待'))
      if (v.flags.gag) tags.push(h('span', { key: 'gag', className: 'dms-tag dms-tag--gag' }, '收起手机'))
      const elapsed=officeElapsed(v.member?.workTime,wall)
      const timeTag=elapsed?h('span',{title:'依据可核对的会话计时；完成后保留上一轮用时',style:{display:'inline-block',whiteSpace:'nowrap',fontSize:'.78em',color:'#fff2d2',padding:'1px 3px',borderRadius:3,background:'#24384a'}},elapsed):null
      labelEls.push(h('div', { key: 'lab-' + id, className: 'dms-actorlabel', 'data-actor-label':id, 'data-encounter-label':settled?'visitor':undefined, style: labelStyle },
        elapsed?h('span',{style:{display:'flex',alignItems:'center',justifyContent:'center',gap:3}},progEl,timeTag):progEl,
        h('button', {
          type: 'button', className: 'dms-plate', 'data-state': state,title:name + (model ? ' · ' + model : '') + (taskHint ? '\n' + taskHint : ''),
          'aria-label': `${name}，${model ? '模型：' + model + '，' : ''}${STATE_LABEL[state] || state}${taskHint ? '，任务：' + taskHint : ''}，点击查看成员`,
          onClick: () => emit('openMember', v.member.id),
        }, ...plateChildren),
        taskLine,
        tags.length ? h('div', { className: 'dms-tags' }, tags) : null,
      ))
      // 休息区刷手机成员：查岗热区（点手机藏起来，不发宿主请求）
      if (state === 'resting' && (v.actor.restKind === 'sofa-phone' || v.actor.restKind === 'phone')) {
        labelEls.push(h('button', {
          key: 'ph-' + id, type: 'button', className: 'dms-phonehit',
          style: { left: px(x - 11), top: py(y - 30), width: pw(22), height: ph(24) },
          'aria-label': `查岗：让${name}把手机收起来（不发任何请求）`, title: '查岗：点手机藏起来，几秒后继续',
          onClick: (e) => {
            e.stopPropagation()
            const until = (nowMs() - epochRef.current) + 4500
            setGag((prev) => ({ ...prev, [id]: until }))
            setTick(nowMs() - epochRef.current)
          },
        }))
      }
    }

    // 文件卡
    const fileEls = (paint?chips.slice(-3):chips).map((c,i) => h('button', {
      key: 'file-' + c.file.id, type: 'button', className: 'dms-file', 'data-state': c.state,
      style: paint?{left:px(635),top:ph(334+66*i),width:pw(108),height:ph(48),flexDirection:'column',justifyContent:'center',overflow:'hidden'}:{ left: px(c.x), top: py(c.y) },
      'aria-label': `${fmtName(c.file.name)} 第${fmtVer(c.file.version)}版，${FILE_STATE_LABEL[c.state] || '状态未知'}，点击查看文件`,
      title: `${fmtName(c.file.name)} v${fmtVer(c.file.version)} · ${FILE_STATE_LABEL[c.state] || '状态未知'}`,
      onClick: () => emit('openFile', c.file.id),
    }, h('span', { className: 'dms-file__name',style:{maxWidth:'100%',overflow:'hidden',textOverflow:'ellipsis'} }, paint?fmtName(c.file.name):`${fmtName(c.file.name)} v${fmtVer(c.file.version)}`), h('span', { className: 'dms-file__state' }, c.label)))

    // 气泡
    const bubbleEls = bubbles.map((b) => h('button', {
      key: 'bub-' + b.id, type: 'button',
      className: 'dms-bubble' + (b.flip ? ' dms-bubble--flip' : '') + (b.kind === 'return' ? ' dms-bubble--return' : '') + (!reducedMotion && b.kind === 'chat' ? ' dms-bubble--pop' : ''),
      style: { left: px(b.rect.x), top: py(b.rect.y), width: pw(b.rect.w), minHeight: ph(b.rect.h) },
      'data-bubble': b.id,
      'aria-label': b.kind === 'return' ? '退回原因：' + b.text + '，点击查看文件' : '发言：' + b.text + '，点击定位原文',
      onClick: () => {
        if (b.kind === 'return' && b.fileId != null) emit('openFile', b.fileId)
        else if (b.msgId != null) emit('openMessage', b.msgId)
      },
    }, b.text,b.kind==='typing'?h('span',{className:reducedMotion?'':'dms-typing'},'•••'):null))

    const setHold=(id,key,on)=>{
      const time=nowMs()-epochRef.current
      holdEncounter(encounters,id,key,on,time)
      setTick(time)
    }
    const sceneHeight=paint?720:STAGE.h
    const liveBubbleEls=liveBubbles.flatMap(b=>{
      const open=b.ref!=null?'定位原文':b.taskId!=null?'查看任务':''
      const label=b.text+(open&&open!==b.text?'，'+open:'')
      const tail=h('svg',{key:'tail-'+b.id,viewBox:'0 0 '+STAGE.w+' '+sceneHeight,preserveAspectRatio:'none','aria-hidden':'true',className:'dms-enc-tail'},
        h('polygon',{points:b.tail.map(p=>p.join(',')).join(' '),fill:b.board?'#e7f6e9':'#fff8e6',stroke:b.board?'#24554d':'#2a2233',strokeWidth:1.4}))
      const content=h(open?'button':'div',{
        key:'encounter-'+b.id, type:open?'button':undefined,className:'dms-bubble dms-enc-bubble',role:open?undefined:'status',
        'data-encounter-bubble':b.id,'data-speaker':b.memberId??undefined,'data-board-encounter':b.board?'true':undefined,'aria-label':label,title:label,
        style:{left:px(b.rect.x),top:ph(b.rect.y),width:pw(b.rect.w),height:ph(b.rect.h),fontSize:b.fontPx+'px',lineHeight:b.linePx+'px',padding:b.padY+'px '+b.padX+'px',borderWidth:b.border+'px'},
        onMouseEnter:()=>setHold(b.id,'hover',true),onMouseLeave:()=>setHold(b.id,'hover',false),
        onFocus:()=>setHold(b.id,'focus',true),onBlur:()=>setHold(b.id,'focus',false),
        onClick:open?()=>b.ref!=null?emit('openMessage',b.ref):emit('openTask',b.taskId):undefined,
      },...b.visualLines.map((line,i)=>h('span',{key:i,className:'dms-enc-line','data-encounter-line':i},line)),
        b.showTask?h('small',{key:'action',className:'dms-enc-action',style:{fontSize:b.actionPx+'px',lineHeight:b.actionLinePx+'px',marginTop:b.actionGap+'px'}},'查看任务'):null)
      return [tail,content]
    })
    const exchangePapers=office.papers.flatMap(p=>{
      const a=posById.get(p.from),b=posById.get(p.to)
      if(!a||!b)return []
      const hand=Math.sign(b.x-a.x)*10
      const x=a.x+hand+(b.x-a.x-hand*2)*p.p,y=floorY(a.y)+(floorY(b.y)-floorY(a.y))*p.p
      return [h('span',{key:p.id,className:'dms-enc-paper','data-encounter-paper':p.id,'aria-hidden':'true',style:{
        left:px(x),top:ph(y-(paint?20:14)-Math.sin(p.p*Math.PI)*8),width:pw(paint?18:14),height:ph(paint?23:17),
      }})]
    })

    // 交互热点：会议室门、投影、未读灯
    const hotspots = []
    if(paint)for(const [title,x,y,w,hgt,click] of [['任务白板',300,6,400,80,props.openBoard],['打开会议室',306,90,390,100,()=>emit('openChat','meeting')],['成果柜',570,245,130,32,props.openCabinet],['复审收件盘',566,492,138,42,props.openBoard]])hotspots.push(h('button',{type:'button',key:title,className:'dms-hot',title:title==='任务白板'&&props.tasks?.length?props.tasks.join('\n'):title,'aria-label':title,onClick:click,style:{left:px(x),top:ph(y),width:pw(w),height:ph(hgt)}}))
    hotspots.push(h('button', {
      key: 'hot-door', type: 'button', className: 'dms-hot',
      style: { left: px(DOORS.meeting.x - 2), top: py(DOORS.meeting.y - 6), width: pw(DOORS.meeting.w + 4), height: ph(18) },
      'aria-label': '打开群聊：会议室门', onClick: () => emit('openChat', 'meeting'),
    }, h('span', { className: 'dms-hot__tip', 'aria-hidden': 'true' }, '打开会议室群聊')))
    if(!paint)hotspots.push(h('button', {
      key: 'hot-proj', type: 'button', className: 'dms-hot',
      style: { left: px(FURNITURE.meetingScreen.x), top: py(FURNITURE.meetingScreen.y), width: pw(FURNITURE.meetingScreen.w), height: ph(FURNITURE.meetingScreen.h) },
      'aria-label': '打开群聊：会议室投影', onClick: () => emit('openChat', 'meeting'),
    }, h('span', { className: 'dms-hot__tip', 'aria-hidden': 'true' }, '点投影打开群聊')))
    if (!paint) {
      const lmp = FURNITURE.unreadLamp
      const on = view.unread > 0
      const lampSvg = h('svg', { viewBox: '0 0 18 26', width: '100%', height: '100%', shapeRendering: 'crispEdges', 'aria-hidden': 'true', style: { display: 'block' } },
        h('rect', { x: 7, y: 0, width: 4, height: 6, fill: '#3a4057' }),
        h('rect', { x: 2, y: 5, width: 14, height: 18, fill: '#2a3147' }),
        h('rect', { x: 4, y: 8, width: 10, height: 10, fill: on ? '#ffd35c' : '#525d7a' }),
        h('rect', { x: 6, y: 10, width: 4, height: 3, fill: on ? '#fff2c4' : '#6b7694' }),
        h('rect', { x: 3, y: 23, width: 12, height: 3, fill: '#3a4057' }),
        on ? h('rect', { x: 1, y: 6, width: 16, height: 14, fill: '#ffd35c', opacity: 0.22 }) : null,
      )
      hotspots.push(h('button', {
        key: 'hot-lamp', type: 'button', className: 'dms-hot dms-lampbtn',
        style: { left: px(paint?628:lmp.x - 4), top: py(lmp.y - 2), width: pw(lmp.w + 8), height: ph(lmp.h + 4) },
        'aria-label': on ? `会议室未读灯亮：${view.unread} 条未读，点击打开会议室群聊` : '会议室未读灯：暂无未读，点击打开会议室群聊',
        onClick: () => emit('openChat', 'meeting'),
      }, h('span', { className: 'dms-lampwrap' }, lampSvg, h('span', { className: 'dms-lamp__count', 'data-zero': on ? '0' : '1', 'aria-hidden': 'true' }, String(view.unread)))))
    }

    // 阻塞原因弹层
    let popover = null
    if (hint != null) {
      const v = visible.find((x) => x.id === hint)
      if (v && v.state === 'blocked') {
        const m = v.member
        const waitName = m.waitingFor != null ? (nameOfMember(view, m.waitingFor, view.selfId) || '未在成员中') : null
        const reason = m.reason != null && String(m.reason).trim() ? String(m.reason) : '未说明原因'
        const waited = formatWait(view.now != null ? view.now : Date.now(), typeof m.since === 'number' ? m.since : 0)
        const wlog = 210, hlog = 92
        const left = clamp(v.x + 14, 4, STAGE.w - wlog - 4)
        const top = clamp(v.y - 40 - hlog - 8, 4, STAGE.h - hlog - 4)
        popover = h('div', {
          key: 'pop', className: 'dms-pop', role: 'dialog', 'aria-label': `${v.name} 的阻塞原因`,
          style: { left: px(left), top: py(top), width: pw(wlog) },
        },
          h('div', { className: 'dms-pop__title' },
            h('span', null, `${v.name} · 阻塞`),
            h('button', { type: 'button', className: 'dms-pop__close', 'aria-label': '关闭阻塞原因', onClick: () => setHint(null) }, '×')),
          h('div', { className: 'dms-pop__row' }, h('span', { className: 'dms-pop__k' }, '原因：'), h('span', { className: 'dms-pop__v' }, reason)),
          h('div', { className: 'dms-pop__row' }, h('span', { className: 'dms-pop__k' }, '等待：'), h('span', { className: 'dms-pop__v' }, waitName ? waitName : '未指明对象')),
          h('div', { className: 'dms-pop__row' }, h('span', { className: 'dms-pop__k' }, '已等：'), h('span', { className: 'dms-pop__v' }, waited)),
        )
      }
    }

    // 飞行文件、印章、彩纸、审稿文件（装饰层）
    const fxEls = []
    for (const tk of tokens) {
      fxEls.push(h('div', { key: 'tk-' + tk.id, className: 'dms-token dms-token--' + tk.tone, style: { left: px(tk.x), top: py(tk.y) } }, tk.label))
    }
    for (const s of stamps) {
      fxEls.push(h('div', {
        key: 'st-' + s.id, className: 'dms-stamp dms-stamp--' + s.kind,
        style: { left: px(s.x), top: py(s.y), '--k': String(s.scale), opacity: s.opacity },
      }, s.kind === 'return' ? '退回' : '通过'))
    }
    for (const v of visible) {
      if (!v.flags.reviewDoc) continue
      const dx = v.x + 16, dy = v.y - 38
      fxEls.push(h('div', {
        key: 'rd-' + v.id, style: {
          position: 'absolute', left: px(dx), top: py(dy), width: pw(18), height: ph(18),
          background: '#f6f2e4', border: 'calc(1.2 * var(--u)) solid #2a2233',
          boxShadow: 'inset 0 calc(4 * var(--u)) 0 calc(-1 * var(--u)), 0 calc(1 * var(--u)) 0 rgba(0,0,0,.35)',
        },
      }, h('span', { className: 'dms-rd-lines', style: { position: 'absolute', inset: '18% 16%' } })))
    }
    for (const c of confetti) {
      fxEls.push(h('div', { key: 'cf-' + c.i, className: 'dms-confetti', style: { left: px(c.x), top: py(c.y), background: c.color } }))
    }
    // 瞬时叠加（汗/烟/点/Zzz/电火花/白沫/断网图标）
    for (const v of visible) {
      const f = v.flags
      const top = v.y - (v.lie ? v.h : SPRITE_H*(paint&&v.actor.seat===0?1.6:1))
      if (f.sweat) fxEls.push(h('div', { key: 'sw-' + v.id, className: 'dms-fxitem dms-sweat', style: { left: px(v.x + 8), top: py(top + 2), width: pw(14), height: ph(10) } }, h('span'), h('span'), h('span')))
      if (f.smoke) fxEls.push(h('div', { key: 'sm-' + v.id, className: 'dms-fxitem dms-smoke', style: { left: px(v.x - 4), top: py(top - 2), width: pw(16), height: ph(10) } }, h('span'), h('span')))
      if (f.dots) fxEls.push(h('div', { key: 'dt-' + v.id, className: 'dms-fxitem dms-dots', style: { left: px(v.x - 22), top: py(top), width: pw(16), height: ph(5) } }, h('span'), h('span'), h('span')))
      if (f.zzz) fxEls.push(h('div', { key: 'zz-' + v.id, className: 'dms-fxitem dms-zzz', style: { left: px(v.x + 10), top: py(top - 2), width: pw(16), height: ph(12) } }, h('span'), h('span'), h('span')))
      if (f.foam) fxEls.push(h('div', { key: 'fm-' + v.id, className: 'dms-fxitem dms-foam', style: { left: px(v.x - 6), top: py(v.y - 14), width: pw(10), height: ph(10) } }, h('span'), h('span'), h('span')))
      if (f.sparks) {
        const sp = [[-14, 4], [12, 0], [-8, 22], [14, 22]]
        fxEls.push(h('div', { key: 'sk-' + v.id, className: 'dms-fxitem dms-sparks', style: { left: px(v.x - 10), top: py(top + 4), width: pw(20), height: ph(20) } },
          sp.map((p, i) => h('span', { key: i, style: { left: pw(p[0] + 10), top: ph(p[1]) } }))))
      }
      if (f.petrified) {
        fxEls.push(h('div', { key: 'pt-' + v.id, className: 'dms-fxitem', style: { left: px(v.x - 6), top: py(top + 6), width: pw(12), height: ph(10), background: 'repeating-linear-gradient(45deg, rgba(230,232,240,.85) 0 calc(2*var(--u)), transparent calc(2*var(--u)) calc(4*var(--u)))', border: 'calc(1*var(--u)) solid #b9c0d0' } }))
      }
      if (f.offline) {
        fxEls.push(h('div', { key: 'of-' + v.id, className: 'dms-fxitem', style: { left: px(v.x + 10), top: py(top - 6), width: pw(16), height: ph(10) } },
          h('svg', { viewBox: '0 0 16 10', width: '100%', height: '100%', shapeRendering: 'crispEdges', 'aria-hidden': 'true', style: { display: 'block' } },
            h('rect', { x: 1, y: 2, width: 14, height: 2, fill: '#8a96b8' }),
            h('rect', { x: 3, y: 5, width: 10, height: 2, fill: '#8a96b8' }),
            h('rect', { x: 5, y: 8, width: 6, height: 2, fill: '#8a96b8' }),
            h('rect', { x: 12, y: 0, width: 2, height: 2, fill: '#e06555' }),
            h('rect', { x: 10, y: 2, width: 2, height: 2, fill: '#e06555' }),
            h('rect', { x: 8, y: 4, width: 2, height: 2, fill: '#e06555' }),
            h('rect', { x: 6, y: 6, width: 2, height: 2, fill: '#e06555' }),
          )))
      }
    }

    const monEls = mons.map((m) => h('div', {
      key: 'mon-' + m.key, className: 'dms-mon', 'data-app': m.app, 'data-anim': m.anim ? '1' : '0',
      'data-screen': m.key,
      style: { left: px(m.screen.x), top: paint?ph(m.screen.top):py(m.screen.y), width: pw(m.screen.w), height: ph(m.screen.h) },
    }, h('span', { className: 'dms-mon__bezel' }), h('span', { className: 'dms-mon__screen' }), h('span', { className: 'dms-mon__stand' }), h('span', { className: 'dms-mon__base' })))

    const layer=html=>h('div',{className:'dms-static','aria-hidden':'true',dangerouslySetInnerHTML:{__html:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 460" preserveAspectRatio="none" width="100%" height="100%" shape-rendering="crispEdges">${html}</svg>`}})

    return h('div', {
      className: 'dms-root', ref: rootRef,
      style:large?{position:'fixed',inset:0,zIndex:9999,overflow:'auto',background:'#151928'}:undefined,
      'data-period': period, 'data-motion': reducedMotion ? 'reduced' : 'full',
      'data-version': SCENE_VERSION,
      role: 'group', 'aria-label': stageAria,
    },
      paint&&props.tasks?.length?h('section',{'aria-label':'当前任务清单',style:{boxSizing:'border-box',position:'absolute',width:1,height:1,overflow:'hidden',clipPath:'inset(50%)'}},
        h('div',{style:{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,paddingInlineEnd:30}},h('strong',null,'当前任务'),null),
        h('ul',{style:{paddingInlineStart:22,margin:'6px 0 0',display:'grid',gap:6}},props.tasks.map((task,i)=>h('li',{key:i,style:{minWidth:0,lineHeight:1.55,whiteSpace:'pre-wrap',overflowWrap:'anywhere',paddingInlineEnd:4}},task)))):null,
      layout.queued.length ? h('details', { className: 'dms-waitlist' },
        h('summary', { className: 'dms-waitlist__title' }, '候位成员（' + layout.queued.length + '）'),
        h('ul', { className: 'dms-waitlist__list' }, layout.queued.map((a) => {
          const mentor = a.mentorId && nameOfMember(view, a.mentorId, view.selfId)
          return h('li', { key: a.id }, h('button', { type: 'button', className: 'dms-waitlist__item', onClick: () => emit('openMember', a.id) },
            a.name + (modelLabel(a).name ? ' · ' + modelLabel(a).name : '') + ' · ' + (STATE_LABEL[a.state] || '状态未知') + (mentor ? ' · 带教：' + mentor : '') + (a.taskHint ? ' · ' + a.taskHint : '')))
        }))) : null,
      paint?h('button',{type:'button',title:large?'还原':'放大工位',onClick:()=>enlarge(!large),style:{position:large?'fixed':'absolute',top:5,right:5,zIndex:10,background:'#252940',border:'2px solid #69f3c3',color:'#fff2d2',fontSize:18,cursor:'pointer'}},large?'×':'⛶'):null,
      h('div', { className: 'dms-scroll' },
        h('div', { className: 'dms-frame', style: frameStyle },
          paint?h('canvas',{ref:canvas,width:720,height:720,'aria-hidden':true,style:{position:'absolute',inset:0,width:'100%',height:'100%',imageRendering:'pixelated'}}):layer(sc.bg),
          h('div', { className: 'dms-actors',style:{zIndex:1} }, actorEls),
          paint?null:layer(sc.fg),
          h('div', { className: 'dms-screens', 'aria-hidden': 'true' }, monEls),
          h('div', { className: 'dms-fx', 'aria-hidden': 'true' }, fxEls, exchangePapers),
          h('div', { className: 'dms-labels' }, labelEls, fileEls, hotspots, popover, bubbleEls, liveBubbleEls),
        )),
    )
  }
}

export const SCENE_VERSION = VERSION
