import fs from 'node:fs';
import path from 'node:path';

const RESERVE_MS = 15_000;
const RUN_MS = 5 * 60_000;
const FILE_MS = 5 * 60_000;
const HIGH = '优先';
const LOW = '普通';
const WINDOWS = process.platform === 'win32';
const PA = WINDOWS ? path.win32 : path.posix;

function nonempty(value) {
  if (typeof value !== 'string' || !value || value.includes('\0')) throw new TypeError('租约参数无效');
  return value;
}

function priorityOf(value) {
  if (value === undefined) return LOW;
  if (value !== HIGH && value !== LOW) throw new TypeError('优先级无效');
  return value;
}

function timestamp(value) {
  const t = value === undefined ? Date.now() : value;
  if (typeof t !== 'number' || !Number.isFinite(t)) throw new TypeError('时间戳无效');
  return t;
}

function cleanReal(p) {
  if (!WINDOWS) return p;
  if (/^\\\\\?\\UNC\\/i.test(p)) return '\\\\' + p.slice(8);
  if (/^(?:\\\\\?|\\\?\?)\\[A-Za-z]:\\/.test(p)) return p.slice(4);
  return p;
}

function lexicalPath(cwd, input) {
  if (typeof input !== 'string' || !input || input.includes('\0')) return null;
  if (!WINDOWS) {
    if (path.posix.isAbsolute(input)) return path.posix.normalize(input);
    return typeof cwd === 'string' && path.posix.isAbsolute(cwd) ? path.posix.resolve(cwd, input) : null;
  }
  const driveAbs = /^[A-Za-z]:[\\/]/.test(input);
  const unc = /^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+/.test(input);
  const cwdOk = typeof cwd === 'string' && (/^[A-Za-z]:[\\/]/.test(cwd) || /^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+/.test(cwd));
  if (!driveAbs && !unc) {
    if (!cwdOk) return null;
    if (/^[A-Za-z]:(?![\\/])/.test(input) && cwd.slice(0, 2).toLowerCase() !== input.slice(0, 2).toLowerCase()) return null;
  }
  try {
    return driveAbs || unc ? path.win32.resolve(input) : path.win32.resolve(cwd, input);
  } catch {
    return null;
  }
}

function isUnc(abs) {
  return WINDOWS && /^\\\\/.test(abs);
}

// Resolve the nearest existing ancestor so not-yet-created files still follow directory links.
function realish(abs, seen = new Set(), depth = 0) {
  const mark = WINDOWS ? abs.toLowerCase() : abs;
  if (depth > 64 || seen.has(mark)) return abs;
  seen.add(mark);
  try {
    return cleanReal(fs.realpathSync.native(abs));
  } catch {}
  let link = null;
  try {
    if (fs.lstatSync(abs).isSymbolicLink()) link = cleanReal(fs.readlinkSync(abs));
  } catch {}
  if (link != null) {
    const target = PA.isAbsolute(link) ? link : PA.resolve(PA.dirname(abs), link);
    return realish(target, seen, depth + 1);
  }
  const parent = PA.dirname(abs);
  if (parent === abs) return abs;
  return PA.join(realish(parent, seen, depth + 1), PA.basename(abs));
}

function pathKey(cwd, input) {
  const abs = lexicalPath(cwd, input);
  if (!abs) return null;
  // UNC 走纯词法规范化：realpathSync 对不可达共享会同步阻塞。
  if (isUnc(abs)) return PA.normalize(abs).toLowerCase();
  try {
    const canonical = PA.normalize(realish(abs));
    return WINDOWS ? canonical.toLowerCase() : canonical;
  } catch {
    // An unreadable location is kept scoped to its lexical absolute directory, never a bare relative name.
    return WINDOWS ? abs.toLowerCase() : abs;
  }
}

