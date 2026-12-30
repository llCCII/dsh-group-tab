// 布局算法：七固定席 + 右下板凳 + 实习生环绕带教者 + 休息区分派 + 溢出候位。
// 纯函数；只用 view 数据，不产生业务事件。所有位置为逻辑像素锚点（脚底）。
import {
  SEATS, FIXED_SEAT_COUNT, BENCH_SLOTS, REST_SLOTS, STAGE,
  actorBox, rectToBox, overlap, obstacleBoxes, inWall,
} from './geometry.mjs'
import { hashId, lookOf, modelLabel } from './people.mjs'

// 环绕带教者的候选偏移（按优先级）
export const WORK_RING = [[-50, 0], [50, 0], [-50, -34], [50, -34], [-76, 0], [76, 0], [-76, -34], [76, -34], [-50, 14], [50, 14], [-76, 14], [76, 14], [-102, 0], [102, 0], [-26, 26], [26, 26], [-102, 14], [102, 14]]
export const REST_RING = [[36, 24], [-36, 24], [62, 14], [-62, 14], [76, 24], [-76, 24], [36, 38], [-36, 38], [88, 10], [-88, 10], [62, 36], [-62, 36], [100, 24], [-100, 24]]

// 包围盒边界（box 的四边）
export const BOUNDS = {
  office: { minX: 18, maxX: 202, minY: 18, maxY: 182 },
  work: { minX: 18, maxX: 702, minY: 200, maxY: 340 },
  extend: { minX: 306, maxX: 702, minY: 350, maxY: 452 },
  rest: { minX: 20, maxX: 282, minY: 356, maxY: 452 },
}

const REST_OVERFLOW = [
  { id: 'rest-ov1', x: 66, y: 452, kind: 'phone' },
  { id: 'rest-ov2', x: 216, y: 450, kind: 'phone' },
  { id: 'rest-ov3', x: 130, y: 440, kind: 'phone' },
  { id: 'rest-ov4', x: 240, y: 410, kind: 'phone' },
]

function overflowGrid() {
  const out = []
  for (const y of [452, 396]) for (let x = 318; x <= 690; x += 34) out.push({ x, y })
  return out
}
const OVERFLOW_GRID = overflowGrid()

function isFixed(m) { return Number.isInteger(m.seat) && m.seat >= 0 && m.seat <= 6 }
function isIntern(m) { return !isFixed(m) && typeof m.mentorId === 'string' && m.mentorId.length > 0 }
function isResting(m) { return m.state === 'resting' }

function fitBox(box, bounds) {
  return box.x1 >= bounds.minX && box.x2 <= bounds.maxX && box.y1 >= bounds.minY && box.y2 <= bounds.maxY
}

