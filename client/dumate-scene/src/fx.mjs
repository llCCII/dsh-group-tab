// 一次性效果引擎：按 effect.id 去重；历史回放（首帧已存在的 effects）只记账不触发动画。
// 文件动画按文件 id 分道排队；不同文件并行，分支不自动串播。纯逻辑，可用假时钟测试。
import {
  FILE_ANCHORS, EXIT_MEETING, EXIT_OFFICE, routeFromEntry, pathBetween,
  polylineLength, pointAlong, STAGE,
} from './geometry.mjs'
import { bubbleDuration } from './bubbles.mjs'

export const CHEER_MS = 4200          // 彩蛋：起立欢呼时长，之后关机离场
export const FAULT_STATES = ['quota', 'token-limit', 'offline', 'failed']

export function createEngine() {
  return {
    hydrated: false,
    seen: new Set(),
    bubbles: [],
    tokens: [],
    stamps: [],
    gestures: [],
    walks: [],
    lanes: new Map(),
    celebration: null,
    celebrated: false,
    finale: false,
    interrupted: false,
    hidden: new Set(),
    lastAnchors: new Map(),
    stats: { ingested: 0, hydrated: 0 },
  }
}

export function effectKey(e) {
  if (e && e.id != null && String(e.id).length) return String(e.id)
  return `${e && e.type}|${e && e.refId}|${e && e.at}`
}

export function hasFault(view) {
  const list = Array.isArray(view && view.members) ? view.members : []
  return list.some((m) => m && FAULT_STATES.includes(m.state))
}