export function createLeases() {
  // key = root\0vendor\0owner；同一 vendor 全宿主范围只允许一个放行（pending/active），
  // 同 root 同 vendor 的并发互斥由上层 dispatch 负责，这里不重复限制。
  const claims = new Map();
  const fileLeases = new Map();
  let order = 0;

  const keyOf = (root, vendor, owner) => root + '\0' + vendor + '\0' + owner;
  const rank = claim => claim.priority === HIGH ? 0 : 1;

  function grantOf(vendor) {
    for (const claim of claims.values()) if (claim.vendor === vendor && claim.state !== 'waiting') return claim;
    return null;
  }

  function bestWaiting(vendor) {
    let best = null;
    for (const claim of claims.values()) {
      if (claim.vendor !== vendor || claim.state !== 'waiting') continue;
      if (!best || rank(claim) < rank(best) || rank(claim) === rank(best) && claim.order < best.order) best = claim;
    }
    return best;
  }

  function schedule(vendor, now) {
    if (grantOf(vendor)) return;
    const next = bestWaiting(vendor);
    if (!next) return;
    next.state = 'pending';
    next.expiresAt = now + RESERVE_MS;
  }

  function sweep(now) {
    for (const [key, claim] of [...claims]) if (claim.expiresAt <= now) claims.delete(key);
    for (const [owner, lease] of [...fileLeases]) if (lease.expiresAt <= now) fileLeases.delete(owner);
    const waiting = new Set();
    for (const claim of claims.values()) if (claim.state === 'waiting') waiting.add(claim.vendor);
    for (const vendor of waiting) schedule(vendor, now);
  }

  function reserve({ root, owner, vendor, priority, now } = {}) {
    nonempty(root);
    nonempty(owner);
    nonempty(vendor);
    const wanted = priorityOf(priority);
    const t = timestamp(now);
    sweep(t);
    const grant = grantOf(vendor);
    if (grant && grant.owner !== owner) {
      // 已被别会话占用：只排队，绝不抢走已放行的预留或运行项；消息不带对方路径。
      const key = keyOf(root, vendor, owner);
      let mine = claims.get(key);
      if (!mine || mine.state !== 'waiting') {
        mine = { root, owner, vendor, priority: wanted, state: 'waiting', expiresAt: t + RESERVE_MS, order: ++order };
        claims.set(key, mine);
      } else {
        mine.priority = wanted;
        mine.expiresAt = t + RESERVE_MS;
      }
      return grant.state === 'active' ? `${vendor} 正在运行，已进入等待队列` : `${vendor} 已被预留，已进入等待队列`;
    }
    if (grant && grant.owner === owner) {
      // 同一 owner 重复预留 = 预留心跳：续期，不改变状态。
      grant.priority = wanted;
      grant.expiresAt = t + (grant.state === 'pending' ? RESERVE_MS : RUN_MS);
      if (grant.state === 'pending') return '';
      return '';
    }
    const key = keyOf(root, vendor, owner);
    let claim = claims.get(key);
    if (claim && claim.state === 'waiting') {
      claim.priority = wanted;
      claim.expiresAt = t + RESERVE_MS;
    } else {
      claim = { root, owner, vendor, priority: wanted, state: 'waiting', expiresAt: t + RESERVE_MS, order: ++order };
      claims.set(key, claim);
    }
    schedule(vendor, t);
    return claim.state === 'pending' ? '' : `${vendor} 正忙，已进入等待队列`;
  }

  function renewFiles(owner, now) {
    const lease = fileLeases.get(owner);
    if (lease) lease.expiresAt = Math.max(lease.expiresAt, now + FILE_MS);
  }

  function active({ root, owner, vendor, now } = {}) {
    nonempty(root);
    nonempty(owner);
    nonempty(vendor);
    const t = timestamp(now);
    sweep(t);
    let claim = claims.get(keyOf(root, vendor, owner));
    if (!claim) {
      const handover = grantOf(vendor);
      if (handover?.root === root && handover.state === 'pending' && handover.owner === 'reserve:' + root + ':' + vendor) {
        claims.delete(keyOf(root, vendor, handover.owner));
        handover.owner = owner;
        claims.set(keyOf(root, vendor, owner), handover);
        claim = handover;
      }
    }
    if (!claim) return '供应商租约已过期，请重新预留';
    if (claim.state === 'waiting') return `${vendor} 仍在排队，请稍后重试`;
    claim.state = 'active';
    claim.expiresAt = Math.max(claim.expiresAt, t + RUN_MS);
    renewFiles(owner, t);
    return '';
  }

  function files({ root, owner, cwd, paths, now } = {}) {
    nonempty(root);
    nonempty(owner);
    if (!Array.isArray(paths)) throw new TypeError('文件路径列表无效');
    const t = timestamp(now);
    sweep(t);
    const keys = new Set();
    for (const entry of paths) {
      const key = pathKey(cwd, entry);
      if (key) keys.add(key);
    }
    if (!keys.size) return '';
    for (const [other, lease] of fileLeases) {
      if (other === owner) continue;
      for (const key of keys) if (lease.keys.has(key)) return '目标文件正由其他成员修改，请稍后重试';
    }
    const existing = fileLeases.get(owner);
    if (existing) {
      existing.root = root;
      for (const key of keys) existing.keys.add(key);
      existing.expiresAt = Math.max(existing.expiresAt, t + FILE_MS);
    } else {
      fileLeases.set(owner, { root, keys, expiresAt: t + FILE_MS });
    }
    return '';
  }

  function release(owner) {
    // 不在此用墙钟提升等待者：补位统一由下次调用的 sweep(now) 按调用方逻辑时钟完成，
    // 否则逻辑时间驱动的调用方会把刚提升的 pending 立即扫成过期。
    for (const [key, claim] of [...claims]) if (claim.owner === owner) claims.delete(key);
    fileLeases.delete(owner);
  }

  function busy(root, now) {
    nonempty(root);
    const t = timestamp(now);
    sweep(t);
    const vendors = new Set();
    for (const claim of claims.values()) if (claim.root !== root && claim.state !== 'waiting') vendors.add(claim.vendor);
    return [...vendors];
  }

  return { reserve, active, files, release, busy };
}

export function writePaths(name, args) {
  if (!args || typeof args !== 'object') return [];
  if (name === 'write' || name === 'edit') {
    const target = args.file_path ?? args.filePath ?? args.path;
    return typeof target === 'string' && target ? [target] : [];
  }
  if (name !== 'apply_patch') return [];
  const patch = args.input ?? args.patch ?? args.text;
  if (typeof patch !== 'string') return [];
  const paths = [];
  for (const line of patch.split(/\r?\n/)) {
    const hit = /^\*\*\* (?:Add File|Update File|Delete File|Move to):[ \t]*(.*?)[ \t]*$/.exec(line);
    if (hit?.[1] && !paths.includes(hit[1])) paths.push(hit[1]);
  }
  return paths;
}