export function computeLayout(view) {
  const members = Array.isArray(view && view.members) ? view.members : []
  const byId = new Map()
  for (const m of members) if (m && m.id != null) byId.set(String(m.id), m)

  const actors = []
  const occupied = []           // actor boxes
  const obstacles = obstacleBoxes()
  const usedRest = new Set()
  const seatsTaken = new Map()  // seat → member id（必须唯一）

  // 1) 休息区分派（所有 resting 成员，含主控/临时/实习生）
  const restingMembers = members.filter(isResting).slice().sort((a, b) => {
    const ha = hashId(a.id), hb = hashId(b.id)
    return ha - hb || String(a.id).localeCompare(String(b.id))
  })
  const restAssign = new Map()  // memberId → slot
  const restBoxes = []
  for (const m of restingMembers) {
    const h = hashId(m.id)
    const pool = REST_SLOTS.concat(REST_OVERFLOW)
    const n = pool.length
    let chosen = null
    for (let k = 0; k < n; k++) {
      // 先试正常休息位，用完再试候位，避免空沙发被闲置。
      const regular = REST_SLOTS.length
      const slot = k < regular ? pool[(h + k) % regular] : pool[k]
      if (usedRest.has(slot.id)) continue
      if (slot.group === 'sofa') {
        let conflict = false
        for (const id of usedRest) {
          const s = REST_SLOTS.find((r) => r.id === id)
          if (s && s.group === 'sofa' && (slot.kind === 'sleep' || s.kind === 'sleep')) { conflict = true; break }
        }
        if (conflict) continue
      }
      // 校验包围盒不越界不撞墙（沙发合住由 group 保证不重叠）
      const half = slot.kind === 'sleep' ? 22 : 12
      const box = { x1: slot.x - half, y1: slot.y - (slot.kind === 'sleep' ? 18 : 36), x2: slot.x + half, y2: slot.y }
      if (!fitBox(box, BOUNDS.rest) || inWall(box)) continue
      if (restBoxes.some((b) => overlap(b, box))) continue
      restBoxes.push(box)
      chosen = slot
      break
    }
    if (!chosen) continue
    usedRest.add(chosen.id)
    restAssign.set(String(m.id), chosen)
  }

  // 2) 临时成员板凳序号：按 (hash(id), id) 稳定排序，不随状态变化漂移
  const temps = members.filter((m) => !isFixed(m) && !isIntern(m)).slice().sort((a, b) => {
    const rank = Number(b.benchPriority === 1) - Number(a.benchPriority === 1)
    if (rank) return rank
    const ha = hashId(a.id), hb = hashId(b.id)
    return ha - hb || String(a.id).localeCompare(String(b.id))
  })
  const benchIndex = new Map()
  temps.forEach((m, i) => benchIndex.set(String(m.id), i))

  const queued = []
  function queue(m) {
    queued.push({ id: String(m.id), name: displayName(m, members), state: m.state, mentorId: m.mentorId, modelName: m.modelName, modelNumber: m.modelNumber, taskHint: m.taskHint })
  }

  // 3) 固定席 + 板凳 + 休息位先落位（实习生环绕需要避开它们）
  function pushActor(m, fields) {
    const a = { id: String(m.id), member: m, name: displayName(m, members), look: lookOf(m), overflow: false, ...fields }
    const model = modelLabel(m)
    if (model.name) { a.modelName = model.name; a.modelBrand = model.brand }
    if (model.number) a.modelNumber = model.number
    if (m.taskHint != null && String(m.taskHint).trim()) a.taskHint = String(m.taskHint).trim()
    actors.push(a)
    if (a.box) occupied.push(a.box)
    return a
  }

  for (const m of members) {
    const id = String(m.id)
    if (isFixed(m)) {
      const seat = SEATS[m.seat]
      if (seatsTaken.has(m.seat)) {
        // 异常数据（同席重复）：先到者占席，后到者按溢出候位处理，不丢人也不抢席
        let placedDup = null
        for (const p of OVERFLOW_GRID) {
          const box = actorBox(p.x, p.y)
          if (!fitBox(box, BOUNDS.extend) || inWall(box)) continue
          if (occupied.some((b) => overlap(b, box)) || obstacles.some((o) => overlap(o, box))) continue
          placedDup = { x: p.x, y: p.y, box }
          break
        }
        if (placedDup) pushActor(m, { kind: 'bench', benchIndex: 99, place: 'overflow', overflow: true, duplicateSeat: true, x: placedDup.x, y: placedDup.y, box: placedDup.box })
        else queue(m)
        continue
      }
      seatsTaken.set(m.seat, id)
      if (isResting(m)) {
        const slot = restAssign.get(id)
        if (!slot) { queue(m); continue }
        const lie = slot.kind === 'sleep'
        const box = { x1: slot.x - (lie ? 22 : 12), y1: slot.y - (lie ? 18 : 36), x2: slot.x + (lie ? 22 : 12), y2: slot.y }
        pushActor(m, { kind: 'fixed', seat: m.seat, place: 'rest', x: slot.x, y: slot.y, restSlot: slot.id, restKind: slot.kind, deskKept: true, box })
      } else {
        pushActor(m, { kind: 'fixed', seat: m.seat, place: 'seat', x: seat.x, y: seat.y, box: actorBox(seat.x, seat.y) })
      }
    } else if (!isIntern(m)) {
      const bi = benchIndex.get(id)
      if (isResting(m)) {
        const slot = restAssign.get(id)
        if (!slot) { queue(m); continue }
        const lie = slot.kind === 'sleep'
        const box = { x1: slot.x - (lie ? 22 : 12), y1: slot.y - (lie ? 18 : 36), x2: slot.x + (lie ? 22 : 12), y2: slot.y }
        pushActor(m, { kind: 'bench', benchIndex: bi, place: 'rest', x: slot.x, y: slot.y, restSlot: slot.id, restKind: slot.kind, box })
      } else if (bi < BENCH_SLOTS.length) {
        const b = BENCH_SLOTS[bi]
        pushActor(m, { kind: 'bench', benchIndex: bi, place: 'bench', x: b.x, y: b.y, box: actorBox(b.x, b.y) })
      } else {
        // 板凳溢出：延伸区候位格
        let placed = null
        for (const p of OVERFLOW_GRID) {
          const box = actorBox(p.x, p.y)
          if (!fitBox(box, BOUNDS.extend) || inWall(box)) continue
          if (occupied.some((b) => overlap(b, box)) || obstacles.some((o) => overlap(o, box))) continue
          placed = { x: p.x, y: p.y, box }
          break
        }
        if (!placed) { queue(m); continue }
        pushActor(m, { kind: 'bench', benchIndex: bi, place: 'overflow', overflow: true, x: placed.x, y: placed.y, box: placed.box })
      }
    }
  }
  // 固定席未被占用的（保持"离席留桌"：无演员，桌由 scenery 常驻绘制）
  const actorByMember = new Map(actors.map((a) => [a.id, a]))

  // 4) 实习生环绕带教者（确定性顺序）
  const interns = members.filter(isIntern).slice().sort((a, b) => {
    const ha = hashId(a.id), hb = hashId(b.id)
    return ha - hb || String(a.id).localeCompare(String(b.id))
  })
  for (const m of interns) {
    const id = String(m.id)
    if (isResting(m)) {
      const slot = restAssign.get(id)
      if (!slot) { queue(m); continue }
      const lie = slot.kind === 'sleep'
      const box = { x1: slot.x - (lie ? 22 : 12), y1: slot.y - (lie ? 18 : 36), x2: slot.x + (lie ? 22 : 12), y2: slot.y }
      pushActor(m, { kind: 'intern', mentorId: String(m.mentorId), place: 'rest', x: slot.x, y: slot.y, restSlot: slot.id, restKind: slot.kind, box })
      continue
    }
    const mentorMember = byId.get(String(m.mentorId))
    const mentorActor = actorByMember.get(String(m.mentorId))
    const mentorBase = mentorMember ? (mentorActor ? { x: mentorActor.x, y: mentorActor.y, place: mentorActor.place, box: mentorActor.box } : null) : null

    let placed = null
    let mode = 'work'
    if (mentorBase) {
      const mentorAtRest = mentorBase.place === 'rest' || mentorBase.place === 'restOverflow'
      if (mentorAtRest) {
        mode = 'rest'
        placed = tryRing(mentorBase.x, mentorBase.y, REST_RING, BOUNDS.rest, false)
      } else {
        const baseY = mentorBase.y
        const bounds = baseY <= 344 ? (mentorBase.x < 220 && baseY < 190 ? BOUNDS.office : BOUNDS.work) : BOUNDS.extend
        placed = tryRing(mentorBase.x, baseY, WORK_RING, bounds, true)
        if (!placed) { mode = 'overflow'; }
      }
    }
    if (!placed) {
      // 无带教者或环绕位已满：延伸区候位格（不占固定桌）
      for (const p of OVERFLOW_GRID) {
        const box = actorBox(p.x, p.y)
        if (!fitBox(box, BOUNDS.extend) || inWall(box)) continue
        if (occupied.some((b) => overlap(b, box)) || obstacles.some((o) => overlap(o, box))) continue
        placed = { x: p.x, y: p.y, box }
        break
      }
      mode = 'overflow'
    }
    if (!placed) { queue(m); continue }
    pushActor(m, {
      kind: 'intern', mentorId: String(m.mentorId), place: placed && mode === 'rest' ? 'rest' : (placed && mode === 'overflow' ? 'overflow' : 'ring'),
      x: placed.x, y: placed.y, box: placed.box, overflow: mode === 'overflow', orphan: !mentorBase,
    })
  }

  function tryRing(bx, by, offsets, bounds, checkObstacles) {
    for (const [dx, dy] of offsets) {
      const x = bx + dx, y = by + dy
      const box = actorBox(x, y)
      if (!fitBox(box, bounds)) continue
      if (inWall(box)) continue
      if (occupied.some((b) => overlap(b, box))) continue
      if (checkObstacles && obstacles.some((o) => overlap(o, box))) continue
      return { x, y, box }
    }
    return null
  }

  // 排序输出：固定席按 seat，其余按 id，便于稳定渲染与测试
  for(const a of actors)if(a.kind==='intern')actorByMember.set(a.id,a)
  actors.sort((a, b) => {
    const sa = a.kind === 'fixed' ? a.seat : 100 + hashId(a.id) % 100000
    const sb = b.kind === 'fixed' ? b.seat : 100 + hashId(b.id) % 100000
    return sa - sb
  })

  return {
    actors,
    queued,
    actorByMember,
    fixedSeats: SEATS,
    fixedSeatCount: FIXED_SEAT_COUNT,
    restAssign,
    benchIndex,
    seatsTaken,
  }
}

const CN_NUM = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十']
function displayName(member, all) {
  if (member && typeof member.name === 'string' && member.name.trim()) return member.name.trim()
  const idx = all.indexOf(member)
  return '成员' + (CN_NUM[idx + 1] || String(idx + 1))
}

// 中文名解析（等待对象等；内部 id 只用于关联，不进 UI）
export function nameOfMember(view, memberId, selfId) {
  if (memberId == null) return null
  if (selfId != null && String(memberId) === String(selfId)) return '你'
  const list = Array.isArray(view && view.members) ? view.members : []
  const m = list.find((x) => String(x.id) === String(memberId))
  if (!m) return null
  return displayName(m, list)
}

export { displayName }
