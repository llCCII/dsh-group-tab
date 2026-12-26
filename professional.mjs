import { open, realpath } from 'node:fs/promises'
import { join, resolve, relative, isAbsolute } from 'node:path'
import { createHash } from 'node:crypto'

// Snapshot shape only. Public role/status names follow the two installed runtimes.
const MODELING = ['S0', 'S1', 'S1.5', 'S2', 'S3', 'S3.5', 'S4', 'S5', 'S6']
const MODELING_LABELS = { S0: 'S0 收题', S1: 'S1 初判', 'S1.5': 'S1.5 暂停点①', S2: 'S2 方案博弈', S3: 'S3 思路与大纲', 'S3.5': 'S3.5 暂停点②', S4: 'S4 三线并行', S5: 'S5 三门验收', S6: 'S6 输出 demo' }
const MODELING_ROLES = [['总负责人', null], ['建模手', 'modeling-modeler'], ['编程手', 'modeling-coder'], ['审稿人', 'modeling-reviewer'], ['论文手', 'modeling-paper-hand'], ['绘图手', 'modeling-figure-hand']]
const JIAOYAN = ['收题', '调研', '研究设计', '图文设计', '并行生产', '学术编辑', '渲染', '盲审', '交付', '返修']
const JIAOYAN_ROLES = [['教研手', 'jiaoyan-researcher'], ['论文手', 'jiaoyan-writer'], ['绘图手', 'jiaoyan-figure'], ['编辑', 'jiaoyan-editor'], ['出版编辑', 'jiaoyan-typesetter'], ['审稿人', 'jiaoyan-reviewer']]
const MAX_CONTROL_BYTES = 3 * 1024 * 1024
const own = (v, key) => v && typeof v === 'object' && !Array.isArray(v) && Object.hasOwn(v, key) && key !== '__proto__'
const text = v => typeof v === 'string' ? v : undefined

// Status files may live in a linked project on another drive. Open read-only,
// then refuse FIFOs/devices and oversized snapshots, not just ordinary JSON errors.
async function readControl(path, strict=false) {
  try {
    if (await realpath(path) !== resolve(path)) throw Error('linked control')
    const handle = await open(path, 'r')
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || stat.size > MAX_CONTROL_BYTES) throw Error('invalid control')
      return JSON.parse(await handle.readFile({ encoding: 'utf8' }))
    } finally { await handle.close() }
  } catch (e) { if(strict && e.code!=='ENOENT')throw e;return undefined }
}

function table(items, fields) {
  if (!Array.isArray(items)) return []
  return items.filter(v => v && typeof v === 'object' && !Array.isArray(v)).flatMap(v =>
    fields.flatMap(field => { const status = text(v[field]); return status ? [{ label: text(v.name) ?? text(v.id) ?? field, status }] : [] }))
}

// Only schema/control fields are read; no source prose, chat, findings, or
// reviewer identity is returned or interpreted.
export async function professional(cwd,id) {
  if (typeof cwd !== 'string' || !cwd.trim()) return null
  // A bound subproject must also govern the room's file preview and chat bridge.
  if(id && process.env.DSH_HOME){
    const key=createHash('sha256').update('root:'+id).digest('hex')
    const dir=(await readControl(join(process.env.DSH_HOME,'storages','group-tab-crew',key+'.json'),true))?.teachingDir
    if(dir){
      const root=resolve(cwd,dir),rel=relative(cwd,root)
      if(isAbsolute(dir)||isAbsolute(rel)||rel.startsWith('..')||await realpath(root)!==root)throw Error('invalid project')
      const bound=await professional(root)
      if(!bound)throw Error('missing project state')
      return bound
    }
  }
  const s = await readControl(join(cwd, 'state.json'))
  if (s?.stage === 7) return {kind:'教研',stage:'盲审',roles:JIAOYAN_ROLES.map(([name,skill])=>({name,skill})),paused:s.paused!==false,blind:true,rows:[]}
  const modeling = await readControl(join(cwd, '过程', '.state.json'))
  if (own(modeling, 'stage') && MODELING.includes(modeling.stage) && typeof modeling.paused === 'boolean') {
    const b = await readControl(join(cwd, '过程', '.board.json'))
    const board = own(b, 'roles') || own(b, 'questions') ? b : undefined
    const statusRows = table(board?.questions, ['model', 'solve', 'figure', 'paper'])
    const hasQuestions = Array.isArray(board?.questions) && board.questions.length > 0
    const rows = hasQuestions ? statusRows : table(board?.roles, ['status'])
    const declared = own(modeling, 'settings') && typeof modeling.settings === 'object' && modeling.settings !== null ? modeling.settings.hil : undefined
    // The runtime checks unlogged stage crossings when advancing, not on resume.
    // Do not turn an uncommitted delegation opinion or missing hil_log into a pause.
    const hil = ['on', '1', 'true', 'yes', '开'].includes(String(declared ?? 'off').trim().toLowerCase())
    const order = Array.isArray(modeling.stage_order) && modeling.stage_order.length ? modeling.stage_order : MODELING
    const log = Array.isArray(modeling.hil_log) ? modeling.hil_log : []
    const blocking = hil && [['P1', 'S1.5'], ['P2', 'S3.5']].some(([point, gate]) =>
      order.includes(gate) && order.indexOf(gate) >= 0 && order.indexOf(modeling.stage) > order.indexOf(gate) &&
      !log.some(h => h && h.point === point && h.stage === gate))
    return {
      kind: '建模', stage: MODELING_LABELS[modeling.stage],
      roles: MODELING_ROLES.map(([name, skill]) => skill ? { name, skill } : { name }), paused: modeling.paused || blocking, blind: false, rows,
    }
  }
  if (!own(s, 'stage') || !Number.isInteger(s.stage) || s.stage < 0 || s.stage > 9 || typeof s.paused !== 'boolean') return null
  if (!['seal','review_hash','mode','hil','rounds'].some(key=>own(s,key))) return null
  // blind reports the active isolation window (S7), not completion of review.
  // The audit state or hash is not a release verdict; keep S8/S9 as their stages.
  const blind = s.stage === 7
  return { kind: '教研', stage: JIAOYAN[s.stage], roles: JIAOYAN_ROLES.map(([name, skill]) => ({ name, skill })), paused: s.paused, blind, rows: [] }
}
