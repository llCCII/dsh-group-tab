// 工作群 B4 消息投影（独立可挂载，纯函数，无宿主依赖）
// 覆盖交接书 86 行：群聊消息列表（引用可预览/回原文、成员发言/系统消息区分）；
// 覆盖 90 行：跨群隔离消息、事件乱序与重复有处理。
// 用法：projectMessages(snapshot) 得到可渲染的消息行；不写宿主、不编造数据。

export const MESSAGE_MODEL_VERSION = 1;

// 引用状态：none=没有引用；ok=拿到原文；missing=引用目标不可见（降级，不编造原文）
export const QUOTE_STATE = Object.freeze({ NONE: 'none', OK: 'ok', MISSING: 'missing' });

// 消息被排除的原因
export const DROP_REASON = Object.freeze({
  GROUP_MISMATCH: 'group-mismatch',
  FOREIGN_RECIPIENT: 'foreign-recipient',
  FOREIGN_AUTHOR: 'foreign-author',
});

// 真实字段到中文标签的映射：未知取值不编造标签，返回 null 由宿主自己决定
const KIND_LABELS = Object.freeze({
  claim: '领任务', progress: '进展', done: '交付', activity: '日常进展',
  agent: '简报', block: '卡点', chat: '成员发言', user: '我', system: '系统',
});
const STATUS_LABELS = Object.freeze({
  deferred: '空闲成员待补读', queued: '排队中', delivered: '已投递',
  undelivered: '未投递', partial: '部分投递',
});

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

function firstDefined(...vals) {
  for (const v of vals) if (v !== undefined && v !== null) return v;
  return null;
}

// 作者别名统一：sid / from 都指同一个人。过滤、归属判定与派生键必须读同一个值，
// 否则「省略 sid 只留 from」的异群消息会绕过作者过滤。
function authorSid(entry) {
  const e = entry && typeof entry === 'object' ? entry : {};
  for (const v of [e.sid, e.from]) {
    if (v == null) continue;
    const s = text(v);
    if (s) return s;
  }
  return '';
}

// FNV-1a：纯前端可用的确定性哈希，用来给缺 ID 的消息派生稳定键
function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// 稳定消息 ID：宿主给了 id 就用 id；没有就按（作者/类型/时间/正文）派生，内容不变则键不变
export function stableMessageId(entry) {
  const e = entry && typeof entry === 'object' ? entry : {};
  const raw = firstDefined(e.id, e.messageId, e.msgId);
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  const key = [text(authorSid(e)), text(e.kind), text(num(e.at)), text(e.text)].join('|');
  return 'derived-' + hash32(key).toString(16).padStart(8, '0');
}

// 名册先限群再映射：显式异群身份不进本群名册（异群同 sid 不得覆盖本群成员）；
// 无群号人员隐含外层群，外层错配时也不属目标群。
// known：名册非空，或见过显式异群身份——过滤后名册为空也不得放宽成「身份未知、全部放行」。
// outerSids：已知属于外群（含显式异群、外层错配时的无群号人员）的 sid，
// 这些 sid 不得充当本群收件人。
function buildRoster(members, groupId, sceneGroup) {
  const roster = new Map();
  const explicitSids = new Set();
  const outerSids = new Set();
  let foreignKnown = false;
  for (const m of Array.isArray(members) ? members : []) {
    if (!m || typeof m !== 'object') continue;
    const sid = text(firstDefined(m.sid, m.id));
    if (!sid) continue;
    const g = firstDefined(m.groupId, m.root, m.gid, m.roomId, m.group);
    let explicit = false;
    if (g != null) {
      if (text(g) !== groupId) {
        foreignKnown = true;
        if (!explicitSids.has(sid)) outerSids.add(sid);
        continue;
      }
      explicit = true;
    } else if (!belongsToTargetGroup(null, groupId, sceneGroup)) {
      if (!explicitSids.has(sid)) outerSids.add(sid);
      continue;
    }
    if (!explicit && explicitSids.has(sid)) continue; // 显式本群成员不被无群号同名覆盖
    roster.set(sid, {
      sid,
      name: typeof m.name === 'string' && m.name ? m.name : null,
      state: typeof m.state === 'string' && m.state ? m.state : null,
      title: typeof m.title === 'string' && m.title ? m.title : null,
      duty: typeof m.duty === 'string' && m.duty ? m.duty : null,
    });
    if (explicit) {
      explicitSids.add(sid);
      outerSids.delete(sid); // 显式本群成员恢复本群身份
    }
  }
  // 过滤后名册为空也不放宽：见过异群身份或外层人员即「身份已知」，
  // 不能退回「名册缺失、身份未知、全部放行」。
  return { roster, outerSids, known: roster.size > 0 || foreignKnown || outerSids.size > 0 };
}

