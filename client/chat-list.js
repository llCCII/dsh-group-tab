// 工作群 B4 群聊消息列表组件（独立可挂载，纯 ESM 零依赖，React 由调用方注入）
// 覆盖交接书 86 行：群聊消息列表（引用可预览/回原文、成员发言/系统消息区分）；
// 覆盖 90 行：跨群隔离消息，事件乱序与重复有处理。
// 交互契约（T266）：左键头像/名字或 Enter = 看资料；右键头像或键盘 @ = 点名；
// 两者各自按稳定 sid 独立判可用，缺 sid 即禁用；引用块点击不冒泡触发外层引用。
// 复用 message-model.js projectMessages().messages 作为 props.messages 传入，
// 本组件不另造原始消息或身份，只读投影行；缺失宿主回调即禁用，绝不假装成功。

export const CHAT_LIST_VERSION = 1;

// 机械日志类消息折叠展示（心跳/简报/自动进展属机械噪声，非成员对话）
const MECHANICAL_KINDS = new Set(['agent', 'activity', 'progress']);
export function foldMessage(m, mode, cards) {
  if (mode === '详细' || !MECHANICAL_KINDS.has(m.kind)) return false;
  if (m.targets?.length || m.to || m.quote || cards?.has(m.id) || /失败|异常|阻塞|卡住|待确认|请确认|决策|决议|结论|交付|验收|完成|打回|暂停|错误|中断|超时|审批|error|failed/i.test([m.status,m.text].join(' '))) return false;
  return mode === '精简' || m.kind === 'activity';
}
// 显式群号字段名（与 message-model 保持一致）
const GROUP_KEYS = ['groupId', 'root', 'gid', 'roomId', 'group'];
const TARGET_KEYS = ['toGroup', 'targetGroup', 'targetGroupId'];
// 连续头像时间合并窗口：同作者相邻消息间隔在此内合并头像/时间，超出视为新段
const DEFAULT_MERGE_MS = 5 * 60 * 1000;

function text(v) {
  if (typeof v === 'string') return v;
  if (v == null) return '';
  return String(v);
}
function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
  return null;
}
function groupOf(o) {
  if (!o || typeof o !== 'object') return null;
  for (const k of GROUP_KEYS) if (o[k] != null) return text(o[k]);
  return null;
}
// 显式异群（带群号且≠目标群，或目标群字段指向他群）才剔除，无群号不猜（投影已隔离）
function isExplicitForeign(o, groupId) {
  if (!groupId) return false;
  const g = groupOf(o);
  if (g != null && g !== groupId) return true;
  for (const k of TARGET_KEYS) {
    if (o[k] == null) continue;
    const t = text(o[k]);
    if (t !== groupId && t !== 'all' && t !== 'root') return true;
  }
  return false;
}
function sameAuthor(a, b) {
  const as = a && a.sid ? text(a.sid) : null;
  const bs = b && b.sid ? text(b.sid) : null;
  if (as && bs) return as === bs;
  const an = a && a.name ? text(a.name) : '';
  const bn = b && b.name ? text(b.name) : '';
  return an !== '' && an === bn;
}
function withinWindow(prevAt, at, ms) {
  if (prevAt == null || at == null) return false; // 时间缺失无从判断相邻，不合并
  return at - prevAt <= ms && at - prevAt >= 0;
}
function fmtTime(at) {
  const n = num(at);
  if (n == null) return '时间未知';
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return '时间未知';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return hh + ':' + mm;
}
function authorName(a) {
  if (!a || typeof a !== 'object') return '未知成员';
  if (a.name) return text(a.name);
  if (a.sid) return '成员 ' + text(a.sid).slice(-4);
  return '未知成员';
}

