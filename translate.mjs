import {execFile} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const worker = fileURLToPath(new URL('./tools/translate.py', import.meta.url))
const ENV = 'DSH_WORKGROUP_TRANSLATION'
const BATCH = 24
const MAX_CACHE = 300
const TIMEOUT = 30000
const RETRY_DELAY = 60000
const translations = new Map()
let active = false
let retryAt = 0

function textSetting(value) {
  return typeof value === 'string' && value.length <= 4096 && !/[\0\r\n]/.test(value) ? value.trim() : ''
}

function modelDirectory(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) return ''
  try {
    const root = fs.realpathSync(value)
    if (!fs.statSync(root).isDirectory()) return ''
    const assets = path.join(root, 'translate-en_zh-1_9')
    if (!fs.statSync(assets).isDirectory()) return ''
    if (!fs.statSync(path.join(assets, 'sentencepiece.model')).isFile()) return ''
    if (!fs.statSync(path.join(assets, 'model')).isDirectory()) return ''
    const lib = path.join(root, 'lib')
    if (fs.existsSync(lib) && !fs.statSync(lib).isDirectory()) return ''
    return root
  } catch {
    return ''
  }
}

function nativeExecutable(file) {
  try {
    if (!fs.statSync(file).isFile()) return false
    if (process.platform !== 'win32') fs.accessSync(file, fs.constants.X_OK)
    const fd = fs.openSync(file, 'r')
    const bytes = Buffer.alloc(4)
    let size = 0
    try {
      size = fs.readSync(fd, bytes, 0, bytes.length, 0)
    } finally {
      fs.closeSync(fd)
    }
    if (size < 4) return false
    if (process.platform === 'win32') return bytes[0] === 0x4d && bytes[1] === 0x5a
    if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return true
    return [0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xbebafeca].includes(bytes.readUInt32BE(0))
  } catch {
    return false
  }
}

function pythonExecutable(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) return ''
  try {
    const file = fs.realpathSync(value)
    if (!/^python(?:\d+(?:\.\d+)*)?(?:\.exe)?$/i.test(path.basename(file))) return ''
    return nativeExecutable(file) ? file : ''
  } catch {
    return ''
  }
}

function config() {
  const fromEnv = name => textSetting(process.env[`${ENV}_${name}`])
  let python = fromEnv('PYTHON')
  let modelDir = fromEnv('MODEL_DIR')
  if (!python || !modelDir) {
    let saved = {}
    try {
      const file = path.join(os.homedir(), '.dsh-workgroup', 'translation.json')
      if (fs.statSync(file).size <= 65536) {
        const value = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (value && typeof value === 'object' && !Array.isArray(value)) saved = value
      }
    } catch {}
    python ||= textSetting(saved.python)
    modelDir ||= textSetting(saved.modelDir)
  }
  python = pythonExecutable(python)
  modelDir = modelDirectory(modelDir)
  if (!python || !modelDir) return null
  const rawTimeout = process.env[`${ENV}_TIMEOUT_MS`]
  const parsed = rawTimeout?.trim() ? Math.trunc(Number(rawTimeout)) : NaN
  const timeout = Number.isFinite(parsed) && parsed > 0 ? Math.min(TIMEOUT, Math.max(100, parsed)) : TIMEOUT
  return {python, modelDir, timeout}
}

export function chinese(members, messages) {
  const batch = new Set()
  function add(obj, key) {
    if (!obj || typeof obj !== 'object') return
    const s = obj[key]
    if (typeof s !== 'string') return
    const text = s.replace(/```[\s\S]*?(?:```|$)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim().split(/\n/).find(x => x.trim() && !/^\s*[|{}]/.test(x))?.slice(0, 330)
    if (!text || !/[a-z]{2}/i.test(text) || ((text.match(/[一-龥]/g) || []).length >= 3 && !/[a-z]+(?: +[a-z]+){5}/i.test(text))) return
    if (translations.has(text)) obj[key + 'Zh'] = translations.get(text)
    else if (batch.size < BATCH) batch.add(text)
  }
  for (const message of (Array.isArray(messages) ? messages : []).slice().reverse()) {
    if (message?.kind === 'agent') add(message, 'text')
  }
  for (const member of (Array.isArray(members) ? members : [])) {
    if (!member || typeof member !== 'object') continue
    for (const key of ['duty', 'focus', 'next', 'latest']) add(member, key)
    for (const task of (Array.isArray(member.plan) ? member.plan : [])) add(task, 'label')
  }
  if (!batch.size || active || Date.now() < retryAt) return
  const settings = config()
  if (!settings) return
  active = true
  const keys = [...batch]
  let child
  let settled = false
  function finish(error, stdout) {
    if (settled) return
    settled = true
    active = false
    try {
      if (error) throw error
      const rows = JSON.parse(String(stdout).trim())
      if (!Array.isArray(rows) || rows.length !== keys.length) throw Error('translation')
      rows.forEach((value, index) => {
        translations.set(keys[index], typeof value === 'string' && /[一-龥]/.test(value) ? value : '')
      })
      while (translations.size > MAX_CACHE) translations.delete(translations.keys().next().value)
    } catch {
      retryAt = Date.now() + RETRY_DELAY
    }
  }
  try {
    child = execFile(settings.python, ['-I', '-B', worker, settings.modelDir], {
      windowsHide: true, timeout: settings.timeout, maxBuffer: 262144, shell: false, encoding: 'utf8',
    }, finish)
    child.stdin?.on('error', () => {})
    child.stdin?.end(JSON.stringify(keys), 'utf8')
  } catch (error) {
    try { child?.kill() } catch {}
    finish(error, '')
  }
}
