// 工作群 B4 输入组件（独立可挂载，无宿主依赖）
// 覆盖交接书 86 行：@ 选人（稳定 ID）、多行自增高、Enter 发送、Shift+Enter 换行、分群草稿；
// 覆盖 90 行：跨群隔离草稿与引用、失败保留、切群后异步回执不得清错、宿主回调缺失禁发。
// 用法：createComposer(options) 拿到状态机；mountComposer(target, options) 直接挂到 DOM。

export const COMPOSER_VERSION = 1;

// send() 被拦下的原因（宿主缺失/空稿/并发/失败）
export const SEND_BLOCKED = Object.freeze({
  NO_HOST: 'no-host',
  EMPTY: 'empty',
  BUSY: 'busy',
  FAILED: 'failed',
});

const PICKER_MAX = 8;
const DEFAULT_MAX_HEIGHT = 160;
const DEFAULT_GROUP = '__default__';

// 群键：未指定群时落到默认槽，避免 null 与 '__default__' 混成两个草稿桶
function groupKey(groupId) {
  return groupId == null ? DEFAULT_GROUP : String(groupId);
}

function defaultId() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return 'c-' + Math.random().toString(36).slice(2, 10);
}

// 自增高：先归零再量自然高度，超过上限改为滚动。
export function autoGrow(el, options = {}) {
  const max = Number.isFinite(options.maxHeight) ? options.maxHeight : DEFAULT_MAX_HEIGHT;
  if (!el) return 0;
  el.style.height = 'auto';
  const natural = Number(el.scrollHeight) || 0;
  const height = Math.min(natural, max);
  el.style.height = height + 'px';
  el.style.overflowY = natural > max ? 'auto' : 'hidden';
  return height;
}

function normalizeMembers(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const m of list) {
    if (m == null) continue;
    if (typeof m === 'string') { out.push({ id: m, name: m }); continue; }
    const id = m.id ?? m.sid ?? m.employeeId ?? m.key;
    if (id == null || id === '') continue;
    out.push({ id: String(id), name: String(m.name ?? m.displayName ?? m.title ?? id) });
  }
  return out;
}

// 边界判定：字/数字/下划线算「词内」，其余（空白、标点）算边界。
// @ 前是行首或边界、名字后是边界或结尾，才算一个点名片段：
// '@阿程，' 算，'@小李明' 不是 '@小李'，'mail@example.com' 整段不算。
const WORD_CHAR = /[\p{L}\p{N}_]/u;
function isWordChar(ch) {
  return ch != null && WORD_CHAR.test(ch);
}
function mentionStartOk(text, at) {
  return at === 0 || !isWordChar(text[at - 1]);
}
function mentionEndOk(text, end) {
  return end >= text.length || !isWordChar(text[end]);
}

// 文本里某个名字的全部合法 @ 出现位置（按位置升序）
function occurrences(text, name) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const at = text.indexOf('@', i);
    if (at < 0) break;
    i = at + 1;
    if (!mentionStartOk(text, at)) continue;
    const end = at + 1 + name.length;
    if (!text.startsWith(name, at + 1)) continue;
    if (!mentionEndOk(text, end)) continue;
    out.push(at);
  }
  return out;
}

// 同名成员多于一个时，文本本身分不出是谁：只能靠绑定位置，不许按列表顺序猜。
function duplicateName(members, name) {
  let n = 0;
  for (const m of members) if (m.name === name) n++;
  return n > 1;
}

// 相邻两版文本的公共前/后缀与长度差；s 保证不与前缀重叠。
function diffBounds(oldText, text) {
  const oldLen = oldText.length;
  const newLen = text.length;
  const max = Math.min(oldLen, newLen);
  let p = 0;
  while (p < max && oldText[p] === text[p]) p++;
  let s = 0;
  while (s < max - p && oldText[oldLen - 1 - s] === text[newLen - 1 - s]) s++;
  return { p, s, delta: newLen - oldLen };
}

