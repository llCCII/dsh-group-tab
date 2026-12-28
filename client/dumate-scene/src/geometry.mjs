// 四区像素办公室几何：逻辑像素坐标（720×460），墙、门、家具、工位、板凳、休息位、路径。
// 所有坐标均为"脚底锚点"或左上角矩形，单位=逻辑像素；渲染时换算为百分比/缩放单位。

export const STAGE = { w: 720, h: 460 }
export const MIN_STAGE_W = 600   // 窄屏低于此宽度时出现横向滚动（保字可读）
export const MAX_SCALE = 1.6

// ---------- 墙体（碰撞/避让用矩形；绘制时由 scenery 负责） ----------
export const WALLS = [
  { x: 0, y: 0, w: 720, h: 6, id: 'outer-top' },
  { x: 0, y: 454, w: 720, h: 6, id: 'outer-bottom' },
  { x: 0, y: 0, w: 6, h: 460, id: 'outer-left' },
  { x: 714, y: 0, w: 6, h: 460, id: 'outer-right' },
  { x: 214, y: 0, w: 6, h: 192, id: 'office-right' },
  // 上带与工作区之间
  { x: 0, y: 186, w: 84, h: 6, id: 'band-a' },
  { x: 116, y: 186, w: 284, h: 6, id: 'band-b' },
  { x: 432, y: 186, w: 288, h: 6, id: 'band-c' },
  // 休息区与工作区之间
  { x: 6, y: 344, w: 122, h: 6, id: 'rest-top-a' },
  { x: 164, y: 344, w: 130, h: 6, id: 'rest-top-b' },
  { x: 294, y: 344, w: 6, h: 110, id: 'rest-right' },
]

export const DOORS = {
  office: { x: 84, y: 186, w: 32, h: 6, name: '主控办公室门' },
  meeting: { x: 400, y: 186, w: 32, h: 6, name: '会议室门' },
  rest: { x: 128, y: 344, w: 36, h: 6, name: '休息区拱门' },
}

// ---------- 四区 ----------
export const ZONES = {
  office: { x: 6, y: 6, w: 208, h: 180, label: '主控办公室' },
  meeting: { x: 220, y: 6, w: 494, h: 180, label: '会议室' },
  work: { x: 6, y: 192, w: 708, h: 152, label: '工作区' },
  rest: { x: 6, y: 350, w: 288, h: 104, label: '休息区' },
  extend: { x: 300, y: 350, w: 414, h: 104, label: '工作区延伸' },
}

// ---------- 固定七席（seat 0 主控，1–6 依次 秃头哥/论文手/绘图手/调研手/审稿哥/分析师） ----------
// 视觉排布遵循总规格：上排 秃头哥 论文手 绘图手；下排 调研手 分析师 审稿哥（审稿哥在最右，旁设收件盘/退回盘/印章）
export const SEATS = [
  { seat: 0, key: 'boss', x: 100, y: 112, zone: 'office', desk: { x: 64, y: 96, w: 72, h: 26 }, screen: { x: 68, y: 82, w: 22, h: 16 } },
  { seat: 1, key: 'coder', x: 105, y: 250, zone: 'work', desk: { x: 69, y: 234, w: 72, h: 26 }, screen: { x: 73, y: 220, w: 22, h: 16 } },
  { seat: 2, key: 'paper', x: 303, y: 250, zone: 'work', desk: { x: 267, y: 234, w: 72, h: 26 }, screen: { x: 271, y: 220, w: 22, h: 16 } },
  { seat: 3, key: 'draw', x: 501, y: 250, zone: 'work', desk: { x: 465, y: 234, w: 72, h: 26 }, screen: { x: 469, y: 220, w: 22, h: 16 } },
  { seat: 4, key: 'search', x: 105, y: 318, zone: 'work', desk: { x: 69, y: 302, w: 72, h: 26 }, screen: { x: 73, y: 288, w: 22, h: 16 } },
  { seat: 5, key: 'review', x: 501, y: 318, zone: 'work', desk: { x: 465, y: 302, w: 72, h: 26 }, screen: { x: 469, y: 288, w: 22, h: 16 } },
  { seat: 6, key: 'analyst', x: 303, y: 318, zone: 'work', desk: { x: 267, y: 302, w: 72, h: 26 }, screen: { x: 271, y: 288, w: 22, h: 16 } },
]
export const FIXED_SEAT_COUNT = 7

