import { randomUUID } from 'node:crypto';
import {
  closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync,
  readFileSync, readdirSync, renameSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

export const CONTRACT_VERSION = 1;
export const STATE_FILE = 'workgroup-state.json';
export const TASK_STATES = Object.freeze(['pending', 'running', 'blocked', 'ended', 'failed']);
export const EXPERIENCE_SCOPES = Object.freeze(['personal', 'project', 'team']);
const STATE_COLLECTIONS = Object.freeze([
  'employees', 'groups', 'projects', 'sessions', 'tasks', 'progress', 'experiences', 'events',
]);

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{1,127}$/;
const clone = (value) => JSON.parse(JSON.stringify(value));
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (code, message) => {
  const error = new Error(message);
  error.code = code;
  return error;
};
const assertId = (value, label) => {
  if (typeof value !== 'string' || !ID_RE.test(value)) {
    throw fail('EINVAL', `${label}: invalid id`);
  }
  return value;
};
const requireText = (value, label, max = 500, trim = false) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw fail('EINVAL', `${label}: expected 1..${max} characters`);
  }
  return trim ? value.trim() : value;
};
const optionalText = (value, label, max = 500) => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > max) {
    throw fail('EINVAL', `${label}: expected at most ${max} characters`);
  }
  return value;
};
const textList = (value, label, max = 2000) => {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || item.length > max)) {
    throw fail('EINVAL', `${label}: expected an array of strings of at most ${max} characters`);
  }
  return [...new Set(value.map((item) => item.trim()).filter(Boolean))];
};

export function emptyState() {
  return {
    version: CONTRACT_VERSION,
    employees: [],
    groups: [],
    projects: [],
    sessions: [],
    tasks: [],
    progress: [],
    experiences: [],
    events: [],
  };
}

const invalidState = (message) => fail('ESTATE', `state: ${message}`);
const stateText = (value, label, { required = false, max = 500 } = {}) => {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw invalidState(`${label}: invalid text`);
  }
  return value;
};
const stateTime = (value, label) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw invalidState(`${label}: invalid timestamp`);
  return value;
};

const strictObject = (value) => isObject(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const INDEX_RE = /^(0|[1-9][0-9]*)$/;
const strictList = (value, label) => {
  const keys = Array.isArray(value) ? Object.keys(value) : null;
  if (keys === null
    || keys.some((key) => !INDEX_RE.test(key) || Number(key) >= value.length)
    || keys.filter((key) => INDEX_RE.test(key)).length !== value.length
    || value.some((item) => typeof item !== 'string' || !item.trim() || item.length > 2000)) {
    throw fail('EINVAL', `${label}: expected non-empty strings`);
  }
  return [...new Set(value.map((item) => item.trim()))];
};
const normalizedProfile = (value, fromState = false) => {
  if (!strictObject(value)) throw fail('EINVAL', 'employee.profile: expected an object');
  const fields = ['avatar', 'duties', 'prompt', 'skillPreferences', 'modelPreferences', 'supplierPreferences', 'groupNotes'];
  if (Object.keys(value).some((key) => !fields.includes(key))) throw fail('EINVAL', 'employee.profile: unknown field');
  const result = {};
  for (const [key, max] of [['avatar', 1024], ['duties', 8000], ['prompt', 16000]]) {
    if (!Object.hasOwn(value, key)) continue;
    if (typeof value[key] !== 'string' || value[key].length > max || (key === 'avatar' && value[key] !== value[key].trim())) {
      throw fail('EINVAL', `employee.profile.${key}: invalid text`);
    }
    result[key] = value[key];
  }
  if (Object.hasOwn(value, 'skillPreferences')) {
    const source = value.skillPreferences;
    if (!strictObject(source) || Object.keys(source).some((key) => !['enabled', 'disabled'].includes(key))) throw fail('EINVAL', 'employee.profile.skillPreferences: invalid');
    result.skillPreferences = { enabled: [], disabled: [] };
    for (const key of ['enabled', 'disabled']) {
      if (!Object.hasOwn(source, key)) throw fail('EINVAL', `employee.profile.skillPreferences.${key}: required`);
      result.skillPreferences[key] = strictList(source[key], `employee.profile.skillPreferences.${key}`);
    }
  }
  for (const key of ['modelPreferences', 'supplierPreferences']) {
    if (!Object.hasOwn(value, key)) continue;
    const source = value[key];
    if (!strictObject(source) || Object.keys(source).some((field) => !['preferred', 'fallbacks', 'locked'].includes(field))) throw fail('EINVAL', `employee.profile.${key}: invalid`);
    result[key] = {};
    for (const field of ['preferred', 'fallbacks']) {
      if (!Object.hasOwn(source, field)) throw fail('EINVAL', `employee.profile.${key}.${field}: required`);
      result[key][field] = strictList(source[field], `employee.profile.${key}.${field}`);
    }
    if (Object.hasOwn(source, 'locked')) {
      if (typeof source.locked !== 'boolean') throw fail('EINVAL', `employee.profile.${key}.locked: invalid`);
      result[key].locked = source.locked;
    }
  }
  if (Object.hasOwn(value, 'groupNotes')) {
    const source = value.groupNotes;
    if (!strictObject(source)) throw fail('EINVAL', 'employee.profile.groupNotes: expected an object');
    result.groupNotes = {};
    for (const [groupId, note] of Object.entries(source)) {
      if (typeof note !== 'string') throw fail('EINVAL', 'employee.profile.groupNotes: invalid text');
      Object.defineProperty(result.groupNotes, groupId, {
        value: optionalText(note, 'employee.profile.groupNotes', 2000),
        enumerable: true, writable: true, configurable: true,
      });
    }
  }
  return result;
};
const assertProfile = (value, groups) => {
  if (value === undefined) return;
  let profile;
  try { profile = normalizedProfile(value, true); } catch { throw invalidState('employee.profile: invalid profile'); }
  for (const key of ['skillPreferences', 'modelPreferences', 'supplierPreferences']) {
    const lists = profile[key];
    if (!lists) continue;
    for (const field of ['enabled', 'disabled', 'preferred', 'fallbacks']) {
      if (lists[field]) stateList(lists[field], `employee.profile.${key}.${field}`);
    }
  }
  for (const groupId of Object.keys(profile.groupNotes ?? {})) {
    if (!groups.has(groupId)) throw invalidState('employee.profile.groupNotes: missing group');
  }
};
const stateList = (value, label) => {
  if (!Array.isArray(value)) throw invalidState(`${label}: expected an array of strings`);
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim() || item !== item.trim() || seen.has(item)) {
      throw invalidState(`${label}: expected canonical unique strings`);
    }
    seen.add(item);
  }
  return value;
};
const stateId = (value, label) => {
  if (typeof value !== 'string' || !ID_RE.test(value)) throw invalidState(`${label}: invalid id`);
  return value;
};
const indexState = (records, label, key = 'id') => {
  const index = new Map();
  for (const [position, record] of records.entries()) {
    if (!isObject(record)) throw invalidState(`${label}[${position}]: expected an object`);
    const id = stateId(record[key], `${label}[${position}].${key}`);
    if (index.has(id)) throw invalidState(`${label}[${position}].${key}: duplicate`);
    index.set(id, record);
  }
  return index;
};

