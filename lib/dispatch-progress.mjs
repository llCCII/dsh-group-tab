import { createHash, randomUUID } from 'node:crypto';
import { TASK_STATES } from '../contract.mjs';

export const DISPATCH_STATES = Object.freeze(['running', 'waiting', 'stuck', 'paused', 'confirming', 'failed', 'ended']);
export const DISPATCH_RECEIPTS = Object.freeze(['delivery', 'accepted', 'executing', 'submitted', 'reviewed', 'delivered']);

const STATE_LABELS = Object.freeze({
  running: '执行中', waiting: '待执行', stuck: '卡住', paused: '暂停', confirming: '待确认', failed: '失败', ended: '结束',
});
const RECEIPT_LABELS = Object.freeze({
  delivery: '已投递', accepted: '已接单', executing: '执行中', submitted: '已提交', reviewed: '已复核', delivered: '已交付',
});
const OUTCOME_LABELS = Object.freeze({ assigned: '已派工', handedOff: '已转交', planned: '已规划', delivered: '待核实' });
const MANUAL_RECEIPTS = new Set(DISPATCH_RECEIPTS.filter((stage) => stage !== 'delivery'));

/**
 * Optional integration ports (not part of the frozen B0 contract):
 * dispatcher.mode: 'real' | 'simulated'; dispatcher.dispatch(request) returns synchronously
 *   { ok: true, receiptId?, messageId?, receipt? } or { ok: false, definitive: true, code?, reason? }.
 *   Throws, a Promise, or any other response is an unconfirmed outcome; the same intent is never resent.
 * staffing.provision(request) returns synchronously { employeeId } and must make that member directory-resolvable.
 * directory: read-only resolveRecipient/list/get surface supplied by B1 (or a test fixture).
 * receiptAuthority.verify(request) is the host's credential boundary. It must return a
 * verified attestation for reviewed/delivered receipts; see verifyReceiptAuthority below.
 */
