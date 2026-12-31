// 动作与帧表：岗位动作循环、连续有效工时档位、状态→姿势解析。
// 动画只用于表现，绝不用于推算业务进度；进度只来自 view.member.progress。

export const MINUTE = 60 * 1000

// activeMs 档位：1/3/5/10 分钟依次 加速 → 冒汗 → 残影 → 键盘冒烟
export const TIERS = [
  { min: 0, name: 'normal', speed: 1.0, sweat: false, afterimage: false, smoke: false },
  { min: 1 * MINUTE, name: 'fast', speed: 1.3, sweat: false, afterimage: false, smoke: false },
  { min: 3 * MINUTE, name: 'sweat', speed: 1.55, sweat: true, afterimage: false, smoke: false },
  { min: 5 * MINUTE, name: 'afterimage', speed: 1.8, sweat: true, afterimage: true, smoke: false },
  { min: 10 * MINUTE, name: 'smoke', speed: 2.05, sweat: true, afterimage: true, smoke: true },
]

export function tierOf(activeMs) {
  const ms = typeof activeMs === 'number' && isFinite(activeMs) && activeMs > 0 ? activeMs : 0
  let idx = 0
  for (let i = 0; i < TIERS.length; i++) if (ms >= TIERS[i].min) idx = i
  return { index: idx, ...TIERS[idx] }
}

// 岗位工作循环（基础毫秒；实际帧长 = ms / tier.speed）
export const JOB_CYCLES = {
  boss: [
    { pose: 'point', ms: 1500 }, { pose: 'radio', ms: 1600 },
    { pose: 'typeA', ms: 240 }, { pose: 'typeB', ms: 240 }, { pose: 'typeA', ms: 240 }, { pose: 'typeB', ms: 240 },
  ],
  coder: [
    { pose: 'typeA', ms: 220 }, { pose: 'typeB', ms: 220 }, { pose: 'typeA', ms: 220 }, { pose: 'typeB', ms: 220 },
    { pose: 'typeA', ms: 220 }, { pose: 'typeB', ms: 220 }, { pose: 'scratch', ms: 900 },
  ],
  paper: [
    { pose: 'readA', ms: 650 }, { pose: 'readB', ms: 650 }, { pose: 'readA', ms: 650 }, { pose: 'readB', ms: 650 },
    { pose: 'typeA', ms: 240 }, { pose: 'typeB', ms: 240 }, { pose: 'typeA', ms: 240 }, { pose: 'typeB', ms: 240 },
  ],
  draw: [
    { pose: 'tabletA', ms: 360 }, { pose: 'tabletB', ms: 360 }, { pose: 'tabletA', ms: 360 }, { pose: 'tabletB', ms: 360 },
  ],
  search: [
    { pose: 'magA', ms: 620 }, { pose: 'magB', ms: 620 }, { pose: 'magA', ms: 620 }, { pose: 'magB', ms: 620 },
  ],
  review: [
    { pose: 'readA', ms: 560 }, { pose: 'readB', ms: 560 },
    { pose: 'penA', ms: 360 }, { pose: 'penB', ms: 360 }, { pose: 'penA', ms: 360 }, { pose: 'penB', ms: 360 },
  ],
  analyst: [
    { pose: 'calcA', ms: 300 }, { pose: 'calcB', ms: 300 }, { pose: 'calcA', ms: 300 }, { pose: 'calcB', ms: 300 }, { pose: 'calcB', ms: 500 },
  ],
  intern: [
    { pose: 'writeA', ms: 380 }, { pose: 'writeB', ms: 380 }, { pose: 'writeA', ms: 380 }, { pose: 'writeB', ms: 380 },
  ],
  temp: [
    { pose: 'typeA', ms: 230 }, { pose: 'typeB', ms: 230 }, { pose: 'typeA', ms: 230 }, { pose: 'typeB', ms: 230 },
  ],
}

// 凌晨附加哈欠帧（拼在循环末尾）
export const YAWN_FRAME = { pose: 'yawn', ms: 900 }

// 状态中文短标签（法兰/名牌/无障碍）
export const STATE_LABEL = {
  idle: '空闲', working: '工作中', thinking: '思考中', waiting: '等待', blocked: '阻塞',
  resting: '休息', quota: '额度用尽', 'token-limit':'已达 Token 上限', offline: '断网', limited: '限流等待', failed: '失败',
}
export const FILE_STATE_LABEL = {
  submitted: '待收件', received: '已收件', reviewing: '审核中', returned: '已退回',
  approved: '已通过·待验收', accepted: '主控已收', delivered: '已交付',
}

// 组装有效帧序列（含凌晨哈欠）
export function framesFor(job, tier, period) {
  const base = JOB_CYCLES[job] || JOB_CYCLES.temp
  const frames = []
  for (const f of base) frames.push({ pose: f.pose, ms: f.ms / tier.speed })
  if (period === 'dawn') frames.push({ pose: YAWN_FRAME.pose, ms: YAWN_FRAME.ms / Math.sqrt(tier.speed) })
  return frames
}

export function frameAt(frames, timeMs) {
  let total = 0
  for (const f of frames) total += f.ms
  if (total <= 0) return { pose: frames[0].pose, index: 0 }
  let t = ((timeMs % total) + total) % total
  for (let i = 0; i < frames.length; i++) {
    if (t < frames[i].ms) return { pose: frames[i].pose, index: i }
    t -= frames[i].ms
  }
  return { pose: frames[frames.length - 1].pose, index: frames.length - 1 }
}

// 岗位键：按 seat 或身份推断
export function jobOf(actor) {
  if (actor.kind === 'fixed') return actor.member?.seatPromoted?'temp':['boss', 'coder', 'paper', 'draw', 'search', 'review', 'analyst'][actor.member?.roleSeat??actor.seat]
  if (actor.kind === 'bench') return 'temp'
  if (actor.kind === 'intern') return 'intern'
  return 'temp'
}

// 等多久的中文表达（用 view.now 与 member.since，不用动画时钟）
export function formatWait(nowMs, sinceMs) {
  if (typeof nowMs !== 'number' || typeof sinceMs !== 'number' || !isFinite(nowMs) || !isFinite(sinceMs) || sinceMs <= 0) return '时长未知'
  let ms = nowMs - sinceMs
  if (ms < 0) ms = 0
  const s = Math.floor(ms / 1000)
  if (s < 60) return s + ' 秒'
  const m = Math.floor(s / 60), rs = s % 60
  if (m < 60) return rs ? m + ' 分 ' + rs + ' 秒' : m + ' 分钟'
  const h = Math.floor(m / 60), rm = m % 60
  return rm ? h + ' 小时 ' + rm + ' 分' : h + ' 小时'
}

// 静态状态 → 姿势（供解析器与低动效模式复用）
export const STATIC_POSE = {
  idle: 'stand', thinking: 'think', blocked: 'sos', failed: 'fail', offline: 'slump', quota: 'faint', limited: 'watchA',
}