function assertState(state) {
  if (!isObject(state) || state.version !== CONTRACT_VERSION) {
    throw invalidState('unsupported contract version');
  }
  if (Object.keys(state).some((key) => key !== 'version' && !STATE_COLLECTIONS.includes(key))
    || STATE_COLLECTIONS.some((key) => !Object.hasOwn(state, key))) {
    throw invalidState('unexpected fields');
  }
  for (const key of STATE_COLLECTIONS) {
    if (!Array.isArray(state[key])) throw invalidState(`${key}: expected an array`);
  }

  const employees = indexState(state.employees, 'employees');
  const groups = indexState(state.groups, 'groups');
  const projects = indexState(state.projects, 'projects');
  const sessions = indexState(state.sessions, 'sessions');
  const tasks = indexState(state.tasks, 'tasks');
  const progress = indexState(state.progress, 'progress', 'taskId');
  const experiences = indexState(state.experiences, 'experiences');
  const events = indexState(state.events, 'events');

  for (const [position, record] of state.groups.entries()) {
    const label = `groups[${position}]`;
    stateText(record.name, `${label}.name`, { required: true, max: 200 });
    stateTime(record.createdAt, `${label}.createdAt`);
    stateTime(record.updatedAt, `${label}.updatedAt`);
  }
  for (const [position, record] of state.employees.entries()) {
    const label = `employees[${position}]`;
    stateText(record.name, `${label}.name`, { required: true, max: 200 });
    stateText(record.role, `${label}.role`);
    stateText(record.note, `${label}.note`, { max: 2000 });
    stateList(record.modelPreferences, `${label}.modelPreferences`);
    if (!['active', 'disabled'].includes(record.status)) throw invalidState(`${label}.status: invalid`);
    stateTime(record.createdAt, `${label}.createdAt`);
    stateTime(record.updatedAt, `${label}.updatedAt`);
    assertProfile(record.profile, groups);
  }
  for (const [position, record] of state.projects.entries()) {
    const label = `projects[${position}]`;
    if (!groups.has(record.groupId)) throw invalidState(`${label}.groupId: missing group`);
    stateText(record.name, `${label}.name`, { required: true, max: 200 });
    stateTime(record.createdAt, `${label}.createdAt`);
    stateTime(record.updatedAt, `${label}.updatedAt`);
    if (record.providerId !== undefined) stateText(record.providerId, `${label}.providerId`, { required: true, max: 512 });
    if (record.modelId !== undefined) stateText(record.modelId, `${label}.modelId`, { required: true, max: 512 });
    if (record.switchReason !== undefined) stateText(record.switchReason, `${label}.switchReason`, { max: 2000 });
  }
  for (const [position, record] of state.sessions.entries()) {
    const label = `sessions[${position}]`;
    if (!employees.has(record.employeeId)) throw invalidState(`${label}.employeeId: missing employee`);
    const group = groups.get(record.groupId);
    if (!group) throw invalidState(`${label}.groupId: missing group`);
    if (record.projectId !== null) {
      const project = projects.get(record.projectId);
      if (!project) throw invalidState(`${label}.projectId: missing project`);
      if (project.groupId !== record.groupId) throw invalidState(`${label}.projectId: project group mismatch`);
    }
    stateText(record.title, `${label}.title`, { max: 200 });
    if (record.status !== 'open') throw invalidState(`${label}.status: invalid`);
    stateTime(record.createdAt, `${label}.createdAt`);
    stateTime(record.updatedAt, `${label}.updatedAt`);
  }
  for (const [position, record] of state.tasks.entries()) {
    const label = `tasks[${position}]`;
    const owner = sessions.get(record.sessionId);
    if (!owner) throw invalidState(`${label}.sessionId: missing session`);
    if (record.employeeId !== owner.employeeId) throw invalidState(`${label}.employeeId: owner mismatch`);
    if (record.groupId !== owner.groupId) throw invalidState(`${label}.groupId: owner mismatch`);
    if (record.projectId !== owner.projectId) throw invalidState(`${label}.projectId: owner mismatch`);
    stateText(record.title, `${label}.title`, { required: true, max: 200 });
    if (record.status !== 'pending') throw invalidState(`${label}.status: invalid`);
    stateTime(record.createdAt, `${label}.createdAt`);
    stateTime(record.updatedAt, `${label}.updatedAt`);
  }
  for (const [position, record] of state.sessions.entries()) {
    const label = `sessions[${position}]`;
    if (record.parentTaskId !== null) {
      const parent = tasks.get(record.parentTaskId);
      if (!parent) throw invalidState(`${label}.parentTaskId: missing task`);
      if (parent.groupId !== record.groupId || parent.employeeId !== record.employeeId) {
        throw invalidState(`${label}.parentTaskId: owner mismatch`);
      }
      if (parent.projectId !== record.projectId) {
        throw invalidState(`${label}.parentTaskId: project mismatch`);
      }
    }
  }
  for (const [position, record] of state.tasks.entries()) {
    const label = `tasks[${position}]`;
    if (record.parentId !== null) {
      const parent = tasks.get(record.parentId);
      if (!parent) throw invalidState(`${label}.parentId: missing task`);
      if (parent.groupId !== record.groupId) throw invalidState(`${label}.parentId: group mismatch`);
      if (parent.projectId !== record.projectId) throw invalidState(`${label}.parentId: project mismatch`);
    }
  }
  for (const [position, record] of state.progress.entries()) {
    const label = `progress[${position}]`;
    if (!tasks.has(record.taskId)) throw invalidState(`${label}.taskId: missing task`);
    if (!TASK_STATES.includes(record.state)) throw invalidState(`${label}.state: invalid`);
    stateList(record.completedItems, `${label}.completedItems`);
    if (!Number.isInteger(record.completed) || record.completed !== record.completedItems.length) {
      throw invalidState(`${label}.completed: does not match completedItems`);
    }
    if (record.total !== null && (!Number.isInteger(record.total) || record.total < 0)) {
      throw invalidState(`${label}.total: invalid`);
    }
    if (record.total !== null && record.completed > record.total) {
      throw invalidState(`${label}.completed: exceeds total`);
    }
    if (record.currentSeq !== null && (!Number.isInteger(record.currentSeq) || record.currentSeq < 0)) {
      throw invalidState(`${label}.currentSeq: invalid`);
    }
    if (record.total !== null && record.currentSeq !== null && record.currentSeq > record.total) {
      throw invalidState(`${label}.currentSeq: exceeds total`);
    }
    stateText(record.currentAction, `${label}.currentAction`);
    if (record.blockedReason !== null) {
      stateText(record.blockedReason, `${label}.blockedReason`, { required: true });
    }
    stateTime(record.updatedAt, `${label}.updatedAt`);
  }
  for (const [position, record] of state.experiences.entries()) {
    const label = `experiences[${position}]`;
    if (!employees.has(record.employeeId)) throw invalidState(`${label}.employeeId: missing employee`);
    if (!EXPERIENCE_SCOPES.includes(record.scope)) throw invalidState(`${label}.scope: invalid`);
    if (record.projectId !== null && !projects.has(record.projectId)) {
      throw invalidState(`${label}.projectId: missing project`);
    }
    if (record.scope === 'project' && record.projectId === null) {
      throw invalidState(`${label}.projectId: required for project scope`);
    }
    if (!['active', 'inactive'].includes(record.status)) throw invalidState(`${label}.status: invalid`);
    stateText(record.text, `${label}.text`, { required: true, max: 8000 });
    stateList(record.tags, `${label}.tags`);
    stateTime(record.createdAt, `${label}.createdAt`);
    stateTime(record.updatedAt, `${label}.updatedAt`);
    if (record.status === 'inactive') {
      stateText(record.invalidatedReason, `${label}.invalidatedReason`, { max: 2000 });
    }
  }
  const idempotencyKeys = new Set();
  for (const [position, record] of state.events.entries()) {
    const label = `events[${position}]`;
    if (record.seq !== position + 1 || record.id !== `evt_${position + 1}`) {
      throw invalidState(`${label}: non-contiguous sequence`);
    }
    stateText(record.type, `${label}.type`, { required: true, max: 120 });
    stateTime(record.at, `${label}.at`);
    if (!isObject(record.data)) throw invalidState(`${label}.data: expected an object`);
    if (record.idempotencyKey !== null) {
      stateText(record.idempotencyKey, `${label}.idempotencyKey`, { required: true, max: 200 });
      if (idempotencyKeys.has(record.idempotencyKey)) throw invalidState(`${label}.idempotencyKey: duplicate`);
      idempotencyKeys.add(record.idempotencyKey);
    }
    if (record.actorEmployeeId !== null && !employees.has(record.actorEmployeeId)) {
      throw invalidState(`${label}.actorEmployeeId: missing employee`);
    }
    if (record.groupId !== null && !groups.has(record.groupId)) {
      throw invalidState(`${label}.groupId: missing group`);
    }
    const project = record.projectId === null ? null : projects.get(record.projectId);
    if (record.projectId !== null && !project) throw invalidState(`${label}.projectId: missing project`);
    if (project && record.groupId !== project.groupId) {
      throw invalidState(`${label}.projectId: group mismatch`);
    }
    const linkedSession = record.sessionId === null ? null : sessions.get(record.sessionId);
    if (record.sessionId !== null && !linkedSession) throw invalidState(`${label}.sessionId: missing session`);
    const linkedTask = record.taskId === null ? null : tasks.get(record.taskId);
    if (record.taskId !== null && !linkedTask) throw invalidState(`${label}.taskId: missing task`);
    if (linkedTask) {
      if (record.sessionId !== linkedTask.sessionId || record.groupId !== linkedTask.groupId
        || record.projectId !== linkedTask.projectId
        || (record.actorEmployeeId !== null && record.actorEmployeeId !== linkedTask.employeeId)) {
        throw invalidState(`${label}: task ownership mismatch`);
      }
    }
    if (linkedSession) {
      if (record.groupId !== linkedSession.groupId || record.projectId !== linkedSession.projectId
        || (record.actorEmployeeId !== null && record.actorEmployeeId !== linkedSession.employeeId)) {
        throw invalidState(`${label}: session ownership mismatch`);
      }
    }
  }
  return state;
}

