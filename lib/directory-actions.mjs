// M2: employee directory management adapter.
//
// It exposes a fixed whitelist of actions over the B1 directory facade and the public contract store,
// returns only the minimum public fields, and never mutates store state directly. Profile writes go
// through the contract store on purpose: the B1 facade loses profile.skillPreferences lists (see the
// M1 report), so a facade-only write would silently destroy skill.preferences or throw.
//
// Host permissions are injected at construction time ({ authorize }); a request can never assert its
// own permissions, roles, credentials, trust bindings or dispatch state.
import { ensureDefaultEmployees } from './employees.mjs';

export const DIRECTORY_ACTIONS = Object.freeze([
  'list', 'view', 'create', 'rename', 'editProfile', 'setGroupNote', 'disable', 'restore', 'init', 'restoreDefaults',
]);
export const WRITE_ACTIONS = Object.freeze(['create', 'rename', 'editProfile', 'setGroupNote', 'disable', 'restore', 'init', 'restoreDefaults']);

/** Host grants the runtime cannot infer from a request body. */
export const HOST_GRANTS = Object.freeze({
  create: 'directory.create (add a member)',
  edit: 'directory.edit (rename, avatar, duties, prompt, group note)',
  status: 'directory.status (enable or disable a member)',
  init: 'directory.init (seed built-in members or restore their factory text)',
});

export const WRITABLE_FIELDS = Object.freeze({
  create: ['id', 'name', 'role', 'note', 'avatar', 'duties', 'prompt'],
  rename: ['employeeId', 'name'],
  editProfile: ['employeeId', 'avatar', 'duties', 'prompt'],
  setGroupNote: ['employeeId', 'groupId', 'note'],
});

/** Fields the adapter deliberately refuses even though the store could hold them. */
export const REFUSED_FIELDS = Object.freeze([
  'status (use disable/restore)', 'profile.skillPreferences', 'profile.modelPreferences', 'profile.supplierPreferences',
  'profile.groupNotes (use setGroupNote)', 'providerId', 'modelId', 'instanceId', 'permissions', 'role of trust',
  'credentials', 'dispatch state',
]);

export const LIST_FIELDS = Object.freeze(['id', 'name', 'displayName', 'role', 'status']);
export const VIEW_FIELDS = Object.freeze([
  'id', 'name', 'role', 'note', 'status', 'displayName', 'avatar', 'duties', 'prompt', 'groupNote',
  'skillPreferences', 'modelPreferences', 'supplierPreferences',
]);

const PROFILE_FIELDS = ['avatar', 'duties', 'prompt', 'skillPreferences', 'modelPreferences', 'supplierPreferences', 'groupNotes'];
const SELF_ASSERTED = ['permissions', 'permission', 'roles', 'actor', 'token', 'credential', 'credentials', 'scope', 'grant', 'grants'];
const BUILTIN_PREFIX = 'dsh-default-';
const BUILTIN_IDS = Object.freeze(Array.from({ length: 9 }, (_, index) => `${BUILTIN_PREFIX}${String(index).padStart(2, '0')}`));
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{1,127}$/;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const clone = (value) => JSON.parse(JSON.stringify(value));
const fail = (code, message) => Object.assign(new Error(message), { code });
const idOf = (value, label) => {
  if (typeof value !== 'string' || !ID_RE.test(value)) throw fail('EINVAL', `${label}: invalid id`);
  return value;
};

const invalid = (action, code, message) => ({ ok: false, action, status: 'invalid', code, message });
const denied = (action, need) => ({ ok: false, action, status: 'denied', code: 'EAUTH', need });
const unsupported = (action, code, need) => ({ ok: false, action, status: 'unsupported', code, need });
const failed = (action, code, message) => ({ ok: false, action, status: 'failed', code, message });

const classify = (action, error) => {
  const code = (error && error.code) || 'EFAILED';
  const message = (error && error.message) || String(error);
  if (['EINVAL', 'EDUPLICATE', 'ENOENT', 'EIDENTITY', 'ESTATE', 'ESCOPE', 'EGROUP'].includes(code)) return invalid(action, code, message);
  return failed(action, code, message);
};