// ---------- 办公/会议/休息家具矩形 ----------
export const FURNITURE = {
  whiteboard: { x: 22, y: 12, w: 100, h: 40 },
  officeWindow: { x: 142, y: 12, w: 58, h: 36 },
  intercom: { x: 122, y: 100, w: 14, h: 14 },
  pendingTable: { x: 156, y: 104, w: 54, h: 66 },
  deliveryShelf: { x: 166, y: 54, w: 44, h: 30 },
  meetingScreen: { x: 470, y: 10, w: 214, h: 54 },
  meetingWindow: { x: 244, y: 12, w: 96, h: 36 },
  unreadLamp: { x: 442, y: 18, w: 18, h: 26 },
  meetingTable: { x: 280, y: 104, w: 380, h: 42 },
  meetingPlant: { x: 676, y: 128, w: 36, h: 48 },
  restWindow: { x: 34, y: 342, w: 80, h: 30 },
  sofa: { x: 14, y: 388, w: 108, h: 56 },
  water: { x: 200, y: 386, w: 26, h: 58 },
  plant: { x: 246, y: 360, w: 42, h: 88 },
  inbox: { x: 566, y: 298, w: 38, h: 24 },
  returnTray: { x: 566, y: 324, w: 38, h: 20 },
  stamp: { x: 614, y: 302, w: 30, h: 28 },
}
// 会议椅（仅装饰，不计工位）
export const MEETING_CHAIRS = {
  back: [320, 412, 504, 596].map((x) => ({ x: x - 12, y: 90, w: 24, h: 16 })),
  front: [320, 412, 504, 596].map((x) => ({ x: x - 12, y: 146, w: 24, h: 16 })),
}

// ---------- 右下延伸区：临时板凳（4 席，不算固定工位） ----------
export const BENCH_SLOTS = [368, 460, 552, 644].map((x, i) => ({
  id: 'bench' + i, index: i, x, y: 424, desk: { x: x - 30, y: 412, w: 60, h: 20 }, screen: { x: x - 12, y: 400, w: 20, h: 12 },
}))

// ---------- 休息位 ----------
export const REST_SLOTS = [
  { id: 'sofaA', x: 40, y: 430, kind: 'sofa-phone', group: 'sofa' },
  { id: 'sofaB', x: 94, y: 430, kind: 'sofa-phone', group: 'sofa' },
  { id: 'sofaLie', x: 68, y: 428, kind: 'sleep', group: 'sofa' },
  { id: 'water', x: 186, y: 446, kind: 'drink' },
  { id: 'plant', x: 272, y: 444, kind: 'hide' },
  { id: 'floorA', x: 136, y: 452, kind: 'phone' },
  { id: 'floorB', x: 160, y: 452, kind: 'phone' },
  { id: 'extra1', x: 232, y: 452, kind: 'phone' },
  { id: 'extra2', x: 98, y: 452, kind: 'phone' },
]

// ---------- 文件展示与飞行锚点 ----------
export const FILE_ANCHORS = {
  inbox: { x: 585, y: 300 },       // 收件盘
  returnTray: { x: 585, y: 326 },  // 退回盘（过手）
  reviewer: { x: 444, y: 298 },    // 审稿哥左侧通道（已收/在审）
  pending: { x: 183, y: 108 },     // 主控待验收台
  delivered: { x: 188, y: 78 },    // 主控交付架
}

// ---------- 走廊与路径 ----------
export const ENTRY = { x: 416, y: 201 }            // 会议室门内侧走廊（人员入场点）
export const EXIT_MEETING = { x: 416, y: 188 }     // 会议室门口（默认离场点）
export const EXIT_OFFICE = { x: 100, y: 188 }      // 主控办公室门口
export const AISLE_Y = 270
export const LANES_X = [40, 204, 402, 570]
export const REST_DOOR_X = 150
export const EXT_LANE_X = 402
export const EXT_LANE_Y = 374

function nearestLane(x) {
  let best = LANES_X[0]
  for (const l of LANES_X) if (Math.abs(l - x) < Math.abs(best - x)) best = l
  return best
}

// 从入口走廊 (ENTRY) 到目标点的折线（不含起点 ENTRY，但每段都从 ENTRY 出发计算）
export function routeTo(tx, ty) {
  if (ty <= 262) return [[tx, 201], [tx, ty]]
  if (ty <= 344) {
    const l = nearestLane(tx)
    return [[l, 201], [l, AISLE_Y], [tx, AISLE_Y], [tx, ty]]
  }
  if (tx < 300) return [[REST_DOOR_X, 201], [REST_DOOR_X, 347], [REST_DOOR_X, 372], [tx, ty]]
  return [[EXT_LANE_X, 201], [EXT_LANE_X, AISLE_Y], [EXT_LANE_X, EXT_LANE_Y], [tx, ty]]
}

