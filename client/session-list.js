// 会话列表与置顶适配组件（独立、纯 ESM、零依赖、React 外部注入、无 JSX）
// 只消费宿主注入的会话数据/当前会话/时钟/回调；不读写宿主存储，不发送网络请求，不重造消息列表。
// 真实 App 的 data.byId（sessions store 快照）可直接作为 props.sessions 传入。
// 用法：const SessionList = createSessionList(React, { projectSessionTime });
//       h(SessionList, { sessions: data?.byId, currentSessionId: sessionId, now, onChoose, onPin, onRename, onResume })

export const SESSION_LIST_VERSION = 1;

const SECTION_ORDER = ['pinned', 'running', 'today', 'yesterday', 'earlier', 'unknown'];
const SECTION_LABEL = {
  pinned: '已置顶',
  running: '运行中',
  today: '今天',
  yesterday: '昨天',
  earlier: '更早',
  unknown: '未知时间',
};
const MECHANICAL_KINDS = new Set(['system', 'activity', 'progress', 'agent']);

const SESSION_LIST_CSS = `
.wgs{display:flex;flex-direction:column;gap:8px;width:100%;max-width:420px;box-sizing:border-box;color:#1b2230;font:13px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color-scheme:light dark}
.wgs *{box-sizing:border-box}
.wgs-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.wgs-head h2{margin:0;font-size:15px;flex:1;min-width:60px}
.wgs-counts{color:#556274;font-size:12px}
.wgs-follow{min-height:34px;padding:4px 10px;border:1px solid #b7c3d5;border-radius:8px;background:#fff;color:inherit;font:inherit;cursor:pointer}
.wgs-follow:disabled{opacity:.6;cursor:default}
.wgs-search-bar{display:flex;gap:6px;min-width:0}
.wgs-search{flex:1;min-width:0;min-height:34px;padding:4px 8px;border:1px solid #b7c3d5;border-radius:8px;background:#fff;color:inherit;font:inherit}
.wgs-mode{font-size:12px;color:#556274;overflow-wrap:anywhere}
.wgs-notice{overflow-wrap:anywhere;font-size:12px;padding:4px 6px;border-radius:6px;background:#eef3f8}
.wgs-notice[data-session-notice="error"]{color:#9d2028;background:#fdeeee}
.wgs-notice[data-session-notice="ok"]{color:#1c6447;background:#eaf6f0}
.wgs-notice[data-session-notice="info"]{color:#394a5f}
.wgs-empty{color:#647184;margin:4px 0}
.wgs-section{display:flex;flex-direction:column;gap:5px}
.wgs-section h3{margin:2px 0;font-size:12px;color:#556274;font-weight:600}
.wgs-items{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.wgs-item{border:1px solid #cfd8e6;border-radius:10px;padding:7px 8px;background:#f9fbfe;display:flex;flex-direction:column;gap:4px;min-width:0}
.wgs-item[data-active="true"]{border-color:#2b7c72;background:#eef8f6}
.wgs-item-head{display:flex;gap:6px;align-items:flex-start;flex-wrap:wrap;min-width:0}
.wgs-choose{flex:1;min-width:120px;min-height:34px;text-align:left;border:0;border-radius:6px;padding:2px 4px;background:transparent;color:inherit;font:inherit;cursor:pointer;display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.wgs-title{font-weight:600;overflow-wrap:anywhere}
.wgs-id{color:var(--mint,#5c687a);font-size:12px;overflow-wrap:anywhere}
.wgs-badge{font-size:11px;border-radius:8px;padding:0 6px;background:#e7edf5;color:#3e4d61}
.wgs-badge.wgs-running{background:#dff3ea;color:#155f44}
.wgs-badge.wgs-pinned{background:#fff0cf;color:#744d00}
.wgs-badge.wgs-active{background:#d7efec;color:#14574f}
.wgs-actions{display:flex;gap:4px;flex-wrap:wrap}
.wgs button{min-height:32px;padding:3px 8px;border:1px solid #b7c3d5;border-radius:7px;background:#fff;color:inherit;font:inherit;cursor:pointer}
.wgs button:disabled{opacity:.5;cursor:not-allowed}
.wgs button:focus-visible,.wgs input:focus-visible{outline:2px solid #1f7a6f;outline-offset:2px}
.wgs-meta{display:flex;gap:8px;flex-wrap:wrap;font-size:12px;color:#4d5a6c}
.wgs-last{font-size:12px;color:#3c4758;overflow-wrap:anywhere}
.wgs-rename{display:flex;gap:5px;flex-wrap:wrap;margin-top:2px}
.wgs-rename-input{flex:1;min-width:110px;min-height:32px;padding:3px 6px;border:1px solid #b7c3d5;border-radius:7px;background:#fff;color:inherit;font:inherit}
@media (max-width:420px){.wgs{max-width:100%}.wgs-item-head{gap:4px}.wgs-actions button{padding:3px 6px}.wgs-choose{min-width:100px}}
@media (prefers-color-scheme:dark){
  .wgs{color:#e5ebf4}
  .wgs-counts,.wgs-mode,.wgs-section h3,.wgs-id,.wgs-meta{color:#a9b6c8}
  .wgs-search,.wgs-follow,.wgs button,.wgs-rename-input{background:#141b28;color:#e5ebf4;border-color:#43516a}
  .wgs-item{background:#1a2333;border-color:#394962}
  .wgs-item[data-active="true"]{background:#183230;border-color:#5fd6c2}
  .wgs-badge{background:#2a3548;color:#c9d6e8}
  .wgs-badge.wgs-running{background:#1e3b32;color:#93e3c7}
  .wgs-badge.wgs-pinned{background:#44391d;color:#ffd88a}
  .wgs-badge.wgs-active{background:#1d403c;color:#9be7dc}
  .wgs-last{color:#bcc8d9}
  .wgs-notice{background:#1c2738}
  .wgs-notice[data-session-notice="error"]{background:#3b2228;color:#ffb7bd}
  .wgs-notice[data-session-notice="ok"]{background:#1c3a2f;color:#92e3c2}
  .wgs-notice[data-session-notice="info"]{color:#aebbd0}
  .wgs-empty{color:#9fadc1}
}
`;