export function hydrate(engine, effects) {
  const list = Array.isArray(effects) ? effects : []
  for (const e of list) if (e && typeof e === 'object') { engine.seen.add(effectKey(e)); engine.stats.hydrated++ }
  engine.hydrated = true
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

function actorOf(ctx, id) {
  if (id == null || !ctx || !ctx.actors) return null
  return ctx.actors.get(String(id)) || null
}
function actorPoint(ctx, id) {
  const a = actorOf(ctx, id)
  return a ? { x: a.x, y: a.y - 20 } : null
}
function fileLabel(ctx, fileId) {
  const f = ctx && ctx.files && ctx.files.get(String(fileId))
  if (!f) return '文件'
  const nm = f.name != null ? String(f.name) : '文件'
  const ver = f.version != null ? String(f.version) : '1'
  return `${nm} v${ver}`
}

export function ingest(engine, view, t, ctx) {
  ctx = ctx || {}
  const effects = Array.isArray(view && view.effects) ? view.effects : []
  const done = []
  for (const e of effects) {
    if (!e || typeof e !== 'object') continue
    const key = effectKey(e)
    if (engine.seen.has(key)) continue
    engine.seen.add(key)
    if (e.replay === true) continue // 重连期间显式历史只记账，不播；也不允许同 ID 后续重播
    try { handleEffect(engine, e, key, t, view, ctx) } catch (err) { /* 单个坏 effect 不拖垮整场 */ }
    engine.stats.ingested++
    done.push(e.type)
  }
  return done
}

function handleEffect(engine, e, key, t, view, ctx) {
  const reduced = !!ctx.reducedMotion
  if (e.type === 'bubble') { handleBubble(engine, e, key, t, view, ctx); return }
  if (e.type === 'celebrate') { handleCelebrate(engine, e, key, t, view, ctx); return }
  if (e.type === 'recall') {
    if (engine.celebration) engine.interrupted = true
    engine.celebration = null
    engine.finale = false
    if (reduced) engine.hidden.delete(String(e.refId ?? e.to ?? ''))
  }
  if (reduced) return   // 低动效：除气泡与静态终态外不排瞬时动画
  switch (e.type) {
    case 'submit': case 'receive': case 'review': case 'return': case 'stamp':
      handleFileEffect(engine, e, key, t, view, ctx); break
    case 'arrive': handleArrive(engine, e, key, t, ctx); break
    case 'recall': handleRecall(engine, e, key, t, ctx); break
    case 'leave': handleLeave(engine, e, key, t, ctx); break
    case 'revive': handleRevive(engine, e, key, t, ctx); break
    default: break
  }
}

// ---------- 气泡 ----------
function handleBubble(engine, e, key, t, view, ctx) {
  const msgId = e.refId != null ? String(e.refId) : null
  if (!msgId) return
  const msg = ctx.messages && ctx.messages.get(msgId)
  if (!msg) return
  // 只有明确送达才播；聚合的 partial 由宿主确认具体可见收件人后再投影。
  if (msg.status !== 'delivered' && msg.status !== 'read') return
  const from = msg.from != null ? String(msg.from) : (e.from != null ? String(e.from) : null)
  if (!from) return
  if (!actorOf(ctx, from)) return   // 本人/不在场者：不虚构工位人物
  const text = (msg.bubble != null && String(msg.bubble).trim()) || (msg.summary != null ? String(msg.summary).trim() : '')
  if (!text) return
  engine.bubbles.push({ id: key, msgId, memberId: from, text, kind: 'chat', start: t, dur: bubbleDuration(text) })
}

// ---------- 文件 ----------
function laneStart(engine, fileId, t) {
  const prev = engine.lanes.get(fileId) || 0
  return Math.max(t, prev)
}

function handleFileEffect(engine, e, key, t, view, ctx) {
  const fileId = String(e.refId == null ? '' : e.refId)
  const file = ctx.files && ctx.files.get(fileId)
  if (!file) return // 不为缺失或不可见的附件编造文件飞行动画
  const label = fileLabel(ctx, fileId)
  const authorId = file && file.authorId != null ? String(file.authorId) : (e.from != null ? String(e.from) : null)
  const reviewerId = file && file.reviewerId != null ? String(file.reviewerId) : (e.to != null ? String(e.to) : null)
  const st = laneStart(engine, fileId, t)

  switch (e.type) {
    case 'submit': {
      const from = actorPoint(ctx, authorId) || { x: FILE_ANCHORS.inbox.x, y: FILE_ANCHORS.inbox.y - 30 }
      const dur = 950
      engine.tokens.push({ id: key, fileId, label, tone: 'plain', from, to: FILE_ANCHORS.inbox, arc: 34, start: st, dur })
      engine.lanes.set(fileId, st + dur)
      break
    }
    case 'receive': {
      const to = actorPoint(ctx, reviewerId) || { x: FILE_ANCHORS.inbox.x, y: FILE_ANCHORS.inbox.y - 40 }
      const dur = 800
      engine.tokens.push({ id: key, fileId, label, tone: 'plain', from: { ...FILE_ANCHORS.inbox }, to, arc: 26, start: st, dur })
      if (reviewerId) engine.gestures.push({ id: key + ':g', memberId: reviewerId, kind: 'receive', start: st + dur, dur: 450 })
      engine.lanes.set(fileId, st + dur + 450)
      break
    }
    case 'review': {
      const dur = 1500
      if (reviewerId) engine.gestures.push({ id: key + ':g', memberId: reviewerId, kind: 'review', start: st, dur })
      engine.lanes.set(fileId, st + dur)
      break
    }
    case 'return': {
      const revPt = actorPoint(ctx, reviewerId) || { x: FILE_ANCHORS.inbox.x, y: FILE_ANCHORS.inbox.y - 30 }
      const auPt = actorPoint(ctx, authorId) || revPt
      const stampStart = st
      engine.stamps.push({ id: key + ':stamp', kind: 'return', x: revPt.x + 20, y: revPt.y - 30, start: stampStart, dur: 700 })
      const flyStart = st + 350
      engine.tokens.push({ id: key, fileId, label, tone: 'red', from: revPt, to: auPt, arc: 30, start: flyStart, dur: 900 })
      const land = flyStart + 900
      const authorActor = actorOf(ctx, authorId)
      const isIntern = authorActor && authorActor.kind === 'intern'
      const gDur = isIntern ? 1500 : 2000
      if (authorId) engine.gestures.push({ id: key + ':g', memberId: authorId, kind: isIntern ? 'wipe' : 'petrify', start: land, dur: gDur })
      const reason = file && file.reason != null ? String(file.reason).trim() : ''
      const text = reason ? `退回：${reason}` : '文件被退回，请按意见返工'
      if (authorId) engine.bubbles.push({ id: key + ':ret', msgId: null, fileId, memberId: authorId, text, kind: 'return', start: land, dur: 5200 })
      engine.lanes.set(fileId, land + gDur)
      break
    }
    case 'stamp': {
      const revPt = actorPoint(ctx, reviewerId) || { x: FILE_ANCHORS.inbox.x, y: FILE_ANCHORS.inbox.y - 30 }
      engine.stamps.push({ id: key + ':stamp', kind: 'pass', x: revPt.x + 20, y: revPt.y - 30, start: st, dur: 700 })
      const flyStart = st + 350
      engine.tokens.push({ id: key, fileId, label, tone: 'green', from: revPt, to: { ...FILE_ANCHORS.pending }, arc: 48, start: flyStart, dur: 1050 })
      engine.lanes.set(fileId, flyStart + 1050)
      break
    }
  }
}

// ---------- 成员走位 ----------
function clearMemberWalks(engine, memberId, kinds) {
  engine.walks = engine.walks.filter((w) => !(w.memberId === memberId && kinds.includes(w.kind)))
}

// Keep departing sprites outside the live roster: they own no seat or task.
export function syncOfficeWalks(engine, actors, encounters, now, reduced) {
  const next = new Map(actors.map(a=>[a.id,a]))
  const previous = engine.officeRoster
  engine.officeRoster = next
  if (!previous || reduced) {
    engine.walks = []
    return
  }
  const busy = new Set()
  for (const e of [...encounters.queue,...encounters.active.map(item=>item.event)]) {
    if (e.mode==='handoff') { busy.add(e.from); busy.add(e.to) }
  }
  const walk = (actor, leaving) => {
    const {id,x,y}=actor
    const current=activeWalk(engine,id,now)
    const route=routeFromEntry(x,y)
    // The painted office opens on the right, not at the meeting table.
    const points=[[794,193],[726,193],...route.slice(1)]
    if(leaving)points.reverse()
    if(current){
      const leg=current.walk.points
      const travelled=polylineLength(leg)*current.p
      let length=0, i=1
      for(;i<leg.length;i++){
        length+=Math.hypot(leg[i][0]-leg[i-1][0],leg[i][1]-leg[i-1][1])
        if(length>=travelled)break
      }
      points.splice(0,points.length,[current.x,current.y],...leg.slice(0,i).reverse())
      if(!leaving)points.push([x,y])
    }
    clearMemberWalks(engine,id,['in','out'])
    engine.walks.push({memberId:id,kind:leaving?'out':'in',actor,points,start:now,preMs:0,
      dur:clamp(polylineLength(points)*4,450,4200)})
  }
  for(const a of actors)if(!previous.has(a.id)&&a.seat!==0)walk(a,false)
  for(const [id,a] of previous)if(!next.has(id)){
    if(busy.has(id))next.set(id,a)
    else walk(a,true)
  }
}

function handleArrive(engine, e, key, t, ctx) {
  const id = e.refId != null ? String(e.refId) : (e.to != null ? String(e.to) : null)
  const a = actorOf(ctx, id)
  if (!a) return
  clearMemberWalks(engine, id, ['leave', 'arrive', 'recall'])
  engine.hidden.delete(id)
  const pts = [[416, 184], ...routeFromEntry(a.x, a.y)]
  const len = polylineLength(pts)
  const dur = clamp((len / 210) * 1000, 800, 4200)
  engine.walks.push({ id: key, memberId: id, kind: 'arrive', points: pts, start: t, preMs: 0, dur, fade: false, carry: false })
  engine.gestures.push({ id: key + ':attention', memberId: id, kind: 'attention', start: t + dur, dur: 1500 })
}

function handleRecall(engine, e, key, t, ctx) {
  const id = e.refId != null ? String(e.refId) : (e.to != null ? String(e.to) : null)
  const a = actorOf(ctx, id)
  if (!a) return
  clearMemberWalks(engine, id, ['leave', 'arrive', 'recall'])
  engine.hidden.delete(id)
  const prev = engine.lastAnchors.get(id)
  const from = prev ? { x: prev.x, y: prev.y } : { x: a.x, y: a.y }
  const target = { x: a.x, y: a.y }
  const pre = 450   // 吓一跳 + 藏手机
  engine.gestures.push({ id: key + ':startle', memberId: id, kind: 'startle', start: t, dur: pre })
  const moving = Math.hypot(target.x - from.x, target.y - from.y) > 6
  if (moving) {
    const pts = pathBetween(from, target)
    const len = polylineLength(pts)
    const dur = clamp((len / 270) * 1000, 450, 5200)
    engine.walks.push({ id: key, memberId: id, kind: 'recall', points: pts, start: t, preMs: pre, dur, fade: false, carry: false })
  }
}

function handleLeave(engine, e, key, t, ctx) {
  const id = e.refId != null ? String(e.refId) : (e.to != null ? String(e.to) : null)
  const a = actorOf(ctx, id)
  if (!a) {
    if (id) engine.hidden.add(id)
    return
  }
  clearMemberWalks(engine, id, ['leave', 'arrive', 'recall'])
  const exit = a.kind === 'fixed' && a.seat === 0 ? EXIT_OFFICE : EXIT_MEETING
  const pts = pathBetween({ x: a.x, y: a.y }, exit)
  const len = polylineLength(pts)
  const dur = clamp((len / 200) * 1000, 700, 4600)
  engine.walks.push({ id: key, memberId: id, kind: 'leave', points: pts, start: t, preMs: 0, dur, fade: true, carry: a.kind === 'intern' })
}

function handleRevive(engine, e, key, t, ctx) {
  const id = e.refId != null ? String(e.refId) : (e.to != null ? String(e.to) : null)
  if (!id || !actorOf(ctx, id)) return
  engine.gestures.push({ id: key + ':shock', memberId: id, kind: 'shock', start: t, dur: 1300 })
  engine.gestures.push({ id: key + ':spiky', memberId: id, kind: 'spiky', start: t + 1300, dur: 900 })
}

// ---------- 彩蛋（只庆祝一次；故障/召回优先） ----------
function handleCelebrate(engine, e, key, t, view, ctx) {
  if (engine.celebrated) return
  if (hasFault(view)) return
  if (ctx.reducedMotion) { engine.celebrated = true; engine.finale = true; return }                      // 故障优先：本次不庆祝
  engine.celebrated = true
  const anchors = new Map()
  const exits = new Map()
  let maxExit = 0
  const list = ctx.actors ? [...ctx.actors.values()] : []
  for (const a of list) {
    anchors.set(a.id, { x: a.x, y: a.y })
    const exit = a.kind === 'fixed' && a.seat === 0 ? EXIT_OFFICE : EXIT_MEETING
    const pts = pathBetween({ x: a.x, y: a.y }, exit)
    const dur = clamp((polylineLength(pts) / 200) * 1000, 700, 4200)
    exits.set(a.id, { points: pts, dur })
    if (dur > maxExit) maxExit = dur
  }
  engine.celebration = { id: key, start: t, anchors, exits, maxExit, totalLife: CHEER_MS + maxExit }
}

// ---------- 每帧裁剪与生命周期 ----------
export function prune(engine, t, view) {
  // 低动效已处于终态时，故障也要能恢复静态场景。
  if (engine.finale && hasFault(view)) { engine.finale = false; engine.interrupted = true }
  for (const [id, until] of engine.lanes) if (until <= t) engine.lanes.delete(id)
  engine.bubbles = engine.bubbles.filter((b) => t < b.start + b.dur)
  engine.tokens = engine.tokens.filter((x) => t < x.start + x.dur)
  engine.stamps = engine.stamps.filter((x) => t < x.start + x.dur)
  engine.gestures = engine.gestures.filter((g) => t < g.start + g.dur)
  const keep = []
  for (const w of engine.walks) {
    const end = w.start + w.preMs + w.dur
    if (t < end + 80) { keep.push(w); continue }
    if (w.kind === 'leave') engine.hidden.add(w.memberId)
  }
  engine.walks = keep
  // 成员重新出现在 view 中（如刷新后换对象）时清理过期隐藏
  if (engine.hidden.size) {
    const present = new Set((Array.isArray(view && view.members) ? view.members : []).map((m) => String(m.id)))
    for (const id of [...engine.hidden]) if (!present.has(id)) engine.hidden.delete(id)
  }
  const c = engine.celebration
  if (c) {
    const recallActive = engine.gestures.some((g) => g.kind === 'startle') || engine.walks.some((w) => w.kind === 'recall')
    if (hasFault(view) || recallActive) { engine.celebration = null; engine.interrupted = true }
    else if (t >= c.start + c.totalLife) { engine.celebration = null; engine.finale = true }
  }
}

// ---------- 查询 ----------
export function activeBubbles(engine, t) {
  return engine.bubbles.filter((b) => t >= b.start && t < b.start + b.dur)
}

export function activeTokens(engine, t) {
  const out = []
  for (const x of engine.tokens) {
    if (t < x.start || t >= x.start + x.dur) continue
    const p = (t - x.start) / x.dur
    const bx = x.from.x + (x.to.x - x.from.x) * p
    const by = x.from.y + (x.to.y - x.from.y) * p - Math.sin(Math.PI * p) * (x.arc || 0)
    out.push({ ...x, progress: p, x: bx, y: by })
  }
  return out
}

export function activeStamps(engine, t) {
  const out = []
  for (const s of engine.stamps) {
    if (t < s.start || t >= s.start + s.dur) continue
    const p = (t - s.start) / s.dur
    out.push({ ...s, progress: p, scale: p < 0.18 ? 0.6 + (p / 0.18) * 0.4 : 1, opacity: p > 0.72 ? Math.max(0, 1 - (p - 0.72) / 0.28) : 1 })
  }
  return out
}

export const GESTURE_PRIORITY = ['shock', 'spiky', 'petrify', 'wipe', 'startle', 'review', 'receive', 'attention']

export function activeGestures(engine, memberId, t) {
  return engine.gestures.filter((g) => g.memberId === memberId && t >= g.start && t < g.start + g.dur)
}

export function topGesture(engine, memberId, t) {
  const list = activeGestures(engine, memberId, t)
  if (!list.length) return null
  for (const kind of GESTURE_PRIORITY) {
    const g = list.find((x) => x.kind === kind)
    if (g) return g
  }
  return list[0]
}

export function activeWalk(engine, memberId, t) {
  for (const w of engine.walks) {
    if (w.memberId !== memberId) continue
    const pre = w.start + (w.preMs || 0)
    const end = pre + w.dur
    if (t < w.start || t >= end) continue
    if (t < pre) return { walk: w, x: w.points[0][0], y: w.points[0][1], p: 0, phase: 'pre' }
    const p = (t - pre) / w.dur
    const pos = pointAlong(w.points, p)
    return { walk: w, x: pos.x, y: pos.y, p, phase: 'walk' }
  }
  return null
}

export function celebrationView(engine, t) {
  const c = engine.celebration
  if (!c) return null
  const el = t - c.start
  if (el < 0) return null
  return { el, phase: el < CHEER_MS ? 'cheer' : 'exit', exitEl: el - CHEER_MS, totalLife: c.totalLife, maxExit: c.maxExit }
}

export function isHidden(engine, memberId) {
  return engine.hidden.has(memberId)
}
