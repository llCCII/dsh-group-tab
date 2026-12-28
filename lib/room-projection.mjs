/**
 * room-projection.mjs — 把 contract 真实数据（员工/进度/技能）投影为「当前群项目」公开视图。
 *
 * 铁律（首轮返工要求）：
 *  - groupId / projectId 严格以可信 root session.projectId 为准；null 不是通配、不继承；
 *  - 任务、成员必须与群的 groupId 和 projectId 严格相等才可见；
 *  - snapshot 是客户端声明，只能作一致性校验，冲突即 unbound，绝不覆盖可信来源；
 *  - 无证据一律 UNKNOWN，不当作 0；无绑定返回 unbound，绝不合成成功；
 *  - 只输出公开字段，经验只出 tags/scope，不出正文；私钥/凭据 scrub。
 *
 * 纯函数：无 fs、无副作用，输入 state（contract.read() 的快照）即全量事实。
 */

export const ROOM_VERSION = 1;
export const UNBOUND = 'unbound';
export const UNKNOWN = 'unknown';

const PRIVATE_KEY =
  /(?:^|[/\\])(?:\.ssh|\.aws|\.gnupg|id_rsa|id_ed25519|\.env|credentials|secrets)(?:[/\\]|$)|BEGIN [A-Z ]*PRIVATE KEY|password|passwd|secret|token|api[_-]?key/i;

const arr = (v) => (Array.isArray(v) ? v : []);
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (v == null ? '' : String(v).trim());
const text = (v, max = 400) => {
  const s = str(v);
  return s.length > max ? s.slice(0, max) : s;
};
const sensitive = (v) => PRIVATE_KEY.test(String(v));
/** 时间归一：数字时间戳直接用；ISO 字符串用 Date.parse；不可解析当 null（不当作 0）。 */
const timeValue = (v) => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v) {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return null;
};
const byRecency = (a, b) => (timeValue(b.updatedAt) ?? 0) - (timeValue(a.updatedAt) ?? 0);
const same = (a, b) => (a == null ? null : str(a)) === (b == null ? null : str(b));

function collectionsOf(state) {
  const s = isObj(state) ? state : {};
  return {
    employees: arr(s.employees),
    groups: arr(s.groups),
    projects: arr(s.projects),
    sessions: arr(s.sessions),
    tasks: arr(s.tasks),
    progress: arr(s.progress),
    experiences: arr(s.experiences),
    events: arr(s.events),
  };
}

function findSession(sessions, sid) {
  const key = str(sid);
  if (!key) return null;
  return sessions.find((s) => str(s.id) === key || str(s.sessionId) === key) || null;
}

function pickPublicEmployee(record) {
  if (!record) return null;
  return { id: str(record.id), name: text(record.name, 200), role: text(record.role, 120), status: text(record.status, 32) };
}

/** 某 session 在严格 (groupId, projectId) 下的进度；无证据 → UNKNOWN（completed=null，绝非 0）。 */
function resolveProgress(sessionId, groupId, projectId, colls) {
  const tasks = colls.tasks.filter(
    (t) => str(t.sessionId) === sessionId && str(t.groupId) === groupId && same(t.projectId, projectId),
  );
  const empty = { state: UNKNOWN, completed: null, total: null, currentAction: '', updatedAt: null, tasks: tasks.length };
  if (!tasks.length) return empty;
  const byId = new Map(tasks.map((t) => [str(t.id), t]));
  const rows = colls.progress.filter((p) => byId.has(str(p.taskId)));
  if (!rows.length) return empty; // 有任务无进度 = 无证据，不是 0
  let completed = 0;
  let total = 0;
  let anyTotal = false;
  for (const t of tasks) {
    const ps = rows.filter((r) => str(r.taskId) === str(t.id)).sort(byRecency);
    if (!ps.length) continue;
    const p = ps[0];
    if (typeof p.completed === 'number' && Number.isFinite(p.completed)) completed += p.completed;
    if (typeof p.total === 'number' && Number.isFinite(p.total)) {
      total += p.total;
      anyTotal = true;
    }
  }
  const latest = rows.slice().sort(byRecency)[0];
  return {
    state: str(latest.state) || UNKNOWN,
    completed,
    total: anyTotal ? total : null,
    currentAction: sensitive(latest.currentAction) ? '' : text(latest.currentAction, 200),
    updatedAt: timeValue(latest.updatedAt),
    tasks: tasks.length,
  };
}