const pad2 = (n) => String(n).padStart(2, '0');

function asId(value) {
  return value == null || value === '' ? '' : String(value);
}

function dayNumber(ms) {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

function dayGap(ms, now) {
  const a = dayNumber(ms);
  const b = dayNumber(now);
  if (a == null || b == null) return null;
  return Math.round((b - a) / 86400000);
}

function bucketFor(ended, now) {
  const gap = dayGap(ended, now);
  if (gap === 0) return 'today';
  if (gap === 1) return 'yesterday';
  if (gap != null && gap > 1) return 'earlier';
  // 未来时间或无法判定日期的真实结束时间不硬归到今天，单列未知时间
  return 'unknown';
}

function formatCalendar(ms, now) {
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const time = pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  const gap = dayGap(ms, now);
  if (gap === 0) return '今天 ' + time;
  if (gap === 1) return '昨天 ' + time;
  const n = new Date(now);
  if (d.getFullYear() === n.getFullYear()) return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + time;
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + time;
}

function toById(sessions) {
  const out = {};
  if (sessions == null) return out;
  if (Array.isArray(sessions)) {
    for (const item of sessions) {
      if (!item || typeof item !== 'object') continue;
      const id = asId(item.id ?? item.sid ?? item.key);
      if (id) out[id] = item;
    }
    return out;
  }
  if (typeof sessions === 'object') {
    const source = sessions.byId && typeof sessions.byId === 'object' ? sessions.byId : sessions;
    for (const [key, value] of Object.entries(source)) {
      if (!value || typeof value !== 'object') continue;
      const id = asId(value.id ?? value.sid ?? key);
      if (id) out[key] = value;
    }
  }
  return out;
}

// 真实 App.groups(by) 的映射：跳过 Side:，沿 subagent.parentId 追根（最多 12 层），
// 根会话聚合 root + 子代理条目；标题取根 displayTitle/title，缺省沿用 sid.slice(0,16)。
function buildGroups(by) {
  const roots = new Map();
  for (const [id, x] of Object.entries(by)) {
    if (!x || typeof x !== 'object') continue;
    if (typeof x.displayTitle === 'string' && x.displayTitle.startsWith('Side: ')) continue;
    let sid = id;
    let depth = 0;
    while (by[sid] && by[sid].origin === 'subagent' && depth < 12) {
      depth += 1;
      const parent = by[sid].parentId;
      if (parent == null || parent === '' || asId(parent) === sid) break;
      sid = asId(parent);
    }
    const root = by[sid];
    if (!root || root.origin === 'subagent') continue;
    if (typeof root.displayTitle === 'string' && root.displayTitle.startsWith('Side: ')) continue;
    let g = roots.get(sid);
    if (!g) {
      g = {
        sid,
        title: (typeof root.displayTitle === 'string' && root.displayTitle)
          || (typeof root.title === 'string' && root.title)
          || (typeof root.name === 'string' && root.name)
          || sid.slice(0, 16),
        busy: false,
        ids: new Set(),
        entries: [],
        updatedAt: Number.isFinite(root.updatedAt) ? root.updatedAt : 0,
      };
      roots.set(sid, g);
    }
    if (!g.ids.has(id)) {
      g.ids.add(id);
      g.entries.push({ id, record: x });
    }
    if (x.running === true || x.busy === true) g.busy = true;
  }
  return [...roots.values()];
}

function artifactCountOf(group) {
  const keys = new Set();
  let known = false;
  for (const { record } of group.entries) {
    for (const field of ['artifacts', 'files', 'deliverables']) {
      if (!Array.isArray(record[field])) continue;
      known = true;
      for (const item of record[field]) {
        if (item == null) continue;
        let key;
        if (typeof item === 'object') key = item.id ?? item.path ?? item.url ?? item.name ?? JSON.stringify(item);
        else key = String(item);
        keys.add(String(key));
      }
    }
  }
  if (known) return keys.size;
  for (const { record } of group.entries) {
    for (const field of ['artifactCount', 'resultCount', 'outputCount']) {
      if (Number.isFinite(record[field])) return record[field];
    }
  }
  return null;
}

function memberCountOf(group) {
  const rootEntry = group.entries.find((x) => x.id === group.sid) || group.entries[0];
  const root = rootEntry ? rootEntry.record : null;
  if (root) {
    if (Number.isFinite(root.memberCount)) return root.memberCount;
    if (Array.isArray(root.members)) {
      const keys = new Set();
      for (const m of root.members) {
        if (m == null) continue;
        const key = typeof m === 'object' ? (m.sid ?? m.id ?? m.name) : m;
        if (key != null && key !== '') keys.add(String(key));
      }
      if (keys.size) return keys.size;
    }
  }
  return group.ids.size;
}

function candidateMessage(raw) {
  if (raw == null) return null;
  let textValue;
  let kind = '';
  let atRaw;
  if (typeof raw === 'string') {
    textValue = raw;
  } else if (typeof raw === 'object') {
    textValue = raw.text ?? raw.content ?? raw.summary ?? raw.message ?? raw.preview;
    kind = asId(raw.kind ?? raw.type).toLowerCase();
    atRaw = raw.at ?? raw.time ?? raw.createdAt ?? raw.timestamp;
  } else {
    return null;
  }
  if (typeof textValue !== 'string') return null;
  const clean = textValue.replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  if (kind && MECHANICAL_KINDS.has(kind)) return null;
  const n = Number(atRaw);
  const at = atRaw != null && atRaw !== '' && Number.isFinite(n) ? n : null;
  return { text: clean, at };
}

function latestMessageOf(group) {
  const candidates = [];
  let order = 0;
  for (const { record } of group.entries) {
    const lists = [];
    for (const field of ['recentMessages', 'messages', 'chat']) {
      if (Array.isArray(record[field])) lists.push(record[field]);
    }
    if (Array.isArray(record.history)) lists.push(record.history);
    else if (record.history && Array.isArray(record.history.items)) lists.push(record.history.items);
    for (const list of lists) {
      for (const raw of list) {
        const msg = candidateMessage(raw);
        if (msg) candidates.push({ ...msg, order: order++, fromList: true });
      }
    }
    for (const field of ['lastMessage', 'lastMessageText', 'preview', 'latestMessage']) {
      if (record[field] === undefined || record[field] === null) continue;
      const msg = candidateMessage(record[field]);
      if (msg) candidates.push({ ...msg, order: order++, fromList: false });
    }
  }
  if (!candidates.length) return null;
  const dated = candidates.filter((c) => c.at != null);
  let pick;
  if (dated.length) {
    pick = dated.slice().sort((a, b) => b.at - a.at || b.order - a.order)[0];
  } else {
    const explicit = candidates.filter((c) => !c.fromList);
    pick = (explicit.length ? explicit : candidates).slice(-1)[0];
  }
  const chars = [...pick.text];
  const text = chars.length > 60 ? chars.slice(0, 59).join('') + '…' : pick.text;
  return { text, at: pick.at };
}

function collectEvents(record, id) {
  const out = [];
  const seen = new Set();
  const add = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const ev of arr) {
      if (!ev || typeof ev !== 'object') continue;
      if (ev.sessionId != null && ev.sessionId !== '' && String(ev.sessionId) !== id) continue;
      const evTime = ev.time ?? (ev.data && ev.data.time);
      const turn = ev.data && ev.data.turn !== undefined ? ev.data.turn : ev.turn;
      const reason = ev.data && ev.data.reason && ev.data.reason.kind;
      const key = [ev.type, evTime, typeof turn + ':' + String(turn), reason || ''].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(ev);
    }
  };
  add(record.events);
  add(record.turns);
  add(record.turnEvents);
  add(record.sessionEvents);
  for (const field of ['eventsBySession', 'sessionEventsBySession', 'turnsBySession']) {
    const bucket = record[field];
    if (bucket && typeof bucket === 'object' && Array.isArray(bucket[id])) add(bucket[id]);
  }
  return out;
}

