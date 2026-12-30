// M1: a single callable entry that composes the B1 directory, the B2 dispatch/progress module and
// the B3 skill/experience module. It owns no routing, progress or identity logic of its own:
// target resolution, delivery, receipt ordering and progress all stay inside the injected modules,
// and every uncertain outcome is reported instead of being retried.
//
// Documented narrow interface (see the JSDoc on createWorkgroupRuntime):
//   describe()                          -> scope, injected host ports, unsupported paths
//   suggestPositions({ requirement })   -> advisory candidates only (never a dispatch)
//   prepareWork({ employeeId, ... })    -> recommended/loaded/failed skills and experience buckets
//   delegate({ requirement, title, ... })-> mode gate + one delegated dispatch, traceable status
//   getStatus({ taskId })               -> projected delivery/receipt state for one task
// When the host entry supplies `identity` (trusted session -> member/group/project), the runtime
// binds the acting member to that evidence and refuses a caller-supplied actor; without identity it
// keeps the legacy caller-supplied actor so existing importers stay compatible.
// The runtime never renders UI, registers routes, switches models, or invents a host port.
import { createHash } from 'node:crypto';
import { CONTRACT_VERSION } from '../contract.mjs';
import { createEmployees } from './employees.mjs';
import { createDispatchProgress } from './dispatch-progress.mjs';
import { createSkillExperience } from './skills-experience.mjs';

export const RUNTIME_MODES = Object.freeze(['self', 'consult', 'delegate']);
export const RUNTIME_STATUSES = Object.freeze(['not_executed', 'blocked', 'requested', 'failed', 'pending_verification']);
export const MAX_TEXT = 2000;

/**
 * Advisory vocabulary only: it widens how a goal is compared with a staffed role so that a goal like
 * "画8张图" can point at a 绘图 position. It is not routing: the dispatch module still resolves and
 * verifies the actual recipient, and the caller may always pass an explicit employeeId instead.
 */
export const POSITION_HINTS = Object.freeze([
  { role: '绘图', hints: ['绘', '画', '图', '插画', '配图', '海报', '视觉'] },
  { role: '工程开发', hints: ['代码', '开发', '插件', '程序', '脚本', '工程', '重构'] },
  { role: '独立复核', hints: ['复核', '审核', '审查', '验收', '检查'] },
  { role: '文案', hints: ['文案', '写作', '稿', '文章', '标题'] },
  { role: '调研', hints: ['调研', '调查', '研究', '分析'] },
]);

/** Host-side capabilities the runtime cannot fake. A missing port turns into an explicit block. */
export const HOST_REQUIREMENTS = Object.freeze({
  dispatcher: 'dispatcher.dispatch(request) returns a confirmed or definitive-rejection ack; awaitReceipt permits asynchronous settlement',
  attester: 'attester.attest(evidence) must return host-verified instance identity for the requested scope',
  session: 'the host must create the employee session inside the requested group and project',
  staffing: 'staffing.provision(request) may create a member; without it the runtime never recruits',
  models: 'models.available({ providerId, modelId, ... }) must report whether a locked model can serve',
  skills: 'skills.list() supplies the installed skill catalog; results stay advisory',
  receiptAuthority: 'receiptAuthority.verify(request) is required before reviewed/delivered receipts',
});

