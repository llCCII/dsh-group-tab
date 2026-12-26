// client/member-panel.js
// 成员面板：成员资料进度 + 真实助理树
// 纯 ESM / 零依赖；由调用方注入 React：createMemberPanel(React)
// 仿 client/timeline.js 范式：无 JSX，h = React.createElement，props 契约 { groupId, projectId, members, tasks, onLocate }
// 约束：只认同群同项目与核验信息；缺失/未知组不臆造；未知不当作 0；同域同 id 完全一致才去重、冲突整组剔除；窄栏 420px；键盘可达；双主题。

export const GROUP_KEYS = ['groupId', 'group', 'roomId', 'root'];
export const PARENT_KEYS = ['parentId', 'parent', 'parent_task_id'];
const PROJECT_KEYS = ['projectId', 'project'];

export const DONE_STATES = new Set(['done', 'ended', 'closed', 'completed', 'finished']);

const WHITE = 0, GRAY = 1, BLACK = 2;

function strOf(v) { return v == null ? '' : String(v); }

// 显式群标识；缺失/空串视为未知，返回 null，不臆造本群
function groupOf(node) {
  if (node == null || typeof node !== 'object') return null;
  for (const k of GROUP_KEYS) {
    if (Object.prototype.hasOwnProperty.call(node, k)) {
      const v = node[k];
      if (v !== undefined && v !== null && v !== '') return strOf(v);
    }
  }
  return null;
}

// 项目标识：缺失/空串视为「无项目」null；其余按字符串严格比较
function projectOf(node) {
  if (node == null || typeof node !== 'object') return null;
  for (const k of PROJECT_KEYS) {
    if (Object.prototype.hasOwnProperty.call(node, k)) {
      const v = node[k];
      if (v === undefined || v === null || typeof v === 'object') continue;
      const s = String(v).trim();
      if (s !== '') return s;
    }
  }
  return null;
}

// 定域：groupId 缺失 → null（不猜）；projectId null 仅等同「无项目」，不是通配
function domainOf(groupId, projectId) {
  const gid = groupId == null ? '' : String(groupId).trim();
  if (gid === '') return null;
  return { gid, pid: projectId == null ? null : (String(projectId).trim() || null) };
}

function parentOf(task) {
  if (task == null || typeof task !== 'object') return null;
  for (const k of PARENT_KEYS) {
    if (Object.prototype.hasOwnProperty.call(task, k)) {
      const v = task[k];
      if (v !== undefined && v !== null && v !== '') return strOf(v);
    }
  }
  return null;
}

// 同域同 id 归组：完全一致（深比较）只留一条；任意两条不一致则该 id 整组剔除，第三条重复也不恢复。
function sameDeep(a, b) {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Number.isNaN(a) && Number.isNaN(b);
  if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameDeep(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!sameDeep(a[k], b[k])) return false;
  }
  return true;
}

function groupExactById(records, idOf, payloadOf) {
  const groups = new Map();
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const id = idOf(rec, i);
    if (id === '') continue;
    const g = groups.get(id);
    if (!g) groups.set(id, { first: rec, conflict: false });
    else if (!g.conflict && !sameDeep(payloadOf(g.first), payloadOf(rec))) g.conflict = true;
  }
  return groups;
}

// ---- 任务树：按 id 建树，仅本群本项目（先定域再判重）；完全重放去重、冲突整组剔除；缺父孤儿；父链环切一条边；显式栈前序 ----
export function buildMemberTree(tasks, groupId, projectId) {
  const nodes = new Map();
  const roots = [];
  const cutEdges = [];
  const state = new Map();

  const domain = domainOf(groupId, projectId);
  if (!domain) return { nodes, roots, cutEdges };
  const { gid, pid } = domain;
  const len = tasks && tasks.length ? tasks.length : 0;
  const scoped = [];
  for (let i = 0; i < len; i++) {
    const t = tasks[i];
    if (t == null || typeof t !== 'object') continue;
    const tgid = groupOf(t);
    if (tgid === null) continue;            // 未知组，不臆造
    if (tgid !== gid) continue;             // 异群剔除（跨群同 id 隔离）
    if (projectOf(t) !== pid) continue;     // 同群异项目/未知项目剔除（pid=null 只收无项目）
    scoped.push({ task: t, fallback: i });
  }
  const groups = groupExactById(scoped, (s, gi) => strOf(s.task.id ?? s.task._idx ?? s.fallback), (s) => s.task);
  for (const [id, g] of groups) {
    if (g.conflict) continue;               // 同域同 id 内容冲突：整组剔除，后续重复不恢复
    nodes.set(id, { id, task: g.first.task, parentId: parentOf(g.first.task), children: [], isOrphan: false, inCycle: false });
    state.set(id, WHITE);
  }

  // 父链组装：无父=合法根；声明了父但父不在本域 -> 缺父孤儿根
  for (const [id, node] of nodes) {
    const pid = node.parentId;
    if (pid === null || pid === '') {
      roots.push(id);
    } else if (!nodes.has(pid)) {
      node.isOrphan = true; // 缺父显示孤儿
      node.parentId = null;
      roots.push(id);
    } else {
      nodes.get(pid).children.push(id);
    }
  }

  // 沿父链向上迭代三色标记；遇 GRAY = 成环，切断 path 末端到该节点的一条边
  for (const startId of nodes.keys()) {
    if (state.get(startId) !== WHITE) continue;
    const path = [];
    let cur = startId;
    while (cur !== null && nodes.has(cur)) {
      const color = state.get(cur);
      if (color === GRAY) {
        const cutChild = path[path.length - 1];
        const cutNode = nodes.get(cutChild);
        const parent = nodes.get(cur);
        if (cutNode) {
          cutNode.parentId = null;
          cutNode.isOrphan = true;
          cutNode.inCycle = true;
        }
        if (parent) {
          parent.children = parent.children.filter(c => c !== cutChild);
        }
        if (cutChild != null) roots.push(cutChild);
        cutEdges.push([cutChild, cur]);
        for (const x of path) state.set(x, BLACK);
        break;
      }
      if (color === BLACK) {
        for (const x of path) state.set(x, BLACK);
        break;
      }
      state.set(cur, GRAY);
      path.push(cur);
      cur = nodes.get(cur).parentId;
    }
    if (cur === null || !nodes.has(cur)) {
      for (const x of path) state.set(x, BLACK);
    }
  }

  return { nodes, roots, cutEdges };
}