export function routeFromEntry(tx, ty) {
  return [[ENTRY.x, ENTRY.y], ...routeTo(tx, ty)]
}

// 任意两点（经走廊汇合）
export function pathBetween(a, b) {
  const pa = routeFromEntry(a.x, a.y)
  const pb = routeFromEntry(b.x, b.y)
  const out = []
  for (let i = pa.length - 1; i >= 0; i--) out.push([pa[i][0], pa[i][1]])
  for (let i = 1; i < pb.length; i++) out.push([pb[i][0], pb[i][1]])
  return out
}

export function polylineLength(points) {
  let len = 0
  for (let i = 1; i < points.length; i++) len += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
  return len
}

export function pointAlong(points, p) {
  const total = polylineLength(points)
  let target = Math.max(0, Math.min(1, p)) * total
  for (let i = 1; i < points.length; i++) {
    const ax = points[i - 1][0], ay = points[i - 1][1], bx = points[i][0], by = points[i][1]
    const seg = Math.hypot(bx - ax, by - ay)
    if (target <= seg || i === points.length - 1) {
      const t = seg === 0 ? 0 : Math.min(1, target / seg)
      return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t }
    }
    target -= seg
  }
  return { x: points[points.length - 1][0], y: points[points.length - 1][1] }
}

// ---------- 碰撞盒 ----------
export const ACTOR_HALF = 12
export const ACTOR_TOP = 36

export function actorBox(x, y) { return { x1: x - ACTOR_HALF, y1: y - ACTOR_TOP, x2: x + ACTOR_HALF, y2: y } }
export function rectToBox(r) { return { x1: r.x, y1: r.y, x2: r.x + r.w, y2: r.y + r.h } }

export function overlap(a, b) {
  return a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2
}

export function insideStage(box, marginX, marginTop, marginBottom) {
  marginX = marginX == null ? 6 : marginX
  marginTop = marginTop == null ? 6 : marginTop
  marginBottom = marginBottom == null ? 6 : marginBottom
  return box.x1 >= marginX && box.y1 >= marginTop && box.x2 <= STAGE.w - marginX && box.y2 <= STAGE.h - marginBottom
}

// 工位/家具障碍（实习生落位避让；墙另计）
export function obstacleBoxes() {
  const list = []
  for (const s of SEATS) list.push({ ...rectToBox(s.desk), id: 'desk' + s.seat })
  list.push({ ...rectToBox(FURNITURE.pendingTable), id: 'pendingTable' })
  list.push({ ...rectToBox(FURNITURE.deliveryShelf), id: 'deliveryShelf' })
  list.push({ ...rectToBox(FURNITURE.meetingTable), id: 'meetingTable' })
  list.push({ ...rectToBox(FURNITURE.meetingPlant), id: 'meetingPlant' })
  list.push({ ...rectToBox(FURNITURE.whiteboard), id: 'whiteboard' })
  list.push({ ...rectToBox(FURNITURE.inbox), id: 'inbox' })
  list.push({ ...rectToBox(FURNITURE.returnTray), id: 'returnTray' })
  list.push({ ...rectToBox(FURNITURE.stamp), id: 'stamp' })
  list.push({ ...rectToBox(FURNITURE.sofa), id: 'sofa' })
  list.push({ ...rectToBox(FURNITURE.water), id: 'water' })
  list.push({ ...rectToBox(FURNITURE.plant), id: 'plant' })
  for (const b of BENCH_SLOTS) list.push({ ...rectToBox(b.desk), id: 'bench' + b.index })
  return list
}

export function inWall(box) {
  for (const w of WALLS) if (overlap(box, rectToBox(w))) return w.id
  return null
}

// 线段是否穿过墙体（沿路径采样）
export function segmentHitsWall(a, b) {
  const steps = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2))
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t
    const box = { x1: x - 0.01, y1: y - 0.01, x2: x + 0.01, y2: y + 0.01 }
    for (const w of WALLS) if (overlap(box, rectToBox(w))) return w.id
  }
  return null
}

export function pathHitsWall(points) {
  for (let i = 1; i < points.length; i++) {
    const hit = segmentHitsWall(points[i - 1], points[i])
    if (hit) return { segment: i - 1, wall: hit }
  }
  return null
}

// 房间/区域查询
export function zoneOf(x, y) {
  if (x >= 6 && x <= 214 && y >= 6 && y <= 186) return 'office'
  if (x >= 220 && x <= 714 && y >= 6 && y <= 186) return 'meeting'
  if (y >= 192 && y <= 344) return 'work'
  if (y >= 350 && x >= 6 && x <= 294) return 'rest'
  if (y >= 350 && x >= 300 && x <= 714) return 'extend'
  return 'wall'
}