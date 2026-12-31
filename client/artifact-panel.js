// client/artifact-panel.js
// 独立成果视图：按群筛选、按类型分类、按证据展示元数据；预览与桌面打开分离。
// 纯 ESM / 零依赖 / 无 JSX；由调用方注入 React：createArtifactPanel(React)。
// 契约：props = { groupId, files, onPreview, onOpenFile, onOpenFolder, onCopyPath, onLocate }
// - files 以调用方按当前群筛过的记录为基础，本组件再剔除显式带异群标识的记录。
// - 所有回调都传入原文件记录对象本身，不改写、不复制、不编造字段。
// - 不访问文件系统、不发网络请求、不拼外部 URL；预览/打开等全部经调用方回调。
// - 预览只算预览，不会显示成“已在桌面打开”；桌面打开只在 onOpenFile 成功后报告。
// - 阶段（过程/候选/最终）只在记录有明确依据时显示，不按时间、顺序或版本推断“最新即最终”。

export const ARTIFACT_PANEL_VERSION = 1;

export const ARTIFACT_CATEGORIES = Object.freeze([
  { key: 'document', label: '文档' },
  { key: 'image', label: '图片' },
  { key: 'spreadsheet', label: '表格' },
  { key: 'code', label: '代码' },
  { key: 'other', label: '其他' },
]);

const GROUP_KEYS = ['groupId', 'root', 'gid', 'roomId', 'group'];
const TARGET_GROUP_KEYS = ['toGroup', 'targetGroup', 'targetGroupId'];

const EXTENSIONS = {
  document: new Set(['pdf', 'doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'markdown', 'tex', 'pages', 'wps']),
  image: new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'tif', 'tiff', 'avif', 'ico', 'heic', 'heif']),
  spreadsheet: new Set(['xls', 'xlsx', 'xlsm', 'xlsb', 'csv', 'tsv', 'ods', 'numbers']),
  code: new Set([
    'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'json', 'jsonc', 'html', 'htm', 'css', 'scss', 'sass', 'less',
    'py', 'java', 'kt', 'kts', 'scala', 'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'cs', 'go', 'rs', 'rb', 'php',
    'swift', 'm', 'mm', 'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'cmd', 'sql', 'yaml', 'yml', 'xml', 'toml',
    'ini', 'cfg', 'conf', 'vue', 'svelte', 'astro', 'gradle', 'proto', 'graphql', 'gql', 'dockerfile', 'makefile',
  ]),
};

const CALLBACK_LABELS = {
  preview: '预览',
  openFile: '桌面打开',
  openFolder: '打开文件夹',
  copyPath: '复制路径',
  locate: '消息定位',
};

const ACTION_LABELS = {
  preview: '预览',
  openFile: '桌面打开',
  openFolder: '打开文件夹',
  copyPath: '复制路径',
  locate: '定位原消息',
};

const ERROR_FALLBACK = {
  preview: '预览失败',
  openFile: '桌面打开失败',
  openFolder: '打开文件夹失败',
  copyPath: '复制路径失败',
  locate: '定位原消息失败',
};

