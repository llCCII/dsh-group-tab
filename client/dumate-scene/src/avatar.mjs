// createAvatar(React)：接收 {member,size} 的像素胸像头像，与场景人物共用同一造型/配色/像素尺寸。
import { lookOf, paletteOf, bustRuns, BUST, hashId, modelLabel } from './people.mjs'
import { brandFor, pixels } from './brand-pixels.mjs'
import { mix } from './theme.mjs'
import { ensureStyle } from './styles.mjs'

const runCache = new Map()

function rectsFor(look) {
  const key = look.key + '|' + look.hairStyle + '|' + (look.glasses ? 1 : 0)
    + '|' + (look.faceStyle || '') + '|' + (look.accent || '') + '|' + (look.faceStyle === 'calm' ? look.hairLight : '')
  if (runCache.has(key)) return runCache.get(key)
  const pal = paletteOf(look)
  const runs = bustRuns(look)
  const out = runs.map((r, i) => ({ x: r.x, y: r.y, w: r.w, fill: pal[r.c] || '#ff00ff', key: i }))
  runCache.set(key, { out, bg: mix(look.accent, '#161b30', 0.62), ring: look.accent })
  return runCache.get(key)
}

export function createAvatar(React) {
  const h = React.createElement
  return function Avatar(props) {
    const member = props && props.member ? props.member : null
    const size = props && props.size ? props.size : 28
    React.useEffect(() => { ensureStyle() }, [])
    const look = lookOf(member)
    const data = rectsFor(look)
    const name = member && member.name ? String(member.name) : '成员'
    const brand = brandFor(member && member.modelName)
    const label = modelLabel(member)
    const title = [name,label.name,member?.modelName,member?.taskHint].filter(Boolean).join(' · ')
    const rects = data.out.map((r) => h('rect', { key: r.key, x: r.x, y: r.y, width: r.w, height: 1, fill: r.fill }))
    return h('svg', {
      className: 'dms-avatar',
      viewBox: `0 0 ${BUST} ${BUST}`,
      width: size, height: size,
      shapeRendering: 'crispEdges',
      role: 'img',
      'aria-label': title + ' 的头像', 'data-brand': brand, title,
      style: { display: 'block', flex: 'none', imageRendering: 'pixelated' },
    },
      h('rect', { x: 0, y: 0, width: BUST, height: BUST, fill: data.bg }),
      h('rect', { x: 0, y: 0, width: BUST, height: 1, fill: data.ring, opacity: 0.9 }),
      h('rect', { x: 0, y: BUST - 1, width: BUST, height: 1, fill: data.ring, opacity: 0.55 }),
      ...rects,h('title',null,title),
      pixels[brand] && size>=28 ? h('g',null,h('rect',{x:11,y:11,width:5,height:5,fill:'#fff'}),h('image',{href:pixels[brand],x:11,y:11,width:5,height:5})):null,
    )
  }
}

export { hashId }