function emptyLegacy() {
  return {
    origin: 'legacy', readOnly: true,
    employees: [], sessions: [], tasks: [], events: [], warnings: [],
  };
}

// room3/history.mjs archives each root session under storages/workgroup-desk.
// This adapter only derives read-only views; it never calls archive or repairs files.
export function readLegacy(home) {
  const out = emptyLegacy();
  if (typeof home !== 'string' || !home.trim()) return out;
  const directory = join(home, 'storages', 'workgroup-desk');
  if (!existsSync(directory)) return out;
  let stat;
  try {
    stat = lstatSync(directory);
  } catch {
    out.warnings.push('legacy directory could not be inspected');
    return out;
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    out.warnings.push('legacy directory is not a regular directory');
    return out;
  }
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    out.warnings.push('legacy directory could not be read');
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!entry.name.endsWith('.json') || entry.isSymbolicLink() || !entry.isFile()) continue;
    try {
      const file = join(directory, entry.name);
      const fileStat = lstatSync(file);
      if (fileStat.isSymbolicLink() || !fileStat.isFile()) continue;
      const archive = JSON.parse(readFileSync(file, 'utf8'));
      if (!isObject(archive) || typeof archive.root !== 'string' || !Array.isArray(archive.items)) {
        out.warnings.push(`${entry.name}: unsupported archive shape`);
        continue;
      }
      const sessionId = `legacy-session:${archive.root}`;
      if (!out.sessions.some((session) => session.id === sessionId)) {
        out.sessions.push({
          id: sessionId, legacyId: archive.root, origin: 'legacy', readOnly: true,
          employeeId: null, groupId: null, projectId: null,
        });
      }
      for (const [index, item] of archive.items.entries()) {
        if (!isObject(item)) continue;
        const at = Number.isFinite(Number(item.at)) ? Number(item.at) : 0;
        let taskId = null;
        if (typeof item.task === 'string' && item.task) {
          taskId = `legacy-task:${archive.root}:${item.task}`;
          if (!out.tasks.some((task) => task.id === taskId)) {
            out.tasks.push({
              id: taskId, legacyId: item.task, sessionId, parentId: null,
              title: item.kind === 'start' && typeof item.text === 'string' ? item.text : '',
              origin: 'legacy', readOnly: true,
              status: item.kind === 'state' && typeof item.phase === 'string' ? item.phase : 'unknown',
            });
          }
        }
        let employeeId = null;
        if (item.kind === 'member' && typeof item.sid === 'string' && item.sid) {
          employeeId = `legacy-employee:${item.sid}`;
          if (!out.employees.some((employee) => employee.id === employeeId)) {
            out.employees.push({
              id: employeeId, legacySessionId: item.sid, origin: 'legacy', readOnly: true,
              name: typeof item.text === 'string' ? item.text : '',
              role: typeof item.role === 'string' ? item.role : '',
            });
          }
        }
        out.events.push({
          seq: out.events.length + 1,
          id: `legacy-event:${archive.root}:${typeof item.id === 'string' ? item.id : String(index)}`,
          type: `legacy/${typeof item.kind === 'string' ? item.kind : 'item'}`,
          at, employeeId, sessionId, taskId, origin: 'legacy', readOnly: true,
          data: { text: typeof item.text === 'string' ? item.text : '' },
        });
      }
    } catch (error) {
      out.warnings.push(`${entry.name}: ${error.code || error.name || 'invalid'}`);
    }
  }
  return out;
}

