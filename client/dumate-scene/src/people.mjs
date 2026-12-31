// 原创像素人物素材：26×40 站立/坐姿精灵 + 44×18 躺姿 + 16×16 头像。
// 全部由绘制指令在模块加载时生成，再编译为横向同色游程；无外部图片、无 emoji。
import { createCanvas, fromRows, toRuns, solidCount } from './pixel.mjs'
import { brandFor } from './brand-pixels.mjs'

export const SPRITE_W = 26
export const SPRITE_H = 40
export const LIE_W = 44
export const LIE_H = 18
export const BUST = 16

// ---------- 稳定哈希（成员 id → 造型） ----------
export function hashId(text) {
  let h = 2166136261 >>> 0
  const s = String(text == null ? '' : text)
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0 }
  return h >>> 0
}

// ---------- 角色造型 ----------
// 统一 chibi 体型；差异来自发型、主色、配饰与眼镜。accent 同时用于名牌描边。
const SKIN = { skin: '#f6cfa4', skinShade: '#dba77a', skinLight: '#ffe4c2' }
const PANTS = { pants: '#3c4560', pantsShade: '#2b3249', shoes: '#2c2636', shoesLight: '#46405a' }

export const ROLE_LOOKS = [
  { key: 'boss', name: '主控', hairStyle: 'slick', hair: '#2b2433', hairLight: '#494157', cloth: '#35548c', clothShade: '#27406e', clothLight: '#4a6aa1', accent: '#d9483b', accentShade: '#a3332a', glasses: false, ...SKIN, ...PANTS },
  { key: 'coder', name: '秃头哥', hairStyle: 'bald', hair: '#6b5444', hairLight: '#8a6f58', cloth: '#3f8f6d', clothShade: '#2f7055', clothLight: '#59ab87', accent: '#e8b84a', accentShade: '#b98a2c', glasses: false, ...SKIN, ...PANTS },
  { key: 'paper', name: '论文手', hairStyle: 'bun', hair: '#6b4636', hairLight: '#8a6048', cloth: '#8a6fc9', clothShade: '#6c55a3', clothLight: '#a892e2', accent: '#f0d9b5', accentShade: '#c9b08c', glasses: true, ...SKIN, ...PANTS },
  { key: 'draw', name: '绘图手', hairStyle: 'beanie', hair: '#3a2d3f', hairLight: '#584868', cloth: '#3d8f8f', clothShade: '#2b6f6f', clothLight: '#5cb4b2', accent: '#e08a3c', accentShade: '#b06525', glasses: false, ...SKIN, ...PANTS },
  { key: 'search', name: '调研手', hairStyle: 'cap', hair: '#4a3528', hairLight: '#6a5040', cloth: '#b9a06a', clothShade: '#96804f', clothLight: '#d6c08c', accent: '#3a7bd5', accentShade: '#2a5aa0', glasses: false, ...SKIN, ...PANTS },
  { key: 'review', name: '审稿哥', hairStyle: 'short', hair: '#2e2a35', hairLight: '#4b4558', cloth: '#8a3a4a', clothShade: '#6a2a38', clothLight: '#ab5668', accent: '#d94a3d', accentShade: '#a3312a', glasses: true, ...SKIN, ...PANTS },
  { key: 'analyst', name: '分析师', hairStyle: 'perm', hair: '#8b7a6a', hairLight: '#a89786', cloth: '#4f8a9c', clothShade: '#3b6d7d', clothLight: '#72aebe', accent: '#e8b84a', accentShade: '#b98a2c', glasses: true, ...SKIN, ...PANTS },
  // 临时独立成员（板凳）：4 套通用连帽衫
  { key: 'temp0', name: '临时', hairStyle: 'short', hair: '#3d2f2a', hairLight: '#5c4840', cloth: '#7a6cc9', clothShade: '#5d51a3', clothLight: '#9b90e0', accent: '#e8c07a', accentShade: '#b99455', glasses: false, ...SKIN, ...PANTS },
  { key: 'temp1', name: '临时', hairStyle: 'cap', hair: '#38405c', hairLight: '#556084', cloth: '#4c9a8a', clothShade: '#357a6c', clothLight: '#6fc0af', accent: '#e08a3c', accentShade: '#b06525', glasses: false, ...SKIN, ...PANTS },
  { key: 'temp2', name: '临时', hairStyle: 'bun', hair: '#5a3a2e', hairLight: '#7a5342', cloth: '#c96a8a', clothShade: '#a34f6d', clothLight: '#e18ba8', accent: '#7fd0c0', accentShade: '#55a898', glasses: false, ...SKIN, ...PANTS },
  { key: 'temp3', name: '临时', hairStyle: 'perm', hair: '#3f4a3a', hairLight: '#5e6c56', cloth: '#5b7fc9', clothShade: '#4261a3', clothLight: '#7fa0e0', accent: '#f0d9b5', accentShade: '#c9b08c', glasses: false, ...SKIN, ...PANTS },
]
// 实习生：浅色工装 + 绿色工牌，与正式成员一眼可分；跟哪位带教者由名牌与详情说明
export const INTERN_LOOK = { key: 'intern', name: '实习生', hairStyle: 'short', hair: '#3d2f2a', hairLight: '#5c4840', cloth: '#9fb4c9', clothShade: '#7c93ab', clothLight: '#c2d4e6', accent: '#3ba36b', accentShade: '#2a7a4e', glasses: false, ...SKIN, ...PANTS }

const TEMP_VARIANTS = [ROLE_LOOKS[7], ROLE_LOOKS[8], ROLE_LOOKS[9], ROLE_LOOKS[10]]

