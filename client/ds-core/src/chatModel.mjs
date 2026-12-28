// 群聊纯函数模型：把 WG1 view 转成可渲染条目，便于测试，不依赖 React。

import { FILE_STATE_LABELS, MESSAGE_STATUS_LABELS } from './constants.mjs';
import { extractMentionIds } from './summary.mjs';

export const EMPTY_VIEW = Object.freeze({
  now: 0, selfId: null, delivered: false, unread: 0,
  members: [], messages: [], files: [], effects: [],
});

export function toSafeView(view) {
  if (!view || typeof view !== 'object') return EMPTY_VIEW;
  return {
    now: Number.isFinite(view.now) ? view.now : 0,
    selfId: typeof view.selfId === 'string' && view.selfId ? view.selfId : null,
    delivered: view.delivered === true,
    unread: Number.isFinite(view.unread) ? view.unread : 0,
    members: Array.isArray(view.members) ? view.members : [],
    messages: Array.isArray(view.messages) ? view.messages : [],
    files: Array.isArray(view.files) ? view.files : [],
    effects: Array.isArray(view.effects) ? view.effects : [],
  };
}

export function nameOfMap(memberMap, id, selfId) {
  if (id == null) return '未知成员';
  const m = memberMap.get(id);
  if (m && typeof m.name === 'string' && m.name) return m.name;
  if (selfId && id === selfId) return '我';
  return '未知成员';
}

export function displayNameOf(view, id, selfId) {
  const members = Array.isArray(view && view.members) ? view.members : [];
  const sid = selfId !== undefined ? selfId : (view && view.selfId);
  for (const m of members) {
    if (m && m.id === id && typeof m.name === 'string' && m.name) return m.name;
  }
  if (sid && id === sid) return '我';
  return '未知成员';
}

function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

function dayStartMs(ts) {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function formatTimeSeparator(at, now) {
  if (!Number.isFinite(at) || !Number.isFinite(now)) return '';
  const d = new Date(at);
  const ref = new Date(now);
  if (Number.isNaN(d.getTime()) || Number.isNaN(ref.getTime())) return '';
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const diffDays = Math.round((dayStartMs(now) - dayStartMs(at)) / 86400000);
  if (diffDays === 0) return hm;
  if (diffDays === 1) return `昨天 ${hm}`;
  if (d.getFullYear() === ref.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

export function shouldShowTime(prevAt, curAt) {
  if (!Number.isFinite(prevAt) || !Number.isFinite(curAt)) return true;
  const p = new Date(prevAt);
  const c = new Date(curAt);
  if (p.getFullYear() !== c.getFullYear() || p.getMonth() !== c.getMonth() || p.getDate() !== c.getDate()) return true;
  return curAt - prevAt > 5 * 60 * 1000;
}

/**
 * 把 view 转成聊天条目：
 * {type:'time',label} | {type:'unread'} | {type:'system',text} | {type:'message',...}
 */
export function buildChatItems(view) {
  const v = toSafeView(view);
  const memberMap = new Map();
  for (const m of v.members) if (m && m.id) memberMap.set(m.id, m);
  const fileMap = new Map();
  for (const f of v.files) if (f && f.id) fileMap.set(f.id, f);
  const messageMap = new Map();
  for (const m of v.messages) if (m && m.id) {
    messageMap.set(m.id, m);
    for(const origin of m.evidence||[])messageMap.set(origin.id,{...m,id:origin.id,author:origin.author,summary:origin.summary||m.summary});
  }

  const items = [];
  let prevAt = null;
  let unreadPlaced = false;

  for (const msg of v.messages) {
    if (!msg || !msg.id) continue;
    const at = Number.isFinite(msg.at) ? msg.at : null;
    if (at!==null&&shouldShowTime(prevAt, at)) {
      const label = formatTimeSeparator(at, v.now);
      if (label) items.push({ type: 'time', key: `time:${msg.id}`, label, at });
      prevAt = at;
    }
    if (!unreadPlaced && msg.unread === true) {
      unreadPlaced = true;
      items.push({ type: 'unread', key: 'unread-divider' });
    }
    if (msg.kind === 'system'||msg.kind === 'activity') {
      items.push({ type: msg.kind, key: msg.id, id: msg.id, text: typeof msg.text === 'string' ? msg.text : '', at, message:msg });
      continue;
    }
    const isSelf = !!v.selfId && msg.from === v.selfId;
    const senderMember = msg.from != null ? (memberMap.get(msg.from) || null) : null;
    const senderName = senderMember?.name||(!isSelf&&msg.displayAuthor)||nameOfMap(memberMap, msg.from, v.selfId);
    let reply = null;
    if (msg.replyTo) {
      const orig = messageMap.get(msg.replyTo) || null;
      if (orig) {
        reply = {
          id: orig.id,
          name: orig.author||memberMap.get(orig.from)?.name||orig.displayAuthor||nameOfMap(memberMap, orig.from, v.selfId),
          summary: (orig.summary || orig.text || '').slice(0,160),
        };
      }
    }
    const file = msg.fileId != null ? (fileMap.get(msg.fileId) || null) : null;
    const text = typeof msg.text === 'string' ? msg.text : '';
    const summary = typeof msg.summary === 'string' ? msg.summary : '';
    const needsExpand = !!summary && summary !== text && summary.length < text.length;
    const status = typeof msg.status === 'string' ? msg.status : 'delivered';
    const statusLabel = isSelf ? (status==='shown'?'已记录':MESSAGE_STATUS_LABELS[status]||null) : null;
    const retryable = isSelf && status === 'failed';
    const fileStateLabel = file ? (FILE_STATE_LABELS[file.state] || file.state || '') : '';
    items.push({
      type: 'message',
      key: msg.id,
      id: msg.id,
      message: msg,
      isSelf,
      senderName,
      senderRole: !senderMember && typeof msg.displayRole==='string' ? msg.displayRole : '',
      senderMember,
      reply,
      file,
      fileStateLabel,
      needsExpand,
      retryable,
      statusLabel,
      at,
    });
  }
  return items;
}

export function isSendKey(e) {
  if (!e || typeof e !== 'object') return false;
  if (e.key !== 'Enter') return false;
  if (e.shiftKey) return false;
  if (e.isComposing) return false;
  if (e.keyCode === 229) return false;
  return true;
}

export function insertMention(draft, name, pos) {
  const text = String(draft == null ? '' : draft);
  const n = String(name == null ? '' : name).trim();
  if (!n) return { text, cursor: text.length };
  const p = Number.isInteger(pos) && pos >= 0 && pos <= text.length ? pos : text.length;
  const before = text.slice(0, p);
  const after = text.slice(p);
  const needSpace = before.length > 0 && !/\s$/.test(before);
  const trailing = after.length === 0 || !/^\s/.test(after) ? ' ' : '';
  const token = (needSpace ? ' ' : '') + '@' + n + trailing;
  return { text: before + token + after, cursor: p + token.length };
}

export { extractMentionIds };

export function wiringNote(view, onAction) {
  const v = toSafeView(view);
  if (!v.selfId) return '未绑定本人身份：宿主需发送 session.bound 提供 selfId，输入已禁用';
  if (v.delivered !== true) return '未接入真实发送与送达：宿主需发送 capability.delivery{enabled:true} 后启用输入';
  if (typeof onAction !== 'function') return '未提供 onAction 回调，输入已禁用';
  return null;
}