// 显式群号必须等于目标群；无逐条群号时隐含属于快照外层群 sceneGroup，
// 若外层群与目标群不一致，则这些「无群号」条目属于外层群，不能并入目标群。
function belongsToTargetGroup(g, groupId, sceneGroup) {
  if (g != null) return text(g) === groupId;
  return !(sceneGroup && sceneGroup !== groupId);
}

function buildTaskIndex(tasks, groupId, sceneGroup) {
  const map = new Map();
  for (const t of Array.isArray(tasks) ? tasks : []) {
    if (!t || typeof t !== 'object') continue;
    // 先按群过滤再建索引：显式属于异群的任务不得挂到本群消息
    const g = firstDefined(t.groupId, t.root, t.gid, t.roomId, t.group);
    if (!belongsToTargetGroup(g, groupId, sceneGroup)) continue;
    const id = text(firstDefined(t.id, t.taskId));
    if (!id) continue;
    map.set(id, {
      id,
      title: typeof t.title === 'string' ? t.title : null,
      state: typeof t.state === 'string' ? t.state : null,
      ownerId: text(firstDefined(t.ownerId, t.owner)) || null,
      evidence: typeof t.evidence === 'string' ? t.evidence : null,
    });
  }
  return map;
}

function buildArtifactIndex(files, artifacts, groupId, sceneGroup) {
  const byPath = new Map();
  const bySid = new Map();
  const add = (a) => {
    if (!a || typeof a !== 'object') return;
    const path = text(firstDefined(a.path, a.file));
    // 先按群过滤再建索引：异群成果（即便同 sid / 同路径）不得进入本群索引
    const g = firstDefined(a.groupId, a.root, a.gid, a.roomId, a.group);
    if (!belongsToTargetGroup(g, groupId, sceneGroup)) return;
    if (!path) return;
    const item = {
      path,
      name: typeof a.name === 'string' && a.name ? a.name : path.split(/[\\/]/).pop(),
      version: a.version == null ? null : text(a.version),
      type: typeof a.type === 'string' ? a.type : null,
      size: num(a.size),
      at: num(a.at),
      sid: text(a.sid) || null,
    };
    byPath.set(path, item);
    if (item.sid) {
      if (!bySid.has(item.sid)) bySid.set(item.sid, []);
      bySid.get(item.sid).push(item);
    }
  };
  for (const a of Array.isArray(files) ? files : []) add(a);
  for (const a of Array.isArray(artifacts) ? artifacts : []) add(a);
  return { byPath, bySid };
}

// 这条消息是不是本群的：显式群字段不符直接排除；
// 传了成员名单时，收件人/作者不在名单里的按跨群排除。
function foreignReason(entry, ctx) {
  const group = firstDefined(entry.groupId, entry.root, entry.gid, entry.roomId, entry.group);
  if (group != null) {
    if (text(group) !== ctx.groupId) return DROP_REASON.GROUP_MISMATCH;
  } else if (ctx.sceneGroup && ctx.sceneGroup !== ctx.groupId) {
    // 无逐条群号：其隐含群号是快照外层群 sceneGroup。当调用方目标群与外层群不一致时，
    // 不能把这条消息臆断成目标群的，按跨群排除，避免外层错配时泄漏到目标群。
    return DROP_REASON.GROUP_MISMATCH;
  }
  const kind = typeof entry.kind === 'string' ? entry.kind : '';
  const to = entry.to;
  // 声明了收件人（含 all 广播）的消息是在本群里的一次发言/投递：
  // 作者必须是本群名册内的人。外群身份作作者与作收件人同等拦截。
  // 'all' 是全群广播；'root' 指本群主控，与 groupId 等价
  if (to != null && text(to) !== 'all' && text(to) !== 'root' && text(to) !== ctx.groupId) {
    if (ctx.roster.has(text(to))) {
      // 收件人是本群成员，正常
    } else if (ctx.outerSids.has(text(to))) {
      // 收件人属于外群（显式异群、或外层错配下的无群号人员）：不得留在目标群
      return DROP_REASON.FOREIGN_RECIPIENT;
    } else if (ctx.known) {
      return DROP_REASON.FOREIGN_RECIPIENT;
    } else if (ctx.sceneGroup && ctx.sceneGroup !== ctx.groupId && text(to) === ctx.sceneGroup) {
      // 名册缺失时也不能把「发往外层异群」的消息留在目标群
      return DROP_REASON.FOREIGN_RECIPIENT;
    }
  }
  // 无成员名册时不猜作者身份：保留到作者判定之外，但上面的收件人判定已按外层群生效
  if (!ctx.known) return null;
  const sid = text(authorSid(entry));
  // 系统消息由宿主按群生成，不按作者名单判定归属
  if (kind !== 'system' && sid !== '' && sid !== ctx.groupId && !ctx.roster.has(sid)) {
    return DROP_REASON.FOREIGN_AUTHOR;
  }
  return null;
}

