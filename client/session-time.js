// 只解释已记录的 turn 边界；事件数组及事件本身均不修改，时间格式不依赖运行环境的区域设置。
const pad = value => String(value).padStart(2, '0');
const DAY = 24 * 60 * 60 * 1000;
const keyOf = event => {
  const turn = event?.data?.turn ?? event?.turn;
  if (typeof turn === 'string') return 's:' + turn;
  if (typeof turn === 'number') return 'n:' + turn;
  if (typeof turn === 'bigint') return 'i:' + turn;
  if (typeof turn === 'boolean') return 'b:' + turn;
  return null;
};

function calendar(ms, now) {
  const date = new Date(ms), today = new Date(now);
  const day = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const base = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  const gap = Math.round((base - day) / DAY);
  if (gap === 0) return `今天 ${time}`;
  if (gap === 1) return `昨天 ${time}`;
  if (date.getFullYear() === today.getFullYear()) return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`;
}

function duration(ms) {
  const seconds = Math.floor(ms / 1000);
  const h = Math.floor(seconds / 3600), m = Math.floor(seconds % 3600 / 60), s = seconds % 60;
  return h ? `${h}小时${m}分${s}秒` : m ? `${m}分${s}秒` : `${s}秒`;
}

const running = (start, now) => {
  const elapsed = now - start;
  return { status: 'running', label: `${calendar(start, now)} · 已运行 ${duration(elapsed)}`, started: start, elapsed };
};

const ended = (latest, now) => ({
  status: 'ended', label: `${calendar(latest.end, now)} · 耗时 ${duration(latest.elapsed)}`,
  started: latest.start, ended: latest.end, elapsed: latest.elapsed,
});

export function projectSessionTime(events, { now = Date.now(), sessionId, observedBusy } = {}) {
  const unknown = { status: 'unknown', label: '时间未知' };
  if (!Number.isFinite(now) || !Array.isArray(events)) return unknown;
  const starts = new Map(), ends = new Map();
  const source = value => value == null || value === '' ? null : String(value);
  for (const event of events) {
    if (!event || typeof event !== 'object') continue;
    if (event.type !== 'turn/start' && event.type !== 'turn/end') continue;
    const sourceId = source(event.sessionId);
    if (sessionId != null && sourceId === null) continue;
    const time = event.time ?? event.data?.time;
    if (!Number.isFinite(time) || time <= 0) continue;
    const turn = keyOf(event);
    if (!turn) continue;
    const id = (sourceId ?? '') + '\0' + turn;
    const map = event.type === 'turn/start' ? starts : ends;
    if (!map.has(id)) map.set(id, new Map());
    map.get(id).set(time, event); // 类型+时间精确去重，后到同刻覆盖
  }
  const target = source(sessionId);
  const scoped = [...new Set([...starts.keys(), ...ends.keys()])]
    .filter(id => target === null || id.slice(0, id.indexOf('\0')) === target);
  if (target === null && new Set(scoped.map(id => id.split('\0')[0])).size > 1) return unknown;

  const completeEnd = event => event.data?.reason?.kind === 'completed' || event.data?.reason?.kind === 'aborted';
  const candidates = []; // { start, end?, turn, scope }
  let hardUnknown = false;
  for (const id of scoped) {
    const [scope, turn] = id.split('\0');
    const startsFor = starts.get(id), endsFor = ends.get(id);
    const S = [...(startsFor ? startsFor.keys() : [])].sort((a, b) => a - b);
    const E = [...(endsFor ? endsFor.keys() : [])].sort((a, b) => a - b);
    const complete = endsFor != null && endsFor.size > 0 && [...endsFor.values()].every(completeEnd);
    const label = scope || null;
    if (E.length === 0 && S.length === 1) { candidates.push({ start: S[0], turn, scope: label }); continue; } // 未闭合轮
    if (S.length === 0 || !complete || S.length !== E.length) { hardUnknown = true; break; } // 有end无start / end非法 / start与end数量不一致
    let bad = false;
    for (let i = 0; i < S.length; i += 1) {
      if (S[i] > E[i]) { bad = true; break; } // 起止倒序
      candidates.push({ start: S[i], end: E[i], turn, scope: label }); // 完整配对（多对时全收，最后取最新）
    }
    if (bad) { hardUnknown = true; break; }
  }
  // 同 session+turn 的多对若时间相交，视为歧义，不伪报已完成
  const byTurn = new Map();
  for (const item of candidates) {
    if (item.end === undefined) continue;
    const list = byTurn.get(item.turn) ?? [];
    list.push(item);
    byTurn.set(item.turn, list);
  }
  for (const list of byTurn.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.start - b.start);
    for (let i = 1; i < list.length; i += 1) {
      if (list[i].start < list[i - 1].end) { hardUnknown = true; break; }
    }
    if (hardUnknown) break;
  }
  if (hardUnknown) return unknown;

  // 未来事件与跨轮同刻冲突视为歧义，不伪报运行/耗时
  const seen = new Map();
  for (const item of candidates) for (const time of [item.start, item.end]) {
    if (time === undefined) continue;
    if (time > now) return unknown;
    if (seen.has(time) && seen.get(time) !== item.turn) return unknown;
    seen.set(time, item.turn);
  }

  const pairs = candidates.filter(item => item.end !== undefined)
    .map(item => ({ ...item, elapsed: item.end - item.start }))
    .sort((a, b) => b.end - a.end || a.elapsed - b.elapsed);
  const opens = candidates.filter(item => item.end === undefined).sort((a, b) => b.start - a.start);
  const latest = pairs[0];
  if (latest) {
    if (opens.some(open => open.start > latest.start && open.start < latest.end)) return unknown; // 与完整轮重叠 → 未知
    const later = opens.find(open => open.start >= latest.end);
    if (later) {
      if (observedBusy === true) return running(later.start, now);
      if (observedBusy === false) return ended(latest, now); // 后轮缺end且明确停止：保留上一完整轮
      return unknown;
    }
    return ended(latest, now); // 较早未闭合轮不污染新完整轮
  }
  const open = opens[0];
  if (!open) return unknown;
  if (observedBusy === true) return running(open.start, now);
  if (observedBusy === false) return { status: 'unknown', label: '已停止 · 结束时间未知', started: open.start };
  return unknown;
}

export const formatSessionTime = (events, options) => projectSessionTime(events, options).label;