// 把一条已绑定 @ 片段（'@name' 占 [start, start+1+nameLen)）按「未变前缀/未变后缀」映射到新文本。
// 片段完整落在前缀或后缀里→给出新起点；与编辑区重叠→返回 null（原位置已不可信）。
// 绝不按出现次数/序号把身份转给别处的同文。
function mapStart(oldText, text, start, nameLen) {
  if (oldText == null) return null;
  const end = start + 1 + nameLen;
  const { p, s, delta } = diffBounds(oldText, text);
  const oldLen = oldText.length;
  if (end <= p) return start;                    // 整段都在未变前缀里
  if (start >= oldLen - s) return start + delta; // 整段都在未变后缀里，跟着平移
  return null;                                   // 与编辑区重叠：原片段已不可靠
}

// 复核：新文本在 pos 处确实是合法的 @name（字符、前后边界都对）。
function isValidOccurrenceAt(text, name, pos) {
  if (pos < 0 || pos + 1 + name.length > text.length) return false;
  if (text[pos] !== '@') return false;
  if (!text.startsWith(name, pos + 1)) return false;
  if (!mentionStartOk(text, pos)) return false;
  if (!mentionEndOk(text, pos + 1 + name.length)) return false;
  return true;
}

// 重新对齐 @ 记录与文本位置：把每条记录的选中区间按「前后未变区间」映射到新文本，再复核完整边界。
// 映射落在编辑区或边界被破坏→判失效；同名多人时一处失效即整组清空（文本本身分不出是谁，等重选）。
function reconcile(text, records, members, oldText) {
  if (!records.length) return [];
  const byName = new Map();
  for (const rec of records) {
    if (!byName.has(rec.name)) byName.set(rec.name, []);
    byName.get(rec.name).push(rec);
  }
  const keep = new Set();
  for (const [name, recs] of byName) {
    const occ = occurrences(text, name);
    const dup = duplicateName(members, name);
    // 名字在新文里的出现次数少于旧文：无法证明哪一处仍对应原绑定，整组撤销，
    // 否则被删的绑定位置会把 ID 转交给后置、从未从 picker 选中的同文。
    if (oldText != null && occurrences(oldText, name).length > occ.length) continue;
    const mapped = [];
    let damaged = false;
    for (const rec of recs) {
      const pos = mapStart(oldText, text, rec.lastPos, name.length);
      if (pos == null || !isValidOccurrenceAt(text, name, pos)) { damaged = true; continue; }
      mapped.push({ rec, pos });
    }
    // 同名多人时文本本身分不出是谁：任一失效即整组清空，等用户重选
    if (dup && damaged) continue;
    // 同名多人映射到同一处也分不出是谁：整组清空
    if (dup) {
      const seen = new Set();
      let conflict = false;
      for (const m of mapped) {
        if (seen.has(m.pos)) { conflict = true; break; }
        seen.add(m.pos);
      }
      if (conflict) continue;
    }
    for (const m of mapped) { m.rec.lastPos = m.pos; keep.add(m.rec); }
  }
  return records.filter(r => keep.has(r)).sort((a, b) => a.lastPos - b.lastPos);
}

// 触发 @ 选人的片段：@ 前是行首或空白，@ 后还没有空白
function detectTrigger(text) {
  const at = text.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(text[at - 1])) return null;
  const rest = text.slice(at + 1);
  if (/\s/.test(rest)) return null;
  return { start: at, end: text.length, query: rest };
}

