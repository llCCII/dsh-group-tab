// 工作群聊天桥：把真实 Thread 的 snap/g/by/members 输入转换成已有组件要求的形状。
// 只做适配：状态机、消息投影、列表渲染全部调用注入的原模块，不复制算法、不静态 import、不使用 JSX。
// 用法：createChatBridge({ React, composer, messageModel, chatList })。

export const CHAT_BRIDGE_VERSION = 1;

const BRIDGE_CSS = `
.wgb{display:flex;flex-direction:column;gap:8px;width:100%;min-width:0;box-sizing:border-box;color:#1c2430;font:13px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
.wgb *{box-sizing:border-box}
.wgb-scroll{overflow:auto;max-height:420px;border-radius:12px;-webkit-overflow-scrolling:touch}
.wgb-scroll .wgcl{max-width:100%;margin:0}
.wgb-scroll .wgcl-list{max-height:none;overflow:visible}
.wgb-composer{display:flex;flex-direction:column;gap:6px;padding:8px;border:1px solid #cfd7e3;border-radius:12px;background:#f7f9fc}
.wgb-status{display:flex;flex-direction:column;gap:3px;min-height:0}
.wgb-notice,.wgb-error,.wgb-hint{overflow-wrap:anywhere}
.wgb-notice[data-bridge-notice="error"],.wgb-error{color:#a3232b}
.wgb-notice[data-bridge-notice="ok"]{color:#1f6b4a}
.wgb-notice[data-bridge-notice="warn"]{color:#8a5a00}
.wgb-hint{color:#5c6878;font-size:12px}
.wgb-quote{display:flex;align-items:center;gap:8px;padding:5px 8px;border-left:3px solid #3a8f84;background:#eaf5f3;border-radius:6px}
.wgb-quote-text{flex:1;min-width:0;overflow-wrap:anywhere}
.wgb-picker{list-style:none;margin:0;padding:4px;border:1px solid #cfd7e3;border-radius:8px;max-height:132px;overflow:auto;background:#fff}
.wgb-picker li{margin:0;padding:0}
.wgb-candidate{display:block;width:100%;min-height:32px;text-align:left;padding:5px 8px;border:0;border-radius:6px;background:transparent;color:inherit;cursor:pointer;font:inherit}
.wgb-candidate[aria-selected="true"]{background:#e3f1ef;font-weight:600}
.wgb-candidate:disabled{opacity:.55;cursor:not-allowed}
.wgb-bar{display:flex;align-items:flex-end;gap:6px;min-width:0}
.wgb-input{flex:1;min-width:0;resize:none;border:1px solid #b8c3d4;border-radius:8px;padding:6px 8px;font:inherit;color:inherit;background:#fff}
.wgb button{min-height:32px;padding:5px 10px;border:1px solid #b8c3d4;border-radius:8px;background:#fff;color:inherit;font:inherit;cursor:pointer}
.wgb button:disabled{opacity:.5;cursor:not-allowed}
.wgb button:focus-visible,.wgb-input:focus-visible,.wgb-candidate:focus-visible{outline:2px solid #1f7a6f;outline-offset:2px}
@media (max-width:420px){.wgb{max-width:100%}.wgb-bar{gap:4px}.wgb button{padding:5px 8px}}
@media (prefers-color-scheme:dark){
  .wgb{color:#e6ecf5}
  .wgb-composer{background:#1b2435;border-color:#3a465c}
  .wgb-input,.wgb button,.wgb-picker{background:#141b28;color:#e6ecf5;border-color:#43516a}
  .wgb-quote{background:#17302e;border-left-color:#5fd6c2}
  .wgb-quote-text{color:#d7f3ee}
  .wgb-notice[data-bridge-notice="error"],.wgb-error{color:#ffb3b8}
  .wgb-notice[data-bridge-notice="ok"]{color:#8fe3c6}
  .wgb-notice[data-bridge-notice="warn"]{color:#ffd28a}
  .wgb-hint{color:#a7b4c8}
  .wgb-candidate[aria-selected="true"]{background:#243b45}
}
`;

function sidOf(member) {
  if (member == null) return '';
  if (typeof member === 'string') return member;
  const raw = member.sid ?? member.id ?? member.employeeId ?? member.key;
  return raw == null ? '' : String(raw);
}