function atomicWrite(root, state) {
  mkdirSync(root, { recursive: true });
  const file = join(root, STATE_FILE);
  const temporary = join(root, `.${STATE_FILE}.${process.pid}.${randomUUID()}.tmp`);
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    writeFileSync(fd, JSON.stringify(state), 'utf8');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, file);
}

function loadState(root) {
  const file = join(root, STATE_FILE);
  let stat;
  try {
    stat = lstatSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return emptyState();
    throw fail('ESTATE', `state: cannot inspect (${error.code || error.name})`);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) throw fail('ESTATE', 'state path must be a regular file');
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw fail('ESTATE', `state: cannot parse (${error.code || error.name})`);
  }
  return clone(assertState(parsed));
}

export function openStore(options = {}) {
  const { root, legacyHome = null } = options;
  if (typeof root !== 'string' || !root.trim()) throw fail('EINVAL', 'root: expected a directory path');
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const newId = typeof options.newId === 'function'
    ? options.newId
    : (prefix) => `${prefix}_${randomUUID().replace(/-/g, '')}`;
  const legacy = readLegacy(legacyHome);
  let state = loadState(root);
  const touch = () => Number(now());
  const save = () => atomicWrite(root, state);
  const find = (collection, id, label) => {
    assertId(id, label);
    const found = state[collection].find((item) => item.id === id);
    if (!found) throw fail('ENOENT', `${label}: not found`);
    return found;
  };
  const employee = (id) => find('employees', id, 'employee');
  const group = (id) => find('groups', id, 'group');
  const project = (id) => find('projects', id, 'project');
  const session = (id) => find('sessions', id, 'session');
  const task = (id) => find('tasks', id, 'task');
  const matches = (item, filters) => Object.entries(filters)
    .every(([key, value]) => value === undefined || item[key] === value);

  function createEmployee(input = {}) {
    if (!strictObject(input)) throw fail('EINVAL', 'employee: expected an object');
    if (Object.keys(input).some((key) => !['name', 'profile', 'status', 'id', 'role', 'note', 'modelPreferences'].includes(key))) throw fail('EINVAL', 'employee: unknown field');
    const id = input.id === undefined ? newId('emp') : assertId(input.id, 'employee.id');
    if (state.employees.some((item) => item.id === id)) throw fail('EDUPLICATE', 'employee.id: already exists');
    const status = input.status ?? 'active';
    if (!['active', 'disabled'].includes(status)) throw fail('EINVAL', 'employee.status: invalid');
    const at = touch();
    const record = {
      id, name: requireText(input.name, 'employee.name', 200), role: optionalText(input.role, 'employee.role'),
      note: optionalText(input.note, 'employee.note', 2000),
      modelPreferences: textList(input.modelPreferences ?? [], 'employee.modelPreferences'),
      status, createdAt: at, updatedAt: at,
    };
    if (Object.hasOwn(input, 'profile')) {
      const profile = normalizedProfile(input.profile);
      for (const groupId of Object.keys(profile.groupNotes ?? {})) group(groupId);
      record.profile = profile;
    }
    state.employees.push(record);
    save();
    return clone(record);
  }

  function updateEmployee(id, patch = {}) {
    const record = employee(id);
    const allowed = new Set(['name', 'status', 'profile', 'role', 'note', 'modelPreferences']);
    if (!strictObject(patch) || Object.keys(patch).some((key) => !allowed.has(key))) {
      throw fail('EINVAL', 'employee patch: unsupported field');
    }
    const next = { ...record };
    if (Object.hasOwn(patch, 'name')) next.name = requireText(patch.name, 'employee.name', 200);
    if (Object.hasOwn(patch, 'role')) next.role = optionalText(patch.role, 'employee.role');
    if (Object.hasOwn(patch, 'note')) next.note = optionalText(patch.note, 'employee.note', 2000);
    if (Object.hasOwn(patch, 'modelPreferences')) next.modelPreferences = textList(patch.modelPreferences, 'employee.modelPreferences');
    if (Object.hasOwn(patch, 'profile')) {
      if (patch.profile === undefined) throw fail('EINVAL', 'employee.profile: expected an object');
      next.profile = normalizedProfile(patch.profile);
      for (const groupId of Object.keys(next.profile.groupNotes ?? {})) group(groupId);
    }
    if (Object.hasOwn(patch, 'status')) {
      if (!['active', 'disabled'].includes(patch.status)) throw fail('EINVAL', 'employee.status: invalid');
      next.status = patch.status;
    }
    Object.assign(record, next, { updatedAt: touch() });
    save();
    return clone(record);
  }

  function createGroup(input = {}) {
    const id = input.id === undefined ? newId('grp') : assertId(input.id, 'group.id');
    if (state.groups.some((item) => item.id === id)) throw fail('EDUPLICATE', 'group.id: already exists');
    const at = touch();
    const record = { id, name: requireText(input.name, 'group.name', 200), createdAt: at, updatedAt: at };
    state.groups.push(record);
    save();
    return clone(record);
  }

  function createProject(input = {}) {
    const id = input.id === undefined ? newId('prj') : assertId(input.id, 'project.id');
    if (state.projects.some((item) => item.id === id)) throw fail('EDUPLICATE', 'project.id: already exists');
    group(input.groupId);
    const at = touch();
    const record = {
      id, groupId: input.groupId, name: requireText(input.name, 'project.name', 200), createdAt: at, updatedAt: at,
    };
    state.projects.push(record);
    save();
    return clone(record);
  }

  function createSession(input = {}) {
    if (!strictObject(input)) throw fail('EINVAL', 'session: expected an object');
    if (Object.keys(input).some((key) => !['id', 'employeeId', 'groupId', 'projectId', 'parentTaskId', 'title', 'providerId', 'modelId', 'switchReason'].includes(key))) throw fail('EINVAL', 'session: unknown field');
    const id = input.id === undefined ? newId('ses') : assertId(input.id, 'session.id');
    if (state.sessions.some((item) => item.id === id)) throw fail('EDUPLICATE', 'session.id: already exists');
    employee(input.employeeId);
    group(input.groupId);
    if (input.projectId !== undefined && input.projectId !== null) {
      const linked = project(input.projectId);
      if (linked.groupId !== input.groupId) throw fail('EGROUP', 'session.projectId: project belongs to another group');
    }
    if (input.parentTaskId !== undefined && input.parentTaskId !== null) {
      const parent = task(input.parentTaskId);
      if (parent.groupId !== input.groupId) throw fail('EGROUP', 'session.parentTaskId: parent belongs to another group');
      if (parent.employeeId !== input.employeeId) {
        throw fail('EIDENTITY', 'session.parentTaskId: parent belongs to another employee');
      }
      if (parent.projectId !== (input.projectId ?? null)) {
        throw fail('EIDENTITY', 'session.parentTaskId: parent belongs to another project');
      }
    }
    const at = touch();
    const record = {
      id, employeeId: input.employeeId, groupId: input.groupId, projectId: input.projectId ?? null,
      parentTaskId: input.parentTaskId ?? null, title: optionalText(input.title, 'session.title', 200),
      status: 'open', createdAt: at, updatedAt: at,
    };
    for (const field of ['providerId', 'modelId']) {
      if (Object.hasOwn(input, field)) record[field] = requireText(input[field], `session.${field}`, 512, true).trim();
    }
    if ((record.providerId === undefined) !== (record.modelId === undefined)) throw fail('EINVAL', 'session model binding: providerId and modelId must be paired');
    if (Object.hasOwn(input, 'switchReason')) record.switchReason = optionalText(input.switchReason, 'session.switchReason', 2000);
    state.sessions.push(record);
    save();
    return clone(record);
  }

  function createTask(input = {}) {
    const id = input.id === undefined ? newId('task') : assertId(input.id, 'task.id');
    if (state.tasks.some((item) => item.id === id)) throw fail('EDUPLICATE', 'task.id: already exists');
    const owner = session(input.sessionId);
    if (input.employeeId !== undefined && input.employeeId !== owner.employeeId) {
      throw fail('EIDENTITY', 'task.employeeId: must equal session owner');
    }
    if (input.parentId !== undefined && input.parentId !== null) {
      const parent = task(input.parentId);
      if (parent.groupId !== owner.groupId) throw fail('EGROUP', 'task.parentId: parent belongs to another group');
      if (parent.projectId !== owner.projectId) {
        throw fail('EIDENTITY', 'task.parentId: parent belongs to another project');
      }
    }
    const at = touch();
    const record = {
      id, parentId: input.parentId ?? null, sessionId: owner.id, employeeId: owner.employeeId,
      groupId: owner.groupId, projectId: owner.projectId,
      title: requireText(input.title, 'task.title', 200), status: 'pending', createdAt: at, updatedAt: at,
    };
    state.tasks.push(record);
    save();
    return clone(record);
  }

  function reportProgress(taskId, input = {}) {
    task(taskId);
    const progressState = input.state ?? 'running';
    if (!TASK_STATES.includes(progressState)) throw fail('EINVAL', 'progress.state: invalid');
    const completedItems = textList(input.completedItems ?? [], 'progress.completedItems');
    const total = input.total ?? null;
    if (total !== null && (!Number.isInteger(total) || total < 0)) throw fail('EINVAL', 'progress.total: invalid');
    if (total !== null && completedItems.length > total) throw fail('EINVAL', 'progress: completed exceeds total');
    const currentSeq = input.currentSeq ?? null;
    if (currentSeq !== null && (!Number.isInteger(currentSeq) || currentSeq < 0)) {
      throw fail('EINVAL', 'progress.currentSeq: invalid');
    }
    if (total !== null && currentSeq !== null && currentSeq > total) {
      throw fail('EINVAL', 'progress.currentSeq: exceeds total');
    }
    const record = {
      taskId, state: progressState, completed: completedItems.length, total, completedItems,
      currentSeq, currentAction: optionalText(input.currentAction, 'progress.currentAction'),
      blockedReason: input.blockedReason == null ? null : requireText(input.blockedReason, 'progress.blockedReason'),
      updatedAt: touch(),
    };
    const index = state.progress.findIndex((item) => item.taskId === taskId);
    if (index === -1) state.progress.push(record); else state.progress[index] = record;
    save();
    return clone(record);
  }

  function addExperience(input = {}) {
    const id = input.id === undefined ? newId('exp') : assertId(input.id, 'experience.id');
    if (state.experiences.some((item) => item.id === id)) throw fail('EDUPLICATE', 'experience.id: already exists');
    employee(input.employeeId);
    const scope = input.scope ?? 'personal';
    if (!EXPERIENCE_SCOPES.includes(scope)) throw fail('EINVAL', 'experience.scope: invalid');
    const projectId = input.projectId ?? null;
    if (projectId !== null) project(projectId);
    if (scope === 'project' && projectId === null) throw fail('EINVAL', 'experience.projectId: required for project scope');
    const at = touch();
    const record = {
      id, employeeId: input.employeeId, projectId, scope,
      text: requireText(input.text, 'experience.text', 8000),
      tags: textList(input.tags ?? [], 'experience.tags'),
      status: 'active', createdAt: at, updatedAt: at,
    };
    state.experiences.push(record);
    save();
    return clone(record);
  }

  function listExperiences(filters = {}) {
    const { employeeId = null, projectId = null, scope = null, includeInactive = false } = filters;
    if (employeeId !== null) employee(employeeId);
    if (projectId !== null) project(projectId);
    if (scope !== null && !EXPERIENCE_SCOPES.includes(scope)) throw fail('EINVAL', 'experience.scope: invalid');
    if (scope === 'personal' && employeeId === null) throw fail('EIDENTITY', 'personal experience requires employeeId');
    if (scope === 'project' && projectId === null) throw fail('EINVAL', 'project experience requires projectId');
    const inProject = (item) => item.projectId === null || item.projectId === projectId;
    return clone(state.experiences.filter((item) => {
      if (!includeInactive && item.status !== 'active') return false;
      if (scope !== null && item.scope !== scope) return false;
      if (item.scope === 'personal') {
        return employeeId !== null && item.employeeId === employeeId && inProject(item);
      }
      if (item.scope === 'project') return projectId !== null && item.projectId === projectId;
      return inProject(item);
    }));
  }

  function invalidateExperience(id, input = {}) {
    const record = find('experiences', id, 'experience');
    const reason = optionalText(input.reason, 'experience.reason', 2000);
    record.status = 'inactive';
    record.invalidatedReason = reason;
    record.updatedAt = touch();
    save();
    return clone(record);
  }

  function emitEvent(input = {}) {
    if (input.idempotencyKey !== undefined && input.idempotencyKey !== null) {
      if (typeof input.idempotencyKey !== 'string' || !input.idempotencyKey || input.idempotencyKey.length > 200) {
        throw fail('EINVAL', 'event.idempotencyKey: invalid');
      }
      const prior = state.events.find((item) => item.idempotencyKey === input.idempotencyKey);
      if (prior) return clone(prior);
    }
    const type = requireText(input.type, 'event.type', 120);
    const linkedTask = input.taskId == null ? null : task(input.taskId);
    const linkedSession = input.sessionId == null
      ? (linkedTask ? session(linkedTask.sessionId) : null)
      : session(input.sessionId);
    if (linkedTask && linkedTask.sessionId !== linkedSession.id) {
      throw fail('EIDENTITY', 'event.taskId: task belongs to another session');
    }
    if (input.actorEmployeeId != null) employee(input.actorEmployeeId);
    if (input.groupId != null) group(input.groupId);
    if (input.projectId != null) project(input.projectId);
    if (input.data !== undefined && !isObject(input.data)) throw fail('EINVAL', 'event.data: expected an object');
    if (linkedTask && input.actorEmployeeId != null && input.actorEmployeeId !== linkedTask.employeeId) {
      throw fail('EIDENTITY', 'event.actorEmployeeId: must equal task owner');
    }
    if (linkedSession && input.actorEmployeeId != null && input.actorEmployeeId !== linkedSession.employeeId) {
      throw fail('EIDENTITY', 'event.actorEmployeeId: must equal session owner');
    }
    if (linkedTask && input.groupId != null && input.groupId !== linkedTask.groupId) {
      throw fail('EGROUP', 'event.groupId: must equal task group');
    }
    if (linkedSession && input.groupId != null && input.groupId !== linkedSession.groupId) {
      throw fail('EGROUP', 'event.groupId: must equal session group');
    }
    if (linkedTask && input.projectId != null && input.projectId !== linkedTask.projectId) {
      throw fail('EIDENTITY', 'event.projectId: must equal task project');
    }
    if (linkedSession && input.projectId != null && input.projectId !== linkedSession.projectId) {
      throw fail('EIDENTITY', 'event.projectId: must equal session project');
    }
    const actorEmployeeId = input.actorEmployeeId ?? linkedTask?.employeeId ?? null;
    const linkedProject = input.projectId == null ? null : project(input.projectId);
    const groupId = input.groupId ?? linkedTask?.groupId ?? linkedSession?.groupId ?? linkedProject?.groupId ?? null;
    if (linkedProject && groupId !== linkedProject.groupId) {
      throw fail('EGROUP', 'event.projectId: project belongs to another group');
    }
    const projectId = input.projectId ?? linkedTask?.projectId ?? linkedSession?.projectId ?? null;
    const at = input.at ?? touch();
    if (!Number.isFinite(at)) throw fail('EINVAL', 'event.at: invalid');
    const seq = state.events.length ? state.events[state.events.length - 1].seq + 1 : 1;
    const record = {
      seq, id: `evt_${seq}`, type, at, idempotencyKey: input.idempotencyKey ?? null,
      actorEmployeeId, groupId, projectId,
      sessionId: linkedSession?.id ?? null, taskId: linkedTask?.id ?? null, data: clone(input.data ?? {}),
    };
    state.events.push(record);
    save();
    return clone(record);
  }

  function listEvents(filters = {}) {
    const { afterSeq = 0, type = null, groupId = null, projectId = null, employeeId = null,
      sessionId = null, taskId = null } = filters;
    if (!Number.isInteger(afterSeq) || afterSeq < 0) throw fail('EINVAL', 'events.afterSeq: invalid');
    return clone(state.events.filter((item) => item.seq > afterSeq
      && (type === null || item.type === type)
      && (groupId === null || item.groupId === groupId)
      && (projectId === null || item.projectId === projectId)
      && (employeeId === null || item.actorEmployeeId === employeeId)
      && (sessionId === null || item.sessionId === sessionId)
      && (taskId === null || item.taskId === taskId)));
  }

  function snapshot() {
    return clone(state);
  }

  function restore(next) {
    let draft;
    try {
      draft = clone(assertState(next));
    } catch (error) {
      if (error.code === 'ESTATE') throw error;
      throw fail('ESTATE', 'state: invalid snapshot');
    }
    const previous = state;
    state = draft;
    try { save(); } catch (error) { state = previous; throw error; }
    return snapshot();
  }

  // Each write runs against a private draft; a rejected or unsaved draft never replaces live state.
  const mutate = (operation) => (...args) => {
    const previous = state;
    const draft = clone(state);
    state = draft;
    try {
      return operation(...args);
    } catch (error) {
      state = previous;
      throw error;
    }
  };

  return {
    root, get legacy() { return clone(legacy); },
    createEmployee: mutate(createEmployee), updateEmployee: mutate(updateEmployee), getEmployee: (id) => clone(employee(id)),
    listEmployees: () => clone(state.employees),
    createGroup: mutate(createGroup), getGroup: (id) => clone(group(id)), listGroups: () => clone(state.groups),
    createProject: mutate(createProject), getProject: (id) => clone(project(id)),
    listProjects: (filters = {}) => clone(state.projects.filter((item) => matches(item, { groupId: filters.groupId }))),
    createSession: mutate(createSession), getSession: (id) => clone(session(id)),
    refreshRoute: mutate((id, route) => {
      const s = session(id);
      const providerId = requireText(route.providerId, 'providerId', 512, true).trim();
      const modelId = requireText(route.modelId, 'modelId', 512, true).trim();
      s.switchReason = `宿主重新核实：${s.providerId}/${s.modelId}`;
      Object.assign(s, { providerId, modelId, updatedAt: touch() });
      save();
    }),
    listSessions: (filters = {}) => clone(state.sessions.filter((item) => matches(item, {
      employeeId: filters.employeeId, groupId: filters.groupId, projectId: filters.projectId,
    }))),
    createTask: mutate(createTask), getTask: (id) => clone(task(id)),
    listTasks: (filters = {}) => clone(state.tasks.filter((item) => matches(item, {
      sessionId: filters.sessionId, employeeId: filters.employeeId, groupId: filters.groupId,
      projectId: filters.projectId, parentId: filters.parentId,
    }))),
    reportProgress: mutate(reportProgress),
    getProgress: (taskId) => {
      task(taskId);
      const found = state.progress.find((item) => item.taskId === taskId);
      return found ? clone(found) : null;
    },
    listProgress: (filters = {}) => clone(state.progress.filter((item) => matches(item, {
      taskId: filters.taskId, state: filters.state,
    }))),
    addExperience: mutate(addExperience), listExperiences, invalidateExperience: mutate(invalidateExperience),
    emitEvent: mutate(emitEvent), listEvents,
    read: () => clone(state),
    snapshot, restore: mutate(restore),
  };
}
