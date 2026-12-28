// ds-core 通用工具：无依赖、纯函数。

export function hasChinese(s) {
  return typeof s === 'string' && /[\u3400-\u9fff]/.test(s);
}

// 仅接受「看起来像人读中文标签」的绑定值；内部代号、路径、英文模型名一律不当作称呼。
export function pickBoundLabel(v) {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t || t.length > 24) return null;
  if (/[\\/]/.test(t)) return null;
  if (!hasChinese(t)) return null;
  if (/^[a-z0-9_.:-]+$/i.test(t)) return null;
  return t;
}

export function toNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function numOr(v, fallback) {
  const n = toNumber(v);
  return n === null ? fallback : n;
}

export function strId(v) {
  if (typeof v === 'string') {
    const t = v.trim();
    return t ? t : null;
  }
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
}

export function idList(v) {
  if (Array.isArray(v)) {
    const out = [];
    const seen = new Set();
    for (const item of v) {
      const id = strId(item);
      if (id && !seen.has(id)) { seen.add(id); out.push(id); }
    }
    return out;
  }
  const one = strId(v);
  return one ? [one] : [];
}

export function clamp01(v) {
  const n = toNumber(v);
  if (n === null) return null;
  return Math.min(1, Math.max(0, n));
}

export function finiteOrNull(v) {
  const n = toNumber(v);
  return n === null ? null : n;
}

const CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

export function chineseOrdinal(n) {
  let num = Math.floor(Number(n));
  if (!Number.isFinite(num) || num < 1) num = 1;
  if (num < 10) return CN_DIGITS[num];
  if (num < 20) return '十' + (num % 10 ? CN_DIGITS[num % 10] : '');
  if (num < 100) {
    const tens = Math.floor(num / 10);
    const ones = num % 10;
    return CN_DIGITS[tens] + '十' + (ones ? CN_DIGITS[ones] : '');
  }
  return String(num);
}

export function fnv1a(str) {
  let h = 0x811c9dc5;
  const s = String(str == null ? '' : str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function deepFreeze(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Object.isFrozen(obj)) return obj;
  if (Array.isArray(obj)) {
    for (const item of obj) deepFreeze(item);
  } else {
    for (const key of Object.keys(obj)) deepFreeze(obj[key]);
  }
  return Object.freeze(obj);
}

export function daysKeyLocal(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}