// 显式栈前序展开（稳定序；访问防御，长链/残余环不栈溢出、不死循环）
export function expandTree(roots, nodes) {
  const order = [];
  const visited = new Set();
  const stack = [...(roots || [])].reverse();
  while (stack.length) {
    const id = stack.pop();
    if (id == null || visited.has(id)) continue;
    const node = nodes.get(id);
    if (!node) continue;
    visited.add(id);
    order.push(node);
    const kids = node.children || [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return order;
}

// ---- 成员进度：只取 room 投影核验过的成员（bound===true）自身 progress；未知 rate=null ----
// 先按群+项目定域过滤，再同域同 id 判重：完全一致去重，冲突整组剔除（含第三条重放）。
// tasks 不参与归属/计数：done / createdBy / ownerId 都不推断进度。
export function buildMemberProgress(members, tasks, groupId, projectId) {
  const domain = domainOf(groupId, projectId);
  const out = [];
  if (!domain) return out;
  const { gid, pid } = domain;
  const mlen = members && members.length ? members.length : 0;
  const scoped = [];
  for (let i = 0; i < mlen; i++) {
    const m = members[i];
    if (m == null || typeof m !== 'object') continue;
    if (m.bound !== true) continue; // 只认同 room-projection 绑定的成员
    // 成员自带域声明时须一致；room.members 不带域字段，域由调用方取自可信 room 根
    const has = (k) => Object.prototype.hasOwnProperty.call(m, k);
    if (GROUP_KEYS.some(has) && groupOf(m) !== gid) continue;
    if (PROJECT_KEYS.some(has) && projectOf(m) !== pid) continue;
    scoped.push({ member: m, fallback: i });
  }
  const groups = groupExactById(scoped, (s, gi) => strOf(s.member.sid ?? s.member.id ?? s.member.memberId ?? s.member.userId ?? s.fallback), (s) => s.member);
  for (const [id, g] of groups) {
    if (g.conflict) continue;               // 同域同 id 内容冲突：整组剔除，后续重复不恢复
    const m = g.first.member;
    const pr = m.progress;
    const isCount = (v) => typeof v === 'number' && Number.isFinite(v) && Number.isInteger(v);
    const trusted = pr && typeof pr === 'object' && isCount(pr.completed) && isCount(pr.total)
      && pr.total > 0 && pr.completed >= 0 && pr.completed <= pr.total;
    const employee = m.employee && typeof m.employee === 'object' ? m.employee : {};
    const name = strOf(m.name ?? m.nickname ?? m.label ?? '') || strOf(employee.name ?? '') || id;
    out.push({
      id,
      member: m,
      name,
      role: strOf(employee.role || m.role || ''),
      status: strOf(employee.status || m.status || '') || 'unknown',
      total: trusted ? pr.total : null,
      done: trusted ? pr.completed : null,
      rate: trusted ? pr.completed / pr.total : null, // 未知（无记录）不当作 0
      isInGroup: true,
      groupId: gid,
      projectId: pid
    });
  }
  return out;
}

// ---- React 工厂 ----
export function createMemberPanel(React) {
  const h = React.createElement;
  const CSS_ID = 'member-panel-css';
  const CSS = `
#member-panel {
  max-width: 420px; width: 100%; border: 1px solid var(--mcp-border, #d9dde2);
  border-radius: 8px; padding: 8px; box-sizing: border-box;
  color: var(--mcp-fg, #111827); background: var(--mcp-bg, #ffffff);
  font-size: 14px; line-height: 1.45;
}
#member-panel .wgtl-title { margin: 0 0 8px 0; font-size: 15px; font-weight: 600; }
#member-panel .wgtl-empty { margin: 6px 0; font-size: 13px; color: var(--mcp-muted, #6b7280); }
#member-panel .wgtl-member { border-bottom: 1px solid var(--mcp-border, #d9dde2); padding: 6px 4px; }
#member-panel .wgtl-member:last-child { border-bottom: none; }
#member-panel .wgtl-goal { margin: 0 0 4px 0; font-size: 14px; font-weight: 600; }
#member-panel .wgtl-sub { margin: 0 0 4px 0; font-size: 12px; color: var(--mcp-muted, #6b7280); }
#member-panel .wgtl-progress { display: flex; align-items: center; gap: 8px; margin: 4px 0 6px 0; }
#member-panel .wgtl-bar { flex: 1; height: 6px; background: var(--mcp-bar-bg, #e5e7eb); border-radius: 3px; overflow: hidden; }
#member-panel .wgtl-fill { height: 100%; background: var(--mcp-bar-fill, #2563eb); }
#member-panel .wgtl-rate { font-size: 12px; min-width: 70px; text-align: right; }
#member-panel button.wgtl-locate { margin-top: 6px; font-size: 12px; cursor: pointer; }
#member-panel button.wgtl-locate:disabled { opacity: 0.5; cursor: not-allowed; }
#member-panel details { margin: 4px 0 0 18px; }
#member-panel summary { font-size: 13px; cursor: pointer; outline: none; }
@media (prefers-color-scheme: dark) {
  #member-panel { --mcp-bg: #0f172a; --mcp-fg: #e5e7eb; --mcp-border: #334155;
    --mcp-muted: #94a3b8; --mcp-bar-bg: #1e293b; --mcp-bar-fill: #3b82f6; }
}
`;
  function injectStyle() {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
    if (typeof document.getElementById === 'function' && document.getElementById(CSS_ID)) return;
    const el = document.createElement('style');
    el.id = CSS_ID;
    el.textContent = CSS;
    const head = document.head || document.documentElement;
    if (!head || typeof head.appendChild !== 'function') return;
    head.appendChild(el);
  }

  function memberCard(pm, onLocate) {
    const unknown = pm.rate === null;
    const rateText = unknown ? '未知（无记录）' : `${Math.round(pm.rate * 100)}%`;
    const fill = unknown ? null : h('div', { className: 'wgtl-fill', style: { width: `${Math.round(pm.rate * 100)}%` } });
    return h('div', { key: pm.id, className: 'wgtl-member', 'data-member-id': pm.id },
      h('div', { className: 'wgtl-meta' },
        h('h4', { className: 'wgtl-goal' }, pm.name),
        h('div', { className: 'wgtl-sub' }, `${pm.role} · ${pm.status}`),
        h('div', { className: 'wgtl-progress' },
          h('div', { className: 'wgtl-bar' }, fill),
          h('span', { className: 'wgtl-rate' }, unknown ? rateText : `${pm.done}/${pm.total}  ${rateText}`)
        )
      ),
      h('button', {
        className: 'wgtl-locate',
        'data-locate': pm.id,
        disabled: !pm.isInGroup,
        onClick: () => { if (typeof onLocate === 'function') onLocate(pm.id); }
      }, '定位原消息')
    );
  }

  function renderTreeNode(node, allNodes, depth) {
    const task = node.task;
    const kids = (node.children || []).map(cid => allNodes.get(cid)).filter(Boolean);
    return h('details', { key: node.id, style: { marginLeft: `${depth * 18}px` }, open: depth <= 1 },
      h('summary', {}, strOf(task.title ?? task.id)),
      h('span', { className: 'wgtl-sub' }, ` · ${strOf(task.status ?? '未知')}`),
      kids.length ? h('ul', { style: { margin: '2px 0 0 10px', paddingLeft: '14px' } },
        kids.map(k => renderTreeNode(k, allNodes, depth + 1))) : null
    );
  }

  function MemberPanel(props) {
    const p = props || {};
    const groupId = strOf(p.groupId);
    const projectId = p.projectId == null ? null : p.projectId;
    const members = Array.isArray(p.members) ? p.members : [];
    const tasks = Array.isArray(p.tasks) ? p.tasks : [];
    const onLocate = typeof p.onLocate === 'function' ? p.onLocate : () => {};

    injectStyle();
    const progress = buildMemberProgress(members, tasks, groupId, projectId);
    const tree = buildMemberTree(tasks, groupId, projectId);
    const order = expandTree(tree.roots, tree.nodes);

    return h('div', { id: 'member-panel', className: 'wgtl' },
      h('h2', { className: 'wgtl-title' }, '工作群成员'),
      progress.length === 0
        ? h('p', { className: 'wgtl-empty' }, '暂无成员记录')
        : h('div', { className: 'wgtl-list' }, progress.map(pm => memberCard(pm, onLocate))),
      h('details', { style: { marginTop: '10px' }, open: false },
        h('summary', {}, '助理树（本群任务）'),
        h('div', {}, order.map(node => renderTreeNode(node, tree.nodes, 0)))
      )
    );
  }

  MemberPanel.displayName = 'MemberPanel';
  return MemberPanel;
}

export default createMemberPanel;
