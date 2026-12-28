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

function charWidth(ch,font=BUBBLE_FONT) {
  const code = ch.codePointAt(0)
  if (code > 0x2e7f) return font         // CJK 及全角
  if (ch === ' ') return font * 0.34
  if (/[0-9A-Za-z]/.test(ch)) return font * 0.6
  return font * 0.52
}

export function measureLines(text, maxTextW, font=BUBBLE_FONT) {
  const s = String(text == null ? '' : text)
  const lines = []
  let cur = '', curW = 0
  for (const ch of s) {
    if (ch === '\n') { lines.push(cur); cur = ''; curW = 0; continue }
    const w = charWidth(ch,font)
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

const graphemes=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'grapheme'}):null
const splitGlyphs=s=>graphemes?[...graphemes.segment(s)].map(g=>g.segment):[...s]

// No glyph is removed. The exact same lines are rendered with white-space: pre.
export function wrapEncounterText(text, available, measure) {
  if(typeof text!=='string'||!text.trim()||!Number.isFinite(available)||available<=0)return null
  const blocks=text.split(/\r?\n/)
  if(blocks.length>2)return null
  if(blocks.every(block=>measure(block)<=available))return blocks
  if(blocks.length!==1)return null
  const units=blocks[0].split(/(尚未验证|尚未验|尚未通过|未完成|未通过|未验证|未验|待验|未确认|待确认|不通过|\d+(?:\.\d+)?\s*(?:px|ms|秒|%))/iu)
    .flatMap((part,i)=>i%2?[part]:splitGlyphs(part))
  let fallback=null
  for(let i=units.length-1;i>=1;i--){
    const a=units.slice(0,i).join(''), b=units.slice(i).join('')
    if(!a.trim()||!b.trim()||measure(a)>available||measure(b)>available)continue
    if(!fallback)fallback=[a,b]
    if(/[（【《“‘「]$/u.test(a)||/^[，、。；：！？）】》”’」]/u.test(b))continue
    if(splitGlyphs(b.trim()).length>=4)return [a,b]
    fallback=[a,b]
  }
  return fallback
}

export function fitEncounterText(item, available, measure) {
  const choices=[item.text,...(Array.isArray(item.alternatives)?item.alternatives:[])]
  for(const text of choices){
    const lines=wrapEncounterText(text,available,measure)
    if(lines)return {text,lines}
  }
  // A broken/unsupported candidate must never display an incomplete assertion.
  const text=item.ref!=null?'查看原文':item.taskId!=null?'查看任务':''
  const lines=wrapEncounterText(text,available,measure)
  return lines ? {text,lines,actionOnly:true} : null
}

// Scale already reflects the viewport. Measure in CSS pixels, then convert only geometry
// back to the logical stage. Border, padding and rendering use these same dimensions.
export function layoutEncounterBubbles(items,heads,height,scale,measureText) {
  const k=Math.max(.25,scale)
  const fontPx=Math.max(13*k,10.5), font=fontPx/k, linePx=fontPx*1.2
  const actionPx=Math.max(fontPx*.85,10), actionGap=2, actionLinePx=actionPx*1.2
  const padX=5*k,padY=4*k,border=1,reserve=2
  const maxOuterPx=Math.min(390*k,Math.max(150,208*k))
  const frameWidth=STAGE.w*k
  const outerPx=Math.min(maxOuterPx,frameWidth-8*k)
  const chrome=2*(padX+border)+reserve
  const measure=(str,size=fontPx)=>{
    const real=measureText?.(str,size)
    return Number.isFinite(real)?real:[...str].reduce((n,c)=>n+charWidth(c,size),0)
  }
  const layout=[]
  for(const e of items){
    const fitted=fitEncounterText(e,outerPx-chrome,measure)
    if(!fitted)continue
    const showTask=e.ref==null&&e.taskId!=null&&!fitted.actionOnly
    const used=Math.max(...fitted.lines.map(str=>measure(str)),showTask?measure('查看任务',actionPx):0)
    const w=Math.min(outerPx,Math.max(104*k,Math.ceil(used+chrome)))/k
    const h=Math.ceil(fitted.lines.length*linePx+(showTask?actionLinePx+actionGap:0)+2*(padY+border)+.8)/k
    const right=e.x+13,left=e.x-w-13
    const preferred=right+w<=STAGE.w-4?[right,left]:[left,right]
    const vertical=e.board?[e.y+13,e.y+13+font,e.y-h-7]:[e.y-h-7,e.y-h-7-font,e.y+13,e.y+13+font]
    const tries=preferred.flatMap(x=>vertical.map(y=>({x:clamp(x,4,STAGE.w-4-w),y:clamp(y,4,height-4-h),w,h})))
    const free=rect=>!layout.some(p=>intersects(rect,p.rect))&&!heads.some(p=>intersects(rect,{x:p.x-9,y:p.y-2,w:18,h:24}))
    const rect=tries.find(free)||tries.find(r=>!layout.some(p=>intersects(r,p.rect)))
    if(!rect)continue
    const edge=rect.y>e.y?rect.y:rect.y+h
    const baseX=clamp(e.x,rect.x+5,rect.x+w-5)
    const tip=[e.x,clamp(e.y+2,4,height-4)]
    layout.push({...e,text:fitted.text,visualLines:fitted.lines,showTask,rect,font,fontPx,linePx,padX,padY,border,actionPx,actionLinePx,actionGap,tail:[[baseX-4,edge],[baseX+4,edge],tip]})
  }
  return layout
}
