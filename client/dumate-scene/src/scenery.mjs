// 场景静态美术（原创绘制指令 → SVG 字符串）。按昼夜时段烘焙配色并缓存。
// bg：地板/墙/门/窗/墙面物件/椅背/沙发背/绿植后景/会议桌 等；fg：全部工位桌、板凳、收件盘、印章、沙发前、绿植前。
import {
  STAGE, WALLS, DOORS, SEATS, FURNITURE, MEETING_CHAIRS, BENCH_SLOTS,
} from './geometry.mjs'
import { themedPalette, SKY, lampsOn, coffeeOn, mix, rgbToHex, hexToRgb } from './theme.mjs'

const R = (x, y, w, h, fill, extra) => `<rect x="${Math.round(x)}" y="${Math.round(y)}" width="${Math.round(w)}" height="${Math.round(h)}" fill="${fill}"${extra || ''}/>`

function shade(hex, f) {
  const [r, g, b] = hexToRgb(hex)
  return rgbToHex(Math.min(255, r * f), Math.min(255, g * f), Math.min(255, b * f))
}
function alpha(hex, a) {
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r},${g},${b},${a})`
}

// ---------- 窗 ----------
function windowSvg(p, P, x, y, w, h, key) {
  const sky = SKY[p] || SKY.day
  let s = ''
  s += R(x - 2, y - 2, w + 4, h + 4, '#241d30')
  const n = sky.bands.length
  for (let i = 0; i < n; i++) {
    const y0 = y + Math.floor((h * i) / n), y1 = y + Math.floor((h * (i + 1)) / n)
    s += R(x, y0, w, y1 - y0, sky.bands[i])
  }
  if (sky.sun) {
    const sx = x + Math.floor(w * 0.66), sy = y + Math.floor(h * 0.16)
    s += R(sx, sy + 2, 14, 8, sky.sun) + R(sx + 3, sy, 8, 12, sky.sun)
  }
  if (sky.moon) {
    const mx = x + Math.floor(w * 0.64), my = y + 5
    s += R(mx, my, 9, 9, sky.moon) + R(mx + 1, my - 1, 8, 3, sky.bands[0]) + R(mx + 4, my + 2, 5, 5, sky.bands[0])
  }
  if (sky.cloud) {
    const cx = x + Math.floor(w * 0.14) + (key % 2) * Math.floor(w * 0.3)
    const cy = y + Math.floor(h * 0.44)
    s += R(cx, cy, 22, 6, sky.cloud) + R(cx + 5, cy - 4, 12, 4, sky.cloud)
  }
  if (sky.stars) {
    for (let i = 0; i < sky.stars; i++) {
      const sx = x + 4 + ((i * 37 + key * 13) % Math.max(6, w - 10))
      const sy = y + 3 + ((i * 23 + key * 7) % Math.max(5, Math.floor(h * 0.5)))
      s += R(sx, sy, 1, 1, '#e8ecff')
    }
  }
  s += R(x - 2, y + Math.floor(h / 2) - 1, w + 4, 2, '#241d30')
  s += R(x + Math.floor(w / 2) - 1, y, 2, h, '#241d30')
  s += R(x - 4, y + h + 2, w + 8, 3, P.wallShade)
  return s
}

// ---------- 地板 ----------
function planks(x, y, w, h, base, alt, line, step) {
  step = step || 14
  let s = R(x, y, w, h, base)
  for (let i = 0; i < Math.ceil(h / step); i++) {
    const yy = y + i * step
    const hh = Math.min(step, h - i * step)
    if (i % 2) s += R(x, yy, w, hh, alt)
    s += R(x, yy, w, 1, line)
    const off = i % 2 ? 23 : 0
    for (let xx = x + off; xx < x + w; xx += 46) s += R(xx, yy, 1, hh, line)
  }
  return s
}
function carpet(x, y, w, h, base, alt) {
  let s = R(x, y, w, h, base)
  for (let yy = y + 2; yy < y + h - 2; yy += 12) {
    for (let xx = x + 3 + (((yy - y) / 12) % 2 ? 6 : 0); xx < x + w - 4; xx += 16) s += R(xx, yy, 2, 2, alt)
  }
  return s
}

// ---------- 白板 ----------
function whiteboardSvg(P) {
  const b = FURNITURE.whiteboard
  let s = ''
  s += R(b.x - 2, b.y - 2, b.w + 4, b.h + 4, '#2a2233')
  s += R(b.x, b.y, b.w, b.h, P.whiteboard)
  s += R(b.x, b.y, b.w, 2, P.whiteboardEdge)
  s += R(b.x + 8, b.y + 6, 34, 2, P.markerBlue)
  s += R(b.x + 8, b.y + 11, 24, 2, P.ink)
  s += R(b.x + 8, b.y + 16, 40, 2, P.markerGreen)
  // 手绘柱状图
  const bx = b.x + 56
  for (let i = 0; i < 5; i++) {
    const hh = 4 + i * 2 + (i === 3 ? 3 : 0)
    s += R(bx + i * 7, b.y + b.h - 6 - hh, 5, hh, i % 2 ? P.markerBlue : P.markerGreen)
  }
  // 红圈批注
  s += R(b.x + 46, b.y + 7, 12, 1, P.markerRed) + R(b.x + 46, b.y + 7, 1, 9, P.markerRed)
  s += R(b.x + 57, b.y + 7, 1, 9, P.markerRed) + R(b.x + 46, b.y + 15, 12, 1, P.markerRed)
  // 笔槽
  s += R(b.x + b.w - 18, b.y + b.h, 16, 3, P.metalDark)
  return s
}

// ---------- 会议室投影 ----------
function projectorSvg(P, p) {
  const r = FURNITURE.meetingScreen
  let s = ''
  s += R(r.x - 3, r.y - 3, r.w + 6, r.h + 6, '#1d1729')
  s += R(r.x, r.y, r.w, r.h, '#22305c')
  s += R(r.x, r.y, r.w, 2, '#3c55a8')
  s += R(r.x + 8, r.y + 6, 56, 4, '#ffffff') + R(r.x + 8, r.y + 13, 32, 2, '#8fb4ff')
  const bars = [14, 22, 30, 18, 36, 26, 40, 20]
  for (let i = 0; i < bars.length; i++) s += R(r.x + 10 + i * 13, r.y + r.h - 6 - bars[i], 8, bars[i], i % 3 === 2 ? '#ffd35c' : '#4fd2c2')
  // 折线
  const lx = r.x + 126, ly = r.y + 32
  s += R(lx, r.y + r.h - 10, 74, 1, '#8fb4ff')
  const pts = [[0, 0], [10, -8], [20, -2], [30, -16], [40, -22], [52, -30]]
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i]
    for (let k = 0; k < 10; k++) {
      const x = lx + a[0] + ((b[0] - a[0]) * k) / 10, y = ly + a[1] + ((b[1] - a[1]) * k) / 10
      s += R(x, y, 2, 2, '#ff8a5c')
    }
  }
  s += R(r.x + r.w - 22, r.y + 6, 14, 6, '#4fd2c2')
  s += R(r.x - 3, r.y + r.h, r.w + 6, 3, '#2a2233')
  return s
}

// ---------- 会议桌及桌上物 ----------
function meetingTableSvg(P) {
  const t = FURNITURE.meetingTable
  let s = ''
  s += R(t.x + 3, t.y + t.h, t.w - 6, 3, 'rgba(0,0,0,0.16)')
  s += R(t.x, t.y, t.w, 30, P.tableLight)
  s += R(t.x, t.y, t.w, 2, shade(P.tableLight, 1.12))
  s += R(t.x, t.y + 28, t.w, 2, P.table)
  s += R(t.x, t.y + 30, t.w, 12, P.tableFront)
  s += R(t.x, t.y + 42, t.w, 2, shade(P.tableFront, 0.8))
  // 桌腿
  s += R(t.x + 8, t.y + 44, 6, 4, shade(P.tableFront, 0.8))
  s += R(t.x + t.w - 14, t.y + 44, 6, 4, shade(P.tableFront, 0.8))
  // 桌旗/纸/杯子/电话
  s += R(t.x + 60, t.y + 8, 26, 12, '#f6f2e4') + R(t.x + 63, t.y + 11, 16, 1, '#9aa5bd') + R(t.x + 63, t.y + 14, 12, 1, '#9aa5bd')
  s += R(t.x + 170, t.y + 10, 20, 10, '#2f3a5c') + R(t.x + 173, t.y + 12, 14, 2, '#7fe3ff') + R(t.x + 176, t.y + 17, 8, 2, '#9aa5bd') // 会议电话
  for (let i = 0; i < 5; i++) s += R(t.x + 30 + i * 76, t.y + 14, 4, 5, i % 2 ? '#d8ecf7' : '#f6f2e4') + R(t.x + 31 + i * 76, t.y + 12, 2, 2, '#9aa5bd')
  s += R(t.x + 250, t.y + 6, 30, 8, '#ffe9a8') + R(t.x + 256, t.y + 8, 18, 1, '#9e6a41')
  return s
}

// ---------- 会议室椅子（装饰，不计工位） ----------
function meetingChairsSvg(P) {
  let s = ''
  for (const c of MEETING_CHAIRS.back) {
    s += R(c.x, c.y + 4, c.w, c.h - 4, P.chair) + R(c.x + 2, c.y, c.w - 4, 4, P.chairDark) + R(c.x + 3, c.y + 6, c.w - 6, 2, shade(P.chair, 1.25))
  }
  for (const c of MEETING_CHAIRS.front) {
    s += R(c.x, c.y, c.w, 4, P.chairDark) + R(c.x, c.y + 4, c.w, c.h - 6, P.chair) + R(c.x + 3, c.y + 7, c.w - 6, 2, shade(P.chair, 1.25))
    s += R(c.x + 2, c.y + c.h - 2, 4, 2, P.chairDark) + R(c.x + c.w - 6, c.y + c.h - 2, 4, 2, P.chairDark)
  }
  return s
}

// ---------- 工位椅背（bg） ----------
function chairBacksSvg(P) {
  let s = ''
  for (const seat of SEATS) {
    const cx = seat.x, fy = seat.y
    s += R(cx - 15, fy - 43, 30, 12, P.chairDark)
    s += R(cx - 12, fy - 41, 24, 9, P.chair)
    s += R(cx - 9, fy - 39, 18, 2, shade(P.chair, 1.22))
  }
  return s
}

// ---------- 沙发（后景 + 前景） ----------
function sofaBackSvg(P) {
  const s0 = FURNITURE.sofa
  let s = ''
  s += R(s0.x + 2, s0.y + s0.h - 4, s0.w - 4, 4, 'rgba(0,0,0,0.18)')
  s += R(s0.x + 6, s0.y - 2, s0.w - 12, 6, P.sofaLight)
  s += R(s0.x + 4, s0.y + 2, s0.w - 8, 20, P.sofa)
  s += R(s0.x + 4, s0.y + 2, s0.w - 8, 2, P.sofaLight)
  s += R(s0.x + s0.w / 2 - 1, s0.y + 4, 2, 18, P.sofaShade)
  // 靠垫
  s += R(s0.x + 12, s0.y + 6, 20, 14, P.sofaCushion) + R(s0.x + 12, s0.y + 6, 20, 2, '#fff1d6')
  s += R(s0.x + 78, s0.y + 6, 20, 14, P.sofaCushion) + R(s0.x + 78, s0.y + 6, 20, 2, '#fff1d6')
  // 坐垫
  s += R(s0.x + 6, s0.y + 20, s0.w - 12, 16, P.sofaLight)
  s += R(s0.x + s0.w / 2 - 1, s0.y + 20, 2, 16, P.sofaShade)
  s += R(s0.x + 6, s0.y + 34, s0.w - 12, 2, P.sofaShade)
  // 扶手
  s += R(s0.x - 2, s0.y + 6, 8, 34, P.sofaShade) + R(s0.x - 2, s0.y + 6, 8, 3, P.sofaLight)
  s += R(s0.x + s0.w - 6, s0.y + 6, 8, 34, P.sofaShade) + R(s0.x + s0.w - 6, s0.y + 6, 8, 3, P.sofaLight)
  return s
}
function sofaFrontSvg(P) {
  const s0 = FURNITURE.sofa
  let s = ''
  s += R(s0.x, s0.y + 36, s0.w, 18, P.sofaShade)
  s += R(s0.x, s0.y + 36, s0.w, 2, P.sofa)
  s += R(s0.x + 2, s0.y + 54, 8, 3, shade(P.sofaShade, 0.7))
  s += R(s0.x + s0.w - 10, s0.y + 54, 8, 3, shade(P.sofaShade, 0.7))
  return s
}

// ---------- 绿植 ----------
function plantBackSvg(P) {
  const p0 = FURNITURE.plant
  const cx = p0.x + p0.w / 2
  let s = ''
  s += R(cx - 3, p0.y + 14, 6, p0.h - 14, P.leafDark)
  // 叶团
  const leaves = [
    [p0.x + 2, p0.y + 8, 18, 14, P.leaf], [p0.x + 18, p0.y + 2, 18, 16, P.leafLight], [p0.x + 26, p0.y + 16, 14, 18, P.leaf],
    [p0.x + 0, p0.y + 24, 12, 18, P.leafDark], [p0.x + 12, p0.y + 20, 16, 14, P.leafLight], [p0.x + 28, p0.y + 32, 12, 14, P.leaf],
  ]
  for (const [x, y, w, h, c] of leaves) s += R(x, y, w, h, c)
  // 叶脉
  s += R(p0.x + 8, p0.y + 12, 10, 2, shade(P.leaf, 1.3)) + R(p0.x + 24, p0.y + 6, 10, 2, shade(P.leafLight, 1.12)) + R(p0.x + 16, p0.y + 24, 10, 2, shade(P.leafLight, 1.1))
  return s
}
function plantFrontSvg(P) {
  const p0 = FURNITURE.plant
  let s = ''
  // 前层叶片（遮住躲藏者）
  s += R(p0.x + 2, p0.y + 40, 16, 24, P.leaf)
  s += R(p0.x + 4, p0.y + 44, 10, 2, shade(P.leaf, 1.28))
  s += R(p0.x + 28, p0.y + 40, 14, 22, P.leafLight)
  s += R(p0.x + 31, p0.y + 46, 8, 2, shade(P.leafLight, 1.1))
  // 花盆
  s += R(p0.x + 7, p0.y + 60, 28, 8, P.plantPotShade)
  s += R(p0.x + 9, p0.y + 68, 24, 20, P.plantPot)
  s += R(p0.x + 9, p0.y + 68, 24, 2, shade(P.plantPot, 1.15))
  s += R(p0.x + 19, p0.y + 74, 4, 8, P.plantPotShade)
  return s
}

// ---------- 饮水机（后景） ----------
function waterSvg(P) {
  const w0 = FURNITURE.water
  let s = ''
  s += R(w0.x + 2, w0.y + w0.h - 3, w0.w - 4, 3, 'rgba(0,0,0,0.18)')
  // 水桶
  s += R(w0.x + 6, w0.y, 14, 4, '#a9d8f0')
  s += R(w0.x + 4, w0.y + 4, 18, 16, P.waterBottle)
  s += R(w0.x + 6, w0.y + 6, 4, 12, '#bfe6f7')
  // 机身
  s += R(w0.x, w0.y + 20, w0.w, w0.h - 20, P.waterBody)
  s += R(w0.x, w0.y + 20, w0.w, 2, shade(P.waterBody, 1.12))
  s += R(w0.x + w0.w - 4, w0.y + 22, 4, w0.h - 22, P.waterShade)
  // 出水口与接水盘
  s += R(w0.x + 8, w0.y + 30, 10, 6, P.metalDark) + R(w0.x + 12, w0.y + 36, 2, 4, P.metal)
  s += R(w0.x + 6, w0.y + 42, 14, 3, P.metal)
  // 指示灯
  s += R(w0.x + 4, w0.y + 24, 2, 2, '#e05a4a') + R(w0.x + 8, w0.y + 24, 2, 2, '#5cd08a')
  return s
}

// ---------- 工位桌（前景） ----------
function deskSvg(P, seat, p) {
  const d = seat.desk, cx = seat.x, fy = seat.y
  let s = ''
  s += R(d.x + 3, d.y + d.h, d.w - 6, 4, 'rgba(0,0,0,0.2)')
  // 桌面
  s += R(d.x, d.y, d.w, 14, P.deskTop)
  s += R(d.x, d.y, d.w, 2, P.deskTopLight)
  s += R(d.x, d.y + 2, d.w, 1, shade(P.deskTop, 0.93))
  // 桌沿与前挡板
  s += R(d.x, d.y + 13, d.w, 2, P.deskFront)
  s += R(d.x, d.y + 15, d.w, 11, P.deskFront)
  s += R(d.x, d.y + 15, d.w, 1, shade(P.deskFront, 1.18))
  s += R(d.x, d.y + d.h - 1, d.w, 1, P.deskLeg)
  // 抽屉
  s += R(d.x + 3, d.y + 17, 20, 7, shade(P.deskFront, 0.9)) + R(d.x + 10, d.y + 20, 6, 1, P.metal)
  s += R(d.x + 26, d.y + 17, 20, 7, shade(P.deskFront, 0.9)) + R(d.x + 33, d.y + 20, 6, 1, P.metal)
  // 桌腿
  s += R(d.x + 2, d.y + d.h, 5, 5, P.deskLeg)
  s += R(d.x + d.w - 7, d.y + d.h, 5, 5, P.deskLeg)
  // 键盘 & 鼠标
  s += R(cx - 14, fy - 8, 22, 5, P.metalDark)
  for (let i = 0; i < 5; i++) s += R(cx - 12 + i * 4, fy - 7, 2, 1, P.metal) + R(cx - 12 + i * 4, fy - 5, 2, 1, P.metal)
  s += R(cx + 12, fy - 7, 5, 6, P.metal) + R(cx + 14, fy - 6, 1, 2, P.metalDark)
  // 马克杯
  s += R(d.x + d.w - 12, fy - 9, 7, 7, seat.seat % 2 ? '#e7e2f2' : '#f3d9c0') + R(d.x + d.w - 5, fy - 7, 2, 3, seat.seat % 2 ? '#c9c2dc' : '#d9b48f') + R(d.x + d.w - 10, fy - 8, 3, 1, '#5a4030')
  if (coffeeOn(p)) {
    // 凌晨咖啡热气（静态细像素）
    s += R(d.x + d.w - 11, fy - 14, 1, 2, '#ffffff', ' opacity="0.55"') + R(d.x + d.w - 9, fy - 16, 1, 2, '#ffffff', ' opacity="0.4"')
  }
  // 台灯（夜间点亮）
  if (lampsOn(p)) {
    const lx = d.x + d.w - 18, ly = fy - 18
    s += R(lx, ly, 6, 2, P.metalDark) + R(lx + 2, ly + 2, 2, 7, P.metalDark) + R(lx - 2, ly + 8, 10, 3, lampsOn(p) ? '#ffe9a8' : P.metal)
    s += `<ellipse cx="${lx + 3}" cy="${ly + 14}" rx="17" ry="9" fill="#ffdf8a" opacity="0.16"/>`
  }
  // 笔筒
  s += R(d.x + 4, fy - 12, 6, 8, P.metalDark) + R(d.x + 5, fy - 15, 1, 4, '#d94a3d') + R(d.x + 8, fy - 14, 1, 3, '#3d7bd9')
  return s
}

// 主控桌面：对讲机 + 红机电话
function bossDeskExtras(P, seat) {
  const d = seat.desk
  const ic = FURNITURE.intercom
  let s = ''
  s += R(ic.x, ic.y, ic.w, ic.h, '#3a4057')
  s += R(ic.x + 1, ic.y + 1, ic.w - 2, ic.h - 2, '#5b6782')
  s += R(ic.x + 3, ic.y + 2, 2, 6, '#9aa5bd') // 天线
  s += R(ic.x + 6, ic.y + 4, 5, 4, '#1d2333') + R(ic.x + 7, ic.y + 5, 1, 1, '#5cd08a')
  s += R(ic.x + 4, ic.y + 9, 6, 3, '#9aa5bd') + R(ic.x + 5, ic.y + 10, 4, 1, '#3a4057')
  s += R(ic.x + 2, ic.y + ic.h, 10, 1, 'rgba(0,0,0,0.3)')
  return s
}

// ---------- 收件盘 / 退回盘 / 印章 ----------
function traysSvg(P) {
  const ib = FURNITURE.inbox, rt = FURNITURE.returnTray, st = FURNITURE.stamp
  let s = ''
  s += R(ib.x + 2, ib.y + ib.h - 1, ib.w - 4, 3, 'rgba(0,0,0,0.2)')
  // 收件盘：后挡板 + 内槽 + 前唇
  s += R(ib.x, ib.y, ib.w, 8, P.trayDark)
  s += R(ib.x + 3, ib.y + 3, ib.w - 6, 8, shade(P.trayDark, 0.75))
  s += R(ib.x + 5, ib.y + 4, ib.w - 14, 5, P.paper)
  s += R(ib.x + 8, ib.y + 5, 12, 1, P.paperShade)
  s += R(ib.x, ib.y + 10, ib.w, ib.h - 10, P.tray)
  s += R(ib.x, ib.y + 10, ib.w, 2, shade(P.tray, 1.25))
  s += R(ib.x + 1, ib.y + ib.h - 2, ib.w - 2, 1, P.trayDark)
  // 退回盘：偏红
  const retTray = mix(P.tray, '#c04a3d', 0.5), retDark = mix(P.trayDark, '#8e2f28', 0.5)
  s += R(rt.x + 2, rt.y + rt.h - 1, rt.w - 4, 3, 'rgba(0,0,0,0.2)')
  s += R(rt.x, rt.y, rt.w, 7, retDark)
  s += R(rt.x + 3, rt.y + 3, rt.w - 6, 6, shade(retDark, 0.75))
  s += R(rt.x, rt.y + 8, rt.w, rt.h - 8, retTray)
  s += R(rt.x, rt.y + 8, rt.w, 2, shade(retTray, 1.25))
  s += R(rt.x + 1, rt.y + rt.h - 2, rt.w - 2, 1, retDark)
  // 退回章（红色方章）与印泥
  s += R(st.x + 2, st.y + st.h - 2, 26, 3, 'rgba(0,0,0,0.22)')
  s += R(st.x + 6, st.y + 2, 8, 5, '#5b6782')            // 手柄顶
  s += R(st.x + 8, st.y + 7, 4, 5, '#3a4057')            // 柄
  s += R(st.x + 2, st.y + 12, 16, 9, '#c04a3d')          // 章体
  s += R(st.x + 2, st.y + 12, 16, 2, '#e06555')
  s += R(st.x + 0, st.y + 21, 20, 3, '#8e2f28')          // 章面
  // 印泥盒 + 绿章
  s += R(st.x + 18, st.y + 20, 12, 6, '#3a4057') + R(st.x + 19, st.y + 21, 10, 4, '#c8553d')
  s += R(st.x + 17, st.y + 2, 9, 9, '#2f7a55') + R(st.x + 19, st.y + 4, 5, 2, '#8fe0b0') + R(st.x + 18, st.y + 11, 7, 3, '#3a4057')
  return s
}

// ---------- 板凳（前景） ----------
function benchesSvg(P) {
  let s = ''
  for (const b of BENCH_SLOTS) {
    const d = b.desk
    s += R(d.x + 2, d.y + d.h, d.w - 4, 3, 'rgba(0,0,0,0.2)')
    s += R(d.x, d.y, d.w, 12, P.tableLight)
    s += R(d.x, d.y, d.w, 2, shade(P.tableLight, 1.1))
    s += R(d.x, d.y + 12, d.w, 8, P.tableFront)
    s += R(d.x + 2, d.y + 20, 4, 6, P.tableFront)
    s += R(d.x + d.w - 6, d.y + 20, 4, 6, P.tableFront)
    // 小板凳
    s += R(b.x - 10, d.y + 18, 20, 4, P.chair) + R(b.x - 10, d.y + 18, 20, 1, shade(P.chair, 1.2))
    s += R(b.x - 8, d.y + 22, 3, 4, P.chairDark) + R(b.x + 5, d.y + 22, 3, 4, P.chairDark)
    // 马克杯
    s += R(d.x + d.w - 9, d.y + 2, 6, 6, '#f3d9c0') + R(d.x + d.w - 4, d.y + 3, 2, 3, '#d9b48f')
  }
  return s
}

// ---------- 主控办公室家具 ----------
function officeShelfSvg(P) {
  const f = FURNITURE.deliveryShelf
  let s = ''
  s += R(f.x, f.y, f.w, f.h, shade(P.deskFront, 0.95))
  s += R(f.x, f.y, f.w, 2, P.deskTopLight)
  s += R(f.x + 2, f.y + 4, f.w - 4, 10, shade(P.deskFront, 0.68)) // 上层格
  s += R(f.x + 2, f.y + 16, f.w - 4, 11, shade(P.deskFront, 0.68)) // 下层格
  s += R(f.x + 5, f.y + 9, 14, 5, P.paper) + R(f.x + 22, f.y + 8, 12, 6, '#cfe4f2')
  s += R(f.x + 6, f.y + 21, 12, 6, P.paper) + R(f.x + 24, f.y + 22, 12, 5, '#f3d9c0')
  return s
}
function officePendingTableSvg(P) {
  const t = FURNITURE.pendingTable
  let s = ''
  s += R(t.x + 2, t.y + t.h - 1, t.w - 4, 4, 'rgba(0,0,0,0.2)')
  s += R(t.x, t.y, t.w, 8, P.deskTopLight)               // 台面
  s += R(t.x, t.y + 8, t.w, 2, P.deskFront)
  s += R(t.x, t.y + 10, t.w, t.h - 10, P.deskFront)
  s += R(t.x, t.y + 10, t.w, 1, shade(P.deskFront, 1.15))
  s += R(t.x + 4, t.y + 16, 20, 16, shade(P.deskFront, 0.82)) + R(t.x + 30, t.y + 16, 20, 16, shade(P.deskFront, 0.82))
  s += R(t.x + 12, t.y + 22, 4, 1, P.metal) + R(t.x + 38, t.y + 22, 4, 1, P.metal)
  s += R(t.x + 4, t.y + 38, 46, 20, shade(P.deskFront, 0.82)) + R(t.x + 12, t.y + 44, 30, 1, P.deskLeg) + R(t.x + 12, t.y + 50, 30, 1, P.deskLeg)
  // 台面小铃
  s += R(t.x + t.w - 14, t.y + 1, 8, 5, '#e8c04a') + R(t.x + t.w - 11, t.y - 1, 2, 2, '#e8c04a')
  return s
}

// ---------- 组装 ----------
const cache = new Map()

export function buildScenery(period) {
  const key = period || 'day'
  if (cache.has(key)) return cache.get(key)
  const P = themedPalette(key)
  const p = key

  // ===== 背景 =====
  let bg = ''
  bg += R(0, 0, STAGE.w, STAGE.h, P.wall)
  // 地坪
  bg += carpet(6, 6, 208, 180, P.officeFloor, P.officeFloorAlt)
  bg += carpet(220, 6, 494, 180, P.meetingFloor, P.meetingFloorAlt)
  bg += planks(6, 192, 708, 152, P.workFloor, P.workFloorAlt, P.workFloorLine, 14)
  bg += planks(300, 350, 414, 104, P.extendFloor, P.extendFloorAlt, P.workFloorLine, 13)
  bg += carpet(6, 350, 288, 104, P.restFloor, shade(P.restFloor, 1.1))
  // 休息区地毯
  bg += R(126, 400, 76, 46, P.restRug)
  bg += R(126, 400, 76, 3, P.restRugAlt) + R(126, 443, 76, 3, P.restRugAlt)
  bg += R(134, 408, 60, 30, P.restRugAlt) + R(140, 414, 48, 18, P.restRug)
  // 办公室地毯边
  bg += R(12, 70, 196, 110, 'rgba(255,255,255,0.05)')
  // 墙下阴影
  bg += R(6, 6, 708, 4, 'rgba(0,0,0,0.16)')
  bg += R(6, 192, 708, 4, 'rgba(0,0,0,0.14)')
  bg += R(6, 350, 708, 4, 'rgba(0,0,0,0.14)')
  // 地板通道提示（浅色引导条）
  bg += R(6, 264, 708, 2, alpha(P.deskTopLight, 0.16))
  bg += R(404, 192, 2, 152, alpha(P.deskTopLight, 0.16))
  bg += R(148, 350, 2, 60, alpha(P.deskTopLight, 0.14))
  // 墙
  for (const w of WALLS) {
    bg += R(w.x, w.y, w.w, w.h, P.wall)
    bg += R(w.x, w.y, w.w, 2, P.wallLight)
    bg += R(w.x, w.y + w.h - 2, w.w, 2, P.trim)
  }
  // 墙裙横线
  bg += R(0, 180, 220, 2, P.trim) + R(214, 180, 6, 12, P.trim)
  // 门
  const od = DOORS.office, md = DOORS.meeting, rd = DOORS.rest
  bg += R(od.x, od.y, od.w, od.h, P.doorWood) + R(od.x, od.y, od.w, 2, P.doorWoodLight) + R(od.x + 26, od.y + 3, 3, 3, '#e8c04a')
  bg += R(od.x - 2, od.y, 2, od.h, P.doorWoodLight) + R(od.x + od.w, od.y, 2, od.h, P.doorWoodLight)
  bg += R(md.x, md.y, md.w, md.h, P.doorWood) + R(md.x, md.y, md.w, 2, P.doorWoodLight) + R(md.x + 5, md.y + 1, 14, 4, P.doorGlass) + R(md.x + 28, md.y + 3, 3, 3, '#e8c04a')
  bg += R(md.x - 2, md.y, 2, md.h, P.doorWoodLight) + R(md.x + md.w, md.y, 2, md.h, P.doorWoodLight)
  // 休息区拱门
  bg += R(rd.x - 3, rd.y - 2, 4, 8, P.wallLight) + R(rd.x + rd.w - 1, rd.y - 2, 4, 8, P.wallLight)
  // 窗
  bg += windowSvg(p, P, FURNITURE.officeWindow.x, FURNITURE.officeWindow.y, FURNITURE.officeWindow.w, FURNITURE.officeWindow.h, 1)
  bg += windowSvg(p, P, FURNITURE.meetingWindow.x, FURNITURE.meetingWindow.y, FURNITURE.meetingWindow.w, FURNITURE.meetingWindow.h, 2)
  bg += windowSvg(p, P, FURNITURE.restWindow.x, FURNITURE.restWindow.y, FURNITURE.restWindow.w, FURNITURE.restWindow.h, 3)
  // 墙面物件
  bg += whiteboardSvg(P)
  bg += projectorSvg(P, p)
  bg += officeShelfSvg(P)
  bg += officePendingTableSvg(P)
  bg += meetingTableSvg(P)
  bg += meetingChairsSvg(P)
  // 会议室小绿植
  {
    const mp = FURNITURE.meetingPlant
    bg += R(mp.x + 8, mp.y + 22, 20, 24, P.plantPot) + R(mp.x + 6, mp.y + 20, 24, 6, P.plantPotShade)
    bg += R(mp.x + 6, mp.y + 4, 12, 16, P.leaf) + R(mp.x + 16, mp.y, 14, 18, P.leafLight) + R(mp.x + 22, mp.y + 12, 12, 12, P.leaf) + R(mp.x + 12, mp.y + 14, 10, 8, P.leafDark)
  }
  // 椅背、沙发后、绿植后、饮水机
  bg += chairBacksSvg(P)
  bg += sofaBackSvg(P)
  bg += plantBackSvg(P)
  bg += waterSvg(P)

  // 房间职能牌（纯像素图形：不写文字）
  bg += R(8, 8, 26, 10, P.wallShade) + R(12, 11, 3, 4, '#ffd98a') + R(18, 11, 3, 4, '#ffd98a') + R(24, 11, 3, 4, '#ffd98a') // 办公室小灯饰
  // 会议室吸顶灯
  {
    const lamps = [[300, 84], [420, 84], [540, 84], [620, 84]]
    for (const [lx, ly] of lamps) {
      bg += R(lx - 14, ly - 4, 28, 6, lampsOn(p) ? '#fff2c4' : shade(P.wallLight, 1.25))
      bg += R(lx - 10, ly + 2, 20, 2, lampsOn(p) ? '#ffe9a8' : P.wallLight)
      if (lampsOn(p)) bg += `<ellipse cx="${lx}" cy="${ly + 12}" rx="34" ry="14" fill="#ffe59a" opacity="0.14"/>`
    }
  }

  // ===== 前景 =====
  let fg = ''
  for (const seat of SEATS) fg += deskSvg(P, seat, p)
  fg += bossDeskExtras(P, SEATS[0])
  fg += traysSvg(P)
  fg += benchesSvg(P)
  fg += sofaFrontSvg(P)
  fg += plantFrontSvg(P)

  const out = { bg, fg }
  cache.set(key, out)
  return out
}