const strictKeys = (input, allowed, label) => {
  if (!isObject(input)) throw fail('EINVAL', `${label}: expected an object`);
  const keys = Object.keys(input);
  const selfAsserted = keys.filter((key) => SELF_ASSERTED.includes(key));
  if (selfAsserted.length) throw fail('EAUTH', `${label}: permissions cannot be asserted by the request (${selfAsserted.join(', ')})`);
  const extra = keys.filter((key) => !allowed.includes(key));
  if (extra.length) throw fail('EINVAL', `${label}: unsupported field(s): ${extra.join(', ')}`);
};

const profileOf = (employee) => {
  const source = isObject(employee) && isObject(employee.profile) ? employee.profile : {};
  const profile = {};
  for (const key of PROFILE_FIELDS) if (source[key] !== undefined) profile[key] = clone(source[key]);
  return profile;
};

/**
 * Creates the directory management adapter.
 *
 * @param {object} options
 * @param {object} options.directory       B1 employees facade (list/get required).
 * @param {object|null} [options.store]    Open contract store; required for profile, group-note, init and restore.
 * @param {Function|null} [options.authorize] Host permission port: ({ action, targetEmployeeId, groupId }) => boolean, synchronous.
 * @param {string|null} [options.groupId]  Scoped group for display names and group notes.
 * @param {Function} [options.now]         Time source for the authorization envelope.
 * Without an injected authorize the adapter is read-only: every write returns denied (EAUTH).
 */
