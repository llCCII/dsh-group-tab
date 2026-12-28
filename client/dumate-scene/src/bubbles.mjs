// 气泡排布：右上出泡，边缘翻转，并发避让；返回逻辑像素矩形。
// 纯函数，便于测试；实际文本换行由浏览器按同宽同字号渲染。
import { STAGE } from './geometry.mjs'

export const BUBBLE_FONT = 12          // 逻辑像素字号
export const BUBBLE_LINE_H = 16
export const BUBBLE_PAD_X = 6
export const BUBBLE_PAD_Y = 4
export const BUBBLE_MAX_W = 156
export const BUBBLE_MAX_W_RETURN = 176
export const BUBBLE_GAP = 3

export function bubbleDuration(text) {
  const len = text ? String(text).length : 0
  const ms = 4000 + len * 70
  return Math.max(4000, Math.min(6000, ms))
}

function charWidth(ch) {
  const code = ch.codePointAt(0)
  if (code > 0x2e7f) return BUBBLE_FONT         // CJK 及全角
  if (ch === ' ') return BUBBLE_FONT * 0.34
  if (/[0-9A-Za-z]/.test(ch)) return BUBBLE_FONT * 0.6
  return BUBBLE_FONT * 0.52
}

export function measureLines(text, maxTextW) {
  const s = String(text == null ? '' : text)
  const lines = []
  let cur = '', curW = 0
  for (const ch of s) {
    if (ch === '\n') { lines.push(cur); cur = ''; curW = 0; continue }
    const w = charWidth(ch)
    if (curW + w > maxTextW && cur) { lines.push(cur); cur = ''; curW = 0 }
    cur += ch; curW += w
  }
  lines.push(cur)
  return lines
}

export function measureBubble(text, kind) {
  const maxW = kind === 'return' ? BUBBLE_MAX_W_RETURN : BUBBLE_MAX_W
  const maxTextW = maxW - BUBBLE_PAD_X * 2
  const lines = measureLines(text, maxTextW)
  let widest = 0
  for (const l of lines) { let w = 0; for (const ch of l) w += charWidth(ch); if (w > widest) widest = w }
  const w = Math.min(maxW, Math.ceil(widest) + BUBBLE_PAD_X * 2)
  const h = lines.length * BUBBLE_LINE_H + BUBBLE_PAD_Y * 2
  return { w, h, lines: lines.length }
}

function intersects(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)) }

// items: [{id, x, y, text, kind}]（x,y 为发言者脚底锚点）；按输入顺序（= 到达顺序）依次落位
export function layoutBubbles(items) {
  const placed = []
  for (const it of items) {
    const size = measureBubble(it.text, it.kind)
    const w = size.w, h = size.h
    const headTop = it.y - 40
    // 首选：头部右上；边缘则左右翻转
    let rightLeft = it.x + 10
    let flip = false
    if (rightLeft + w > STAGE.w - 4) {
      rightLeft = it.x - 10 - w
      flip = true
      if (rightLeft < 4) { // 两侧都放不下则夹回右侧/左侧边界
        rightLeft = clamp(it.x + 10, 4, STAGE.w - 4 - w)
      }
    }
    rightLeft = clamp(rightLeft, 3, STAGE.w - 3 - w)
    const baseTop = headTop - h - 4
    const candidates = [baseTop, baseTop - (h + BUBBLE_GAP), baseTop - 2 * (h + BUBBLE_GAP), it.y + 6, it.y + 6 + h + BUBBLE_GAP]
    let rect = null
    for (const top of candidates) {
      const t = clamp(top, 3, STAGE.h - 3 - h)
      const r = { x: rightLeft, y: t, w, h }
      if (!placed.some((p) => intersects(p.rect, r))) { rect = r; break }
    }
    if (!rect) rect = { x: rightLeft, y: clamp(baseTop, 3, STAGE.h - 3 - h), w, h }
    // 若仍有重叠（极多并发），向上/向下继续错开
    let guard = 0
    while (placed.some((p) => intersects(p.rect, rect)) && guard < 8) {
      rect = { ...rect, y: rect.y - (h + BUBBLE_GAP) }
      if (rect.y < 3) break
      guard++
    }
    if (rect.y < 3) rect = { ...rect, y: 3 + guard * 2 }
    placed.push({ ...it, rect, flip, lines: size.lines })
  }
  return placed
}