const UNSET_GAP = Object.freeze({
  EDISPATCHER_UNAVAILABLE: ['dispatcher.dispatch (synchronous ack)'],
  EDIRECTORY_UNAVAILABLE: ['directory.resolveRecipient'],
  EUNREACHABLE: ['session.create inside this group and project', 'attester.attest (host evidence)'],
  EBUSY: ['wait for the current work to end, or hand off explicitly'],
  EHOST_STAFFING: ['staffing.provision (recruiting is never implicit)'],
  EHOST_MODELS: ['models.available (locked model cannot be verified without the host)'],
  ELOCKED_MODEL_UNAVAILABLE: ['a session on the locked model, or an explicit non-locked position'],
  ECONFLICT: ['a fresh idempotencyKey for a different request'],
});

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{1,127}$/;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (code, message) => Object.assign(new Error(message), { code });
const textOf = (value, label, max = MAX_TEXT, { required = false } = {}) => {
  if (value === undefined || value === null) {
    if (required) throw fail('EINVAL', `${label}: expected 1..${max} characters`);
    return '';
  }
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw fail('EINVAL', `${label}: expected ${required ? '1..' : '0..'}${max} characters`);
  }
  return required ? value.trim() : value.trim();
};
const idOf = (value, label) => {
  if (typeof value !== 'string' || !ID_RE.test(value)) throw fail('EINVAL', `${label}: invalid id`);
  return value;
};
const strictKeys = (input, allowed, label) => {
  if (!isObject(input)) throw fail('EINVAL', `${label}: expected an object`);
  const extra = Object.keys(input).filter((key) => !allowed.includes(key));
  if (extra.length) throw fail('EINVAL', `${label}: unsupported field(s): ${extra.join(', ')}`);
};
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);
const tokensOf = (value) => String(value ?? '').toLowerCase().split(/[\s,，、;；/|]+/u).map((item) => item.trim()).filter(Boolean);
const view = (result) => (result && typeof result.then === 'function' ? null : result);

/**
 * Creates one scoped workgroup entry.
 *
 * @param {object} options
 * @param {object} options.store            Open contract store (required, contract.mjs).
 * @param {string} options.groupId          Group whose members and work are addressed (required).
 * @param {string|null} [options.projectId] Project inside that group; null means group scope only.
 * @param {object} [options.directory]      B1 employees facade; built from store + attester when omitted.
 * @param {Function} [options.attester]     Host attestation port used by the internal directory.
 * @param {object} [options.dispatcher]     Host dispatch adapter ({ mode: 'real'|'simulated', dispatch }).
 * @param {object} [options.staffing]       Host staffing port ({ provision }); recruiting stays explicit.
 * @param {object} [options.receiptAuthority] Host credential boundary for reviewed/delivered receipts.
 * @param {object} [options.skills]         Skill catalog port ({ list }); advisory only.
 * @param {object} [options.models]         Model availability port ({ available }); needed for locked models.
 * @param {Function} [options.now]          Time source; defaults to the ISO wall clock.
 * @param {object|null} [options.identity]  Host identity evidence ({ employeeId, groupId, projectId, sessionId? });
 *                                          when supplied it must match the scope and becomes the only allowed actor.
 * @param {Function} [options.newId]        Optional id factory forwarded to the modules.
 * @returns {object} narrow, documented interface (describe/suggestPositions/prepareWork/delegate/getStatus).
 */