const CHAT_CSS = `
.wgcl{display:flex;flex-direction:column;max-width:420px;font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1d1d1f;background:#f7f7f8;border:1px solid #e3e3e6;border-radius:12px;overflow:hidden}
.wgcl-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;background:#fff;border-bottom:1px solid #ececef}
.wgcl-title{font-weight:600}
.wgcl-count{color:#8a8a90;font-size:12px}
.wgcl-list{list-style:none;margin:0;padding:8px 10px;display:flex;flex-direction:column;gap:8px;max-height:420px;overflow:auto}
.wgcl-group{display:flex;gap:8px;align-items:flex-start}
.wgcl-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.wgcl-meta{display:flex;gap:8px;align-items:baseline;color:#8a8a90;font-size:12px}
.wgcl-name{color:#4a4a52;font-weight:600}
.wgcl-name[data-profile="enabled"]{cursor:pointer}
.wgcl-avatar{width:30px;height:30px;flex:0 0 30px;border-radius:50%;border:none;background:#d7dbe6;color:#2a2f45;font-weight:600;cursor:pointer}
.wgcl-avatar[data-profile="disabled"][data-mention="disabled"]{cursor:not-allowed;opacity:.55}
.wgcl-bubble{position:relative;background:#fff;border:1px solid #e6e6ea;border-radius:10px;padding:6px 10px;cursor:default;outline:none}
.wgcl-bubble:focus-visible{box-shadow:0 0 0 2px #4a86ff}
.wgcl-quote{margin-bottom:4px;padding:4px 8px;border-left:3px solid #b9c0d4;background:#f2f3f7;border-radius:6px;color:#585862;font-size:12px;cursor:pointer}
.wgcl-quote[data-locate="disabled"]{cursor:default}
.wgcl-quote[data-quote-state="missing"]{border-left-color:#d98b2b;background:#fff4e6;color:#a15c00}
.wgcl-quote-mark{margin-right:4px;color:#8a8a90}
.wgcl-anomaly{display:inline-block;margin-top:3px;margin-right:4px;padding:0 6px;border-radius:8px;background:#ffe8e6;color:#b3261e;font-size:12px}
.wgcl-system{justify-content:center;text-align:center}
.wgcl-system-text{display:inline-block;padding:2px 10px;border-radius:10px;background:#ececf0;color:#7a7a82;font-size:12px}
.wgcl-mech-fold{border:1px dashed #d5d5db;border-radius:8px;padding:4px 8px;background:#fafafb}
.wgcl-mech-summary{cursor:pointer;color:#8a8a90;font-size:12px}
.wgcl-mech-list{margin:4px 0 0;padding-left:16px;color:#6f6f77;font-size:12px}
.wgcl-mech-row{margin:1px 0}
.wgcl-new{align-self:center;margin:6px;padding:4px 12px;border-radius:16px;border:none;background:#4a86ff;color:#fff;cursor:pointer}
.wgcl-new[disabled]{background:#c3c8dc;cursor:not-allowed}
@media (prefers-color-scheme: dark){
.wgcl{color:#e6e6ea;background:#1c1c1f;border-color:#33333a}
.wgcl-head{background:#232327;border-bottom-color:#33333a}
.wgcl-bubble{background:#2a2a30;border-color:#3a3a42}
.wgcl-meta,.wgcl-count,.wgcl-mech-summary{color:#9a9aa2}
.wgcl-name{color:#cfcfd6}
.wgcl-avatar{background:#3a3f55;color:#dfe3f5}
.wgcl-quote{background:#30303a;color:#a9a9b2}
.wgcl-system-text{background:#2e2e36;color:#9a9aa2}
}
`;

/**
 * createChatList(React) -> 组件
 * props: { groupId, messages, newCount, follow, mergeWindowMs,
 *          onProfile(sid, name),   // 左键头像/名字、Enter：看资料
 *          onMention(sid),         // 右键头像、键盘 @：点名
 *          onQuote(messageId),     // 双击气泡：引用该消息
 *          onContextAction(messageId), // 右键气泡/ContextMenu/Shift+F10：菜单
 *          onLocate(quoteId),      // 点击引用块：定位原文
 *          onJumpLatest() }
 * messages 必须是 message-model.js projectMessages().messages 的投影行，本组件只读不造。
 */