const ARTIFACT_CSS = `
.wgap{--wgap-bg:#ffffff;--wgap-fg:#1f2328;--wgap-muted:#59636e;--wgap-line:#d0d7de;--wgap-soft:#f6f8fa;--wgap-accent:#0969da;--wgap-danger:#b42318;--wgap-warn:#9a6700;--wgap-warn-bg:#fff8c5;--wgap-ok:#1a7f37;--wgap-focus:#0969da;box-sizing:border-box;width:100%;max-width:420px;color:var(--wgap-fg);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;font-size:13px;line-height:1.5;overflow-wrap:anywhere}
.wgap *{box-sizing:border-box}
.wgap-title{margin:0 0 4px;font-size:15px;line-height:1.35}
.wgap-sub{margin:0;color:var(--wgap-muted);font-size:12px}
.wgap-notice,.wgap-status,.wgap-preview,.wgap-empty{margin:8px 0;padding:8px 10px;border:1px solid var(--wgap-line);border-radius:6px;background:var(--wgap-soft)}
.wgap-notice[data-callbacks-missing]{border-color:var(--wgap-warn);background:var(--wgap-warn-bg);color:var(--wgap-fg)}
.wgap-status[data-state="error"],.wgap-status[data-state="stale"],.wgap-preview[data-preview-error]{border-color:var(--wgap-danger)}
.wgap-status[data-state="ok"]{border-color:var(--wgap-ok)}
.wgap-status[data-state="pending"]{color:var(--wgap-muted)}
.wgap-preview-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px;justify-content:space-between;margin-bottom:6px}
.wgap-preview-name{font-weight:600}
.wgap-badge{display:inline-block;margin:0 4px 2px 0;padding:1px 6px;border:1px solid var(--wgap-line);border-radius:999px;font-size:11px;line-height:1.5;background:var(--wgap-bg);color:var(--wgap-muted)}
.wgap-badge[data-stage="final"]{border-color:var(--wgap-ok);color:var(--wgap-ok)}
.wgap-badge[data-stage="candidate"]{border-color:var(--wgap-accent);color:var(--wgap-accent)}
.wgap-badge[data-stage="process"]{border-color:var(--wgap-line);color:var(--wgap-fg)}
.wgap-badge[data-stale="true"]{border-color:var(--wgap-danger);color:var(--wgap-danger)}
.wgap-preview-media{display:block;max-width:100%;height:auto;margin:4px 0;border-radius:4px;background:var(--wgap-bg)}
.wgap-preview-text{margin:4px 0 0;padding:8px;max-width:100%;max-height:320px;overflow:auto;white-space:pre-wrap;word-break:break-word;background:var(--wgap-bg);border:1px solid var(--wgap-line);border-radius:4px;font:12px/1.45 ui-monospace,SFMono-Regular,Consolas,monospace}
.wgap-section{margin:12px 0 0}
.wgap-section-title{margin:0 0 6px;padding-bottom:4px;border-bottom:1px solid var(--wgap-line);font-size:12px;font-weight:600;color:var(--wgap-muted)}
.wgap-card{margin:0 0 8px;padding:9px 10px;border:1px solid var(--wgap-line);border-radius:6px;background:var(--wgap-bg)}
.wgap-card[data-stale="true"]{border-color:var(--wgap-danger)}
.wgap-card-head{display:flex;flex-wrap:wrap;align-items:center;gap:4px}
.wgap-name{margin:0;font-size:13px;line-height:1.4;font-weight:600;min-width:0;word-break:break-all}
.wgap-path{margin:2px 0 6px;color:var(--wgap-muted);font-size:11px;word-break:break-all}
.wgap-meta{margin:0;display:grid;grid-template-columns:minmax(0,1fr);gap:2px}
.wgap-meta-row{display:flex;flex-wrap:wrap;gap:4px;min-width:0;font-size:12px}
.wgap-meta-row dt{margin:0;color:var(--wgap-muted);flex:0 0 auto}
.wgap-meta-row dd{margin:0;min-width:0;word-break:break-all}
.wgap-stale-note{margin:6px 0 0;color:var(--wgap-danger);font-size:12px}
.wgap-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.wgap button{font:inherit;font-size:12px;line-height:1.4;min-height:28px;padding:4px 8px;border:1px solid var(--wgap-line);border-radius:5px;background:var(--wgap-bg);color:var(--wgap-fg);cursor:pointer}
.wgap button:hover:not(:disabled){background:var(--wgap-soft)}
.wgap button:focus-visible{outline:2px solid var(--wgap-focus);outline-offset:1px}
.wgap button:disabled{opacity:.55;cursor:not-allowed}
.wgap-empty{margin:10px 0 0;color:var(--wgap-muted)}
@media (prefers-color-scheme: dark){.wgap{--wgap-bg:#0d1117;--wgap-fg:#e6edf3;--wgap-muted:#9198a1;--wgap-line:#30363d;--wgap-soft:#161b22;--wgap-accent:#4493f8;--wgap-danger:#ff7b72;--wgap-warn:#d29922;--wgap-warn-bg:#2b2111;--wgap-ok:#3fb950;--wgap-focus:#4493f8}}
@media (max-width:360px){.wgap{padding:0 2px}.wgap-actions{gap:4px}.wgap button{flex:1 1 auto}}
`;

function textOf(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'boolean') return v ? 'true' : '';
  if (typeof v === 'object') {
    const name = textOf(v.name) || textOf(v.title) || textOf(v.id) || textOf(v.label);
    return name;
  }
  return '';
}

function firstText(...values) {
  for (const v of values) {
    const s = textOf(v).trim();
    if (s !== '') return s;
  }
  return '';
}

