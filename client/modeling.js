flowPlugins.push({id:'modeling-group',kind:'建模',panel:MathFlow})
function MathFlow({sid,sidebar}) {
  const scope = sid == null ? '' : String(sid);
  const ROLE_META = [
    {name:'总负责人', alias:''},
    {name:'建模手', alias:'分析师'},
    {name:'编程手', alias:'秃头哥'},
    {name:'审稿人', alias:'审稿哥'},
    {name:'论文手', alias:''},
    {name:'绘图手', alias:''}
  ];
  const roles = ROLE_META.map(r => r.name);
  const FILTERS = ['全部', '@我', '重要', '我的', '待处理'];
  const SETTING_KEYS = ['profile', 'precision', 'lang', 'hil', 'deliver', 'timebox'];
  const SETTING_DEFAULTS = {profile:'A', precision:'标准', lang:'zh', hil:'off', deliver:'docx', timebox:''};
  const STATUS_LABELS = {
    idle:'待命', running:'进行中', waiting:'等待', blocked:'受阻', done:'完成', todo:'待做',
    wip:'进行中', rework:'返工', skip:'跳过', pass:'通过', fail:'未过', na:'不适用',
    pending:'待验', read:'已读', adopt:'采纳', reject:'未采纳', apply:'已执行'
  };
  function status(s) {
    return STATUS_LABELS[s] || (typeof s === 'string' && s ? s : '—');
  }
  function tone(s) {
    if (['running', 'wip'].includes(s)) return 'is-run';
    if (['waiting', 'pending', 'todo'].includes(s)) return 'is-wait';
    if (['blocked', 'fail'].includes(s)) return 'is-bad';
    if (['done', 'pass', 'read', 'adopt', 'apply'].includes(s)) return 'is-ok';
    if (s === 'rework') return 'is-rework';
    return 'is-idle';
  }
  function blankInputs() {
    return {text:'', to:'*', important:false, filter:'全部', draft:{}, question:'', step:'solve'};
  }
  function fresh(key) {
    return {scope:key, data:null, error:'', busy:false, notice:null, ...blankInputs()};
  }
  function endpoint(action) {
    return sidebar.hostRouteUrl('group-tab/api/' + action);
  }

  const [state, setState] = R.useState(() => fresh(scope));
  const stateRef = R.useRef(state);
  const seq = R.useRef(0);
  const writeSeq = R.useRef(0);
  const writeLock = R.useRef({scope:null, token:0});
  const current = state.scope === scope ? state : fresh(scope);
  const data = current.data;
  const board = (data && data.board) || {};
  const project = data && data.project != null ? String(data.project) : '';
  const bound = !!(scope && data && data.bound && !data.bindingStale && project);
  const busy = !!current.busy;
  stateRef.current = current;

  async function request(action, body) {
    const res = await fetch(await endpoint(action), body ? {
      method:'POST', cache:'no-store', headers:{'X-Crew-UI':'1','Content-Type':'application/json'}, body:JSON.stringify(body)
    } : {cache:'no-store'});
    let value;
    try { value = await res.json(); }
    catch (_) { throw Error(res.ok ? '响应格式错误' : '请求失败 ' + res.status); }
    if (!res.ok || !value || value.ok === false) throw Error((value && value.error) || ('请求失败 ' + res.status));
    return value;
  }

  async function refresh() {
    if (!scope) return;
    const ticket = ++seq.current;
    try {
      const next = await request('chat?sid=' + encodeURIComponent(scope));
      setState(prev => {
        if (prev.scope !== scope || ticket !== seq.current) return prev;
        const changedProject = !prev.data || prev.data.project !== next.project;
        return {
          ...prev, ...(changedProject ? blankInputs() : {}),
          data:next, error:'', loading:false
        };
      });
    } catch (e) {
      setState(prev => {
        if (prev.scope !== scope || ticket !== seq.current) return prev;
        return {...prev, error:(e && e.message) || String(e), loading:false};
      });
    }
  }

  async function post(action, body, success) {
    if (!scope) return;
    const live = stateRef.current.scope === scope ? stateRef.current : fresh(scope);
    const isBound = !!(live.data && live.data.bound && !live.data.bindingStale && live.data.project);
    if (writeLock.current.scope === scope && writeLock.current.busy) return;
    if (action !== 'bind' && !isBound) return;
    const token = ++writeSeq.current;
    writeLock.current = {scope, token, busy:true};
    seq.current++;
    setState(prev => ({...(prev.scope === scope ? prev : fresh(scope)), busy:true, notice:{kind:'info', text:'提交中…'}}));
    try {
      const r = await request(action, {sid:scope, project:live.data && live.data.project || '', ...body});
      if (writeSeq.current !== token) return;
      setState(prev => {
        if (prev.scope !== scope || writeSeq.current !== token) return prev;
        let next = {...prev};
        if (action === 'bind') next = {...next, ...blankInputs(), data:null};
        if (action === 'say') next = {...next, text:'', important:false};
        if (action === 'settings') next = {...next, draft:{}};
        const pendingEngine = r && r.engine && r.engine.ok === false;
        next.notice = {
          kind:pendingEngine ? 'warn' : 'ok',
          text:pendingEngine ? '已记录，待引擎同步：' + (r.engine.reason || '尚未同步') : success
        };
        return next;
      });
      await refresh();
    } catch (e) {
      if (writeSeq.current !== token) return;
      setState(prev => {
        if (prev.scope !== scope || writeSeq.current !== token) return prev;
        return {...prev, notice:{kind:'error', text:'提交失败：' + ((e && e.message) || String(e))}};
      });
      await refresh();
    } finally {
      if (writeSeq.current === token) {
        writeLock.current = {scope, token, busy:false};
        setState(prev => prev.scope === scope && prev.busy ? {...prev, busy:false} : prev);
      }
    }
  }

  function setInputs(patch) {
    setState(prev => prev.scope === scope ? {...prev, ...patch} : {...fresh(scope), ...patch});
  }
  function setDraft(key, value) {
    setState(prev => prev.scope === scope ? {...prev, draft:{...(prev.draft || {}), [key]:value}} : {...fresh(scope), draft:{[key]:value}});
  }

  R.useEffect(() => {
    seq.current++;
    writeSeq.current++;
    setState(prev => prev.scope === scope ? prev : fresh(scope));
    return () => { seq.current++; writeSeq.current++; };
  }, [scope]);

  R.useEffect(() => {
    if (!scope || busy) return;
    refresh();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') refresh();
    }, bound ? 4000 : 15000);
    return () => { clearInterval(timer); seq.current++; };
  }, [scope, busy, bound]);

  const style = `
.mathflow-root{--mf-bg:#171a21;--mf-panel:#1e222b;--mf-panel2:#242934;--mf-edge:#343b48;--mf-text:#e8edf4;--mf-muted:#94a1b4;--mf-mint:#71e4c4;--mf-amber:#f3c477;--mf-red:#ff8c9b;--mf-violet:#bda7ff;box-sizing:border-box;width:100%;min-width:0;display:grid;gap:9px;padding:12px;border:1px solid var(--mf-edge);border-radius:14px;color:var(--mf-text);background:linear-gradient(155deg,#202530 0%,var(--mf-bg) 56%);font:13px/1.48 ui-sans-serif,system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.16)}
.mathflow-root *{box-sizing:border-box}
.mathflow-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px}
.mathflow-brand{display:flex;align-items:center;gap:8px;min-width:0}
.mathflow-mark{display:grid;place-items:center;width:29px;height:29px;flex:none;border-radius:9px;background:rgba(113,228,196,.12);border:1px solid rgba(113,228,196,.28);color:var(--mf-mint);font-size:18px;font-weight:700}
.mathflow-brandtext{display:grid;line-height:1.24;min-width:0}
.mathflow-brandtext strong{font-size:14px;letter-spacing:.04em}
.mathflow-brandtext small{color:var(--mf-muted);font-size:11px;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mathflow-headctl{display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.mathflow-pill{display:inline-flex;align-items:center;gap:5px;padding:3px 8px;border-radius:999px;font-size:11px;font-weight:650;color:var(--mf-mint);background:rgba(113,228,196,.1);border:1px solid rgba(113,228,196,.22);max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mathflow-pill.is-pause{color:var(--mf-amber);background:rgba(243,196,119,.1);border-color:rgba(243,196,119,.24)}
.mathflow-round{font-size:11px;color:var(--mf-muted);white-space:nowrap}
.mathflow-btn{appearance:none;border:1px solid var(--mf-edge);background:var(--mf-panel2);color:var(--mf-text);border-radius:8px;padding:5px 10px;font:inherit;font-size:12px;font-weight:600;line-height:1.45;cursor:pointer;white-space:nowrap;transition:background .15s,border-color .15s,transform .1s}
.mathflow-btn:hover:not(:disabled){background:#2c3342;border-color:#4a5568}
.mathflow-btn:active:not(:disabled){transform:translateY(1px)}
.mathflow-btn:focus-visible,.mathflow-input:focus-visible,.mathflow-textarea:focus-visible,.mathflow-root summary:focus-visible{outline:2px solid var(--mf-mint);outline-offset:1px}
.mathflow-btn:disabled{opacity:.42;cursor:not-allowed}
.mathflow-btn.is-primary{color:#10231f;border-color:var(--mf-mint);background:var(--mf-mint)}
.mathflow-btn.is-primary:hover:not(:disabled){background:#8cefd4;border-color:#8cefd4}
.mathflow-btn.is-ghost{background:transparent}
.mathflow-btn.is-pause{color:var(--mf-amber);border-color:rgba(243,196,119,.32)}
.mathflow-btn.is-go{color:#10231f;background:var(--mf-mint);border-color:var(--mf-mint)}
.mathflow-btn.is-warn{color:var(--mf-amber);border-color:rgba(243,196,119,.3)}
.mathflow-alert{padding:7px 9px;border-radius:8px;border:1px solid var(--mf-edge);background:rgba(148,161,180,.08);font-size:12px;overflow-wrap:anywhere}
.mathflow-alert.is-error,.mathflow-alert.is-bad{color:var(--mf-red);border-color:rgba(255,140,155,.28);background:rgba(255,140,155,.08)}
.mathflow-alert.is-warn{color:var(--mf-amber);border-color:rgba(243,196,119,.25);background:rgba(243,196,119,.07)}
.mathflow-alert.is-ok{color:var(--mf-mint);border-color:rgba(113,228,196,.24);background:rgba(113,228,196,.07)}
.mathflow-alert.is-info{color:var(--mf-muted)}
.mathflow-card{border:1px solid var(--mf-edge);border-radius:10px;background:rgba(30,34,43,.78);padding:9px 10px;min-width:0}
.mathflow-cardhead{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:7px;min-width:0}
.mathflow-kicker{font-size:11px;letter-spacing:.09em;color:var(--mf-muted);font-weight:650;flex:none}
.mathflow-cardhead strong{font-size:12px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mathflow-muted{color:var(--mf-muted);font-size:11px}
.mathflow-bind{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:7px 9px;border:1px solid var(--mf-edge);border-radius:9px;background:rgba(30,34,43,.58);min-width:0}
.mathflow-label{font-size:11px;color:var(--mf-muted);flex:none}
.mathflow-project{font-size:12px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%;flex:1 1 120px}
.mathflow-badge{font-size:10px;color:var(--mf-mint);background:rgba(113,228,196,.1);border-radius:999px;padding:1px 7px;white-space:nowrap}
.mathflow-input{width:100%;min-width:0;height:29px;color:var(--mf-text);background:#171b23;border:1px solid var(--mf-edge);border-radius:7px;padding:4px 7px;font:inherit;font-size:12px}
.mathflow-input:disabled{opacity:.52}
.mathflow-bind .mathflow-input{flex:1 1 160px;width:auto}
.mathflow-empty{padding:16px 8px;text-align:center;color:var(--mf-muted);border:1px dashed var(--mf-edge);border-radius:10px;font-size:12px}
.mathflow-steps{display:flex;gap:4px;overflow-x:auto;padding-bottom:1px;scrollbar-width:thin}
.mathflow-step{display:inline-flex;align-items:center;gap:4px;flex:none;border:1px solid var(--mf-edge);border-radius:6px;padding:2px 6px;font-size:11px;color:var(--mf-muted);white-space:nowrap}
.mathflow-step i{font-style:normal;font-size:10px;opacity:.82}
.mathflow-step.is-done{color:var(--mf-mint);border-color:rgba(113,228,196,.22);background:rgba(113,228,196,.07)}
.mathflow-step.is-now{color:#13251f;background:var(--mf-mint);border-color:var(--mf-mint);font-weight:700}
.mathflow-reason{margin-top:7px;color:var(--mf-amber);font-size:12px;overflow-wrap:anywhere}
.mathflow-roles{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:6px}
.mathflow-role{display:grid;grid-template-columns:auto 1fr auto;align-items:center;column-gap:5px;row-gap:1px;border:1px solid rgba(52,59,72,.8);border-radius:8px;padding:6px 7px;background:rgba(23,27,35,.62);min-width:0}
.mathflow-role-main{display:contents}
.mathflow-role strong{font-size:12px;font-weight:650;white-space:nowrap}
.mathflow-alias{grid-column:2 / 4;color:var(--mf-muted);font-size:10px;min-height:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mathflow-role-status{display:inline-flex;align-items:center;gap:4px;color:var(--mf-muted);font-size:10px;white-space:nowrap;justify-self:end}
.mathflow-role-status em{font-style:normal;color:var(--mf-amber);font-size:10px}
.mathflow-dot{display:inline-block;width:6px;height:6px;border-radius:50%;background:#6d7788;flex:none;box-shadow:0 0 0 2px rgba(109,119,136,.12)}
.mathflow-dot.is-run,.mathflow-dot.is-ok{background:var(--mf-mint);box-shadow:0 0 0 2px rgba(113,228,196,.13)}
.mathflow-dot.is-wait{background:var(--mf-amber);box-shadow:0 0 0 2px rgba(243,196,119,.13)}
.mathflow-dot.is-bad{background:var(--mf-red);box-shadow:0 0 0 2px rgba(255,140,155,.13)}
.mathflow-dot.is-rework{background:var(--mf-violet);box-shadow:0 0 0 2px rgba(189,167,255,.13)}
.mathflow-tablewrap{overflow-x:auto;border:1px solid rgba(52,59,72,.72);border-radius:7px}
.mathflow-table{width:100%;border-collapse:collapse;font-size:11px;text-align:left}
.mathflow-table th,.mathflow-table td{padding:4px 7px;border-bottom:1px solid rgba(52,59,72,.55);white-space:nowrap}
.mathflow-table tr:last-child td,.mathflow-table tr:last-child th{border-bottom:0}
.mathflow-table thead th{color:var(--mf-muted);font-weight:600;font-size:10px;background:rgba(23,27,35,.64)}
.mathflow-table tbody th{font-weight:650;color:var(--mf-text);max-width:160px;overflow:hidden;text-overflow:ellipsis}
.mathflow-table td{color:#c9d3e0}
.mathflow-gates{display:grid;gap:4px;margin-bottom:7px}
.mathflow-gate{display:flex;align-items:baseline;gap:6px;font-size:11px;min-width:0}
.mathflow-gate strong{font-weight:600;white-space:nowrap}
.mathflow-gate span{color:var(--mf-muted);overflow-wrap:anywhere}
.mathflow-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:6px}
.mathflow-fact{border-left:2px solid rgba(113,228,196,.3);padding:2px 0 2px 7px;min-width:0}
.mathflow-fact span{display:block;color:var(--mf-muted);font-size:10px;letter-spacing:.05em}
.mathflow-fact p{margin:1px 0 0;font-size:12px;overflow-wrap:anywhere;white-space:pre-wrap}
.mathflow-artifacts{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:8px}
.mathflow-artifacts a{color:var(--mf-mint);text-decoration:none;font-size:11px;border:1px solid rgba(113,228,196,.22);background:rgba(113,228,196,.06);padding:2px 7px;border-radius:6px;max-width:100%;overflow-wrap:anywhere}
.mathflow-artifacts a:hover{text-decoration:underline}
.mathflow-controlgrid{display:grid;grid-template-columns:minmax(100px,1.25fr) minmax(88px,.75fr) auto;gap:6px;align-items:end}
.mathflow-field{display:grid;gap:3px;min-width:0}
.mathflow-field>span{font-size:10px;color:var(--mf-muted);letter-spacing:.03em}
.mathflow-details{border:1px solid var(--mf-edge);border-radius:10px;background:rgba(30,34,43,.6);padding:0 10px}
.mathflow-details summary{cursor:pointer;padding:8px 0;font-size:12px;font-weight:650;display:flex;align-items:center;gap:8px;list-style-position:inside}
.mathflow-details summary .mathflow-muted{font-weight:400}
.mathflow-settings{display:grid;grid-template-columns:repeat(auto-fit,minmax(126px,1fr));gap:7px;padding:2px 0 10px;border-top:1px solid rgba(52,59,72,.65);margin-top:0;padding-top:9px}
.mathflow-setting-actions{display:flex;align-items:end}
.mathflow-setting-actions .mathflow-btn{width:100%;height:29px;padding-top:3px;padding-bottom:3px}
.mathflow-textarea{display:block;width:100%;min-height:55px;max-height:140px;resize:vertical;color:var(--mf-text);background:#171b23;border:1px solid var(--mf-edge);border-radius:8px;padding:7px 8px;font:inherit;font-size:12px;line-height:1.5}
.mathflow-textarea::placeholder,.mathflow-input::placeholder{color:#708096}
.mathflow-textarea:disabled{opacity:.52}
.mathflow-composerrow{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:6px}
.mathflow-composerrow .mathflow-input{flex:1 1 128px;width:auto}
.mathflow-check{display:inline-flex;align-items:center;gap:4px;color:var(--mf-muted);font-size:11px;white-space:nowrap;cursor:pointer}
.mathflow-check input{accent-color:var(--mf-mint);margin:0}
.mathflow-filters{display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin:9px 0 6px}
.mathflow-filter{border:1px solid transparent;border-radius:999px;background:transparent;color:var(--mf-muted);padding:2px 7px;font:inherit;font-size:11px;cursor:pointer}
.mathflow-filter:hover{color:var(--mf-text);background:rgba(148,161,180,.08)}
.mathflow-filter[aria-pressed="true"]{color:var(--mf-mint);background:rgba(113,228,196,.09);border-color:rgba(113,228,196,.22)}
.mathflow-filter:focus-visible{outline:2px solid var(--mf-mint);outline-offset:1px}
.mathflow-messages{display:grid;gap:5px;max-height:250px;overflow-y:auto;padding-right:2px;scrollbar-width:thin;scrollbar-color:#414b5c transparent}
.mathflow-msg{border-left:2px solid #384252;background:rgba(23,27,35,.54);border-radius:0 8px 8px 0;padding:5px 8px;min-width:0}
.mathflow-msg.is-mine{border-left-color:rgba(113,228,196,.62);background:rgba(113,228,196,.05)}
.mathflow-msg-head{display:flex;align-items:center;gap:4px;flex-wrap:wrap;font-size:10px;color:var(--mf-muted);line-height:1.55}
.mathflow-msg-head strong{font-size:11px;color:#d6deea;font-weight:650}
.mathflow-msg-head .star{color:var(--mf-amber)}
.mathflow-msg-head .time{margin-left:auto;font-variant-numeric:tabular-nums;font-size:10px;opacity:.8}
.mathflow-msg-text{font-size:12px;line-height:1.55;overflow-wrap:anywhere;white-space:pre-wrap;color:#dfe6ef}
.mathflow-receipts{display:flex;gap:4px 8px;flex-wrap:wrap;margin-top:3px;color:var(--mf-muted);font-size:10px}
.mathflow-receipts .is-waiting{color:var(--mf-amber)}
.mathflow-empty-inline{padding:9px;text-align:center;color:var(--mf-muted);font-size:11px}
@media (max-width:330px){.mathflow-root{padding:9px;gap:7px}.mathflow-controlgrid{grid-template-columns:1fr 1fr}.mathflow-controlgrid>.mathflow-btn{grid-column:1 / -1}.mathflow-head{align-items:flex-start}}
@media (prefers-reduced-motion:reduce){.mathflow-btn{transition:none}}
`;

  function selectEl(label, value, choices, onChange, disabled, title) {
    return h('select', {
      className:'mathflow-input', 'aria-label':label, title:title || label,
      value:value == null ? '' : value, disabled:!!disabled, onChange:e => onChange(e.target.value)
    }, choices.map(([v, l]) => h('option', {key:String(v), value:v}, l)));
  }

  const stage = (data && data.stage && data.stage.stage) || (board.position && String(board.position).split('.')[0]) || '';
  const stageLabel = (data && data.stage && data.stage.label) || stage || '待命';
  const round = board.round == null ? 0 : board.round;
  const shortProject = (() => {
    if (!project) return '待绑定';
    const ps = data && Array.isArray(data.projects) ? data.projects : [];
    const hit = ps.find(p => p && p.path === project);
    return (hit && hit.name) || project.split(/[\\/]/).filter(Boolean).pop() || project;
  })();
  const header = h('div', {className:'mathflow-head'},
    h('div', {className:'mathflow-brand'},
      h('span', {className:'mathflow-mark', 'aria-hidden':'true'}, '∑'),
      h('span', {className:'mathflow-brandtext'},
        h('strong', null, '建模群'),
        h('small', {title:project || '建模群'}, shortProject)
      )
    ),
    h('div', {className:'mathflow-headctl'},
      h('span', {className:'mathflow-pill' + (board.paused ? ' is-pause' : ''), title:stage || undefined},
        h('span', {className:'mathflow-dot ' + (board.paused ? 'is-wait' : data ? tone(board.paused ? 'idle' : 'running') : 'is-idle')}),
        board.paused ? '已暂停' : stageLabel
      ),
      h('span', {className:'mathflow-round'}, '第' + round + '轮'),
      h('button', {
        type:'button', className:'mathflow-btn is-ghost', disabled:busy || (!data && !!scope && !current.error),
        title:'重新读取建模群状态', onClick:() => refresh()
      }, '刷新'),
      bound && h('button', {
        type:'button', className:'mathflow-btn ' + (board.paused ? 'is-go' : 'is-pause'), disabled:busy,
        onClick:() => post('control', {action:board.paused ? 'resume' : 'pause'}, '已提交控制指令')
      }, board.paused ? '▶ 继续' : 'Ⅱ 暂停')
    )
  );

  const body = [];
  if (current.error) body.push(h('div', {key:'read-error', className:'mathflow-alert is-error', role:'alert'}, '读取失败：' + current.error + ' · 点右上角「刷新」重试'));
  if (current.notice) body.push(h('div', {key:'notice', className:'mathflow-alert is-' + current.notice.kind, role:'status'}, current.notice.text));

  if (!scope) {
    body.push(h('div', {key:'no-sid', className:'mathflow-empty'}, '请先打开会话'));
  } else if (!data) {
    body.push(h('div', {key:'loading', className:'mathflow-empty'}, current.error ? '暂时没有读到状态，点右上角「刷新」重试' : '正在读取建模群状态…'));
  } else if (!bound) {
    const ps = Array.isArray(data.projects) ? data.projects : [];
    body.push(h('div', {key:'binding', className:'mathflow-bind'},
      h('span', {className:'mathflow-label'}, data.bindingStale ? '重新绑定项目' : '绑定项目'),
      selectEl('绑定项目', '', [['', '选择项目…'], ...ps.map(p => [p.path, (p.name || p.path) + (p.stale ? ' · 历史' : '')])],
        v => { if (v) post('bind', {project:v}, '项目已绑定'); }, busy)
    ));
    body.push(h('div', {key:'unbound-hint', className:'mathflow-alert is-warn'},
      data.bindingStale ? '绑定已过期，请重新选择项目' : '未绑定 · 选择项目后可查看状态板、插话与控制'));
  } else {
    const ps = Array.isArray(data.projects) ? data.projects : [];
    const hit = ps.find(p => p && p.path === project);
    body.push(h('div', {key:'binding', className:'mathflow-bind'},
      h('span', {className:'mathflow-label'}, '当前项目'),
      h('strong', {className:'mathflow-project', title:project}, (hit && hit.name) || project),ps.length>1&&selectEl('切换项目',project,ps.map(p=>[p.path,p.name||p.path]),v=>{if(v&&v!==project)post('bind',{project:v},'项目已切换')},busy),
      h('span', {className:'mathflow-badge'}, '已绑定')
    ));

    const order = (Array.isArray(board.stage_order) ? board.stage_order : []).map((raw, i) => {
      if (typeof raw === 'string' || typeof raw === 'number') return {key:String(raw), label:String(raw)};
      const o = raw || {};
      const key = o.id != null ? o.id : o.key != null ? o.key : o.name != null ? o.name : i;
      return {key:String(key), label:String(o.label != null ? o.label : o.title != null ? o.title : key)};
    });
    const pos = order.findIndex(x => x.key === stage);
    body.push(h('div', {key:'stage', className:'mathflow-card'},
      h('div', {className:'mathflow-cardhead'},
        h('span', {className:'mathflow-kicker'}, '当前阶段'),
        h('strong', {title:stageLabel}, stageLabel + (stage && stage !== stageLabel ? '' : '')),
        stage && stage !== stageLabel ? h('code', {className:'mathflow-muted'}, stage) : null
      ),
      order.length > 0 && h('div', {className:'mathflow-steps'}, order.map((item, i) =>
        h('span', {key:item.key, title:item.label, className:'mathflow-step' + (i === pos ? ' is-now' : pos >= 0 && i < pos ? ' is-done' : '')},
          h('i', null, String(i + 1)), item.label)
      )),
      board.paused_reason ? h('div', {className:'mathflow-reason'}, '暂停原因：' + board.paused_reason) : null,
      data.stale ? h('div', {className:'mathflow-reason'}, '阶段长时间未更新，请核对断点') : null
    ));

    const liveRoles = Array.isArray(board.roles) ? board.roles : [];
    body.push(h('div', {key:'roles', className:'mathflow-card'},
      h('div', {className:'mathflow-cardhead'},
        h('span', {className:'mathflow-kicker'}, '角色分工'),
        h('span', {className:'mathflow-muted'}, '岗位 · 协作成员 · 当前状态')
      ),
      h('div', {className:'mathflow-roles'}, ROLE_META.map(meta => {
        const r = liveRoles.find(x => x && x.name === meta.name);
        const raw = r && r.status;
        return h('div', {key:meta.name, className:'mathflow-role', title:(r && r.detail) || (meta.name + (meta.alias ? ' · ' + meta.alias : ''))},
          h('div', {className:'mathflow-role-main'},
            h('span', {className:'mathflow-dot ' + tone(raw)}),
            h('strong', null, meta.name)
          ),
          meta.alias ? h('span', {className:'mathflow-alias'}, meta.name === '审稿人' ? '审稿哥' : meta.alias) : h('span', {className:'mathflow-alias', 'aria-hidden':'true'}, ' '),
          h('span', {className:'mathflow-role-status'}, status(raw), r && r.unread ? h('em', null, r.unread + ' 未读') : null)
        );
      }))
    ));

    const qs = (Array.isArray(board.questions) ? board.questions : []).map(x => ({...x, name:x.name || x.id}));
    const q = qs.some(x => x.name === current.question) ? current.question : (qs[0] ? qs[0].name : '');
    if (qs.length) {
      const qcols = [['model','建模'], ['solve','求解'], ['figure','绘图'], ['paper','论文']];
      body.push(h('div', {key:'questions', className:'mathflow-card'},
        h('div', {className:'mathflow-cardhead'},
          h('span', {className:'mathflow-kicker'}, '分问进度'),
          h('span', {className:'mathflow-muted'}, qs.length + ' 个分问')
        ),
        h('div', {className:'mathflow-tablewrap'},
          h('table', {className:'mathflow-table'},
            h('thead', null, h('tr', null, h('th', {key:'q'}, '分问'), qcols.map(c => h('th', {key:c[0]}, c[1])))),
            h('tbody', null, qs.map(x => h('tr', {key:String(x.name)},
              h('th', {scope:'row', title:x.title || x.detail || x.name}, x.name),
              qcols.map(c => h('td', {key:c[0]}, status(x[c[0]])))
            )))
          )
        )
      ));
    }

    const gates = Array.isArray(board.gates) ? board.gates.filter(Boolean) : [];
    const artifacts = Array.isArray(board.artifacts) ? board.artifacts.filter(a => a && a.name) : [];
    const cp = board.checkpoint;
    let nextText = '';
    if (board.next != null) nextText = typeof board.next === 'object' ? JSON.stringify(board.next) : String(board.next);
    if (gates.length || cp || nextText || artifacts.length) {
      body.push(h('div', {key:'statusboard', className:'mathflow-card'},
        h('div', {className:'mathflow-cardhead'},
          h('span', {className:'mathflow-kicker'}, '状态板'),
          h('span', {className:'mathflow-muted'}, '门禁 · 断点 · 下一步')
        ),
        gates.length > 0 && h('div', {className:'mathflow-gates'}, gates.map((g, i) => {
          const gs = g.recheck ? 'pending' : g.status;
          return h('div', {key:(g.name || 'gate') + i, className:'mathflow-gate'},
            h('span', {className:'mathflow-dot ' + tone(gs)}),
            h('strong', null, (g.name || '门禁') + ' · ' + (g.recheck ? '待复核' : status(g.status))),
            g.detail ? h('span', null, g.detail) : null
          );
        })),
        (cp || nextText) && h('div', {className:'mathflow-facts'},
          cp && h('div', {key:'checkpoint', className:'mathflow-fact'},
            h('span', null, '断点'),
            h('p', null, [cp.role, cp.unit, cp.detail].filter(x => x != null && x !== '').join(' · '))
          ),
          nextText && h('div', {key:'next', className:'mathflow-fact'},
            h('span', null, '下一步'),
            h('p', null, nextText)
          )
        ),
        artifacts.length > 0 && h('div', {className:'mathflow-artifacts'},
          h('span', {className:'mathflow-label'}, '成果'),
          artifacts.map(a => h('a', {
            key:a.name, download:a.name, title:'下载 ' + a.name,
            href:'#',onClick:async e=>{e.preventDefault();try{const link=document.createElement('a');link.download=a.name;link.href=await endpoint('artifact?download=1&sid=' + encodeURIComponent(scope) + '&name=' + encodeURIComponent(a.name) + '&project=' + encodeURIComponent(project));link.click()}catch{setState(s=>({...s,error:'下载失败，请刷新'}))}}
          }, '↓ ' + a.name))
        )
      ));
    }

    if (qs.length) {
      body.push(h('div', {key:'rework', className:'mathflow-card'},
        h('div', {className:'mathflow-cardhead'},
          h('span', {className:'mathflow-kicker'}, '局部返工'),
          h('span', {className:'mathflow-muted'}, '原因取自下方插话输入框')
        ),
        h('div', {className:'mathflow-controlgrid'},
          h('label', {className:'mathflow-field'}, h('span', null, '返工问题'),
            selectEl('返工问题', q, qs.map(x => [x.name, x.name]), v => setInputs({question:v}), busy)),
          h('label', {className:'mathflow-field'}, h('span', null, '返工起点'),
            selectEl('返工起点', current.step, [['solve','求解'], ['figure','绘图'], ['paper','论文']], v => setInputs({step:v}), busy)),
          h('button', {
            type:'button', className:'mathflow-btn is-warn', disabled:busy || !q,
            onClick:() => post('control', {action:'rework', q:q, from_stage:current.step, note:current.text.trim()}, '已提交返工请求')
          }, '提交返工')
        )
      ));
    }

    const settings = {...SETTING_DEFAULTS, ...(data.settings || {}), ...(current.draft || {})};
    const setting = (key, label, choices) => h('label', {key, className:'mathflow-field'},
      h('span', null, label),
      selectEl(label, settings[key], choices, v => setDraft(key, v), busy));
    body.push(h('details', {key:'settings', className:'mathflow-details'},
      h('summary', null, '启动设置', h('span', {className:'mathflow-muted'}, '六项一次确认')),
      h('div', {className:'mathflow-settings'},
        setting('profile', '范围', [['A','全流程'], ['B','只求解'], ['C','评审改稿']]),
        setting('precision', '精度', [['速览','速览'], ['标准','标准'], ['精算','精算']]),
        setting('lang', '语言', [['zh','中文'], ['en','英文']]),
        setting('hil', '人工确认', [['off','关'], ['on','开']]),
        setting('deliver', '交付', [['docx','Word'], ['docx_pdf','Word + PDF'], ['results_only','仅结果']]),
        h('label', {key:'timebox', className:'mathflow-field'}, h('span', null, '时间目标'),
          h('input', {
            className:'mathflow-input', 'aria-label':'时间目标', type:'text', maxLength:120,
            placeholder:'例：3 小时', value:settings.timebox == null ? '' : settings.timebox, disabled:busy,
            onChange:e => setDraft('timebox', e.target.value)
          })
        ),
        h('div', {className:'mathflow-setting-actions'},
          h('button', {
            type:'button', className:'mathflow-btn is-primary', disabled:busy,
            onClick:() => {
              const patch = {};
              SETTING_KEYS.forEach(k => { patch[k] = settings[k] == null ? '' : settings[k]; });
              post('settings', {patch}, '设置已保存');
            }
          }, '确认设置')
        )
      )
    ));

    const messages = Array.isArray(data.chat) ? data.chat : [];
    const receipts = new Map();
    for (const r of messages) if (r && r.msg_id) {
      if (!receipts.has(r.msg_id)) receipts.set(r.msg_id, new Map());
      receipts.get(r.msg_id).set(r.role || r.from, r);
    }
    const mine = m => m.kind === 'user' || m.from === '你';
    const pending = m => {
      if (!mine(m)) return false;
      const targets = Array.isArray(m.to) ? (m.to.includes('*') ? roles : m.to) : roles;
      return targets.some(role => {
        const got = receipts.get(m.id);
        return !got || (!got.has(role) && !got.has('*'));
      });
    };
    const shown = messages.filter(m => m && !['receipt','delivered','flag'].includes(m.kind) &&
      (current.filter === '全部' ||
       (current.filter === '重要' && m.important) ||
       (current.filter === '我的' && mine(m)) ||
       (current.filter === '待处理' && pending(m)) ||
       (current.filter === '@我' && Array.isArray(m.to) && m.to.includes('你')))
    ).slice().reverse();
    const trimmed = current.text.trim();
    const send = adjust => {
      const text = current.text.trim();
      if (!text || busy || !bound) return;
      post('say', {
        text:(adjust ? '调整方向：' : '') + text,
        to:[adjust ? '总负责人' : current.to],
        important:!!(adjust || current.important)
      }, '已发送，等待角色回执');
    };

    body.push(h('div', {key:'talk', className:'mathflow-card'},
      h('div', {className:'mathflow-cardhead'},
        h('span', {className:'mathflow-kicker'}, '插话与回执'),
        h('span', {className:'mathflow-muted'}, 'Enter 发送 · Shift+Enter 换行')
      ),
      h('textarea', {
        className:'mathflow-textarea', 'aria-label':'插话', rows:2, maxLength:490, disabled:busy,
        placeholder:'插话、调整方向或填写返工原因…', value:current.text,
        onChange:e => setInputs({text:e.target.value}),
        onKeyDown:e => {
          if (e.key === 'Enter' && !e.shiftKey && !(e.nativeEvent && e.nativeEvent.isComposing)) {
            e.preventDefault(); send(false);
          }
        }
      }),
      h('div', {className:'mathflow-composerrow'},
        selectEl('收件角色', current.to, [['*','@全体'], ...ROLE_META.map(r => [r.name, '@' + r.name + (r.alias ? ' · ' + r.alias : '')])],
          v => setInputs({to:v}), busy),
        h('label', {className:'mathflow-check'},
          h('input', {type:'checkbox', checked:!!current.important, disabled:busy, onChange:e => setInputs({important:e.target.checked})}), '重要'),
        h('button', {type:'button', className:'mathflow-btn is-ghost', disabled:busy || !trimmed, title:'以重要消息发给总负责人', onClick:() => send(true)}, '调整方向'),
        h('button', {type:'button', className:'mathflow-btn is-primary', disabled:busy || !trimmed, onClick:() => send(false)}, '发送')
      ),
      h('div', {className:'mathflow-filters', role:'group', 'aria-label':'消息筛选'},
        FILTERS.map(f => h('button', {
          key:f, type:'button', className:'mathflow-filter', 'aria-pressed':current.filter === f,
          onClick:() => setInputs({filter:f})
        }, f))
      ),
      h('div', {className:'mathflow-messages'},
        shown.length === 0
          ? h('div', {className:'mathflow-empty-inline'}, '暂无消息')
          : shown.map((m, i) => {
              const rs = Array.from((receipts.get(m.id) && receipts.get(m.id).values()) || []);
              const isPending = pending(m);
              const targets = Array.isArray(m.to) ? (m.to.includes('*') ? ['全体'] : m.to.filter(r => r !== '*')) : [];
              return h('div', {key:m.id || ('msg-' + i), className:'mathflow-msg' + (mine(m) ? ' is-mine' : '')},
                h('div', {className:'mathflow-msg-head'},
                  m.important ? h('span', {className:'star', title:'重要'}, '★') : null,
                  h('strong', null, mine(m) ? (m.from || '你') : (m.from || '角色')),
                  targets.length > 0 ? h('span', null, targets.map(r => '@' + r).join(' ')) : null,
                  h('span', {className:'time'}, typeof m.t === 'string' ? m.t.slice(11, 16) : '')
                ),
                h('div', {className:'mathflow-msg-text'}, m.text == null ? '' : m.text),
                (rs.length > 0 || isPending) && h('div', {className:'mathflow-receipts'},
                  rs.map((r, j) => h('span', {key:(r.role || r.from || 'r') + j}, (r.role || r.from || '回执') + ' · ' + status(r.action || 'read') + (r.reason ? ' ' + r.reason : ''))),
                  isPending ? h('span', {className:'is-waiting'}, '等待回执') : null
                )
              );
            })
      )
    ));
  }

  return h('div', {className:'mathflow-root', 'data-session':scope || 'none'},
    h('style', null, style),
    header,
    ...body
  );
}
