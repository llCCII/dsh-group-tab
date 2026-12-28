// 本地中文摘要：只做抽取/截断，不生成原文没有的事实，不调用模型或网络。

import { toNumber } from './util.mjs';

const SHORT_LIMIT = 60;
const SUMMARY_MAX = 90;
const BUBBLE_TARGET = 30;

const MENTION_RE = /@[^\s@，。；;,.!?！？：:、]{1,20}/g;
const NEG_RE = /(不|没|未|别|勿|禁|避免|防止|无法|缺|漏|丢|免去)/;
const RISK_RE = /(风险|缺|漏|错误|失败|异常|超时|延迟|阻塞|问题|警告|漏洞|紧急|注意|待补|返工|崩|挂)/;
const NEXT_RE = /(请|需|需要|下一步|待|安排|建议|确认|提交|补充|补齐|复核|检查|完成|截止|今天|明天|后天|周[一二三四五六日天]|前\s*\d|先|再)/;
const NUM_RE = /(\d+(?:\.\d+)?%?|(?:第)?[零一二三四五六七八九十百千万亿两]+(?:组|个|份|次|条|页|天|人|项|章|节|版|年|月|日|小时|分钟|倍|%|点))/;
const REQUEST_RE = /(请|需|需要|下一步|建议|确认|提交|补充|补齐|复核|检查|修改|给出|导出|完成|安排|待)/;