function memberName(member, sid) {
  if (member && typeof member === 'object') {
    const raw = member.name ?? member.displayTitle ?? member.displayName ?? member.title ?? member.text;
    if (raw != null && String(raw).trim() !== '') return String(raw);
  }
  return '成员 ' + String(sid).slice(-4);
}

function explicitGroup(member) {
  if (!member || typeof member !== 'object') return null;
  const raw = member.groupId ?? member.root ?? member.gid ?? member.roomId ?? member.group;
  return raw == null || raw === '' ? null : String(raw);
}

function dedupeMembers(list) {
  const map = new Map();
  for (const m of Array.isArray(list) ? list : []) {
    if (m == null) continue;
    const sid = sidOf(m);
    if (!sid) continue;
    const prev = map.get(sid) || {};
    const base = m && typeof m === 'object' ? m : { sid };
    const name = memberName(m && typeof m === 'object' ? { ...prev, ...base } : { ...prev, name: base.sid }, sid);
    map.set(sid, { ...prev, ...base, sid, id: sid, name });
  }
  return [...map.values()];
}

// 与 client.js Thread 的成员来源保持一致：主控 → 历史派工 → 群成员目录 → 线程快照 → 协作快照。
// props.members 显式传入时视为完整名册（不再自动补主控，便于宿主完全控制可信范围）。
function buildMembers(props, gid) {
  if (Array.isArray(props.members)) return dedupeMembers(props.members);
  const map = new Map();
  const add = (entry) => {
    if (!entry || typeof entry !== 'object') return;
    const sid = sidOf(entry);
    if (!sid) return;
    const prev = map.get(sid) || {};
    const merged = { ...prev, ...entry, sid, id: sid };
    merged.name = memberName(merged, sid);
    map.set(sid, merged);
  };
  add({ sid: gid, name: props.rootName || '主控', groupId: gid });
  const history = props.snap && props.snap.t && props.snap.t.history;
  if (history && String(history.root ?? '') === gid && Array.isArray(history.items)) {
    for (const item of history.items) {
      if (item && item.kind === 'member' && item.sid != null) add({ sid: item.sid, name: item.text, groupId: gid, state: '历史成员' });
    }
  }
  if (props.g && Array.isArray(props.g.ids)) {
    for (const id of props.g.ids) add({ sid: id, name: props.by && props.by[id] ? props.by[id].displayTitle : undefined, groupId: gid });
  }
  if (props.snap && props.snap.t && Array.isArray(props.snap.t.members)) for (const m of props.snap.t.members) add(m);
  if (props.snap && props.snap.c && Array.isArray(props.snap.c.members)) for (const m of props.snap.c.members) add(m);
  const root = map.get(gid);
  if (root) root.name = props.rootName || '主控';
  for (const [id, alias] of props.aliases || []) if (map.has(id)) map.get(id).name = alias;
  return [...map.values()];
}

function rootIdFor(props, gid) {
  if (props.rootId != null && props.rootId !== '') return String(props.rootId);
  return gid;
}

function effectiveBlind(props) {
  if (props && props.blind !== undefined) return props.blind === true;
  return !!(props && props.snap && props.snap.t && props.snap.t.professional && props.snap.t.professional.blind);
}

// 真实 Thread 的群服务能力：snap.c.inboxVersion 缺失时与基线一致，只允许单人 @，避免唤醒全员。
function serviceAllowsGroupSend(props) {
  if (props && props.snap && props.snap.c && props.snap.c.inboxVersion === undefined) return false;
  return true;
}

// 可信接收人：只承认显式给出的 recipients（权威）或当前群名册里带 sid 的成员；
// 显式标明异群、trusted:false/reachable:false 或盲审隔离下非主控的人一律排除。
function trustedRecipients(props, gid, members) {
  const source = Array.isArray(props.recipients) ? props.recipients : members;
  const rootId = rootIdFor(props, gid);
  const blind = effectiveBlind(props);
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(source) ? source : []) {
    if (raw == null) continue;
    const sid = sidOf(raw);
    if (!sid || seen.has(sid)) continue;
    if (raw && typeof raw === 'object') {
      const group = explicitGroup(raw);
      if (group !== null && group !== gid) continue;
      if (raw.trusted === false || raw.reachable === false) continue;
    }
    if (blind && sid !== rootId) continue;
    seen.add(sid);
    out.push({ id: sid, name: memberName(raw, sid) });
  }
  return out;
}