// 有专属人设的模型保留家族剪影；编号只变化小饰件。
const MODEL_LOOKS = {
  openai: { hairStyle: 'slick', hair: '#26352e', hairLight: '#496c5b', cloth: '#e4e9e1', clothShade: '#abbab1', clothLight: '#ffffff', accent: '#19b68c', accentShade: '#107b60', pants: '#283631', pantsShade: '#17231f', shoes: '#202a25', shoesLight: '#3c5048', glasses: true, faceStyle: 'spark' },
  deepseek: { hairStyle: 'whale', hair: '#2856a4', hairLight: '#5fa6f8', cloth: '#3d79d5', clothShade: '#234d96', clothLight: '#84caff', accent: '#70cfff', accentShade: '#326bb9', pants: '#222b50', pantsShade: '#161e3b', shoes: '#263862', shoesLight: '#5174b1', glasses: false, faceStyle: 'spark' },
  claude: { hairStyle: 'bun', hair: '#4c3328', hairLight: '#93694a', cloth: '#cf8054', clothShade: '#9c5439', clothLight: '#f1af81', accent: '#ffe2c5', accentShade: '#c89d76', pants: '#493934', pantsShade: '#302420', shoes: '#372822', shoesLight: '#654a3b', faceStyle: 'calm' },
  gemini: { hairStyle: 'perm', hair: '#242b62', hairLight: '#676ec9', cloth: '#7c8ff5', clothShade: '#5362c0', clothLight: '#b5c0ff', accent: '#f4bd67', accentShade: '#b68337', pants: '#383d6d', pantsShade: '#242a4e', shoes: '#353968', shoesLight: '#787ed6', faceStyle: 'spark' },
  qwen: { hairStyle: 'cap', hair: '#263e55', hairLight: '#50799c', cloth: '#505bc9', clothShade: '#373d9c', clothLight: '#8696ff', accent: '#ab67ff', accentShade: '#713cba', pants: '#282d63', pantsShade: '#1c2047', shoes: '#303568', shoesLight: '#6c74c0', faceStyle: 'calm' },
  kimi: { hairStyle: 'short', hair: '#28282f', hairLight: '#53546a', cloth: '#e9edf8', clothShade: '#a8b3d1', clothLight: '#ffffff', accent: '#5068ff', accentShade: '#3346bd', pants: '#313c61', pantsShade: '#202945', shoes: '#272d46', shoesLight: '#6573a2', faceStyle: 'calm' },
  glm: { hairStyle: 'beanie', hair: '#293746', hairLight: '#4e708b', cloth: '#3084c0', clothShade: '#1e578c', clothLight: '#69c7f8', accent: '#2463aa', accentShade: '#15477e', pants: '#273d58', pantsShade: '#192b40', shoes: '#233851', shoesLight: '#4f7ea4', glasses: true, faceStyle: 'spark' },
  doubao: { hairStyle: 'bob', hair: '#383345', hairLight: '#6b6079', cloth: '#d9e8f8', clothShade: '#9ab4d1', clothLight: '#f5fbff', accent: '#437eff', accentShade: '#2e54b3', pants: '#3b5683', pantsShade: '#263c62', shoes: '#293b61', shoesLight: '#627dad', faceStyle: 'calm' },
  grok: { hairStyle: 'slick', hair: '#282c34', hairLight: '#586170', cloth: '#434b59', clothShade: '#252a33', clothLight: '#727d91', accent: '#dbe1e7', accentShade: '#8f9ba8', pants: '#252a33', pantsShade: '#14171e', shoes: '#1d2026', shoesLight: '#4c5460', glasses: true, faceStyle: 'calm' },
  minimax: { hairStyle: 'cap', hair: '#512b38', hairLight: '#8f5165', cloth: '#d85b6b', clothShade: '#9f384b', clothLight: '#fa91a0', accent: '#ffc2b5', accentShade: '#b87973', pants: '#513440', pantsShade: '#38222d', shoes: '#462c35', shoesLight: '#8b5467', faceStyle: 'spark' },
}
const CHARACTER_FAMILIES = new Set(['deepseek', 'doubao', 'claude', 'gemini'])
const MODEL_VARIANTS = [
  { hairStyle: 'slick', glasses: true, faceStyle: 'spark' },
  { hairStyle: 'fringe', glasses: false, faceStyle: 'calm' },
  { hairStyle: 'bun', glasses: true, faceStyle: 'spark' },
  { hairStyle: 'perm', glasses: false, faceStyle: 'calm' },
  { hairStyle: 'flattop', glasses: false, faceStyle: 'spark' },
  { hairStyle: 'cap', glasses: true, faceStyle: 'calm' },
  { hairStyle: 'fringe', glasses: true, faceStyle: 'spark' },
  { hairStyle: 'visor', glasses: false, faceStyle: 'calm' },
]
export function modelLabel(member) {
  const m = member || {}
  const brand = brandFor(m.modelName)
  const number = m.modelNumber == null ? '' : String(m.modelNumber).replace(/^#+/, '')
  return { brand, number, name: brand === 'generic' ? number : brand + (number ? ' ' + number : '') }
}
export function lookOf(member) {
  const m = member || {}
  if (m.modelName || m.modelNumber != null) {
    const { brand, number } = modelLabel(m)
    const base = MODEL_LOOKS[brand]
    const instance = Number.parseInt(number, 10) - 1
    const variant = base && Number.isInteger(instance) && instance >= 0 ? MODEL_VARIANTS[instance % MODEL_VARIANTS.length] : null
    return {
      key: 'model-' + brand + (variant ? '-' + (instance % MODEL_VARIANTS.length) : ''),
      name: brand, modelBrand: brand,
      ...(base ? { ...SKIN, ...PANTS, ...base } : hashId(m.id) % 2 ? INTERN_LOOK : ROLE_LOOKS[hashId(m.id) % ROLE_LOOKS.length]),
      ...(CHARACTER_FAMILIES.has(brand) ? { modelVariant: variant ? instance % MODEL_VARIANTS.length : 0 } : variant || {}),
    }
  }
  const seat = 'roleSeat' in m ? m.roleSeat : m.seat
  if (Number.isInteger(seat) && seat >= 0 && seat <= 6) return ROLE_LOOKS[seat]
  if (m.mentorId) {
    const h = hashId(m.id)
    // 实习生发型在 short/bun/perm 中按 id 稳定变化
    const styles = [['short', '#3d2f2a', '#5c4840'], ['bun', '#5a3a2e', '#7a5342'], ['perm', '#4a3d2e', '#6a5a48']]
    const v = styles[h % styles.length]
    return { ...INTERN_LOOK, hairStyle: v[0], hair: v[1], hairLight: v[2] }
  }
  return TEMP_VARIANTS[hashId(m.id) % TEMP_VARIANTS.length]
}

export function paletteOf(look) {
  return {
    k: '#2b2236', o: '#2b2236',
    s: look.skin, d: look.skinShade, i: look.skinLight,
    h: look.hair, g: look.hairLight,
    c: look.cloth, e: look.clothShade, l: look.clothLight,
    n: look.pants, N: look.pantsShade, f: look.shoes, F: look.shoesLight,
    a: look.accent, b: look.accentShade,
    w: '#f4f1ea', v: '#cfc9bd',
    p: '#fff8e6', P: '#dccfae', z: '#ffffff',
    t: '#9aa5bd', T: '#5b6782', x: '#3a4057',
    y: '#ffd35c', Y: '#d99a2b',
    r: '#d94a3d', R: '#9e2f28', m: '#b3565c',
    j: '#d3efff', O: '#f48a4f',
    B: '#679cff', V: '#f27373', G: '#57d3a2', Q: '#ffd86e',
    u: 'rgba(20,16,40,0.24)',
  }
}

// ---------- 头部 ----------
const WHALE_HOOD = fromRows([
  '.........eeeeeeee.........',
  '.......eeccccccccee.......',
  '......eclllllcccccce......',
  '.....ecllcccckcccckce.....',
  '..e.ecccjzzzzzzzzjcce.e...',
  '.eeeecjjjhhhhhhhhjjceeee..',
  '.ecccejzhggghhhhzzjeclce..',
  '..eclcejh......h.jeclce...',
  '...eeejh........hjeee.....',
  '.....ejh..........hje.....',
  '......hh..........hh......',
  '.....ehg..........ghe.....',
  '.....ehg..........ghe.....',
  '.....ehg..........ghe.....',
  '.....ehg..........ghe.....',
  '.....ehg..........ghe.....',
  '......hgg........ggh......',
  '......ehg........ghe......',
  '.......hg........gh.......',
  '.......eh........he.......',
  '........h........h........',
])

const WHALE_BUST = fromRows([
  '.....eeeeee.....',
  '....eclcccce....',
  '...eclcckckce...',
  '.eeccjzzzzjccee.',
  'eclcjjhhhhjjclce',
  '.ecljhgghhjclee.',
  '..eejh...hjcee..',
  '...ehg....ghe...',
  '...ehg....ghe...',
  '...ehg....ghe.ee',
  '...ehg....ghecl.',
  '...ehg....ghec..',
  '...ehg....ghcce.',
  '...ehg.zz.ghe.ee',
  '....hg.zz.gh....',
  '....eh.zz.he....',
])

// 侧举的鲸尾在工位挡住腿部时仍能露出两个尾叶。
const WHALE_TAIL = fromRows([
  '......ee',
  '.....eel',
  '....ecll',
  '...eccc.',
  '...ecl..',
  '..eccc..',
  '..eclcc.',
  '.eccelce',
  '.ecc.eee',
  'ecc.....',
  'ecc.....',
  'ee......',
])

const CLAUDE_PIN = fromRows([
  'O.O.O',
  '.OOO.',
  'OOyOO',
  '.OOO.',
  'O.O.O',
])
const GEMINI_PIN = fromRows([
  '..B..',
  '.BBV.',
  'GGzVV',
  '.GQQ.',
  '..Q..',
])

function drawFamilyPin(c, look, bust = false) {
  if (look.modelBrand === 'claude') c.stamp(CLAUDE_PIN, bust ? 11 : 18, 0)
  if (look.modelBrand === 'gemini') c.stamp(GEMINI_PIN, bust ? 10 : 17, 0)
  if (look.modelBrand === 'doubao') c.hline(bust ? 9 : 15, bust ? 4 : 5, 3, 'a')
  if (look.modelVariant == null) return
  const x = bust ? 4 : 9, y = bust ? 13 : 15
  for (let i = 0; i < 3; i++) if (look.modelVariant & (1 << i)) c.px(x + i, y, 'a')
}

function drawHair(c, look) {
  const h = 'h', g = 'g', a = 'a', b = 'b'
  switch (look.hairStyle) {
    case 'whale':
      c.stamp(WHALE_HOOD, 0, 0)
      break
    case 'bob':
      c.rect(7, 2, 12, 2, h); c.rect(5, 4, 16, 9, h)
      c.rect(8, 7, 10, 7, 's'); c.rect(8, 7, 3, 1, h)
      c.rect(6, 12, 2, 2, h); c.rect(18, 12, 2, 2, h)
      c.hline(8, 4, 6, g); c.vline(6, 7, 4, g)
      break
    case 'short':
      c.rect(8, 2, 10, 1, h); c.rect(6, 3, 14, 3, h); c.px(6, 3, '.'); c.px(19, 3, '.')
      c.rect(6, 6, 2, 4, h); c.rect(18, 6, 2, 4, h)
      c.rect(7, 6, 3, 1, h); c.rect(15, 6, 4, 1, h)
      c.rect(9, 3, 4, 1, g)
      break
    case 'bald':
      c.rect(5, 7, 2, 3, h); c.rect(19, 7, 2, 3, h)
      c.rect(11, 6, 4, 1, 'i'); c.px(12, 5, 'i'); c.px(13, 5, 'i')
      break
    case 'bun':
      c.rect(8, 1, 10, 1, h); c.rect(6, 2, 14, 4, h)
      c.rect(10, 0, 6, 2, h)
      c.rect(6, 6, 2, 8, h); c.rect(18, 6, 2, 8, h)
      c.rect(7, 6, 4, 1, h); c.rect(15, 6, 4, 1, h)
      c.rect(11, 1, 3, 1, g)
      break
    case 'beanie':
      c.rect(6, 1, 14, 5, a); c.rect(5, 5, 16, 2, b)
      c.rect(9, 2, 4, 1, 'l')
      c.rect(6, 7, 2, 3, h); c.rect(18, 7, 2, 3, h)
      break
    case 'cap':
      c.rect(6, 2, 14, 4, a); c.rect(6, 6, 6, 1, a); c.rect(18, 5, 4, 1, b); c.rect(12, 6, 12, 1, b)
      c.rect(9, 3, 4, 1, 'l')
      c.rect(6, 7, 2, 3, h); c.rect(18, 7, 2, 3, h)
      break
    case 'perm':
      c.rect(8, 1, 10, 1, h); c.rect(6, 2, 14, 4, h); c.rect(4, 4, 18, 3, h)
      c.rect(3, 6, 3, 4, h); c.rect(20, 6, 3, 4, h)
      c.rect(7, 6, 3, 1, h); c.rect(16, 6, 3, 1, h)
      c.rect(9, 3, 4, 1, g)
      break
    case 'slick':
      c.rect(8, 1, 10, 1, h); c.rect(6, 2, 14, 4, h)
      c.rect(6, 6, 2, 4, h); c.rect(18, 6, 2, 4, h)
      c.rect(7, 6, 3, 1, h); c.rect(15, 6, 4, 1, h)
      c.rect(13, 2, 1, 4, g)
      break
    case 'fringe':
      c.rect(7, 1, 12, 2, h); c.rect(5, 3, 16, 3, h)
      c.rect(6, 6, 2, 3, h); c.rect(18, 6, 2, 3, h)
      c.rect(8, 6, 4, 2, g); c.px(15, 6, h); c.px(16, 6, h)
      c.rect(9, 3, 2, 1, g)
      break
    case 'flattop':
      c.rect(8, 0, 10, 2, h); c.rect(6, 2, 14, 4, h); c.rect(6, 6, 2, 4, h); c.rect(18, 6, 2, 4, h)
      c.rect(8, 6, 3, 1, h); c.rect(16, 6, 3, 1, h); c.rect(10, 2, 4, 1, g)
      break
    case 'visor':
      c.rect(7, 2, 12, 2, h); c.rect(6, 4, 14, 2, h); c.rect(6, 6, 2, 3, h); c.rect(18, 6, 2, 3, h)
      c.rect(7, 6, 12, 1, g); c.rect(16, 6, 2, 1, 'x')
      break
  }
}

function drawFace(c, look, mode) {
  // 脸
  c.rect(7, 5, 12, 10, 's')
  c.rect(8, 14, 10, 1, 's'); c.px(8, 14, 'd'); c.px(17, 14, 'd')
  c.px(6, 9, 'd'); c.px(6, 10, 'd'); c.px(19, 9, 'd'); c.px(19, 10, 'd')
  drawHair(c, look)
  drawFamilyPin(c, look)
  // 腮红
  c.px(7, 11, 'd'); c.px(18, 11, 'd')
  const eyes = (ry) => { c.rect(8, ry, 2, 2, 'k'); c.rect(15, ry, 2, 2, 'k'); c.px(8, ry, 'z'); c.px(15, ry, 'z') }
  const closed = () => { c.hline(8, 9, 2, 'k'); c.hline(15, 9, 2, 'k') }
  const wide = () => { c.rect(8, 8, 2, 2, 'z'); c.rect(15, 8, 2, 2, 'z'); c.px(9, 9, 'k'); c.px(16, 9, 'k') }
  const cross = () => { c.px(8, 8, 'k'); c.px(9, 9, 'k'); c.px(9, 8, 'k'); c.px(8, 9, 'k'); c.px(15, 8, 'k'); c.px(16, 9, 'k'); c.px(16, 8, 'k'); c.px(15, 9, 'k') }
  const mouthOpen = () => { c.rect(11, 12, 3, 2, 'm'); c.px(12, 13, 'R') }
  const sad = () => { c.px(11, 12, 'm'); c.px(12, 13, 'm'); c.px(13, 13, 'm'); c.px(14, 12, 'm') }
  switch (mode) {
    case 'down': eyes(9); c.px(12, 12, 'm'); c.px(13, 12, 'm'); break
    case 'closed': closed(); c.px(12, 12, 'm'); c.px(13, 12, 'm'); break
    case 'wide': wide(); c.px(12, 12, 'm'); c.px(13, 12, 'm'); break
    case 'open': eyes(8); mouthOpen(); break
    case 'shock': wide(); mouthOpen(); break
    case 'faint': cross(); mouthOpen(); break
    case 'sad': closed(); sad(); break
    case 'down-sad': eyes(9); sad(); break
    default: eyes(8); c.px(12, 12, 'm'); c.px(13, 12, 'm')
  }
  if (look.faceStyle === 'spark') {
    c.px(9, 8, 'z'); c.px(16, 8, 'z'); c.px(8, 11, 'd'); c.px(17, 11, 'd')
  } else if (look.faceStyle === 'calm') {
    c.hline(8, 8, 2, 'g'); c.hline(15, 8, 2, 'g')
  }
  if (look.glasses) {
    c.hline(7, 7, 4, 'x'); c.px(7, 8, 'x'); c.px(7, 9, 'x'); c.hline(7, 10, 4, 'x')
    c.hline(15, 7, 4, 'x'); c.px(18, 8, 'x'); c.px(18, 9, 'x'); c.hline(15, 10, 4, 'x')
    c.px(11, 8, 'x'); c.px(14, 8, 'x')
  }
}

// ---------- 躯干与四肢基础 ----------
function drawLegs(c, kind) {
  switch (kind) {
    case 'tight':
      c.rect(9, 29, 3, 7, 'n'); c.rect(14, 29,3,7,'n')
      c.rect(8, 36, 5, 2, 'f'); c.rect(14, 36, 5, 2, 'f')
      break
    case 'walkA':
      c.rect(9, 29, 4, 6, 'n'); c.rect(8, 35, 6, 3, 'f')
      c.rect(15, 30, 4, 5, 'n'); c.rect(15, 36, 6, 2, 'f')
      break
    case 'walkB':
      c.rect(15, 29, 4, 6, 'n'); c.rect(14, 35, 6, 3, 'f')
      c.rect(8, 30, 4, 5, 'n'); c.rect(8, 36, 6, 2, 'f')
      break
    case 'jitterA':
      c.rect(9, 29, 4, 7, 'n'); c.rect(15, 29, 4, 7, 'n')
      c.rect(7, 36, 6, 2, 'f'); c.rect(16, 36, 6, 2, 'f')
      break
    case 'jitterB':
      c.rect(9, 29, 4, 7, 'n'); c.rect(15, 29, 4, 7, 'n')
      c.rect(10, 36, 6, 2, 'f'); c.rect(13, 36, 6, 2, 'f')
      break
    default: // stand
      c.rect(8, 29, 4, 7, 'n'); c.rect(15, 29, 4, 7, 'n')
      c.rect(8, 34, 4, 2, 'N'); c.rect(15, 34, 4, 2, 'N')
      c.rect(7, 36, 6, 2, 'f'); c.rect(14, 36, 6, 2, 'f')
      c.rect(8, 36, 4, 1, 'F'); c.rect(15, 36, 4, 1, 'F')
  }
}

function drawTorso(c) {
  c.rect(6, 17, 14, 2, 'c')
  c.rect(7, 19, 12, 10, 'c')
  c.rect(18, 18, 1, 11, 'e')
  c.rect(7, 27, 12, 2, 'e')
  c.rect(8, 19, 2, 6, 'l')
  c.rect(12, 19, 1, 8, 'e')
  c.rect(10, 16, 7, 2, 'a'); c.rect(12, 17, 3, 1, 'b') // 领口/工牌带
}

function armDown(c, side, dy) {
  dy = dy || 0
  if (side === 'L') { c.rect(4, 18 + dy, 3, 9, 'c'); c.rect(4, 24 + dy, 3, 2, 'e'); c.rect(4, 27 + dy, 3, 2, 's'); c.px(4, 28 + dy, 'd') }
  else { c.rect(19, 18 + dy, 3, 9, 'c'); c.rect(19, 24 + dy, 3, 2, 'e'); c.rect(19, 27 + dy, 3, 2, 's'); c.px(21, 28 + dy, 'd') }
}

function base(c, look, opt) {
  opt = opt || {}
  // 影子
  c.rect(7, 38, 12, 1, 'u'); c.rect(5, 39, 16, 1, 'u')
  const whale = look.hairStyle === 'whale'
  if (whale) c.stamp(WHALE_TAIL, 18, opt.legs === 'walkA' ? 14 : opt.legs === 'walkB' ? 16 : 15)
  drawLegs(c, opt.legs || 'stand')
  drawTorso(c)
  if (whale) {
    c.rect(10, 19, 7, 7, 'j'); c.rect(11, 19, 5, 5, 'z'); c.hline(11, 26, 5, 'j')
    c.px(11, 18, 'z'); c.px(15, 18, 'z')
    if (look.key !== 'model-deepseek') {
      const scarf = ['a','Y','R','m','z','T','y','b'][look.modelVariant]
      c.rect(9, 18, 9, 2, scarf); c.rect(15, 19, 2, 5, scarf)
    }
  }
  // 脖子
  c.rect(11, 15, 4, 2, 'd')
  drawFace(c, look, opt.face)
  if (!opt.noArms) { armDown(c, 'L', opt.armDyL); armDown(c, 'R', opt.armDyR) }
}

// ---------- 各类姿势 ----------
const POSE_BUILDERS = {
  stand(c, look) { base(c, look, {}) },
  attention(c, look) { base(c, look, { legs: 'tight' }) },
  walkA(c, look) { base(c, look, { legs: 'walkA', armDyL: -1, armDyR: 1 }) },
  walkB(c, look) { base(c, look, { legs: 'walkB', armDyL: 1, armDyR: -1 }) },
  carryA(c, look) { poseCarry(c, look, 'walkA') },
  carryB(c, look) { poseCarry(c, look, 'walkB') },
  report(c, look) {
    base(c, look, { legs: 'tight', noArms: true })
    armDown(c, 'L')
    c.rect(19, 9, 3, 9, 'c'); c.rect(19, 16, 3, 2, 'e') // 右臂举起
    c.rect(18, 7, 3, 2, 's')
    c.rect(16, 1, 9, 7, 'p'); c.rect(16, 7, 9, 1, 'P'); c.rect(16, 1, 9, 1, 'P')
    c.rect(18, 3, 5, 1, 't'); c.rect(18, 5, 4, 1, 't')
  },
  writeA(c, look) { poseWrite(c, look, 0) },
  writeB(c, look) { poseWrite(c, look, 1) },
  wipeA(c, look) { poseWipe(c, look, 0) },
  wipeB(c, look) { poseWipe(c, look, 1) },
  typeA(c, look) { poseType(c, look, 0) },
  typeB(c, look) { poseType(c, look, 1) },
  point(c, look) {
    base(c, look, { face: 'normal', noArms: true })
    armDown(c, 'L')
    c.rect(19, 9, 3, 9, 'c'); c.rect(19, 15, 3, 2, 'e')
    c.rect(19, 7, 3, 2, 's'); c.px(20, 5, 'k'); c.px(20, 6, 'k') // 指向白板的手指
  },
  radio(c, look) {
    base(c, look, { face: 'normal', noArms: true })
    armDown(c, 'R')
    // 左手举对讲机到嘴边
    c.rect(4, 18, 4, 6, 'c'); c.rect(4, 22, 4, 2, 'e')
    c.rect(5, 14, 3, 3, 's')
    c.rect(2, 10, 5, 8, 'x'); c.vline(3, 6, 4, 'x'); c.px(4, 11, 'y'); c.rect(3, 14, 3, 1, 'T')
  },
  give(c, look) {
    base(c, look, { legs:'tight', noArms:true })
    armDown(c, 'L')
    c.rect(19,18,4,4,'c'); c.rect(21,18,4,2,'s')
  },
  take(c, look) {
    base(c, look, { legs:'tight', noArms:true })
    armDown(c, 'L')
    c.rect(19,17,4,4,'c'); c.rect(21,16,4,3,'s')
  },
  readA(c, look) { poseRead(c, look, 0) },
  readB(c, look) { poseRead(c, look, 1) },
  penA(c, look) { posePen(c, look, 0) },
  penB(c, look) { posePen(c, look, 1) },
  magA(c, look) { poseMag(c, look, 0) },
  magB(c, look) { poseMag(c, look, 1) },
  calcA(c, look) { poseCalc(c, look, 0) },
  calcB(c, look) { poseCalc(c, look, 1) },
  tabletA(c, look) { poseTablet(c, look, 0) },
  tabletB(c, look) { poseTablet(c, look, 1) },
  scratch(c, look) {
    base(c, look, { face: 'normal', noArms: true })
    armDown(c, 'L')
    c.rect(19, 11, 3, 8, 'c'); c.rect(19, 16, 3, 2, 'e')
    c.rect(17, 7, 4, 3, 's') // 摸头的手
  },
  watchA(c, look) { poseWatch(c, look, 0) },
  watchB(c, look) { poseWatch(c, look, 1) },
  think(c, look) {
    base(c, look, { face: 'down', noArms: true })
    armDown(c, 'L')
    c.rect(19, 18, 3, 6, 'c'); c.rect(14, 16, 5, 2, 'c'); c.rect(12, 14, 3, 3, 's') // 右手托腮
  },
  sos(c, look) {
    base(c, look, { face: 'wide', noArms: true })
    armDown(c, 'L')
    c.rect(19, 12, 3, 8, 'c'); c.rect(18, 10, 3, 2, 's')
    c.rect(6, 1, 13, 8, 'p'); c.rect(6, 8, 13, 1, 'P'); c.rect(6, 1, 13, 1, 'P')
    // 红白警示 "!!!" 像素块
    c.rect(8, 3, 2, 3, 'r'); c.px(8, 7, 'r'); c.px(9, 7, 'r')
    c.rect(12, 3, 2, 3, 'r'); c.px(12, 7, 'r'); c.px(13, 7, 'r')
    c.rect(16, 3, 2, 3, 'r'); c.px(16, 7, 'r'); c.px(17, 7, 'r')
  },
  fail(c, look) {
    base(c, look, { face: 'sad', noArms: true })
    c.rect(4, 11, 3, 8, 'c'); c.rect(4, 16, 3, 2, 'e'); c.rect(6, 7, 4, 3, 's')
    c.rect(19, 11, 3, 8, 'c'); c.rect(19, 16, 3, 2, 'e'); c.rect(16, 7, 4, 3, 's')
  },
  slump(c, look) { base(c, look, { face: 'closed' }) },
  sneaky(c, look) { base(c, look, { face: 'down' }) },
  phoneA(c, look) { posePhone(c, look, 0) },
  phoneB(c, look) { posePhone(c, look, 1) },
  drinkA(c, look) { poseDrink(c, look, 0) },
  drinkB(c, look) { poseDrink(c, look, 1) },
  yawn(c, look) {
    base(c, look, { face: 'closed', noArms: true })
    armDown(c, 'L')
    c.rect(15, 14, 5, 6, 'c'); c.rect(10, 11, 5, 3, 's') // 手掩口
    c.rect(14, 15, 2, 3, 'e')
  },
  startle(c, look) {
    base(c, look, { face: 'shock', noArms: true })
    c.rect(2, 13, 5, 4, 'c'); c.rect(1, 11, 3, 3, 's')
    c.rect(19, 13, 5, 4, 'c'); c.rect(22, 11, 3, 3, 's')
  },
  shockA(c, look) {
    base(c, look, { face: 'shock', noArms: true })
    spikeHair(c, 0)
    c.rect(1, 19, 6, 3, 'c'); c.rect(0, 19, 2, 3, 's')
    c.rect(19, 19, 6, 3, 'c'); c.rect(24, 19, 2, 3, 's')
  },
  shockB(c, look) {
    base(c, look, { face: 'shock', noArms: true })
    spikeHair(c, 1)
    c.rect(1, 21, 6, 3, 'c'); c.rect(0, 21, 2, 3, 's')
    c.rect(19, 21, 6, 3, 'c'); c.rect(24, 21, 2, 3, 's')
  },
  cheerA(c, look) {
    base(c, look, { face: 'open', noArms: true })
    c.rect(4, 9, 3, 9, 'c'); c.rect(4, 7, 3, 2, 's')
    c.rect(19, 10, 3, 8, 'c'); c.rect(19, 8, 3, 2, 's')
  },
  cheerB(c, look) {
    base(c, look, { face: 'open', noArms: true })
    c.rect(4, 10, 3, 8, 'c'); c.rect(4, 8, 3, 2, 's')
    c.rect(19, 9, 3, 9, 'c'); c.rect(19, 7, 3, 2, 's')
  },
  faint: (c, look, ownCanvas) => drawer_faint(ownCanvas, look),
  sleep: (c, look, ownCanvas) => drawer_sleep(ownCanvas, look),
}

function spikeHair(c, big) {
  const cols = big ? [4, 6, 8, 10, 12, 14, 16, 18, 20] : [6, 9, 11, 14, 16, 19]
  for (let i = 0; i < cols.length; i++) {
    const x = cols[i]
    const top = big ? 0 : (i % 2 ? 1 : 0)
    c.vline(x, top, 2 + (i % 2), 'h')
    if (big && i % 2 === 0) c.px(x, 0, 'g')
  }
}

function poseCarry(c, look, legs) {
  base(c, look, { legs, noArms: true })
  // 双臂抱文件
  c.rect(4, 19, 3, 5, 'c'); c.rect(6, 23, 2, 2, 's')
  c.rect(19, 19, 3, 5, 'c'); c.rect(18, 23, 2, 2, 's')
  c.rect(9, 20, 9, 9, 'p'); c.rect(9, 20, 9, 1, 'P'); c.rect(9, 28, 9, 1, 'P')
  c.rect(11, 23, 5, 1, 't'); c.rect(11, 25, 4, 1, 't')
}

function poseWrite(c, look, f) {
  base(c, look, { face: 'down', noArms: true })
  // 左手压本子，右手握笔
  c.rect(4, 20, 4, 5, 'c'); c.rect(7, 22, 3, 2, 's')
  c.rect(8, 21, 9, 7, 'p'); c.rect(8, 27, 9, 1, 'P'); c.rect(11, 23, 5, 1, 't'); c.rect(11, 25, 4, 1, 't')
  c.rect(19, 18, 3, 6, 'c'); c.rect(17, 21, 3, 2, 's')
  if (f) { c.px(15, 22, 'x'); c.px(16, 21, 'x'); c.px(15, 23, 'x') }
  else { c.px(15, 23, 'x'); c.px(16, 22, 'x'); c.px(16, 24, 'x') }
}

function poseWipe(c, look, f) {
  base(c, look, { face: 'down', noArms: true })
  armDown(c, 'R')
  const o = f ? 1 : 0
  c.rect(1 + o, 21, 6, 3, 'c'); c.rect(0 + o, 21, 2, 3, 's')
  c.rect(0 + o, 20, 2, 1, 'a') // 抹布
}

function poseType(c, look, f) {
  base(c, look, { face: 'normal', noArms: true })
  const upA = f ? 23 : 22, upB = f ? 22 : 23
  c.rect(4, 20, 6, 4, 'c'); c.rect(9, upA, 3, 2, 's')
  c.rect(16, 20, 6, 4, 'c'); c.rect(14, upB, 3, 2, 's')
}

function poseRead(c, look, f) {
  base(c, look, { face: 'down', noArms: true })
  c.rect(4, 19, 3, 5, 'c'); c.rect(6, 22, 2, 2, 's')
  c.rect(19, 19, 3, 5, 'c'); c.rect(18, 22, 2, 2, 's')
  c.rect(7, 20, 5, 7, 'p'); c.rect(13, 20, 5, 7, 'p'); c.vline(12, 20, 7, 'P')
  c.rect(8, 22, 3, 1, 't'); c.rect(8, 24, 3, 1, 't'); c.rect(8, 26, 2, 1, 't')
  if (f) { c.rect(14, 19, 4, 6, 'p'); c.rect(15, 21, 2, 1, 't'); c.rect(15, 23, 2, 1, 't'); c.vline(13, 19, 6, 'P') }
  else { c.rect(14, 21, 3, 1, 't'); c.rect(14, 23, 3, 1, 't'); c.rect(14, 25, 2, 1, 't') }
}

function posePen(c, look, f) {
  base(c, look, { face: 'down', noArms: true })
  armDown(c, 'L')
  c.rect(19, 16, 3, 7, 'c'); c.rect(19, 13, 3, 3, 's')
  if (f) { c.px(22, 11, 'r'); c.px(23, 10, 'r'); c.px(24, 9, 'r'); c.px(24, 8, 'r'); c.px(21, 12, 'R') }
  else { c.px(22, 12, 'r'); c.px(23, 11, 'r'); c.px(24, 10, 'r'); c.px(25, 9, 'r'); c.px(21, 13, 'R') }
}

function poseMag(c, look, f) {
  base(c, look, { face: 'normal', noArms: true })
  armDown(c, 'L')
  const ox = f ? 0 : 1
  c.rect(19, 14, 3, 8, 'c'); c.rect(19, 11, 3, 3, 's')
  const rx = 17 + ox
  c.frame(rx, 3, 8, 8, 'x'); c.rect(rx + 1, 4, 6, 6, 'z'); c.rect(rx + 2, 5, 2, 2, 't')
  c.rect(rx + 3, 11, 2, 3, 'T')
}

function poseCalc(c, look, f) {
  base(c, look, { face: 'down', noArms: true })
  c.rect(4, 20, 3, 5, 'c'); c.rect(6, 23, 2, 2, 's')
  c.rect(19, 20, 3, 5, 'c'); c.rect(18, 23, 2, 2, 's')
  c.rect(8, 21, 10, 7, 'x'); c.rect(9, 22, 8, 2, 'y'); c.rect(9, 22, 8, 1, 'Y')
  c.px(10, 25, f ? 'z' : 't'); c.px(12, 25, f ? 't' : 'z'); c.px(14, 25, 'z'); c.px(16, 25, 't')
  c.px(10, 27, 't'); c.px(12, 27, 't'); c.px(14, 27, f ? 'z' : 't'); c.px(16, 27, 't')
}

function poseTablet(c, look, f) {
  base(c, look, { face: 'down', noArms: true })
  c.rect(4, 20, 4, 5, 'c'); c.rect(7, 23, 2, 2, 's')
  c.rect(7, 25, 12, 3, 'x'); c.rect(8, 25, 10, 1, 'T')
  c.rect(19, 18, 3, 5, 'c'); c.rect(18, 21, 2, 2, 's')
  if (f) { c.px(17, 22, 't'); c.px(16, 23, 't'); c.px(15, 24, 't'); c.px(15, 25, 't') }
  else { c.px(16, 22, 't'); c.px(15, 23, 't'); c.px(14, 24, 't'); c.px(14, 25, 't') }
}

function poseWatch(c, look, f) {
  base(c, look, { face: 'down', legs: f ? 'jitterB' : 'jitterA', noArms: true })
  armDown(c, 'R')
  c.rect(4, 19, 5, 4, 'c'); c.rect(9, 18, 4, 3, 's')
  c.rect(10, 18, 2, 1, 'y'); c.px(11, 19, 'Y')
}

function posePhone(c, look, f) {
  base(c, look, { face: 'down', noArms: true })
  c.rect(4, 19, 4, 5, 'c'); c.rect(18, 19, 4, 5, 'c')
  c.rect(11, 20, 5, 8, 'x'); c.rect(12, 21, 3, 5, 'z'); c.rect(12, 21, 3, 1, 't')
  if (f) { c.rect(9, 22, 2, 2, 's'); c.rect(16, 23, 2, 2, 's') }
  else { c.rect(9, 23, 2, 2, 's'); c.rect(16, 22, 2, 2, 's') }
}

function poseDrink(c, look, f) {
  base(c, look, { face: 'open', noArms: true })
  armDown(c, 'R')
  const o = f ? -1 : 0
  c.rect(4, 15, 4, 5, 'c'); c.rect(6, 12, 3, 3, 's')
  c.rect(2, 6 + o, 4, 8, 't'); c.rect(2, 6 + o, 4, 2, 'z'); c.rect(3, 9 + o, 2, 4, 'z')
}

// 躺姿（44×18）
function drawer_faint(c, look) {
  c.rect(6, 17, 34, 1, 'u')
  // 头（左）
  c.rect(3, 4, 11, 9, 's'); c.rect(5, 2, 10, 2, 'h'); c.rect(4, 4, 3, 5, 'h'); c.rect(15, 5, 1, 4, 'n')
  // 身体（右）
  c.rect(14, 5, 18, 9, 'c'); c.rect(14, 12, 18, 2, 'e'); c.rect(16, 6, 12, 1, 'l'); c.rect(24, 5, 2, 9, 'a')
  // 手臂
  c.rect(18, 11, 7, 3, 'c'); c.rect(24, 11, 3, 3, 's')
  // 腿脚
  c.rect(32, 6, 10, 7, 'n'); c.rect(41, 5, 3, 9, 'f')
  // X 眼与口
  c.px(5, 8, 'k'); c.px(6, 9, 'k'); c.px(6, 8, 'k'); c.px(5, 9, 'k')
  c.px(9, 8, 'k'); c.px(10, 9, 'k'); c.px(10, 8, 'k'); c.px(9, 9, 'k')
  c.rect(11, 10, 3, 2, 'm')
  // 口吐白沫
  c.rect(14, 7, 4, 4, 'z'); c.px(13, 8, 'z'); c.px(13, 10, 'z'); c.px(17, 6, 'z'); c.px(18, 9, 'z'); c.px(16, 11, 'z')
}

function drawer_sleep(c, look) {
  c.rect(6, 17, 34, 1, 'u')
  c.rect(3, 4, 11, 9, 's'); c.rect(5, 2, 11, 2, 'h'); c.rect(4, 4, 2, 6, 'h'); c.rect(14, 4, 1, 6, 'h')
  c.rect(14, 5, 18, 9, 'c'); c.rect(14, 12, 18, 2, 'e'); c.rect(24, 5, 2, 9, 'a')
  c.rect(18, 11, 8, 3, 'c'); c.rect(26, 11, 3, 3, 's')
  c.rect(32, 6, 10, 7, 'n'); c.rect(41, 5, 3, 9, 'f')
  c.hline(6, 9, 2, 'k'); c.hline(9, 9, 2, 'k') // 闭眼
  c.px(11, 12, 'm'); c.px(12, 12, 'm')
}

// ---------- 头像（16×16 胸像） ----------
function buildBust(look) {
  const c = createCanvas(BUST, BUST)
  // 背景由组件负责；只画人物
  c.rect(2, 12, 12, 4, 'c'); c.rect(2, 14, 12, 2, 'e'); c.rect(4, 12, 2, 2, 'l')
  c.rect(5, 11, 6, 2, 'a'); c.rect(7, 12, 2, 1, 'b')
  c.rect(5, 2, 6, 10, 's'); c.rect(4, 6, 1, 3, 'd'); c.rect(11, 6, 1, 3, 'd')
  // 头发（简化版，按发型）
  const st = look.hairStyle
  if (st === 'whale') {
    c.rect(5, 6, 6, 5, 's')
    c.stamp(WHALE_BUST, 0, 0)
  } else if (st === 'bob') {
    c.rect(4, 1, 8, 2, 'h'); c.rect(3, 3, 10, 8, 'h')
    c.rect(5, 5, 6, 6, 's'); c.hline(5, 3, 4, 'g'); c.px(5, 5, 'h')
  } else if (st === 'bald') {
    c.rect(3, 5, 1, 3, 'h'); c.rect(12, 5, 1, 3, 'h'); c.px(6, 3, 'i'); c.px(7, 3, 'i'); c.px(8, 3, 'i')
  } else if (st === 'beanie' || st === 'cap') {
    c.rect(4, 1, 8, 4, 'a'); c.rect(3, 4, 10, 1, 'b'); if (st === 'cap') c.rect(9, 4, 5, 1, 'b')
    c.rect(4, 5, 1, 2, 'h'); c.rect(11, 5, 1, 2, 'h')
  } else if (st === 'bun') {
    c.rect(4, 1, 8, 4, 'h'); c.rect(6, 0, 4, 1, 'h'); c.rect(3, 4, 1, 6, 'h'); c.rect(12, 4, 1, 6, 'h')
  } else if (st === 'perm') {
    c.rect(3, 1, 10, 4, 'h'); c.rect(2, 3, 2, 4, 'h'); c.rect(12, 3, 2, 4, 'h'); c.rect(4, 4, 3, 1, 'h'); c.rect(9, 4, 3, 1, 'h')
  } else if (st === 'slick') {
    c.rect(4, 1, 8, 4, 'h'); c.rect(3, 4, 1, 3, 'h'); c.rect(12, 4, 1, 3, 'h'); c.rect(7, 1, 1, 4, 'g')
  } else if (st === 'flattop') {
    c.rect(3, 0, 10, 3, 'h'); c.rect(3, 3, 1, 3, 'h'); c.rect(12, 3, 1, 3, 'h'); c.rect(5, 1, 4, 1, 'g')
  } else if (st === 'fringe') {
    c.rect(4, 1, 8, 4, 'h'); c.rect(3, 3, 1, 4, 'h'); c.rect(12, 3, 1, 4, 'h'); c.rect(5, 4, 3, 1, 'g'); c.rect(9, 4, 3, 1, 'h')
  } else if (st === 'visor') {
    c.rect(4, 1, 8, 4, 'h'); c.rect(4, 5, 8, 1, 'g'); c.rect(3, 4, 1, 3, 'h'); c.rect(12, 4, 1, 3, 'h'); c.rect(9, 4, 2, 1, 'x')
  } else {
    c.rect(4, 1, 8, 4, 'h'); c.rect(3, 4, 1, 3, 'h'); c.rect(12, 4, 1, 3, 'h'); c.rect(5, 2, 3, 1, 'g')
  }
  // 五官
  c.rect(5, 6, 2, 2, 'k'); c.rect(9, 6, 2, 2, 'k'); c.px(5, 6, 'z'); c.px(9, 6, 'z')
  c.px(7, 9, 'm'); c.px(8, 9, 'm')
  c.px(4, 8, 'd'); c.px(11, 8, 'd')
  if (look.faceStyle === 'spark') { c.px(6, 6, 'z'); c.px(10, 6, 'z'); c.px(4, 8, 'd'); c.px(11, 8, 'd') }
  else if (look.faceStyle === 'calm') { c.hline(5, 6, 2, 'g'); c.hline(9, 6, 2, 'g') }
  if (look.glasses) {
    c.hline(4, 5, 4, 'x'); c.hline(4, 8, 4, 'x'); c.hline(8, 5, 4, 'x'); c.hline(8, 8, 4, 'x')
    c.px(7, 6, 'x'); c.px(8, 6, 'x')
  }
  drawFamilyPin(c, look, true)
  c.px(0, 0, '.')
  return c
}

// ---------- 编译素材 ----------
const cache = new Map()
const DEFAULT_LOOK = ROLE_LOOKS[0]

function compilePose(name, look) {
  look = look || DEFAULT_LOOK
  const key = name + '|' + look.key + '|' + look.hairStyle + '|' + (look.glasses ? 1 : 0)
    + '|' + (look.faceStyle || '') + '|' + (look.accent || '') + '|' + (look.faceStyle === 'calm' ? look.hairLight : '')
  if (cache.has(key)) return cache.get(key)
  const builder = POSE_BUILDERS[name]
  if (!builder) throw new Error('unknown pose: ' + name)
  let canvas
  if (name === 'faint' || name === 'sleep') {
    canvas = createCanvas(LIE_W, LIE_H)
    builder(null, look, canvas)
  } else {
    canvas = createCanvas(SPRITE_W, SPRITE_H)
    builder(canvas, look, canvas)
  }
  const asset = { name, lookKey: look.key, w: canvas.w, h: canvas.h, rows: canvas.rows.map((r) => r.join('')), runs: toRuns(canvas), solid: solidCount(canvas) }
  cache.set(key, asset)
  return asset
}

export const POSE_NAMES = Object.keys(POSE_BUILDERS)
export function poseAsset(name, look) { return compilePose(name, look) }
export function bustRuns(look) { return toRuns(buildBust(look)) }
export function allPoses() {
  const out = []
  for (const look of [...ROLE_LOOKS, INTERN_LOOK]) for (const n of POSE_NAMES) out.push(compilePose(n, look))
  return out
}
