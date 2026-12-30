// B3: skill discovery and experience lifecycle over the public contract only.

import { createHash, randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{1,127}$/;
const META = 'b3meta:';
const RESERVED = ['group', 'task', 'assistant', 'confirmed', 'supersedes'];

export const EVENT_TYPES = Object.freeze({
  load: 'skill.loaded',
  loadRequested: 'skill.load.requested',
  loadFailed: 'skill.load.failed',
  delivered: 'experience.delivered',
  adopted: 'experience.adopted',
  accepted: 'experience.accepted',
});
export const EVALUATION_DIMENSIONS = Object.freeze(['delivered', 'adopted', 'accepted']);
export const UNKNOWN = 'unknown';

const clone = (value) => JSON.parse(JSON.stringify(value));
const fail = (code, message) => Object.assign(new Error(message), { code });
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const idOf = (value, label) => {
  if (typeof value !== 'string' || !ID_RE.test(value)) throw fail('EINVAL', `${label}: invalid id`);
  return value;
};
const textOf = (value, label, max = 8000) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw fail('EINVAL', `${label}: expected 1..${max} characters`);
  return value.trim();
};
const optionalId = (value, label) => (value === undefined || value === null ? null : idOf(value, label));
const encode = (value) => encodeURIComponent(value);
const meta = (key, value) => `${META}${key}:${encode(value)}`;
const decodeMeta = (tag, key) => {
  const prefix = `${META}${key}:`;
  if (typeof tag !== 'string' || !tag.startsWith(prefix)) return null;
  try { return decodeURIComponent(tag.slice(prefix.length)); } catch { return null; }
};
const cleanTags = (value, label = 'experience.tags') => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((tag) => typeof tag !== 'string' || !tag.trim() || tag.length > 500)) {
    throw fail('EINVAL', `${label}: expected non-empty strings`);
  }
  return [...new Set(value.map((tag) => tag.trim()).filter((tag) => !tag.startsWith(META)))];
};
const metaOf = (record) => {
  const out = { groupId: null, taskId: null, assistantId: null, confirmedBy: null, supersedes: null };
  for (const tag of record.tags ?? []) {
    if (decodeMeta(tag, 'group')) out.groupId = decodeMeta(tag, 'group');
    if (decodeMeta(tag, 'task')) out.taskId = decodeMeta(tag, 'task');
    if (decodeMeta(tag, 'assistant')) out.assistantId = decodeMeta(tag, 'assistant');
    if (decodeMeta(tag, 'confirmed')) out.confirmedBy = decodeMeta(tag, 'confirmed');
    if (decodeMeta(tag, 'supersedes')) out.supersedes = decodeMeta(tag, 'supersedes');
  }
  return out;
};
const publicRecord = (record) => ({ ...clone(record), tags: (record.tags ?? []).filter((tag) => !tag.startsWith(META)) });
const pinnedOf = (record) => (record.tags ?? []).includes('pinned');
const normText = (value) => value.replace(/\s+/g, ' ').trim();
const findOne = (snapshot, collection, id) => snapshot[collection].find((item) => item.id === id) ?? null;
const callIdOf = (value, label = 'callId') => {
  const raw = value?.callId ?? value?.invocationId ?? value?.requestId ?? null;
  if (raw === null) return null;
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 200) throw fail('EINVAL', `${label}: expected 1..200 characters`);
  return raw;
};
const eventCallId = (event) => event?.data?.callId ?? event?.data?.invocationId ?? event?.data?.requestId ?? null;
const outcomeOf = (event) => {
  const value = event?.data?.outcome;
  // 缺失或 null 的评价不算成功：未评价即未知。
  if (value === undefined || value === null) return UNKNOWN;
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value !== 'string') return UNKNOWN;
  const word = value.trim().toLowerCase();
  // 明确通用词不分维度。
  if (['yes', 'true', 'ok', 'success'].includes(word)) return 'yes';
  if (['no', 'false', 'rejected', 'failed', 'failure'].includes(word)) return 'no';
  // 专用结果词只属于它自己的事件类型：跨维度借用一词不算正证。
  const dedicated = {
    [EVENT_TYPES.load]: 'loaded',
    [EVENT_TYPES.loadFailed]: 'failed',
    [EVENT_TYPES.delivered]: 'delivered',
    [EVENT_TYPES.adopted]: 'adopted',
    [EVENT_TYPES.accepted]: 'accepted',
  }[event?.type];
  if (dedicated && word === dedicated) return dedicated === 'failed' ? 'no' : 'yes';
  return UNKNOWN;
};

const ID_LIST = (rows) => Array.isArray(rows) ? [...new Set(rows.filter((id) => typeof id === 'string' && ID_RE.test(id)))] : [];
const METHOD_KEYS = ['signals', 'practice', 'verification', 'exception'];
const TRUSTED_METHOD_LIMIT = 200;
const safeMethod = (method) => {
  if (!isObject(method) || Object.keys(method).length !== METHOD_KEYS.length) throw fail('EINVAL', 'structured method required');
  const result = Object.fromEntries(METHOD_KEYS.map((key) => [key, textOf(method[key], key, 125)]));
  const joined = METHOD_KEYS.map((key) => result[key]).join('\n');
  // Supplement, never replace, a trusted de-identification review.
  if (/[\\/@]|(?:https?:|token|api[-_ ]?key|secret|password)|(?:\d[\s-]*){7,}/iu.test(joined)) {
    throw fail('ESENSITIVE', 'method contains a path, address, credential marker or identifier');
  }
  return result;
};
const digest = (value) => createHash('sha256').update(String(value)).digest('hex');
const isStableEmployee = (id) => /^dsh-default-(?:0[0-6]|08)$/.test(id);

export function createCapabilityCatalog({ listSkills, listTools } = {}) {
  const read = (callback, scope) => {
    try {
      const rows = typeof callback === 'function' ? callback(Object.freeze({ ...scope })) : null;
      if (rows && typeof rows.then === 'function') { Promise.resolve(rows).catch(() => {}); return null; }
      return Array.isArray(rows) ? rows : null;
    } catch { return null; }
  };
  return Object.freeze({
    list: (scope) => read(listSkills, scope),
    listTools: (scope) => read(listTools, scope),
  });
}