function quoteRef(entry) {
  const raw = firstDefined(entry.quote, entry.quoted, entry.replyTo);
  if (raw == null) {
    const id = firstDefined(entry.quoteId, entry.quotedId, entry.replyToId);
    return id == null ? null : { id: text(id), text: null, author: null, group: null };
  }
  if (typeof raw === 'string') return { id: raw, text: null, author: null, group: null };
  if (typeof raw !== 'object') return null;
  const id = firstDefined(raw.id, raw.messageId, raw.msgId);
  const body = typeof raw.text === 'string' && raw.text ? raw.text
    : (typeof raw.body === 'string' && raw.body ? raw.body : null);
  let author = null;
  if (typeof raw.author === 'string' && raw.author) author = raw.author;
  else if (raw.author && typeof raw.author.name === 'string' && raw.author.name) author = raw.author.name;
  const group = firstDefined(raw.groupId, raw.root, raw.gid, raw.roomId, raw.group);
  return { id: id == null ? null : text(id), text: body, author, group: group == null ? null : text(group) };
}

function authorOf(entry, ctx) {
  const sid = authorSid(entry);
  const member = sid ? ctx.roster.get(sid) : null;
  const name = (member && member.name)
    || (typeof entry.name === 'string' && entry.name ? entry.name : null)
    || (sid ? '成员 ' + sid.slice(-4) : null);
  return {
    sid: sid || null,
    name,
    known: !!member,
    state: member ? member.state : null,
    duty: member ? member.duty : null,
  };
}

function referencedArtifacts(entry, artIndex, groupId) {
  const raw = firstDefined(entry.artifacts, entry.files, entry.attachments);
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const a of list) {
    // 附件若显式声明属于异群，整条剔除（不投影成缺失项，避免路径/名称泄漏）
    const g = a && typeof a === 'object'
      ? firstDefined(a.groupId, a.root, a.gid, a.roomId, a.group) : null;
    if (g != null && text(g) !== groupId) continue;
    const path = typeof a === 'string' ? a : text(firstDefined(a && a.path, a && a.file));
    if (!path) continue;
    const hit = artIndex.byPath.get(path);
    out.push(hit
      ? { ...hit }
      : { path, name: path.split(/[\\/]/).pop(), version: null, type: null, size: null, at: null, sid: null, missing: true });
  }
  return out;
}

/**
 * 把一个群的消息快照投影成可渲染的消息行。
 * @param {object} input {groupId, members, tasks, files, artifacts, chat, messages}
 * @param {object} [options] {groupId}
 */