/** 员工技能经验：只出 tags/scope；项目范围严格匹配 projectId；inactive（失效）剔除；私密 tag scrub。 */
function resolveExperience(employeeId, projectId, colls) {
  const eid = str(employeeId);
  const tags = new Set();
  const scopes = new Set();
  let count = 0;
  for (const e of colls.experiences) {
    if (str(e.employeeId) !== eid) continue;
    if (str(e.status) !== 'active') continue; // contract: active|inactive；inactive 已失效
    const scope = str(e.scope) || 'personal';
    if (scope === 'project' && !same(e.projectId, projectId)) continue; // 严格同项目，null 不比任何项目
    scopes.add(scope);
    count += 1;
    for (const raw of arr(e.tags)) {
      const tag = str(raw);
      if (tag && !sensitive(tag)) tags.add(tag);
    }
  }
  return { tags: [...tags].slice(0, 16), scopes: [...scopes], count };
}

function unboundResult(reason, extra = {}) {
  const unboundMembers = arr(extra.unbound);
  return {
    ok: false,
    bound: false,
    source: 'contract-store',
    reason,
    group: null,
    project: null,
    members: [],
    unbound: unboundMembers,
    counts: { members: 0, bound: 0, unbound: unboundMembers.length },
  };
}

/**
 * projectRoom(input)
 * input = { groupId?, sessionId?, snapshot?, state?, employees?, progress? }
 * snapshot = { groupId?, project?:{id,name}|null, members?:[{sid,name,groupId?}] }
 */