// One bounded, atomically updated index per trusted Profile. No migration or read of other group stores.
export function createEmployeeMethodIndex({ root, profileId } = {}) {
  if (typeof root !== 'string' || !isAbsolute(root)) throw fail('EINVAL', 'profile index root must be absolute');
  const key = idOf(profileId, 'profileId');
  const dir = join(root, 'workgroup-employee-methods', digest(key));
  const filename = join(dir, 'methods-v1.json');
  const lock = join(dir, '.write-lock');
  const read = () => {
    try {
      const s = lstatSync(filename);
      if (!s.isFile() || s.isSymbolicLink() || s.size > 500_000) throw fail('ESTATE', 'invalid method index file');
      const data = JSON.parse(readFileSync(filename, 'utf8'));
      if (data?.version !== 1 || !Array.isArray(data.rows) || data.rows.length > TRUSTED_METHOD_LIMIT) throw fail('ESTATE', 'invalid method index');
      return data.rows;
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  };
  const update = (change) => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { mkdirSync(lock, { mode: 0o700 }); }
    catch (error) { if (error.code === 'EEXIST') throw fail('EBUSY', 'profile method index is busy'); throw error; }
    let tmp = null;
    try {
      const rows = read();
      const changed = change(rows);
      if (!changed.dirty) return changed.result;
      tmp = join(dir, randomUUID() + '.tmp');
      const fd = openSync(tmp, 'wx', 0o600);
      try {
        const body=JSON.stringify({ version: 1, rows });
        if(Buffer.byteLength(body)>500_000)throw fail('ECAPACITY','method index full');
        writeFileSync(fd, body); fsyncSync(fd);
      }
      finally { closeSync(fd); }
      renameSync(tmp, filename);
      tmp = null;
      return changed.result;
    } finally {
      if (tmp !== null) rmSync(tmp, { force: true });
      rmdirSync(lock);
    }
  };
  const tokens = (s) => String(s ?? '').normalize('NFKC').toLowerCase().split(/[\s,，、；;、/]+/u).filter(Boolean);
  return Object.freeze({
    list(employeeId, query) {
      if (!isStableEmployee(employeeId) || !String(query ?? '').trim()) return [];
      const hay = String(query).normalize('NFKC').toLowerCase();
      return read().filter((row) => row.employeeId === employeeId && row.status === 'active')
        .map((row) => ({ row, score: tokens(row.method.signals).filter((token) => hay.includes(token)).length }))
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score || (b.row.sources?.length??1)-(a.row.sources?.length??1) || b.row.updatedAt - a.row.updatedAt || a.row.id.localeCompare(b.row.id))
        .slice(0, 3).map(({ row }) => ({ id: row.id, method: clone(row.method), verifiedTasks: row.sources?.length??1 }));
    },
    publishVerified({ employeeId, method, groupId, experienceId, eventId }) {
      if (!isStableEmployee(employeeId)) throw fail('EIDENTITY', 'employee lacks stable profile identity');
      const verified = safeMethod(method);
      const id = 'method-' + digest(JSON.stringify([employeeId, ...METHOD_KEYS.map((k) => verified[k].normalize('NFKC').replace(/\s+/gu, ' '))])).slice(0, 32);
      const origin = digest(JSON.stringify([idOf(groupId, 'groupId'), idOf(experienceId, 'experienceId'), idOf(eventId, 'eventId')]));
      const source = digest(JSON.stringify([groupId, experienceId]));
      return update((rows) => {
        const old = rows.find((row) => row.id === id && row.employeeId === employeeId);
        if (old) {
          if (old.status !== 'active') throw fail('EINACTIVE', 'revoked method cannot be automatically reinstated');
          const sources=old.sources??[old.source];
          if(sources.includes(source))return { dirty:false,result:{ok:true,id,deduped:true,verifiedTasks:sources.length} };
          if(sources.length>=64)throw fail('ECAPACITY','method evidence full');
          old.sources=[...sources,source]; old.updatedAt=Date.now();
          return { dirty:true,result:{ok:true,id,deduped:true,verifiedTasks:old.sources.length} };
        }
        if (rows.length >= TRUSTED_METHOD_LIMIT) throw fail('ECAPACITY', 'profile method index limit reached');
        rows.push({ id, employeeId, method: verified, origin, source, status: 'active', updatedAt: Date.now() });
        return { dirty: true, result: { ok: true, id, deduped: false, verifiedTasks:1 } };
      });
    },
    revokeOriginVerified(employeeId, groupId, experienceId) {
      if (!isStableEmployee(employeeId) || !groupId || !experienceId || !lstatSync(dir, { throwIfNoEntry: false })) return { ok: true, affected: 0 };
      const source = digest(JSON.stringify([groupId, experienceId]));
      return update((rows) => {
        let affected = 0;
        for (const row of rows) {
          if (row.employeeId !== employeeId || row.status !== 'active') continue;
          const sources=row.sources??[row.source];
          if(!sources.includes(source))continue;
          row.sources=sources.filter(s=>s!==source); affected++;
          if(!row.sources.length){row.status='revoked';delete row.method;}
        }
        return { dirty: affected > 0, result: { ok: true, affected } };
      });
    },
    revokeVerified(employeeId, id) {
      return update((rows) => {
        const old = rows.find((row) => row.id === id && row.employeeId === employeeId);
        if (!old) return { dirty: false, result: { ok: false, code: 'ENOENT' } };
        if (old.status !== 'active') return { dirty: false, result: { ok: true, deduped: true } };
        old.status = 'revoked';
        old.updatedAt = Date.now();
        delete old.method;
        return { dirty: true, result: { ok: true, deduped: false } };
      });
    },
  });
}


// General tool-result success means the invocation finished; it does not establish
// adoption or work acceptance. Reads only the normalized evidence fields, no output bodies.
export function capabilityReceipts(events, { sessionId, taskId } = {}) {
  if (!sessionId || !taskId || !Array.isArray(events)) return [];
  const calls = new Map();
  const results = new Map();
  for (const event of events) {
    const data = event?.data;
    if (event?.sessionId !== sessionId || data?.taskId !== taskId) continue;
    if (event.type === 'tool/call') {
      const callId = data.callId;
      const tool = data.name;
      if (typeof callId !== 'string' || !callId.trim() || typeof tool !== 'string' || !ID_RE.test(tool)) continue;
      if (calls.has(callId)) { calls.set(callId, null); continue; }
      calls.set(callId, { callId, tool, skillId: tool === 'skill' && typeof data.skillId === 'string' && ID_RE.test(data.skillId) ? data.skillId : null });
    } else if (event.type === 'tool/result') {
      const callId = data.message?.toolCallId ?? data.callId;
      if (typeof callId !== 'string' || !calls.get(callId)) continue;
      const outcome = data.error || data.message?.isError === true || data.ok === false ? 'failed'
        : data.ok === true || data.message?.isError === false ? 'used' : null;
      if (!outcome) continue;
      if (results.has(callId) && results.get(callId) !== outcome) results.set(callId, null);
      else results.set(callId, outcome);
    }
  }
  return [...calls.values()].filter(Boolean).map((call) => ({ ...call, sessionId, taskId, status: results.get(call.callId) ?? 'pending' }));
}