export function projectMessages(input, options = {}) {
  const src = input && typeof input === 'object' ? input : {};
  // sceneGroup = 快照外层群号；targetGroup = 调用方目标群（options 优先）。
  // 两者不一致时以目标群为准，并让无逐条群号的消息按外层群判为跨群（见 foreignReason）。
  const sceneGroup = src.groupId == null ? '' : text(src.groupId);
  const optGroup = options && options.groupId != null && text(options.groupId) !== '' ? text(options.groupId) : '';
  const groupId = optGroup || sceneGroup;
  const { roster, outerSids, known } = buildRoster(src.members, groupId, sceneGroup);
  const tasks = buildTaskIndex(src.tasks, groupId, sceneGroup);
  const artIndex = buildArtifactIndex(src.files, src.artifacts, groupId, sceneGroup);
  const ctx = { groupId, sceneGroup, roster, outerSids, known };

  const sources = [];
  for (const [name, list] of [['chat', src.chat], ['messages', src.messages]]) {
    if (Array.isArray(list)) sources.push([name, list]);
  }

  const kept = new Map();
  const droppedByReason = {};
  let dropped = 0;
  let duplicates = 0;
  let inputCount = 0;
  let order = 0;

  for (const [source, list] of sources) {
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      inputCount++;
      const reason = foreignReason(entry, ctx);
      if (reason) {
        dropped++;
        droppedByReason[reason] = (droppedByReason[reason] || 0) + 1;
        continue;
      }
      const id = stableMessageId(entry);
      const at = num(firstDefined(entry.at, entry.time, entry.timestamp));
      const cand = { id, at, entry, source, order: order++ };
      const prev = kept.get(id);
      if (!prev) {
        kept.set(id, cand);
        continue;
      }
      duplicates++;
      const prevAt = prev.at ?? -Infinity;
      const candAt = cand.at ?? -Infinity;
      // 同一条消息重复到达：留时间更新的那条；时间相同取后出现的那条
      if (candAt > prevAt || (candAt === prevAt && cand.order > prev.order)) kept.set(id, cand);
    }
  }

  const ordered = [...kept.values()].sort((a, b) => {
    const av = a.at ?? Number.POSITIVE_INFINITY;
    const bv = b.at ?? Number.POSITIVE_INFINITY;
    if (av !== bv) return av - bv;
    if (a.id !== b.id) return a.id < b.id ? -1 : 1;
    return a.order - b.order;
  });

  // 先做一遍最小索引，供引用按 ID 找原文
  const textById = new Map();
  for (const row of ordered) {
    textById.set(row.id, {
      text: typeof row.entry.text === 'string' ? row.entry.text : text(row.entry.text),
      author: authorOf(row.entry, ctx),
    });
  }

  const messages = ordered.map((row) => {
    const e = row.entry;
    const author = authorOf(e, ctx);
    const kind = typeof e.kind === 'string' ? e.kind : null;
    const status = typeof e.status === 'string' ? e.status : null;
    const taskId = text(firstDefined(e.taskId, e.task));
    const ref = quoteRef(e);

    let quote = null;
    let quoteState = QUOTE_STATE.NONE;
    if (ref) {
      const foreignQuote = ref.group != null && ref.group !== groupId;
      if (foreignQuote) {
        // 引用显式带异群群号：不得展示其内联正文，降级为不可见（不编造原文）
        quote = { id: ref.id, text: null, author: null, missing: true };
        quoteState = QUOTE_STATE.MISSING;
      } else if (ref.text) {
        quote = { id: ref.id, text: ref.text, author: ref.author, missing: false };
        quoteState = QUOTE_STATE.OK;
      } else if (ref.id && textById.has(ref.id)) {
        const hit = textById.get(ref.id);
        quote = { id: ref.id, text: hit.text, author: ref.author || hit.author.name, missing: false };
        quoteState = QUOTE_STATE.OK;
      } else {
        quote = { id: ref.id, text: null, author: null, missing: true };
        quoteState = QUOTE_STATE.MISSING;
      }
    }

    const own = author.sid ? (artIndex.bySid.get(author.sid) || []).map(a => ({ ...a })) : [];
    const refs = referencedArtifacts(e, artIndex, groupId);

    return {
      id: row.id,
      at: row.at,
      kind,
      kindLabel: kind == null ? null : (KIND_LABELS[kind] ?? null),
      system: kind === 'system',
      author,
      text: typeof e.text === 'string' ? e.text : text(e.text),
      to: e.to == null ? null : text(e.to),
      targets: Array.isArray(e.targets) ? e.targets.map(t => text(t)) : [],
      status,
      statusLabel: status == null ? null : (STATUS_LABELS[status] ?? null),
      task: taskId
        ? (tasks.has(taskId)
          ? { ...tasks.get(taskId), missing: false }
          : { id: taskId, title: null, state: null, ownerId: null, evidence: null, missing: true })
        : null,
      quote,
      quoteState,
      artifacts: [...own, ...refs],
      source: row.source,
    };
  });

  return {
    groupId,
    messages,
    counts: { input: inputCount, kept: messages.length, dropped, duplicates },
    dropped: { total: dropped, byReason: droppedByReason },
  };
}