function finiteNumber(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function pad2(n) { return n < 10 ? '0' + n : String(n); }

function formatTime(value) {
  const ms = finiteNumber(value);
  if (ms === null) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function baseName(path) {
  const s = textOf(path);
  if (!s) return '';
  const parts = s.split(/[\\/]/);
  return parts[parts.length - 1] || '';
}

function extOf(file) {
  const raw = firstText(file && file.name, baseName(file && (file.path || file.file)));
  const base = baseName(raw).toLowerCase();
  if (!base) return '';
  if (base === 'dockerfile' || base === 'makefile') return base;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1);
}

export function classifyArtifact(file) {
  const ext = extOf(file);
  if (!ext) return 'other';
  if (EXTENSIONS.document.has(ext)) return 'document';
  if (EXTENSIONS.image.has(ext)) return 'image';
  if (EXTENSIONS.spreadsheet.has(ext)) return 'spreadsheet';
  if (EXTENSIONS.code.has(ext)) return 'code';
  return 'other';
}

function explicitGroupOf(node, keys) {
  if (!node || typeof node !== 'object') return null;
  for (const k of keys) {
    if (!Object.prototype.hasOwnProperty.call(node, k)) continue;
    const v = node[k];
    if (v === undefined || v === null || v === '') continue;
    if (typeof v === 'object') continue;
    const s = String(v).trim();
    if (s !== '') return s;
  }
  return null;
}

// 显式异群记录：只有记录自身携带群标识且与当前群不一致才剔除；无群标识的记录沿用调用方已筛结果。
export function isForeignRecord(file, gid) {
  const own = explicitGroupOf(file, GROUP_KEYS);
  if (own !== null && own !== gid) return true;
  const target = explicitGroupOf(file, TARGET_GROUP_KEYS);
  if (target !== null && target !== gid) return true;
  return false;
}

export function withTrace(file, crew, name) {
  const path = s => String(s || '').replaceAll('\\','/').replace(/^\.\//,'');
  const gid = crew?.root || file.groupId;
  const allowed = row => row && (!gid || !isForeignRecord(row,gid));
  const trace = !crew?.blind && allowed(file) ? crew : null;
  const history = (trace?.artifacts || []).filter(a=>allowed(a) && a.path && path(a.path)===path(file.path));
  let revisionChange=history.length>1?'unverified':history.length?'single':'none';
  const revisions = history.map((a,i)=>{
    const label=String(a.version||'未记录版本'),prev=history[i+1];
    if(!Number.isSafeInteger(a.revision)||a.revision<2||prev?.revision!==a.revision-1)return label;
    const hashed=[a,prev].every(x=>typeof x.digest==='string'&&/^[a-f0-9]{64}$/.test(x.digest));
    if(i===0&&hashed)revisionChange=a.digest===prev.digest?'same':'changed';
    const diff=[a,prev].every(x=>Number.isSafeInteger(x.size)&&x.size>=0)?a.size-prev.size:null;
    const content=hashed?(a.digest===prev.digest?'内容相同':'内容不同'):'内容未核对';
    return label+' · 相比 v'+prev.revision+'：'+content+(diff===null?'':'，大小变化 '+(diff>0?'+':'')+diff+' B');
  });
  const taskId = file.taskId || file.task?.id;
  const task = taskId && trace?.tasks?.find(t=>allowed(t)&&t.id===taskId);
  return {...file,authorName:file.sid?name(file.sid):file.authorName,revisions,revisionChange,
    task:task?{id:task.id,title:task.title}:file.task,
    audit:task?[task.state,task.reviewBy?.sid?name(task.reviewBy.sid):'',task.review].filter(Boolean).join(' · '):''};
}
function authorOf(file) {
  return firstText(file.authorName, file.sid, file.author, file.owner, file.ownerId, file.createdBy);
}

function taskOf(file) {
  const title = firstText(file.taskTitle);
  const task = file.task;
  if (task && typeof task === 'object') {
    const t = firstText(task.title, task.name);
    const id = firstText(task.id, file.taskId);
    if (t && id && t !== id) return `${t} · ${id}`;
    if (t) return t;
    if (id) return id;
  }
  const t = firstText(task);
  const id = firstText(file.taskId);
  if (t && id && t !== id) return `${t} · ${id}`;
  if (t) return t;
  if (id) return id;
  return title;
}

function messageRefOf(file) {
  return firstText(file.messageId, file.messageRef, file.msgId, file.ref, file.sourceMessageId);
}

function normalizeStage(raw) {
  const k = raw.trim().toLowerCase();
  if (['final', '最终', '最终版', '定稿', '已定稿', 'final-version', 'final_version'].includes(k)) return { key: 'final', label: '最终' };
  if (['candidate', '候选', '候选版', '待定', 'candidate-version', 'candidate_version'].includes(k)) return { key: 'candidate', label: '候选' };
  if (['process', 'draft', 'working', 'in_progress', 'in-progress', 'wip', '过程', '过程稿', '草稿', '中间稿', '进行中', 'process-version'].includes(k)) return { key: 'process', label: '过程' };
  return { key: 'other', label: raw.trim() };
}

// 阶段只认显式证据；绝不从 version 大小、时间、列表顺序或 type=present/link 推断“最终”。
export function stageOf(file) {
  const explicit = firstText(file.stage, file.artifactStage, file.phase, file.deliveryStage);
  if (explicit) return normalizeStage(explicit);
  if (file.isFinal === true || file.final === true || file.finalVersion === true) return { key: 'final', label: '最终' };
  if (file.isCandidate === true || file.candidate === true) return { key: 'candidate', label: '候选' };
  if (file.isProcess === true || file.isDraft === true || file.draft === true || file.process === true) return { key: 'process', label: '过程' };
  const statusLike = firstText(file.status, file.role);
  if (statusLike) return normalizeStage(statusLike);
  return null;
}

function staleOf(file) {
  const version = firstText(file.version, file.versionLabel);
  const latest = firstText(file.latestVersion, file.currentVersion, file.newestVersion);
  const supersededBy = firstText(file.supersededBy);
  const flagged = file.stale === true || file.expired === true || file.outdated === true || file.superseded === true
    || file.isLatest === false || file.current === false || file.latest === false || supersededBy !== '';
  if (flagged) {
    let detail = '版本已过期';
    if (latest && version && latest !== version) detail += `（最新版本：${latest}，当前记录：${version}）`;
    else if (latest && !version) detail += `（最新版本：${latest}）`;
    else if (supersededBy) detail += `（已被替代：${supersededBy}）`;
    return { stale: true, text: detail };
  }
  if (version && latest && version !== latest) {
    return { stale: true, text: `版本已过期（最新版本：${latest}，当前记录：${version}）` };
  }
  return { stale: false, text: '' };
}

function staleSignal(value) {
  if (!value || typeof value !== 'object') return false;
  if (value.stale === true || value.expired === true || value.outdated === true) return true;
  if (value.status === 'stale' || value.status === 'expired' || value.code === 'STALE' || value.code === 'EXPIRED' || value.code === 'VERSION_STALE') return true;
  const msg = typeof value.message === 'string' ? value.message : (typeof value.error === 'string' ? value.error : '');
  return /过期|版本已变化|版本变化|已被替换|stale|expired/i.test(msg);
}

function errorText(value, kind) {
  if (value && typeof value === 'object') {
    if (typeof value.message === 'string' && value.message.trim()) return value.message.trim();
    if (typeof value.error === 'string' && value.error.trim()) return value.error.trim();
    if (value.error && typeof value.error === 'object') {
      const inner = firstText(value.error.message, value.error.text, value.error.error);
      if (inner) return inner;
    }
  }
  if (typeof value === 'string' && value.trim()) return value.trim();
  return ERROR_FALLBACK[kind] || '操作失败';
}

function actionFailed(kind, value) {
  if (value === false) return true;
  if (!value || typeof value !== 'object') return false;
  if (value.ok === false || value.success === false) return true;
  if (value.error !== undefined && value.error !== null && value.error !== '') return true;
  if (kind === 'openFile' && value.opened === false) return true;
  if (kind === 'openFolder' && value.opened === false) return true;
  if (kind === 'copyPath' && value.copied === false) return true;
  if (kind === 'locate' && value.found === false) return true;
  return false;
}

function withPrefix(fallback, detail) {
  const d = typeof detail === 'string' ? detail.trim() : '';
  if (!d || d === fallback) return fallback;
  return `${fallback}：${d}`;
}

function stalePreviewText(detail) {
  const d = typeof detail === 'string' ? detail.trim() : '';
  const clean = d && d !== ERROR_FALLBACK.preview ? d : '';
  const hasReason = /版本已过期|版本已变化|版本变化|已被替换|stale|expired/i.test(clean);
  if (clean && hasReason) return `预览失败：${clean}；请刷新后重新选择最新版本。`;
  if (clean) return `预览失败：${clean}（版本已过期或文件已变化）；请刷新后重新选择最新版本。`;
  return '预览失败：版本已过期或文件已变化；请刷新后重新选择最新版本。';
}

function previewPayload(value) {
  if (typeof value === 'string') return { ok: true, text: value };
  if (!value || typeof value !== 'object') return { ok: false, error: '预览未返回内容' };
  if (staleSignal(value)) {
    const msg = errorText(value, 'preview');
    return { ok: false, stale: true, error: msg === ERROR_FALLBACK.preview ? '' : msg };
  }
  if (actionFailed('preview', value)) return { ok: false, error: errorText(value, 'preview') };
  if (typeof value.src === 'string' && value.src !== '') return { ok: true, src: value.src };
  if (typeof value.text === 'string') return { ok: true, text: value.text };
  return { ok: false, error: '预览未返回可显示内容（缺少 src 或 text）' };
}

function formatSize(v) {
  const n = finiteNumber(v);
  if (n === null || n < 0) return '';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

// Use only complete, already-authorized text previews. Unsupported dialects stay plain text.
export function previewSeries(name,text) {
  if(!/\.[ct]sv$/i.test(name)||typeof text!=='string'||text.length>8192||/…$|\uFFFD|\x00/.test(text))return []
  const sep=/\.tsv$/i.test(name)?'\t':','
  const lines=text.replace(/^\uFEFF/,'').replace(/(?:\r?\n)+$/,'').split(/\r?\n/)
  if(lines.length<3||lines.length>201)return []
  const table=[]
  for(const line of lines){
    const cells=[]
    // Deliberately reject multiline fields, unmatched quotes and unexpected separators.
    let quoted=false,cell='',closed=false
    for(let i=0;i<=line.length;i++){
      const c=line[i]
      if(!quoted&&(c===sep||i===line.length)){cells.push(cell.trim());cell='';closed=false;continue}
      if(closed||i===line.length)return []
      if(c!=='"'){cell+=c;continue}
      if(quoted&&line[i+1]==='"'){cell+='"';i++;continue}
      if(!quoted&&cell)return []
      closed=quoted;quoted=!quoted
    }
    if(!cells[0]||cells.length>32||cells.length!==(table[0]?.length??cells.length))return []
    table.push(cells)
  }
  const [header,...rows]=table,series=[]
  if(new Set(header).size!==header.length)return []
  for(let i=1;i<header.length&&series.length<3;i++){
    const label=header[i],percent=rows[0][i].endsWith('%')
    if(!label||/^(id|编号|序号|代码|年份|year|[+-]?[\d.]+%?)$/i.test(label))continue
    if(!rows.every(r=>/^[+-]?(?:\d+\.?\d*|\.\d+)%?$/.test(r[i])&&r[i].endsWith('%')===percent))continue
    const values=rows.map(r=>Number(r[i].replace(/%$/,'')))
    if(!values.every(n=>Number.isFinite(n)&&Math.abs(n)<=Number.MAX_SAFE_INTEGER))continue
    const min=Math.min(0,...values),max=Math.max(0,...values),span=max-min||1
    series.push({label,axis:header[0],zero:-min/span*100,count:rows.length,points:rows.slice(0,12).map((r,j)=>({name:r[0],text:r[i],start:(Math.min(values[j],0)-min)/span*100,width:Math.abs(values[j])/span*100}))})
  }
  return series
}

export function createArtifactPanel(React) {
  if (!React || typeof React.createElement !== 'function') {
    throw new TypeError('createArtifactPanel(React) 需要一个 React（至少提供 createElement）');
  }
  const h = React.createElement;

  function ArtifactPanel(props) {
    const p = props && typeof props === 'object' ? props : {};
    const gidRaw = p.groupId === undefined || p.groupId === null ? '' : String(p.groupId);
    const gid = gidRaw.trim();

    // 群切换代数：即使切走又切回同一群，旧预览/旧状态也不会复活；同时让在途回调失效。
    const controlRef = React.useRef(null);
    if (!controlRef.current) controlRef.current = { groupId: gid, epoch: 0, seq: 0, previewSeq: 0, actionSeq: 0 };
    if (controlRef.current.groupId !== gid) {
      controlRef.current.groupId = gid;
      controlRef.current.epoch += 1;
      controlRef.current.seq += 1;
      controlRef.current.previewSeq += 1;
      controlRef.current.actionSeq += 1;
    }
    const epoch = controlRef.current.epoch;

    const [previewState, setPreviewState] = React.useState(null);
    const [statusState, setStatusState] = React.useState(null);

    React.useEffect(() => {
      setPreviewState((old) => (old && old.groupId === gid && old.epoch === epoch ? old : null));
      setStatusState((old) => (old && old.groupId === gid && old.epoch === epoch ? old : null));
    }, [gid, epoch]);

    React.useEffect(() => () => {
      // 卸载后使所有在途回调失效。
      controlRef.current.seq += 1;
      controlRef.current.groupId = null;
      controlRef.current.previewSeq += 1;
      controlRef.current.actionSeq += 1;
    }, []);

    const filesProp = p.files;
    const filesInvalid = filesProp !== undefined && filesProp !== null && !Array.isArray(filesProp);
    const filesMissing = filesProp === undefined || filesProp === null;
    const rawList = Array.isArray(filesProp) ? filesProp : [];

    let foreignRemoved = 0;
    const validEntries = [];
    for (let index = 0; index < rawList.length; index += 1) {
      const file = rawList[index];
      if (!file || typeof file !== 'object') continue;
      if (isForeignRecord(file, gid)) {
        foreignRemoved += 1;
        continue;
      }
      const path = firstText(file.path, file.file);
      const name = firstText(file.name, baseName(path), '未命名成果');
      const version = firstText(file.version, file.versionLabel);
      const key = (path || name) + '@@' + version;
      const category = classifyArtifact(file);
      const stage = stageOf(file);
      const stale = staleOf(file);
      validEntries.push({ file, index, key, path, name, version, category, stage, stale, messageRef: messageRefOf(file) });
    }

    const liveRef = React.useRef(null);
    const liveKeys = new Set(validEntries.map((e) => e.key));
    liveRef.current = { groupId: gid, epoch, seq: controlRef.current.seq, keys: liveKeys };

    const callbacks = {
      preview: p.onPreview,
      openFile: p.onOpenFile,
      openFolder: p.onOpenFolder,
      copyPath: p.onCopyPath,
      locate: p.onLocate,
    };
    const missing = [];
    for (const k of Object.keys(callbacks)) {
      if (typeof callbacks[k] !== 'function') missing.push(k);
    }

    function stillLive(req) {
      const c = controlRef.current;
      return c.groupId === req.groupId && c.epoch === req.epoch && c.seq === req.seq;
    }

    function currentKeyExists(key) {
      const live = liveRef.current;
      return Boolean(live && live.keys && live.keys.has(key));
    }

    function setCurrentStatus(next, req) {
      if (!stillLive(req)) return;
      setStatusState({ ...next, groupId: req.groupId, epoch: req.epoch, key: req.key || null });
    }

    React.useEffect(() => {
      if (!p.previewId) return;
      const hit = validEntries.find(e => e.file.wgId === p.previewId);
      if (hit) startPreview(hit);
    }, [gid, p.previewId]);

    function startPreview(entry) {
      const fn = callbacks.preview;
      if (typeof fn !== 'function') return;
      if (entry.stale.stale) return;
      const c = controlRef.current;
      c.previewSeq += 1;
      const req = {
        kind: 'preview',
        groupId: gid,
        epoch,
        seq: c.seq,
        previewId: c.previewSeq,
        key: entry.key,
        file: entry.file,
        name: entry.name,
        version: entry.version,
      };
      const alive = () => stillLive(req) && controlRef.current.previewSeq === req.previewId;
      const fail = (value, thrown) => {
        if (!alive()) return;
        const detail = thrown ? errorText(value instanceof Error ? { error: value.message } : value, 'preview') : errorText(value, 'preview');
        const isStale = thrown ? /过期|版本已变化|版本变化|已被替换|stale|expired/i.test(detail) : staleSignal(value);
        setPreviewState(null);
        if (isStale) {
          setCurrentStatus({ kind: 'preview', state: 'stale', text: stalePreviewText(detail) }, req);
        } else {
          setCurrentStatus({ kind: 'preview', state: 'error', text: withPrefix('预览失败', detail) }, req);
        }
      };
      const finish = (value) => {
        if (!alive()) return;
        // 迟到响应：如果文件版本已变化或记录被移除，旧预览必须作废并给出明确状态。
        if (!currentKeyExists(req.key)) {
          setPreviewState(null);
          setCurrentStatus({ kind: 'preview', state: 'stale', text: `预览结果已过期：原文件「${req.name}」的版本已变化或被移除，已拒绝显示旧内容，请重新选择。` }, req);
          return;
        }
        const payload = previewPayload(value);
        if (!payload.ok) {
          setPreviewState(null);
          if (payload.stale) {
            setCurrentStatus({ kind: 'preview', state: 'stale', text: stalePreviewText(payload.error) }, req);
          } else {
            setCurrentStatus({ kind: 'preview', state: 'error', text: withPrefix('预览失败', payload.error) }, req);
          }
          return;
        }
        setStatusState(null);
        setPreviewState({
          groupId: req.groupId,
          epoch: req.epoch,
          key: req.key,
          name: req.name,
          version: req.version,
          requestId: req.previewId,
          loading: false,
          src: payload.src || '',
          text: payload.text,
        });
      };

      setPreviewState({ groupId: gid, epoch, key: entry.key, name: entry.name, version: entry.version, requestId: req.previewId, loading: true });
      setStatusState({ groupId: gid, epoch, kind: 'preview', state: 'pending', key: entry.key, text: `正在加载预览：${entry.name}` });
      let out;
      try {
        out = fn(entry.file);
      } catch (err) {
        fail(err, true);
        return;
      }
      if (out && typeof out.then === 'function') {
        out.then(finish, (err) => fail(err, true));
      } else {
        finish(out);
      }
    }

    function startAction(kind, entry) {
      const fn = callbacks[kind];
      if (typeof fn !== 'function') return;
      if (entry.stale.stale && kind !== 'copyPath' && kind !== 'locate') return;
      const c = controlRef.current;
      c.actionSeq += 1;
      const req = {
        kind,
        groupId: gid,
        epoch,
        seq: c.seq,
        actionId: c.actionSeq,
        key: entry.key,
        file: entry.file,
        name: entry.name,
        messageRef: entry.messageRef,
      };
      const alive = () => stillLive(req) && controlRef.current.actionSeq === req.actionId;
      const finish = (value, thrown) => {
        if (!alive()) return;
        if (!currentKeyExists(req.key)) {
          setCurrentStatus({ kind, state: 'stale', text: `${ACTION_LABELS[kind]}结果已过期：文件版本已变化或被移除，请刷新后重试。` }, req);
          return;
        }
        const detail = errorText(value instanceof Error ? { error: value.message } : value, kind);
        const isStale = thrown
          ? /过期|版本已变化|版本变化|已被替换|stale|expired/i.test(detail)
          : staleSignal(value);
        if (isStale) {
          const clean = detail && detail !== ERROR_FALLBACK[kind] ? detail : '';
          const msg = clean
            ? (/(过期|版本已变化|版本变化|已被替换|stale|expired)/i.test(clean)
              ? `${ACTION_LABELS[kind]}失败：${clean}`
              : `${ACTION_LABELS[kind]}失败：${clean}（版本已过期或文件已变化）`)
            : `${ACTION_LABELS[kind]}失败：版本已过期或文件已变化`;
          setCurrentStatus({ kind, state: 'stale', text: msg }, req);
          return;
        }
        if (thrown || actionFailed(kind, value)) {
          setCurrentStatus({ kind, state: 'error', text: withPrefix(ERROR_FALLBACK[kind], detail) }, req);
          return;
        }
        let successText;
        if (kind === 'openFile') successText = `已在桌面打开：${req.name}`;
        else if (kind === 'openFolder') successText = `已打开所在文件夹：${req.name}`;
        else if (kind === 'copyPath') successText = `已复制路径：${entry.path || req.name}`;
        else if (kind === 'locate') successText = `已定位原消息：${req.messageRef || '（无编号）'}`;
        else successText = `${ACTION_LABELS[kind]}完成`;
        setCurrentStatus({ kind, state: 'ok', text: successText }, req);
      };
      setStatusState({ groupId: gid, epoch, key: entry.key, kind, state: 'pending', text: `正在${ACTION_LABELS[kind]}：${entry.name}` });
      let out;
      try {
        out = fn(entry.file);
      } catch (err) {
        finish(err, true);
        return;
      }
      if (out && typeof out.then === 'function') {
        out.then((v) => finish(v, false), (err) => finish(err, true));
      } else {
        finish(out, false);
      }
    }

    const shownPreview = previewState && previewState.groupId === gid && previewState.epoch === epoch ? previewState : null;
    const previewStale = Boolean(shownPreview && !shownPreview.loading && !liveKeys.has(shownPreview.key));
    const shownStatus = statusState && statusState.groupId === gid && statusState.epoch === epoch ? statusState : null;

    const [showAll,setShowAll]=React.useState(false);
    const delivered=validEntries.filter(e=>!e.stale.stale&&(e.stage?.key==='final'||e.file.type==='present'));
    const children = [];

    children.push(h('style', { key: 'wgap-style' }, ARTIFACT_CSS));

    children.push(h('header', { key: 'wgap-head', className: 'wgap-head' },
      h('h2', { className: 'wgap-title' }, props.fileHeading || '成果视图'),
      h('p', { className: 'wgap-sub' }, '已展示不等于验收通过；版本号只标识当前文件，不代表历史副本。'),
      delivered.length&&delivered.length<validEntries.length?h('button',{type:'button',onClick:()=>setShowAll(v=>!v)},showAll?'只看已展示或最终成果 · '+delivered.length:'查看全部记录 · '+validEntries.length):null,
    ));

    if (missing.length > 0 && validEntries.length > 0) {
      const labels = missing.map((k) => CALLBACK_LABELS[k] || k).join('、');
      children.push(h('div', {
        key: 'wgap-missing',
        className: 'wgap-notice',
        role: 'status',
        'data-callbacks-missing': missing.join(','),
      }, `未接入回调：${labels}；对应操作已禁用。`));
    }

    if (filesMissing || filesInvalid) {
      children.push(h('p', { key: 'wgap-invalid', className: 'wgap-empty', role: 'alert', 'data-files-invalid': 'true' },
        '成果文件列表缺失或格式异常（应为数组），无法显示成果。'));
    } else if (validEntries.length === 0) {
      children.push(h('p', { key: 'wgap-empty', className: 'wgap-empty', role: 'status', 'data-empty': 'true' },
        foreignRemoved > 0
          ? `当前群暂无可核实的成果文件（已剔除 ${foreignRemoved} 条显式异群记录）。`
          : '当前群暂无可核实的成果文件（空列表）。'));
    } else {
      if (foreignRemoved > 0) {
        children.push(h('p', { key: 'wgap-filtered', className: 'wgap-sub', 'data-foreign-removed': String(foreignRemoved) },
          `已剔除 ${foreignRemoved} 条显式异群记录。`));
      }

      if (previewStale) {
        children.push(h('div', { key: 'wgap-preview-stale', className: 'wgap-preview', role: 'alert', 'data-preview-stale': 'true' },
          `原预览版本已过期：文件「${shownPreview.name}」的版本已变化或被移除，已停止展示旧内容，请重新选择。`));
      } else if (shownPreview) {
        const previewChildren = [];
        previewChildren.push(h('div', { key: 'p-head', className: 'wgap-preview-head' },
          h('span', { className: 'wgap-preview-name' }, `预览：${shownPreview.name}`),
          h('span', { className: 'wgap-badge', 'data-preview-only': 'true' }, '仅预览 · 未在桌面打开'),
          h('button', {
            key: 'close',
            type: 'button',
            'data-action': 'closePreview',
            onClick: () => setPreviewState(null),
            'aria-label': '关闭预览',
          }, '关闭预览'),
        ));
        if (shownPreview.loading) {
          previewChildren.push(h('p', { key: 'p-loading', className: 'wgap-sub', role: 'status', 'data-preview-loading': 'true' }, '正在加载预览…'));
        } else if (shownPreview.src) {
          previewChildren.push(h('img', {
            key: 'p-img',
            className: 'wgap-preview-media',
            src: shownPreview.src,
            alt: `成果图片预览：${shownPreview.name}`,
            'data-preview-src': 'true',
          }));
        } else {
          const charts=previewSeries(shownPreview.name,shownPreview.text)
          for(const s of charts)previewChildren.push(h('figure',{key:'chart:'+s.label,style:{margin:'12px 0',overflowWrap:'anywhere'}},
            h('figcaption',null,h('strong',null,s.label),' · 按'+s.axis+' · '+(s.count>12?'前 12 / ':'')+s.count+' 行'),
            ...s.points.map((p,i)=>h('div',{key:i,style:{display:'grid',gridTemplateColumns:'28% 1fr 24%',gap:6,alignItems:'center',marginTop:6,fontVariantNumeric:'tabular-nums'}},
              p.name,h('span',{'aria-hidden':true,style:{position:'relative',background:'var(--edge)',height:10,borderRadius:3}},
                h('span',{style:{position:'absolute',left:p.start+'%',width:p.width+'%',height:'100%',background:p.start<s.zero?'var(--result-history)':'var(--mint)',borderRadius:3}}),
                h('span',{style:{position:'absolute',left:s.zero+'%',height:'100%',borderLeft:'1px solid currentColor'}})),
              h('span',{style:{textAlign:'right'}},p.text)))))
          const original=h('pre', { key: 'p-text', className: 'wgap-preview-text', 'data-preview-text': 'true' }, shownPreview.text === '' ? '（空内容）' : shownPreview.text)
          previewChildren.push(charts.length?h('details',{key:'table-source'},h('summary',null,'查看原始表格 · 最多绘制前三个数值列'),original):original)
        }
        children.push(h('div', { key: 'wgap-preview', className: 'wgap-preview', 'data-preview': shownPreview.key, 'data-preview-state': shownPreview.loading ? 'loading' : 'ready' }, previewChildren));
      }

      if (shownStatus) {
        children.push(h('div', {
          key: 'wgap-status',
          className: 'wgap-status',
          role: shownStatus.state === 'error' || shownStatus.state === 'stale' ? 'alert' : 'status',
          'data-action-status': shownStatus.state,
          'data-status-kind': shownStatus.kind,
          'data-desktop-opened': shownStatus.kind === 'openFile' && shownStatus.state === 'ok' ? 'true' : undefined,
        }, shownStatus.text));
      }

      const buckets = new Map(ARTIFACT_CATEGORIES.map((c) => [c.key, []]));
      for (const entry of !showAll&&delivered.length?delivered:validEntries) {
        const bucket = buckets.get(entry.category) || buckets.get('other');
        bucket.push(entry);
      }

      for (const cat of ARTIFACT_CATEGORIES) {
        const entries = buckets.get(cat.key) || [];
        if (entries.length === 0) continue;
        const cards = entries.map((entry) => {
          const file = entry.file;
          const stale = entry.stale;
          const stage = entry.stage;
          const versionText = entry.version || '未记录';
          const authorText = authorOf(file) || '未记录';
          const timeText = formatTime(file.at !== undefined ? file.at : (file.time !== undefined ? file.time : file.createdAt)) || '未记录';
          const taskText = taskOf(file) || '未记录';
          const sizeText = formatSize(file.size);
          const pathText = entry.path || '路径未记录';
          const ref = entry.messageRef;

          const metaRows = [];
          if(file.audit)metaRows.push(h('div',{key:'review',className:'wgap-meta-row'},h('dt',null,'任务复审：'),h('dd',null,file.audit)));
          if(file.revisions?.length)metaRows.push(h('div',{key:'revisions',className:'wgap-meta-row'},h('dt',null,'同路径记录：'),h('dd',null,h('details',null,h('summary',null,file.revisions.length+' 次提交'),...file.revisions.map((v,i)=>h('p',{key:i},v))))));
          metaRows.push(h('div', { key: 'author', className: 'wgap-meta-row' },
            h('dt', null, '作者：'), h('dd', { 'data-field': 'author' }, authorText)));
          metaRows.push(h('div', { key: 'time', className: 'wgap-meta-row' },
            h('dt', null, '时间：'), h('dd', { 'data-field': 'time' }, timeText)));
          metaRows.push(h('div', { key: 'task', className: 'wgap-meta-row' },
            h('dt', null, '任务：'), h('dd', { 'data-field': 'task' }, taskText)));
          metaRows.push(h('div', { key: 'version', className: 'wgap-meta-row' },
            h('dt', null, '版本：'), h('dd', { 'data-field': 'version' }, versionText)));
          metaRows.push(h('div', { key: 'stage', className: 'wgap-meta-row' },
            h('dt', null, '阶段：'), h('dd', { 'data-field': 'stage' }, stage ? stage.label : entry.file.type==='present'?'已展示':'未标注')));
          if (sizeText) {
            metaRows.push(h('div', { key: 'size', className: 'wgap-meta-row' },
              h('dt', null, '大小：'), h('dd', { 'data-field': 'size' }, sizeText)));
          }

          const locateMissing = typeof callbacks.locate !== 'function';
          if (ref) {
            const locateDisabled = locateMissing || stale.stale;
            const locateTitle = locateMissing ? '未接入消息定位回调' : (stale.stale ? '版本已过期，不能定位旧版本' : '定位到原消息');
            metaRows.push(h('div', { key: 'locate', className: 'wgap-meta-row' },
              h('dt', null, '消息定位：'),
              h('dd', { 'data-field': 'locate' },
                h('span', { 'data-message-ref': ref }, `原消息 ${ref} `),
                h('button', {
                  type: 'button',
                  'data-action': 'locate',
                  'data-missing-callback': locateMissing ? 'true' : undefined,
                  disabled: locateDisabled,
                  title: locateTitle,
                  'aria-label': `定位原消息 ${ref}`,
                  onClick: locateDisabled ? undefined : () => startAction('locate', entry),
                }, '定位原消息'),
                locateMissing ? h('span', { className: 'wgap-sub', 'data-callback-missing': 'locate' }, '（未接入消息定位回调）') : null,
              )));
          } else {
            metaRows.push(h('div', { key: 'locate', className: 'wgap-meta-row' },
              h('dt', null, '消息定位：'),
              h('dd', { 'data-field': 'locate' }, '原消息未记录，无法定位')));
          }

          const previewDisabled = typeof callbacks.preview !== 'function' || stale.stale;
          const previewTitle = typeof callbacks.preview !== 'function' ? '未接入预览回调' : (stale.stale ? '版本已过期，请刷新后再预览' : `预览 ${entry.name}`);
          const openDisabled = typeof callbacks.openFile !== 'function' || stale.stale;
          const openTitle = typeof callbacks.openFile !== 'function' ? '未接入桌面打开回调' : (stale.stale ? '版本已过期，请刷新后再打开' : `在桌面打开 ${entry.name}`);
          const folderDisabled = typeof callbacks.openFolder !== 'function' || stale.stale;
          const folderTitle = typeof callbacks.openFolder !== 'function' ? '未接入打开文件夹回调' : (stale.stale ? '版本已过期，请刷新后再打开文件夹' : `打开 ${entry.name} 所在文件夹`);
          const copyDisabled = typeof callbacks.copyPath !== 'function';
          const copyTitle = typeof callbacks.copyPath !== 'function' ? '未接入复制路径回调' : `复制路径 ${pathText}`;

          const actionButtons = [
            h('button', {
              key: 'preview',
              type: 'button',
              'data-action': 'preview',
              disabled: previewDisabled,
              title: previewTitle,
              'aria-label': `预览 ${entry.name}`,
              'data-missing-callback': typeof callbacks.preview !== 'function' ? 'true' : undefined,
              onClick: previewDisabled ? undefined : () => startPreview(entry),
            }, '预览'),
            h('button', {
              key: 'openFile',
              type: 'button',
              'data-action': 'openFile',
              disabled: openDisabled,
              title: openTitle,
              'aria-label': `在桌面打开 ${entry.name}`,
              'data-missing-callback': typeof callbacks.openFile !== 'function' ? 'true' : undefined,
              onClick: openDisabled ? undefined : () => startAction('openFile', entry),
            }, '在桌面打开'),
            h('button', {
              key: 'openFolder',
              type: 'button',
              'data-action': 'openFolder',
              disabled: folderDisabled,
              title: folderTitle,
              'aria-label': `打开 ${entry.name} 所在文件夹`,
              'data-missing-callback': typeof callbacks.openFolder !== 'function' ? 'true' : undefined,
              onClick: folderDisabled ? undefined : () => startAction('openFolder', entry),
            }, '打开所在文件夹'),
            h('button', {
              key: 'copyPath',
              type: 'button',
              'data-action': 'copyPath',
              disabled: copyDisabled,
              title: copyTitle,
              'aria-label': `复制路径 ${pathText}`,
              'data-missing-callback': typeof callbacks.copyPath !== 'function' ? 'true' : undefined,
              onClick: copyDisabled ? undefined : () => startAction('copyPath', entry),
            }, '复制路径'),
          ];

          return h('article', {
            key: entry.key + '#' + entry.index,
            className: 'wgap-card',
            'data-artifact-card': entry.key,
            'data-artifact-name': entry.name,
            'data-version': versionText,
            'data-stale': stale.stale ? 'true' : 'false',
            'data-stage': stage ? stage.key : undefined,
            'aria-label': `成果文件 ${entry.name}`,
          },
            h('div', { className: 'wgap-card-head' },
              h('h4', { className: 'wgap-name' }, entry.name),
              stage ? h('span', { className: 'wgap-badge', 'data-stage-badge': stage.key }, stage.label) : null,
              stale.stale ? h('span', { className: 'wgap-badge', 'data-stale-badge': 'true' }, '已过期') : null,
            ),
            h('p', { className: 'wgap-path', 'data-field': 'path' }, `路径：${pathText}`),
            h('dl', { className: 'wgap-meta' }, metaRows),
            stale.stale ? h('p', { className: 'wgap-stale-note', role: 'alert', 'data-stale-note': 'true' }, `${stale.text}；已禁用预览与打开，请刷新后再试。`) : null,
            h('div', { className: 'wgap-actions' }, actionButtons),
          );
        });
        children.push(h('section', { key: 'cat-' + cat.key, className: 'wgap-section', 'data-category': cat.key, 'aria-label': `${cat.label}类成果` },
          h('h3', { className: 'wgap-section-title' }, `${cat.label} · ${entries.length}`),
          cards,
        ));
      }
    }

    return h('section', { className: 'wgap', 'data-artifact-panel': 'true', 'data-group-id': gid, 'aria-label': '成果文件视图' }, children);
  }

  ArtifactPanel.displayName = 'ArtifactPanel';
  return ArtifactPanel;
}

export default createArtifactPanel;
