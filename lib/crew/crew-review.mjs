// 工作群 · 开发任务证据验收状态机（纯 JS，无外部依赖）
// 导出：updateTask(task, opts) / STATES / ACTIONS
// 约定：
//   task 初始形如 {id,title,owner,ownerId,vendor,state:'执行中',began,route,rework:0}
//   opts = {action,sid,vendor,root,text,at,independent,proof,proofIssue}
//     sid   当前执行者/操作者会话 id
//     root  根会话 id（主控）
//     vendor 操作者供应商（用于异源判定）
//     text  已脱敏、最长 300 字的说明/异议/备注
//     proof 宿主核实过的本轮验证证据简述（字符串或空串）
//     proofIssue 宿主生成的缺证说明；仅用于报错，不参与校验
//   返回原 task 对象（原对象上更新）。校验失败抛中文 Error，且不写入任何字段。

export const STATES = Object.freeze({
  RUNNING: '执行中',
  PENDING: '待验收',
  ACCEPTED: '已验收',
  DELIVERED: '已交付',
})

export const ACTIONS = Object.freeze([
  'checkpoint',
  'submit',
  'review',
  'reject',
  'accept',
  'deliver',
  'rework',
])

const TEXT_MAX = 300
const ALL_STATES = new Set(Object.values(STATES))

function fail(msg) {
  throw new Error(msg)
}

