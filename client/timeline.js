// client/timeline.js
// B4 历程时间线：把工作群的任务按「轮次 → 阶段」折叠成一条可读时间线，并能定位回原消息。
//
// 纯 ESM，零依赖；React 由调用方注入（createTimeline(React)），因此裸 node 下可用一个
// 最小 React 桩直接自测渲染与定位，不需要 react / react-dom。
//
// 数据契约 —— props：
//   groupId   : string            当前群标识；component 仍会剔除「显式异群」条目
//   tasks     : Array<Task>       Task = { id, title, state, ownerId, checkpoint, evidence, startedAt?, endedAt?, ... }
//   messages  : Array<Message>    Message = { id/ref, at, sid, kind, text, taskId, to, targets, status, ... }
//   artifacts : Array<Artifact>   Artifact = { path, name, version, size, at, sid, taskId, ... }
//   onLocate  : (ref) => void     点击「定位」时回调原消息 ref（缺失则为不可用的禁用按钮）
//
// 设计约束：
//   * 传入数据应已按群过滤；本组件仍按 groupOf()/to 显式群号剔除异群，绝不靠 sid 跨群认人。
//   * 缺失一律显式表达为「未知 / 无记录」，不臆造状态。
//   * 折叠用原生 <details>/<summary>（原生键盘可用），定位用原生 <button>（Enter/Space 触发 click），
//     因此键盘可达且无需内部状态。
//   * 窄栏（max-width:420px）+ 双主题（prefers-color-scheme 自动切深浅色变量）。

const GROUP_KEYS = ['groupId', 'root', 'gid', 'roomId', 'group'];
const TARGET_GROUP_KEYS = ['toGroup', 'targetGroup', 'targetGroupId'];

export const TASK_STATE_LABEL = {
  active: '进行中',
  running: '进行中',
  pending: '待办',
  queued: '待办',
  blocked: '受阻',
  paused: '暂停',
  done: '已完成',
  ended: '已结束',
  closed: '已关闭',
  dropped: '已放弃',
};

const PHASE_LABEL = {
  claim: '领任务',
  progress: '进展',
  block: '卡点/失败',
  done: '结论/交付',
  rework: '返工',
  note: '记录',
};

function text(v) { return v == null ? '' : String(v); }