export function projectRoom(input = {}) {
  const colls = collectionsOf(input.state);
  const snapshot = isObj(input.snapshot) ? input.snapshot : {};
  const membersIn = arr(snapshot.members);
  const sid = text(input.sessionId);

  // 1) 群来源：可信 root session 为锚；input.groupId / snapshot.groupId 逐一比较，任一冲突即拒；缺根一律 unbound。
  const rootSession = sid ? findSession(colls.sessions, sid) : null;
  const sessionGroupId = rootSession ? str(rootSession.groupId) : '';
  const claims = new Set();
  if (sessionGroupId) claims.add(sessionGroupId);
  const inputGroupId = text(input.groupId);
  const snapshotGroupId = text(snapshot.groupId);
  if (inputGroupId) claims.add(inputGroupId);
  if (snapshotGroupId) claims.add(snapshotGroupId);
  if (claims.size > 1) return unboundResult('group-source-conflict');
  if (claims.size === 0) return unboundResult('group-unverified');
  // 可信 root session 必须存在：缺根或找不到该根一律 unbound，不按客户端声明或历史群记录合成绑定
  if (!rootSession) return unboundResult('root-session-missing');
  if (!sessionGroupId) return unboundResult('group-unverified');
  const groupId = sessionGroupId;
  const groupRecord = colls.groups.find((g) => str(g.id) === groupId) || null;
  if (!groupRecord) return unboundResult('group-unverified');

  // 2) 项目来源：严格取可信 root session.projectId，null 即 null；snapshot 项目不得覆盖/冲突。
  const projectId = rootSession ? (rootSession.projectId == null ? null : str(rootSession.projectId)) : null;
  const snapshotProjectId = isObj(snapshot.project) && snapshot.project.id != null ? str(snapshot.project.id) : '';
  if (snapshotProjectId && snapshotProjectId !== (projectId == null ? '' : projectId)) {
    return unboundResult('project-source-conflict');
  }
  let project = null;
  if (projectId != null) {
    const p = colls.projects.find((x) => str(x.id) === projectId && str(x.groupId) === groupId) || null;
    if (!p) return unboundResult('project-unavailable');
    project = { id: str(p.id), name: text(p.name, 200) };
  }

  // 3) 成员：group 与 project 双重严格匹配，任一不符即 unbound，不进 members。
  const members = [];
  const unbound = [];
  for (const raw of membersIn) {
    if (!isObj(raw)) continue;
    const msid = text(raw.sid);
    if (!msid) continue;
    const label = text(raw.name, 200);
    const rec = findSession(colls.sessions, msid);
    if (!rec) {
      unbound.push({ sid: msid, name: label, reason: 'session-unbound' });
      continue;
    }
    if (str(rec.groupId) !== groupId) {
      unbound.push({ sid: msid, name: label, reason: 'group-mismatch' });
      continue;
    }
    if (!same(rec.projectId, projectId)) {
      unbound.push({ sid: msid, name: label, reason: 'project-mismatch' });
      continue;
    }
    const employee = pickPublicEmployee(colls.employees.find((e) => str(e.id) === str(rec.employeeId)));
    members.push({
      sid: msid,
      name: label || (employee ? employee.name : ''),
      employee,
      progress: resolveProgress(str(rec.id), groupId, projectId, colls),
      skills: resolveExperience(str(rec.employeeId), projectId, colls),
      bound: true,
    });
  }

  // 名册只出当前目录的已启用公开档案；匿名项目或没有可信群时不提供。
  const blind = snapshot.project?.blind === true || snapshot.blind === true;
  const employees = blind ? [] : colls.employees.filter(e => e?.id && e.status === 'active' && e.id !== 'dsh-default-07' && !e.id.startsWith('wg-assist-'))
    .map(pickPublicEmployee);
  if (!blind) {
    const scoped = new Map(members.map(m => [m.sid, m]));
    const rows = arr(input.assignments);
    const loadKinds=new Map([['skill.load.requested',['pending','pending']],['skill.loaded',['loaded','loaded']],['skill.load.failed',['failed','failed']]])
    const receiptByMember=new Map()
    for(const event of colls.events.slice(-3000)){
      if(event?.groupId!==groupId||!same(event.projectId,projectId)||!loadKinds.has(event.type))continue
      const member=scoped.get(event.sessionId), skillId=event.data?.skillId
      if(!member?.employee||event.actorEmployeeId!==member.employee.id||
        typeof skillId!=='string'||! /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(skillId)||sensitive(skillId))continue
      const [status,outcome]=loadKinds.get(event.type)
      if(event.data?.outcome!==outcome)continue
      if(!receiptByMember.has(member.sid))receiptByMember.set(member.sid,new Map())
      receiptByMember.get(member.sid).set(skillId,{skillId,status})
    }
    for (const m of members) {
      m.skillReceipts=[...(receiptByMember.get(m.sid)?.values()??[])].slice(-8)
      // 只采用服务端提供且与当前群、受派会话和主管绑定逐项相符的关系。
      const verified = rows.filter(a => a && a.rootSid === sid && a.childSid === m.sid &&
        m.sid !== sid && a.workItemId && a.supervisorSid !== sid && a.supervisorSid !== m.sid &&
        (m.employee == null ? a.employeeId == null : a.employeeId === m.employee.id) &&
        a.supervisorEmployeeId && scoped.get(a.supervisorSid)?.employee?.id === a.supervisorEmployeeId);
      const links = new Map(verified.map(a => [a.supervisorSid, a]));
      if (links.size === 1) {
        const link = links.values().next().value;
        m.supervisorSid = link.supervisorSid;
        m.supervisorEmployeeId = link.supervisorEmployeeId;
      }
    }
  }

  return {
    ok: true,
    bound: true,
    employees,
    source: 'contract-store',
    reason: null,
    group: { id: groupId },
    project,
    members,
    unbound,
    counts: { members: membersIn.length, bound: members.length, unbound: unbound.length },
  };
}

/** 兼容别名。 */
export function roomView(input = {}) {
  return projectRoom(input);
}

export default { ROOM_VERSION, UNBOUND, UNKNOWN, projectRoom, roomView };