export function createDispatchProgress({ store = null, contract: injected = null, groupId, projectId = null, directory = null, dispatcher = null, staffing = null, receiptAuthority = null, now = () => new Date().toISOString(), newId } = {}) {
  const storeContract = injected ?? store;
  if (!storeContract || typeof storeContract.read !== 'function' || typeof storeContract.emitEvent !== 'function') throw failure('ECONTRACT', 'contract store is required');
  // B0's frozen store exposes get*; the richer contract fixture exposes noun helpers.
  const contract = storeContract.group ? storeContract : {
    ...storeContract,
    group: (id) => storeContract.getGroup(id), employee: (id) => storeContract.getEmployee(id),
    project: (id) => storeContract.getProject(id), task: (id) => storeContract.getTask(id),
  };
  if (typeof groupId !== 'string' || !groupId) throw failure('EINVAL', 'groupId is required');
  if (projectId !== null && (typeof projectId !== 'string' || !projectId)) throw failure('EINVAL', 'projectId must be a string or null');
  assertScope();

  const inFlight = new Set();

  function assertScope() {
    contract.group(groupId);
    if (projectId !== null && contract.project(projectId).groupId !== groupId) throw failure('EGROUP', 'project belongs to another group');
  }

  function emit(key, type, data, actorEmployeeId = data.actorEmployeeId ?? null) {
    return contract.emitEvent({ idempotencyKey: key, type, groupId, projectId, actorEmployeeId, data });
  }

  function events() {
    return contract.read().events.filter((event) => event.groupId === groupId && event.projectId === projectId);
  }

  function byKey(key) {
    return contract.read().events.find((event) => event.idempotencyKey === key) || null;
  }

  function principal(input = {}) {
    const actor = input.actor && typeof input.actor === 'object' ? input.actor : {};
    const employeeId = input.actorEmployeeId ?? actor.employeeId ?? actor.id;
    if (typeof employeeId !== 'string' || !employeeId) throw failure('EAUTH', 'actorEmployeeId is required');
    let employee;
    try { employee = contract.employee(employeeId); } catch { throw failure('EAUTH', 'actor is not an employee'); }
    if (!employee || employee.status === 'disabled') throw failure('EAUTH', 'actor is disabled');
    return { type: input.actorType ?? actor.type ?? 'employee', employeeId };
  }

  function taskInScope(taskId) {
    if (typeof taskId !== 'string' || !taskId) throw failure('EINVAL', 'taskId is required');
    let task;
    try { task = contract.task(taskId); } catch { throw failure('ENOENT', 'task not found in this scope'); }
    if (task.groupId !== groupId || task.projectId !== projectId) throw failure('ESCOPE', 'task belongs to another scope');
    return task;
  }

  function rootOf(taskId, state = contract.read()) {
    const seen = new Set();
    let current = state.tasks.find((task) => task.id === taskId);
    if (!current) return null;
    while (current.parentId) {
      if (seen.has(current.id)) throw failure('ECYCLE', 'task parent cycle');
      seen.add(current.id);
      current = state.tasks.find((task) => task.id === current.parentId);
      if (!current) return null;
    }
    return current;
  }

  function authorizeRoot(actor, rootTaskId, { optional = false } = {}) {
    if (!rootTaskId && optional) return null;
    if (actor.type !== 'employee' && actor.type !== 'human') throw failure('EAUTH', 'unknown actor type');
    if (!rootTaskId && actor.type === 'employee') throw failure('EAUTH', 'employee is not root owner: cannot create a root task');
    const root = taskInScope(rootTaskId);
    if (root.parentId) throw failure('EAUTH', 'rootTaskId is not a root task');
    if (actor.type === 'employee' && root.employeeId !== actor.employeeId) throw failure('EAUTH', 'employee is not this root owner');
    return root;
  }

  function authorizeEmployee(task, actor) {
    if (actor.type !== 'human' && actor.type !== 'employee') throw failure('EAUTH', 'unknown or unauthorized actor');
    if (actor.type === 'employee' && task.employeeId !== actor.employeeId) throw failure('EAUTH', 'only the assigned employee may do this; employee is not owner');
  }

  function authorizeParent(parentId, root, actor) {
    if (!parentId) return null;
    const parent = taskInScope(parentId);
    if (root && rootOf(parent.id).id !== root.id) throw failure('EAUTH', 'parent task is outside the authorized root');
    if (actor.type === 'employee' && rootOf(parent.id).employeeId !== actor.employeeId && parent.employeeId !== actor.employeeId) {
      throw failure('EAUTH', 'employee is not authorized for this subtree');
    }
    return parent;
  }

  function scopeKey(op, clientKey = null) {
    if (clientKey != null && (typeof clientKey !== 'string' || !clientKey || clientKey.length > 160)) throw failure('EINVAL', 'idempotencyKey invalid');
    const raw = clientKey ?? `auto:${randomUUID()}`;
    return { raw, hash: hash([groupId, projectId ?? '<null>', op, raw]) };
  }

  function idemName(op, scopeHash, suffix = '') {
    return `b2:${op}:${scopeHash}${suffix}`;
  }

  function prepare(op, clientKey, fingerprint, kind, fields) {
    const scope = scopeKey(op, clientKey);
    const base = idemName(op, scope.hash);
    const key = `${base}:intent`;
    const prior = byKey(key);
    if (prior) {
      if (prior.type !== 'dispatch.intent' || prior.data.fingerprint !== fingerprint) throw failure('ECONFLICT', 'idempotency key was used for another request');
      return { ...prior.data, base, replayedIntent: true };
    }
    const intentId = `di_${hash([base, 'intent']).slice(0, 28)}`;
    const data = {
      intentId, operation: kind, scopeKey: base, clientKey: scope.raw, fingerprint,
      deliveryId: `dd_${hash([base, 'delivery']).slice(0, 28)}`, at: new Date().toISOString(), actorEmployeeId: fields.actorEmployeeId,
      ...fields,
    };
    emit(key, 'dispatch.intent', data);
    return { ...data, base, replayedIntent: false };
  }

  function unavailable(code, message, extra = {}) {
    return { ok: false, status: 'unavailable', unavailable: true, deliveryStatus: 'not_sent', verified: false, code, message, ...extra };
  }

  function dispatcherProblem() {
    if (!dispatcher || typeof dispatcher.dispatch !== 'function') return 'dispatcher port is unavailable';
    if (dispatcher.mode !== 'real' && dispatcher.mode !== 'simulated') return 'dispatcher.mode must be real or simulated';
    return null;
  }

  function progressInput(input, at = new Date().toISOString()) {
    const state = input.processingState ?? input.state ?? 'waiting';
    if (!DISPATCH_STATES.includes(state)) throw failure('EINVAL', 'initial state invalid');
    const completedItems = Array.isArray(input.completedItems) ? [...new Set(input.completedItems.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()))].slice(0, 50) : [];
    const total = Number.isInteger(input.total) && input.total >= 0 ? input.total : null;
    if (total !== null && completedItems.length > total) throw failure('EINVAL', 'completed exceeds total');
    return {
      taskId: '', state, completed: completedItems.length, total, completedItems,
      currentSeq: null, currentAction: typeof input.currentAction === 'string' ? input.currentAction.slice(0, 1000) : null,
      blockedReason: typeof input.blockedReason === 'string' && input.blockedReason.trim() ? input.blockedReason.slice(0, 2000) : null,
      updatedAt: at,
    };
  }

  function member(binding) {
    if (!binding || binding.ok === false || binding.reachable === false) return null;
    if (typeof binding.employeeId !== 'string' || typeof binding.sessionId !== 'string') return null;
    return binding;
  }

  function resolveExplicit(employeeId, { allowBusy = false } = {}) {
    if (!directory || typeof directory.resolveRecipient !== 'function') return { error: unavailable('EDIRECTORY_UNAVAILABLE', 'directory.resolveRecipient is unavailable') };
    try {
      const binding = member(directory.resolveRecipient({ employeeId, groupId, projectId }));
      if (!binding || binding.employeeId !== employeeId || binding.groupId !== groupId || binding.projectId !== projectId) {
        return { error: unavailable('EUNREACHABLE', 'employee has no verified reachable instance in this scope', { employeeId }) };
      }
      const session = contract.read().sessions.find((item) => item.id === binding.sessionId);
      const employee = contract.read().employees.find((item) => item.id === employeeId);
      if (!employee || employee.status === 'disabled' || !session || session.employeeId !== employeeId || session.groupId !== groupId || session.projectId !== projectId || session.status !== 'open') {
        return { error: unavailable('EUNREACHABLE', 'verified session does not match this scope', { employeeId }) };
      }
      if (binding.available === false && !allowBusy) {
        return { error: unavailable('EBUSY', 'employee already has active work', { employeeId, taskId: binding.taskId ?? null }) };
      }
      return { binding: { employeeId, sessionId: session.id, name: binding.name ?? employee.name ?? employeeId, available: binding.available !== false } };
    } catch (error) {
      return { error: unavailable(error.code || 'EUNREACHABLE', 'target resolution failed', { employeeId }) };
    }
  }

  function tokens(value) {
    return new Set(String(value).toLowerCase().split(/[\s,，、;；/|]+/u).map((x) => x.trim()).filter(Boolean));
  }

  function capabilities(employee) {
    const profile = employee.profile && typeof employee.profile === 'object' ? employee.profile : {};
    const enabled = Array.isArray(profile.skillPreferences?.enabled) ? profile.skillPreferences.enabled : [];
    const disabled = new Set(Array.isArray(profile.skillPreferences?.disabled) ? profile.skillPreferences.disabled : []);
    const text = [employee.name, employee.role, employee.note, profile.duties, ...enabled.filter((x) => !disabled.has(x)), ...(Array.isArray(employee.skills) ? employee.skills : [])].filter((x) => typeof x === 'string').join(' ');
    return { words: tokens(text), enabled: new Set(enabled) };
  }

  function autoResolve(requirement, exclude = new Set()) {
    if (typeof requirement !== 'string' || !requirement.trim()) return { error: unavailable('EREQUIREMENT', 'requirement is required for automatic selection') };
    if (!directory || typeof directory.list !== 'function') return { error: unavailable('EDIRECTORY_UNAVAILABLE', 'directory.list is unavailable') };
    let staff;
    // A directory may expose recipient verification without a working list projection.
    try { staff = directory.list(); } catch { staff = null; }
    if (!Array.isArray(staff)) staff = contract.read().employees.map((item) => ({ id: item.id }));
    const wanted = tokens(requirement);
    const ranked = [];
    for (const listed of staff) {
      if (!listed || !listed.id || exclude.has(listed.id)) continue;
      const employee = contract.read().employees.find((item) => item.id === listed.id);
      if (!employee || employee.status === 'disabled') continue;
      const cap = capabilities(employee);
      const score = [...wanted].filter((word) => cap.words.has(word) || cap.enabled.has(word)).length;
      if (score === 0) continue;
      const resolved = resolveExplicit(listed.id);
      if (resolved.binding) ranked.push({ binding: resolved.binding, score, id: listed.id });
    }
    ranked.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    if (!ranked.length) return { error: unavailable('ENO_AVAILABLE_MEMBER', 'no verified available member matches the requirement') };
    return ranked[0];
  }

  function asyncProvision(requirement, exclude) {
    if (!staffing || typeof staffing.provision !== 'function') return null;
    try {
      const created = staffing.provision({ groupId, projectId, requirement, exclude: [...exclude], requestedBy: null });
      if (!created || typeof created.employeeId !== 'string') return null;
      return resolveExplicit(created.employeeId);
    } catch { return null; }
  }

  function targetFor(input, exclude = new Set(), options = {}) {
    const employeeId = input.toEmployeeId ?? input.assigneeEmployeeId ?? null;
    if (employeeId !== null) return resolveExplicit(employeeId, { allowBusy: options.allowBusy === true });
    const first = autoResolve(input.requirement, exclude);
    if (first.binding) return first;
    const provisioned = asyncProvision(input.requirement, exclude);
    return provisioned || first;
  }

  function intentEvents(intentId, list = events()) {
    const mine = list.filter((event) => event.data?.intentId === intentId);
    const find = (type) => mine.find((event) => event.type === type) || null;
    return {
      intent: find('dispatch.intent'), sending: find('dispatch.sending'), outcome: find('dispatch.assigned') || find('dispatch.handoff'),
      uncertain: find('dispatch.uncertain'), failed: find('dispatch.deliveryFailed'),
    };
  }

  function nativeProgress(taskId) {
    return contract.read().progress.find((item) => item.taskId === taskId) || null;
  }

  function safeProgress(record) {
    if (!record) return null;
    return {
      taskId: record.taskId, state: record.state, completed: record.completed, total: record.total,
      completedItems: [...record.completedItems], currentSeq: record.currentSeq, currentAction: record.currentAction,
      blockedReason: record.blockedReason, updatedAt: record.updatedAt,
    };
  }

  function saveNativeProgress(taskId, record) {
    const nativeState = { waiting: 'pending', stuck: 'blocked', paused: 'blocked', confirming: 'running' }[record.state] || record.state;
    const input = {
      state: nativeState, completedItems: [...record.completedItems], total: record.total,
      currentSeq: record.currentSeq, currentAction: record.currentAction, blockedReason: record.blockedReason,
    };
    return contract.reportProgress(taskId, input);
  }

  function materialize(intent, outcome) {
    try {
      const planned = outcome.data.planned;
      const snapshot = planned.task;
      let exists = contract.read().tasks.find((task) => task.id === snapshot.id);
      if (!exists) {
        let session = contract.read().sessions.find((item) => item.id === snapshot.sessionId);
        if (!session && planned.createSession) session = contract.createSession(planned.session);
        if (!session) return false;
        if (session.employeeId !== snapshot.employeeId || session.groupId !== groupId || session.projectId !== projectId) return false;
        exists = contract.createTask({ id: snapshot.id, sessionId: session.id, parentId: snapshot.parentId ?? null, title: snapshot.title });
      }
      if (!exists) return false;
      if (!nativeProgress(snapshot.id)) saveNativeProgress(snapshot.id, { ...planned.initialProgress, taskId: snapshot.id });
      if (planned.supersedes) {
        const old = planned.supersedes;
        const oldNative = nativeProgress(old.taskId);
        const ending = {
          taskId: old.taskId, state: 'ended', completedItems: [...(oldNative?.completedItems ?? old.finalProgress.completedItems ?? [])], total: oldNative?.total ?? old.finalProgress.total ?? null,
          currentSeq: oldNative?.currentSeq ?? old.finalProgress.currentSeq ?? null, currentAction: oldNative?.currentAction ?? old.finalProgress.currentAction ?? null, blockedReason: oldNative?.blockedReason ?? old.finalProgress.blockedReason ?? null,
        };
        if (!oldNative || oldNative.state !== 'ended') saveNativeProgress(old.taskId, ending);
      }
      return true;
    } catch { return false; }
  }

  function toView(record, nativeTask, nativeProgressRecord, extra = {}) {
    const view = {
      taskId: record.taskId, title: record.title, employeeId: record.employeeId, sessionId: record.sessionId,
      groupId, projectId, parentId: record.parentId ?? null, rootTaskId: extra.rootTaskId ?? null,
      createdAt: record.createdAt ?? null, state: record.state ?? null, stateLabel: STATE_LABELS[record.state] ?? null,
      completed: record.completed ?? 0, total: record.total ?? null, completedItems: [...(record.completedItems ?? [])],
      currentSeq: record.currentSeq ?? null, currentAction: record.currentAction ?? null, blockedReason: record.blockedReason ?? null,
      progressUpdatedAt: record.progressUpdatedAt ?? null,
      managed: true, materialized: !!nativeTask,
      outcome: record.outcome ?? 'assigned', outcomeLabel: OUTCOME_LABELS[record.outcome ?? 'assigned'] ?? null,
      deliveryStatus: record.deliveryStatus ?? (record.outcome === 'planned' ? 'local' : 'confirmed'),
      deliveryMode: record.deliveryMode ?? null, simulated: record.deliveryMode === 'simulated' ? true : record.deliveryMode === 'real' ? false : null,
      verified: record.deliveryStatus === 'confirmed', supersededBy: record.supersededBy ?? null,
      connected: extra.connected ?? false, receipts: [...(record.receipts ?? [])].sort((a, b) => String(a.at).localeCompare(String(b.at))),
      receiptStages: [...new Set((record.receipts ?? []).map((receipt) => receipt.stage))],
    };
    if (extra.connected) {
      view.rootTaskId = extra.rootTaskId;
      view.currentReceipt = [...view.receipts].sort((a, b) => receiptRank(b) - receiptRank(a))[0]?.stage ?? 'delivery';
      view.currentReceiptLabel = RECEIPT_LABELS[view.currentReceipt];
    }
    return view;
  }

  function receiptRank(receipt) {
    return DISPATCH_RECEIPTS.indexOf(receipt.stage) * 1000000 + (receipt.round ?? 0) * 1000 + receipt.attempt * 100 + (receipt.at ? 1 : 0);
  }

  function project(list = events()) {
    const managed = new Map();
    const unverified = new Map();
    const failed = new Map();
    const receiptsSeen = new Set();
    const snapshotTask = (id) => contract.read().tasks.find((task) => task.id === id) || null;

    function ensure(id, origin) {
      if (managed.has(id)) return managed.get(id);
      const t = snapshotTask(id);
      if (!t) return null;
      const record = {
        taskId: id, title: t.title, employeeId: t.employeeId, sessionId: t.sessionId, parentId: t.parentId,
        createdAt: t.createdAt, state: null, outcome: 'progress', deliveryStatus: 'local', deliveryMode: null, receipts: [],
      };
      managed.set(id, record);
      return record;
    }

    function applyProgress(record, data) {
      record.state = data.state;
      record.completed = data.completed ?? (data.completedItems?.length ?? 0);
      record.total = data.total ?? null;
      record.completedItems = data.completedItems ?? [];
      record.currentSeq = data.currentSeq ?? null;
      record.currentAction = data.currentAction ?? null;
      record.blockedReason = data.blockedReason ?? null;
      record.progressUpdatedAt = data.at ?? data.updatedAt ?? null;
    }

    for (const event of list) {
      const d = event.data || {};
      if (event.type === 'dispatch.intent') {
        unverified.set(d.intentId, { intentId: d.intentId, deliveryId: d.deliveryId, taskId: d.taskId, fromTaskId: d.fromTaskId ?? null, operation: d.operation, title: d.planned?.task?.title ?? null, employeeId: d.planned?.task?.employeeId ?? null, parentId: d.planned?.task?.parentId ?? null, deliveryStatus: 'prepared', verified: false, simulated: d.mode === 'simulated', mode: d.mode ?? null, state: null, requestedAt: d.at });
      } else if (event.type === 'dispatch.sending') {
        const item = unverified.get(d.intentId);
        if (item) { item.deliveryStatus = 'pending_verification'; item.sendingAt = d.at; }
      } else if (event.type === 'dispatch.uncertain') {
        const item = unverified.get(d.intentId);
        if (item) { item.deliveryStatus = 'pending_verification'; item.reason = d.reason ?? 'UNCONFIRMED'; item.uncertainAt = d.at; }
      } else if (event.type === 'dispatch.deliveryFailed') {
        failed.set(d.intentId, { intentId: d.intentId, deliveryId: d.deliveryId, taskId: d.taskId, deliveryStatus: 'failed', verified: false, reason: d.reason ?? d.code ?? 'REJECTED', at: d.at });
      } else if (event.type === 'dispatch.planned') {
        const t = d.planned.task;
        const record = { ...t, taskId: t.id, state: d.planned.initialProgress.state, ...d.planned.initialProgress, progressUpdatedAt: d.at, outcome: 'planned', deliveryStatus: 'local', deliveryMode: null, receipts: [] };
        managed.set(t.id, record);
        unverified.delete(d.intentId ?? '');
      } else if (event.type === 'dispatch.assigned' || event.type === 'dispatch.handoff') {
        const t = d.planned.task;
        const rec = { ...t, taskId: t.id, state: d.planned.initialProgress.state, ...d.planned.initialProgress, progressUpdatedAt: d.at, outcome: d.planned.outcome ?? 'assigned', deliveryStatus: 'confirmed', deliveryMode: d.mode, verified: true, receipts: [] };
        const deliveryReceipt = { id: `ddr_${hash([d.intentId, 'delivery']).slice(0, 24)}`, stage: 'delivery', attempt: 1, round: 0, actorEmployeeId: d.actorEmployeeId, at: d.at, note: d.mode === 'simulated' ? '模拟投递适配器已确认，非真实投递' : '真实投递适配器已确认', evidence: { deliveryId: d.deliveryId, mode: d.mode, simulated: d.mode === 'simulated', ack: d.ack ?? {} } };
        rec.receipts.push(deliveryReceipt);
        if (event.type === 'dispatch.handoff' && d.planned.supersedes) {
          const old = d.planned.supersedes;
          let oldRec = managed.get(old.taskId);
          if (!oldRec) {
            oldRec = { ...old.task, taskId: old.taskId, receipts: [] };
            managed.set(old.taskId, oldRec);
          }
          applyProgress(oldRec, { state: 'ended', ...old.finalProgress, at: d.at });
          oldRec.state = 'ended';
          oldRec.outcome = 'handedOff';
          oldRec.supersededBy = t.id;
          oldRec.deliveryStatus = oldRec.deliveryStatus ?? 'confirmed';
        }
        managed.set(t.id, rec);
        unverified.delete(d.intentId ?? '');
        failed.delete(d.intentId ?? '');
      } else if (event.type === 'dispatch.progress') {
        let rec = managed.get(d.taskId);
        if (!rec) rec = ensure(d.taskId, 'progress');
        if (rec) {
          applyProgress(rec, d);
          if (!rec.outcome) rec.outcome = rec.deliveryStatus === 'local' ? 'local' : 'assigned';
        }
      } else if (event.type === 'dispatch.receipt') {
        let rec = managed.get(d.taskId);
        if (!rec) rec = ensure(d.taskId, 'receipt');
        if (rec && d.receipt && !receiptsSeen.has(d.receipt.id)) {
          receiptsSeen.add(d.receipt.id);
          rec.receipts.push(d.receipt);
        }
      }
    }

    const state = contract.read();
    const native = new Map(state.tasks.filter((task) => task.groupId === groupId && task.projectId === projectId).map((task) => [task.id, task]));
    const views = [];
    for (const [id, record] of managed) {
      const nativeTask = native.get(id) || null;
      const root = rootOf(id, state);
      views.push(toView(record, nativeTask, nativeTask ? state.progress.find((p) => p.taskId === id) : null, {
        connected: !!nativeTask, rootTaskId: root?.id ?? null,
      }));
    }
    const columns = Object.fromEntries(DISPATCH_STATES.map((key) => [key, views.filter((view) => view.state === key)]));
    const managedIds = new Set(managed.keys());
    const unmanaged = [...native.values()].filter((task) => !managedIds.has(task.id)).map((task) => ({
      taskId: task.id, title: task.title, employeeId: task.employeeId, sessionId: task.sessionId, parentId: task.parentId,
      groupId: task.groupId, projectId: task.projectId, managed: false, state: null, nativeProgress: safeProgress(state.progress.find((p) => p.taskId === task.id)),
    }));
    return {
      groupId, projectId, states: [...DISPATCH_STATES], receiptStages: [...DISPATCH_RECEIPTS], stateLabels: { ...STATE_LABELS }, receiptLabels: { ...RECEIPT_LABELS },
      columns, counts: Object.fromEntries(DISPATCH_STATES.map((key) => [key, columns[key].length])), tasks: views,
      unverified: [...unverified.values()], failedDeliveries: [...failed.values()], unmanaged,
      deliveries: {
        real: views.filter((view) => view.deliveryMode === 'real').map((view) => view.taskId),
        simulated: views.filter((view) => view.deliveryMode === 'simulated').map((view) => view.taskId),
        local: views.filter((view) => view.deliveryMode === null || view.deliveryMode === undefined).map((view) => view.taskId),
      },
      totalManaged: views.length, totalUnverified: unverified.size,
    };
  }

  function freshView(taskId, projected = null) {
    const board = projected || project();
    return board.tasks.find((task) => task.taskId === taskId) || null;
  }

  function confirmedResult(intent, outcome, extra = {}) {
    const materialized = materialize(intent, outcome);
    const view = freshView(outcome.data.taskId);
    if (view) {
      view.materialized = materialized;
      view.connected = materialized;
    }
    return {
      ok: true, status: 'confirmed', deliveryStatus: 'confirmed', verified: true, simulated: outcome.data.mode === 'simulated', replayed: !!extra.replayed,
      taskId: outcome.data.taskId, task: view, deliveryReceipt: view?.receipts?.find((r) => r.stage === 'delivery') ?? null,
      materialized, ...(extra.fromTaskId ? { fromTaskId: extra.fromTaskId } : {}),
    };
  }

  function deliver(intent) {
    if (dispatcherProblem()) return unavailable('EDISPATCHER_UNAVAILABLE', dispatcherProblem());
    let found = intentEvents(intent.intentId);
    if (found.outcome) return confirmedResult(intent, found.outcome, { replayed: true, fromTaskId: intent.fromTaskId });
    if (found.failed) return { ok: false, status: 'failed', deliveryStatus: 'failed', verified: false, simulated: intent.mode === 'simulated', code: 'EDELIVERY_REJECTED', message: 'dispatcher definitively rejected delivery; the same intent is not retried', reason: found.failed.data.reason ?? null, taskId: intent.taskId };
    if (found.uncertain || found.sending) return { ok: false, status: 'pending_verification', deliveryStatus: 'pending_verification', verified: false, unconfirmed: true, simulated: intent.mode === 'simulated', code: 'EDELIVERY_UNVERIFIED', message: 'dispatch attempt has no confirmed outcome; not resent', taskId: intent.taskId };
    if (inFlight.has(intent.intentId)) return { ok: false, status: 'pending_verification', deliveryStatus: 'pending_verification', verified: false, unconfirmed: true, code: 'EDELIVERY_IN_FLIGHT', message: 'dispatch is already in flight', taskId: intent.taskId };
    try {
      emit(`${intent.base}:sending`, 'dispatch.sending', { intentId: intent.intentId, deliveryId: intent.deliveryId, taskId: intent.taskId, fromTaskId: intent.fromTaskId ?? null, mode: intent.mode, at: new Date().toISOString(), actorEmployeeId: intent.actorEmployeeId });
    } catch (error) {
      return { ok: false, status: 'prepared', deliveryStatus: 'prepared', verified: false, code: error.code || 'EWRITE', message: 'sending marker could not be persisted; adapter was not called', taskId: intent.taskId };
    }
    inFlight.add(intent.intentId);
    let response;
    let threw = false;
    try {
      const request = structuredClone({
        intentId: intent.intentId, deliveryId: intent.deliveryId, idempotencyKey: intent.clientKey, mode: intent.mode, operation: intent.operation,
        fromTaskId: intent.fromTaskId ?? null, toEmployeeId: intent.planned.task.employeeId, taskId: intent.taskId,
        parentId: intent.planned.task.parentId ?? null, title: intent.planned.task.title, payload: intent.payload,
      });
      response = dispatcher.dispatch(request);
    } catch { threw = true; }
    if (!threw && response && typeof response.then === 'function') {
      const pending = (reason, write = true) => {
        if (write) {
          try { emit(`${intent.base}:uncertain`, 'dispatch.uncertain', { intentId: intent.intentId, deliveryId: intent.deliveryId, taskId: intent.taskId, mode: intent.mode, actorEmployeeId: intent.actorEmployeeId, at: new Date().toISOString(), reason }); } catch { /* sending remains durable */ }
        }
        return { ok: false, status: 'pending_verification', deliveryStatus: 'pending_verification', verified: false, unconfirmed: true, simulated: intent.mode === 'simulated', code: 'EDELIVERY_UNVERIFIED', reason, message: 'delivery outcome is unconfirmed; the same intent is not resent', taskId: intent.taskId, deliveryId: intent.deliveryId };
      };
      return Promise.resolve(response).then((answer) => {
        if (!answer || typeof answer !== 'object') return pending('INVALID_ACK');
        if (answer.ok === false && answer.definitive === true) {
          try {
            emit(`${intent.base}:failed`, 'dispatch.deliveryFailed', { intentId: intent.intentId, deliveryId: intent.deliveryId, taskId: intent.taskId, mode: intent.mode, actorEmployeeId: intent.actorEmployeeId, at: new Date().toISOString(), definitive: true, reason: answer.code ?? 'REJECTED' });
            return { ok: false, status: 'failed', deliveryStatus: 'failed', verified: false, simulated: intent.mode === 'simulated', code: 'EDELIVERY_REJECTED', reason: answer.code ?? 'REJECTED', taskId: intent.taskId };
          } catch { return pending('FAILURE_UNWRITTEN', false); }
        }
        const ack = answer.receipt && typeof answer.receipt === 'object' ? answer.receipt : {};
        if (answer.ok !== true || (answer.taskId !== undefined && answer.taskId !== intent.taskId)
          || (answer.toEmployeeId !== undefined && answer.toEmployeeId !== intent.planned.task.employeeId)
          || (ack.taskId !== undefined && ack.taskId !== intent.taskId)
          || (ack.employeeId !== undefined && ack.employeeId !== intent.planned.task.employeeId)) return pending('ACK_IDENTITY_MISMATCH');
        const recorded = {};
        for (const name of ['receiptId', 'messageId', 'jobId']) if (typeof answer[name] === 'string') recorded[name] = answer[name].slice(0, 200);
        if (answer.receipt && typeof answer.receipt === 'object') recorded.receipt = { receiptId: answer.receipt.receiptId ?? null, channel: answer.receipt.channel ?? null };
        try {
          const outcome = emit(`${intent.base}:outcome`, intent.operation === 'handoff' ? 'dispatch.handoff' : 'dispatch.assigned', { intentId: intent.intentId, deliveryId: intent.deliveryId, taskId: intent.taskId, fromTaskId: intent.fromTaskId ?? null, operation: intent.operation, actorEmployeeId: intent.actorEmployeeId, toEmployeeId: intent.planned.task.employeeId, at: new Date().toISOString(), mode: intent.mode, ack: recorded, planned: intent.planned });
          return confirmedResult(intent, outcome);
        } catch { return pending('ASYNC_OUTCOME_UNWRITTEN', false); }
      }, () => pending('DISPATCH_REJECTED')).catch(() => pending('ASYNC_SETTLEMENT_FAILED', false)).finally(() => inFlight.delete(intent.intentId));
    }
    inFlight.delete(intent.intentId);
    const confirmed = !threw && response && typeof response === 'object' && typeof response.then !== 'function' && response.ok === true;
    if (confirmed) {
      const ack = {};
      for (const name of ['receiptId', 'messageId', 'jobId']) if (typeof response[name] === 'string') ack[name] = response[name].slice(0, 200);
      if (response.receipt && typeof response.receipt === 'object') ack.receipt = { receiptId: response.receipt.receiptId ?? null, channel: response.receipt.channel ?? null };
      const data = {
        intentId: intent.intentId, deliveryId: intent.deliveryId, taskId: intent.taskId, fromTaskId: intent.fromTaskId ?? null,
        operation: intent.operation, actorEmployeeId: intent.actorEmployeeId, toEmployeeId: intent.planned.task.employeeId,
        at: new Date().toISOString(), mode: intent.mode, ack, planned: intent.planned,
      };
      try {
        const outcome = emit(`${intent.base}:outcome`, intent.operation === 'handoff' ? 'dispatch.handoff' : 'dispatch.assigned', data);
        return confirmedResult(intent, outcome);
      } catch {
        return { ok: false, status: 'pending_verification', deliveryStatus: 'pending_verification', verified: false, unconfirmed: true, code: 'EOUTCOME_UNWRITTEN', message: 'adapter returned ok but the outcome event could not be written; not resent', taskId: intent.taskId, deliveryId: intent.deliveryId };
      }
    }
    if (!threw && response && typeof response === 'object' && response.ok === false && response.definitive === true) {
      const reason = typeof response.code === 'string' ? response.code.slice(0, 120) : 'REJECTED';
      try {
        emit(`${intent.base}:failed`, 'dispatch.deliveryFailed', { intentId: intent.intentId, deliveryId: intent.deliveryId, taskId: intent.taskId, mode: intent.mode, actorEmployeeId: intent.actorEmployeeId, at: new Date().toISOString(), definitive: true, reason });
        return { ok: false, status: 'failed', deliveryStatus: 'failed', verified: false, simulated: intent.mode === 'simulated', code: 'EDELIVERY_REJECTED', reason, message: 'dispatcher definitively rejected delivery', taskId: intent.taskId };
      } catch {
        return { ok: false, status: 'pending_verification', deliveryStatus: 'pending_verification', verified: false, unconfirmed: true, code: 'EFAIL_UNWRITTEN', message: 'failure receipt could not be written; not resent', taskId: intent.taskId };
      }
    }
    const reason = threw ? 'DISPATCH_EXCEPTION' : (response && typeof response.then === 'function' ? 'ASYNC_ACK_UNSUPPORTED' : 'INVALID_ACK');
    try {
      emit(`${intent.base}:uncertain`, 'dispatch.uncertain', { intentId: intent.intentId, deliveryId: intent.deliveryId, taskId: intent.taskId, mode: intent.mode, actorEmployeeId: intent.actorEmployeeId, at: new Date().toISOString(), reason });
    } catch { /* the durable sending marker already prevents resend */ }
    return { ok: false, status: 'pending_verification', deliveryStatus: 'pending_verification', verified: false, unconfirmed: true, simulated: intent.mode === 'simulated', code: 'EDELIVERY_UNVERIFIED', reason, message: 'delivery outcome is unconfirmed; the same intent is not resent', taskId: intent.taskId, deliveryId: intent.deliveryId };
  }

  function assign(input = {}) {
    assertScope();
    const actor = principal(input);
    const modeProblem = dispatcherProblem();
    if (modeProblem) return unavailable('EDISPATCHER_UNAVAILABLE', modeProblem);
    const root = authorizeRoot(actor, input.rootTaskId, { optional: actor.type === 'human' });
    const parent = authorizeParent(input.parentTaskId ?? null, root, actor);
    if (root && parent && parent.id === root.id && input.parentTaskId === undefined) { /* explicit default below */ }
    const actualParent = parent ?? root ?? null;
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title || title.length > 200) throw failure('EINVAL', 'title is required (<=200)');
    const operation = input.operation === 'handoff' ? 'handoff' : 'assign';
    const key = input.idempotencyKey ?? input.key ?? null;
    const op = operation === 'handoff' ? 'handoff' : 'assign';
    const scope = scopeKey(op, key);
    const staticFingerprint = hash({ kind: op, actor: actor.employeeId, root: root?.id ?? null, parent: actualParent?.id ?? null, title, requirement: input.requirement ?? null, context: input.context ?? null, state: input.state ?? null });
    const existing = byKey(idemName(op, scope.hash) + ':intent');
    if (existing) {
      if (existing.data.staticFingerprint !== staticFingerprint) throw failure('ECONFLICT', 'idempotency key was used for another request');
      return deliver({ ...existing.data, base: existing.data.scopeKey, replayedIntent: true });
    }
    const target = targetFor(input);
    if (target.error) return target.error;
    const binding = target.binding;
    const fingerprint = hash({ kind: op, actor: actor.employeeId, to: binding.employeeId, session: binding.sessionId, root: root?.id ?? null, parent: actualParent?.id ?? null, title, requirement: input.requirement ?? null, context: input.context ?? null, state: input.state ?? null });
    let intent;
    if (operation === 'handoff' && input.__planDerived !== true) {
      throw failure('EINVAL', 'handoff must use handoffTask');
    }
    const base = idemName(op, scope.hash);
    const stamp = new Date().toISOString();
    const intentId = `di_${hash([base, 'intent']).slice(0, 28)}`;
    const taskId = `dt_${hash([intentId, 'task']).slice(0, 28)}`;
    const initial = progressInput({ ...(input.initialProgress || {}), state: input.state ?? input.initialProgress?.state ?? 'waiting' }, stamp);
    initial.taskId = taskId;
    const planned = {
      outcome: 'assigned', createSession: false,
      task: { id: taskId, title, sessionId: input.sessionId && input.forceNewSession ? input.sessionId : binding.sessionId, employeeId: binding.employeeId, parentId: actualParent?.id ?? null, createdAt: stamp },
      initialProgress: initial,
    };
    const fields = {
      mode: dispatcher.mode, actorEmployeeId: actor.employeeId, fromTaskId: actualParent?.id ?? root?.id ?? null, staticFingerprint,
      taskId, deliveryId: `dd_${hash([base, 'delivery']).slice(0, 28)}`, planned,
      payload: { title, context: input.context ?? null, requirement: input.requirement ?? null, rootTaskId: root?.id ?? null, parentTaskId: actualParent?.id ?? null },
    };
    intent = prepare(op, key, fingerprint, 'assign', fields);
    return deliver(intent);
  }

  function requestAssist(input = {}) {
    return assign({ ...input, operation: 'assign' });
  }

  function handoffTask(input = {}) {
    assertScope();
    const actor = principal(input);
    const modeProblem = dispatcherProblem();
    if (modeProblem) return unavailable('EDISPATCHER_UNAVAILABLE', modeProblem);
    const fromTask = taskInScope(input.taskId ?? input.fromTaskId);
    const root = rootOf(fromTask.id, contract.read());
    if (!root) throw failure('EINVAL', 'source task has no root');
    if (input.rootTaskId && input.rootTaskId !== root.id) throw failure('EAUTH', 'rootTaskId mismatch');
    const before = freshView(fromTask.id);
    const controllerId = before?.receipts.find((r) => r.stage === 'delivery')?.actorEmployeeId ?? root.employeeId;
    if (actor.type === 'employee' && actor.employeeId !== controllerId) throw failure('EAUTH', 'employee is not root owner');
    if (input.taskId === undefined && input.fromTaskId === undefined) throw failure('EINVAL', 'taskId is required');
    if (actor.type === 'human' && actor.employeeId !== controllerId) {
      const manager = contract.employee(actor.employeeId);
      if (!manager || manager.status === 'disabled') throw failure('EAUTH', 'actor cannot hand off');
    }
    const title = typeof input.title === 'string' ? input.title.trim() : fromTask.title;
    if (!title || title.length > 200) throw failure('EINVAL', 'title invalid');
    const key = input.idempotencyKey ?? input.key ?? null;
    const op = 'handoff';
    const scope = scopeKey(op, key);
    const staticFingerprint = hash({ kind: 'handoff', actor: actor.employeeId, from: fromTask.id, title, requirement: input.requirement ?? null, context: input.context ?? null, takeover: input.takeover === true });
    const existing = byKey(idemName(op, scope.hash) + ':intent');
    if (existing) {
      if (existing.data.staticFingerprint !== staticFingerprint) throw failure('ECONFLICT', 'idempotency key was used for another request');
      return deliver({ ...existing.data, base: existing.data.scopeKey, replayedIntent: true });
    }
    if (before && before.state === 'ended') throw failure('EENDED', 'task already ended');
    if (input.takeover === true && actor.employeeId !== controllerId && actor.type !== 'human') throw failure('EAUTH', 'takeover requires the root owner');
    const target = targetFor(input, new Set(), { allowBusy: true });
    if (target.error) return target.error;
    const binding = target.binding;
    const sameWorker = binding.employeeId === fromTask.employeeId && binding.sessionId === fromTask.sessionId;
    if (sameWorker) return unavailable('ESAME_INSTANCE', 'handoff target is the same employee instance');
    if (!binding.available) return unavailable('EBUSY', 'handoff target already has active work', { employeeId: binding.employeeId });
    const fingerprint = hash({ kind: 'handoff', actor: actor.employeeId, from: fromTask.id, to: binding.employeeId, session: binding.sessionId, title, requirement: input.requirement ?? null, context: input.context ?? null, takeover: input.takeover === true });
    const stamp = new Date().toISOString();
    const base = idemName(op, scope.hash);
    const intentId = `di_${hash([base, 'intent']).slice(0, 28)}`;
    const taskId = `dt_${hash([intentId, 'task']).slice(0, 28)}`;
    const oldRec = before || toView({
      taskId: fromTask.id, ...fromTask, state: null, deliveryMode: null, receipts: [],
    }, fromTask, nativeProgress(fromTask.id));
    const carriedState = input.takeover ? (before?.state === 'ended' ? 'waiting' : (before?.state ?? 'running')) : 'waiting';
    const carried = input.takeover ? { ...progressInput({ ...(oldRec ?? {}), state: carriedState }, stamp), currentSeq: oldRec?.currentSeq ?? null } : progressInput({ state: 'waiting' }, stamp);
    carried.taskId = taskId;
    const fromSnapshot = {
      id: fromTask.id, title: fromTask.title, employeeId: fromTask.employeeId, sessionId: fromTask.sessionId, parentId: fromTask.parentId, createdAt: fromTask.createdAt,
    };
    const planned = {
      outcome: 'assigned', createSession: false,
      task: { id: taskId, title, sessionId: binding.sessionId, employeeId: binding.employeeId, parentId: root.id, createdAt: stamp },
      initialProgress: carried,
      supersedes: { taskId: fromTask.id, task: fromSnapshot, finalProgress: { completed: oldRec.completed ?? 0, total: oldRec.total ?? null, completedItems: [...(oldRec.completedItems ?? [])], currentSeq: oldRec.currentSeq ?? null, currentAction: oldRec.currentAction ?? null, blockedReason: oldRec.blockedReason ?? null } },
    };
    const fields = {
      mode: dispatcher.mode, actorEmployeeId: actor.employeeId, fromTaskId: fromTask.id, taskId, staticFingerprint,
      deliveryId: `dd_${hash([base, 'delivery']).slice(0, 28)}`, planned,
      payload: { title: `转交：${title}`, context: input.context ?? null, requirement: input.requirement ?? null, originalTaskId: fromTask.id, originalEmployeeId: fromTask.employeeId, originalSessionId: fromTask.sessionId, takeover: input.takeover === true },
    };
    const intent = prepare(op, key, fingerprint, 'handoff', fields);
    return deliver(intent);
  }

  async function planTask(input = {}) {
    assertScope();
    const actor = principal(input);
    const key = input.idempotencyKey ?? input.key ?? null;
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title || title.length > 200) throw failure('EINVAL', 'title is required (<=200)');
    const actorBinding = resolveExplicit(actor.employeeId, { allowBusy: true });
    if (actorBinding.error) return actorBinding.error;
    const req = Array.isArray(input.requirements) ? input.requirements : [];
    if (req.length > 20) throw failure('EINVAL', 'at most 20 requirements');
    const tasks = req.map((item, index) => {
      if (!item || typeof item !== 'object' || typeof item.title !== 'string' || !item.title.trim() || typeof item.requirement !== 'string' || !item.requirement.trim()) throw failure('EINVAL', `requirements[${index}] needs title and requirement`);
      return { index, title: item.title.trim().slice(0, 200), requirement: item.requirement.trim().slice(0, 2000), context: item.context ?? null };
    });
    if (input.consult === true && !tasks.length) tasks.push({ index: 0, title: `咨询：${title}`.slice(0, 200), requirement: typeof input.requirement === 'string' ? input.requirement : title, context: input.context ?? null });
    const op = 'plan';
    const fingerprint = hash({ kind: op, actor: actor.employeeId, title, rootTaskId: input.rootTaskId ?? null, consult: input.consult === true, requirements: tasks.map((t) => [t.title, t.requirement, t.context]), context: input.context ?? null });
    const scope = scopeKey(op, key);
    const base = idemName(op, scope.hash);
    const rootKey = `${base}:planned`;
    let rootEvent = byKey(rootKey);
    const replayRoot = Boolean(rootEvent);
    let rootTaskId;
    if (rootEvent) {
      if (rootEvent.data.fingerprint !== fingerprint) throw failure('ECONFLICT', 'idempotency key was used for another request');
      rootTaskId = rootEvent.data.taskId;
    } else {
      if (!actorBinding.binding.available) return unavailable('EBUSY', 'plan controller already has active work', { employeeId: actor.employeeId });
      let root = null;
      if (input.rootTaskId) {
        root = taskInScope(input.rootTaskId);
        if (root.parentId) throw failure('EAUTH', 'rootTaskId is not a root task');
        if (actor.type === 'employee' && root.employeeId !== actor.employeeId) throw failure('EAUTH', 'employee is not root owner');
      }
      rootTaskId = root?.id ?? `dt_${hash([base, 'root-task']).slice(0, 28)}`;
      const stamp = new Date().toISOString();
      const initial = progressInput({ state: 'waiting' }, stamp);
      initial.taskId = rootTaskId;
      const rootSession = root ? contract.read().sessions.find((s) => s.id === root.sessionId) : contract.read().sessions.find((s) => s.employeeId === actor.employeeId && s.groupId === groupId && s.projectId === projectId && s.status === 'open');
      const sessionId = root ? root.sessionId : (rootSession?.id ?? `ds_${hash([base, 'root-session']).slice(0, 28)}`);
      const rootPlanned = {
        task: { id: rootTaskId, title, sessionId, employeeId: actor.employeeId, parentId: null, createdAt: stamp },
        createSession: !root && !rootSession,
        session: !root && !rootSession ? { id: sessionId, employeeId: actor.employeeId, groupId, projectId, title: `调度：${title}`.slice(0, 200) } : null,
        initialProgress: initial, fingerprint,
      };
      try {
        rootEvent = emit(rootKey, 'dispatch.planned', { intentId: null, taskId: rootTaskId, mode: null, actorEmployeeId: actor.employeeId, at: stamp, fingerprint, planned: rootPlanned });
      } catch (error) {
        return unavailable(error.code || 'EWRITE', 'plan intent could not be persisted', { phase: 'planned' });
      }
    }
    try {
      const planned = rootEvent.data.planned;
      if (!planned) throw failure('ECORRUPT', 'planned root is missing');
      let existing = contract.read().tasks.find((t) => t.id === rootTaskId);
      if (!existing) {
        if (planned.createSession && !contract.read().sessions.find((s) => s.id === planned.task.sessionId)) contract.createSession(planned.session);
        // The session may have been provisioned by the host before the task.
        existing = contract.createTask({ id: rootTaskId, sessionId: planned.task.sessionId, title: planned.task.title });
      }
      if (!nativeProgress(rootTaskId)) saveNativeProgress(rootTaskId, { ...planned.initialProgress, taskId: rootTaskId });
    } catch (error) {
      return unavailable(error.code || 'EWRITE', `planned root could not be materialized: ${error.message}`, { phase: 'materialize', rootTaskId });
    }
    const results = [];
    const used = new Set();
    for (let i = 0; i < tasks.length; i += 1) {
      const item = { ...tasks[i] };
        const derived = { ...input, actorType: actor.type, operation: 'assign', title: item.title, context: input.context ?? item.context, requirement: item.requirement, parentTaskId: rootTaskId, rootTaskId: input.rootTaskId ?? rootTaskId, idempotencyKey: `${scope.hash}:sub:${i}`, __planDerived: true };
      delete derived.requirements; delete derived.consult;
      let chosen = null;
      if (replayRoot) {
        const priorIntent = byKey(idemName('assign', scopeKey('assign', derived.idempotencyKey).hash) + ':intent');
        if (!priorIntent) {
          results.push({ subtaskId: null, ...unavailable('ENOTDISPATCHED', 'replay does not dispatch work that has no prior intent'), kind: 'subtask' });
          continue;
        }
      } else if ((input.auto === true || input.toEmployeeId === undefined && input.assigneeEmployeeId === undefined) && typeof directory?.list === 'function') {
        chosen = autoResolve(item.requirement, used);
        if (chosen.binding) derived.toEmployeeId = chosen.binding.employeeId;
        else if (input.toEmployeeId === undefined && input.assigneeEmployeeId === undefined) {
          results.push({ subtaskId: null, ...unavailable('ENOELIGIBLE', 'no eligible worker for this requirement'), kind: 'subtask' });
          continue;
        }
      }
      if (input.toEmployeeId !== undefined || input.assigneeEmployeeId !== undefined) derived.toEmployeeId = input.toEmployeeId ?? input.assigneeEmployeeId;
      const res = await assign(derived);
      if (res.ok || res.status === 'pending_verification') {
        if (chosen?.binding) used.add(chosen.binding.employeeId);
        else if (res.task?.employeeId) used.add(res.task.employeeId);
      }
      results.push({ subtaskId: res.taskId ?? res.task?.taskId ?? null, ...res });
    }
    const replays = rootEvent && results.every((r) => r.replayed);
    const ok = results.every((r) => r.ok);
    return { ok, kind: 'plan', status: ok ? 'confirmed' : results.some((r) => r.status === 'pending_verification') ? 'pending_verification' : 'partial', replayed: !!replays, rootTaskId, rootTask: freshView(rootTaskId), subtasks: results, simulated: results.some((r) => r.simulated === true), real: results.some((r) => r.simulated === false) };
  }

  function stamp() {
    const at = now();
    if (typeof at !== 'string' || !at) throw failure('ECLOCK', 'now() must return an ISO time string');
    return at;
  }

  function itemList(value) {
    if (!Array.isArray(value)) throw failure('EINVAL', 'progress.completedItems: invalid');
    const seen = new Set();
    for (const item of value) {
      if (typeof item !== 'string') throw failure('EINVAL', 'progress.completedItems: invalid');
      const text = item.trim();
      if (text) seen.add(text);
    }
    return [...seen];
  }

  function reportProgress(taskId, input = {}) {
    assertScope();
    if (taskId && typeof taskId === 'object') {
      input = taskId;
      taskId = input.taskId ?? input.id;
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw failure('EINVAL', 'progress input must be an object');
    const task = taskInScope(taskId);
    const actor = principal(input);
    const before = freshView(taskId);
    if (!before) throw failure('ENOTMANAGED', 'only dispatch-managed tasks report dispatch progress');
    const root = rootOf(taskId, contract.read());
    if (!root) throw failure('ECORRUPT', 'task root is missing');
    const controllerId = before.receipts.find((r) => r.stage === 'delivery')?.actorEmployeeId ?? root.employeeId;
    const worker = actor.type === 'employee' && actor.employeeId === task.employeeId;
    const controller = actor.employeeId === controllerId;
    if (!worker && !controller) throw failure('EAUTH', 'only the assigned employee or root controller may report progress');
    const state = input.state ?? 'running';
    if (!DISPATCH_STATES.includes(state)) throw failure('EINVAL', 'progress.state: invalid');
    const completedItems = itemList(input.completedItems === undefined ? before.completedItems : input.completedItems);
    const total = input.total === undefined ? before.total : input.total;
    if (total !== null && (!Number.isInteger(total) || total < 0)) throw failure('EINVAL', 'progress.total: invalid');
    if (total !== null && completedItems.length > total) throw failure('EINVAL', 'progress: completed exceeds total');
    const currentSeq = input.currentSeq === undefined ? before.currentSeq : input.currentSeq;
    if (currentSeq !== null && (!Number.isInteger(currentSeq) || currentSeq < 0)) throw failure('EINVAL', 'progress.currentSeq: invalid');
    if (total !== null && currentSeq !== null && currentSeq > total) throw failure('EINVAL', 'progress.currentSeq: exceeds total');
    const currentAction = input.currentAction === undefined ? before.currentAction : input.currentAction;
    const blockedReason = input.blockedReason === undefined ? (state === 'running' || state === 'ended' ? null : before.blockedReason) : input.blockedReason;
    const verifiedDelivery = before.receipts.some((r) => r.stage === 'delivered' && r.verification?.kind === 'controller_delivery' && r.verification.verified === true);
    if (state === 'ended') {
      if (!controller || !verifiedDelivery) throw failure('EDELIVERY_REQUIRED', 'only the controller may end a task after trusted final delivery');
    } else if (!worker) {
      if (state === 'paused' || ((state === 'running' || state === 'waiting') && before.state === 'paused')) {
        // The root controller may pause or reopen a paused descendant.
      } else throw failure('EAUTH', 'controller may only pause or reopen paused work');
    }
    const key = input.idempotencyKey ?? input.key ?? null;
    const scope = scopeKey('progress', key);
    const fields = { taskId, actorEmployeeId: actor.employeeId, state, completedItems, total, currentSeq, currentAction: currentAction ?? '', blockedReason };
    const fp = hash(fields);
    const eventKey = idemName('progress', scope.hash, ':progress');
    const prior = byKey(eventKey);
    if (prior) {
      // Older events hashed absent actions as null before storage converted them to ''.
      if (prior.data.fingerprint !== fp && !(fields.currentAction === '' && prior.data.fingerprint === hash({ ...fields, currentAction: null }))) throw failure('ECONFLICT', 'progress idempotency key was used for another payload');
      return { ok: true, replayed: true, ...freshView(taskId) };
    }
    if (before.state === 'ended') throw failure('EENDED', 'ended task cannot report progress');
    if (state === 'paused' && !controller) throw failure('EAUTH', 'only the root controller may pause work');
    if (before.state === 'paused' && state !== 'paused' && !controller) throw failure('EPAUSED', 'paused work must be reopened by the root controller');
    const nativeState = { waiting: 'pending', stuck: 'blocked', paused: 'blocked', confirming: 'running' }[state] || state;
    const native = contract.reportProgress(taskId, { state: nativeState, completedItems, total, currentSeq, currentAction, blockedReason });
    const data = { ...safeProgress(native), state, taskId, actorEmployeeId: actor.employeeId, at: stamp(), fingerprint: fp };
    try { emit(eventKey, 'dispatch.progress', data, actor.employeeId); } catch (error) {
      throw failure(error.code || 'EWRITE', 'progress event could not be persisted');
    }
    return { ok: true, replayed: false, ...freshView(taskId) };
  }

  function receiptAttestation(request, stage, task, root, expected, controllerEmployeeId) {
    if (!receiptAuthority || typeof receiptAuthority.verify !== 'function') {
      throw failure('ERECEIPT_AUTHORITY', `receiptAuthority unavailable: trusted ${stage} verification is required`);
    }
    let attested;
    try { attested = receiptAuthority.verify(structuredClone(request)); } catch (error) {
      throw failure('ERECEIPT_ATTESTATION', `trusted verification failed: ${error?.message || 'unknown error'}`);
    }
    if (attested && typeof attested.then === 'function') throw failure('ERECEIPT_ATTESTATION', 'trusted verification must be synchronous');
    if (!attested || typeof attested !== 'object' || attested.ok !== true || attested.evidenceVerified !== true) throw failure('ERECEIPT_ATTESTATION', 'missing or unverified host attestation');
    const same = (a, b) => typeof a === 'string' && a.length > 0 && a === b;
    if (!same(attested.actorEmployeeId, request.actorEmployeeId) || !same(attested.evidenceDigest, expected.evidenceDigest)) throw failure('ERECEIPT_ATTESTATION', 'attestation does not bind actor and evidence');
    if (!same(attested.taskId, request.taskId) || attested.attempt !== request.attempt || attested.round !== request.round) throw failure('ERECEIPT_ATTESTATION', 'attestation is not bound to this task, attempt and round');
    if (stage === 'reviewed') {
      if (attested.kind !== 'independent_review' || !same(attested.executorEmployeeId, task.employeeId)) throw failure('ERECEIPT_ATTESTATION', 'attestation is not an independent review of this executor');
      const reviewerProvider = typeof attested.reviewerProvider === 'string' ? attested.reviewerProvider.trim().toLowerCase() : '';
      const executorProvider = typeof attested.executorProvider === 'string' ? attested.executorProvider.trim().toLowerCase() : '';
      if (!reviewerProvider || !executorProvider || reviewerProvider === executorProvider) throw failure('ERECEIPT_ATTESTATION', 'reviewer and executor must be verified as independent providers');
      return { kind: attested.kind, verified: true, actorEmployeeId: request.actorEmployeeId, executorEmployeeId: task.employeeId, reviewerProvider, executorProvider, evidenceDigest: expected.evidenceDigest };
    }
    if (attested.kind !== 'controller_delivery' || !same(attested.controllerEmployeeId, controllerEmployeeId) || !same(attested.rootTaskId, root.id) || !same(attested.reviewedReceiptId, expected.reviewedReceiptId)) throw failure('ERECEIPT_ATTESTATION', 'attestation is not a controller delivery bound to the verified review');
    return { kind: attested.kind, verified: true, actorEmployeeId: request.actorEmployeeId, controllerEmployeeId, rootTaskId: root.id, reviewedReceiptId: expected.reviewedReceiptId, evidenceDigest: expected.evidenceDigest };
  }

  function recordReceipt(taskId, input = {}) {
    assertScope();
    if (taskId && typeof taskId === 'object') {
      input = taskId;
      taskId = input.taskId ?? input.id;
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw failure('EINVAL', 'receipt input must be an object');
    const task = taskInScope(taskId);
    const actor = principal(input);
    const stage = input.stage;
    if (!MANUAL_RECEIPTS.has(stage)) {
      if (stage === 'delivery') throw failure('EDELIVERY_AUTHORITY', 'delivery receipt must come from a confirmed dispatcher outcome');
      throw failure('EINVAL', 'receipt stage invalid');
    }
    const attempt = input.attempt ?? 1;
    const round = input.round ?? 0;
    if (!Number.isInteger(attempt) || attempt < 1 || !Number.isInteger(round) || round < 0) throw failure('EINVAL', 'receipt attempt/round invalid');
    if (input.note !== undefined && input.note !== null && (typeof input.note !== 'string' || input.note.length > 2000)) throw failure('EINVAL', 'receipt note invalid');
    if (input.evidence !== undefined && input.evidence !== null && (typeof input.evidence !== 'object' || Array.isArray(input.evidence))) throw failure('EINVAL', 'receipt evidence must be an object');
    let evidence = null;
    try { evidence = input.evidence === undefined || input.evidence === null ? null : structuredClone(input.evidence); } catch { throw failure('EINVAL', 'receipt evidence must be JSON-like'); }
    const evidenceDigest = evidence === null ? null : hash(evidence);
    const key = input.idempotencyKey ?? input.key ?? null;
    const scope = scopeKey('receipt', key);
    const eventKey = idemName('receipt', scope.hash, ':receipt');
    const fp = hash({ taskId, stage, attempt, round, actorEmployeeId: actor.employeeId, actorType: actor.type, note: input.note ?? null, evidence });
    const prior = byKey(eventKey);
    if (prior) {
      if (prior.data.fingerprint !== fp) throw failure('ECONFLICT', 'receipt idempotency key was used for another payload');
      return { ok: true, replayed: true, receipt: prior.data.receipt, task: freshView(taskId) };
    }
    const before = freshView(taskId);
    if (!before) throw failure('ENOTMANAGED', 'only dispatch-managed tasks have dispatch receipts');
    if (before.state === 'ended') throw failure('EENDED', 'ended task cannot record a receipt');
    const root = rootOf(taskId, contract.read());
    if (!root) throw failure('ECORRUPT', 'task root is missing');
    const controllerId = before.receipts.find((r) => r.stage === 'delivery')?.actorEmployeeId ?? root.employeeId;
    const workerStage = stage === 'accepted' || stage === 'executing' || stage === 'submitted';
    if (workerStage && (actor.type !== 'employee' || actor.employeeId !== task.employeeId)) throw failure('EAUTH', 'only the assigned employee may accept, execute or submit');
    if (stage === 'reviewed' && (actor.type !== 'employee' || actor.employeeId === task.employeeId)) throw failure('EREVIEW_SELF', 'executor cannot review its own work');
    if (stage === 'delivered') {
      if (actor.employeeId !== controllerId || actor.employeeId === task.employeeId) throw failure('EDELIVERY_SELF', 'final delivery requires an independent root controller');
    }
    if ((stage === 'reviewed' || stage === 'delivered') && (evidence === null || Object.keys(evidence).length === 0)) throw failure('EEVIDENCE_REQUIRED', 'reviewed/delivered receipts require evidence');
    if (before.deliveryStatus !== 'confirmed') throw failure('EDELIVERY_UNVERIFIED', 'receipt requires a confirmed delivery');
    const clash = before.receipts.find((r) => r.stage === stage && r.attempt === attempt && r.round === round);
    if (clash) throw failure('EDUPLICATE_RECEIPT', 'this receipt stage/attempt/round already exists');
    const chain = before.receipts.filter((r) => MANUAL_RECEIPTS.has(r.stage) && r.attempt === attempt && r.round === round);
    const order = ['accepted', 'executing', 'submitted', 'reviewed', 'delivered'];
    const position = order.indexOf(stage);
    if (position === 0) {
      if (chain.length) throw failure('ESEQUENCE', 'accepted receipt is out of order');
      if (before.receipts.some((r) => MANUAL_RECEIPTS.has(r.stage) && (r.attempt > attempt || (r.attempt === attempt && r.round > round)))) throw failure('ESEQUENCE', 'receipt attempt/round is older than an existing receipt');
    } else {
      const needed = order[position - 1];
      const previous = chain.find((r) => r.stage === needed);
      if (!previous || chain.filter((r) => order.indexOf(r.stage) >= position).length) throw failure('ESEQUENCE', `receipt ${stage} requires uninterrupted ${needed} in the same attempt and round`);
    }
    let verification = null;
    if (stage === 'reviewed' || stage === 'delivered') {
      const reviewed = chain.find((r) => r.stage === 'reviewed') || null;
      const expected = { evidenceDigest, reviewedReceiptId: reviewed?.id ?? null };
      verification = receiptAttestation({ taskId, stage, attempt, round, actorEmployeeId: actor.employeeId, actorType: actor.type, executorEmployeeId: task.employeeId, rootTaskId: root.id, controllerEmployeeId: controllerId, reviewedReceiptId: expected.reviewedReceiptId, evidence, evidenceDigest }, stage, task, root, expected, controllerId);
    }
    const at = stamp();
    const receipt = { id: `dr_${hash([eventKey, 'receipt']).slice(0, 24)}`, stage, stageLabel: RECEIPT_LABELS[stage], attempt, round, actorEmployeeId: actor.employeeId, actorType: actor.type, note: input.note ?? null, evidence, at, ...(verification ? { verification } : {}) };
    try {
      emit(eventKey, 'dispatch.receipt', { taskId, actorEmployeeId: actor.employeeId, at, receipt, fingerprint: fp }, actor.employeeId);
    } catch (error) { throw failure(error.code || 'EWRITE', 'receipt event could not be persisted'); }
    if (stage === 'delivered') {
      reportProgress(taskId, { actorEmployeeId: actor.employeeId, actorType: actor.type, state: 'ended', idempotencyKey: `${scope.hash}:finalized` });
    }
    return { ok: true, replayed: false, receipt, task: freshView(taskId) };
  }

  function reportBlocker(input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw failure('EINVAL', 'blocker input must be an object');
    const taskId = input.taskId ?? input.id;
    return reportProgress(taskId, { ...input, state: 'stuck', blockedReason: input.blockedReason ?? input.reason ?? input.message });
  }

  function getProgress(query = {}) {
    if (typeof query === 'string') {
      const task = contract.read().tasks.find((item) => item.id === query);
      if (!task || task.groupId !== groupId || task.projectId !== projectId) throw failure('ESCOPE', 'task belongs to another scope');
      return { ...project(), task: freshView(query) };
    }
    if (!query || typeof query !== 'object') throw failure('EINVAL', 'query must be an object');
    const board = project();
    if (typeof query.taskId === 'string') {
      if (!board.tasks.some((task) => task.taskId === query.taskId) && !contract.read().tasks.some((task) => task.id === query.taskId && task.groupId === groupId && task.projectId === projectId)) throw failure('ESCOPE', 'task belongs to another scope');
      board.task = freshView(query.taskId, board);
    }
    return board;
  }

  function listTimeline(query = {}) {
    if (typeof query === 'string') query = { taskId: query };
    const taskId = query?.taskId ?? null;
    const list = [];
    for (const event of events()) {
      if (!event.type.startsWith('dispatch.')) continue;
      const d = event.data || {};
      const related = [d.taskId, d.fromTaskId, d.fromTask, d.planned?.task?.id, ...(d.planned?.supersedes ? [d.planned.supersedes.taskId] : [])].filter(Boolean);
      if (taskId && !related.includes(taskId)) continue;
      let outcome = null;
      if (event.type === 'dispatch.deliveryFailed') outcome = 'delivery_failed';
      else if (event.type === 'dispatch.uncertain') outcome = 'pending_verification';
      else if (event.type === 'dispatch.intent') outcome = 'prepared';
      else if (event.type === 'dispatch.sending') outcome = 'pending_verification';
      else if (event.type === 'dispatch.receipt') outcome = d.receipt.stage;
      else if (event.type === 'dispatch.progress') outcome = d.state;
      else if (event.type === 'dispatch.assigned') outcome = 'assigned';
      else if (event.type === 'dispatch.handoff') outcome = 'handedOff';
      else if (event.type === 'dispatch.planned') outcome = 'planned';
      list.push({
        seq: event.seq, id: event.id, type: event.type, at: event.at, groupId: event.groupId, projectId: event.projectId,
        actorEmployeeId: event.actorEmployeeId, taskId: d.taskId ?? d.planned?.task?.id ?? null, fromTaskId: d.fromTaskId ?? (event.type === 'dispatch.handoff' ? d.planned?.supersedes?.taskId : null) ?? null,
        state: event.type === 'dispatch.progress' || event.type === 'dispatch.planned' ? (d.state ?? d.planned?.initialProgress?.state ?? null) : (event.type === 'dispatch.handoff' && d.planned?.supersedes ? 'ended' : null),
        receipt: event.type === 'dispatch.receipt' ? d.receipt.stage : (event.type === 'dispatch.assigned' || event.type === 'dispatch.handoff' ? 'delivery' : null),
        simulated: d.mode === 'simulated' ? true : d.mode === 'real' ? false : null, outcome, reason: d.reason ?? null, data: structuredClone(d),
      });
    }
    return { groupId, projectId, states: [...DISPATCH_STATES], receiptStages: [...DISPATCH_RECEIPTS], events: list };
  }

  return { getProgress, reportProgress, reportBlocker, recordReceipt, assign, requestAssist, handoff: handoffTask, handoffTask, planTask, listTimeline };
}

function hash(value) {
  const input = typeof value === 'string' ? value : canonical(value);
  return createHash('sha256').update(input).digest('hex');
}

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
}

function failure(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}