export default function createChatList(React) {
  if (!React || typeof React.createElement !== 'function') {
    throw new TypeError('createChatList 需要 React（含 React.createElement）');
  }
  const h = React.createElement;

  // 分段：系统消息居中独立；机械日志折叠；连续同作者（窗口内）合并头像/时间
  function buildBlocks(messages, mergeMs, mode, cards) {
    const blocks = [];
    let reg = null; // {author, at, lastAt, list}
    let mech = null; // {list}
    const flushReg = () => {
      if (reg) { blocks.push({ type: 'regular', author: reg.author, at: reg.at, list: reg.list }); reg = null; }
    };
    const flushMech = () => {
      if (mech) { blocks.push({ type: 'mechanical', list: mech.list }); mech = null; }
    };
    for (const m of messages) {
      if (m.system) { flushReg(); flushMech(); blocks.push({ type: 'system', msg: m }); continue; }
      if (foldMessage(m,mode,cards)) {
        flushReg();
        if (!mech) mech = { list: [] };
        mech.list.push(m);
        continue;
      }
      flushMech();
      const a = m.author || {};
      const at = num(m.at);
      if (reg && sameAuthor(reg.author, a) && withinWindow(reg.lastAt, at, mergeMs)) {
        reg.list.push(m);
        if (at != null) reg.lastAt = at;
      } else {
        flushReg();
        reg = { author: a, at, lastAt: at, list: [m] };
      }
    }
    flushReg();
    flushMech();
    return blocks;
  }

  return function ChatList(props) {
    const p = props && typeof props === 'object' ? props : {};
    const groupId = p.groupId == null ? '' : text(p.groupId);
    const mergeMs = num(p.mergeWindowMs) ?? DEFAULT_MERGE_MS;
    const all = Array.isArray(p.messages) ? p.messages : [];
    // 投影已按群隔离，这里只做显式异群的防御性二次剔除；无群号不猜
    const messages = all.filter((m) => m && typeof m === 'object' && !isExplicitForeign(m, groupId));

    // 宿主回调：缺失即禁用对应交互，绝不假装成功
    const onProfile = typeof p.onProfile === 'function' ? p.onProfile : null;
    const onMention = typeof p.onMention === 'function' ? p.onMention : null;
    const onQuote = typeof p.onQuote === 'function' ? p.onQuote : null;
    const onContextAction = typeof p.onContextAction === 'function' ? p.onContextAction : null;
    const onLocate = typeof p.onLocate === 'function' ? p.onLocate : null;
    const onJumpLatest = typeof p.onJumpLatest === 'function' ? p.onJumpLatest : null;

    function stopEvent(e) {
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
    }
    function preventEvent(e) {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
    }

    // 气泡键盘等效（与鼠标语义一一对应）：Enter=看资料，ContextMenu/Shift+F10=菜单，@/m=点名
    function makeKeyHandler(m) {
      return function (e) {
        if (!e) return;
        const sid = m && m.author && m.author.sid ? text(m.author.sid) : '';
        const k = e.key;
        if (k === 'Enter') {
          if (onProfile && sid) { preventEvent(e); stopEvent(e); return onProfile(sid, authorName(m.author)); }
          return; // 缺 sid 或缺回调：不冒充成功
        }
        if (k === 'ContextMenu' || (k === 'F10' && e.shiftKey)) {
          if (onContextAction) { preventEvent(e); stopEvent(e); return onContextAction(m.id); }
          return;
        }
        if (k === 'm' || k === '@') {
          if (onMention && sid) { preventEvent(e); stopEvent(e); return onMention(sid); }
        }
      };
    }

    // 引用块：点击定位原文；自身阻断冒泡，绝不触发外层气泡的引用
    function quoteEl(m) {
      const q = m.quote;
      if (!q) return null;
      const clickable = !!(onLocate && q.id && !q.missing);
      return h('div', {
        key: 'q',
        className: 'wgcl-quote',
        'data-quote-state': m.quoteState || 'none',
        'data-locate': clickable ? 'enabled' : 'disabled',
        role: clickable ? 'button' : undefined,
        tabIndex: clickable ? 0 : undefined,
        onClick: clickable ? (e) => { stopEvent(e); return onLocate(q.id); } : undefined,
        onDoubleClick: (e) => {
          preventEvent(e);
          stopEvent(e); // 引用块上双击也不得触发外层引用
          if (clickable) return onLocate(q.id);
        },
        onKeyDown: clickable ? (e) => {
          if (e && (e.key === 'Enter' || e.key === ' ')) {
            preventEvent(e); stopEvent(e);
            return onLocate(q.id);
          }
        } : undefined,
      },
        h('span', { key: 'mk', className: 'wgcl-quote-mark' }, '引用'),
        h('span', { key: 'tx', className: 'wgcl-quote-text' },
          q.missing
            ? ('原文不可见' + (q.id ? ' · ' + q.id : ''))
            : ((q.author ? q.author + '：' : '') + (q.text || ''))),
      );
    }

    function anomalyEls(m) {
      const out = [];
      if (m.status === 'undelivered' || m.status === 'partial') {
        out.push(h('span', { key: 'st', className: 'wgcl-anomaly', 'data-anomaly': 'status' }, m.statusLabel || m.status));
      }
      if (m.quote && m.quote.missing) {
        out.push(h('span', { key: 'q', className: 'wgcl-anomaly', 'data-anomaly': 'quote' }, '引用不可见'));
      }
      if (m.task && m.task.missing) {
        out.push(h('span', { key: 't', className: 'wgcl-anomaly', 'data-anomaly': 'task' }, '任务信息缺失'));
      }
      if (Array.isArray(m.artifacts) && m.artifacts.some((a) => a && a.missing)) {
        out.push(h('span', { key: 'a', className: 'wgcl-anomaly', 'data-anomaly': 'artifact' }, '附件缺失'));
      }
      return out;
    }

    function bubble(m) {
      return h('div', {
        key: m.id,
        className: 'wgcl-bubble' + (m.kind ? ' wgcl-kind-' + m.kind : ''),
        'data-message': m.id,
        tabIndex: 0,
        role: 'button',
        'data-quote': onQuote ? 'enabled' : 'disabled',
        'data-context': onContextAction ? 'enabled' : 'disabled',
        'aria-label': '消息 ' + m.id + (onQuote ? '（双击引用）' : ''),
        onDoubleClick: onQuote ? (e) => { stopEvent(e); return onQuote(m.id); } : undefined,
        onContextMenu: onContextAction ? (e) => { preventEvent(e); stopEvent(e); return onContextAction(m.id); } : undefined,
        onKeyDown: makeKeyHandler(m),
      },
        quoteEl(m),
        h('span', { key: 'tx', className: 'wgcl-text' }, m.text || ''),
        anomalyEls(m),
      );
    }

    // 头像：左键/Enter=看资料，右键/@=点名；各自按稳定 sid 独立判可用，缺 sid 全禁用
    function avatar(author) {
      const a = author && typeof author === 'object' ? author : {};
      const sid = a.sid ? text(a.sid) : '';
      const name = authorName(a);
      const canProfile = !!(onProfile && sid);
      const canMention = !!(onMention && sid);
      const initial = Array.from(name.trim())[0] || '?';
      const title = canProfile
        ? '查看 ' + name + ' 的资料'
        : canMention
          ? '右键或按 @ 提及 ' + name
          : (sid ? '资料/提及不可用（未接入宿主回调）' : '资料/提及不可用（缺少稳定成员标识）');
      return h('button', {
        key: 'av',
        type: 'button',
        className: 'wgcl-avatar',
        'data-tone': Array.from(sid || name).reduce((n,c)=>(n+c.codePointAt(0))%4,0),
        'data-profile': canProfile ? 'enabled' : 'disabled',
        'data-mention': canMention ? 'enabled' : 'disabled',
        'data-sid': sid,
        title,
        'aria-disabled': !(canProfile || canMention),
        disabled: !(canProfile || canMention),
        onClick: canProfile ? (e) => { stopEvent(e); return onProfile(sid, name); } : undefined,
        onContextMenu: canMention ? (e) => { preventEvent(e); stopEvent(e); return onMention(sid); } : undefined,
        onKeyDown: (e) => {
          if (!e) return;
          if (e.key === 'Enter' && canProfile) { preventEvent(e); stopEvent(e); return onProfile(sid, name); }
          if ((e.key === 'm' || e.key === '@') && canMention) { preventEvent(e); stopEvent(e); return onMention(sid); }
        },
      }, initial);
    }

    // 名字：与头像同一契约——左键或 Enter 看资料，按 sid 独立判可用
    function nameEl(author) {
      const a = author && typeof author === 'object' ? author : {};
      const sid = a.sid ? text(a.sid) : '';
      const enabled = !!(onProfile && sid);
      const fire = () => onProfile(sid, authorName(a));
      return h('span', {
        key: 'n',
        className: 'wgcl-name',
        role: enabled ? 'button' : undefined,
        tabIndex: enabled ? 0 : undefined,
        'data-profile': enabled ? 'enabled' : 'disabled',
        onClick: enabled ? (e) => { stopEvent(e); return fire(); } : undefined,
        onKeyDown: enabled ? (e) => { if (e && e.key === 'Enter') { preventEvent(e); stopEvent(e); return fire(); } } : undefined,
      }, authorName(a));
    }

    function renderBlock(block, index) {
      if (block.type === 'system') {
        return h('li', { key: 's' + index, className: 'wgcl-item wgcl-system', 'data-message': block.msg.id },
          h('span', { key: 'x', className: 'wgcl-system-text' }, block.msg.text || ''));
      }
      if (block.type === 'mechanical') {
        const list = block.list;
        return h('li', { key: 'm' + index, className: 'wgcl-item wgcl-mech' },
          h('details', { key: 'd', className: 'wgcl-mech-fold', 'data-mech-count': list.length },
            h('summary', { key: 'sm', className: 'wgcl-mech-summary' }, '机械日志 · ' + list.length + ' 条'),
            h('ol', { key: 'ol', className: 'wgcl-mech-list' },
              list.map((m, i) => h('li', { key: m.id + ':' + i, className: 'wgcl-mech-row', 'data-message': m.id },
                fmtTime(m.at) + ' ' + authorName(m.author) + '：' + (m.text || '')))),
          ));
      }
      const author = block.author || {};
      return h('li', {
        key: 'g' + index,
        className: 'wgcl-item wgcl-group',
        'data-author': author.sid ? text(author.sid) : '',
        'data-merged': block.list.length,
      },
        avatar(author),
        h('div', { key: 'b', className: 'wgcl-body' },
          h('div', { key: 'meta', className: 'wgcl-meta' },
            nameEl(author),
            h('span', { key: 't', className: 'wgcl-time' }, fmtTime(block.at))),
          block.list.flatMap(m => [bubble(m), ...(p.cards?.get(m.id) || [])])));
    }

    const [mode,setMode]=React.useState('精简');
    const blocks = buildBlocks(messages, mergeMs,mode,p.cards);
    const newCount = num(p.newCount);
    const hideGroupId = p.hideGroupId === true;
    const displayTitle = p.title != null && String(p.title).trim() ? String(p.title).trim() : '会议室';
    return h('section', {
      className: 'wgcl',
      role: 'region',
      'aria-label': '会议室消息列表' + (!hideGroupId && groupId ? ' · ' + groupId : ''),
      'data-group': groupId,
      'data-follow': p.follow === false ? 'false' : 'true',
    },
      h('style', { key: 'style' }, CHAT_CSS),
      h('header', { key: 'head', className: 'wgcl-head' },
        h('span', { key: 'ti', className: 'wgcl-title' }, hideGroupId ? displayTitle : '会议室' + (groupId ? ' · ' + groupId : '')),
        h('span', { key: 'co', className: 'wgcl-count', 'data-count': messages.length }, '共 ' + messages.length + ' 条')),
      h('div',{key:'density',role:'group','aria-label':'消息密度',style:{display:'flex',gap:6,margin:'6px 0'}},...['精简','协作','详细'].map(x=>h('button',{key:x,type:'button','aria-pressed':mode===x,onClick:()=>setMode(x),style:{cursor:'pointer',color:'inherit',background:mode===x?'color-mix(in srgb, currentColor 14%, transparent)':'transparent',border:'1px solid var(--edge)',padding:'3px 10px',borderRadius:8,fontWeight:mode===x?700:400}},x))),
      h('ol', { key: 'list', className: 'wgcl-list', role: 'log', 'aria-live': 'polite' }, blocks.map(renderBlock), p.updates),
      newCount != null && newCount > 0
        ? h('button', {
            key: 'new',
            type: 'button',
            className: 'wgcl-new',
            'data-new-count': newCount,
            'aria-disabled': !onJumpLatest,
            disabled: !onJumpLatest,
            onClick: onJumpLatest ? () => onJumpLatest() : undefined,
          }, '↓ ' + newCount + ' 条新消息')
        : null,
    );
  };
}

export { createChatList };
