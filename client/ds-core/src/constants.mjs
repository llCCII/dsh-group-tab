// WG1 固定枚举与事件词典（字段名、状态值均与交接约定一致）。

export const VERSION = '1.0.0';

// seat：0 主控，1–6 依次为以下固定岗位。
export const SEAT_ROLES = ['主控', '秃头哥', '论文手', '绘图手', '调研手', '审稿哥', '分析师'];

export const MEMBER_STATES = [
  'idle', 'working', 'thinking', 'waiting', 'blocked', 'resting',
  'quota', 'offline', 'limited', 'failed',
];

export const FILE_STATES = [
  'submitted', 'received', 'reviewing', 'returned', 'approved', 'accepted', 'delivered',
];

export const FILE_STATE_LABELS = {
  submitted: '待收件',
  received: '已收件',
  reviewing: '审核中',
  returned: '已退回',
  approved: '已通过',
  accepted: '已验收',
  delivered: '已交付',
};

export const MESSAGE_KINDS = ['chat', 'file', 'review', 'system'];

export const MESSAGE_STATUSES = ['sending', 'delivered', 'partial', 'failed'];

export const MESSAGE_STATUS_LABELS = {
  sending: '发送中…',
  delivered: '已送达',
  partial: '部分送达',
  failed: '发送失败',
};

export const EFFECT_TYPES = [
  'bubble', 'arrive', 'recall', 'submit', 'receive', 'review',
  'return', 'stamp', 'revive', 'celebrate', 'leave',
];

export const FAULT_KINDS = ['quota', 'offline', 'limited', 'failed'];

// 冲突优先级（高 → 低）。数字越小越优先。
export const FAULT_PRIORITY = ['quota', 'offline', 'limited', 'failed'];

export const TASK_STAGE_PRIORITY = { blocked: 4, working: 3, thinking: 2, waiting: 1, paused: 1 };

export const MEMBER_FIELDS = [
  'id', 'name', 'role', 'seat', 'mentorId', 'state', 'activeMs', 'progress',
  'task', 'reason', 'waitingFor', 'since',
];

export const MESSAGE_FIELDS = [
  'id', 'from', 'to', 'at', 'summary', 'bubble', 'text', 'status', 'replyTo',
  'fileId', 'kind', 'unread',
];

export const FILE_FIELDS = [
  'id', 'taskId', 'name', 'version', 'authorId', 'reviewerId', 'state', 'reason', 'at',
];

export const EFFECT_FIELDS = ['id', 'type', 'from', 'to', 'refId', 'at'];

export const VIEW_FIELDS = ['now', 'selfId', 'delivered', 'unread', 'members', 'messages', 'files', 'effects'];