function projectGroupTime(group, now, projectFn) {
  let running = !!group.busy;
  const ended = [];
  if (typeof projectFn === 'function') {
    for (const { id, record } of group.entries) {
      const events = collectEvents(record, id);
      if (!events.length) continue;
      const observed = typeof record.running === 'boolean' ? record.running
        : typeof record.busy === 'boolean' ? record.busy : undefined;
      const options = { now };
      if (observed !== undefined) options.observedBusy = observed;
      let out = null;
      try { out = projectFn(events, options); } catch { out = null; }
      if (!out || typeof out !== 'object') continue;
      if (out.status === 'running') running = true;
      if (out.status === 'ended' && Number.isFinite(out.ended)) ended.push(out.ended);
    }
  }
  const lastEnded = ended.length ? Math.max(...ended) : null;
  if (running) {
    return {
      status: 'running',
      bucket: 'running',
      lastEnded,
      label: lastEnded == null ? '运行中 · 尚未真实结束' : '运行中 · 上次结束 ' + formatCalendar(lastEnded, now),
    };
  }
  if (lastEnded != null) {
    return {
      status: 'ended',
      bucket: bucketFor(lastEnded, now),
      lastEnded,
      label: '最后结束 ' + formatCalendar(lastEnded, now),
    };
  }
  return { status: 'unknown', bucket: 'unknown', lastEnded: null, label: '结束时间未知' };
}

