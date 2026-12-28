// dumate-scene · 配色与昼夜（原创色板，无外部依赖）
// 逻辑像素色板以 UTF-16 字符为键；' ' 与 '.' 均为透明。

export const VERSION = '1.0.0-wg1.2';

// ---------- 颜色工具 ----------
export function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v }

export function hexToRgb(hex) {
  const h = hex.replace('#', '')
  if (h.length === 3) return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)]
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
}

export function rgbToHex(r, g, b) {
  const f = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')
  return '#' + f(r) + f(g) + f(b)
}

// 把 a 向 b 混合 t（0..1）
export function mix(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b)
  return rgbToHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t)
}

// ---------- 昼夜判定（本地时间） ----------
// 白天 05:00–17:00；傍晚 17:00–19:30；夜晚 19:30–24:00；凌晨 00:00–05:00
export const PERIODS = ['day', 'dusk', 'night', 'dawn']
export const PERIOD_LABEL = { day: '白天', dusk: '傍晚', night: '夜晚', dawn: '凌晨' }

export function periodOf(nowMs) {
  const ms = typeof nowMs === 'number' && isFinite(nowMs) && nowMs > 0 ? nowMs : Date.now()
  const d = new Date(ms)
  const h = d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600
  let period = 'day'
  if (h >= 19.5) period = 'night'
  else if (h >= 17) period = 'dusk'
  else if (h < 5) period = 'dawn'
  return { period, hour: h }
}

// ---------- 场景底色（白天基准），其余时段通过向氛围色混合得到 ----------
export const DAY_BASE = {
  outerWall: '#27304d',
  wall: '#3b4a70',
  wallLight: '#4c5f8e',
  wallShade: '#2c3757',
  trim: '#232b45',
  officeFloor: '#51628c',
  officeFloorAlt: '#5a6c98',
  meetingFloor: '#3f5f6b',
  meetingFloorAlt: '#476973',
  workFloor: '#b47c52',
  workFloorAlt: '#a97047',
  workFloorLine: '#8f5d3c',
  extendFloor: '#a66f48',
  extendFloorAlt: '#9c6640',
  restFloor: '#6c5a7a',
  restRug: '#8a6a6a',
  restRugAlt: '#967474',
  deskTop: '#d9a05f',
  deskTopLight: '#e8b577',
  deskFront: '#b0763f',
  deskLeg: '#7d5230',
  chair: '#43527a',
  chairDark: '#33406a',
  screenBezel: '#2a3147',
  whiteboard: '#f1f3f6',
  whiteboardEdge: '#c8ced8',
  table: '#c58a58',
  tableLight: '#d9a06d',
  tableFront: '#9e6a41',
  sofa: '#c96a5c',
  sofaShade: '#a5524a',
  sofaLight: '#de8574',
  plantPot: '#b5674a',
  plantPotShade: '#8e4d38',
  leaf: '#3f9360',
  leafLight: '#5cb47c',
  leafDark: '#2d7349',
  waterBody: '#d8dde8',
  waterShade: '#aab4c6',
  waterBottle: '#7cc4e8',
  metal: '#9aa5bd',
  metalDark: '#5b6782',
  paper: '#fff8e6',
  paperShade: '#dccfae',
  tray: '#6f7b98',
  trayDark: '#4c5874',
  rugOffice: '#66779f',
  sofaCushion: '#f0d9b5',
  doorWood: '#8a5a38',
  doorWoodLight: '#a97347',
  doorGlass: '#bfe3f2',
  frame: '#2a2233',
  ink: '#2a2233',
  markerBlue: '#3d7bd9',
  markerRed: '#d94a3d',
  markerGreen: '#3ba36b',
  wallStripe: '#46577f',
  ceilingLamp: '#fff2c4',
}

// 氛围混合色与比例
export const PERIOD_TINT = {
  day: { color: '#ffffff', amount: 0 },
  dusk: { color: '#ff9a4d', amount: 0.2 },
  night: { color: '#1a2145', amount: 0.46 },
  dawn: { color: '#5b5fa8', amount: 0.34 },
}

// 窗景（玻璃内从上到下的色带 + 天体）
export const SKY = {
  day: { bands: ['#7fc8f5', '#a5dcfb', '#c9ecfd'], sun: '#ffe27a', cloud: '#ffffff', moon: null, stars: 0 },
  dusk: { bands: ['#ff9d5c', '#ff7e6b', '#c66b9b', '#6a5aa0'], sun: '#ffd27a', cloud: '#ffd0c2', moon: null, stars: 0 },
  night: { bands: ['#0d1736', '#132050', '#1a2a63'], sun: null, cloud: null, moon: '#f4e9a0', stars: 7 },
  dawn: { bands: ['#3d448c', '#6b6bb4', '#b78cc4', '#e0b0c4'], sun: null, cloud: null, moon: '#f4e9a0', stars: 5 },
}

// 给场景烘焙时段配色：返回同一组键，已按 tint 混合
export function themedPalette(period) {
  const tint = PERIOD_TINT[period] || PERIOD_TINT.day
  const out = {}
  for (const k of Object.keys(DAY_BASE)) {
    out[k] = tint.amount ? mix(DAY_BASE[k], tint.color, tint.amount) : DAY_BASE[k]
  }
  return out
}

// 桌面台灯是否点亮（夜晚、凌晨；傍晚后半段也点）
export function lampsOn(period) { return period === 'night' || period === 'dawn' || period === 'dusk' }

// 凌晨是否出现咖啡杯与哈欠
export function coffeeOn(period) { return period === 'dawn' }