const getSkills = (skills, scope) => {
  if (!skills || typeof skills.list !== 'function') return null;
  let list;
  try { list = skills.list(scope); } catch { return null; }
  if (!Array.isArray(list)) return null;
  const seen = new Set();
  return list.map((item) => {
    const id = typeof item === 'string' ? item : (item?.id ?? item?.name);
    if (typeof id !== 'string' || !ID_RE.test(id) || seen.has(id)) return null;
    seen.add(id);
    return {
      id, name: String(item?.name ?? id), description: String(item?.description ?? ''), available: item?.available !== false,
      tags: Array.isArray(item?.tags) ? item.tags.map(String) : [], roles: Array.isArray(item?.roles) ? item.roles.map(String) : [],
    };
  }).filter(Boolean);
};

export function createSkillExperience({ store, directory, skills, employeeMethods, verifyMethod, now = () => new Date().toISOString(), newId } = {}) {
  if (!store) throw fail('EINVAL', 'store required');
  let sequence = 0;
  const makeId = (prefix = 'exp') => (typeof newId === 'function' ? newId(prefix) : `${prefix}-${Date.now().toString(36)}-${(++sequence).toString(36)}`);
  const snapshot = () => store.read();
  const claimedLoads = new Set();

  function scopeOf(input = {}) {
    if (!isObject(input)) throw fail('EINVAL', 'scope: expected object');
    const employeeId = idOf(input.employeeId, 'employeeId');
    const snap = snapshot();
    const employee = findOne(snap, 'employees', employeeId);
    if (!employee) throw fail('EIDENTITY', 'employeeId: not found');
    const taskId = optionalId(input.taskId, 'taskId');
    const projectRaw = optionalId(input.projectId, 'projectId');
    const groupRaw = optionalId(input.groupId, 'groupId');
    const task = taskId ? findOne(snap, 'tasks', taskId) : null;
    if (taskId && !task) throw fail('ESCOPE', 'taskId: not found');
    if (task && task.employeeId !== employeeId) throw fail('EIDENTITY', 'taskId: belongs to another employee');
    const session = task ? findOne(snap, 'sessions', task.sessionId) : null;
    if (task && !session) throw fail('ESCOPE', 'task session missing');
    if (task && task.projectId !== projectRaw) throw fail('ESCOPE', 'projectId: does not match task');
    if (task && task.groupId !== groupRaw) throw fail('EGROUP', 'groupId: does not match task');
    const project = projectRaw ? findOne(snap, 'projects', projectRaw) : null;
    if (projectRaw && !project) throw fail('ESCOPE', 'projectId: not found');
    if (project && groupRaw && project.groupId !== groupRaw) throw fail('EGROUP', 'projectId: belongs to another group');
    const groupId = groupRaw ?? project?.groupId ?? null;
    if (groupId && !findOne(snap, 'groups', groupId)) throw fail('EGROUP', 'groupId: not found');
    if (input.sessionId !== undefined && input.sessionId !== null) {
      const sid = idOf(input.sessionId, 'sessionId');
      const s = findOne(snap, 'sessions', sid);
      if (!s) throw fail('ESCOPE', 'sessionId: not found');
      if (s.employeeId !== employeeId || s.groupId !== groupId || s.projectId !== projectRaw) throw fail('EIDENTITY', 'session scope mismatch');
    }
    return { employeeId, groupId, projectId: projectRaw, taskId, sessionId: input.sessionId ?? session?.id ?? null, employee };
  }

  const rawExperience = (id) => {
    idOf(id, 'experienceId');
    const record = findOne(snapshot(), 'experiences', id);
    if (!record) throw fail('ENOENT', 'experience: not found');
    return record;
  };

  function recordGroup(record, snap = snapshot()) {
    const m = metaOf(record);
    if (m.groupId) return m.groupId;
    if (record.projectId) return findOne(snap, 'projects', record.projectId)?.groupId ?? null;
    return null;
  }

  function visible(record, scope, { includeInactive = false, includePending = false } = {}) {
    if (!includeInactive && record.status !== 'active') return false;
    const m = metaOf(record);
    if (m.assistantId && !m.confirmedBy && !includePending) return false;
    return scopeRules(record, scope);
  }

  // 范围规则：私人/群/项目/任务四层。visible 对群绑定从严（无群即不可见）；
  // 证据路径对宿主直建的无群记录放行，其余规则与 visible 一致。
  function scopeRules(record, scope, { unboundGroup = false } = {}) {
    const m = metaOf(record);
    const group = recordGroup(record);
    if (unboundGroup ? (group !== null && group !== scope.groupId) : (group !== scope.groupId)) return false;
    if (record.projectId !== null && record.projectId !== scope.projectId) return false;
    if (m.taskId !== null && m.taskId !== scope.taskId) return false;
    if (record.scope === 'personal' && record.employeeId !== scope.employeeId) return false;
    if (record.scope === 'project' && (scope.projectId === null || record.projectId !== scope.projectId)) return false;
    if (record.scope === 'team' && group !== scope.groupId) return false;
    return ['personal', 'project', 'team'].includes(record.scope);
  }

  // 证据路径的可见性：状态与待确认不放宽，只放宽无群绑定这一项。
  function evidenceVisible(record, scope) {
    if (record.status !== 'active') return false;
    const m = metaOf(record);
    if (m.assistantId && !m.confirmedBy) return false;
    return scopeRules(record, scope, { unboundGroup: true });
  }

  // 私人经验属于他人即越权：直接拒绝，不降级为「无证据」。
  const guardOwner = (record, scope) => {
    if (record.scope === 'personal' && record.employeeId !== scope.employeeId) {
      throw fail('EIDENTITY', 'cannot use another employee personal experience');
    }
  };

  const noEvidence = (extra = {}) => ({ ok: false, code: 'ENOEVIDENCE', state: UNKNOWN, ...extra });

  function eventScope(event, snap) {
    const data = event.data ?? {};
    const taskId = event.taskId ?? data.taskId ?? null;
    const task = taskId ? findOne(snap, 'tasks', taskId) : null;
    const sessionId = event.sessionId ?? task?.sessionId ?? null;
    const session = sessionId ? findOne(snap, 'sessions', sessionId) : null;
    const projectId = event.projectId ?? task?.projectId ?? session?.projectId ?? data.projectId ?? null;
    const project = projectId ? findOne(snap, 'projects', projectId) : null;
    const groupId = event.groupId ?? task?.groupId ?? session?.groupId ?? project?.groupId ?? data.groupId ?? null;
    return { groupId, projectId, taskId, sessionId, actor: event.actorEmployeeId ?? null };
  }

  function eventMatches(event, scope, snap, { actor = null, owner = scope.employeeId } = {}) {
    if (!event || typeof event !== 'object') return false;
    const es = eventScope(event, snap);
    if (es.groupId !== scope.groupId || es.projectId !== scope.projectId || es.taskId !== scope.taskId) return false;
    if (actor !== null && es.actor !== actor) return false;
    const data = event.data ?? {};
    if (data.employeeId !== undefined && data.employeeId !== owner) return false;
    if (data.groupId !== undefined && data.groupId !== scope.groupId) return false;
    if (data.projectId !== undefined && data.projectId !== scope.projectId) return false;
    if (data.taskId !== undefined && data.taskId !== scope.taskId) return false;
    if (data.actorEmployeeId !== undefined && data.actorEmployeeId !== es.actor) return false;
    return true;
  }

  function loadEvents(scope, skillId, snap) {
    return snap.events.filter((event) => {
      if (![EVENT_TYPES.loadRequested, EVENT_TYPES.load, EVENT_TYPES.loadFailed].includes(event.type)) return false;
      if (event.data?.skillId !== skillId || (scope.sessionId && eventScope(event, snap).sessionId !== scope.sessionId)) return false;
      return eventMatches(event, scope, snap, { actor: scope.employeeId });
    });
  }

  function correlated(event, callId) {
    return callId !== null && eventCallId(event) === callId;
  }

  function discover(input = {}) {
    const scope = scopeOf(input);
    const callId = callIdOf(input);
    const { employee: _employee, ...catalogScope } = scope;
    const catalog = getSkills(skills, catalogScope);
    if (catalog === null) return { ok: false, unavailable: true, installed: false, code: 'EUNAVAILABLE', skills: [], counts: {} };
    const query = String(input.text ?? input.query ?? '').trim().normalize('NFKC').toLowerCase();
    const tokens = query.split(/\s+/).filter(Boolean);
    const snap = snapshot();
    const prefs = scope.employee.profile?.skillPreferences ?? { enabled: [], disabled: [] };
    const disabled = new Set(prefs.disabled ?? []);
    const enabled = new Set(prefs.enabled ?? []);
    const rows = catalog.map((skill) => {
      const hay = [skill.id, skill.name, skill.description, ...skill.tags, ...skill.roles].join(' ').toLowerCase();
      const recommended = !disabled.has(skill.id) && (enabled.has(skill.id) || tokens.length === 0 || tokens.some((token) => hay.includes(token)) || skill.roles.some((role) => role && role === scope.employee.role));
     const matching = loadEvents(scope, skill.id, snap).filter((event) => correlated(event, callId));
     const last = matching.at(-1) ?? null;
     let state = recommended ? 'recommended' : 'available';
     let evidence = null;
     if (last) {
       if (last.type === EVENT_TYPES.loadRequested) state = 'pending';
       if (last.type === EVENT_TYPES.load && outcomeOf(last) === 'yes') {
         state = 'loaded';
         evidence = { eventId: last.id, type: last.type, callId: eventCallId(last), actorEmployeeId: last.actorEmployeeId };
       } else if (last.type === EVENT_TYPES.loadFailed && outcomeOf(last) === 'no') {
         state = 'failed';
         evidence = { eventId: last.id, type: last.type, callId: eventCallId(last), actorEmployeeId: last.actorEmployeeId };
       }
     }
     if (!skill.available) { state = 'unavailable'; evidence = null; }
     if (disabled.has(skill.id)) { state = 'disabled'; evidence = null; }
     return {
       id: skill.id, name: skill.name, description: skill.description,
       recommended: state === 'recommended', loaded: state === 'loaded', failed: state === 'failed', disabled: state === 'disabled',
       state, evidence,
     };
    });
    const counts = { loaded: 0, failed: 0, recommended: 0, available: 0, disabled: 0, unavailable: 0, pending: 0 };
    for (const row of rows) counts[row.state] += 1;
    return { ok: true, unavailable: false, installed: false, skills: rows, counts, callId };
  }

  function recordLoad(input = {}) {
    const scope = scopeOf(input);
    const skillId = idOf(input.skillId ?? input.skill?.id, 'skillId');
    const status = input.status ?? input.outcome ?? 'loaded';
    if (!['loaded', 'failed'].includes(status)) throw fail('EINVAL', 'status: loaded|failed required');
    const callId = callIdOf(input);
    const snap = snapshot();
    const type = status === 'loaded' ? EVENT_TYPES.load : EVENT_TYPES.loadFailed;
    const latest = loadEvents(scope, skillId, snap).filter((event) => correlated(event, callId)).at(-1) ?? null;
    // 先取同调用末事件再查认领：末事件已被认领时不得回退到更早的过时成功。
    const unclaimed = latest && !claimedLoads.has(latest.id) ? latest : null;
    const event = unclaimed && unclaimed.type === type && outcomeOf(unclaimed) === (status === 'loaded' ? 'yes' : 'no') ? unclaimed : null;
    if (!event) {
      return {
        ok: false, code: 'ENOEVIDENCE', state: UNKNOWN, skillId, callId,
        pendingEvent: {
          type, taskId: scope.taskId, actorEmployeeId: scope.employeeId,
          data: { skillId, outcome: status === 'loaded' ? 'loaded' : 'failed', employeeId: scope.employeeId, callId: callId ?? undefined },
        },
      };
    }
    claimedLoads.add(event.id);
    return {
      ok: true, state: status, skillId, callId,
      evidence: { eventId: event.id, type: event.type, actorEmployeeId: event.actorEmployeeId, callId: eventCallId(event), outcome: status },
    };
  }

  function buildRecordTags({ groupId, taskId, tags, assistantId = null, confirmedBy = null, supersedes = null }) {
    const out = cleanTags(tags);
    out.push(meta('group', groupId));
    if (taskId) out.push(meta('task', taskId));
    if (assistantId) out.push(meta('assistant', assistantId));
    if (confirmedBy) out.push(meta('confirmed', confirmedBy));
    if (supersedes) out.push(meta('supersedes', supersedes));
    return [...new Set(out)];
  }

  function dedupeKey(record, tags) {
    const m = metaOf({ tags });
    const ownerPart = record.scope === 'personal' ? record.employeeId : '*';
    const confirmed = m.assistantId && !m.confirmedBy ? 'pending' : 'confirmed';
    return [recordGroup(record), record.scope, ownerPart, record.projectId ?? '', m.taskId ?? '', confirmed, normText(record.text).toLowerCase()].join('\u0001');
  }

  function add(input = {}) {
    const scope = scopeOf(input);
    const expScope = input.scope ?? 'personal';
    if (!['personal', 'project', 'team'].includes(expScope)) throw fail('EINVAL', 'scope: personal|project|team required');
    if (expScope === 'project' && scope.projectId === null) throw fail('EINVAL', 'projectId: required for project scope');
    const text = textOf(input.text, 'text');
    const baseTags = cleanTags(input.tags);
    if (typeof input.pinned === 'boolean') {
      const index = baseTags.indexOf('pinned');
      if (input.pinned && index === -1) baseTags.push('pinned');
      if (!input.pinned && index !== -1) baseTags.splice(index, 1);
    }
    const assistantId = optionalId(input.assistantEmployeeId ?? (input.origin === 'assistant' ? input.proposedByEmployeeId : null), 'assistantEmployeeId');
    let confirmedBy = optionalId(input.confirmedByEmployeeId ?? input.confirmedBy ?? null, 'confirmedByEmployeeId');
    if (assistantId) {
      const snap = snapshot();
      if (!findOne(snap, 'employees', assistantId)) throw fail('EIDENTITY', 'assistantEmployeeId: not found');
      if (assistantId === scope.employeeId) throw fail('EIDENTITY', 'assistant cannot propose to itself');
      if (confirmedBy !== null) {
        if (confirmedBy !== scope.employeeId) throw fail('EIDENTITY', 'only the target employee confirms assistant experience');
        if (confirmedBy === assistantId) throw fail('EIDENTITY', 'assistant cannot confirm its own proposal');
      }
    } else if (confirmedBy !== null && confirmedBy !== scope.employeeId) {
      throw fail('EIDENTITY', 'confirmer must equal employee');
    }
    if (expScope === 'personal' && input.employeeId !== scope.employeeId) throw fail('EIDENTITY', 'personal owner mismatch');
    const storedProjectId = expScope === 'project' || scope.taskId ? scope.projectId : null;
    const draft = { scope: expScope, projectId: storedProjectId, employeeId: scope.employeeId, text };
    const tags = buildRecordTags({ groupId: scope.groupId, taskId: scope.taskId, tags: baseTags, assistantId, confirmedBy });
    const key = dedupeKey({ ...draft, tags }, tags);
    const snap = snapshot();
    const existing = snap.experiences.find((record) => record.status === 'active'
      && visible(record, scope, { includeInactive: true, includePending: true })
      && dedupeKey(record, record.tags) === key);
    if (existing) return { ok: true, deduped: true, pending: Boolean(metaOf(existing).assistantId && !metaOf(existing).confirmedBy), experience: publicRecord(existing) };
    const record = store.addExperience({
      id: input.id ?? makeId('exp'), employeeId: scope.employeeId, scope: expScope,
      projectId: storedProjectId, text, tags,
    });
    const pending = Boolean(assistantId && !confirmedBy);
    return { ok: true, deduped: false, pending, confirmed: !pending, experience: publicRecord(record) };
  }

  function scopeForRecord(record, input = {}) {
    const m = metaOf(record);
    const snap = snapshot();
    const projectId = input.projectId !== undefined ? input.projectId : record.projectId;
    let groupId = input.groupId;
    if (groupId === undefined) groupId = recordGroup(record, snap);
    const taskId = input.taskId !== undefined ? input.taskId : m.taskId;
    const employeeId = input.employeeId ?? record.employeeId;
    return scopeOf({ employeeId, groupId, projectId, taskId });
  }

  function revise(id, patch = {}) {
    const old = rawExperience(id);
    if (old.status !== 'active') throw fail('EINACTIVE', 'experience is inactive');
    const scope = scopeForRecord(old, patch);
    if (!visible(old, scope, { includeInactive: true, includePending: true })) throw fail('ESCOPE', 'experience is outside the current scope');
    const oldMeta = metaOf(old);
    if (old.scope === 'personal' && old.employeeId !== scope.employeeId) throw fail('EIDENTITY', 'personal experience owner mismatch');
    let baseTags = patch.tags === undefined ? cleanTags(old.tags) : cleanTags(patch.tags);
    if (typeof patch.pinned === 'boolean') {
      const index = baseTags.indexOf('pinned');
      if (patch.pinned && index === -1) baseTags.push('pinned');
      if (!patch.pinned && index !== -1) baseTags.splice(index, 1);
    }
    const text = patch.text === undefined ? old.text : textOf(patch.text, 'text');
    const tags = buildRecordTags({
      groupId: scope.groupId, taskId: oldMeta.taskId ?? scope.taskId, tags: baseTags,
      assistantId: oldMeta.assistantId, confirmedBy: oldMeta.confirmedBy, supersedes: old.id,
    });
    if (text === old.text && JSON.stringify(tags.filter((tag) => !tag.startsWith(`${META}supersedes:`))) === JSON.stringify(old.tags.filter((tag) => !tag.startsWith(`${META}supersedes:`)))) {
      return { ok: true, unchanged: true, experience: publicRecord(old) };
    }
    if (old.scope === 'personal') employeeMethods?.revokeOriginVerified?.(old.employeeId, scope.groupId, old.id);
    const newIdValue = patch.id ?? makeId('exp');
    const created = store.addExperience({
      id: newIdValue, employeeId: old.employeeId, scope: old.scope, projectId: old.projectId, text, tags,
    });
    store.invalidateExperience(old.id, { reason: `superseded:${newIdValue}` });
    return { ok: true, unchanged: false, experience: publicRecord(created), superseded: old.id };
  }

  function invalidate(id, input = {}) {
    const record = rawExperience(id);
    const options = typeof input === 'string' ? { reason: input } : (input ?? {});
    const scope = scopeForRecord(record, options);
    if (!visible(record, scope, { includeInactive: true, includePending: true })) throw fail('ESCOPE', 'experience is outside the current scope');
    if (record.scope === 'personal' && record.employeeId !== scope.employeeId) throw fail('EIDENTITY', 'personal experience owner mismatch');
    // Revoke the portable copy first; if the index is busy fail closed before touching the group store.
    if (record.scope === 'personal') employeeMethods?.revokeOriginVerified?.(record.employeeId, scope.groupId, record.id);
    if (record.status !== 'active') return { ok: true, alreadyInactive: true, experience: publicRecord(record) };
    const updated = store.invalidateExperience(id, { reason: String(options.reason ?? 'invalidated') });
    return { ok: true, alreadyInactive: false, experience: publicRecord(updated) };
  }

  const remove = (id, input = {}) => invalidate(id, { ...(typeof input === 'object' && input ? input : {}), reason: input?.reason ?? 'removed' });
  const del = remove;

  function confirm(id, input = {}) {
    const old = rawExperience(id);
    const m = metaOf(old);
    if (!m.assistantId) throw fail('EINVAL', 'experience is not an assistant proposal');
    const scope = scopeForRecord(old, input);
    if (!visible(old, scope, { includeInactive: true, includePending: true })) throw fail('ESCOPE', 'proposal outside scope');
    if (old.employeeId !== scope.employeeId) throw fail('EIDENTITY', 'only the target employee confirms');
    if (m.confirmedBy) return { ok: true, alreadyConfirmed: true, experience: publicRecord(old) };
    if (old.status !== 'active') throw fail('EINACTIVE', 'proposal is inactive');
    if (m.assistantId === scope.employeeId) throw fail('EIDENTITY', 'assistant cannot self-confirm');
    const tags = [...cleanTags(old.tags), meta('assistant', m.assistantId), meta('confirmed', scope.employeeId), meta('group', scope.groupId)];
    if (m.taskId) tags.push(meta('task', m.taskId));
    tags.push(meta('supersedes', old.id));
    const created = store.addExperience({ id: input.id ?? makeId('exp'), employeeId: old.employeeId, scope: old.scope, projectId: old.projectId, text: old.text, tags: [...new Set(tags)] });
    store.invalidateExperience(old.id, { reason: `confirmed:${created.id}` });
    return { ok: true, alreadyConfirmed: false, confirmed: true, experience: publicRecord(created), superseded: old.id };
  }

  function promote(id, input = {}) {
    const old = rawExperience(id);
    if (old.status !== 'active') throw fail('EINACTIVE', 'experience is inactive');
    const sourceScope = scopeForRecord(old, input);
    if (!visible(old, sourceScope, { includeInactive: true, includePending: true })) throw fail('ESCOPE', 'experience is outside the current scope');
    if (old.employeeId !== sourceScope.employeeId) throw fail('EIDENTITY', 'only the author promotes an experience');
    const target = input.scope ?? 'project';
    if (!['project', 'team'].includes(target)) throw fail('EINVAL', 'promotion target: project|team required');
    const targetScope = scopeOf({
      employeeId: sourceScope.employeeId, groupId: input.groupId ?? sourceScope.groupId,
      projectId: target === 'project' ? (input.projectId ?? sourceScope.projectId) : (input.projectId ?? null),
      taskId: input.taskId ?? null,
    });
    if (target === 'project' && targetScope.projectId === null) throw fail('EINVAL', 'projectId required');
    const m = metaOf(old);
    const tags = buildRecordTags({ groupId: targetScope.groupId, taskId: null, tags: cleanTags(old.tags), assistantId: m.assistantId, confirmedBy: m.confirmedBy, supersedes: old.id });
    if (old.scope === 'personal') employeeMethods?.revokeOriginVerified?.(old.employeeId, sourceScope.groupId, old.id);
    const created = store.addExperience({ id: input.id ?? makeId('exp'), employeeId: old.employeeId, scope: target, projectId: targetScope.projectId, text: old.text, tags });
    store.invalidateExperience(old.id, { reason: `promoted:${created.id}` });
    return { ok: true, experience: publicRecord(created), superseded: old.id };
  }
  const share = promote;

  function setPin(id, pinned, input = {}) {
    if (typeof pinned !== 'boolean') throw fail('EINVAL', 'pinned: boolean required');
    return revise(id, { ...(input ?? {}), pinned });
  }
  const pin = (id, input = {}) => setPin(id, true, input);
  const unpin = (id, input = {}) => setPin(id, false, input);

  function evidenceFor(record, scope, snap, dimension, callId) {
    const type = EVENT_TYPES[dimension];
    const event = [...snap.events].reverse().find((item) => {
      if (item.type !== type) return false;
      const ids = item.data?.experienceIds;
      if (!Array.isArray(ids) || !ids.includes(record.id)) return false;
      if (!eventIdsVisible(ids, scope, snap)) return false;
      const owner = record.employeeId;
      if (dimension === 'accepted') {
        if (!item.actorEmployeeId || item.actorEmployeeId === owner) return false;
        if (item.data?.reviewerEmployeeId !== undefined && item.data.reviewerEmployeeId !== item.actorEmployeeId) return false;
      } else if (item.actorEmployeeId !== owner) return false;
      if (item.data?.employeeId !== owner) return false;
      if (item.data?.reviewerEmployeeId !== undefined && dimension === 'adopted' && item.data.reviewerEmployeeId !== owner) return false;
      if (!eventMatches(item, scope, snap, { actor: item.actorEmployeeId, owner })) return false;
      if (!correlated(item, callId)) return false;
      return true;
    });
    if (!event) return { state: UNKNOWN, evidence: null };
    return {
      state: outcomeOf(event), evidence: {
        eventId: event.id, type: event.type, actorEmployeeId: event.actorEmployeeId,
        callId: eventCallId(event), outcome: event.data?.outcome ?? null,
      },
    };
  }

  // 事件引用的经验必须同属当前范围：他人私人经验不能拿来当本范围的正证。
  function eventIdsVisible(ids, scope, snap) {
    for (const id of ids) {
      const record = findOne(snap, 'experiences', id);
      if (!record || !evidenceVisible(record, scope)) return false;
    }
    return true;
  }

  // 证据事件匹配：类型、执行者、范围、调用号全部对齐才算同一次调用。
  function matchingEvents({ scope, snap, type, actor, callId, reviewerEmployeeId = null }) {
    return [...snap.events].reverse().filter((item) => {
      if (item.type !== type) return false;
      if (actor !== null && item.actorEmployeeId !== actor) return false;
      const data = item.data ?? {};
      if (data.employeeId !== undefined && data.employeeId !== scope.employeeId) return false;
      if (reviewerEmployeeId !== null && data.reviewerEmployeeId !== undefined && data.reviewerEmployeeId !== reviewerEmployeeId) return false;
      if (!eventMatches(item, scope, snap, { actor })) return false;
      if (!correlated(item, callId)) return false;
      const ids = Array.isArray(data.experienceIds) ? data.experienceIds : [];
      if (!eventIdsVisible(ids, scope, snap)) return false;
      return true;
    });
  }

  const evidenceOf = (event) => ({
    eventId: event.id, type: event.type, actorEmployeeId: event.actorEmployeeId,
    callId: eventCallId(event), outcome: event.data?.outcome ?? null,
  });

  function evaluate(record, scope, snap, callId, query) {
    const hit = { state: 'yes', evidence: { query, at: now() } };
    const result = { hit };
    for (const dimension of EVALUATION_DIMENSIONS) result[dimension] = evidenceFor(record, scope, snap, dimension, callId);
    return result;
  }

  function search(input = {}) {
    const scope = scopeOf(input);
    const query = String(input.text ?? input.query ?? '').trim();
    if (!query) throw fail('EINVAL', 'text: required');
    const callId = callIdOf(input);
    const includeInactive = Boolean(input.includeInactive);
    const includePending = Boolean(input.includePending);
    const limit = Number.isInteger(input.limit) && input.limit > 0 ? Math.min(input.limit, 100) : 20;
    const snap = snapshot();
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const raw = store.listExperiences({ employeeId: scope.employeeId, projectId: scope.projectId, includeInactive: true });
    const rows = raw.filter((record) => visible(record, scope, { includeInactive, includePending })).map((record) => {
      const hay = `${record.text} ${(record.tags ?? []).join(' ')}`.toLowerCase();
      if (!tokens.every((token) => hay.includes(token))) return null;
      let score = 0;
      for (const token of tokens) score += hay.split(token).length - 1;
      return { record, score };
    }).filter(Boolean).sort((a, b) => Number(pinnedOf(b.record)) - Number(pinnedOf(a.record))
      || b.score - a.score || b.record.updatedAt - a.record.updatedAt || a.record.id.localeCompare(b.record.id)).slice(0, limit);
    const hits = rows.map(({ record, score }) => ({
      experience: publicRecord(record), pinned: pinnedOf(record), score,
      evaluation: evaluate(record, scope, snap, callId, query),
    }));
    const unknown = [];
    for (const hit of hits) {
      for (const dimension of ['hit', ...EVALUATION_DIMENSIONS]) {
        if (hit.evaluation[dimension].state === UNKNOWN) unknown.push({ experienceId: hit.experience.id, dimension, state: UNKNOWN });
      }
    }
    return { ok: true, query, hits, unknown, total: hits.length, callId };
  }

  function checkExperiences(ids) {
    if (!Array.isArray(ids) || ids.length === 0) throw fail('EINVAL', 'experienceIds: non-empty array required');
    const unique = [...new Set(ids.map((id) => idOf(id, 'experienceIds')))];
    const snap = snapshot();
    for (const id of unique) if (!findOne(snap, 'experiences', id)) throw fail('ENOENT', `experience not found: ${id}`);
    return unique;
  }

  function recordDelivery(input = {}) {
    const scope = scopeOf(input);
    const ids = checkExperiences(input.experienceIds);
    const snap = snapshot();
    const callId = callIdOf(input);
    const event = matchingEvents({ scope, snap, type: EVENT_TYPES.delivered, actor: scope.employeeId, callId }).find((item) => {
      const got = item.data?.experienceIds;
      return Array.isArray(got) && ids.every((id) => got.includes(id));
    });
    const pendingEvent = {
      type: EVENT_TYPES.delivered, taskId: scope.taskId, actorEmployeeId: scope.employeeId,
      data: { experienceIds: ids, employeeId: scope.employeeId, callId: callId ?? undefined },
    };
    if (!event) return noEvidence({ callId, experienceIds: ids, pendingEvent });
    const state = outcomeOf(event);
    const evidence = evidenceOf(event);
    // 未评价（outcome 缺失或不可判）不算成功：只给未知并留下待落账事件。
    if (state === UNKNOWN) return noEvidence({ callId, experienceIds: ids, evidence, pendingEvent });
    return { ok: true, state, callId, experienceIds: ids, evidence };
  }

  function recordReview(input = {}) {
    const scope = scopeOf(input);
    const dimension = input.dimension;
    if (!['accepted', 'adopted'].includes(dimension)) throw fail('EINVAL', 'dimension: accepted|adopted required');
    const reviewerEmployeeId = idOf(input.reviewerEmployeeId ?? scope.employeeId, 'reviewerEmployeeId');
    const snap = snapshot();
    if (!findOne(snap, 'employees', reviewerEmployeeId)) throw fail('EIDENTITY', 'reviewerEmployeeId: not found');
    if (dimension === 'accepted' && reviewerEmployeeId === scope.employeeId) throw fail('EIDENTITY', 'self review cannot be accepted evidence');
    if (dimension === 'adopted' && reviewerEmployeeId !== scope.employeeId) throw fail('EIDENTITY', 'adopted evidence must come from the owner');
    const ids = checkExperiences(input.experienceIds);
    for (const id of ids) guardOwner(findOne(snap, 'experiences', id), scope);
    const callId = callIdOf(input);
    const type = EVENT_TYPES[dimension];
    const event = matchingEvents({ scope, snap, type, actor: reviewerEmployeeId, callId, reviewerEmployeeId }).find((item) => {
      const got = item.data?.experienceIds;
      return Array.isArray(got) && ids.every((id) => got.includes(id));
    });
    const pendingEvent = {
      type, taskId: scope.taskId, actorEmployeeId: reviewerEmployeeId,
      data: { experienceIds: ids, employeeId: scope.employeeId, reviewerEmployeeId, callId: callId ?? undefined },
    };
    if (!event) return noEvidence({ dimension, callId, experienceIds: ids, pendingEvent });
    const state = outcomeOf(event);
    const evidence = evidenceOf(event);
    if (state === UNKNOWN) return noEvidence({ dimension, callId, experienceIds: ids, evidence, pendingEvent });
    return { ok: true, state, dimension, callId, experienceIds: ids, evidence };
  }

  function buildContext(input = {}) {
    const scope = scopeOf(input);
    const found = search({ ...input, employeeId: scope.employeeId, groupId: scope.groupId, projectId: scope.projectId, taskId: scope.taskId, limit: 100 });
    const snap = snapshot();
    const buckets = { task: [], personal: [], project: [], team: [] };
    for (const hit of found.hits) {
      const record = snap.experiences.find((item) => item.id === hit.experience.id) ?? hit.experience;
      const m = metaOf(record);
      const layer = m.taskId && m.taskId === scope.taskId ? 'task' : record.scope;
      buckets[layer].push(publicRecord(record));
    }
    buckets.personal = buckets.personal.slice(0, 3);
    buckets.project = buckets.project.slice(0, 8);
    buckets.team = buckets.team.slice(0, 8);
    const experienceText = ['task', 'personal', 'project', 'team']
      .flatMap((layer) => buckets[layer].map((record) => `[${layer}] ${record.text}`)).join('\n');
    const view = discover(input);
    const idsBy = (state) => view.skills.filter((skill) => skill.state === state).map((skill) => skill.id);
    const base = {
      requirement: String(input.requirement ?? ''),
      projectConventions: String(input.projectConventions ?? ''),
      acceptance: String(input.acceptance ?? ''),
      skill: String(input.skill ?? ''),
    };
    return {
      ok: true, scope: { employeeId: scope.employeeId, groupId: scope.groupId, projectId: scope.projectId, taskId: scope.taskId },
      experiences: buckets,
      skills: { recommended: idsBy('recommended'), loaded: idsBy('loaded'), failed: idsBy('failed'), disabled: idsBy('disabled'), available: idsBy('available') },
      precedence: ['requirement', 'projectConventions', 'experience', 'skill'],
      reference: 'Experience is advisory and does not override the current requirement, project conventions, or acceptance criteria.',
      control: {
        withExperience: { ...base, experienceText },
        withoutExperience: { ...base, experienceText: '' },
      },
      unknown: found.unknown,
    };
  }


  function buildOnboarding(input = {}) {
    const scope = scopeOf(input);
    if (scope.employee.status === 'disabled') throw fail('EDISABLED', 'employee is disabled');
    const requirement = textOf(input.requirement ?? input.text, 'requirement');
    const requested = ID_LIST(input.suggestedSkillIds);
    const required = ID_LIST(input.requiredSkillIds);
    const { skills: rows, unavailable } = discover({ ...input, text: requirement });
    const catalog = new Map(rows.map((row) => [row.id, row]));
    const allowed = (id) => catalog.has(id) && !['disabled', 'unavailable', 'failed'].includes(catalog.get(id).state);
    const requiredMissing = required.filter((id) => !allowed(id));
    const sameScope = search({ ...input, text: requirement, includePending: false, includeInactive: false, limit: 20 }).hits
      .filter((hit) => hit.experience.employeeId === scope.employeeId)
      .map(({ experience }) => ({ id: experience.id, text: experience.text, source: 'scope' }));
    let portabilityAvailable = true;
    let portable = [];
    try {
      portable = (scope.sessionId ? (employeeMethods?.list(scope.employeeId, requirement) ?? []) : []).map(({ id, method, verifiedTasks }) => ({
        id, verifiedTasks, text: METHOD_KEYS.map((key) => method[key]).join(' → '), source: 'profile',
      }));
    } catch { portabilityAvailable = false; }
    const refs = [];
    const lines = [];
    let remaining = 500;
    for (const item of [...sameScope, ...portable]) {
      if (refs.length === 3) break;
      const line = '[' + item.id + '] ' + item.text;
      const size = [...line].length + Number(lines.length > 0);
      if (size > remaining) continue; // preserve the full method instead of truncating exception clauses
      remaining -= size;
      refs.push({ id: item.id, source: item.source, state: item.source === 'profile' ? 'verified' : 'reference', ...(item.verifiedTasks?{verifiedTasks:item.verifiedTasks}:{}) });
      lines.push(line);
    }
    const scopeKeys = { employeeId: scope.employeeId, groupId: scope.groupId, projectId: scope.projectId, taskId: scope.taskId, sessionId: scope.sessionId };
    const tools = [];
    const seenTools = new Set();
    let toolCatalog;
    try { toolCatalog = skills?.listTools?.(scopeKeys); } catch { toolCatalog = null; }
    for (const row of Array.isArray(toolCatalog) ? toolCatalog : []) {
      const id = row?.id ?? row?.name;
      if (typeof id !== 'string' || !ID_RE.test(id) || seenTools.has(id) || !['discovered', 'callable', 'used', 'failed'].includes(row.status)) continue;
      seenTools.add(id);
      tools.push({ id, status: row.status });
      if (tools.length >= 20) break;
    }
    return {
      ok: true, scope: scopeKeys, duty: String(input.duty ?? scope.employee.role ?? '').slice(0, 150), requirement,
      acceptance: String(input.acceptance ?? '').slice(0, 500),
      allowedOutput: String(input.allowedOutput ?? '').slice(0, 500),
      skills: {
        required: required.filter(allowed), requiredMissing,
        pending: rows.filter((r) => r.state === 'pending').map((r) => r.id),
        loaded: rows.filter((r) => r.state === 'loaded').map((r) => r.id),
        failed: rows.filter((r) => r.state === 'failed').map((r) => r.id),
        recommended: [...new Set([...requested, ...rows.filter((r) => r.recommended).map((r) => r.id)])]
          .filter((id) => allowed(id) && !required.includes(id)).slice(0, 3),
        unavailable,
      },
      capabilities: tools, experienceRefs: refs, experienceText: lines.join('\n'), portabilityAvailable,
    };
  }

  async function publishMethod(input = {}) {
    const scope = scopeOf(input);
    if (!employeeMethods || typeof verifyMethod !== 'function') return { ok: false, code: 'EUNAVAILABLE' };
    if (!isStableEmployee(scope.employeeId) || !scope.groupId || !scope.taskId || !scope.sessionId) return { ok: false, code: 'EIDENTITY' };
    const record = rawExperience(input.experienceId);
    if (record.scope !== 'personal' || record.employeeId !== scope.employeeId || !visible(record, scope)) return { ok: false, code: 'ESCOPE' };
    const result = recordReview({ ...input, dimension: 'accepted', experienceIds: [record.id] });
    if (!result.ok || result.state !== 'yes') return { ok: false, code: 'ENOEVIDENCE' };
    const method = safeMethod(input.method);
    const evidence = { ...result.evidence };
    if (await verifyMethod({ employeeId: scope.employeeId, groupId: scope.groupId, taskId: scope.taskId, experienceId: record.id, method: clone(method), evidence }) !== true) {
      return { ok: false, code: 'EUNVERIFIED' };
    }
    if (!visible(rawExperience(record.id), scope)) return { ok: false, code: 'EINACTIVE' };
    const fresh = recordReview({ ...input, dimension: 'accepted', experienceIds: [record.id] });
    if (!fresh.ok || fresh.state !== 'yes' || fresh.evidence.eventId !== evidence.eventId) return { ok: false, code: 'ENOEVIDENCE' };
    return employeeMethods.publishVerified({
      employeeId: scope.employeeId, method, groupId: scope.groupId, experienceId: record.id, eventId: evidence.eventId,
    });
  }

  const stamp = () => now();

  return {
    discover, recordLoad, add, revise, invalidate, remove, del, confirm, promote, share,
    pin, unpin, setPin, search, buildContext, buildOnboarding, publishMethod, recordDelivery, recordReview, stamp,
  };
}
