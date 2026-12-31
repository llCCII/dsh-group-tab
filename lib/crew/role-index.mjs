// 技能分层索引：只算名字，不读盘、不加载技能正文——索引 ≠ 全文加载。
const DAY = 86400000
const WINDOW = 30 * DAY
const QUALITY_CAP = 2.5   // 质量反馈封顶，防刷分
const FREQ_CAP = 0.5      // loaded 只算频率，不顶质量
const TERMS = {
  0: ['调度', '派工', '工作群', '编排', '协同', '验收', '交接', '路由'],
  1: ['开发', '编程', '代码', '重构', '调试', '测试', '修复', 'spec', 'code', 'ponytail'],
  2: ['写作', '论文', '报告', '公文', '文案', '润色', '排版', 'writer', 'writing', 'doc'],
  3: ['绘图', '图表', '科研图', '设计', '可视化', '配色', '插画', 'figure', 'diagram', 'viz'],
  4: ['调研', '检索', '搜索', '资料', '阅读', '研究', 'research', 'search', 'reader'],
  5: ['审稿', '复核', '审查', '审核', '评审', '审计', '校验', '验收', 'review', 'audit', 'check', 'verify'],
  6: ['数据', '分析', '统计', '指标', '表格', '数据集', 'data', 'metric', 'excel'],
  8: ['ppt', '演示', '幻灯片', '汇报', 'slide', 'presentation', 'deck'],
}
// 岗位常用种子：目录里有就直通，没有就忽略。
const SEEDS = {
  0: ['workgroup-orchestration', 'model-routing', 'contextbaton', 'plan-first'],
  1: ['ponytail', 'spec-coding', 'ponytail-review'],
  2: ['paper-writer', 'work-report-writer', 'journal-format'],
  3: ['nature-figure', 'figure-lab', 'data-viz-gen'],
  4: ['research-writer', 'nature-reader'],
  5: ['ponytail-review', 'cell-reviewer', 'nature-reviewer'],
  6: ['data-viz-gen', 'nature-statistics'],
  8: ['ppt-master', 'ccppt'],
}
// 中文任务词 → 技能，用于「任务相关」而不是岗位索引。
const TASK = {
  修: ['ponytail'], 修复: ['ponytail'], 重构: ['ponytail'], 实现: ['spec-coding', 'ponytail'],
  代码: ['ponytail'], 测试: ['spec-coding'],
  论文: ['paper-writer'], 写作: ['paper-writer'], 润色: ['paper-writer'],
  汇报: ['work-report-writer'], 报告: ['research-writer', 'work-report-writer'], 排版: ['journal-format'],
  绘图: ['nature-figure', 'figure-lab'], 绘制: ['nature-figure', 'figure-lab'], 科研图: ['nature-figure'],
  配图: ['nature-figure'], 图表: ['data-viz-gen'], 可视化: ['data-viz-gen'],
  审稿: ['cell-reviewer', 'nature-reviewer'], 复核: ['ponytail-review'], 审计: ['ponytail-audit'],
  调研: ['research-writer'], 检索: ['nature-reader'], 阅读: ['nature-reader'],
  统计: ['nature-statistics'], 幻灯片: ['ppt-master'], 演示: ['ppt-master'], ppt: ['ppt-master'],
  派工: ['workgroup-orchestration'], 工作群: ['workgroup-orchestration'], 交接: ['contextbaton'],
  插件: ['cordis-plugin-development'],
}
const NEG = /(?:不用|不要|不需要|别用|无需|去掉|排除|禁用)\s*([^\s，。；、,;：:]{1,8})/gu
const STOP = new Set('的了个是下这那我你他她要会把被和与也就都上中来去说做用给帮一为不没有在很太再还')
const domain = id => id.split(/[-_]/)[0]
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// 只取中文双字组；英文按整词且至少 3 字符，避免 'pp'/'cc' 这类碎片跨岗乱配。
const grams = s => {
  const out = new Set()
  for (const m of String(s ?? '').toLowerCase().matchAll(/[\p{Script=Han}]+|[a-z][a-z0-9+#.]{2,}/gu)) {
    const w = m[0]
    if (w[0] < '\u4e00') { out.add(w); continue }
    for (let i = 0; i < w.length - 1; i++) {
      const [a, b] = [w[i], w[i + 1]]
      if (!STOP.has(a) && !STOP.has(b)) out.add(a + b)
    }
  }
  return out
}
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// 反馈聚合：同岗位同任务同技能只留最新一条；只算近 30 天；accepted 计质量，rework 罚更重，loaded 只计频率。
function feedback(role, history, now) {
  const latest = new Map()
  for (const h of Array.isArray(history) ? history : []) {
    const id = h?.id, at = Number(h?.at)
    if (typeof id !== 'string' || !id || String(h?.role) !== role) continue
    if (!Number.isFinite(at) || at > now || now - at > WINDOW) continue
    if (h.outcome !== 'loaded' && h.outcome !== 'accepted' && h.outcome !== 'rework') continue
    const key = `${h.task ?? ''}\u0000${id}`
    const prev = latest.get(key)
    if (!prev || at >= prev.at) latest.set(key, { id, at, outcome: h.outcome })
  }
  const quality = new Map(), freq = new Map()
  for (const { id, at, outcome } of latest.values()) {
    const w = 1 - (now - at) / WINDOW
    if (outcome === 'loaded') freq.set(id, (freq.get(id) || 0) + 0.1 * w)
    else quality.set(id, (quality.get(id) || 0) + (outcome === 'accepted' ? w : -1.5 * w))
  }
  const map = new Map()
  for (const id of new Set([...quality.keys(), ...freq.keys()])) {
    map.set(id, clamp(quality.get(id) || 0, -QUALITY_CAP, QUALITY_CAP) + Math.min(FREQ_CAP, freq.get(id) || 0))
  }
  return map
}

function rank(config, role, history, now) {
  const r = Array.isArray(config.roles) ? config.roles.find(x => String(x?.key) === role) : undefined
  const terms = [...new Set([
    ...(Array.isArray(r?.keywords) ? r.keywords : []),
    ...(TERMS[role] || []),
  ].map(v => String(v).toLowerCase()).filter(Boolean))]
  const base = String(r?.base ?? '').toLowerCase()
  const own = Array.isArray(r?.skills) ? r.skills : []
  const seeds = SEEDS[role] || []
  const fb = feedback(role, history, now)
  const rows = []
  for (const [id, desc] of config.catalog) {
    if (typeof id !== 'string' || !id) continue
    const text = `${id} ${desc ?? ''}`.toLowerCase()
    let score = 0
    const seed = seeds.indexOf(id)
    if (seed >= 0) score += 8 - seed * 1.5      // 种子按顺序排先后：岗位首选在前
    if (own.includes(id)) score += 6
    for (const t of terms) if (text.includes(t)) score += 2
    if (base && text.includes(base)) score += 1
    score += fb.get(id) || 0
    rows.push({ id, score })
  }
  return rows.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
}

// direct 3~6 个：只收岗位相关项，不足不塞无关项；通用审核岗同域最多 2 个，不够再放宽。
function pickDirect(rows, role) {
  if (role === '0') return rows.filter(x => SEEDS[0].includes(x.id)).slice(0, 4).map(x => x.id)
  const cap = role === '5' ? 2 : Infinity
  const per = new Map(), out = []
  const add = limit => {
    for (const { id } of rows) {
      if (out.length >= 6) return
      if (out.includes(id)) continue
      const d = domain(id), n = per.get(d) || 0
      if (n >= limit) continue
      per.set(d, n + 1)
      out.push(id)
    }
  }
  add(cap)
  if (out.length < 3) add(Infinity)
  return out
}

export function roleIndex(config, role, history = [], now = Date.now()) {
  if (!config || typeof config.catalog?.entries !== 'function') return { direct: [], level1: [], level2: [] }
  const key = String(role ?? '')
  const rows = rank(config, key, history, now)
  const direct = pickDirect(rows.filter(x => x.score > 0), key)
  const taken = new Set(direct)
  const rest = rows.filter(x => !taken.has(x.id))
  return { direct, level1: rest.slice(0, 20).map(x => x.id), level2: rest.slice(20).map(x => x.id) }
}

// 任务相关技能：preferred、点名、中文任务词绝对优先，命中即止（不塞无关项）；
// 全无明确意图时，才在同岗 direct 里按中文描述相关补最多 2 个，未匹配最多再补 1 个核心。
export function selectSkills(config, role, goal, preferred = [], history = []) {
  const idx = roleIndex(config, role, history)
  const text = String(goal ?? '').toLowerCase()
  const known = id => typeof id === 'string' && config.catalog.has(id)
  const bad = [...new Set([...text.matchAll(NEG)].map(m => m[1]))]
  const denied = id => bad.some(t => t && (t.includes(id) || id.includes(t) || String(config.catalog.get(id) ?? '').toLowerCase().includes(t)))
  const named = id => new RegExp('(?:^|[^a-z0-9_-])' + esc(id) + '(?:$|[^a-z0-9_-])', 'i').test(text)
  const goalGrams = grams(text)
  const overlap = id => {
    const desc = grams(config.catalog.get(id))
    let n = 0
    for (const g of goalGrams) if (desc.has(g)) n++
    return n
  }
  const order = [...idx.direct, ...idx.level1, ...idx.level2]
  const mapped = []
  for (const [word, ids] of Object.entries(TASK)) {
    if (!text.includes(word)) continue
    for (const id of ids) if (known(id) && !mapped.includes(id)) mapped.push(id)
  }
  const explicit = [...new Set([
    ...(Array.isArray(preferred) ? preferred : []).filter(known),   // 专项点名：不做否定覆盖
    ...order.filter(id => !denied(id) && named(id)),
    ...mapped.filter(id => !denied(id)),
  ])]
  if (explicit.length) return explicit.slice(0, 8)                 // 点名即止：只留点名和明确任务项
  const related = idx.direct.filter(id => !denied(id) && overlap(id) > 1)
    .sort((a, b) => overlap(b) - overlap(a)).slice(0, 2)           // 同岗才能补，避免跨岗
  const core = order.filter(id => !denied(id)).slice(0, 1)         // 未匹配只留一个核心
  return [...new Set([...related, ...core])].slice(0, 8)
}

// 只给主管可执行建议：缺项通过现有技能检索核实，不写目录、不安装、不改配置。
export function skillAdvice(config, role, goal, preferred = [], history = []) {
  const skills = selectSkills(config, role, goal, preferred, history)
  const text = String(goal ?? '').toLowerCase()
  const bad = [...new Set([...text.matchAll(NEG)].map(m => m[1]))].filter(Boolean)
  const denied = word => bad.some(t => t.includes(word) || word.includes(t))
  const known = id => typeof id === 'string' && config.catalog.has(id)
  const missing = []
  const want = id => {
    if (typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id) && !known(id) && !denied(id) && !missing.includes(id)) missing.push(id)
  }
  for (const id of Array.isArray(preferred) ? preferred : []) want(id)
  for (const [word, ids] of Object.entries(TASK)) if (text.includes(word) && !denied(word)) ids.forEach(want)
  if (missing.length) {
    const fallback = skills.length
      ? '仍缺时先用现有技能推进并标注未覆盖能力，或调整分工、由主控补位。'
      : '仍缺时由主控补位、调整分工或缩小范围。'
    return {
      skills, missing: missing.slice(0, 6),
      hints: [`现有技能目录未收录 ${missing.slice(0, 6).join('、')}；建议主控用 crew_task skills 按任务关键词检索 direct/level1/level2，并核对岗位能否实际加载；${fallback}仅检索现有目录，不改动技能配置。`],
    }
  }
  if (!skills.length) return {
    skills, missing: [],
    hints: ['现有技能目录没有与任务/岗位匹配的可用项；建议主控用 crew_task skills 按任务关键词检索 direct/level1/level2，并核对岗位实际可加载的技能后再分工；仍缺时由主控补位或缩小范围。仅检索现有目录，不改动技能配置。'],
  }
  return { skills, missing: [], hints: [] }
}