export function normalizeText(raw) {
  if (raw == null) return '';
  return String(raw)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function splitSentences(text) {
  const s = String(text || '');
  const out = [];
  let buf = '';
  const closers = new Set(['”', '’', '」', '』', '）', ')', '】', ']', '》', '…', '！', '？', '!', '?']);
  const stops = new Set(['。', '！', '？', '!', '?', '；', ';']);
  for (let i = 0; i < s.length; i++) {
    // URL 内的 ? ! ; 等不当作句子边界
    if (s.startsWith('http://', i) || s.startsWith('https://', i)) {
      let j = i;
      while (j < s.length && !/\s/.test(s[j])) j += 1;
      buf += s.slice(i, j);
      i = j - 1;
      continue;
    }
    const ch = s[i];
    if (ch === '\n') {
      const t = buf.trim();
      if (t) out.push(t);
      buf = '';
      continue;
    }
    buf += ch;
    if (stops.has(ch)) {
      while (i + 1 < s.length && closers.has(s[i + 1]) && s[i + 1] !== '\n') { i += 1; buf += s[i]; }
      const t = buf.trim();
      if (t) out.push(t);
      buf = '';
    }
  }
  const tail = buf.trim();
  if (tail) out.push(tail);
  return out;
}

function scoreSentence(sentence, index) {
  let score = 1;
  if (index === 0) score += 2;
  if (MENTION_RE.test(sentence)) score += 8;
  MENTION_RE.lastIndex = 0;
  if (NEG_RE.test(sentence)) score += 4;
  if (RISK_RE.test(sentence)) score += 4;
  if (NUM_RE.test(sentence)) score += 3;
  if (NEXT_RE.test(sentence)) score += 2;
  const len = sentence.length;
  if (len < 4) score -= 1;
  if (len > 60) score -= 1;
  return score;
}

function cutPoint(s, max) {
  if (s.length <= max) return s.length;
  let cut = Math.max(1, max);
  // 不切开 @对象
  const at = s.lastIndexOf('@', cut - 1);
  if (at >= 0) {
    const rest = s.slice(at);
    const m = /^@[^\s@，。；;,.!?！？：:、]{0,20}/.exec(rest);
    const mentionEnd = at + (m ? m[0].length : 0);
    if (cut > at && cut < mentionEnd) cut = at;
  }
  // 不切开 URL
  const urlAt = s.lastIndexOf('http', cut - 1);
  if (urlAt >= 0) {
    const rest = s.slice(urlAt);
    const ws = rest.search(/[\s，。；;,.!?！？：:]/);
    const urlEnd = urlAt + (ws >= 0 ? ws : rest.length);
    if (cut > urlAt && cut < urlEnd) cut = urlAt;
  }
  // 尽量落在标点后，避免把词拦腰截断
  const pins = ['。', '！', '？', '；', ';', '，', ',', '、', '：', ':'];
  const floor = Math.max(1, Math.floor(max * 0.55));
  let best = -1;
  for (const p of pins) {
    const idx = s.lastIndexOf(p, cut - 1);
    if (idx >= floor && idx + 1 > best) best = idx + 1;
  }
  if (best > 0) cut = best;
  return Math.max(1, Math.min(cut, s.length));
}

// 单条超长句（没有句号）：按逗号/分号分句抽取，高分句优先；抽不出就安全截断加省略号。
function summarizeSingleSentence(text, max) {
  const clauses = splitClauses(text);
  if (clauses.length <= 1) return truncateWithEllipsis(text, max);
  const scored = clauses.map((c, i) => ({ i, c, len: c.length, score: scoreSentence(c, 0) }));
  const chosen = new Set();
  let total = 0;
  const order = scored.slice().sort((a, b) => (b.score - a.score) || (a.i - b.i));
  for (const it of order) {
    if (total + it.len <= max - 1) { chosen.add(it.i); total += it.len; }
  }
  if (!chosen.size) {
    const top = order.find((x) => x.len > 0);
    return truncateWithEllipsis(top ? top.c : text, max);
  }
  let out = '';
  for (let i = 0; i < clauses.length; i++) if (chosen.has(i)) out += clauses[i];
  out = out.trim().replace(/[，,、；;：:\s]+$/u, '');
  if (chosen.size < clauses.length && !out.endsWith('…')) out = out.replace(/[。！？!?；;，,、：:\s]+$/u, '') + '…';
  if (out.length > max) out = truncateWithEllipsis(out, max);
  return out;
}

export function truncateWithEllipsis(s, max) {
  const text = String(s || '');
  const limit = Math.max(2, Math.floor(max));
  if (text.length <= limit) return text;
  const cut = cutPoint(text, limit - 1);
  const piece = text.slice(0, cut).replace(/[，,、；;：:\s]+$/u, '');
  return (piece || text.slice(0, 1)) + '…';
}

/**
 * 抽取式摘要：短句原样返回（不凑字）；长文按句打分，保留 @对象、否定、数字、风险、下一步，
 * 目标 40–90 字；无法可靠压缩时优先保留原句并加省略号。
 * @param {string} raw
 * @param {{shortLimit?:number, max?:number}} [opts]
 */
export function summarizeText(raw, opts = {}) {
  const text = normalizeText(raw);
  if (!text) return '';
  const shortLimit = toNumber(opts.shortLimit) ?? SHORT_LIMIT;
  const max = Math.max(20, toNumber(opts.max) ?? SUMMARY_MAX);
  if (text.length <= shortLimit) return text;

  const sentences = splitSentences(text);
  if (sentences.length <= 1) return summarizeSingleSentence(text, max);

  const scores = sentences.map((s, i) => scoreSentence(s, i));
  const chosen = new Set();
  let total = 0;
  const add = (i, allowOver = 0) => {
    if (chosen.has(i)) return false;
    const len = sentences[i].length;
    if (total + len > max + allowOver) return false;
    chosen.add(i);
    total += len;
    return true;
  };

  // 高分句优先；不强塞首句（避免长链接/寒暄挤掉风险与下一步）。
  const order = sentences.map((_, i) => i).sort((a, b) => (scores[b] - scores[a]) || (a - b));
  for (const i of order) add(i, 0);
  if (total < 28) {
    for (let i = 0; i < sentences.length; i++) add(i, 0);
  }

  // 仍不足 28 字：把下一条未选句截断补足到 max 附近（明确标省略）
  const truncated = new Map();
  if (total < 28) {
    for (let i = 0; i < sentences.length && total < 28; i++) {
      if (chosen.has(i)) continue;
      const remain = max - total;
      if (remain < 8) break;
      const piece = truncateWithEllipsis(sentences[i], remain);
      if (piece) {
        chosen.add(i);
        truncated.set(i, piece);
        total += piece.length;
        break;
      }
    }
  }

  let summary = '';
  let omitted = false;
  for (let i = 0; i < sentences.length; i++) {
    if (!chosen.has(i)) { omitted = true; continue; }
    summary += truncated.has(i) ? truncated.get(i) : sentences[i];
  }
  summary = normalizeText(summary).replace(/\n+/g, ' ');
  if (omitted) {
    summary = summary.replace(/[，,、；;：:\s]+$/u, '');
    if (!summary.endsWith('…')) summary += '…';
  }
  if (summary.length > max + 1) summary = truncateWithEllipsis(summary, max);
  return summary;
}

function stripLeadingMention(body, name) {
  if (!name) return body;
  const token = '@' + name;
  if (body.startsWith(token)) {
    const rest = body.slice(token.length).replace(/^[\s，,：:、]+/u, '');
    return rest || body;
  }
  return body;
}

function splitClauses(text) {
  const out = [];
  const s = String(text || '');
  let buf = '';
  const stops = new Set(['，', ',', '。', '；', ';', '！', '!', '？', '?', '：', ':', '、', '\n']);
  for (let i = 0; i < s.length; i++) {
    if (s.startsWith('http://', i) || s.startsWith('https://', i)) {
      let j = i;
      while (j < s.length && !/\s/.test(s[j])) j += 1;
      buf += s.slice(i, j);
      i = j - 1;
      continue;
    }
    const ch = s[i];
    if (ch === '\n') {
      const t = buf.trim();
      if (t) out.push(t);
      buf = '';
      continue;
    }
    buf += ch;
    if (stops.has(ch)) {
      const t = buf.trim();
      if (t) out.push(t);
      buf = '';
    }
  }
  const tail = buf.trim();
  if (tail) out.push(tail);
  return out;
}

/**
 * 工位气泡：定向写「给对象：摘要」，多人写「给甲等N人：摘要」；短句不填充，目标 15–30 字。
 * 超过预算时按分句打分（优先保留 @对象、否定、数字、风险、下一步），不机械取开头。
 * @param {string} summaryOrText
 * @param {string[]} targetNames
 */
export function buildBubble(summaryOrText, targetNames = []) {
  const names = Array.isArray(targetNames) ? targetNames.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()) : [];
  let body = normalizeText(summaryOrText).replace(/\n+/g, ' ');
  let prefix = '';
  if (names.length === 1) prefix = `给${names[0]}：`;
  else if (names.length === 2) prefix = `给${names[0]}、${names[1]}：`;
  else if (names.length > 2) prefix = `给${names[0]}等${names.length}人：`;
  if (names.length === 1) body = stripLeadingMention(body, names[0]);

  const budget = Math.max(6, BUBBLE_TARGET - prefix.length);
  if (body.length <= budget) return (prefix + body).trim();

  const clauses = splitClauses(body);
  if (clauses.length <= 1) return (prefix + truncateWithEllipsis(body, budget)).trim();

  const scored = clauses.map((c, i) => ({ i, c, len: c.length, score: scoreBubbleClause(c) }));
  const chosen = new Set();
  let total = 0;
  const order = scored.slice().sort((a, b) => (b.score - a.score) || (a.i - b.i));
  for (const it of order) {
    if (total + it.len <= budget - 1) {
      chosen.add(it.i);
      total += it.len;
    }
  }
  if (!chosen.size) {
    const top = order.find((x) => x.len > 0);
    return (prefix + truncateWithEllipsis(top ? top.c : body, budget)).trim();
  }
  let out = '';
  for (let i = 0; i < clauses.length; i++) if (chosen.has(i)) out += clauses[i];
  out = out.trim().replace(/[，,、；;：:\s]+$/u, '');
  if (chosen.size < clauses.length && !out.endsWith('…')) {
    out = out.replace(/[。！？!?；;，,、：:\s]+$/u, '') + '…';
  }
  if (out.length > budget) out = truncateWithEllipsis(out, budget);
  return (prefix + out).trim();
}