export function createDirectoryActions({ directory, store = null, authorize = null, groupId = null, now = () => new Date().toISOString() } = {}) {
  if (!directory || typeof directory.list !== 'function' || typeof directory.get !== 'function') {
    throw fail('ECONTRACT', 'directory: a facade with list() and get() is required');
  }
  if (groupId !== null) idOf(groupId, 'groupId');
  if (groupId !== null) {
    if (!store || typeof store.getGroup !== 'function') throw fail('ECONTRACT', 'store.getGroup is required when a group scope is set');
    store.getGroup(groupId);
  }
  const hasStore = store !== null && typeof store === 'object';
  const canWrite = (capability) => hasStore && typeof store[capability] === 'function';

  function grant(action, targetEmployeeId = null) {
    if (typeof authorize !== 'function') {
      return denied(action, ['authorize({ action, targetEmployeeId, groupId }) injected by the host']);
    }
    let verdict;
    try {
      verdict = authorize({ action, targetEmployeeId, groupId, at: now() });
    } catch (error) {
      return denied(action, ['authorize must answer synchronously']);
    }
    if (verdict && typeof verdict.then === 'function') return denied(action, ['authorize must answer synchronously']);
    if (verdict !== true) return denied(action, [`host grant for ${action}`]);
    return null;
  }

  const readback = (employeeId) => {
    try {
      return directory.get(employeeId);
    } catch {
      return null;
    }
  };

  function publicView(employee) {
    const profile = profileOf(employee);
    const notes = isObject(profile.groupNotes) ? profile.groupNotes : {};
    const scopedNote = groupId === null ? null : (notes[groupId] ?? null);
    return {
      id: employee.id,
      name: employee.name,
      role: employee.role ?? '',
      note: employee.note ?? '',
      status: employee.status,
      displayName: groupId === null ? employee.name : (scopedNote ?? employee.name),
      avatar: profile.avatar ?? '',
      duties: profile.duties ?? '',
      prompt: profile.prompt ?? '',
      groupNote: scopedNote,
      skillPreferences: isObject(employee.skillPreferences) ? clone(employee.skillPreferences) : { enabled: [], disabled: [] },
      modelPreferences: isObject(employee.modelPreferences) ? clone(employee.modelPreferences) : { preferred: [], fallbacks: [], locked: false },
      supplierPreferences: isObject(employee.supplierPreferences) ? clone(employee.supplierPreferences) : { preferred: [], fallbacks: [], locked: false },
    };
  }

  function describe() {
    return {
      ok: true,
      action: 'describe',
      groupId,
      readOnly: typeof authorize !== 'function',
      actions: DIRECTORY_ACTIONS,
      writeActions: WRITE_ACTIONS,
      capabilities: {
        list: typeof directory.list === 'function',
        get: typeof directory.get === 'function',
        create: typeof directory.create === 'function',
        update: typeof directory.update === 'function',
        disable: typeof directory.disable === 'function',
        restore: typeof directory.restore === 'function',
        store: hasStore,
        authorize: typeof authorize === 'function',
      },
      grants: HOST_GRANTS,
      fields: { writable: WRITABLE_FIELDS, list: LIST_FIELDS, view: VIEW_FIELDS, refused: REFUSED_FIELDS },
      unsupported: [
        'trust bindings (provider/model/session) are owned by the host, never by profile edits',
        'permissions, credentials and dispatch state are never written here',
        'a request cannot assert its own permissions',
      ],
      profileWriteRoute: canWrite('updateEmployee') ? 'contract store (keeps skill preferences)' : 'unavailable (store missing)',
    };
  }

  function list(request = {}) {
    let input;
    try {
      strictKeys(request, ['status', 'includeDisabled'], 'list');
      input = { status: request.status, includeDisabled: request.includeDisabled === true };
      if (input.status !== undefined && !['active', 'disabled'].includes(input.status)) throw fail('EINVAL', 'status: expected active or disabled');
    } catch (error) {
      return invalid('list', error.code ?? 'EINVAL', error.message);
    }
    try {
      const rows = directory.list({ ...(groupId === null ? {} : { groupId }), ...(input.status ? { status: input.status } : {}), includeDisabled: input.includeDisabled });
      return {
        ok: true, action: 'list', groupId, count: rows.length,
        employees: rows.map((employee) => ({
          id: employee.id,
          name: employee.name,
          displayName: groupId === null ? employee.name : (employee.displayName ?? employee.name),
          role: employee.role ?? '',
          status: employee.status,
        })),
      };
    } catch (error) {
      return classify('list', error);
    }
  }

  function view(request = {}) {
    let employeeId;
    try {
      strictKeys(request, ['employeeId'], 'view');
      employeeId = idOf(request.employeeId, 'employeeId');
    } catch (error) {
      return invalid('view', error.code ?? 'EINVAL', error.message);
    }
    const employee = readback(employeeId);
    if (!employee) return invalid('view', 'ENOENT', 'employeeId: not found in this directory');
    return { ok: true, action: 'view', employeeId, employee: publicView(employee) };
  }

  function create(request = {}) {
    const guard = grant('create');
    if (guard) return guard;
    let name;
    try {
      strictKeys(request, WRITABLE_FIELDS.create, 'create');
      if (request.name === undefined) throw fail('EINVAL', 'name: required');
      if (typeof directory.create !== 'function') return unsupported('create', 'EHOST_CREATE', ['directory.create']);
    } catch (error) {
      return invalid('create', error.code ?? 'EINVAL', error.message);
    }
    try {
      const payload = { name: request.name };
      if (request.id !== undefined) payload.id = idOf(request.id, 'id');
      for (const key of ['role', 'note']) if (request[key] !== undefined) payload[key] = request[key];
      const profile = {};
      for (const key of ['avatar', 'duties', 'prompt']) if (request[key] !== undefined) profile[key] = request[key];
      if (Object.keys(profile).length) payload.profile = profile;
      const created = directory.create(payload);
      const after = readback(created.id);
      if (!after) return failed('create', 'EREADBACK', 'created member could not be read back');
      return { ok: true, action: 'create', employeeId: created.id, employee: publicView(after) };
    } catch (error) {
      return classify('create', error);
    }
  }

  function rename(request = {}) {
    let employeeId;
    try {
      strictKeys(request, WRITABLE_FIELDS.rename, 'rename');
      employeeId = idOf(request.employeeId, 'employeeId');
      if (request.name === undefined) throw fail('EINVAL', 'name: required');
    } catch (error) {
      return invalid('rename', error.code ?? 'EINVAL', error.message);
    }
    const guard = grant('rename', employeeId);
    if (guard) return guard;
    if (typeof directory.update !== 'function') return unsupported('rename', 'EHOST_UPDATE', ['directory.update']);
    try {
      directory.update(employeeId, { name: request.name });
      const after = readback(employeeId);
      if (!after || after.name !== request.name) return failed('rename', 'EREADBACK', 'name did not stick; reported as failed');
      return { ok: true, action: 'rename', employeeId, employee: publicView(after) };
    } catch (error) {
      return classify('rename', error);
    }
  }

  function editProfile(request = {}) {
    let employeeId;
    let patch;
    try {
      strictKeys(request, WRITABLE_FIELDS.editProfile, 'editProfile');
      employeeId = idOf(request.employeeId, 'employeeId');
      patch = {};
      for (const key of ['avatar', 'duties', 'prompt']) if (request[key] !== undefined) patch[key] = request[key];
      if (!Object.keys(patch).length) throw fail('EINVAL', 'editProfile: at least one of avatar, duties, prompt is required');
    } catch (error) {
      return invalid('editProfile', error.code ?? 'EINVAL', error.message);
    }
    const guard = grant('editProfile', employeeId);
    if (guard) return guard;
    if (!canWrite('updateEmployee')) {
      return unsupported('editProfile', 'EHOST_PROFILE_WRITE', [
        'store.updateEmployee (the facade loses profile.skillPreferences)',
      ]);
    }
    const current = readback(employeeId);
    if (!current) return invalid('editProfile', 'ENOENT', 'employeeId: not found in this directory');
    const before = profileOf(current);
    try {
      const profile = { ...before, ...patch };
      store.updateEmployee(employeeId, { profile });
      const after = readback(employeeId);
      const applied = after ? profileOf(after) : {};
      for (const key of Object.keys(patch)) {
        if (applied[key] !== patch[key]) return failed('editProfile', 'EREADBACK', `${key} did not stick; reported as failed`);
      }
      const keptSkills = JSON.stringify(before.skillPreferences ?? null) === JSON.stringify(applied.skillPreferences ?? null);
      const keptNotes = JSON.stringify(before.groupNotes ?? null) === JSON.stringify(applied.groupNotes ?? null);
      if (!keptSkills || !keptNotes) return failed('editProfile', 'EREGRESS', 'profile rewrite would drop skill preferences or group notes; aborted result reported');
      return { ok: true, action: 'editProfile', route: 'store', employeeId, employee: publicView(after) };
    } catch (error) {
      return classify('editProfile', error);
    }
  }

  function setGroupNote(request = {}) {
    let employeeId;
    let scope;
    try {
      strictKeys(request, WRITABLE_FIELDS.setGroupNote, 'setGroupNote');
      employeeId = idOf(request.employeeId, 'employeeId');
      scope = request.groupId ?? groupId;
      if (scope === null || scope === undefined) throw fail('EINVAL', 'groupId: required (no group scope was injected)');
      scope = idOf(scope, 'groupId');
      if (groupId !== null && scope !== groupId) throw fail('ESCOPE', 'groupId: a note may only be written for the injected group');
      if (request.note !== undefined && typeof request.note !== 'string') throw fail('EINVAL', 'note: expected a string');
      if (typeof request.note === 'string' && request.note.length > 2000) throw fail('EINVAL', 'note: expected at most 2000 characters');
    } catch (error) {
      return invalid('setGroupNote', error.code ?? 'EINVAL', error.message);
    }
    const guard = grant('setGroupNote', employeeId);
    if (guard) return guard;
    if (!canWrite('updateEmployee')) {
      return unsupported('setGroupNote', 'EHOST_PROFILE_WRITE', ['store.updateEmployee', 'store.getGroup']);
    }
    try {
      store.getGroup(scope);
    } catch {
      return invalid('setGroupNote', 'EGROUP', 'groupId: not found');
    }
    const current = readback(employeeId);
    if (!current) return invalid('setGroupNote', 'ENOENT', 'employeeId: not found in this directory');
    const before = profileOf(current);
    try {
      const notes = isObject(before.groupNotes) ? clone(before.groupNotes) : {};
      if (typeof request.note === 'string' && request.note.length) notes[scope] = request.note;
      else delete notes[scope];
      const profile = { ...before, groupNotes: notes };
      store.updateEmployee(employeeId, { profile });
      const after = readback(employeeId);
      if (!after) return failed('setGroupNote', 'EREADBACK', 'group note could not be read back');
      const stored = profileOf(after).groupNotes ?? {};
      const expected = notes[scope] ?? null;
      if ((stored[scope] ?? null) !== expected) return failed('setGroupNote', 'EREADBACK', 'group note did not stick; reported as failed');
      if (after.name !== current.name) return failed('setGroupNote', 'EREGRESS', 'group note changed the global name');
      return {
        ok: true, action: 'setGroupNote', employeeId, groupId: scope,
        groupNote: stored[scope] ?? null, name: after.name,
        otherGroupNotes: Object.keys(stored).filter((key) => key !== scope).length,
      };
    } catch (error) {
      return classify('setGroupNote', error);
    }
  }

  function setStatus(request, action, capability) {
    let employeeId;
    try {
      strictKeys(request, ['employeeId'], action);
      employeeId = idOf(request.employeeId, 'employeeId');
    } catch (error) {
      return invalid(action, error.code ?? 'EINVAL', error.message);
    }
    const guard = grant(action, employeeId);
    if (guard) return guard;
    if (typeof directory[capability] !== 'function') return unsupported(action, 'EHOST_STATUS', [`directory.${capability}`]);
    try {
      directory[capability](employeeId);
      const after = readback(employeeId);
      const expected = action === 'disable' ? 'disabled' : 'active';
      if (!after || after.status !== expected) return failed(action, 'EREADBACK', `status is ${after ? after.status : 'missing'}; reported as failed`);
      return { ok: true, action, employeeId, status: after.status, employee: publicView(after) };
    } catch (error) {
      return classify(action, error);
    }
  }

  const disable = (request = {}) => setStatus(request, 'disable', 'disable');
  const restore = (request = {}) => setStatus(request, 'restore', 'restore');

  const fingerprint = (employee) => JSON.stringify([employee.name, employee.role ?? '', employee.note ?? '', employee.status, employee.profile ?? {}]);

  function init(request = {}) {
    let options;
    try {
      strictKeys(request, ['leadId', 'providerId', 'modelId'], 'init');
      options = {};
      for (const key of ['leadId', 'providerId', 'modelId']) if (request[key] !== undefined) options[key] = request[key];
    } catch (error) {
      return invalid('init', error.code ?? 'EINVAL', error.message);
    }
    const guard = grant('init');
    if (guard) return guard;
    if (!canWrite('getEmployee') || !canWrite('listEmployees')) {
      return unsupported('init', 'EHOST_INIT', ['contract store (the facade loses profile.skillPreferences)']);
    }
    try {
      const before = new Set(store.listEmployees().map((employee) => employee.id));
      const summary = ensureDefaultEmployees(store, options);
      const after = store.listEmployees();
      const created = after.filter((employee) => !before.has(employee.id)).map((employee) => employee.id);
      return {
        ok: true, action: 'init', leadId: summary.leadId,
        created: created.length, createdIds: created, total: after.length,
        builtIn: after.filter((employee) => employee.id.startsWith(BUILTIN_PREFIX)).length,
      };
    } catch (error) {
      return classify('init', error);
    }
  }

  function restoreDefaults(request = {}) {
    let options;
    try {
      strictKeys(request, ['leadId', 'providerId', 'modelId'], 'restoreDefaults');
      options = { restoreDefaults: true };
      for (const key of ['leadId', 'providerId', 'modelId']) if (request[key] !== undefined) options[key] = request[key];
    } catch (error) {
      return invalid('restoreDefaults', error.code ?? 'EINVAL', error.message);
    }
    const guard = grant('restoreDefaults');
    if (guard) return guard;
    if (!canWrite('getEmployee') || !canWrite('listEmployees')) {
      return unsupported('restoreDefaults', 'EHOST_INIT', ['contract store (the facade loses profile.skillPreferences)']);
    }
    try {
      const builtIn = () => new Map(store.listEmployees().filter((employee) => employee.id.startsWith(BUILTIN_PREFIX)).map((employee) => [employee.id, fingerprint(employee)]));
      const before = builtIn();
      const summary = ensureDefaultEmployees(store, options);
      const afterRows = store.listEmployees();
      const after = new Map(afterRows.filter((employee) => employee.id.startsWith(BUILTIN_PREFIX)).map((employee) => [employee.id, fingerprint(employee)]));
      const changed = [...after.keys()].filter((employeeId) => before.get(employeeId) !== after.get(employeeId));
      return {
        ok: true, action: 'restoreDefaults', leadId: summary.leadId,
        changed: changed.length, changedIds: changed, total: afterRows.length,
        kept: afterRows.filter((employee) => !employee.id.startsWith(BUILTIN_PREFIX)).map((employee) => employee.id),
      };
    } catch (error) {
      return classify('restoreDefaults', error);
    }
  }

  return { describe, list, view, create, rename, editProfile, setGroupNote, disable, restore, init, restoreDefaults };
}