function buildProjectInput(props, gid, members) {
  const t = (props.snap && props.snap.t) || {};
  const c = (props.snap && props.snap.c) || {};
  const list = (v) => (Array.isArray(v) ? v : []);
  return {
    groupId: gid,
    members,
    tasks: props.tasks !== undefined ? props.tasks : [...list(t.tasks), ...list(c.tasks)],
    files: props.files !== undefined ? props.files : list(t.files),
    artifacts: props.artifacts !== undefined ? props.artifacts : list(t.artifacts),
    chat: props.chat !== undefined ? props.chat : list(c.chat),
    messages: props.messages !== undefined ? props.messages : list(t.messages),
  };
}

function errorMessage(value, fallback) {
  if (value && typeof value === 'object' && typeof value.message === 'string' && value.message) return value.message;
  if (typeof value === 'string' && value) return value;
  if (value && typeof value === 'object' && typeof value.error === 'string' && value.error) return value.error;
  return fallback;
}

export function createChatBridge({ React, composer, messageModel, chatList } = {}) {
  if (!React || typeof React.createElement !== 'function') throw new TypeError('createChatBridge 需要注入 React');
  if (!React.useRef || !React.useState || !React.useEffect) throw new TypeError('createChatBridge 需要 React hooks');
  if (!composer || typeof composer.createComposer !== 'function') throw new TypeError('createChatBridge 需要注入 composer 模块');
  if (!messageModel || typeof messageModel.projectMessages !== 'function') throw new TypeError('createChatBridge 需要注入 messageModel 模块');
  const makeChatList = chatList && (typeof chatList.createChatList === 'function' ? chatList.createChatList : chatList.default);
  if (typeof makeChatList !== 'function') throw new TypeError('createChatBridge 需要注入 chatList 模块');
  const h = React.createElement;
  const ChatList = makeChatList(React);

  function ChatBridge(props) {
    const p = props && typeof props === 'object' ? props : {};
    const gid = p.groupId == null ? '' : String(p.groupId);

    const controlRef = React.useRef(null);
    if (!controlRef.current) controlRef.current = { mounted: true, groupId: gid, epoch: 0, sendSeq: 0, locateSeq: 0 };
    if (controlRef.current.groupId !== gid) {
      controlRef.current.groupId = gid;
      controlRef.current.epoch += 1;
      controlRef.current.sendSeq += 1;
      controlRef.current.locateSeq += 1;
    }
    const epoch = controlRef.current.epoch;

    const liveRef = React.useRef(null);
    const compRef = React.useRef(null);
    const [, force] = React.useState(0);
    const [notice, setNotice] = React.useState(null);
    const scrollRef = React.useRef(null);
    const [followState, setFollowState] = React.useState({ groupId: gid, epoch, follow: true });
    const seenRef = React.useRef({ groupId: gid, epoch, ids: null });

    const members = buildMembers(p, gid);
    const trusted = trustedRecipients(p, gid, members);
    const input = buildProjectInput(p, gid, members);
    const projected = messageModel.projectMessages(input, { groupId: gid });
    const messages = Array.isArray(projected && projected.messages) ? projected.messages : [];
    liveRef.current = { ...p, groupId: gid, epoch, members, trusted };

    function trustedForGroup(targetGid) {
      const live = liveRef.current || {};
      const target = targetGid == null ? '' : String(targetGid);
      const groupMembers = buildMembers(live, target);
      return trustedRecipients(live, target, groupMembers);
    }

    function dispatchSend(payload) {
      const live = liveRef.current || {};
      const onSend = live.onSend;
      if (typeof onSend !== 'function') return Promise.resolve({ ok: false, error: '宿主未接入发送接口，草稿已保留' });
      const pgid = payload && payload.groupId != null ? String(payload.groupId) : '';
      const allowed = trustedForGroup(pgid);
      if (!allowed.length) return Promise.resolve({ ok: false, error: '当前群没有可信接收人，已拒绝发送' });
      const byId = new Map(allowed.map((r) => [String(r.id), r]));
      const mentions = payload && Array.isArray(payload.mentions) ? payload.mentions : [];
      const bad = mentions.find((m) => !m || m.id == null || !byId.has(String(m.id)));
      if (bad) return Promise.resolve({ ok: false, error: '所选 @ 成员不在当前群可信接收人中，已拒绝发送' });
      const maxRecipients = Number.isFinite(live.maxRecipients) && live.maxRecipients > 0 ? Number(live.maxRecipients) : 8;
      if (mentions.length > maxRecipients) return Promise.resolve({ ok: false, error: '一次最多点名 ' + maxRecipients + ' 位' });
      let to;
      let targets;
      const serviceGroupSend = serviceAllowsGroupSend(live);
      const allowBroadcast = live.allowBroadcast !== undefined ? live.allowBroadcast !== false : serviceGroupSend;
      const allowMultiple = live.allowMultiple !== undefined ? live.allowMultiple !== false : serviceGroupSend;
      if (mentions.length === 0) {
        if (!allowBroadcast) return Promise.resolve({ ok: false, error: '当前服务仅支持单人 @，群发暂未启用' });
        to = 'all';
        targets = undefined;
      } else if (mentions.length === 1) {
        to = String(mentions[0].id);
        targets = undefined;
      } else {
        if (!allowMultiple) return Promise.resolve({ ok: false, error: '当前服务仅支持单人 @，群发暂未启用' });
        to = 'all';
        targets = mentions.map((m) => String(m.id));
      }
      const dispatch = {
        groupId: pgid,
        text: payload.text,
        mentions: mentions.map((m) => ({ id: String(m.id), name: m.name })),
        quote: payload.quote ? { ...payload.quote } : null,
        clientId: payload.clientId,
        to,
        targets,
      };
      let out;
      try {
        out = onSend(dispatch, {
          groupId: pgid,
          trusted: allowed.map((r) => ({ ...r })),
          mentions: mentions.map((m) => ({ id: String(m.id), name: m.name })),
          quote: payload.quote ? { ...payload.quote } : null,
        });
      } catch (err) {
        return Promise.resolve({ ok: false, error: errorMessage(err, '发送失败，草稿已保留') });
      }
      return Promise.resolve(out);
    }

    if (!compRef.current) {
      const makeId = typeof p.makeId === 'function' ? () => (typeof liveRef.current.makeId === 'function' ? liveRef.current.makeId() : undefined) : undefined;
      const options = {
        groupId: gid,
        resolveMembers: (targetGid) => trustedForGroup(targetGid),
      };
      if (typeof p.onSend === 'function') options.host = { send: (payload) => dispatchSend(payload) };
      if (makeId) options.makeId = makeId;
      compRef.current = composer.createComposer(options);
    }
    const comp = compRef.current;

    const seen = seenRef.current;
    if (seen.groupId !== gid || seen.epoch !== epoch || !seen.ids) {
      seenRef.current = { groupId: gid, epoch, ids: new Set(messages.map((m) => m.id)) };
    }
    const follow = followState.groupId === gid && followState.epoch === epoch ? followState.follow : true;
    const newMessages = messages.filter((m) => !seenRef.current.ids.has(m.id));
    const newCount = follow ? 0 : newMessages.length;
    const scrollKey = messages.length + '|' + (messages.length ? String(messages[messages.length - 1].id) : '');
    const localNotice = notice && notice.groupId === gid && notice.epoch === epoch ? notice : null;
    const activeView = comp.getState();
    const activeGid = activeView.groupId == null ? '' : String(activeView.groupId);
    const state = comp.getState(gid);
    const pickerOpen = activeGid === gid && state.picker && state.picker.open && Array.isArray(state.picker.candidates) && state.picker.candidates.length > 0;

    function renderLive() {
      const c = controlRef.current;
      return !!(c && c.mounted && c.groupId === gid && c.epoch === epoch);
    }

    function ensureActive() {
      const cur = comp.getState();
      const current = cur.groupId == null ? '' : String(cur.groupId);
      if (current !== gid) comp.setGroup(gid);
      return comp;
    }

    function tell(kind, text) {
      if (!renderLive()) return;
      setNotice({ groupId: gid, epoch, kind, text });
    }

    function setFollow(next) {
      if (!renderLive()) return;
      setFollowState({ groupId: gid, epoch, follow: !!next });
    }

    function handleScroll(e) {
      if (!renderLive()) return;
      const el = (e && e.currentTarget) || scrollRef.current;
      if (!el) return;
      const sh = Number(el.scrollHeight) || 0;
      const st = Number(el.scrollTop) || 0;
      const ch = Number(el.clientHeight) || 0;
      const atBottom = sh - st - ch < 65;
      if (atBottom && !follow) setFollow(true);
      else if (!atBottom && follow) setFollow(false);
    }

    function jumpLatest() {
      if (!renderLive()) return;
      setFollowState({ groupId: gid, epoch, follow: true });
      const el = scrollRef.current;
      if (el) el.scrollTop = Number.isFinite(el.scrollHeight) ? el.scrollHeight : 0;
      if (typeof liveRef.current.onJumpLatest === 'function') {
        try { liveRef.current.onJumpLatest({ groupId: gid, count: newMessages.length }); } catch { /* 外部回调异常不影响本桥滚动 */ }
      }
    }

    function onQuoteMessage(messageId) {
      if (!renderLive()) return;
      const msg = messages.find((m) => String(m.id) === String(messageId));
      if (!msg) { tell('error', '未找到原消息，无法引用'); return; }
      const author = msg.author && msg.author.name ? String(msg.author.name) : null;
      ensureActive().setQuote({ id: msg.id, text: msg.text == null ? '' : String(msg.text), author });
      tell('info', '已引用 ' + (author || '成员') + ' 的消息；点击“取消引用”可撤销');
    }

    function cancelQuote() {
      if (!renderLive()) return;
      ensureActive().clearQuote();
      tell('info', '已取消引用');
    }

    function selectCandidate(candidate) {
      if (!renderLive()) return;
      ensureActive().selectMention(candidate);
    }

    function insertAt() {
      if (!renderLive()) return;
      if (!trusted.length) { tell('error', '当前群没有可信接收人，无法点名'); return; }
      const c = ensureActive();
      const cur = c.getState(gid);
      const prefix = cur.draft && !/\s$/.test(cur.draft) ? ' ' : '';
      c.change(cur.draft + prefix + '@');
      const after = c.getState(gid);
      if (!after.picker.open) {
        c.change(cur.draft);
        tell('error', '无法打开 @ 候选，请检查可信成员名单');
      }
    }

    function insertMentionMember(sid, name) {
      if (!renderLive()) return;
      const target = trusted.find((r) => String(r.id) === String(sid));
      if (!target) { tell('error', '该成员不在当前群可信名单，无法点名'); return; }
      const c = ensureActive();
      const cur = c.getState(gid);
      const oldDraft = cur.draft;
      const prefix = oldDraft && !/\s$/.test(oldDraft) ? ' ' : '';
      c.change(oldDraft + prefix + '@' + target.name);
      const st = c.getState(gid);
      const cand = st.picker.open ? st.picker.candidates.find((x) => String(x.id) === String(sid)) : null;
      if (!cand) {
        c.change(oldDraft);
        tell('error', '无法唯一定位该成员，请手动输入 @ 并从候选列表选择');
        return;
      }
      c.selectMention(cand);
      const fn = liveRef.current && liveRef.current.onMention;
      if (typeof fn === 'function') {
        try { fn(sid, name == null ? target.name : name, { groupId: gid }); } catch { /* 外部回调失败不回滚点名 */ }
      }
    }

    function onLocateMessage(quoteId) {
      if (!renderLive()) return;
      const fn = liveRef.current && liveRef.current.onLocate;
      if (typeof fn !== 'function') return;
      const target = messages.find((m) => String(m.id) === String(quoteId)) || null;
      const myLocate = ++controlRef.current.locateSeq;
      const req = { groupId: gid, epoch, locateSeq: myLocate };
      const stillLive = () => {
        const c = controlRef.current;
        return !!(c && c.mounted && c.groupId === req.groupId && c.epoch === req.epoch && c.locateSeq === req.locateSeq);
      };
      let out;
      try {
        out = fn(quoteId, { groupId: gid, message: target });
      } catch (err) {
        if (stillLive()) tell('error', '定位失败：' + errorMessage(err, '未找到原消息'));
        return;
      }
      const applyOutcome = (value) => {
        if (!stillLive()) return;
        if (value === false || (value && typeof value === 'object' && value.ok === false)) {
          tell('error', '定位失败：' + errorMessage(value, '未找到原消息'));
        } else {
          tell('ok', '已请求定位原消息：' + String(quoteId));
        }
      };
      if (out && typeof out.then === 'function') {
        out.then(applyOutcome, (err) => { if (stillLive()) tell('error', '定位失败：' + errorMessage(err, '未找到原消息')); });
      } else {
        applyOutcome(out);
      }
    }

    function callHost(name, args) {
      if (!renderLive()) return undefined;
      const fn = liveRef.current && liveRef.current[name];
      if (typeof fn !== 'function') return undefined;
      return fn(...args);
    }

    async function doSend() {
      if (!renderLive()) return;
      const c = ensureActive();
      const cur = c.getState(gid);
      if (cur.sending || !cur.draft.trim()) return;
      const mySend = ++controlRef.current.sendSeq;
      const req = { groupId: gid, epoch, sendSeq: mySend };
      const stillLive = () => {
        const ctl = controlRef.current;
        return !!(ctl && ctl.mounted && ctl.groupId === req.groupId && ctl.epoch === req.epoch && ctl.sendSeq === req.sendSeq);
      };
      tell('sending', '正在提交…');
      let result;
      try {
        result = await c.send();
      } catch (err) {
        result = { ok: false, error: errorMessage(err, '发送失败，草稿已保留') };
      }
      if (!stillLive()) return;
      if (result && result.ok === true) {
        if (result.stale) tell('warn', '已提交较早的版本；当前草稿保留，新修改尚未发送');
        else tell('ok', '已提交 · 投递状态以群记录为准，不代表已送达或已读');
      } else {
        tell('error', (result && result.error) || '发送失败，草稿已保留');
      }
    }

    function handleKeyDown(e) {
      if (!e || !renderLive()) return;
      const c = ensureActive();
      const native = e.nativeEvent || e;
      const composing = native.isComposing === true || e.isComposing === true || e.keyCode === 229 || native.keyCode === 229;
      if (composing) return;
      if (e.key === 'Enter' && !e.shiftKey) {
        const cur = c.getState(gid);
        if (cur.picker.open && cur.picker.candidates.length) {
          const res = c.keyDown(e);
          if (res && res.handled && typeof e.preventDefault === 'function') e.preventDefault();
          return;
        }
        if (typeof e.preventDefault === 'function') e.preventDefault();
        doSend();
        return;
      }
      if (e.key === 'Escape') {
        const cur = c.getState(gid);
        if (!cur.picker.open && cur.quote) {
          if (typeof e.preventDefault === 'function') e.preventDefault();
          c.clearQuote();
          tell('info', '已取消引用');
          return;
        }
      }
      const res = c.keyDown(e);
      if (res && res.handled && typeof e.preventDefault === 'function') e.preventDefault();
    }

    React.useEffect(() => {
      const c = controlRef.current;
      const unsub = comp.subscribe(() => { if (c.mounted) force((n) => n + 1); });
      return () => {
        c.mounted = false;
        c.epoch += 1;
        c.sendSeq += 1;
        c.locateSeq += 1;
        if (typeof unsub === 'function') unsub();
      };
    }, []);

    React.useEffect(() => {
      comp.setGroup(gid);
      setNotice((old) => (old && old.groupId === gid && old.epoch === epoch ? old : null));
    }, [gid, epoch]);

    React.useEffect(() => {
      const cur = seenRef.current;
      if (cur.groupId !== gid || cur.epoch !== epoch || !follow) return;
      cur.ids = new Set(messages.map((m) => m.id));
      const el = scrollRef.current;
      if (el) el.scrollTop = Number.isFinite(el.scrollHeight) ? el.scrollHeight : 0;
    }, [gid, epoch, follow, scrollKey]);

    const onProfile = typeof p.onProfile === 'function' ? (sid, name) => callHost('onProfile', [sid, name]) : undefined;
    const onContextAction = typeof p.onContextAction === 'function' ? (messageId) => callHost('onContextAction', [messageId]) : undefined;
    const onLocate = typeof p.onLocate === 'function' ? onLocateMessage : undefined;
    const blind = effectiveBlind(p);
    const hint = !state.canSend
      ? '发送接口未接入，发送已禁用'
      : '可信接收人 ' + trusted.length + ' 位' + (blind ? ' · 盲审隔离仅主控' : '');

    const children = [
      h('style', { key: 'style' }, BRIDGE_CSS),
      h('div', {
        key: 'scroll',
        className: 'wgb-scroll',
        'data-chat-scroll': 'true',
        ref: scrollRef,
        onScroll: handleScroll,
      }, h(ChatList, {
        groupId: gid,
        hideGroupId: true,
        cards: p.cards,
        updates: p.updates?.(insertMentionMember),
        title: (p.groupTitle != null && String(p.groupTitle).trim()) ? String(p.groupTitle).trim() : (p.g && p.g.title ? String(p.g.title) : '会议室'),
        messages,
        newCount,
        follow,
        mergeWindowMs: p.mergeWindowMs,
        onProfile,
        onMention: insertMentionMember,
        onQuote: onQuoteMessage,
        onContextAction,
        onLocate,
        onJumpLatest: jumpLatest,
      })),
      h('div', { key: 'composer', className: 'wgb-composer', 'data-composer': 'true' },
        h('div', { key: 'status', className: 'wgb-status' },
          ...(localNotice ? [h('div', {
            key: 'notice',
            className: 'wgb-notice',
            role: localNotice.kind === 'error' ? 'alert' : 'status',
            'data-bridge-notice': localNotice.kind,
          }, localNotice.text)] : []),
          ...(state.error ? [h('div', { key: 'error', className: 'wgb-error', role: 'alert', 'data-composer-error': 'true' }, state.error)] : []),
          h('div', { key: 'hint', className: 'wgb-hint', 'data-send-disabled': state.canSend ? 'false' : 'true', 'data-trusted-recipients': String(trusted.length) }, hint),
        ),
        ...(state.quote ? [h('div', {
          key: 'quote',
          className: 'wgb-quote',
          'data-quote-banner': 'true',
          'data-quote-id': state.quote.id == null ? '' : String(state.quote.id),
        },
        h('span', { key: 'quote-text', className: 'wgb-quote-text' }, '引用' + (state.quote.author ? ' ' + state.quote.author : '') + '：' + (state.quote.text || state.quote.id || '')),
        h('button', { key: 'cancel-quote', type: 'button', 'data-action': 'cancel-quote', 'aria-label': '取消引用', onClick: cancelQuote }, '取消引用'))] : []),
        ...(pickerOpen ? [h('ul', { key: 'picker', className: 'wgb-picker', role: 'listbox', 'data-mention-picker': 'true', 'aria-label': '成员候选' },
          ...state.picker.candidates.map((c, i) => h('li', {
            key: String(c.id) + ':' + i,
            role: 'option',
            'aria-selected': i === state.picker.index ? 'true' : 'false',
            'data-candidate-id': String(c.id),
          }, h('button', {
            type: 'button',
            className: 'wgb-candidate',
            'data-mention-candidate': String(c.id),
            disabled: state.sending,
            onClick: () => selectCandidate(c),
          }, c.name + ' · ' + String(c.id))))) ] : []),
        h('div', { key: 'bar', className: 'wgb-bar' },
          h('button', { key: 'at', type: 'button', 'data-action': 'mention', 'aria-label': '插入 @ 点名', title: '插入 @ 点名', disabled: state.sending, onClick: insertAt }, '@'),
          h('textarea', {
            key: 'input',
            className: 'wgb-input',
            'data-composer-input': 'true',
            rows: 2,
            maxLength: 300,
            placeholder: '消息，@ 点名',
            'aria-label': '消息输入',
            disabled: state.sending,
            value: state.draft,
            onChange: (e) => {
              if (!renderLive()) return;
              const value = e && e.target ? e.target.value : '';
              const sel = e && e.target && Number.isInteger(e.target.selectionStart) ? e.target.selectionStart : undefined;
              ensureActive().change(value, sel);
            },
            onCompositionStart: () => { if (renderLive()) ensureActive().compositionStart(); },
            onCompositionEnd: () => { if (renderLive()) ensureActive().compositionEnd(); },
            onKeyDown: handleKeyDown,
          }),
          h('button', {
            key: 'send',
            type: 'button',
            'data-action': 'send',
            disabled: state.sending || !state.canSend || !state.draft.trim(),
            onClick: () => { doSend(); },
          }, state.sending ? '发送中…' : '发送'))),
    ];

    return h('section', { className: 'wgb', 'data-chat-bridge': 'true', 'data-group-id': gid }, ...children);
  }

  ChatBridge.displayName = 'ChatBridge';
  return ChatBridge;
}

export default createChatBridge;