function countNumbers(c) {
  const m = String(c).match(new RegExp(NUM_RE.source, 'g'));
  return m ? m.length : 0;
}

function scoreBubbleClause(c) {
  let score = 1;
  if (REQUEST_RE.test(c)) score += 8;
  const numCount = countNumbers(c);
  if (numCount > 0) score += 3 + Math.min(4, (numCount - 1) * 2);
  if (NEG_RE.test(c)) score += 3;
  if (RISK_RE.test(c)) score += 4;
  if (/(注意|风险|紧急|警告)/.test(c)) score += 2;
  if (MENTION_RE.test(c)) score += 2;
  MENTION_RE.lastIndex = 0;
  if (c.length < 4) score -= 1;
  return score;
}

/**
 * 同时生成群聊摘要与工位气泡；允许宿主在 payload.summary / payload.bubble 中提供已确认文本。
 */
export function summarizeMessage(text, targetNames = [], overrides = {}) {
  const norm = normalizeText(text);
  let summary;
  if (overrides && typeof overrides.summary === 'string' && overrides.summary.trim()) {
    summary = normalizeText(overrides.summary);
  } else {
    summary = summarizeText(norm);
  }
  let bubble;
  if (overrides && typeof overrides.bubble === 'string' && overrides.bubble.trim()) {
    bubble = normalizeText(overrides.bubble).replace(/\n+/g, ' ');
  } else {
    bubble = buildBubble(summary, targetNames);
  }
  return { summary, bubble };
}

/**
 * 从文本里的「@中文名」反查 mentionIds，按成员列表中文名精确匹配。
 */
export function extractMentionIds(text, members) {
  const s = String(text || '');
  if (!Array.isArray(members)) return [];
  const cands = members
    .filter((m) => m && typeof m.name === 'string' && m.name && m.id)
    .slice()
    .sort((a, b) => b.name.length - a.name.length);
  const claimed = [];
  const hits = [];
  for (const m of cands) {
    const token = '@' + m.name;
    let from = 0;
    while (from <= s.length) {
      const idx = s.indexOf(token, from);
      if (idx < 0) break;
      const end = idx + token.length;
      from = end;
      const overlap = claimed.some(([a, b]) => idx < b && end > a);
      if (overlap) continue;
      claimed.push([idx, end]);
      hits.push({ id: m.id, idx });
    }
  }
  hits.sort((a, b) => a.idx - b.idx);
  const out = [];
  for (const h of hits) if (!out.includes(h.id)) out.push(h.id);
  return out;
}

export { SHORT_LIMIT, SUMMARY_MAX, BUBBLE_TARGET };