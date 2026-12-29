// ds-core 事件投影：纯函数 project(events, now) → WG1 view。
// 单群、已过滤权限的事件输入；按可靠 seq 排序、按 id 去重；输出冻结只读视图。

import {
  SEAT_ROLES, FAULT_PRIORITY, TASK_STAGE_PRIORITY, MESSAGE_KINDS,
} from './constants.mjs';
import { summarizeMessage } from './summary.mjs';
import {
  pickBoundLabel, strId, idList, clamp01, toNumber, chineseOrdinal, deepFreeze,
} from './util.mjs';

// ─────────────────────────────────────────────────────────────
// 缓存：同一事件流不重复重放；同一 now 直接返回同一冻结视图。
// ─────────────────────────────────────────────────────────────
const SNAPSHOT_CACHE = new Map();
const ARRAY_META = new WeakMap();
const MAX_CACHE = 16;

function signatureOf(arr) {
  const meta = ARRAY_META.get(arr);
  if (meta && meta.len === arr.length
    && (arr.length === 0 || (meta.first === arr[0] && meta.last === arr[arr.length - 1]))) {
    return meta.sig;
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const len = arr.length;
  for (let i = 0; i < len; i++) {
    const e = arr[i];
    if (e && typeof e === 'object') {
      let payloadStr;
      try { payloadStr = JSON.stringify(e.payload === undefined ? null : e.payload); }
      catch (_) { payloadStr = String(e.payload); }
      const key = `${e.id}\u0001${e.seq}\u0001${e.at}\u0001${e.type}\u0001${e.actorId}\u0001${e.taskId}\u0001${e.replay === true ? 1 : 0}\u0001${payloadStr}`;
      for (let j = 0; j < key.length; j++) {
        const c = key.charCodeAt(j);
        h1 ^= c; h1 = Math.imul(h1, 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
      }
    } else {
      h1 = Math.imul(h1 ^ 255, 0x01000193) >>> 0;
    }
  }
  const lastId = len && arr[len - 1] && typeof arr[len - 1] === 'object' ? String(arr[len - 1].id) : '';
  const sig = `${len}:${h1.toString(36)}:${h2.toString(36)}:${lastId}`;
  ARRAY_META.set(arr, { len, first: arr[0], last: arr[len - 1], sig });
  return sig;
}

/**
 * 事件投影纯函数。
 * @param {Array} events 单群、已过滤权限的事件数组（不要求已排序）
 * @param {number} now 当前毫秒时间
 * @returns {object} WG1 view（冻结只读）
 */
export function project(events, now) {
  const arr = Array.isArray(events) ? events : [];
  const sig = signatureOf(arr);
  let snap = SNAPSHOT_CACHE.get(sig);
  if (!snap) {
    snap = buildSnapshot(arr);
    SNAPSHOT_CACHE.set(sig, snap);
    if (SNAPSHOT_CACHE.size > MAX_CACHE) {
      const oldest = SNAPSHOT_CACHE.keys().next().value;
      SNAPSHOT_CACHE.delete(oldest);
    }
  } else {
    // LRU 触碰
    SNAPSHOT_CACHE.delete(sig);
    SNAPSHOT_CACHE.set(sig, snap);
  }
  return materialize(snap, now);
}

function materialize(snap, nowRaw) {
  const n = toNumber(nowRaw);
  const nowMs = n === null ? snap.anchor : n;
  if (snap.lastView && snap.lastNow === nowMs) return snap.lastView;

  let members = snap.view.members;
  let anyWorking = false;
  for (const m of members) {
    const info = snap.activeInfo.get(m.id);
    if (info && info.since != null) { anyWorking = true; break; }
  }
  if (anyWorking) {
    let changed = false;
    const next = members.map((m) => {
      const info = snap.activeInfo.get(m.id);
      if (!info || info.since == null) return m;
      const activeMs = info.accumulated + Math.max(0, nowMs - info.since);
      if (activeMs === m.activeMs) return m;
      changed = true;
      return Object.freeze({ ...m, activeMs });
    });
    if (changed) members = Object.freeze(next);
  }

  let view;
  if (nowMs === snap.view.now && members === snap.view.members) {
    view = snap.view;
  } else {
    view = Object.freeze({ ...snap.view, now: nowMs, members });
  }
  snap.lastNow = nowMs;
  snap.lastView = view;
  return view;
}

// ─────────────────────────────────────────────────────────────
// 排序 / 去重
// ─────────────────────────────────────────────────────────────
function normalizeEvents(events) {
  if (!Array.isArray(events)) return [];
  const list = [];
  for (let i = 0; i < events.length; i++) {
    const raw = events[i];
    if (!raw || typeof raw !== 'object') continue;
    const id = strId(raw.id);
    const type = typeof raw.type === 'string' && raw.type ? raw.type : null;
    if (!id || !type) continue;
    list.push({
      raw,
      id,
      type,
      seq: toNumber(raw.seq),
      at: toNumber(raw.at),
      inputIndex: i,
    });
  }
  list.sort((a, b) => {
    const sa = a.seq == null ? 1 : 0;
    const sb = b.seq == null ? 1 : 0;
    if (sa !== sb) return sa - sb;
    if (a.seq != null && b.seq != null && a.seq !== b.seq) return a.seq - b.seq;
    const aa = a.at == null ? 0 : a.at;
    const ab = b.at == null ? 0 : b.at;
    if (aa !== ab) return aa - ab;
    if (a.id !== b.id) return a.id < b.id ? -1 : 1;
    return a.inputIndex - b.inputIndex;
  });
  const seen = new Set();
  const out = [];
  for (const e of list) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    e.order = out.length;
    out.push(e);
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// 状态容器
// ─────────────────────────────────────────────────────────────
function createState() {
  return {
    selfId: null,
    controllerId: null,
    delivered: false,
    members: new Map(),
    tempCounter: 0,
    internCounters: new Map(),
    files: new Map(),
    latestByKey: new Map(),
    fileOrder: [],
    messages: new Map(),
    messageOrder: [],
    readIds: new Set(),
    effects: [],
    effectIds: new Set(),
    celebratedTickets: new Set(),
    lastAt: 0,
  };
}

function addEffect(state, effect) {
  if (state.effectIds.has(effect.id)) return;
  state.effectIds.add(effect.id);
  state.effects.push(effect);
}

function parseSeat(v) {
  const n = toNumber(v);
  if (n === null || !Number.isInteger(n) || n < 0 || n > 6) return null;
  return n;
}

function seatTaken(state, seat, exceptId) {
  for (const m of state.members.values()) {
    if (m.active && m.id !== exceptId && m.seat === seat) return true;
  }
  return false;
}

function newMember(id, ev, t) {
  return {
    id,
    active: true,
    joinSeq: ev.order,
    joinAt: t,
    nameBound: null,
    nicknameBound: null,
    roleBound: null,
    seat: null,
    mentorId: null,
    forceIntern: null,
    model: null,
    internKey: null,
    internOrdinal: null,
    tempOrdinal: null,
    tasks: new Map(),
    hadTasks: false,
    recallFlag: false,
    lastTaskId: null,
    faults: new Map(),
    pendingTakeover: null,
    streak: { taskKey: null, accumulated: 0, since: null },
    state: 'idle',
    stateSig: 'idle|||',
    stateSince: t,
    agg: null,
  };
}

function applyMemberFields(state, m, p) {
  if ('name' in p) m.nameBound = pickBoundLabel(p.name);
  if ('nickname' in p) m.nicknameBound = pickBoundLabel(p.nickname);
  if ('role' in p) m.roleBound = pickBoundLabel(p.role);
  if ('model' in p) {
    const mo = typeof p.model === 'string' ? p.model.trim() : strId(p.model);
    if (mo) m.model = mo;
  }
  if ('kind' in p) {
    if (p.kind === 'intern') m.forceIntern = true;
    else if (p.kind === 'temp' || p.kind === 'staff' || p.kind === 'controller') m.forceIntern = false;
  }
  if ('seat' in p) {
    if (p.seat === null || p.seat === '') {
      m.seat = null;
    } else {
      const s = parseSeat(p.seat);
      if (s !== null && !seatTaken(state, s, m.id)) m.seat = s;
    }
  }
  if ('mentorId' in p) {
    const mid = strId(p.mentorId);
    const next = (mid && mid !== m.id) ? mid : null;
    if (next !== m.mentorId) {
      m.mentorId = next;
      m.internKey = null;
      m.internOrdinal = null;
    }
  }
}

function isInternLike(m) {
  return m.seat == null && (m.mentorId != null || m.forceIntern === true);
}

function ensureInternOrdinal(state, m) {
  const key = m.mentorId || '__unbound__';
  if (m.internKey === key && m.internOrdinal != null) return;
  const n = (state.internCounters.get(key) || 0) + 1;
  state.internCounters.set(key, n);
  m.internKey = key;
  m.internOrdinal = n;
}

function ensureTempOrdinal(state, m) {
  if (m.tempOrdinal != null) return m.tempOrdinal;
  state.tempCounter += 1;
  m.tempOrdinal = state.tempCounter;
  return m.tempOrdinal;
}

// ─────────────────────────────────────────────────────────────
// 中文身份
// ─────────────────────────────────────────────────────────────
export function displayNameOf(state, m, seen) {
  if (!m) return '未知成员';
  const visit = seen || new Set();
  if (visit.has(m.id)) return '未知成员';
  visit.add(m.id);
  if (m.seat != null) {
    return m.nameBound || m.nicknameBound || m.roleBound || SEAT_ROLES[m.seat] || '协作员';
  }
  if (isInternLike(m)) {
    ensureInternOrdinal(state, m);
    let mentorName = null;
    if (m.mentorId) {
      const mm = state.members.get(m.mentorId);
      if (mm) mentorName = displayNameOf(state, mm, visit);
      else mentorName = pickBoundLabel(m.mentorId);
    }
    const ord = chineseOrdinal(m.internOrdinal || 1);
    if (mentorName) return `${mentorName}实习生${ord}`;
    return `实习生${ord}（未绑定带教）`;
  }
  if (m.nameBound || m.nicknameBound || m.roleBound) {
    return m.nameBound || m.nicknameBound || m.roleBound;
  }
  return `协作员${chineseOrdinal(ensureTempOrdinal(state, m))}`;
}

export function displayRoleOf(m) {
  if (m.seat != null) return m.roleBound || SEAT_ROLES[m.seat] || '协作员';
  if (isInternLike(m)) return '实习生';
  return m.roleBound || '协作员';
}

function memberNameOrNull(state, id) {
  const m = state.members.get(id);
  if (!m) return null;
  return displayNameOf(state, m);
}

function activeMemberIds(state) {
  const ids = [];
  for (const m of state.members.values()) if (m.active) ids.push(m.id);
  return ids;
}

function activeMemberList(state) {
  const out = [];
  for (const m of state.members.values()) if (m.active) out.push(m);
  return out;
}

function controllerIdOf(state) {
  for (const m of state.members.values()) {
    if (m.active && m.seat === 0) return m.id;
  }
  return state.controllerId || state.selfId || null;
}

// ─────────────────────────────────────────────────────────────
// 状态聚合与有效工时
// ─────────────────────────────────────────────────────────────
function getTopFault(m) {
  for (const kind of FAULT_PRIORITY) {
    if (m.faults.has(kind)) return m.faults.get(kind);
  }
  return null;
}

function normalizeFaultKind(v) {
  const k = strId(v);
  if (!k) return null;
  const low = k.toLowerCase();
  if (low === 'quota' || low === 'balance') return 'quota';
  if (low === 'offline' || low === 'network' || low === 'disconnect') return 'offline';
  if (low === 'limited' || low === 'rate_limited' || low === 'rate-limit') return 'limited';
  if (low === 'failed' || low === 'failure' || low === 'error') return 'failed';
  return null;
}

function hasActiveTask(m) {
  for (const t of m.tasks.values()) if (t.stage !== 'done') return true;
  return false;
}

function computeAggregate(m) {
  const fault = getTopFault(m);
  let primary = null;
  for (const task of m.tasks.values()) {
    if (task.stage === 'done') continue;
    if (!primary) { primary = task; continue; }
    const pa = TASK_STAGE_PRIORITY[primary.stage] || 0;
    const ta = TASK_STAGE_PRIORITY[task.stage] || 0;
    if (ta > pa
      || (ta === pa && task.updatedSeq > primary.updatedSeq)
      || (ta === pa && task.updatedSeq === primary.updatedSeq && task.id < primary.id)) {
      primary = task;
    }
  }
  if (fault) {
    return {
      state: fault.kind,
      taskId: primary ? primary.id : null,
      task: primary ? primary.title : null,
      progress: primary ? primary.progress : null,
      reason: fault.reason || null,
      waitingFor: null,
      stageKey: fault.kind,
    };
  }
  if (primary) {
    const stage = primary.stage;
    let st;
    if (stage === 'blocked') st = 'blocked';
    else if (stage === 'working') st = 'working';
    else if (stage === 'thinking') st = 'thinking';
    else st = 'waiting';
    return {
      state: st,
      taskId: primary.id,
      task: primary.title,
      progress: primary.progress,
      reason: primary.reason || null,
      waitingFor: primary.waitingFor || null,
      stageKey: stage,
    };
  }
  if (m.recallFlag) {
    return { state: 'working', taskId: null, task: null, progress: null, reason: null, waitingFor: null, stageKey: 'manual' };
  }
  if (m.hadTasks) {
    return { state: 'resting', taskId: null, task: null, progress: null, reason: null, waitingFor: null, stageKey: 'rest' };
  }
  return { state: 'idle', taskId: null, task: null, progress: null, reason: null, waitingFor: null, stageKey: 'idle' };
}

function recompute(state, m, t) {
  const agg = computeAggregate(m);
  const working = agg.state === 'working';
  const taskKey = working ? (agg.taskId || '__manual__') : null;
  if (working) {
    if (m.streak.taskKey !== taskKey) {
      // 任务更换：当前任务的有效工时从 0 重新计。
      m.streak = { taskKey, accumulated: 0, since: t };
    } else if (m.streak.since == null) {
      m.streak.since = t;
    }
  } else if (m.streak.since != null) {
    m.streak.accumulated += Math.max(0, t - m.streak.since);
    m.streak.since = null;
  }
  const sig = `${agg.state}|${agg.taskId || ''}|${agg.stageKey}|${agg.reason || ''}|${agg.waitingFor || ''}`;
  if (sig !== m.stateSig) {
    m.state = agg.state;
    m.stateSig = sig;
    m.stateSince = t;
  }
  m.agg = agg;
}

function finalizeStreak(m, t) {
  if (m.streak.since != null) {
    m.streak.accumulated += Math.max(0, t - m.streak.since);
    m.streak.since = null;
  }
}

// ─────────────────────────────────────────────────────────────
// 事件处理：成员
// ─────────────────────────────────────────────────────────────
function onMemberJoined(state, ev, p, t, replay) {
  const mid = strId(p.memberId) || strId(ev.raw.actorId);
  if (!mid) return;
  let m = state.members.get(mid);
  if (!m) {
    m = newMember(mid, ev, t);
    state.members.set(mid, m);
  }
  m.active = true;
  applyMemberFields(state, m, p);
  if (isInternLike(m)) ensureInternOrdinal(state, m);
  else if (m.seat == null) ensureTempOrdinal(state, m); // 临时成员序号在加入时固化，之后改名/绑定不重排、不复用
  if (!replay) {
    addEffect(state, { id: `arrive:${mid}:${ev.order}`, type: 'arrive', from: null, to: mid, refId: mid, at: t });
  }
  recompute(state, m, t);
}

function onMemberLeft(state, ev, p, t, replay) {
  const mid = strId(p.memberId) || strId(ev.raw.actorId);
  const m = mid ? state.members.get(mid) : null;
  if (!m || !m.active) return;
  finalizeStreak(m, t);
  m.active = false;
  m.state = 'idle';
  m.stateSig = 'idle|||';
  m.stateSince = t;
  m.agg = computeAggregate(m);
  if (!replay) {
    addEffect(state, { id: `leave:${mid}:${ev.order}`, type: 'leave', from: null, to: mid, refId: mid, at: t });
  }
}

function onMemberRecalled(state, ev, p, t, replay) {
  const mid = strId(p.memberId) || strId(ev.raw.actorId);
  const m = mid ? state.members.get(mid) : null;
  if (!m || !m.active) return;
  let task = null;
  const want = strId(p.taskId);
  if (want && m.tasks.has(want)) task = m.tasks.get(want);
  if (!task && m.lastTaskId && m.tasks.has(m.lastTaskId)) task = m.tasks.get(m.lastTaskId);
  if (!task) {
    let best = null;
    for (const tk of m.tasks.values()) {
      if (!best || tk.updatedSeq > best.updatedSeq) best = tk;
    }
    task = best;
  }
  if (task) {
    task.stage = 'working';
    task.reason = null;
    task.waitingFor = null;
    task.updatedSeq = ev.order;
    task.updatedAt = t;
    m.lastTaskId = task.id;
    m.recallFlag = false;
    m.hadTasks = true;
  } else {
    m.recallFlag = true;
    m.hadTasks = true;
  }
  recompute(state, m, t);
  if (!replay) {
    const actor = strId(ev.raw.actorId);
    addEffect(state, {
      id: `recall:${m.id}:${ev.order}`,
      type: 'recall',
      from: actor && actor !== m.id ? actor : null,
      to: m.id,
      refId: m.id,
      at: t,
    });
  }
}

// ─────────────────────────────────────────────────────────────
// 事件处理：任务
// ─────────────────────────────────────────────────────────────
function findTask(state, ev, p) {
  const tid = strId(ev.raw.taskId) || strId(p.taskId);
  if (!tid) return null;
  const mid = strId(p.memberId) || strId(p.assigneeId);
  if (mid) {
    const m = state.members.get(mid);
    if (m && m.tasks.has(tid)) return { m, task: m.tasks.get(tid) };
  }
  const hits = [];
  for (const m of state.members.values()) {
    if (m.active && m.tasks.has(tid)) hits.push({ m, task: m.tasks.get(tid) });
  }
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) return null;
  const all = [];
  for (const m of state.members.values()) {
    if (m.tasks.has(tid)) all.push({ m, task: m.tasks.get(tid) });
  }
  return all.length === 1 ? all[0] : null;
}

function onTaskAssigned(state, ev, p, t) {
  const tid = strId(ev.raw.taskId) || strId(p.taskId);
  const mid = strId(p.assigneeId) || strId(p.memberId);
  if (!tid || !mid) return;
  const m = state.members.get(mid);
  if (!m || !m.active) return;
  for (const other of state.members.values()) {
    if (other.id !== mid && other.tasks.has(tid)) {
      other.tasks.delete(tid);
      if (other.active) recompute(state, other, t);
    }
  }
  const rawTitle = typeof p.title === 'string' ? p.title.trim()
    : (typeof p.name === 'string' ? p.name.trim() : '');
  const task = {
    id: tid,
    title: rawTitle || '未命名任务',
    stage: 'working',
    progress: clamp01(p.progress),
    reason: null,
    waitingFor: null,
    assignedSeq: ev.order,
    updatedSeq: ev.order,
    assignedAt: t,
    updatedAt: t,
  };
  m.tasks.set(tid, task);
  m.hadTasks = true;
  m.recallFlag = false;
  m.lastTaskId = tid;
  recompute(state, m, t);
}

function onTaskStage(state, ev, p, t, stage, extra) {
  const hit = findTask(state, ev, p);
  if (!hit) return;
  const { m, task } = hit;
  task.stage = stage;
  if (extra) {
    if ('reason' in extra) task.reason = extra.reason;
    if ('waitingFor' in extra) task.waitingFor = extra.waitingFor;
  }
  task.updatedSeq = ev.order;
  task.updatedAt = t;
  recompute(state, m, t);
}

function onTaskCompleted(state, ev, p, t) {
  const hit = findTask(state, ev, p);
  if (!hit) return;
  const { m, task } = hit;
  task.stage = 'done';
  task.reason = null;
  task.waitingFor = null;
  task.updatedSeq = ev.order;
  task.updatedAt = t;
  m.lastTaskId = task.id;
  if (!hasActiveTask(m)) m.recallFlag = false;
  recompute(state, m, t);
}

// ─────────────────────────────────────────────────────────────
// 事件处理：故障与接任
// ─────────────────────────────────────────────────────────────
function faultTarget(state, ev, p) {
  const mid = strId(p.memberId) || strId(ev.raw.actorId);
  const m = mid ? state.members.get(mid) : null;
  return m && m.active ? m : null;
}

function onFault(state, ev, p, t, kind) {
  const m = faultTarget(state, ev, p);
  if (!m) return;
  const reason = typeof p.reason === 'string' && p.reason.trim() ? p.reason.trim() : null;
  m.faults.set(kind, { kind, at: t, reason });
  m.pendingTakeover = null;
  recompute(state, m, t);
}

function onFaultRecovered(state, ev, p, t) {
  const m = faultTarget(state, ev, p);
  if (!m) return;
  let touched = false;
  if ('kind' in p && p.kind != null) {
    const kind = normalizeFaultKind(p.kind);
    // 明确余额不足只能由 takeover.succeeded 清除。
    if (kind && (kind !== 'quota' || p.evidenced === true) && m.faults.delete(kind)) touched = true;
  } else {
    for (const kind of ['offline', 'limited', 'failed']) {
      if (m.faults.delete(kind)) touched = true;
    }
  }
  if (touched) recompute(state, m, t);
}

function onTakeoverSucceeded(state, ev, p, t, replay) {
  const m = faultTarget(state, ev, p);
  if (!m) return;
  m.pendingTakeover = null;
  const model = strId(p.model);
  if (model) m.model = model;
  const fault = getTopFault(m);
  if (fault && fault.kind === 'quota' && p.resumed !== false && hasActiveTask(m)) {
    m.faults.delete('quota');
    recompute(state, m, t);
    if (!replay) {
      addEffect(state, {
        id: `revive:${m.id}:${ev.order}`,
        type: 'revive',
        from: m.id,
        to: m.id,
        refId: m.id,
        at: t,
      });
    }
  } else {
    recompute(state, m, t);
  }
}

// ─────────────────────────────────────────────────────────────
// 事件处理：消息
// ─────────────────────────────────────────────────────────────
function statusOfMessage(msg) {
  if (msg.kind === 'system') return 'delivered';
  if (!msg.to.length) return 'delivered';
  if (msg.delivered.size >= msg.to.length) return 'delivered';
  if (msg.delivered.size > 0) return 'partial';
  if (msg.failed.size > 0) return 'failed';
  return 'sending';
}

function onNotice(state, ev, p, t, forcedId) {
  const id = forcedId || strId(p.messageId) || ev.id;
  if (state.messages.has(id)) return;
  const text = typeof p.text === 'string' ? p.text.replace(/\r\n?/g, '\n').trim() : '';
  if (!text) return;
  state.messages.set(id, {
    id, from: null, to: [], delivered: new Set(), failed: new Set(),
    at: t, summary: text, bubble: '', text, replyTo: null, fileId: null,
    kind: 'system', seq: ev.order,
  });
  state.messageOrder.push(id);
}

function onMessageSent(state, ev, p, t) {
  const mid = strId(p.messageId) || ev.id;
  if (!mid || state.messages.has(mid)) return;
  const kind = MESSAGE_KINDS.includes(p.kind) ? p.kind : 'chat';
  const rawText = typeof p.text === 'string' ? p.text : (p.text == null ? '' : String(p.text));
  const text = rawText.replace(/\r\n?/g, '\n').trim();
  if (kind === 'system') {
    onNotice(state, ev, { ...p, text, messageId: mid }, t, null);
    return;
  }
  if (!text) return;
  const senderId = strId(ev.raw.actorId) || strId(p.from);
  let targets = idList(p.to);
  if ((targets.length === 0 && p.exactTargets !== true) || targets.includes('*')) {
    targets = activeMemberIds(state).filter((x) => x !== senderId);
  } else {
    targets = targets.filter((x) => x !== senderId);
  }
  const delivered = new Set();
  for (const id of idList(p.deliveredTo)) if (targets.includes(id)) delivered.add(id);
  const failed = new Set();
  for (const id of idList(p.failedTo)) if (targets.includes(id) && !delivered.has(id)) failed.add(id);

  const targetNames = [];
  for (const id of targets) {
    const nm = memberNameOrNull(state, id);
    if (nm) targetNames.push(nm);
  }
  const sum = summarizeMessage(text, targetNames, { summary: p.summary, bubble: p.bubble });
  state.messages.set(mid, {
    id: mid,
    from: senderId || null,
    to: targets,
    delivered,
    failed,
    at: t,
    summary: sum.summary,
    bubble: sum.bubble,
    text,
    replyTo: strId(p.replyTo),
    fileId: strId(p.fileId),
    kind,
    seq: ev.order,
  });
  state.messageOrder.push(mid);
}

function onMessageDelivered(state, ev, p, t, replay) {
  const mid = strId(p.messageId) || strId(ev.raw.messageId);
  const msg = mid ? state.messages.get(mid) : null;
  if (!msg) return;
  let rids = [];
  if (p.recipientId != null) rids = idList(p.recipientId);
  else rids = idList(p.to);
  if (!rids.length) {
    const actor = strId(ev.raw.actorId);
    if (actor && msg.to.includes(actor)) rids = [actor];
  }
  for (const rid of rids) {
    if (!msg.to.includes(rid)) continue;
    if (msg.delivered.has(rid)) continue;
    msg.delivered.add(rid);
    msg.failed.delete(rid);
    if (!replay && msg.from !== rid) {
      addEffect(state, {
        id: `bubble:${msg.id}:${rid}`,
        type: 'bubble',
        from: msg.from || null,
        to: rid,
        refId: msg.id,
        at: t,
      });
    }
  }
}

function onMessageFailed(state, ev, p) {
  const mid = strId(p.messageId) || strId(ev.raw.messageId);
  const msg = mid ? state.messages.get(mid) : null;
  if (!msg) return;
  const rids = idList(p.to != null ? p.to : p.recipientId);
  if (!rids.length) {
    const actor = strId(ev.raw.actorId);
    if (actor && msg.to.includes(actor)) rids.push(actor);
  }
  for (const rid of rids) {
    if (!msg.to.includes(rid)) continue;
    if (msg.delivered.has(rid)) continue;
    msg.failed.add(rid);
  }
}

function onMessagesRead(state, ev, p) {
  const reader = strId(ev.raw.actorId) || strId(p.readerId);
  if (!state.selfId || reader !== state.selfId) return;
  if (p.all === true) {
    for (const id of state.messageOrder) state.readIds.add(id);
    return;
  }
  for (const id of idList(p.messageIds)) state.readIds.add(id);
  const upTo = toNumber(p.upToAt);
  if (upTo !== null) {
    for (const id of state.messageOrder) {
      const msg = state.messages.get(id);
      if (msg && msg.at <= upTo) state.readIds.add(id);
    }
  }
}

// ─────────────────────────────────────────────────────────────
// 事件处理：文件与审稿
// ─────────────────────────────────────────────────────────────
function fileKey(taskId, name) {
  return taskId + '\u0000' + name;
}

function fileIsLatest(state, file) {
  return state.latestByKey.get(fileKey(file.taskId, file.name)) === file.id;
}

function reviewerActorOk(file, actor) {
  const a = strId(actor);
  if (!a) return false;
  if (file.reviewerId == null) { file.reviewerId = a; return true; }
  return file.reviewerId === a;
}

function updateAuthorTaskForReview(state, file, ev, t, kind) {
  const am = file.authorId ? state.members.get(file.authorId) : null;
  const task = am ? am.tasks.get(file.taskId) : null;
  if (!am || !task) return;
  if (kind === 'received') {
    task.stage = 'waiting';
    task.reason = `《${file.name}》v${file.version}已收件，审核中`;
    task.waitingFor = file.reviewerId;
  } else if (kind === 'reviewing') {
    task.stage = 'waiting';
    task.reason = `《${file.name}》v${file.version}审核中`;
    task.waitingFor = file.reviewerId;
  } else if (kind === 'returned') {
    task.stage = 'working';
    task.reason = null;
    task.waitingFor = null;
  } else if (kind === 'approved') {
    task.stage = 'waiting';
    task.reason = `《${file.name}》v${file.version}已通过审核，等待主控验收`;
    task.waitingFor = controllerIdOf(state);
  } else if (kind === 'accepted') {
    task.stage = 'waiting';
    task.reason = `《${file.name}》v${file.version}已验收，等待最终交付`;
    task.waitingFor = controllerIdOf(state);
  }
  task.updatedSeq = ev.order;
  task.updatedAt = t;
  recompute(state, am, t);
}

function onFileSubmitted(state, ev, p, t, replay) {
  const fileId = strId(p.fileId);
  const taskId = strId(ev.raw.taskId) || strId(p.taskId);
  if (!fileId || !taskId || state.files.has(fileId)) return;
  const authorId = strId(ev.raw.actorId) || strId(p.authorId);
  const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : '未命名文件';
  const version = p.version != null && String(p.version).trim() ? String(p.version).trim() : '1';
  const reviewerId = strId(p.reviewerId);
  const key = fileKey(taskId, name);
  const prevId = state.latestByKey.get(key);
  if (prevId) {
    const prev = state.files.get(prevId);
    if (prev) prev.superseded = true;
  }
  const file = {
    id: fileId,
    taskId,
    name,
    version,
    authorId: authorId || null,
    reviewerId,
    state: 'submitted',
    reason: null,
    at: t,
    submitSeq: ev.order,
    superseded: false,
  };
  state.files.set(fileId, file);
  state.latestByKey.set(key, fileId);
  state.fileOrder.push(fileId);

  if (!replay) {
    addEffect(state, {
      id: `submit:${fileId}`, type: 'submit', from: file.authorId, to: reviewerId, refId: fileId, at: t,
    });
  }
  const am = file.authorId ? state.members.get(file.authorId) : null;
  const task = am ? am.tasks.get(taskId) : null;
  if (am && task) {
    task.stage = 'waiting';
    task.reason = `已提交《${name}》v${version}，等待审稿人审阅`;
    task.waitingFor = reviewerId;
    task.updatedSeq = ev.order;
    task.updatedAt = t;
    recompute(state, am, t);
  }
}

function currentLatestFile(state, p) {
  const fileId = strId(p.fileId);
  const file = fileId ? state.files.get(fileId) : null;
  if (!file) return null;
  if (!fileIsLatest(state, file)) return null;
  return file;
}

function onFileReceived(state, ev, p, t, replay) {
  const file = currentLatestFile(state, p);
  if (!file || file.state !== 'submitted') return;
  const actor = strId(ev.raw.actorId);
  if (!reviewerActorOk(file, actor)) return;
  file.state = 'received';
  file.reason = null;
  file.at = t;
  if (!replay) {
    addEffect(state, {
      id: `receive:${file.id}`, type: 'receive', from: actor, to: file.authorId, refId: file.id, at: t,
    });
  }
  updateAuthorTaskForReview(state, file, ev, t, 'received');
}

function onFileReviewStarted(state, ev, p, t, replay) {
  const file = currentLatestFile(state, p);
  if (!file) return;
  if (file.state !== 'received' && file.state !== 'submitted') return;
  const actor = strId(ev.raw.actorId);
  if (!reviewerActorOk(file, actor)) return;
  file.state = 'reviewing';
  file.reason = null;
  file.at = t;
  if (!replay) {
    addEffect(state, {
      id: `review:${file.id}`, type: 'review', from: actor, to: file.authorId, refId: file.id, at: t,
    });
  }
  updateAuthorTaskForReview(state, file, ev, t, 'reviewing');
}

function onFileReturned(state, ev, p, t, replay) {
  const file = currentLatestFile(state, p);
  if (!file) return;
  if (file.state !== 'received' && file.state !== 'reviewing') return;
  const actor = strId(ev.raw.actorId);
  if (!reviewerActorOk(file, actor)) return;
  const reason = typeof p.reason === 'string' && p.reason.trim() ? p.reason.trim() : null;
  file.state = 'returned';
  file.reason = reason;
  file.at = t;
  if (!replay) {
    addEffect(state, {
      id: `return:${file.id}`, type: 'return', from: actor, to: file.authorId, refId: file.id, at: t,
    });
  }
  updateAuthorTaskForReview(state, file, ev, t, 'returned');
}

function onFileApproved(state, ev, p, t, replay) {
  const file = currentLatestFile(state, p);
  if (!file) return;
  if (file.state !== 'received' && file.state !== 'reviewing') return;
  const actor = strId(ev.raw.actorId);
  if (!reviewerActorOk(file, actor)) return;
  const reason = typeof p.reason === 'string' && p.reason.trim() ? p.reason.trim() : null;
  file.state = 'approved';
  file.reason = reason;
  file.at = t;
  if (!replay) {
    addEffect(state, {
      id: `stamp:${file.id}`, type: 'stamp', from: actor, to: file.authorId, refId: file.id, at: t,
    });
  }
  updateAuthorTaskForReview(state, file, ev, t, 'approved');
}

function onFileAccepted(state, ev, p, t) {
  const file = currentLatestFile(state, p);
  if (!file || file.state !== 'approved') return;
  const cid = controllerIdOf(state);
  const actor = strId(ev.raw.actorId);
  if (!cid || actor !== cid) return;
  file.state = 'accepted';
  file.reason = null;
  file.at = t;
  updateAuthorTaskForReview(state, file, ev, t, 'accepted');
}

function onTicketDelivered(state, ev, p, t, replay) {
  const taskId = strId(ev.raw.taskId);
  if (!taskId) return;
  const cid = controllerIdOf(state);
  const actor = strId(ev.raw.actorId);
  if (!cid || actor !== cid) return;
  const only = Array.isArray(p.fileIds) ? new Set(idList(p.fileIds)) : null;
  const candidates = [];
  for (const fid of state.fileOrder) {
    const f = state.files.get(fid);
    if (f.taskId !== taskId) continue;
    if (!fileIsLatest(state, f)) continue;
    if (f.state !== 'accepted') continue;
    if (only && !only.has(f.id)) continue;
    candidates.push(f);
  }
  if (!candidates.length) return;
  for (const f of candidates) {
    f.state = 'delivered';
    f.reason = null;
    f.at = t;
  }
  for (const m of state.members.values()) {
    if (!m.active) continue;
    const task = m.tasks.get(taskId);
    if (task && task.stage !== 'done') {
      task.stage = 'done';
      task.reason = null;
      task.waitingFor = null;
      task.updatedSeq = ev.order;
      task.updatedAt = t;
      m.lastTaskId = taskId;
      if (!hasActiveTask(m)) m.recallFlag = false;
      recompute(state, m, t);
    }
  }
  if (!state.celebratedTickets.has(taskId)) {
    state.celebratedTickets.add(taskId);
    if (!replay) {
      addEffect(state, {
        id: `celebrate:${taskId}`, type: 'celebrate', from: actor, to: null, refId: taskId, at: t,
      });
      for (const m of state.members.values()) {
        if (!m.active) continue;
        if (state.selfId && m.id === state.selfId) continue;
        addEffect(state, {
          id: `leave:${m.id}:${taskId}`, type: 'leave', from: null, to: m.id, refId: m.id, at: t,
        });
      }
    }
  }
}

// ─────────────────────────────────────────────────────────────
// 主分发
// ─────────────────────────────────────────────────────────────
function applyEvent(state, ev) {
  const raw = ev.raw;
  const p = (raw.payload && typeof raw.payload === 'object' && !Array.isArray(raw.payload)) ? raw.payload : {};
  const t = ev.at != null ? ev.at : state.lastAt;
  if (t > state.lastAt) state.lastAt = t;
  const replay = raw.replay === true;

  switch (ev.type) {
    case 'session.bound': {
      const sid = strId(p.selfId);
      if (sid) state.selfId = sid;
      if ('controllerId' in p) state.controllerId = strId(p.controllerId);
      if (typeof p.delivered === 'boolean') state.delivered = p.delivered;
      break;
    }
    case 'capability.delivery': {
      if (typeof p.enabled === 'boolean') state.delivered = p.enabled;
      else if (typeof p.delivered === 'boolean') state.delivered = p.delivered;
      break;
    }
    case 'member.joined': onMemberJoined(state, ev, p, t, replay); break;
    case 'member.updated': {
      const mid = strId(p.memberId) || strId(raw.actorId);
      const m = mid ? state.members.get(mid) : null;
      if (m) applyMemberFields(state, m, p);
      break;
    }
    case 'member.left': onMemberLeft(state, ev, p, t, replay); break;
    case 'member.model_changed': {
      const mid = strId(p.memberId) || strId(raw.actorId);
      const m = mid ? state.members.get(mid) : null;
      const model = typeof p.model === 'string' ? p.model.trim() : strId(p.model);
      if (m && model) m.model = model;
      break;
    }
    case 'member.recalled': onMemberRecalled(state, ev, p, t, replay); break;

    case 'task.assigned': onTaskAssigned(state, ev, p, t); break;
    case 'task.started':
    case 'task.resumed': onTaskStage(state, ev, p, t, 'working', { reason: null, waitingFor: null }); break;
    case 'task.thinking': onTaskStage(state, ev, p, t, 'thinking', {}); break;
    case 'task.waiting':
      onTaskStage(state, ev, p, t, 'waiting', {
        reason: typeof p.reason === 'string' && p.reason.trim() ? p.reason.trim() : null,
        waitingFor: strId(p.waitingFor),
      });
      break;
    case 'task.blocked':
      onTaskStage(state, ev, p, t, 'blocked', {
        reason: typeof p.reason === 'string' && p.reason.trim() ? p.reason.trim() : null,
        waitingFor: strId(p.waitingFor),
      });
      break;
    case 'task.paused':
      onTaskStage(state, ev, p, t, 'paused', {
        reason: typeof p.reason === 'string' && p.reason.trim() ? p.reason.trim() : '已暂停',
        waitingFor: null,
      });
      break;
    case 'task.progress': {
      const hit = findTask(state, ev, p);
      if (!hit) break;
      if ('value' in p) {
        if (p.value === null) {
          hit.task.progress = null;
          hit.task.updatedAt = t;
          recompute(state, hit.m, t);
        } else {
          const next = clamp01(p.value);
          if (next !== null) { // 非数字忽略，不覆盖已有可信进度
            hit.task.progress = next;
            hit.task.updatedAt = t;
            recompute(state, hit.m, t);
          }
        }
      }
      break;
    }
    case 'task.completed': onTaskCompleted(state, ev, p, t); break;

    case 'fault.quota': onFault(state, ev, p, t, 'quota'); break;
    case 'fault.rate_limited': onFault(state, ev, p, t, 'limited'); break;
    case 'fault.network': onFault(state, ev, p, t, 'offline'); break;
    case 'fault.failed': onFault(state, ev, p, t, 'failed'); break;
    case 'fault.recovered': onFaultRecovered(state, ev, p, t); break;
    case 'takeover.requested': {
      const m = faultTarget(state, ev, p);
      if (m) m.pendingTakeover = { model: strId(p.model), at: t };
      break;
    }
    case 'takeover.failed': {
      const m = faultTarget(state, ev, p);
      if (m) m.pendingTakeover = null;
      break;
    }
    case 'takeover.succeeded': onTakeoverSucceeded(state, ev, p, t, replay); break;

    case 'message.sent': onMessageSent(state, ev, p, t); break;
    case 'message.delivered': onMessageDelivered(state, ev, p, t, replay); break;
    case 'message.failed': onMessageFailed(state, ev, p); break;
    case 'messages.read': onMessagesRead(state, ev, p); break;
    case 'notice.posted': onNotice(state, ev, p, t, null); break;

    case 'file.submitted': onFileSubmitted(state, ev, p, t, replay); break;
    case 'file.received': onFileReceived(state, ev, p, t, replay); break;
    case 'file.review_started': onFileReviewStarted(state, ev, p, t, replay); break;
    case 'file.returned': onFileReturned(state, ev, p, t, replay); break;
    case 'file.approved': onFileApproved(state, ev, p, t, replay); break;
    case 'file.accepted': onFileAccepted(state, ev, p, t); break;
    case 'ticket.delivered': onTicketDelivered(state, ev, p, t, replay); break;

    default:
      // 未知事件类型：安全忽略，不抛错、不产生状态。
      break;
  }
}

// ─────────────────────────────────────────────────────────────
// 视图构建
// ─────────────────────────────────────────────────────────────
function buildMemberView(state, m, anchor) {
  const agg = m.agg || computeAggregate(m);
  const name = displayNameOf(state, m);
  const role = displayRoleOf(m);
  const workingSince = m.streak.since;
  const accumulated = m.streak.accumulated;
  const activeMs = accumulated + (workingSince != null ? Math.max(0, anchor - workingSince) : 0);
  const restingLike = agg.state === 'resting' || agg.state === 'idle';
  let progress = null;
  if (!restingLike && typeof agg.progress === 'number' && Number.isFinite(agg.progress)) {
    progress = Math.min(1, Math.max(0, agg.progress));
  }
  return {
    id: m.id,
    name,
    role,
    seat: m.seat == null ? null : m.seat,
    mentorId: m.mentorId == null ? null : m.mentorId,
    state: agg.state,
    activeMs,
    progress,
    task: restingLike ? null : (agg.task == null ? null : agg.task),
    reason: agg.reason == null ? null : agg.reason,
    waitingFor: agg.waitingFor == null ? null : agg.waitingFor,
    since: m.stateSince,
  };
}

function buildMessageView(state, msg) {
  const unread = msg.kind !== 'system' && !!state.selfId && msg.from !== state.selfId && !state.readIds.has(msg.id);
  return {
    id: msg.id,
    from: msg.from == null ? null : msg.from,
    to: msg.to.slice(),
    at: msg.at,
    summary: msg.summary,
    bubble: msg.bubble,
    text: msg.text,
    status: statusOfMessage(msg),
    replyTo: msg.replyTo == null ? null : msg.replyTo,
    fileId: msg.fileId == null ? null : msg.fileId,
    kind: msg.kind,
    unread,
  };
}

function buildFileView(file) {
  return {
    id: file.id,
    taskId: file.taskId,
    name: file.name,
    version: file.version,
    authorId: file.authorId == null ? null : file.authorId,
    reviewerId: file.reviewerId == null ? null : file.reviewerId,
    state: file.state,
    reason: file.reason == null ? null : file.reason,
    at: file.at,
  };
}

function buildSnapshot(rawEvents) {
  const evs = normalizeEvents(rawEvents);
  const state = createState();
  for (const ev of evs) applyEvent(state, ev);
  const anchor = state.lastAt;

  // 成员按「固定席位升序 → 其余按加入序号」输出。
  const entries = [];
  for (const m of state.members.values()) {
    if (!m.active) continue;
    entries.push({ m, view: buildMemberView(state, m, anchor) });
  }
  entries.sort((a, b) => {
    const fa = a.view.seat != null ? 0 : 1;
    const fb = b.view.seat != null ? 0 : 1;
    if (fa !== fb) return fa - fb;
    if (fa === 0 && a.view.seat !== b.view.seat) return a.view.seat - b.view.seat;
    if (a.m.joinSeq !== b.m.joinSeq) return a.m.joinSeq - b.m.joinSeq;
    return a.view.id < b.view.id ? -1 : a.view.id > b.view.id ? 1 : 0;
  });
  const members = entries.map((e) => e.view);

  const activeInfo = new Map();
  for (const m of state.members.values()) {
    if (!m.active) continue;
    activeInfo.set(m.id, { accumulated: m.streak.accumulated, since: m.streak.since });
  }

  const messages = state.messageOrder.map((id) => buildMessageView(state, state.messages.get(id)));
  const files = state.fileOrder.map((id) => buildFileView(state.files.get(id)));
  const effects = state.effects.slice();
  let unread = 0;
  for (const msg of messages) if (msg.unread) unread += 1;

  const view = deepFreeze({
    now: anchor,
    selfId: state.selfId == null ? null : state.selfId,
    delivered: state.delivered === true,
    unread,
    members,
    messages,
    files,
    effects,
  });

  return { view, activeInfo, anchor, lastNow: null, lastView: null };
}

// 供测试与诊断使用：返回当前缓存中的快照数量（非业务 API）。
export function _cacheSize() {
  return SNAPSHOT_CACHE.size;
}