function str(v) {
  return typeof v === 'string' ? v.trim() : ''
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

export function updateTask(task, opts) {
  // ---- 1. 基础结构校验（写入前）----
  if (!isObject(task)) fail('task 必须是对象')
  if (!str(task.id)) fail('task.id 缺失')
  if (!str(task.ownerId)) fail('task.ownerId（执行者 id）缺失')
  if (!str(task.vendor)) fail('task.vendor（执行者供应商）缺失')

  if (!isObject(opts)) fail('opts 必须是对象')
  const action = str(opts.action)
  if (!ACTIONS.includes(action)) fail('未知操作：' + (action || '(空)'))

  const sid = str(opts.sid)
  const root = str(opts.root)
  const vendor = str(opts.vendor)
  const text = str(opts.text)
  const proof = str(opts.proof)
  const requireProof = label => {
    if (!proof) {
      const issue = str(opts.proofIssue)
      fail(label+'必须带宿主核实的证据（proof 非空）'+(issue?'：'+issue:''))
    }
  }
  const at = opts.at == null || opts.at === '' ? new Date().toISOString() : String(opts.at)
  const independent = opts.independent === true

  if (!sid) fail('sid（当前操作者 id）缺失')
  if (!root) fail('root（根会话 id）缺失')
  if (text.length > TEXT_MAX) fail('text 超过 ' + TEXT_MAX + ' 字上限（请先脱敏截断）')

  // 状态缺省视为执行中；非法状态拒绝
  if (task.state == null || task.state === '') task.state = STATES.RUNNING
  if (!ALL_STATES.has(task.state)) fail('task.state 非法：' + task.state)

  // 规范化可写字段类型（保持字符串/计数契约）
  const curEvidence = str(task.evidence)
  const curReview = str(task.review)
  const curCheckpoint = str(task.checkpoint)
  const curRework = Number.isInteger(task.rework) ? task.rework : 0

  const isExecutor = sid === str(task.ownerId)
  const isMain = sid === root
  const isOtherVendor = !!vendor && !!str(task.vendor) && vendor !== str(task.vendor)

  // 计算下一步；任何不满足都在写入前 fail
  let next = {}

  if (action === 'checkpoint') {
    if (!isExecutor && !isMain) fail('仅执行者或主控可记录任务进度')
    if (task.state !== STATES.RUNNING) fail('仅执行中任务可记录进度，当前：' + task.state)
    if (!text) fail('checkpoint 需要 text 进度说明')
    next = { checkpoint: text, updatedAt: at }
  } else if (action === 'submit') {
    if (!isExecutor) fail('仅执行者本人可提交（sid 必须等于 task.ownerId）')
    if (task.state !== STATES.RUNNING) fail('仅执行中任务可提交，当前：' + task.state)
    requireProof('提交')
    next = { state: STATES.PENDING, submission: text, evidence: proof, review: '', reviewBy: null, submittedAt: at, updatedAt: at }
  } else if (action === 'review') {
    if (task.state !== STATES.PENDING) fail('仅待验收任务可复审，当前：' + task.state)
    if (isExecutor) fail('自审无效：执行者不能复审自己的任务')
    if (isMain) fail('主控不能充当异源审查者（请用 accept 验收）')
    if (!isOtherVendor) fail('复审必须异源：审查者供应商须与执行者不同')
    requireProof('复审')
    if (!text) fail('复审需给出 text 复审意见')
    next = { review: text, reviewBy: { sid, vendor }, reviewedAt: at, updatedAt: at }
  } else if (action === 'reject') {
    if (!isMain && !isOtherVendor) fail('退回须由主控或异源复审者提出')
    if (task.state !== STATES.PENDING) fail('仅待验收任务可退回，当前：' + task.state)
    if (isExecutor) fail('执行者不能退回自己的任务（需异源审查者或主控）')
    if (!text) fail('退回必须写明异议（text 非空）')
    // 退回：记录异议、清过期证据、返工计数+1
    next = {
      state: STATES.RUNNING,
      evidence: '',
      review: text,
      reviewBy: null,
      rejectedAt: at,
      rework: curRework + 1,
      updatedAt: at,
    }
  } else if (action === 'accept') {
    if (!isMain) fail('仅主控可最终验收（sid 必须等于 root）')
    if (task.state !== STATES.PENDING) fail('仅待验收任务可验收，当前：' + task.state)
    requireProof('验收')
    if (independent) {
      const rb = task.reviewBy
      if (!isObject(rb) || !str(rb.sid) || !str(rb.vendor)) {
        fail('独立验收要求先有异源复审通过记录')
      }
      if (str(rb.sid) === str(task.ownerId)) fail('独立验收要求异源复审：复审者不能是执行者')
      if (str(rb.vendor) === str(task.vendor)) fail('独立验收要求异源复审：复审者供应商须与执行者不同')
    }
    next = { state: STATES.ACCEPTED, acceptProof: proof, acceptedAt: at, updatedAt: at }
  } else if (action === 'deliver') {
    if (!isMain) fail('仅主控可交付（sid 必须等于 root）')
    if (task.state !== STATES.ACCEPTED) fail('仅已验收任务可交付，当前：' + task.state)
    next = { state: STATES.DELIVERED, deliveredAt: at, updatedAt: at }
  } else if (action === 'rework') {
    if (!isMain) fail('仅主控／面板可重开返工（sid 必须等于 root）')
    // 重开：回到执行中，清证据与复审，返工计数+1
    next = {
      state: STATES.RUNNING,
      evidence: '',
      review: '',
      reviewBy: null,
      checkpoint: curCheckpoint,
      rework: curRework + 1,
      reopenedAt: at,
      updatedAt: at,
    }
  }

  // ---- 2. 通过校验，写入原对象 ----
  if (['rework','reject'].includes(action)) {
    task.lastReturn = {action,text,at,ownerId:task.ownerId}
    if(task.ownerId&&task.prepared?.owner===task.ownerId&&task.prepared.round===curRework&&Array.isArray(task.prepared.refs)){
      const declared=task.prepared.refs.filter(r=>r?.reason).map(({id,source,reason})=>({id,source,reason}))
      if(declared.length)task.lastReturn.declared=declared
    }
    delete task.submission
    delete task.evidenceDetails
    for(const k of ['acceptedAt','reviewedAt','submittedAt','acceptProof','deliveredAt','reviewProof'])delete task[k]
  }
  if (action==='review') next.reviewProof=proof
  Object.assign(task, next)
  // 保证字符串字段始终是字符串
  if (typeof task.evidence !== 'string') task.evidence = curEvidence
  if (typeof task.review !== 'string') task.review = curReview
  if (typeof task.checkpoint !== 'string') task.checkpoint = curCheckpoint
  if (!Number.isInteger(task.rework)) task.rework = curRework
  return task
}

export default updateTask