export function createWorkgroupRuntime(options = {}) {
  const store = options.store;
  if (!store || typeof store.read !== 'function' || typeof store.emitEvent !== 'function') {
    throw fail('ECONTRACT', 'store: an open contract store is required');
  }
  const groupId = idOf(options.groupId, 'groupId');
  const projectId = options.projectId === undefined || options.projectId === null ? null : idOf(options.projectId, 'projectId');
  try {
    store.getGroup(groupId);
    if (projectId !== null && store.getProject(projectId).groupId !== groupId) throw fail('EGROUP', 'projectId: belongs to another group');
  } catch (error) {
    throw fail(error.code || 'ESCOPE', error.code ? error.message : 'scope: group or project not found');
  }
  const now = typeof options.now === 'function' ? options.now : () => new Date().toISOString();
  const newId = typeof options.newId === 'function' ? options.newId : undefined;
  // The host may pass either an attest function or the documented { attest } port object.
  const attesterPort = typeof options.attester === 'function' ? { attest: options.attester }
    : (options.attester && typeof options.attester.attest === 'function' ? options.attester : undefined);
  const attester = attesterPort ? attesterPort.attest.bind(attesterPort) : undefined;
  const directory = options.directory ?? createEmployees({ store, now, newId, attester });
  if (!directory || typeof directory.list !== 'function' || typeof directory.get !== 'function') {
    throw fail('ECONTRACT', 'directory: list() and get() are required');
  }
  // Host identity evidence: fixes the acting member and forbids the caller from asserting another one.
  // Absent identity keeps the legacy caller-supplied actor, so existing importers are unaffected.
  const identity = (() => {
    const raw = options.identity;
    if (raw === undefined || raw === null) return null;
    if (!isObject(raw)) throw fail('EINVAL', 'identity: expected an object');
    const employeeId = idOf(raw.employeeId, 'identity.employeeId');
    const rawGroupId = idOf(raw.groupId, 'identity.groupId');
    if (rawGroupId !== groupId) throw fail('EGROUP', 'identity.groupId: does not match the runtime scope');
    const rawProjectId = raw.projectId === undefined || raw.projectId === null ? null : idOf(raw.projectId, 'identity.projectId');
    if (rawProjectId !== projectId) throw fail('EGROUP', 'identity.projectId: does not match the runtime scope');
    const sessionId = raw.sessionId === undefined || raw.sessionId === null ? null : idOf(raw.sessionId, 'identity.sessionId');
    return { employeeId, groupId: rawGroupId, projectId: rawProjectId, sessionId };
  })();
  const dispatcher = options.dispatcher ?? null;
  const staffing = options.staffing ?? null;
  const receiptAuthority = options.receiptAuthority ?? null;
  const models = options.models ?? null;
  const skillsPort = options.skills ?? null;
  const dispatch = createDispatchProgress({
    store, groupId, projectId, directory, dispatcher, staffing, receiptAuthority, now, newId,
  });
  const skills = createSkillExperience({ store, directory, skills: skillsPort, now, newId });

  const host = {
    directory: options.directory ? 'injected' : 'internal',
    attester: attesterPort ? 'injected' : 'absent',
    dispatcher: dispatcher && typeof dispatcher.dispatch === 'function' && (dispatcher.mode === 'real' || dispatcher.mode === 'simulated')
      ? dispatcher.mode : 'absent',
    staffing: staffing && typeof staffing.provision === 'function' ? 'injected' : 'absent',
    receiptAuthority: receiptAuthority && typeof receiptAuthority.verify === 'function' ? 'injected' : 'absent',
    skills: skillsPort && typeof skillsPort.list === 'function' ? 'injected' : 'absent',
    models: models && (typeof models.available === 'function' || typeof models.check === 'function') ? 'injected' : 'absent',
  };

  const trail = () => [];
  const step = (list, name, ok, extra = {}) => {
    list.push({ step: name, ok, ...extra });
    return list;
  };
  const blocked = (code, message, { need = UNSET_GAP[code] ?? [], extra = {}, list = null, notExecuted = true } = {}) => ({
    ok: false, status: 'blocked', blocked: true, code, message, need, notExecuted,
    dispatched: false, delivered: false, accepted: false,
    ...(list ? { trail: list } : {}), ...extra,
  });

  function diagnose(employeeId) {
    if (typeof directory.diagnoseRecipient !== 'function') return { ok: false, code: 'EDIRECTORY_UNAVAILABLE' };
    try {
      return directory.diagnoseRecipient({ groupId, employeeId, projectId });
    } catch (error) {
      return { ok: false, code: error.code || 'EUNREACHABLE', reason: error.message };
    }
  }

  const roleWords = (employee) => {
    const profile = isObject(employee.profile) ? employee.profile : {};
    const enabled = Array.isArray(profile.skillPreferences?.enabled) ? profile.skillPreferences.enabled : [];
    return { role: String(employee.role ?? ''), duties: String(profile.duties ?? ''), skills: enabled.map(String) };
  };

  function scoreFor(employee, tokens) {
    const words = roleWords(employee);
    const direct = [...tokens].filter((token) => [words.role, words.duties, ...words.skills]
      .some((field) => field && (field.toLowerCase().includes(token) || token.includes(field.toLowerCase()))));
    const hintRules = POSITION_HINTS.filter((entry) => words.role.includes(entry.role));
    const hinted = [...tokens].filter((token) => hintRules.some((entry) => entry.hints
      .some((hint) => token.includes(hint) || hint.includes(token))));
    const matched = [...new Set([...direct, ...hinted])];
    return { score: direct.length * 3 + hinted.length, matched, source: direct.length ? 'capability' : hinted.length ? 'position-hint' : 'none' };
  }

  function candidateOf(employee, tokens) {
    const { score, matched, source } = scoreFor(employee, tokens);
    const diagnosis = diagnose(employee.id);
    return {
      employeeId: employee.id,
      name: employee.name,
      role: employee.role ?? '',
      displayName: employee.displayName ?? employee.name,
      status: employee.status,
      membership: diagnosis.ok ? 'joined' : 'unjoined',
      joined: diagnosis.ok === true,
      membershipCode: diagnosis.ok ? null : diagnosis.code ?? 'EUNREACHABLE',
      available: diagnosis.ok ? diagnosis.available !== false : false,
      taskId: diagnosis.ok ? (diagnosis.taskId ?? null) : null,
      score, matched, matchSource: source,
    };
  }

  function candidatesFor(requirement, { excludeIds = [], includeDisabled = false } = {}) {
    const tokens = new Set(tokensOf(requirement));
    const exclude = new Set(excludeIds);
    return directory.list({ groupId, includeDisabled })
      .filter((employee) => !exclude.has(employee.id))
      .filter((employee) => includeDisabled || employee.status === 'active')
      .map((employee) => candidateOf(employee, tokens))
      .sort((a, b) => b.score - a.score || String(a.employeeId).localeCompare(String(b.employeeId)));
  }

  function describe() {
    return {
      ok: true,
      contractVersion: CONTRACT_VERSION,
      groupId, projectId,
      host,
      identity: identity ? { ...identity } : null,
      identityMode: identity ? 'host-session' : 'caller-supplied-actor',
      hostRequirements: HOST_REQUIREMENTS,
      modes: RUNTIME_MODES,
      statuses: RUNTIME_STATUSES,
      unsupported: [
        'name or nickname based targeting (employeeId only)',
        'UI rendering and route registration',
        'model switching or silent fallback',
        'recruiting without an injected staffing port',
        'treating a delivery ack as acceptance, or a suggestion as a dispatch',
        'acting as an arbitrary actor when a host identity is bound',
      ],
      ready: {
        canDelegate: host.dispatcher !== 'absent',
        boundActor: Boolean(identity),
        canVerifyMembership: host.attester !== 'absent' || options.directory !== undefined,
        canCheckLockedModel: host.models !== 'absent',
        canRecruit: host.staffing !== 'absent',
        hasSkillCatalog: host.skills !== 'absent',
      },
    };
  }

  function suggestPositions(input = {}) {
    strictKeys(input, ['requirement', 'goal', 'excludeEmployeeIds', 'includeDisabled'], 'suggestPositions');
    const requirement = textOf(input.requirement ?? input.goal, 'requirement', MAX_TEXT, { required: true });
    if (input.excludeEmployeeIds !== undefined && !Array.isArray(input.excludeEmployeeIds)) {
      throw fail('EINVAL', 'excludeEmployeeIds: expected an array of ids');
    }
    const excludeIds = (input.excludeEmployeeIds ?? []).map((value, index) => idOf(value, `excludeEmployeeIds[${index}]`));
    const candidates = candidatesFor(requirement, { excludeIds, includeDisabled: input.includeDisabled === true });
    return {
      ok: true, advisory: true, dispatched: false, executed: false,
      groupId, projectId, requirement,
      candidates,
      note: 'Advisory only: the dispatch module re-resolves and verifies the real recipient; pass employeeId to delegate to override.',
    };
  }

  function skillsViewFor(employeeId, requirement, taskId) {
    const scopeInput = { employeeId, groupId, projectId, taskId: taskId ?? null, text: requirement };
    const listed = skills.discover(scopeInput);
    if (listed && listed.ok === false && listed.unavailable === true) {
      return { unavailable: true, code: listed.code ?? 'EUNAVAILABLE', recommended: [], loaded: [], failed: [], evidence: [] };
    }
    const byState = (state) => (listed?.skills ?? []).filter((row) => row.state === state).map((row) => row.id);
    return {
      unavailable: false,
      recommended: byState('recommended'),
      loaded: byState('loaded'),
      failed: byState('failed'),
      disabled: byState('disabled'),
      evidence: (listed?.skills ?? []).filter((row) => row.state === 'loaded' || row.state === 'failed')
        .map((row) => ({ skillId: row.id, state: row.state, evidence: row.evidence })),
    };
  }

  function prepareWork(input = {}) {
    strictKeys(input, ['employeeId', 'requirement', 'taskId'], 'prepareWork');
    const employeeId = idOf(input.employeeId, 'employeeId');
    const requirement = textOf(input.requirement, 'requirement', MAX_TEXT);
    const taskId = input.taskId === undefined || input.taskId === null ? null : idOf(input.taskId, 'taskId');
    const list = trail();
    let employee;
    try {
      employee = directory.get(employeeId);
    } catch (error) {
      return blocked('EUNKNOWN_EMPLOYEE', 'employeeId: not found in this workgroup', { list, extra: { employeeId } });
    }
    step(list, 'employee', true, { employeeId });
    const prepared = skillsViewFor(employeeId, requirement, taskId);
    step(list, 'skills', true, { unavailable: prepared.unavailable, recommended: prepared.recommended.length });
    let context = null;
    try {
      const built = skills.buildContext({ employeeId, groupId, projectId, taskId, requirement, text: requirement });
      context = {
        experiences: Object.fromEntries(Object.entries(built.experiences ?? {}).map(([layer, rows]) => [layer, rows.map((row) => row.id)])),
        unknown: built.unknown ?? null,
        reference: built.reference ?? null,
      };
    } catch (error) {
      context = { unavailable: true, code: error.code ?? 'EUNAVAILABLE', message: error.message };
    }
    return {
      ok: true, status: 'prepared', dispatched: false, executed: false,
      employeeId, name: employee.name, role: employee.role ?? '',
      groupId, projectId, taskId,
      skills: prepared,
      context,
      note: 'Skills are recommended from the catalog and only count as loaded when a matching load event exists.',
      trail: list,
    };
  }

  function modelVerdict(employee, list) {
    const prefs = isObject(employee.modelPreferences) ? employee.modelPreferences : {};
    if (prefs.locked !== true) return { ok: true, locked: false };
    const preferred = Array.isArray(prefs.preferred) ? prefs.preferred.filter(Boolean) : [];
    const chosen = preferred[0] ?? null;
    if (!chosen) {
      return { ok: false, code: 'ELOCKED_MODEL_UNAVAILABLE', message: 'locked preference has no resolvable model; the runtime does not substitute' };
    }
    const cut = chosen.indexOf('/');
    const providerId = cut > 0 ? chosen.slice(0, cut) : chosen;
    const modelId = cut > 0 ? chosen.slice(cut + 1) : '';
    if (!models) {
      step(list, 'model', false, { locked: true, code: 'EHOST_MODELS' });
      return { ok: false, code: 'EHOST_MODELS', message: 'locked model cannot be verified without the host availability port' };
    }
    let verdict;
    try {
      verdict = typeof models.available === 'function'
        ? models.available({ employeeId: employee.id, groupId, projectId, providerId, modelId })
        : models.check({ employeeId: employee.id, groupId, projectId, providerId, modelId });
    } catch (error) {
      return { ok: false, code: 'EHOST_MODELS', message: `model availability check failed: ${error.message}` };
    }
    if (verdict && typeof verdict.then === 'function') {
      return { ok: false, code: 'EHOST_MODELS', message: 'model availability port must answer synchronously' };
    }
    const available = verdict === true || (isObject(verdict) && verdict.available === true);
    step(list, 'model', available, { locked: true, providerId, modelId, available });
    if (!available) {
      return { ok: false, code: 'ELOCKED_MODEL_UNAVAILABLE', message: `locked model ${chosen} is not available; the runtime does not substitute` };
    }
    return { ok: true, locked: true, providerId, modelId };
  }

  function summaryOf(taskId) {
    if (!taskId) return null;
    try {
      const board = dispatch.getProgress({ taskId });
      const task = board?.task ?? null;
      if (!task) return null;
      const receipts = (task.receipts ?? []).map((receipt) => ({
        stage: receipt.stage, attempt: receipt.attempt ?? 1, round: receipt.round ?? 0,
        actorEmployeeId: receipt.actorEmployeeId ?? null,
        verified: receipt.verification ? receipt.verification.verified === true : undefined,
      }));
      const stages = receipts.map((receipt) => receipt.stage);
      return {
        taskId, employeeId: task.employeeId ?? null, title: task.title ?? null,
        state: task.state ?? null, deliveryStatus: task.deliveryStatus ?? null,
        deliveryMode: task.deliveryMode ?? null,
        completed: task.completed ?? 0, total: task.total ?? null,
        completedItems: task.completedItems ?? [],
        blockedReason: task.blockedReason ?? null,
        receipts,
        acceptance: {
          accepted: stages.includes('accepted'),
          stage: stages.includes('accepted') ? 'accepted' : 'awaiting_acceptance',
          verifiedDelivery: receipts.some((receipt) => receipt.stage === 'delivered' && receipt.verified === true),
        },
      };
    } catch {
      return null;
    }
  }

  function delegate(request = {}) {
    const list = trail();
    let input;
    try {
      strictKeys(request, ['mode', 'requirement', 'goal', 'title', 'toEmployeeId', 'actorEmployeeId', 'actorType', 'idempotencyKey', 'context', 'allowRecruit', 'excludeEmployeeIds','fromTaskId'], 'delegate');
      input = {
        mode: request.mode ?? 'delegate',
        requirement: textOf(request.requirement ?? request.goal, 'requirement'),
        title: textOf(request.title, 'title', 200),
        toEmployeeId: request.toEmployeeId,
        actorEmployeeId: request.actorEmployeeId,
        actorType: request.actorType ?? 'human',
        idempotencyKey: request.idempotencyKey,
        context: request.context ?? null,
        allowRecruit: request.allowRecruit === true,
        excludeEmployeeIds: request.excludeEmployeeIds ?? [],
      };
      if (!RUNTIME_MODES.includes(input.mode)) throw fail('EINVAL', `mode: expected one of ${RUNTIME_MODES.join(', ')}`);
      if (!['human', 'employee'].includes(input.actorType)) throw fail('EINVAL', 'actorType: expected human or employee');
      if (input.context !== null && !isObject(input.context)) throw fail('EINVAL', 'context: expected an object');
      if (input.allowRecruit !== request.allowRecruit && request.allowRecruit !== undefined) throw fail('EINVAL', 'allowRecruit: expected boolean');
      if (input.idempotencyKey !== undefined && (typeof input.idempotencyKey !== 'string' || !input.idempotencyKey || input.idempotencyKey.length > 160)) {
        throw fail('EINVAL', 'idempotencyKey: expected 1..160 characters');
      }
      if (!Array.isArray(input.excludeEmployeeIds)) throw fail('EINVAL', 'excludeEmployeeIds: expected an array of ids');
      input.excludeEmployeeIds = input.excludeEmployeeIds.map((value, index) => idOf(value, `excludeEmployeeIds[${index}]`));
      if (identity) {
        if (input.actorEmployeeId !== undefined && input.actorEmployeeId !== null && input.actorEmployeeId !== identity.employeeId) {
          throw fail('EAUTH', 'actorEmployeeId: must come from the host session identity');
        }
        input.actorEmployeeId = identity.employeeId;
        input.actorType = 'human';
      }
    } catch (error) {
      return blocked(error.code ?? 'EINVAL', error.message, { list });
    }

    if (input.mode !== 'delegate') {
      step(list, 'mode', true, { mode: input.mode, recruited: false, dispatched: false });
      return {
        ok: true, status: 'not_executed', mode: input.mode,
        dispatched: false, delivered: false, accepted: false, executed: false, recruited: false,
        groupId, projectId,
        reason: input.mode === 'self'
          ? 'self execution: the caller works here, no member is recruited and nothing is dispatched'
          : 'simple consultation: answered directly, no member is recruited and nothing is dispatched',
        suggestions: [],
        note: 'Pass mode: "delegate" to request a member; the runtime never recruits for self work or consultation.',
        trail: list,
      };
    }
    if (!input.requirement) return blocked('EINVAL', 'requirement: required for delegation', { list });

    const actorEmployeeId = input.actorEmployeeId === undefined ? null : input.actorEmployeeId;
    if (!actorEmployeeId) return blocked('EACTOR_REQUIRED', 'actorEmployeeId: required to authorize the dispatch', { list });
    if (typeof actorEmployeeId !== 'string' || !ID_RE.test(actorEmployeeId)) {
      if (typeof actorEmployeeId === 'string' && !actorEmployeeId.includes(':')) {
        return blocked('EUNSUPPORTED', 'name-based targeting is unsupported; pass a stable employeeId', { list });
      }
      return blocked('EINVAL', 'actorEmployeeId: invalid id', { list });
    }
    try {
      directory.get(actorEmployeeId);
    } catch {
      return blocked('EACTOR_REQUIRED', 'actorEmployeeId: not found in this workgroup', { list });
    }
    step(list, 'actor', true, { actorEmployeeId, actorType: input.actorType });

    if (host.dispatcher === 'absent') {
      return blocked('EDISPATCHER_UNAVAILABLE', 'no dispatch adapter was injected, so nothing was executed', { list });
    }
    step(list, 'dispatcher', true, { mode: host.dispatcher });

    const target = input.toEmployeeId;
    if (target !== undefined && target !== null) {
      if (typeof target !== 'string' || !ID_RE.test(target)) {
        return blocked('EUNSUPPORTED', 'name or nickname targeting is unsupported; pass a stable employeeId', { list });
      }
    }

    const candidates = candidatesFor(input.requirement, { excludeIds: input.excludeEmployeeIds });
    let employeeId = null;
    if (target) employeeId = target;
    else {
      const chosen = candidates.find((candidate) => candidate.joined && candidate.score > 0);
      if (!chosen) {
        const joined = candidates.filter((candidate) => candidate.joined);
        if (input.allowRecruit) {
          if (host.staffing === 'absent') {
            return blocked('EHOST_STAFFING', 'recruiting was requested but no staffing port was injected', { list, extra: { candidates } });
          }
          return blocked('EHOST_STAFFING', 'recruiting stays with the dispatch provisioning path; request one candidate explicitly', { list, extra: { candidates } });
        }
        if (candidates.length && !joined.length) {
          return blocked('EUNREACHABLE', 'no candidate has a host-verified instance in this scope yet', {
            list, extra: { membership: 'unjoined', candidates },
          });
        }
        return blocked('ENO_POSITION', 'no staffed position matches the requirement in this scope', { list, extra: { candidates } });
      }
      employeeId = chosen.employeeId;
    }

    let employee;
    try {
      employee = directory.get(employeeId);
    } catch {
      return blocked('EUNKNOWN_EMPLOYEE', 'toEmployeeId: not found in this workgroup', { list, extra: { employeeId } });
    }
    if (employee.status !== 'active') return blocked('EDISABLED', 'target employee is disabled; restore it first', { list, extra: { employeeId } });
    step(list, 'target', true, { employeeId, source: target ? 'explicit' : 'suggested' });

    const model = modelVerdict(employee, list);
    if (!model.ok) {
      return blocked(model.code, model.message, { list, extra: { employeeId, locked: true, substitution: false } });
    }

    const diagnosis = diagnose(employeeId);
    if (!diagnosis.ok) {
      return blocked(diagnosis.code ?? 'EUNREACHABLE', diagnosis.reason ?? 'target has no host-verified instance in this scope', {
        list, extra: { employeeId, membership: 'unjoined', candidates },
      });
    }
    step(list, 'membership', true, { employeeId, joined: true });

    const prepared = skillsViewFor(employeeId, input.requirement, null);
    step(list, 'skills', true, { unavailable: prepared.unavailable, recommended: prepared.recommended.length, loaded: prepared.loaded.length });

    const key = input.idempotencyKey ?? `rt:assign:${hash([groupId, projectId, input.actorEmployeeId, employeeId, input.title || input.requirement, input.requirement])}`;
    let result;
    try {
      const transfer=request.fromTaskId
      if(transfer && (!identity || store.getTask(transfer).employeeId!==employeeId)) throw fail('EAUTH','handoff requires same employee');
      const send=transfer?dispatch.handoffTask:dispatch.requestAssist;
      result = send({
        actorEmployeeId: input.actorEmployeeId,
        actorType: input.actorType,
        ...(transfer?{taskId:transfer,takeover:true,actorType:'employee'}:{operation:'assign'}),
        toEmployeeId: employeeId,
        title: input.title || input.requirement.slice(0, 200),
        requirement: input.requirement,
        context: input.context,
        idempotencyKey: key,
      });
    } catch (error) {
      return blocked(error.code ?? 'EDISPATCH', error.message, { list, extra: { employeeId } });
    }
    if (dispatcher?.awaitReceipt === true && typeof result?.then === 'function') return result.then(finish);
    return finish(view(result));
    function finish(settled) {
    if (!settled) {
      step(list, 'dispatch', false, { code: 'EASYNC_UNSETTLED' });
      return {
        ok: false, status: 'pending_verification', mode: input.mode, code: 'EASYNC_UNSETTLED',
        dispatched: true, delivered: false, accepted: false, employeeId, idempotencyKey: key,
        message: 'dispatch adapter answered asynchronously; the runtime reports it instead of resending',
        trail: list,
      };
    }

    const base = { mode: input.mode, employeeId, idempotencyKey: key, target: { employeeId, name: employee.name, role: employee.role ?? '' }, skills: prepared };
    if (settled.ok === true && settled.status === 'confirmed') {
      const summary = summaryOf(settled.taskId);
      step(list, 'dispatch', true, { taskId: settled.taskId, deliveryStatus: 'confirmed', replayed: settled.replayed === true });
      return {
        ...base,
        ok: true, status: 'requested',
        dispatched: true, delivered: settled.deliveryStatus === 'confirmed', accepted: summary?.acceptance?.accepted === true,
        simulated: settled.simulated === true,
        verified: settled.verified === true,
        replayed: settled.replayed === true,
        taskId: settled.taskId,
        deliveryReceiptId: settled.deliveryReceipt?.id ?? null,
        task: summary,
        note: settled.simulated === true
          ? 'A simulated adapter confirmed transport only; this is not a real delivery and not an acceptance.'
          : 'Transport was confirmed by the host adapter; acceptance is a separate employee receipt.',
        nextStep: 'await the employee acceptance receipt; delivery is not acceptance',
        trail: list,
      };
    }
    if (settled.status === 'failed') {
      step(list, 'dispatch', false, { taskId: settled.taskId, code: settled.code, reason: settled.reason ?? null });
      return {
        ...base, ok: false, status: 'failed', code: settled.code ?? 'EDELIVERY_REJECTED',
        reason: settled.reason ?? null, message: settled.message ?? 'dispatch was definitively rejected',
        dispatched: true, delivered: false, accepted: false, notExecuted: false,
        taskId: settled.taskId ?? null, simulated: settled.simulated === true,
        nextStep: 'the same intent is not resent; inspect the reason or delegate to another position explicitly',
        trail: list,
      };
    }
    if (settled.status === 'pending_verification') {
      step(list, 'dispatch', false, { taskId: settled.taskId, code: settled.code, reason: settled.reason ?? null });
      return {
        ...base, ok: false, status: 'pending_verification', code: settled.code ?? 'EDELIVERY_UNVERIFIED',
        reason: settled.reason ?? null, message: settled.message ?? 'dispatch outcome is unconfirmed',
        dispatched: true, delivered: false, accepted: false, notExecuted: false,
        taskId: settled.taskId ?? null,
        need: ['host reconciliation of the dispatch outcome (the runtime does not resend)'],
        nextStep: 'the host must reconcile the attempt; the same intent is never resent',
        trail: list,
      };
    }
    step(list, 'dispatch', false, { code: settled.code ?? 'EUNAVAILABLE' });
    const code = settled.code ?? 'EUNAVAILABLE';
    return blocked(code, settled.message ?? 'dispatch is unavailable in this scope', {
      list, extra: { employeeId, target: base.target, candidates,
        ...(code === 'EBUSY' ? { blockingTaskId: settled.taskId ?? null } : { taskId: settled.taskId ?? null }) },
    });
    }
  }

  function getStatus(query = {}) {
    strictKeys(query, ['taskId'], 'getStatus');
    const taskId = idOf(query.taskId, 'taskId');
    let board;
    try {
      board = dispatch.getProgress({ taskId });
    } catch (error) {
      return blocked(error.code ?? 'ESCOPE', error.message, { need: ['a task id inside this group and project'] });
    }
    const task = board?.task ?? null;
    if (!task) return blocked('ENOTMANAGED', 'task is not managed by the dispatch module in this scope');
    const summary = summaryOf(taskId);
    return { ok: true, status: 'reported', groupId, projectId, ...summary };
  }

  return { describe, suggestPositions, prepareWork, delegate, getStatus };
}