// 完整事件词典。每个事件输入形状：
// { id, at, seq, type, actorId, taskId, payload, replay }
// 缺失的可选字段用 null；未知 type 忽略，未知引用忽略，不抛错。
export const EVENT_DICTIONARY = [
  // ── 会话与能力 ───────────────────────────────────────────────
  { type: 'session.bound', group: '会话', payload: '{selfId, controllerId?, delivered?}', desc: '绑定当前用户 selfId；可选 controllerId 覆盖主控归属、delivered 声明真实送达能力。' },
  { type: 'capability.delivery', group: '会话', payload: '{enabled:boolean}', desc: '宿主声明是否已接入真实发送/送达回执；false 时群聊输入框与重试按钮禁用并注明接线条件。' },
  // ── 成员关系 ────────────────────────────────────────────────
  { type: 'member.joined', group: '成员', payload: '{memberId?, name?, nickname?, role?, seat?, mentorId?, kind?, model?}', desc: '登记/重新进入成员。memberId 缺省取 actorId。seat 0–6；seat 为 null 且有 mentorId 或 kind=intern 是实习生；其余是临时板凳。换模型不换人。' },
  { type: 'member.updated', group: '成员', payload: '{memberId, name?, nickname?, role?, seat?, mentorId?}', desc: '补充中文昵称/岗位/带教/席位绑定；内部代号不会被展示，被占用席位不会被抢占。' },
  { type: 'member.left', group: '成员', payload: '{memberId?}', desc: '成员离场：移出 view.members，实时事件产生 leave effect；同一 id 再 joined 可恢复。' },
  { type: 'member.model_changed', group: '成员', payload: '{memberId?, model}', desc: '切换模型：只更新内部 model，不改名、不改 id、不发 revive。' },
  { type: 'member.recalled', group: '成员', payload: '{memberId?, taskId?}', desc: '真实召回：重新打开最近/指定任务并回到 working，实时事件产生 recall effect。' },
  // ── 任务 ────────────────────────────────────────────────────
  { type: 'task.assigned', group: '任务', task: '必填', payload: '{assigneeId|memberId, title, progress?}', desc: '给成员分配任务，默认进入 working；同一 taskId 可被多文件引用。未知成员忽略。' },
  { type: 'task.started', group: '任务', task: '必填', payload: '{memberId?}', desc: '任务进入 working（开工/恢复）。' },
  { type: 'task.thinking', group: '任务', payload: '{memberId?}', desc: '任务进入 thinking。' },
  { type: 'task.progress', group: '任务', payload: '{value:number|null}', desc: '可信进度 0–1，越界钳制；非数字忽略；null 表示无可靠进度。' },
  { type: 'task.waiting', group: '任务', payload: '{waitingFor?, reason?}', desc: '任务等待（待审/等输入），不完成、不计有效工时。' },
  { type: 'task.blocked', group: '任务', payload: '{waitingFor?, reason?}', desc: '任务阻塞，最高任务优先级，不计有效工时。' },
  { type: 'task.paused', group: '任务', payload: '{reason?}', desc: '任务暂停（映射为 waiting，默认理由「已暂停」）。' },
  { type: 'task.resumed', group: '任务', payload: '{memberId?}', desc: '暂停/等待后恢复 working，同一任务有效工时继续累计。' },
  { type: 'task.completed', group: '任务', task: '必填', payload: '{outcome?}', desc: '任务结束（done/cancelled/recalled）；全部任务结束才 resting。' },
  // ── 故障与接任 ─────────────────────────────────────────────
  { type: 'fault.quota', group: '故障', payload: '{memberId?, reason?}', desc: '明确余额不足 → quota。只能由 takeover.succeeded 清除。' },
  { type: 'fault.rate_limited', group: '故障', payload: '{memberId?, reason?}', desc: '限流 → limited。' },
  { type: 'fault.network', group: '故障', payload: '{memberId?, reason?}', desc: '网络故障 → offline。' },
  { type: 'fault.failed', group: '故障', payload: '{memberId?, reason?}', desc: '普通失败 → failed（不猜余额）。' },
  { type: 'fault.recovered', group: '故障', payload: '{memberId?, kind?}', desc: '恢复 offline/limited/failed（kind 指定时只清该种）；不会清除 quota。' },
  { type: 'takeover.requested', group: '接任', payload: '{memberId?, model?}', desc: '记录切换请求；不改变状态、不发 revive。' },
  { type: 'takeover.failed', group: '接任', payload: '{memberId?, reason?}', desc: '接任失败；仍保持 quota，不发 revive。' },
  { type: 'takeover.succeeded', group: '接任', payload: '{memberId?, model?, resumed?:boolean}', desc: '仅当存在 quota 故障、resumed!==false 且有未完成任务时清除 quota、续做并产生 revive effect。' },
  // ── 消息与已读 ─────────────────────────────────────────────
  { type: 'message.sent', group: '消息', payload: '{messageId?, to:id[]|"*", text, kind?, replyTo?, fileId?, summary?, bubble?, deliveredTo?, failedTo?}', desc: '发送消息，messageId 缺省取事件 id。to 为空或 ["*"] 视为全体其他成员。初始 status=sending；deliveredTo/failedTo 用于历史快照。' },
  { type: 'message.delivered', group: '消息', payload: '{messageId, to?:id[]|id, recipientId?}', desc: '某收件人真实送达；仅实时新事件为每个新收件人生成 bubble effect。' },
  { type: 'message.failed', group: '消息', payload: '{messageId, to?:id[]|id, reason?}', desc: '某收件人发送失败；全部未送达→failed，部分已送达→partial。' },
  { type: 'messages.read', group: '消息', payload: '{messageIds?:id[], all?:boolean, upToAt?:number}', desc: '本人已读回执：仅 actorId === selfId 时标记已读并减少 unread。' },
  { type: 'notice.posted', group: '消息', payload: '{text, messageId?}', desc: '灰色系统提示（kind=system，from=null，不计未读）。' },
  // ── 文件与审稿 ─────────────────────────────────────────────
  { type: 'file.submitted', group: '审稿', task: '必填', payload: '{fileId, name, version?, reviewerId?}', desc: '作者提交文件版本；fileId 按版本唯一。同 taskId+name 的新提交把旧版标记为 superseded；作者对应任务转为等待审核。' },
  { type: 'file.received', group: '审稿', payload: '{fileId}', desc: '审稿人确认收件：submitted → received，产生 receive effect。' },
  { type: 'file.review_started', group: '审稿', payload: '{fileId}', desc: '开始审核：received（或 submitted 直达）→ reviewing，产生 review effect。' },
  { type: 'file.returned', group: '审稿', payload: '{fileId, reason}', desc: '退回：received/reviewing → returned，保留理由，产生 return effect；作者任务回到 working 返工。' },
  { type: 'file.approved', group: '审稿', payload: '{fileId, reason?}', desc: '审核通过：received/reviewing → approved，产生 stamp effect；不等于最终交付，作者任务等待主控验收。' },
  { type: 'file.accepted', group: '审稿', payload: '{fileId}', desc: '主控验收：approved → accepted（仅主控 actorId 生效）。' },
  { type: 'ticket.delivered', group: '审稿', task: '必填', payload: '{fileIds?:id[]}', desc: '主控最终交付整票：把该 taskId 下最新且已验收的文件置为 delivered；每票只发一次 celebrate 与 leave；关闭该 taskId 的任务。' },
];

export const EVENT_TYPE_GROUPS = {
  '会话': ['session.bound', 'capability.delivery'],
  '成员': ['member.joined', 'member.updated', 'member.left', 'member.model_changed', 'member.recalled'],
  '任务': ['task.assigned', 'task.started', 'task.thinking', 'task.progress', 'task.waiting', 'task.blocked', 'task.paused', 'task.resumed', 'task.completed'],
  '故障': ['fault.quota', 'fault.rate_limited', 'fault.network', 'fault.failed', 'fault.recovered'],
  '接任': ['takeover.requested', 'takeover.failed', 'takeover.succeeded'],
  '消息': ['message.sent', 'message.delivered', 'message.failed', 'messages.read', 'notice.posted'],
  '审稿': ['file.submitted', 'file.received', 'file.review_started', 'file.returned', 'file.approved', 'file.accepted', 'ticket.delivered'],
};