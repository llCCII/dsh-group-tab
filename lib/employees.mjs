// B1 owns employee configuration and verified routing. Session history is the store's; live reachability is host-attested.
const MAX_ID = 128;
const has = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const object = (value) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};
const fail = (code, message) => Object.assign(new Error(message), { code });
const id = (value, label) => {
  if (typeof value !== 'string' || value.length > MAX_ID || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{1,127}$/.test(value)) {
    throw fail('EINVAL', `${label}: invalid id`);
  }
  return value;
};
const text = (value, label, max) => {
  if (typeof value !== 'string' || value.length > max) throw fail('EINVAL', `${label}: expected string of at most ${max} characters`);
  return value;
};
const stringList = (value, label) => {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw fail('EINVAL', `${label}: expected an array of strings`);
  }
  return [...new Set(value.map((item) => item.trim()).filter(Boolean))];
};
const keys = (value, allowed, label) => {
  if (!object(value)) throw fail('EINVAL', `${label}: expected an object`);
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw fail('EINVAL', `${label}: unsupported field`);
};
const prefs = (value, label) => {
  keys(value, ['preferred', 'fallbacks', 'locked'], label);
  const result = { preferred: [], fallbacks: [] };
  if (has(value, 'preferred')) result.preferred = stringList(value.preferred, `${label}.preferred`);
  if (has(value, 'fallbacks')) result.fallbacks = stringList(value.fallbacks, `${label}.fallbacks`);
  if (has(value, 'locked')) {
    if (typeof value.locked !== 'boolean') throw fail('EINVAL', `${label}.locked: expected boolean`);
    result.locked = value.locked;
  }
  return result;
};
const copy = (value) => JSON.parse(JSON.stringify(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const terminal = new Set(['ended', 'failed', 'completed', 'cancelled']);

export function createEmployees({ store, now = () => new Date().toISOString(), newId, attester } = {}) {
  if (!store || typeof now !== 'function' || typeof store.getEmployee !== 'function' || typeof store.listEmployees !== 'function'
      || typeof store.updateEmployee !== 'function' || typeof store.createEmployee !== 'function'
      || typeof store.getGroup !== 'function' || typeof store.getSession !== 'function' || typeof store.listSessions !== 'function'
      || typeof store.getTask !== 'function' || typeof store.getProgress !== 'function' || typeof store.getProject !== 'function') {
    throw fail('EINVAL', 'employees.store: contract capabilities missing');
  }
  if (attester !== undefined && (!object(attester) || typeof attester.attest !== 'function')) {
    throw fail('EINVAL', 'employees.attester: trusted host adapter required');
  }
  // Capability evidence, never a persisted employee/session field. Recreating this object forces re-attestation.
  const verified = new Map();
  // Monotonic claim per employee. Any newer binding attempt supersedes an in-flight attest, so a late success or
  // late failure from the older call can never write or erase the newer evidence.
  const claim = new Map();
  let claimSeq = 0;
  const supersede = (employeeId) => {
    const token = ++claimSeq;
    claim.set(employeeId, token);
    return token;
  };
  const stale = (employeeId, token) => claim.get(employeeId) !== token;
  const touched = () => {
    const at = now();
    if (typeof at !== 'string' || !Number.isFinite(Date.parse(at))) throw fail('EINVAL', 'employees.now: invalid timestamp');
    return at;
  };
  const groupIds = () => store.listGroups().map((group) => group.id);
  const seen = (employeeId) => {
    const value = store.getEmployee(employeeId);
    if (!object(value.profile) && value.profile !== undefined) throw fail('ECONTRACT', 'employee.profile: contract upgrade required');
    return value;
  };
  const normalized = (value) => {
    if (value === undefined) return {};
    keys(value, ['avatar', 'duties', 'prompt', 'skillPreferences', 'modelPreferences', 'supplierPreferences', 'groupNotes'], 'employee.profile');
    const result = {};
    for (const [key, max] of [['avatar', 1024], ['duties', 8000], ['prompt', 16000]]) {
      if (has(value, key)) result[key] = text(value[key], `employee.profile.${key}`, max);
    }
    for (const key of ['skillPreferences', 'modelPreferences', 'supplierPreferences']) {
      if (!has(value, key)) continue;
      const pref = value[key];
      if (key === 'skillPreferences') {
        keys(pref, ['enabled', 'disabled'], 'employee.profile.skillPreferences');
        result[key] = {};
        for (const state of ['enabled', 'disabled']) {
          if (has(pref, state)) result[key][state] = stringList(pref[state], `employee.profile.skillPreferences.${state}`);
        }
      } else result[key] = prefs(pref, `employee.profile.${key}`);
    }
    if (has(value, 'groupNotes')) {
      const groups = groupIds();
      keys(value.groupNotes, groups, 'employee.profile.groupNotes');
      result.groupNotes = {};
      for (const [groupId, note] of Object.entries(value.groupNotes)) {
        if (!groups.includes(groupId)) throw fail('EINVAL', `employee.profile.groupNotes: unknown group ${groupId}`);
        result.groupNotes[groupId] = text(note, 'employee.profile.groupNotes', 2000);
      }
    }
    return result;
  };
  const project = (record) => {
    // Legacy records were written before profiles existed; they still resolve with an empty profile.
    const profile = record.profile === undefined ? {} : copy(record.profile);
    const skillPreferences = { enabled: [], disabled: [], ...profile.skillPreferences };
    const models = { preferred: [...record.modelPreferences], fallbacks: [], locked: false, ...profile.modelPreferences };
    const suppliers = { preferred: [], fallbacks: [], locked: false, ...profile.supplierPreferences };
    return { ...copy(record), profile, skillPreferences, modelPreferences: models, supplierPreferences: suppliers };
  };
  function create(input = {}) {
    keys(input, ['id', 'name', 'role', 'note', 'modelPreferences', 'status', 'profile'], 'employee');
    const profile = normalized(input.profile);
    if (input.name !== undefined && (typeof input.name !== 'string' || input.name.length > 200)) throw fail('EINVAL', 'employee.name: expected string');
    return project(seen(store.createEmployee({ ...input, profile }).id));
  }
  function update(employeeId, patch = {}) {
    const record = seen(employeeId);
    keys(patch, ['name', 'role', 'note', 'modelPreferences', 'status', 'profile'], 'employee.patch');
    if (patch.name !== undefined && (typeof patch.name !== 'string' || patch.name.length > 200)) throw fail('EINVAL', 'employee.name: expected string');
    const next = { ...patch };
    if (has(patch, 'profile')) next.profile = normalized(patch.profile);
    if (has(patch, 'status') && patch.status !== record.status) {
      supersede(employeeId);
      verified.delete(employeeId);
    }
    return project(seen(store.updateEmployee(employeeId, next).id));
  }
  function disable(employeeId) { return update(employeeId, { status: 'disabled' }); }
  function restore(employeeId) { return update(employeeId, { status: 'active' }); }
  function get(employeeId) { return project(seen(employeeId)); }
  function list({ groupId, status, includeDisabled = true } = {}) {
    if (groupId !== undefined) id(groupId, 'employees.groupId');
    if (status !== undefined && !['active', 'disabled'].includes(status)) throw fail('EINVAL', 'employees.status: invalid');
    return store.listEmployees().map((row) => seen(row.id)).filter((record) => (status === undefined || record.status === status)
      && (includeDisabled || record.status === 'active')).map((record) => {
      const result = project(record);
      if (groupId !== undefined) result.displayName = result.profile.groupNotes?.[groupId] || result.name;
      return result;
    });
  }
  function diagnoseRecipient({ groupId, employeeId, projectId = null } = {}) {
    const reject = (code, reason) => ({ ok: false, code, reason, groupId: groupId ?? null, projectId, employeeId: employeeId ?? null, instanceId: null, sessionId: null });
    try {
      id(groupId, 'recipient.groupId'); id(employeeId, 'recipient.employeeId');
      if (projectId !== null) id(projectId, 'recipient.projectId');
      store.getGroup(groupId);
      const employee = get(employeeId);
      if (employee.status !== 'active') return reject('EDISABLED', '员工已停用，恢复后需要重新核实实例');
      if (projectId !== null) {
        const selectedProject = store.getProject(projectId);
        if (selectedProject.groupId !== groupId) return reject('EGROUP', '项目不属于本群');
      }
      const evidence = verified.get(employeeId);
      if (!evidence) return reject('EUNREACHABLE', '实例未由宿主在本进程内核实');
      // Strict membership: the attested evidence must itself carry the requested group/project scope.
      if (evidence.groupId !== groupId || evidence.projectId !== projectId) return reject('EIDENTITY', '核实实例不属于所请求的群或项目');
      const matches = store.listSessions({ employeeId, groupId, ...(projectId !== null ? { projectId } : {}) }).filter((session) =>
        session.id === evidence.sessionId && session.employeeId === employeeId && session.groupId === groupId
        && session.projectId === projectId);
      const session = matches.length === 1 ? store.getSession(evidence.sessionId) : null;
      if (!session) return reject('EIDENTITY', '核实实例不属于所请求的员工、群或项目');
      if (session.providerId !== evidence.providerId || session.modelId !== evidence.modelId || (session.switchReason ?? null) !== evidence.switchReason
          || evidence.instanceId !== session.id) return reject('EIDENTITY', '实际模型或切换记录已变化，请宿主重新核实');
      if (session.employeeId !== employeeId || session.groupId !== groupId || session.projectId !== projectId) return reject('EIDENTITY', '会话归属已变化');
      const scoped = evidence.taskId === null
        ? store.listTasks({ sessionId: session.id })
        : [store.getTask(evidence.taskId)];
      // Progress decides availability and completion even when the evidence predates the task.
      const blocking = scoped.find((item) => {
        const latest = store.getProgress(item.id);
        return latest !== null && latest.state !== 'ended' && attester?.delivered?.(item) !== true;
      });
      const task = blocking ?? scoped.at(-1) ?? null;
      const progress = task ? store.getProgress(task.id) : null;
      if (task && (task.sessionId !== session.id || task.employeeId !== employeeId || task.groupId !== groupId || task.projectId !== session.projectId)) {
        return reject('EIDENTITY', '任务不属于该员工会话');
      }
      return {
        ok: true, employeeId, groupId, projectId: session.projectId, displayName: employee.profile.groupNotes?.[groupId] || employee.name,
        role: employee.role, profile: employee.profile, instanceId: session.id, sessionId: session.id,
        providerId: session.providerId, modelId: session.modelId, actualModel: `${session.providerId}/${session.modelId}`,
        switchReason: session.switchReason ?? null, taskId: task?.id ?? null,
        available: employee.status === 'active' && !blocking,
        completed: progress ? terminal.has(progress.state) : false,
      };
    } catch (error) {
      if (['EINVAL', 'ENOENT', 'ESTATE', 'ECONTRACT'].includes(error.code)) return reject(error.code, error.message);
      throw error;
    }
  }
  function resolveRecipient(query) {
    const diagnosis = diagnoseRecipient(query);
    return diagnosis.ok ? diagnosis : null;
  }
  // Explicitly invalidate a previous confirmation when a host switches or replaces an instance.
  function forget(employeeId) {
    supersede(employeeId);
    return verified.delete(employeeId);
  }
  // This only accepts host evidence and its persisted actual session; it does not create or switch a session.
  async function attestInstance({ employeeId, sessionId, modelId, providerId, groupId, projectId = null, taskId = null } = {}) {
    id(employeeId, 'attest.employeeId'); id(sessionId, 'attest.sessionId'); id(groupId, 'attest.groupId');
    if (projectId !== null) id(projectId, 'attest.projectId');
    if (taskId !== null) id(taskId, 'attest.taskId');
    if (modelId !== undefined || providerId !== undefined) {
      if (!modelId || !providerId || typeof modelId !== 'string' || typeof providerId !== 'string') {
        throw fail('EINVAL', 'bindInstance: providerId and modelId are required strings');
      }
    }
    const employee = get(employeeId);
    if (employee.status !== 'active') throw fail('EDISABLED', 'employee: disabled');
    const session = store.getSession(sessionId);
    if (session.employeeId !== employeeId || session.groupId !== groupId || session.projectId !== projectId) {
      throw fail('EIDENTITY', 'instance: belongs to another employee, group or project');
    }
    if (modelId !== undefined && (providerId !== session.providerId || modelId !== session.modelId)) {
      throw fail('EIDENTITY', 'instance: requested model does not match actual session');
    }
    const exact = store.listSessions({ employeeId, groupId, projectId }).filter((candidate) => candidate.id === sessionId);
    if (exact.length !== 1) throw fail('EIDENTITY', 'instance: ambiguous or missing session history');
    if (!attester) throw fail('ECONTRACT', 'attester: trusted host adapter required');
    // Claim before awaiting: a newer attempt (or forget/disable) supersedes this one and makes its reply inert.
    const token = supersede(employeeId);
    verified.delete(employeeId);
    const reason = session.switchReason ?? null;
    const claimed = await attester.attest({ employeeId, sessionId, groupId, projectId, taskId, providerId: session.providerId, modelId: session.modelId, switchReason: reason });
    if (stale(employeeId, token)) throw fail('ESTALE', 'instance: superseded by a newer binding');
    try {
      if (!object(claimed)) throw fail('EIDENTITY', 'instance: host evidence absent');
      // Re-read after asynchronous evidence; a model/session replacement or a disabled employee invalidates it.
      const fresh = get(employeeId);
      const current = store.getSession(sessionId);
      if (taskId !== null) {
        const task = store.getTask(taskId);
        if (task.sessionId !== session.id || task.employeeId !== employeeId || task.groupId !== groupId || task.projectId !== projectId) {
          throw fail('EIDENTITY', 'task: does not belong to the attested session');
        }
      }
      if (fresh.status !== 'active' || current.employeeId !== employeeId || current.groupId !== groupId || current.projectId !== projectId
          || current.providerId !== session.providerId || current.modelId !== session.modelId || (current.switchReason ?? null) !== reason) {
        throw fail('EIDENTITY', 'instance: changed after host evidence');
      }
      if (claimed.ok !== true || claimed.instanceId !== session.id || claimed.employeeId !== employeeId || claimed.sessionId !== session.id
          || claimed.groupId !== groupId || claimed.projectId !== projectId || claimed.taskId !== taskId
          || claimed.providerId !== session.providerId || claimed.modelId !== session.modelId || (claimed.switchReason ?? null) !== reason) {
        throw fail('EUNREACHABLE', 'instance: host evidence does not match the active identity and actual model');
      }
      if (stale(employeeId, token)) throw fail('ESTALE', 'instance: superseded by a newer binding');
      const evidence = { instanceId: claimed.instanceId, sessionId: current.id, employeeId, groupId, projectId, taskId,
        providerId: current.providerId, modelId: current.modelId, switchReason: reason };
      verified.set(employeeId, evidence);
      return copy({ ...evidence, verifiedAt: touched() });
    } catch (error) {
      // Only the attempt that still owns the claim may clear evidence; a superseded reply leaves newer state intact.
      if (!stale(employeeId, token)) verified.delete(employeeId);
      throw error;
    }
  }
  async function bindInstance(input = {}) {
    if (!object(input) || Object.keys(input).some((key) => !['employeeId', 'sessionId', 'modelId', 'providerId'].includes(key))) {
      throw fail('EINVAL', 'bindInstance: invalid input');
    }
    const employeeId = input.employeeId;
    id(employeeId, 'bindInstance.employeeId'); id(input.sessionId, 'bindInstance.sessionId');
    if (typeof input.providerId !== 'string' || typeof input.modelId !== 'string'
        || !input.providerId.trim() || !input.modelId.trim() || input.providerId.length > 512 || input.modelId.length > 512) {
      throw fail('EINVAL', 'bindInstance: providerId and modelId are required strings');
    }
    const employee = get(employeeId);
    if (employee.status !== 'active') throw fail('EDISABLED', 'employee: disabled');
    const session = store.getSession(input.sessionId);
    if (session.employeeId !== employeeId || session.providerId !== input.providerId || session.modelId !== input.modelId) {
      throw fail('EIDENTITY', 'bindInstance: actual session does not match requested employee and model');
    }
    return attestInstance({ ...input, groupId: session.groupId, projectId: session.projectId });
  }
  return { create, update, disable, restore, get, list, attestInstance, bindInstance, forget, diagnoseRecipient, resolveRecipient };
}

import {teamConfig} from './team.mjs'
const roster = [
  [1,'开发工程师', '工程开发', '编程、软件开发和调试；交付测试证据。', ['code']],
  [2,'内容创作者', '撰稿', 'Word、论文、公告、公文和报告的写作与排版，核验来源与版式。', ['writing','document']],
  [3,'视觉设计师', '绘图', '负责图件规划、绘制与视觉核验；保留可复现的源数据与产物。', ['drawing', 'design']],
  [4,'信息研究员', '调研', '联网调研、核验来源与整理证据；区分推断与实证。', ['research']],
  [5,'质量审核员', '独立复核', '独立审稿与复验；只读，列出阻断项和证据，不审自己的产物。', ['review']],
  [6,'数据分析师', '建模分析', '数学建模、数据分析、统计、实验与复算；标明口径与未验证假设。', ['modeling']],
  // 07 属于旧排版员，永不复用其会话和历史。
  [8,'演示设计师', '演示设计', 'PPT制作与精修，多份按文件拆给临时助手，统一母版并逐份渲染验证。', ['slides']],
];
export const DEFAULT_EMPLOYEE_COUNT = roster.length + 1;

// Ensures only built-in records. Missing rows are created, existing rows are left alone (renames and disabled
// states survive restarts); restoreDefaults is the single explicit way to put a built-in back to its factory text.
export function ensureDefaultEmployees(directory, { leadId = 'dsh-default-00', providerId = '', modelId = '', restoreDefaults = false } = {}) {
  id(leadId, 'leadId'); text(providerId, 'providerId', 200); text(modelId, 'modelId', 200);
  if (Boolean(providerId) !== Boolean(modelId)) throw fail('EINVAL', 'lead: both providerId and modelId are required');
  if (typeof restoreDefaults !== 'boolean') throw fail('EINVAL', 'restoreDefaults: expected boolean');
  // Accept either the store-level API (getEmployee/createEmployee/updateEmployee) or a plain directory facade.
  const read = directory?.getEmployee ?? directory?.get;
  const add = directory?.createEmployee ?? directory?.create;
  const patch = directory?.updateEmployee ?? directory?.update;
  if (typeof read !== 'function' || typeof add !== 'function' || typeof patch !== 'function') {
    throw fail('EINVAL', 'directory: employee directory required');
  }
  const idFor = (index) => `dsh-default-${index.toString().padStart(2, '0')}`;
  const {names}=teamConfig()
  const rows = [
    { id: idFor(0), name: '主控', role: '主控', note: '拆解协调、核验与交付；结果以实际证据为准。', modelPreferences: [], profile: {
      duties: '负责拆解任务、协调分工、核验证据与最终交付；涉及独立验收时另行安排异源复核。',
      prompt: '你担任主控。明确目标、验收和边界，先协调，再由主控核验实际产物。不得把规划或未实测的结果当作完成。',
      skillPreferences: { enabled: [], disabled: ['talk'] },
    } },
    ...roster.map(([number,name, role, duties, enabled]) => ({ id: idFor(number), name:names[number]||name, role, note: `${role}常驻成员，按需投递。`, modelPreferences: [],
      profile: { duties, prompt: `你担任${role}。${duties}先确认输入与验收，交付真实产物和未验证项。`, skillPreferences: { enabled, disabled: [] } } })),
  ];
  // An empty store throws ENOENT from get(); absence is the normal first-run case, not an error.
  const find = (employeeId) => {
    try {
      return read(employeeId);
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  };
  const keep = (row) => {
    const found = find(row.id);
    if (!found) return add({ ...row });
    if (!restoreDefaults) return found;
    return patch(row.id, { name: row.name, role: row.role, note: row.note, status: 'active',
      modelPreferences: [...row.modelPreferences], profile: copy(row.profile) });
  };
  for (const row of rows) keep(row);
  const ids = new Map(rows.map((row) => [find(row.id)?.name||row.name, row.id]));
  if (leadId !== idFor(0)) {
    // A configured lead is a separate employee; preserve its identity if it shares the built-in title.
    const lead = find(leadId);
    if (!lead) add({ id: leadId, name: '主控', role: '主控', note: '本群主控；职责为拆解协调、核验与交付。', modelPreferences: [],
      profile: { duties: rows[0].profile.duties, prompt: rows[0].profile.prompt, skillPreferences: { enabled: [], disabled: ['talk'] } } });
    ids.set('主控', leadId);
  }
  return { leadId, employees: [...ids.entries()].map(([name, employeeId]) => ({
    employeeId, id: employeeId, name, resident: true, instance: providerId && modelId ? { providerId, modelId } : null,
  })) };
}