export function disambiguatorsFor(groups) {
  const byTitle = new Map();
  for (const g of groups) {
    if (!byTitle.has(g.title)) byTitle.set(g.title, []);
    byTitle.get(g.title).push(g);
  }
  const out = new Map();
  for (const list of byTitle.values()) {
    if (list.length < 2) continue;
    for (const g of list) {
      const others = list.filter((x) => x !== g).map((x) => x.sid);
      let n = 4;
      let suffix = g.sid.slice(-n);
      while (n < g.sid.length && others.some((sid) => sid.slice(-n) === suffix)) {
        n += 1;
        suffix = g.sid.slice(-n);
      }
      out.set(g.sid, suffix);
    }
  }
  return out;
}

function dedupeStrings(list) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    const v = asId(raw);
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

function outcomeOk(value) {
  if (value === false) return false;
  if (value && typeof value === 'object' && value.ok === false) return false;
  return true;
}

function messageOf(value, fallback) {
  if (value && typeof value === 'object') {
    if (typeof value.error === 'string' && value.error) return value.error;
    if (typeof value.message === 'string' && value.message) return value.message;
  }
  if (typeof value === 'string' && value) return value;
  return fallback;
}

export function createSessionList(React, modules = {}) {
  if (!React || typeof React.createElement !== 'function' || !React.useState || !React.useRef || !React.useEffect) {
    throw new TypeError('createSessionList 需要注入 valid React（createElement/useState/useRef/useEffect）');
  }
  const h = React.createElement;
  const injectedProjectTime = modules && typeof modules.projectSessionTime === 'function' ? modules.projectSessionTime : null;

  function normalizeOutcome(value) {
    if (outcomeOk(value)) return { ok: true, value };
    return { ok: false, error: messageOf(value, '回调拒绝'), value };
  }

  function invoke(fn, args) {
    let out;
    try { out = fn(...args); } catch (err) {
      return Promise.resolve({ ok: false, error: messageOf(err, '回调失败') });
    }
    if (out && typeof out.then === 'function') {
      return out.then(
        (value) => normalizeOutcome(value),
        (err) => ({ ok: false, error: messageOf(err, '回调失败') }),
      );
    }
    return Promise.resolve(normalizeOutcome(out));
  }

  function SessionList(props) {
    const p = props && typeof props === 'object' ? props : {};
    const now = Number.isFinite(p.now) ? p.now : Date.now();
    const projectFn = typeof p.projectSessionTime === 'function' ? p.projectSessionTime : injectedProjectTime;

    const fixedProp = p.fixedGroupId === undefined ? undefined : (p.fixedGroupId == null || p.fixedGroupId === '' ? null : String(p.fixedGroupId));
    const [forceTick, force] = React.useState(0);
    const [query, setQuery] = React.useState('');
    const [manualGroupId, setManualGroupId] = React.useState(fixedProp === undefined ? null : fixedProp);
    const [pinnedLocal, setPinnedLocal] = React.useState(() => dedupeStrings(p.pinnedGroupIds));
    const [editingId, setEditingId] = React.useState(null);
    const [renameDraft, setRenameDraft] = React.useState('');
    const [notice, setNotice] = React.useState(null);
    const [pending, setPending] = React.useState({});
    const controlRef = React.useRef(null);
    if (!controlRef.current) {
      controlRef.current = {
        mounted: true, chooseSeq: 0,
        pinSeq: new Map(), renameSeq: new Map(), resumeSeq: new Map(),
      };
    }
    const ctl = controlRef.current;
    const prevFixedRef = React.useRef(fixedProp);
    const pinnedPropKey = Array.isArray(p.pinnedGroupIds) ? JSON.stringify(p.pinnedGroupIds) : null;
    const prevPinnedPropRef = React.useRef(pinnedPropKey);
    const pendingRef = React.useRef(pending);
    pendingRef.current = pending;
    const editingRef = React.useRef(editingId);
    editingRef.current = editingId;

    React.useEffect(() => {
      const c = controlRef.current;
      return () => {
        c.mounted = false;
        c.chooseSeq += 1;
        c.pinSeq = new Map();
        c.renameSeq = new Map();
        c.resumeSeq = new Map();
      };
    }, []);

    React.useEffect(() => {
      if (fixedProp !== prevFixedRef.current) {
        prevFixedRef.current = fixedProp;
        if (fixedProp !== undefined) setManualGroupId(fixedProp);
      }
    }, [fixedProp]);

    React.useEffect(() => {
      if (pinnedPropKey !== prevPinnedPropRef.current) {
        prevPinnedPropRef.current = pinnedPropKey;
        if (pinnedPropKey !== null) {
          try { setPinnedLocal(dedupeStrings(JSON.parse(pinnedPropKey))); } catch { /* 非法输入忽略，保留旧值 */ }
        }
      }
    }, [pinnedPropKey]);

    const by = toById(p.sessions);
    const rawGroups = buildGroups(by);
    const groupMap = new Map(rawGroups.map((g) => [g.sid, g]));
    const currentSessionId = asId(p.currentSessionId);
    const currentGroup = currentSessionId ? rawGroups.find((g) => g.ids.has(currentSessionId)) || null : null;
    const manualGroup = manualGroupId ? groupMap.get(manualGroupId) || null : null;
    const activeGroup = manualGroup || currentGroup || rawGroups.find((g) => g.busy) || rawGroups[0] || null;
    const mode = manualGroup ? 'manual' : 'auto';
    const disambiguators = disambiguatorsFor(rawGroups);
    const canChoose = typeof p.onChoose === 'function';
    const labelFor = g => g.title + (disambiguators.has(g.sid) ? ' #' + disambiguators.get(g.sid) : '');

    const prepared = rawGroups.map((g) => {
      const time = projectGroupTime(g, now, projectFn);
      const ids = [...g.ids];
      const running = !!g.busy || time.status === 'running';
      const artifactCount = artifactCountOf(g);
      const memberCount = memberCountOf(g);
      const lastMessage = latestMessageOf(g);
      const disambiguator = disambiguators.get(g.sid) || '';
      const memberNames = g.entries.map(({ record }) => {
        const t = record.displayTitle ?? record.title ?? record.name;
        return typeof t === 'string' ? t : '';
      }).filter(Boolean);
      const searchText = [g.title, g.sid, ids.join(' '), disambiguator, ...memberNames, lastMessage ? lastMessage.text : '']
        .join(' ').toLowerCase();
      return {
        ...g,
        ids,
        running,
        time,
        bucket: running ? 'running' : time.bucket,
        artifactCount,
        memberCount,
        lastMessage,
        disambiguator,
        searchText,
        // 已结束分组只按真实结束时间排序；运行中/未知时间没有真实结束时间，仅用宿主更新时间/摘要时间做展示顺序
        sortTime: time.status === 'ended' && time.lastEnded != null
          ? time.lastEnded
          : Math.max(g.updatedAt || 0, lastMessage && lastMessage.at != null ? lastMessage.at : 0),
      };
    });

    const pinnedOrder = new Map();
    const pinnedSet = new Set();
    for (const sid of dedupeStrings(pinnedLocal)) {
      if (!groupMap.has(sid)) continue;
      pinnedSet.add(sid);
      pinnedOrder.set(sid, pinnedOrder.size);
    }

    const q = query.trim().toLowerCase();
    const visibleGroups = prepared.filter((g) => !q || g.searchText.includes(q));
    const preparedBySid = new Map(prepared.map((g) => [g.sid, g]));
    const buckets = { pinned: [], running: [], today: [], yesterday: [], earlier: [], unknown: [] };
    for (const g of visibleGroups) {
      if (pinnedSet.has(g.sid)) buckets.pinned.push(g);
      else if (g.bucket !== 'pinned') buckets[g.bucket].push(g);
    }
    buckets.pinned.sort((a, b) => (pinnedOrder.get(a.sid) ?? 0) - (pinnedOrder.get(b.sid) ?? 0) || b.sortTime - a.sortTime || a.sid.localeCompare(b.sid));
    for (const key of ['running', 'today', 'yesterday', 'earlier', 'unknown']) {
      buckets[key].sort((a, b) => b.sortTime - a.sortTime || a.sid.localeCompare(b.sid));
    }
    const sections = SECTION_ORDER
      .map((key) => ({ key, items: buckets[key] }))
      .filter((s) => s.items.length > 0);
    const runningCount = prepared.filter((g) => g.running).length;

    function tell(kind, text) {
      if (!controlRef.current.mounted) return;
      setNotice({ kind, text });
    }

    function setPendingKey(key, on) {
      setPending((prev) => {
        const next = { ...prev };
        if (on) next[key] = true;
        else delete next[key];
        return next;
      });
    }

    function chooseGroup(targetSid, followRequest) {
      if (!controlRef.current.mounted) return;
      const fn = liveCallback('onChoose');
      if (!fn) { tell('error', '未接入选择回调，当前会话保持不变'); return; }
      const target = followRequest ? null : asId(targetSid);
      const c = controlRef.current;
      const seq = ++c.chooseSeq;
      const prevActive = activeGroup ? activeGroup.sid : null;
      const prevManual = manualGroupId;
      const meta = { groupId: target, follow: !!followRequest, previousGroupId: prevActive, previousManualGroupId: prevManual };
      tell('info', followRequest ? '正在恢复自动跟随…' : '正在切换会话…');
      invoke(fn, [target, meta]).then((out) => {
        if (!c.mounted || seq !== c.chooseSeq) return;
        if (!out.ok) {
          tell('error', '切换失败：' + (out.error || '回调拒绝') + '；保留当前会话');
          return;
        }
        if (followRequest) {
          setManualGroupId(null);
          tell('ok', '已恢复自动跟随宿主当前会话（界面状态，不表示宿主已持久化）');
        } else {
          setManualGroupId(target);
          const g = groupMap.get(target);
          const label = g ? labelFor(g) : target;
          tell('ok', '已手动固定：' + label + '（界面状态，不表示宿主已持久化）');
        }
      });
    }

    function togglePin(sid) {
      if (!controlRef.current.mounted) return;
      const fn = liveCallback('onPin');
      if (!fn) { tell('error', '未接入置顶回调，置顶状态保持不变'); return; }
      const g = groupMap.get(sid);
      const label = g ? g.title : sid;
      const before = pinnedSet.has(sid);
      const next = !before;
      const c = controlRef.current;
      const seq = (c.pinSeq.get(sid) || 0) + 1;
      c.pinSeq.set(sid, seq);
      setPendingKey('pin:' + sid, true);
      const meta = { groupId: sid, pinned: next, action: next ? 'pin' : 'unpin', previousPinned: before };
      invoke(fn, [sid, next, meta]).then((out) => {
        if (!c.mounted || c.pinSeq.get(sid) !== seq) return;
        setPendingKey('pin:' + sid, false);
        if (!out.ok) {
          tell('error', (next ? '置顶失败' : '取消置顶失败') + '：' + (out.error || '回调拒绝') + '；置顶状态保持不变');
          return;
        }
        setPinnedLocal((prev) => {
          const list = dedupeStrings(prev);
          if (next) {
            if (!list.includes(sid)) list.push(sid);
            return list;
          }
          return list.filter((x) => x !== sid);
        });
        const persisted = !!(out.value && typeof out.value === 'object' && out.value.persisted === true);
        if (next) tell('ok', persisted ? '宿主已确认置顶：' + label : '已置顶（仅当前界面，不代表宿主已持久化）');
        else tell('ok', persisted ? '宿主已确认取消置顶' : '已取消置顶（仅当前界面，不代表宿主已持久化）');
      });
    }

    function startRename(sid) {
      if (!controlRef.current.mounted) return;
      const g = groupMap.get(sid);
      setEditingId(sid);
      setRenameDraft(g ? g.title : '');
    }

    function cancelRename(sid) {
      const c = controlRef.current;
      c.renameSeq.set(sid, (c.renameSeq.get(sid) || 0) + 1);
      setPendingKey('rename:' + sid, false);
      if (editingRef.current === sid) {
        setEditingId(null);
        setRenameDraft('');
      }
    }

    function submitRename(sid) {
      if (!controlRef.current.mounted) return;
      const title = String(renameDraft ?? '').trim();
      if (!title) { tell('error', '标题不能为空，未提交重命名'); return; }
      const g = groupMap.get(sid);
      const prevTitle = g ? g.title : '';
      if (title === prevTitle) {
        setEditingId(null);
        setRenameDraft('');
        tell('info', '标题未变化');
        return;
      }
      const fn = liveCallback('onRename');
      if (!fn) { tell('error', '未接入重命名回调，已保留原标题'); return; }
      const c = controlRef.current;
      const seq = (c.renameSeq.get(sid) || 0) + 1;
      c.renameSeq.set(sid, seq);
      setPendingKey('rename:' + sid, true);
      invoke(fn, [sid, title, { groupId: sid, previousTitle: prevTitle, title }]).then((out) => {
        if (!c.mounted || c.renameSeq.get(sid) !== seq) return;
        setPendingKey('rename:' + sid, false);
        if (!out.ok) {
          tell('error', '重命名失败：' + (out.error || '回调拒绝') + '；已保留原标题');
          return;
        }
        if (editingRef.current === sid) {
          setEditingId(null);
          setRenameDraft('');
        }
        const persisted = !!(out.value && typeof out.value === 'object' && out.value.persisted === true);
        tell('ok', persisted ? '宿主已确认重命名' : '已提交重命名请求（界面标题以宿主会话数据为准，不表示已持久化）');
      });
    }

    function resumeGroup(sid) {
      if (!controlRef.current.mounted) return;
      const fn = liveCallback('onResume');
      if (!fn) { tell('error', '未接入恢复回调，会话状态保持不变'); return; }
      const g = preparedBySid.get(sid) || groupMap.get(sid);
      const c = controlRef.current;
      const seq = (c.resumeSeq.get(sid) || 0) + 1;
      c.resumeSeq.set(sid, seq);
      setPendingKey('resume:' + sid, true);
      tell('info', '正在请求恢复会话…');
      invoke(fn, [sid, { groupId: sid, running: !!(g && g.running) }]).then((out) => {
        if (!c.mounted || c.resumeSeq.get(sid) !== seq) return;
        setPendingKey('resume:' + sid, false);
        if (!out.ok) {
          tell('error', '恢复失败：' + (out.error || '回调拒绝') + '；会话状态保持不变');
          return;
        }
        tell('ok', '已请求宿主恢复会话（是否运行以宿主会话数据为准）');
      });
    }

    function liveCallback(name) {
      return p && typeof p[name] === 'function' ? p[name] : null;
    }

    function renderItem(g, sectionKey) {
      const isActive = !!(activeGroup && activeGroup.sid === g.sid);
      const isPinned = pinnedSet.has(g.sid);
      const pinPending = !!pending['pin:' + g.sid];
      const canRename = typeof p.onRename === 'function';
      const renaming = canRename && editingId === g.sid;
      const renamePending = !!pending['rename:' + g.sid];
      const resumePending = !!pending['resume:' + g.sid];
      const hasResume = typeof p.onResume === 'function';
      const titleNode = h('span', { key: 'title', className: 'wgs-title', 'data-session-title': 'true' }, g.title);
      const kids = [
        titleNode,
        ...(g.disambiguator ? [h('span', { key: 'dis', className: 'wgs-id', 'data-session-disambiguator': 'true' }, '#' + g.disambiguator)] : []),
        ...(g.running ? [h('span', { key: 'run', className: 'wgs-badge wgs-running', 'data-running-badge': 'true' }, '运行中')] : []),
        ...(isPinned ? [h('span', { key: 'pin', className: 'wgs-badge wgs-pinned', 'data-pinned-badge': 'true' }, '已置顶')] : []),
        ...(isActive ? [h('span', { key: 'act', className: 'wgs-badge wgs-active', 'data-active-badge': 'true' }, mode === 'manual' ? '手动固定' : '当前')] : []),
      ];
      const actions = [
        typeof p.onPin === 'function' && h('button', {
          key: 'pin', type: 'button', className: 'wgs-pin', 'data-action': 'pin', 'data-pin-group': g.sid,
          'aria-pressed': isPinned ? 'true' : 'false', 'aria-label': (isPinned ? '取消置顶 ' : '置顶 ') + labelFor(g),
          disabled: pinPending, onClick: () => togglePin(g.sid),
        }, pinPending ? '处理中…' : (isPinned ? '取消置顶' : '置顶')),
        canRename && h('button', {
          key: 'rename', type: 'button', className: 'wgs-rename-btn', 'data-action': 'rename', 'data-rename-group': g.sid,
          'aria-label': '重命名 ' + labelFor(g), disabled: renaming || renamePending,
          onClick: () => startRename(g.sid),
        }, '重命名'),
        hasResume && h('button', {
          key: 'resume', type: 'button', className: 'wgs-resume', 'data-action': 'resume', 'data-resume-group': g.sid,
          'aria-label': '恢复会话 ' + labelFor(g),
          disabled: g.running || resumePending,
          title: g.running ? '运行中，无需恢复' : undefined,
          onClick: () => resumeGroup(g.sid),
        }, resumePending ? '恢复中…' : '恢复会话'),
      ].filter(Boolean);
      const metaKids = [
        h('span', { key: 'time', className: 'wgs-meta-time', 'data-time-label': 'true' }, g.time.label),
        h('span', { key: 'members', className: 'wgs-meta-members', 'data-member-label': 'true' }, g.memberCount + ' 人'),
        h('span', { key: 'artifacts', className: 'wgs-meta-artifacts', 'data-artifact-label': 'true' }, g.artifactCount == null ? '成果未记录' : '成果 ' + g.artifactCount),
      ];
      const renameRow = renaming ? h('div', { key: 'rename', className: 'wgs-rename', 'data-rename-row': g.sid },
        h('input', {
          key: 'input', type: 'text', className: 'wgs-rename-input', 'data-rename-input': 'true', 'aria-label': '新标题',
          value: renameDraft, disabled: renamePending,
          onChange: (e) => setRenameDraft(e && e.target ? String(e.target.value ?? '') : ''),
          onKeyDown: (e) => {
            if (!e) return;
            if (e.key === 'Enter') { if (typeof e.preventDefault === 'function') e.preventDefault(); submitRename(g.sid); }
            else if (e.key === 'Escape') { if (typeof e.preventDefault === 'function') e.preventDefault(); cancelRename(g.sid); }
          },
        }),
        h('button', { key: 'save', type: 'button', 'data-action': 'rename-submit', 'data-rename-submit': g.sid, disabled: renamePending, onClick: () => submitRename(g.sid) }, renamePending ? '保存中…' : '保存'),
        h('button', { key: 'cancel', type: 'button', 'data-action': 'rename-cancel', 'data-rename-cancel': g.sid, onClick: () => cancelRename(g.sid) }, '取消'),
      ) : null;

      return h('li', {
        key: g.sid,
        className: 'wgs-item',
        'data-session-item': g.sid,
        'data-session-id': g.sid,
        'data-session-section': sectionKey,
        'data-running': g.running ? 'true' : 'false',
        'data-pinned': isPinned ? 'true' : 'false',
        'data-active': isActive ? 'true' : 'false',
        'data-title': g.title,
        'data-disambiguator': g.disambiguator || '',
        'data-member-count': String(g.memberCount),
        'data-artifact-count': g.artifactCount == null ? '' : String(g.artifactCount),
        'data-last-ended': g.time.lastEnded == null ? '' : String(g.time.lastEnded),
        'data-time-status': g.time.status,
        'data-time-bucket': g.time.bucket,
        'data-last-message': g.lastMessage ? g.lastMessage.text : '',
      },
        h('div', { key: 'head', className: 'wgs-item-head' },
          canChoose ? h('button', {
            key: 'choose', type: 'button', className: 'wgs-choose', 'data-session-choose': g.sid,
            'aria-current': isActive ? 'true' : undefined,
            onClick: () => chooseGroup(g.sid, false),
          }, ...kids) : h('div', { key: 'label', className: 'wgs-choose', style: { cursor: 'default' } }, ...kids),
          actions.length ? h('div', { key: 'actions', className: 'wgs-actions' }, ...actions) : null,
        ),
        h('div', { key: 'meta', className: 'wgs-meta' }, ...metaKids),
        h('div', { key: 'last', className: 'wgs-last', 'data-last-message-line': 'true' }, g.lastMessage ? '最近：' + g.lastMessage.text : '暂无消息摘要'),
        renameRow,
      );
    }

    const activeTitle = activeGroup ? labelFor(activeGroup) : '';
    const modeText = mode === 'manual'
      ? '手动固定：' + activeTitle + '（仅当前界面，不表示宿主已持久化）'
      : '自动跟随宿主当前会话';

    const children = [
      h('style', { key: 'style' }, SESSION_LIST_CSS),
      h('header', { key: 'head', className: 'wgs-head' },
        h('h2', { key: 'h', className: 'wgs-title-heading' }, '会话'),
        h('span', { key: 'cnt', className: 'wgs-counts', 'data-running-count': String(runningCount) }, runningCount + ' 个运行中'),
        canChoose && h('button', {
          key: 'follow', type: 'button', className: 'wgs-follow', 'data-action': 'follow',
          'aria-label': mode === 'manual' ? '恢复跟随宿主当前会话' : '正在跟随宿主当前会话',
          'aria-pressed': mode === 'manual' ? 'true' : 'false',
          disabled: mode === 'auto',
          onClick: () => { if (mode === 'manual') chooseGroup(null, true); },
        }, mode === 'auto' ? '跟随中' : '恢复跟随'),
      ),
      h('div', { key: 'search', className: 'wgs-search-bar' },
        h('input', {
          key: 'input', type: 'search', className: 'wgs-search', 'data-session-search': 'true', 'aria-label': '搜索会话',
          placeholder: '搜索标题、成员或 ID', value: query,
          onChange: (e) => setQuery(e && e.target ? String(e.target.value ?? '') : ''),
        }),
        ...(query ? [h('button', { key: 'clear', type: 'button', 'data-action': 'clear-search', 'aria-label': '清除搜索', onClick: () => setQuery('') }, '清除')] : []),
      ),
      h('div', { key: 'mode', className: 'wgs-mode', 'data-mode-note': 'true' }, modeText),
      ...(notice ? [h('div', { key: 'notice', className: 'wgs-notice', role: notice.kind === 'error' ? 'alert' : 'status', 'data-session-notice': notice.kind }, notice.text)] : []),
      ...(!prepared.length
        ? [h('p', { key: 'empty', className: 'wgs-empty', 'data-session-empty': 'true' }, '等待 DSH 会话…')]
        : !visibleGroups.length
          ? [h('p', { key: 'nomatch', className: 'wgs-empty', 'data-search-empty': 'true' }, '没有匹配的会话')]
          : []),
      ...sections.map((section) => h('section', {
        key: section.key,
        className: 'wgs-section',
        'data-session-section': section.key,
        'data-section-count': String(section.items.length),
        'aria-label': SECTION_LABEL[section.key],
      },
      h('h3', { key: 'label' }, SECTION_LABEL[section.key] + ' · ' + section.items.length),
      h('ul', { key: 'items', className: 'wgs-items', role: 'list' }, ...section.items.map((g) => renderItem(g, section.key))))),
    ];

    return h('section', {
      className: 'wgs',
      role: 'region',
      'aria-label': '会话列表',
      'data-session-list': 'true',
      'data-follow-mode': mode,
      'data-active-group': activeGroup ? activeGroup.sid : '',
      'data-now': String(now),
      'data-pending': Object.keys(pending).sort().join(','),
    }, ...children);
  }

  SessionList.displayName = 'SessionList';
  return SessionList;
}

export default createSessionList;
