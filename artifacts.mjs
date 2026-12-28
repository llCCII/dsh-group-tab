import { lstatSync, realpathSync, statSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'

const LIMIT = 40
const PRIVATE_DIRS = new Set([
  '.git', '.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.config',
  '.claude', '.codex', '.local',
])
const PRIVATE_NAMES = new Set([
  '.npmrc', '.yarnrc', '.pypirc', '.netrc', '_netrc', '.git-credentials',
  '.gitconfig', '.htpasswd', '.envrc', '.bash_history', '.zsh_history',
  '.psql_history', '.mysql_history', '.python_history', '.node_repl_history',
  'authorized_keys', 'known_hosts', 'cookies', 'cookies.sqlite', 'login data',
  'local state', 'key4.db', 'key3.db', 'logins.json', '.claude.json',
])
const PRIVATE_EXTS = new Set([
  '.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.kdbx', '.ppk',
  '.gpg', '.asc', '.age', '.npmrc', '.pypirc',
])
const PRIVATE_STEM = /^(?:.*[._-])?(?:secrets?|credentials?|passwords?|passwd|tokens?|api[_-]?keys?|access[_-]?keys?|private[_-]?keys?|access[_-]?tokens?|refresh[_-]?tokens?|auth[_-]?tokens?|gh[_-]?tokens?)(?:\.[a-z0-9_-]+){0,3}$/i
const PRIVATE_KEY = /^id_(?:rsa|dsa|ecdsa|ed25519)(?:\..+)?$/i

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = value => typeof value === 'string' && value.trim().length > 0
const stamp = event => {
  const n = typeof event?.time === 'number' ? event.time
    : typeof event?.time === 'string' && event.time.trim() ? Number(event.time) : NaN
  return Number.isFinite(n) && n >= 0 ? n : null
}

function argsOf(raw) {
  let value = raw
  for (let i = 0; i < 2 && typeof value === 'string'; i++) {
    try { value = JSON.parse(value) } catch { return null }
  }
  return record(value) ? value : null
}

// Only explicit file destinations count as assistant links; ordinary web/relative links do not.
function isExplicitFile(value) {
  return /^(?:[\\/]|\.{1,2}[\\/]|[a-z]:[\\/])/i.test(value)
}

function resolveLink(raw) {
  if (!text(raw) || /[\x00-\x1f\x7f]/.test(raw) || !isExplicitFile(raw) || raw.includes('?')) return null
  const hash = raw.indexOf('#')
  if (hash >= 0) raw = raw.slice(0, hash)
  try { raw = decodeURIComponent(raw) } catch { return null }
  raw = raw.replace(/:\d+(?::\d+|-\d+)?$/, '')
  if (!text(raw) || /[\x00-\x1f\x7f?]/.test(raw) || !isExplicitFile(raw)) return null
  return raw
}

function isPrivate(candidate) {
  const parts = candidate.replaceAll('\\', '/').split('/').filter(Boolean)
  const normalized = parts.map(part => part.toLowerCase().replace(/[. ]+$/g, ''))
  if (normalized.some(part => PRIVATE_DIRS.has(part))) return true
  const name = normalized.at(-1) || ''
  if (PRIVATE_NAMES.has(name) || /^\.env(?:rc)?(?:\.|$)/.test(name)) return true
  if (PRIVATE_KEY.test(name) && !/\.pub$/i.test(name)) return true
  for (const part of name.split('.').slice(1)) if (PRIVATE_EXTS.has(`.${part}`)) return true
  return PRIVATE_STEM.test(name) || /^service[-_]?account(?:[-_.].*)?\.json$/i.test(name)
}

// Include equal paths here; a directory is rejected by the regular-file check below.
function inside(root, child) {
  const rel = relative(root, child)
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

function checkSymlinks(base, target) {
  const rel = relative(base, target)
  let cursor = base
  for (const part of rel.split(sep).filter(Boolean)) {
    cursor = join(cursor, part)
    if (lstatSync(cursor).isSymbolicLink()) return false
  }
  return true
}

function resolveArtifact(raw, rootAbs, rootReal, linked) {
  if (!text(raw) || raw.length > 32767 || /[\x00-\x1f\x7f]/.test(raw)) return null
  if (linked && (raw.includes('?') || !isExplicitFile(raw) || /^[a-z]:(?![\\/])/i.test(raw))) return null
  // Drive-relative and alternate-data-stream paths do not name an ordinary workspace file.
  if (process.platform === 'win32' && ( /^[a-z]:(?![\\/])/i.test(raw) || raw.indexOf(':', 2) >= 0 )) return null

  let lexical
  try { lexical = resolve(rootAbs, raw) } catch { return null }
  if (!inside(rootAbs, lexical) && !inside(rootReal, lexical)) return null

  const base = inside(rootAbs, lexical) ? rootAbs : rootReal
  let actual
  try {
    if (!checkSymlinks(base, lexical)) return null
    actual = realpathSync(lexical)
    if (!inside(rootReal, actual)) return null
    const rel = relative(rootReal, actual)
    if (isPrivate(relative(base, lexical)) || isPrivate(raw) || isPrivate(rel)) return null
    const info = lstatSync(actual)
    if (!info.isFile() || !Number.isSafeInteger(info.size) || info.size < 0) return null
    return {
      abs: actual,
      path: rel.split(sep).join('/'),
      name: basename(actual),
      size: info.size,
      mtime: Number.isFinite(info.mtimeMs) ? Math.trunc(info.mtimeMs) : 0,
    }
  } catch {
    return null
  }
}

const blank = value => value.replace(/[^\n]/g, ' ')

// Links in code examples are not delivered file links.
function maskMarkdown(textValue) {
  const lines = textValue.match(/[^\n]*\n|[^\n]+$/g) || []
  let fence = null
  let visible = ''
  for (const line of lines) {
    const newline = line.endsWith('\n') ? '\n' : ''
    const content = newline ? line.slice(0, -1) : line
    const marker = content.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    let code = false
    if (!fence) {
      if (marker && !(marker[1][0] === '`' && marker[2].includes('`'))) {
        fence = marker[1]
        code = true
      }
    } else {
      code = true
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null
    }
    visible += code ? blank(content) + newline : line
  }

  const chars = [...visible]
  const failed = new Set()
  for (let i = 0; i < chars.length;) {
    if (chars[i] !== '`') { i++; continue }
    let size = 1
    while (chars[i + size] === '`') size++
    if (failed.has(size)) { i += size; continue }
    let j = i + size
    let close = -1
    while (j < chars.length) {
      const k = visible.indexOf('`', j)
      if (k < 0) break
      let run = 1
      while (visible[k + run] === '`') run++
      if (run === size) { close = k + run; break }
      j = k + run
    }
    if (close < 0) { failed.add(size); i += size; continue }
    for (let k = i; k < close; k++) if (chars[k] !== '\n') chars[k] = ' '
    i = close
  }
  return chars.join('')
}

function readLink(markdown, start) {
  let i = start
  while (markdown[i] === ' ' || markdown[i] === '\t') i++
  if (markdown[i] === '<') {
    i++
    let destination = ''
    for (; i < markdown.length && markdown[i] !== '\n'; i++) {
      if (markdown[i] === '>' && markdown[i - 1] !== '\\') break
      destination += markdown[i]
    }
    if (markdown[i] !== '>') return null
    i++
    const fragment = markdown.slice(i).match(/^:\d+(?::\d+|-\d+)?/)
    if (fragment) {
      destination += fragment[0]
      i += fragment[0].length
    }
    while (markdown[i] === ' ' || markdown[i] === '\t' || markdown[i] === '\n') i++
    if (markdown[i] === '"' || markdown[i] === "'") {
      const quote = markdown[i++]
      while (i < markdown.length && markdown[i] !== quote) i++
      if (markdown[i] !== quote) return null
      i++
      while (markdown[i] === ' ' || markdown[i] === '\t' || markdown[i] === '\n') i++
    }
    return markdown[i] === ')' ? destination : null
  }

  let destination = ''
  let depth = 0
  for (; i < markdown.length; i++) {
    const ch = markdown[i]
    if (ch === ')' && depth === 0) return destination
    if (ch === '(') { depth++; destination += ch; continue }
    if (ch === ')') { depth--; destination += ch; continue }
    if (/\s/.test(ch)) break
    destination += ch
  }
  return null
}

function linksOf(markdown) {
  const visible = maskMarkdown(markdown)
  const links = []
  const pattern = /!?\[[^\]\n]*\]\(/g
  for (let match; (match = pattern.exec(visible));) {
    let slash = 0
    for (let i = match.index - 1; i >= 0 && visible[i] === '\\'; i--) slash++
    if (slash % 2) continue
    const destination = readLink(visible, pattern.lastIndex)
    if (destination !== null) links.push(destination)
  }
  return links
}

/**
 * Collect metadata only for safely delivered workspace artifacts. Never read file contents
 * or enumerate directories. `path` is canonical and relative to `cwd`; `type` records the
 * delivery evidence; `version` is a metadata revision (`mtimeMs-size`).
 */
export async function artifacts(events, cwd, sid) {
  if (!Array.isArray(events) || !events.length || !text(cwd) || !text(sid) || cwd.includes('\0')) return []

  const rootAbs = resolve(cwd)
  let rootReal
  try {
    rootReal = realpathSync(rootAbs)
    if (!statSync(rootReal).isDirectory()) return []
  } catch {
    return []
  }

  const calls = new Map()
  const conflicts = new Set()
  const failed = new Set()
  const found = new Map()
  let order = 0

  const rememberCall = (id, name, rawArgs) => {
    if (!text(id) || !text(name) || conflicts.has(id)) return
    const args = argsOf(rawArgs)
    if (calls.has(id)) {
      const prior = calls.get(id)
      if (prior.name !== name) {
        calls.delete(id)
        conflicts.add(id)
        return
      }
      if (!prior.args && args) prior.args = args
      return
    }
    calls.set(id, { name, args })
  }

  const add = (info, type, at) => {
    if (!info) return
    const key = process.platform === 'win32' ? info.abs.toLowerCase() : info.abs
    const prior = found.get(key)
    if (prior) {
      prior.at = Math.max(prior.at, at)
      prior.order = ++order
      if (type === 'present') prior.type = 'present'
      return
    }
    found.set(key, { info, type, at, order: ++order })
  }

  for (const event of events) {
    if (!record(event)) continue
    const data = event.data
    if (!record(data)) continue
    if (event.type === 'tool/call') {
      const id = text(data.callId) ? data.callId : text(data.id) ? data.id : null
      rememberCall(id, data.name, data.arguments ?? data.input ?? data.args)
    } else if (event.type === 'assistant/message' && !data.interrupted && record(data.message)) {
      const content = data.message.content
      if (Array.isArray(content)) for (const block of content) {
        if (record(block) && block.type === 'tool-call') {
          const id = text(block.callId) ? block.callId : text(block.id) ? block.id : null
          rememberCall(id, block.name, block.arguments ?? block.input ?? block.args)
        }
      }
    } else if (event.type === 'tool/result') {
      const message = record(data.message) ? data.message : {}
      const id = text(message.toolCallId) ? message.toolCallId : text(data.toolCallId) ? data.toolCallId : null
      const result = record(data.result) ? data.result : {}
      const error = Boolean(data.error || data.isError === true || data.ok === false || data.success === false
        || ['error', 'failed'].includes(data.status) || message.isError === true || message.error
        || message.ok === false || message.success === false || ['error', 'failed'].includes(message.status)
        || result.isError === true || result.error || result.ok === false || result.success === false)
      if (id && error) failed.add(id)
    }
  }

  for (const event of events) {
    if (!record(event)) continue
    const data = event.data
    if (!record(data)) continue
    if (event.type === 'tool/result') {
      const message = record(data.message) ? data.message : {}
      const id = text(message.toolCallId) ? message.toolCallId : text(data.toolCallId) ? data.toolCallId : null
      if (!id) continue
      const result = record(data.result) ? data.result : {}
      const error = Boolean(data.error || data.isError === true || data.ok === false || data.success === false
        || ['error', 'failed'].includes(data.status) || message.isError === true || message.error
        || message.ok === false || message.success === false || ['error', 'failed'].includes(message.status)
        || result.isError === true || result.error || result.ok === false || result.success === false)
      if (error) continue
      const call = calls.get(id)
      if (!call || call.name !== 'present' || conflicts.has(id) || failed.has(id) || !call.args) continue
      if (!Array.isArray(call.args.files) || !call.args.files.length) continue
      const resolved = []
      for (const file of call.args.files) {
        if (!record(file) || !text(file.path)) { resolved.length = 0; break }
        const info = resolveArtifact(file.path, rootAbs, rootReal, false)
        if (!info) { resolved.length = 0; break }
        resolved.push(info)
      }
      if (!resolved.length) continue
      const at = stamp(event) ?? 0
      for (const info of resolved) add(info, 'present', at)
    }

    if (event.type === 'assistant/message') {
      const message = record(data.message) ? data.message : null
      if (!message || data.interrupted || message.interrupted) continue
      if (message.role && message.role !== 'assistant') continue
      const source = record(message.source) ? message.source : record(data.source) ? data.source : null
      if (source && source.kind !== undefined && source.kind !== 'model') continue
      const blocks = Array.isArray(message.content)
        ? message.content : typeof message.content === 'string' ? [message.content] : []
      if (blocks.some(block => record(block) && ['tool-call', 'tool_use'].includes(block.type))) continue
      const textBlocks = blocks.map(block => typeof block === 'string' ? block : record(block) && block.type === 'text' ? block.text : null)
      const markdown = textBlocks.filter(value => typeof value === 'string').join('\n')
      if (!markdown) continue
      const at = stamp(event) ?? 0
      for (const destination of linksOf(markdown)) {
        const raw = resolveLink(destination)
        if (raw === null) continue
        const info = resolveArtifact(raw, rootAbs, rootReal, true)
        if (info) add(info, 'link', at)
      }
    }
  }

  return [...found.values()].sort((a, b) => b.at - a.at || b.order - a.order).slice(0, LIMIT).map(entry => ({
    path: entry.info.path,
    name: entry.info.name,
    size: entry.info.size,
    at: entry.at,
    sid,
    type: entry.type,
    version: `${entry.info.mtime}-${entry.info.size}`,
  }))
}

// 每人先取最新一条，再按时间填满余位。超过容量时按最新记录取舍。
export function recentArtifacts(files, limit = 60) {
  const sorted = [...files].sort((a,b) => b.at - a.at)
  const seen = new Set(), keep = new Set()
  for (const file of sorted) {
    if (keep.size >= limit) break
    if (seen.has(file.sid)) continue
    seen.add(file.sid)
    keep.add(file)
  }
  for (const file of sorted) {
    if (keep.size >= limit) break
    keep.add(file)
  }
  return sorted.filter(file => keep.has(file)).slice(0, limit)
}