export function createComposer(options = {}) {
  const host = options.host || null;
  const resolveMembers = typeof options.resolveMembers === 'function' ? options.resolveMembers : () => [];
  const onChange = typeof options.onChange === 'function' ? options.onChange : null;
  const makeId = typeof options.makeId === 'function' ? options.makeId : defaultId;
  const listeners = new Set();

  const groups = new Map();
  let activeGroupId = options.groupId == null ? null : String(options.groupId);
  let composing = false;
  let caret = null;
  let picker = { open: false, query: '', candidates: [], index: 0, start: -1, end: -1 };

  function slot(id) {
    const key = groupKey(id);
    let g = groups.get(key);
    if (!g) {
      g = { groupId: id == null ? null : String(id), draft: '', mentions: [], quote: null, error: null, sending: false, rev: 0 };
      groups.set(key, g);
    }
    return g;
  }
  if (activeGroupId != null) slot(activeGroupId);
  else slot(null);

  function emit() {
    const state = getState();
    for (const fn of listeners) fn(state);
    if (onChange) onChange(state);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function canSend() {
    return !!host && typeof host.send === 'function';
  }

  // 输入版本号：草稿/引用/@ 记录任一变化就自增，旧回执据此判断自己是否过期
  function touch(g) {
    g.rev = (g.rev || 0) + 1;
  }

  function getState(groupId) {
    const key = groupKey(groupId === undefined ? activeGroupId : groupId);
    const g = slot(groupId === undefined ? activeGroupId : groupId);
    return {
      groupId: g.groupId,
      draft: g ? g.draft : '',
      mentions: g ? g.mentions.map(m => ({ id: m.id, name: m.name })) : [],
      quote: g ? (g.quote ? { ...g.quote } : null) : null,
      error: g ? g.error : null,
      sending: g ? g.sending : false,
      canSend: canSend(),
      picker: {
        open: picker.open,
        query: picker.query,
        index: picker.index,
        candidates: picker.candidates.map(c => ({ id: c.id, name: c.name })),
      },
    };
  }

  function setGroup(groupId) {
    activeGroupId = groupId == null ? null : String(groupId);
    if (activeGroupId != null) slot(activeGroupId);
    picker = { open: false, query: '', candidates: [], index: 0, start: -1, end: -1 };
    emit();
    return getState();
  }

  function setCaret(pos) {
    caret = Number.isInteger(pos) ? pos : null;
  }

  function refreshPicker(g) {
    const trig = detectTrigger(g.draft);
    if (!trig) {
      picker = { open: false, query: '', candidates: [], index: 0, start: -1, end: -1 };
      return;
    }
    const q = trig.query.toLowerCase();
    const hits = normalizeMembers(resolveMembers(g.groupId))
      .filter(m => !q || m.name.toLowerCase().includes(q))
      .slice(0, PICKER_MAX);
    picker = { open: hits.length > 0, query: trig.query, candidates: hits, index: 0, start: trig.start, end: trig.end };
  }

  function membersOf(g) {
    return normalizeMembers(resolveMembers(g.groupId));
  }

  function change(value, caretPos) {
    const g = slot(activeGroupId);
    const oldDraft = g.draft;
    g.draft = String(value == null ? '' : value);
    g.mentions = reconcile(g.draft, g.mentions, membersOf(g), oldDraft);
    touch(g);
    caret = Number.isInteger(caretPos) ? caretPos : null;
    if (composing) {
      picker = { open: false, query: '', candidates: [], index: 0, start: -1, end: -1 };
    } else {
      refreshPicker(g);
    }
    emit();
    return getState();
  }

  function insert(text) {
    const g = slot(activeGroupId);
    const oldDraft = g.draft;
    const at = caret == null ? g.draft.length : Math.max(0, Math.min(caret, g.draft.length));
    g.draft = g.draft.slice(0, at) + text + g.draft.slice(at);
    caret = at + text.length;
    g.mentions = reconcile(g.draft, g.mentions, membersOf(g), oldDraft);
    touch(g);
    refreshPicker(g);
    emit();
    return g.draft;
  }

  function movePicker(delta) {
    if (!picker.open || !picker.candidates.length) return null;
    const n = picker.candidates.length;
    picker.index = ((picker.index + delta) % n + n) % n;
    emit();
    return picker.candidates[picker.index];
  }

  function selectMention(candidate) {
    const g = slot(activeGroupId);
    if (!candidate || picker.start < 0) return null;
    const rec = { id: String(candidate.id), name: String(candidate.name), lastPos: picker.start };
    const rest = g.mentions.filter(m => m.id !== rec.id);
    const oldDraft = g.draft;
    g.draft = oldDraft.slice(0, picker.start) + '@' + rec.name + ' ' + oldDraft.slice(picker.end);
    caret = picker.start + rec.name.length + 2;
    // 已有记录按「旧稿→新稿」映射重对齐；新记录直接落在这次插入的 @ 位置（新稿坐标）并复核边界
    const mapped = reconcile(g.draft, rest, membersOf(g), oldDraft);
    if (isValidOccurrenceAt(g.draft, rec.name, rec.lastPos)) mapped.push(rec);
    g.mentions = mapped.sort((a, b) => a.lastPos - b.lastPos);
    touch(g);
    picker = { open: false, query: '', candidates: [], index: 0, start: -1, end: -1 };
    emit();
    return { id: rec.id, name: rec.name };
  }

  function compositionStart() {
    composing = true;
    emit();
  }

  function compositionEnd() {
    composing = false;
    emit();
  }

  async function send() {
    const g = slot(activeGroupId);
    if (!canSend()) {
      g.error = '宿主未接入发送接口，发送已禁用';
      emit();
      return { ok: false, reason: SEND_BLOCKED.NO_HOST, error: g.error };
    }
    if (g.sending) return { ok: false, reason: SEND_BLOCKED.BUSY };
    const text = g.draft.trim();
    if (!text) return { ok: false, reason: SEND_BLOCKED.EMPTY };
    const payload = {
      groupId: g.groupId,
      text,
      mentions: g.mentions.map(m => ({ id: m.id, name: m.name })),
      quote: g.quote ? { ...g.quote } : null,
      clientId: makeId(),
    };
    const revAtSend = g.rev || 0;
    g.sending = true;
    g.error = null;
    emit();
    try {
      const res = await host.send(payload);
      // 只有明确 {ok:true} 才算投递成功；undefined/null/false/{} 一律视为未确认
      if (!res || typeof res !== 'object' || res.ok !== true) {
        const why = (res && typeof res === 'object' && typeof res.error === 'string' && res.error)
          || '宿主未确认发送成功';
        throw new Error(why);
      }
      // 发送期间又改了草稿/引用/@：旧成功回执不得清掉新输入
      const stale = (g.rev || 0) !== revAtSend;
      if (!stale) {
        g.draft = '';
        g.mentions = [];
        g.quote = null;
        g.error = null;
      }
      return { ok: true, payload, result: res, stale };
    } catch (err) {
      g.error = err && err.message ? err.message : '发送失败，草稿已保留';
      return { ok: false, reason: SEND_BLOCKED.FAILED, error: g.error };
    } finally {
      g.sending = false;
      emit();
    }
  }

  function keyDown(event) {
    const ev = event || {};
    const native = ev.nativeEvent || ev;
    const isComposing = composing === true || native.isComposing === true
      || ev.keyCode === 229 || native.keyCode === 229;
    if (isComposing) return { handled: false, action: 'composing' };
    const key = ev.key;
    if (key === 'Escape' && picker.open) {
      picker = { open: false, query: '', candidates: [], index: 0, start: -1, end: -1 };
      emit();
      return { handled: true, action: 'dismiss' };
    }
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (picker.open) {
        movePicker(key === 'ArrowDown' ? 1 : -1);
        return { handled: true, action: 'move' };
      }
      return { handled: false, action: 'none' };
    }
    if (key === 'Enter') {
      if (ev.shiftKey) {
        insert('\n');
        return { handled: true, action: 'newline' };
      }
      if (picker.open && picker.candidates.length) {
        selectMention(picker.candidates[picker.index]);
        return { handled: true, action: 'mention' };
      }
      const result = send();
      return { handled: true, action: 'send', result };
    }
    if (key === 'Tab' && picker.open && picker.candidates.length) {
      selectMention(picker.candidates[picker.index]);
      return { handled: true, action: 'mention' };
    }
    return { handled: false, action: 'none' };
  }

  function setQuote(quote) {
    const g = slot(activeGroupId);
    g.quote = quote
      ? { id: quote.id == null ? null : String(quote.id), text: String(quote.text ?? ''), author: quote.author == null ? null : String(quote.author) }
      : null;
    touch(g);
    emit();
    return getState();
  }

  function clearQuote() {
    return setQuote(null);
  }

  return {
    version: COMPOSER_VERSION,
    subscribe,
    getState,
    setGroup,
    setCaret,
    change,
    insert,
    keyDown,
    send,
    setQuote,
    clearQuote,
    selectMention,
    movePicker,
    compositionStart,
    compositionEnd,
    canSend,
  };
}