function num(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function first(...vals) {
  for (const v of vals) { if (v != null && v !== '') return v; }
  return null;
}

function firstNum(...vals) {
  for (const v of vals) { const n = num(v); if (n != null) return n; }
  return null;
}

function groupOf(x) {
  if (!x || typeof x !== 'object') return null;
  for (const k of GROUP_KEYS) { if (x[k] != null && x[k] !== '') return String(x[k]); }
  return null;
}

function taskIdOf(t) { return first(t && t.id, t && t.taskId); }
function refOf(m) { return first(m && m.ref, m && m.id); }
function authorOf(m) { return first(m && m.sid, m && m.from, m && m.author); }

// 显式异群判定：只在条目自带群号（或显式目标群）且与 groupId 不符时剔除。
// 无群号条目不做猜测式剔除（避免误伤，也避免跨群按 sid 认人）。
export function isExplicitForeign(item, groupId) {
  if (!item || typeof item !== 'object') return false;
  const gid = text(groupId);
  const g = groupOf(item);
  if (g != null && g !== gid) return true;
  for (const k of TARGET_GROUP_KEYS) {
    if (item[k] != null && item[k] !== '' && text(item[k]) !== gid) return true;
  }
  const to = item.to;
  if (to && typeof to === 'object' && !Array.isArray(to)) {
    const tg = groupOf(to);
    if (tg != null && tg !== gid) return true;
  }
  return false;
}

function classify(m) {
  const kind = text(m && m.kind).toLowerCase();
  const label = text(first(m && m.kindLabel, m && m.label)).toLowerCase();
  const body = text(m && m.text);
  if (kind === 'claim') return 'claim';
  if (kind === 'block') return 'block';
  if (kind === 'done') return 'done';
  if (kind === 'rework') return 'rework';
  if (kind === 'progress' || kind === 'activity') {
    return /返工|退回|打回|返修/i.test(body) ? 'rework' : 'progress';
  }
  if (/返工|退回|打回|返修|rework/i.test(body)) return 'rework';
  if (/领任务|接单|claim/.test(label)) return 'claim';
  if (/卡点|失败|受阻|block|error|fail/.test(label)) return 'block';
  if (/结论|交付|完成|done/.test(label)) return 'done';
  return 'note';
}

export function formatDuration(ms) {
  const n = num(ms);
  if (n == null || n < 0) return null;
  const total = Math.floor(n / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return h + '小时' + m + '分' + s + '秒';
  if (m > 0) return m + '分' + s + '秒';
  return s + '秒';
}

export function describeState(state) {
  const key = text(state).toLowerCase();
  if (!key) return '状态未知';
  return TASK_STATE_LABEL[key] || text(state);
}

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function formatTs(ms) {
  const n = num(ms);
  if (n == null) return '时间未知';
  const d = new Date(n);
  if (isNaN(d.getTime())) return '时间未知';
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
    ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
}

function pushMultimap(map, key, val) {
  let arr = map.get(key);
  if (!arr) { arr = []; map.set(key, arr); }
  arr.push(val);
}

function toPhases(events) {
  const phases = [];
  for (const e of events) {
    const key = e.kind;
    const last = phases[phases.length - 1];
    if (last && last.key === key) { last.events.push(e); }
    else { phases.push({ key: key, label: PHASE_LABEL[key] || PHASE_LABEL.note, events: [e] }); }
  }
  return phases;
}

// 轮次切分：遇「返工」事件，或继「已交付/卡点」之后又出现「领任务」，即开新一轮。
function buildRounds(events) {
  const rounds = [];
  let cur = null;
  let terminalSeen = false;
  const startRound = (reason) => { cur = { index: rounds.length + 1, reason: reason, events: [] }; rounds.push(cur); terminalSeen = false; };
  for (const e of events) {
    if (!cur) startRound('start');
    else if (e.kind === 'rework') startRound('rework');
    else if (e.kind === 'claim' && terminalSeen) startRound('reopen');
    cur.events.push(e);
    if (e.kind === 'done' || e.kind === 'block') terminalSeen = true;
  }
  if (!rounds.length) startRound('empty');
  return rounds.map((r) => ({ index: r.index, reason: r.reason, events: r.events, phases: toPhases(r.events) }));
}

function buildFold(id, task, msgs, artifacts) {
  const t = task || {};

  const decorated = msgs.map((m) => ({ m: m, at: firstNum(m.at, m.time, m.ts, m.createdAt) }));
  decorated.sort((a, b) => {
    const x = a.at == null ? Number.POSITIVE_INFINITY : a.at;
    const y = b.at == null ? Number.POSITIVE_INFINITY : b.at;
    return x - y;
  });
  // 真实耗时：只认宿主真实起止字段（began/startedAt/…/deliveredAt/endedAt）或显式时长。
  // 绝不拿 createdAt（创建）、updatedAt、或聊天首末时间冒充真实起止；缺失则显式「时长未知」。
  const start = firstNum(t.began, t.startedBegan, t.startedAt, t.startAt, t.startTime, t.claimAt, t.claimedAt);
  const end = firstNum(t.deliveredAt, t.endedAt, t.endAt, t.endTime, t.finishedAt, t.closedAt);
  let durMs = firstNum(t.durationMs, t.duration, t.elapsedMs);
  if (durMs == null && start != null && end != null && end >= start) durMs = end - start;
  const durLabel = formatDuration(durMs) || '时长未知';

  const goal = text(first(t.title, t.goal, t.summary, t.criteria)) || '目标未知';
  const owner = text(first(t.ownerLabel, t.ownerId, t.owner)) || null;
  const stateLabel = describeState(t.state != null ? t.state : t.status);

  const memberSet = new Set();
  if (owner) memberSet.add(owner);
  for (const d of decorated) { const a = text(authorOf(d.m)); if (a) memberSet.add(a); }
  const members = Array.from(memberSet);

  const events = decorated.map((d) => ({
    at: d.at,
    ref: refOf(d.m),
    sid: authorOf(d.m) == null ? null : text(authorOf(d.m)),
    text: text(first(d.m.text, d.m.summary, d.m.content)),
    kind: classify(d.m),
    raw: d.m,
  }));

  const rounds = buildRounds(events);

  let conclusionEvent = null;
  for (let i = events.length - 1; i >= 0; i--) { if (events[i].kind === 'done') { conclusionEvent = events[i]; break; } }
  const conclusion = conclusionEvent
    ? (conclusionEvent.text || '结论未知')
    : (text(t.evidence) || '结论未知');

  const failures = events.filter((e) => e.kind === 'block').map((e) => ({ at: e.at, text: e.text || '（无说明）', sid: e.sid, ref: e.ref }));
  const reworks = events.filter((e) => e.kind === 'rework').map((e) => ({ at: e.at, text: e.text || '（无说明）', sid: e.sid, ref: e.ref }));

  const foldArtifacts = artifacts
    .filter((a) => text(first(a.taskId, a.task)) === text(id))
    .map((a) => ({
      name: text(first(a.name, a.path)) || '未命名',
      version: text(a.version) || null,
      ref: refOf(a),
    }));

  return {
    id: id,
    goal: goal,
    owner: owner,
    members: members,
    stateLabel: stateLabel,
    start: start,
    end: end,
    durMs: durMs,
    durLabel: durLabel,
    conclusion: conclusion,
    failures: failures,
    reworks: reworks,
    rounds: rounds,
    artifacts: foldArtifacts,
    eventCount: events.length,
  };
}

export function buildTimelineModel(input) {
  const opts = input || {};
  const gid = text(opts.groupId);
  const tasksIn = (Array.isArray(opts.tasks) ? opts.tasks : []).filter((x) => x && !isExplicitForeign(x, gid));
  const msgsIn = (Array.isArray(opts.messages) ? opts.messages : []).filter((x) => x && !isExplicitForeign(x, gid));
  const artsIn = (Array.isArray(opts.artifacts) ? opts.artifacts : []).filter((x) => x && !isExplicitForeign(x, gid));

  const taskOrder = [];
  const taskMap = new Map();
  for (const t of tasksIn) {
    const id = text(taskIdOf(t));
    if (!id) {
      const anon = 'anon-' + taskOrder.length;
      taskMap.set(anon, { id: anon, raw: t });
      taskOrder.push(anon);
      continue;
    }
    if (!taskMap.has(id)) { taskMap.set(id, { id: id, raw: t }); taskOrder.push(id); }
  }

  const msgByTask = new Map();
  const orphans = [];
  for (const m of msgsIn) {
    const tid = first(m.taskId, m.task);
    if (tid == null || text(tid) === '') { orphans.push(m); continue; }
    const key = text(tid);
    if (!taskMap.has(key)) { taskMap.set(key, { id: key, raw: null }); taskOrder.push(key); }
    pushMultimap(msgByTask, key, m);
  }

  const folds = taskOrder.map((id) => buildFold(id, taskMap.get(id).raw, msgByTask.get(id) || [], artsIn));

  // 未挂到任何任务上的成果，单独归到「其他成果」，不丢弃。
  const usedArtifactIds = new Set();
  for (const id of taskOrder) {
    for (const a of artsIn) { if (text(first(a.taskId, a.task)) === text(id)) usedArtifactIds.add(a); }
  }
  const looseArtifacts = artsIn.filter((a) => {
    const tid = first(a.taskId, a.task);
    return !(tid != null && taskMap.has(text(tid)));
  });

  const sortedOrphans = orphans.slice().sort((a, b) => {
    const x = firstNum(a.at, a.time, a.ts); const y = firstNum(b.at, b.time, b.ts);
    const xx = x == null ? Number.POSITIVE_INFINITY : x; const yy = y == null ? Number.POSITIVE_INFINITY : y;
    return xx - yy;
  });

  return { groupId: gid, tasks: folds, orphans: sortedOrphans, looseArtifacts: looseArtifacts };
}

const TIMELINE_CSS = [
  '.wgtl{--wgtl-bg:#ffffff;--wgtl-fg:#1c2530;--wgtl-muted:#5b6773;--wgtl-line:#d9dde2;--wgtl-card:#f6f7f9;--wgtl-accent:#2f6fb3;--wgtl-warn:#b5533a;--wgtl-done:#2f8f5b;',
  'max-width:420px;width:100%;box-sizing:border-box;background:var(--wgtl-bg);color:var(--wgtl-fg);',
  'font:13px/1.5 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;padding:8px 10px;border:1px solid var(--wgtl-line);border-radius:8px;}',
  '@media (prefers-color-scheme: dark){.wgtl{--wgtl-bg:#14181d;--wgtl-fg:#e6e9ee;--wgtl-muted:#9aa4b0;--wgtl-line:#2a3038;--wgtl-card:#1b2027;--wgtl-accent:#6aa6e0;--wgtl-warn:#e08a70;--wgtl-done:#5fbf8c;}}',
  '.wgtl *{box-sizing:border-box}',
  '.wgtl-head{margin:0 0 6px}.wgtl-title{margin:0;font-size:15px}',
  '.wgtl-sub{margin:2px 0 0;color:var(--wgtl-muted);font-size:12px;word-break:break-all}',
  '.wgtl-task{border:1px solid var(--wgtl-line);border-radius:6px;background:var(--wgtl-card);padding:8px;margin:8px 0}',
  '.wgtl-goal{margin:0 0 6px;font-size:13px;font-weight:600;word-break:break-word}',
  '.wgtl-meta{display:grid;grid-template-columns:auto 1fr;gap:2px 8px;margin:0 0 6px;font-size:12px}',
  '.wgtl-meta dt{color:var(--wgtl-muted)}.wgtl-meta dd{margin:0;word-break:break-word}',
  '.wgtl-sec{margin:6px 0}.wgtl-sec-h{font-size:12px;color:var(--wgtl-muted);margin:0 0 2px}',
  '.wgtl-list{margin:0;padding-left:16px}.wgtl-list li{word-break:break-word}',
  '.wgtl-empty,.wgtl-meta-note{color:var(--wgtl-muted);font-size:12px;margin:0}',
  '.wgtl-rounds{margin-top:6px}.wgtl-round{border-top:1px dashed var(--wgtl-line);padding:4px 0}',
  '.wgtl-round-sum{cursor:pointer;font-size:12px;color:var(--wgtl-accent)}',
  '.wgtl-round-sum:focus-visible{outline:2px solid var(--wgtl-accent);outline-offset:2px}',
  '.wgtl-phases{margin:4px 0;padding-left:14px}.wgtl-phase{margin:4px 0}',
  '.wgtl-phase-label{font-size:12px;font-weight:600}',
  '.wgtl-events{margin:2px 0;padding-left:14px}',
  '.wgtl-event{display:flex;flex-wrap:wrap;gap:4px;align-items:baseline;font-size:12px;padding:2px 0}',
  '.wgtl-evt-time{color:var(--wgtl-muted);font-variant-numeric:tabular-nums}',
  '.wgtl-evt-who{color:var(--wgtl-accent)}.wgtl-evt-text{flex:1 1 120px;word-break:break-word}',
  '.wgtl-event[data-kind="block"] .wgtl-evt-text{color:var(--wgtl-warn)}',
  '.wgtl-event[data-kind="done"] .wgtl-evt-text{color:var(--wgtl-done)}',
  '.wgtl-locate{font:inherit;font-size:11px;padding:1px 6px;border:1px solid var(--wgtl-line);background:transparent;color:var(--wgtl-accent);border-radius:4px;cursor:pointer}',
  '.wgtl-locate:focus-visible{outline:2px solid var(--wgtl-accent);outline-offset:1px}',
  '.wgtl-locate[disabled]{opacity:.5;cursor:default}',
  '.wgtl-phase-fold>.wgtl-phase-label{cursor:pointer}',
  '.wgtl-phase-fold>.wgtl-phase-label:focus-visible{outline:2px solid var(--wgtl-accent);outline-offset:2px}',
].join('');

export function createTimeline(React) {
  if (!React || typeof React.createElement !== 'function') {
    throw new TypeError('createTimeline(React) 需要一个提供 createElement 的 React');
  }
  const h = React.createElement;
  const Fragment = React.Fragment || 'Fragment';

  function WorkgroupTimeline(props) {
    const p = props || {};
    // onLocate 逐实例绑定：每次渲染形成独立闭包，绝不跨实例共享。
    // 同一 createTimeline 生成的组件先渲染 A 再渲染 B，点 A 的定位只回 A，不会串到 B。
    const locate = typeof p.onLocate === 'function' ? p.onLocate : null;
    const callback = function (ref) { if (typeof locate === 'function') locate(ref); };

    function locateBtn(ref, label) {
      const has = ref != null && ref !== '';
      return h('button', {
        type: 'button',
        className: 'wgtl-locate',
        'data-locate': has ? String(ref) : '',
        'aria-label': has ? ('定位原消息 ' + ref) : '无原消息可定位',
        tabIndex: 0,
        disabled: !has,
        onClick: has ? function () { callback(String(ref)); } : undefined,
      }, label || '定位');
    }

    function row(label, value) {
      return h(Fragment, { key: 'row-' + label }, h('dt', { className: 'wgtl-meta-k' }, label), h('dd', { className: 'wgtl-meta-v' }, value));
    }

    function renderEvent(e, key) {
      return h('li', {
        key: key,
        className: 'wgtl-event',
        'data-kind': e.kind,
        'data-ref': e.ref == null ? '' : String(e.ref),
      },
      h('span', { className: 'wgtl-evt-time' }, formatTs(e.at)),
      h('span', { className: 'wgtl-evt-who' }, e.sid ? e.sid : '成员未知'),
      h('span', { className: 'wgtl-evt-text' }, e.text || '内容未知'),
      locateBtn(e.ref, e.ref == null ? '无原消息' : '定位'));
    }

    function blockList(title, items, emptyText, keyBase) {
      const head = h('h4', { className: 'wgtl-sec-h' }, title);
      if (!items || !items.length) {
        return h('div', { className: 'wgtl-sec', key: keyBase }, head, h('p', { className: 'wgtl-empty' }, emptyText));
      }
      const lis = items.map(function (it, i) {
        return h('li', { key: keyBase + '-' + i, className: 'wgtl-item' },
          (it.at != null ? formatTs(it.at) + ' ' : ''),
          it.text,
          it.ref != null ? ' ' : '',
          it.ref != null ? locateBtn(it.ref, '定位') : null);
      });
      return h('div', { className: 'wgtl-sec', key: keyBase }, head, h('ul', { className: 'wgtl-list' }, lis));
    }

    function artifactList(title, items, keyBase) {
      const head = h('h4', { className: 'wgtl-sec-h' }, title);
      if (!items || !items.length) {
        return h('div', { className: 'wgtl-sec', key: keyBase }, head, h('p', { className: 'wgtl-empty' }, '无成果记录'));
      }
      const lis = items.map(function (a, i) {
        return h('li', { key: keyBase + '-' + i, className: 'wgtl-item' },
          a.name + (a.version ? (' · ' + a.version) : ''),
          a.ref != null ? ' ' : '',
          a.ref != null ? locateBtn(a.ref, '定位') : null);
      });
      return h('div', { className: 'wgtl-sec', key: keyBase }, head, h('ul', { className: 'wgtl-list' }, lis));
    }

    function roundsView(rounds) {
      if (!rounds || !rounds.length) {
        return h('p', { className: 'wgtl-empty' }, '该任务暂无阶段记录');
      }
      const items = rounds.map(function (r, idx) {
        const firstAt = r.events.length ? r.events[0].at : null;
        return h('details', { key: 'round-' + idx, className: 'wgtl-round', open: true, 'data-round': String(r.index) },
          h('summary', { className: 'wgtl-round-sum' },
            '第 ' + r.index + ' 轮 · ' + r.events.length + ' 条 · 起始 ' + formatTs(firstAt)),
          h('ol', { className: 'wgtl-phases' }, r.phases.map(function (ph, pi) {
            // 阶段节点同样可折叠：用 details/summary，键盘可切换展开/收起。
            return h('li', { key: 'phase-' + pi, className: 'wgtl-phase' },
              h('details', { className: 'wgtl-phase-fold', open: true, 'data-phase': ph.key },
                h('summary', { className: 'wgtl-phase-label' }, ph.label + ' · ' + ph.events.length + ' 条'),
                h('ol', { className: 'wgtl-events' }, ph.events.map(function (e, ei) {
                  return renderEvent(e, 'e-' + pi + '-' + ei);
                }))));
          })));
      });
      return h('div', { className: 'wgtl-rounds' }, items);
    }

    function renderTask(t, idx) {
      return h('article', { key: 'task-' + t.id + '-' + idx, className: 'wgtl-task', 'data-task': t.id },
        h('h3', { className: 'wgtl-goal' }, t.goal),
        h('dl', { className: 'wgtl-meta' },
          row('成员', t.members.length ? t.members.join('、') : '成员未知'),
          row('真实耗时', t.durLabel),
          row('状态', t.stateLabel),
          row('结论', t.conclusion)),
        blockList('失败', t.failures, '无失败记录', 'fail-' + idx),
        blockList('返工', t.reworks, '无返工记录', 'rework-' + idx),
        artifactList('成果', t.artifacts, 'art-' + idx),
        roundsView(t.rounds));
    }

    function renderOrphans(msgs, looseArtifacts) {
      const nodes = [];
      const orphanEvents = msgs.map(function (m, i) {
        return renderEvent({
          at: firstNum(m.at, m.time, m.ts),
          ref: refOf(m),
          sid: authorOf(m) == null ? null : text(authorOf(m)),
          text: text(first(m.text, m.summary, m.content)),
          kind: classify(m),
        }, 'orphan-' + i);
      });
      if (orphanEvents.length) {
        nodes.push(h('ol', { key: 'orphan-events', className: 'wgtl-events' }, orphanEvents));
      }
      if (looseArtifacts && looseArtifacts.length) {
        nodes.push(artifactList('其他成果', looseArtifacts.map(function (a) {
          return { name: text(first(a.name, a.path)) || '未命名', version: text(a.version) || null, ref: refOf(a) };
        }), 'loose-art'));
      }
      return h('article', { key: 'orphans', className: 'wgtl-task wgtl-orphans' },
        h('h3', { className: 'wgtl-goal' }, '未关联任务的消息'),
        h('p', { className: 'wgtl-meta-note' }, '这些条目没有 taskId，按原序展示。'),
        nodes);
    }

    const model = buildTimelineModel(p);
    const children = [];
    // 样式幂等注入：同页多次渲染也只是重复同一段 CSS，浏览器按后者覆盖，不会出错。
    children.push(h('style', { key: 'wgtl-style' }, TIMELINE_CSS));
    // 界面不展示群 ID（避免跨群信息泄漏），只显示任务数量。
    children.push(h('header', { key: 'wgtl-head', className: 'wgtl-head' },
      h('h2', { className: 'wgtl-title' }, '任务历程'),
      h('p', { className: 'wgtl-sub' }, model.tasks.length ? ('共 ' + model.tasks.length + ' 个任务') : '暂无任务')));
    if (!model.tasks.length && !model.orphans.length) {
      children.push(h('p', { key: 'wgtl-empty', className: 'wgtl-empty' }, '暂无任务历程（无任务与消息）'));
    }
    model.tasks.forEach(function (t, idx) { children.push(renderTask(t, idx)); });
    if (model.orphans.length || model.looseArtifacts.length) {
      children.push(renderOrphans(model.orphans, model.looseArtifacts));
    }
    return h('section', { className: 'wgtl', role: 'region', 'aria-label': '任务历程时间线' }, children);
  }

  WorkgroupTimeline.displayName = 'WorkgroupTimeline';
  return WorkgroupTimeline;
}

export default createTimeline;