// 挂到宿主 DOM：自带 textarea、@ 候选列表、错误位；返回句柄供宿主销毁。
export function mountComposer(target, options = {}) {
  const doc = options.document || (target && target.ownerDocument) || (typeof document !== 'undefined' ? document : null);
  if (!target || !doc) throw new Error('mountComposer 需要 DOM target');

  let render = () => {};
  let composer = options.composer;
  if (!composer) {
    composer = createComposer({
      ...options,
      onChange: (state) => {
        if (typeof options.onChange === 'function') options.onChange(state);
        render();
      },
    });
  }

  const root = doc.createElement('div');
  root.setAttribute('data-dsh-composer', '1');
  const ta = doc.createElement('textarea');
  ta.rows = options.rows || 2;
  ta.placeholder = options.placeholder || '消息，@ 点名';
  ta.setAttribute('aria-label', options.ariaLabel || '消息输入');
  const list = doc.createElement('ul');
  list.setAttribute('role', 'listbox');
  const err = doc.createElement('div');
  err.setAttribute('role', 'alert');
  root.appendChild(ta);
  root.appendChild(list);
  root.appendChild(err);
  target.appendChild(root);

  render = () => {
    const st = composer.getState();
    if (ta.value !== st.draft) ta.value = st.draft;
    list.textContent = '';
    st.picker.candidates.forEach((c, i) => {
      const li = doc.createElement('li');
      li.setAttribute('role', 'option');
      if (i === st.picker.index) li.setAttribute('aria-selected', 'true');
      li.textContent = c.name;
      li.addEventListener('mousedown', (e) => {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        composer.selectMention(c);
        render();
      });
      list.appendChild(li);
    });
    list.hidden = !st.picker.open;
    err.textContent = st.error || (st.canSend ? '' : '发送接口未接入，发送已禁用');
    root.setAttribute('data-send', st.canSend ? 'enabled' : 'disabled');
  };

  const unsub = composer.subscribe(() => render());

  const onInput = () => {
    composer.change(ta.value, ta.selectionStart);
    autoGrow(ta, options);
  };
  const onKeyDown = (e) => {
    const res = composer.keyDown(e);
    if (res && res.handled && typeof e.preventDefault === 'function') e.preventDefault();
    if (res && res.action === 'mention') {
      ta.value = composer.getState().draft;
      if (typeof ta.focus === 'function') ta.focus();
    }
    render();
  };
  ta.addEventListener('input', onInput);
  ta.addEventListener('keydown', onKeyDown);
  ta.addEventListener('compositionstart', () => composer.compositionStart());
  ta.addEventListener('compositionend', () => composer.compositionEnd());
  autoGrow(ta, options);
  render();

  return {
    composer,
    root,
    element: ta,
    refresh: render,
    destroy() {
      unsub();
      ta.removeEventListener('input', onInput);
      ta.removeEventListener('keydown', onKeyDown);
      if (typeof root.remove === 'function') root.remove();
    },
  };
}

if (typeof window !== 'undefined') {
  window.DshWorkgroupComposer = Object.freeze({ createComposer, mountComposer, autoGrow, SEND_BLOCKED, COMPOSER_VERSION });
}

export default createComposer;
