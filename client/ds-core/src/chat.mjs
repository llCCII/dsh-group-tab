// 微信式群聊组件工厂：createChat(React, {Avatar?}) → Chat({view,onAction,reducedMotion})。
// 不使用 JSX；React 由宿主注入；只消费 WG1 view，不自行制造业务状态。

import {
  buildChatItems, extractMentionIds, insertMention, isSendKey, wiringNote, displayNameOf, toSafeView, formatTimeSeparator,
} from './chatModel.mjs';
import { CHAT_CSS, injectStyles } from './styles.mjs';
import { createDefaultAvatar } from './avatar.mjs';

// Natural-language collaboration is conservative; quoting/describing the feature does not select it.
export function requestsGroupInput(text) {
  return typeof text==='string'&&!/^(?:不要|不必|无需|不用|请勿|别)|关于.{0,16}(?:模式|功能)|只是.{0,8}(?:举例|说明)/u.test(text)&&
    /(?:^|[，。！？；,!?;\s])(?:请|想听听|想听)?(?:大家|各位|诸位)(?:\s)*(?:怎么看|有什么(?:看法|意见)|给点(?:意见|建议))\s*[？?。！!]?$/u.test(text.trim());
}

export function createChat(React, options = {}) {
  if (!React || typeof React.createElement !== 'function') {
    throw new TypeError('createChat(React, options) 需要宿主注入 React 对象（至少提供 createElement 与 hooks）');
  }
  const h = React.createElement;
  const opts = options && typeof options === 'object' ? options : {};
  const AvatarComp = typeof opts.Avatar === 'function' ? opts.Avatar : createDefaultAvatar(React);
  const shouldInject = opts.injectStyles !== false;

  function Chat(props) {
    const rawView = props && props.view ? props.view : null;
    const safe = toSafeView(rawView);
    const onAction = props && props.onAction;
    const reducedMotion = !!(props && props.reducedMotion);
    const coordinated = rawView?.coordinatedDiscussion===true;
    const topics = coordinated&&Array.isArray(rawView?.topics)?rawView.topics:[];
    const members = safe.members;
    const messages = safe.messages;
    const focusId=props?.focusMessageId;
    const highlights=Array.isArray(rawView?.highlights)?rawView.highlights:[];
    const selfId = safe.selfId;
    // Store only the last visible journal ID, never message text or a guessed visit time.
    const visitKey=selfId&&'wg1:visit:'+selfId;
    const visit=React.useRef(null);
    if(visit.current?.key!==visitKey){
      visit.current={key:visitKey,id:null};
      try{if(visitKey)visit.current.id=sessionStorage.getItem(visitKey)}catch{}
    }
    const journal=messages.filter(m=>!m.synthetic&&m.kind==='activity').flatMap(m=>m.evidence||[]);
    const boundary=journal.findIndex(e=>e.id===visit.current.id);
    const changes=new Set(boundary<0?[]:journal.slice(boundary+1).map(e=>e.id));
    const lastId=journal.at(-1)?.id;
    React.useEffect(()=>{
      try{if(visitKey&&lastId)sessionStorage.setItem(visitKey,lastId)}catch{}
    },[visitKey,lastId]);
    const note = wiringNote(safe, onAction);
    const [sending, setSending] = React.useState(false);
    const [sendError, setSendError] = React.useState('');
    const pending = React.useRef(false);
    const canSend = note === null && !sending;

    const [draft, setDraft] = React.useState('');
    const [discussion, setDiscussion] = React.useState(false);
    const [replyTo, setReplyTo] = React.useState(null);
    const [mentionOpen, setMentionOpen] = React.useState(false);
    const [expanded, setExpanded] = React.useState({});
    const [newCount, setNewCount] = React.useState(0);
    const [flashId, setFlashId] = React.useState(null);

    const rootRef = React.useRef(null);
    const listRef = React.useRef(null);
    const inputRef = React.useRef(null);
    const msgRefs = React.useRef(new Map());
    const atBottomRef = React.useRef(true);
    const composingRef = React.useRef(false);
    const seenRef = React.useRef(new Set(messages.map(m=>m?.id)));
    const didInitScrollRef = React.useRef(false);
    const sendSeqRef = React.useRef(0);
    const flashTimerRef = React.useRef(null);

    const items = React.useMemo(() => buildChatItems(safe), [messages, members, safe.files, selfId, safe.now]);
    const sourceIds=React.useMemo(()=>new Map(messages.flatMap(m=>[
      [m.id,m],...(m.evidence||[]).map(e=>[e.id,m]),
    ])),[messages]);
    const focusCard=sourceIds.get(focusId)?.id;

    React.useEffect(() => {
      if (shouldInject) injectStyles();
      return undefined;
    }, []);

    React.useEffect(() => () => {
      if (flashTimerRef.current && typeof clearTimeout === 'function') clearTimeout(flashTimerRef.current);
    }, []);

    React.useEffect(() => {
      const list = listRef.current;
      const next=new Set(messages.map(m=>m?.id));
      const added=[...next].filter(id=>!seenRef.current.has(id)).length;
      seenRef.current=next;
      if (!list) return;
      if (!didInitScrollRef.current && messages.length > 0) {
        didInitScrollRef.current = true;
        if(focusCard)return;
        const firstUnread = messages.find((m) => m && m.unread === true);
        if (firstUnread) scrollToMessage(firstUnread.id, 'auto');
        else scrollToBottom('auto');
      } else if (added) {
        if (atBottomRef.current) scrollToBottom('auto');
        else setNewCount((c) => c + added);
      }
    }, [messages]);

    React.useEffect(()=>{
      if(focusCard) revealMessage(focusId,'auto',true);
    },[focusId,focusCard]);

    React.useEffect(() => {
      const list = listRef.current;
      if (!list || typeof list.addEventListener !== 'function') return undefined;
      const onScroll = () => {
        const dist = list.scrollHeight - list.scrollTop - list.clientHeight;
        const bottom = dist <= 48;
        atBottomRef.current = bottom;
        if (bottom) setNewCount(0);
      };
      list.addEventListener('scroll', onScroll, { passive: true });
      return () => list.removeEventListener('scroll', onScroll);
    }, []);

    function emit(type, id, payload) {
      if (typeof onAction !== 'function') return;
      const action = { type, id };
      if (payload !== undefined) action.payload = payload;
      return onAction(action);
    }

    function scrollToBottom(behavior) {
      const list = listRef.current;
      if (!list) return;
      if (typeof list.scrollTo === 'function') {
        list.scrollTo({ top: list.scrollHeight, behavior: reducedMotion ? 'auto' : (behavior || 'auto') });
      } else {
        list.scrollTop = list.scrollHeight;
      }
      atBottomRef.current = true;
    }

    function flash(id) {
      setFlashId(id);
      if (flashTimerRef.current && typeof clearTimeout === 'function') clearTimeout(flashTimerRef.current);
      if (typeof setTimeout === 'function') {
        flashTimerRef.current = setTimeout(() => {
          setFlashId((cur) => (cur === id ? null : cur));
        }, 1400);
      }
    }

    function scrollToMessage(id, behavior) {
      const node = msgRefs.current.get(id);
      if (node && typeof node.scrollIntoView === 'function') {
        node.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'auto' : (behavior || 'smooth') });
      }
      flash(id);
    }

    function revealMessage(id,behavior,showEvidence=false){
      const row=sourceIds.get(id);
      if(row?.evidence?.length&&(showEvidence||row.id!==id))setExpanded(prev=>prev[row.id]?prev:{...prev,[row.id]:true});
      if(row)scrollToMessage(row.id,behavior);
    }

    function locateMessage(id) {
      revealMessage(id,'smooth');
      emit('openMessage', id);
    }

    function handleReadPill() {
      const unreadMsgs = messages.filter((m) => m && m.unread === true);
      if (!unreadMsgs.length) return;
      const first = unreadMsgs[0];
      scrollToMessage(first.id, 'smooth');
      emit('markRead', first.id, { messageIds: unreadMsgs.map((m) => m.id) });
      setNewCount(0);
    }

    async function handleSend(retry, explicitCoordination = false) {
      if (!canSend || pending.current) return;
      const original = retry?.status === 'failed' ? retry : null;
      const text = (original?.text || draft).trim();
      if (!text) return;
      const kept = [];
      if (!original) {
        for (const hit of text.matchAll(/(?:^|\s)@/gu)) {
          const rest=text.slice(hit.index+hit[0].length);
          const matches=mentionMembers.filter(m=>m.name && rest.startsWith(m.name) && /^(?:$|[\s，,、。:：!?！？])/.test(rest.slice(m.name.length)));
          if(matches.length!==1){setSendError('点名不明确，请用 @ 选择成员并在姓名后留空格');return;}
          if(!kept.includes(matches[0].id))kept.push(matches[0].id);
        }
        if(!coordinated&&discussion&&kept.length<2){setSendError('多人讨论需要点名至少两位群成员');return;}
        if(kept.length>8){setSendError('最多点名 8 位成员');return;}
      }
      const quotedTopic=coordinated&&!original&&replyTo&&!kept.length&&/^(?:请)?按这个做[。！!]?$/u.test(text)?
        topics.find(topic=>topic.id===replyTo||topic.summary?.messageId===replyTo):null;
      if(quotedTopic){
        const actions=quotedTopic.summary?.actions||[];
        if(actions.length!==1){setSendError('请在纪要中点选要转成任务的行动项');return;}
        if(await convertTopic(quotedTopic.id,actions[0].id)){setDraft('');setReplyTo(null);}
        return;
      }
      sendSeqRef.current += 1;
      const reqId = `send:${sendSeqRef.current}:${Number.isFinite(safe.now) ? safe.now : 0}`;
      pending.current = true;
      setSending(true);
      setSendError('');
      try {
        const ids = original ? (opts.requireReceipt ? original.to : extractMentionIds(text, members)) : kept;
        const coordinate=coordinated&&!original&&(explicitCoordination||!ids.length&&requestsGroupInput(text));
        if(coordinate&&ids.length){setSendError('请主控协调时不用另外点名，或用普通发送保留点名');return;}
        const response = emit('send', original?.id || reqId, { text, mentionIds: ids, replyTo: original ? original.replyTo || null : replyTo || null, ...(coordinate?{coordinate:true}:{}) });
        const result = response?.then ? await response : response;
        if (result?.ok === false || (opts.requireReceipt && !result?.ok)) { setSendError(result?.error || '未确认送达，请先核对群记录'); return; }
        if (original) return;
      } catch { setSendError('发送异常，请先核对群记录'); return; }
      finally { pending.current = false; setSending(false); }
      setDraft('');
      setDiscussion(false);
      setReplyTo(null);
      setMentionOpen(false);
      if (inputRef.current && inputRef.current.style) inputRef.current.style.height = 'auto';
    }

    function handleRetry(message) {
      if (!canSend) return;
      return handleSend(message);
    }

    function toggleExpand(id) {
      setExpanded((prev) => {
        const next = { ...(prev || {}) };
        if (next[id]) delete next[id];
        else next[id] = true;
        return next;
      });
    }

    function selectMention(member) {
      if (!canSend) return;
      const input = inputRef.current;
      const pos = input && typeof input.selectionStart === 'number' ? input.selectionStart : draft.length;
      const prefix=draft.slice(0,pos).replace(/(^|\s)@[^\s@]*$/u,'$1');
      const res = insertMention(prefix+draft.slice(pos), member.name, prefix.length);
      setDraft(res.text);
      setMentionOpen(discussion);
      setSendError('');
      if (input && typeof input.focus === 'function') input.focus();
    }

    function handleDraftChange(e) {
      const value = e && e.target ? e.target.value : '';
      setDraft(String(value == null ? '' : value));
      setSendError('');
      setMentionOpen(/(^|\s)@$/.test(value));
      const el = e && e.target;
      if (el && el.style) {
        el.style.height = 'auto';
        const sh = el.scrollHeight;
        if (typeof sh === 'number') el.style.height = Math.min(120, Math.max(36, sh)) + 'px';
      }
    }

    function handleKeyDown(e) {
      if (!e) return;
      const composing = !!(e.nativeEvent && e.nativeEvent.isComposing) || !!e.isComposing || !!composingRef.current;
      if (isSendKey({ key: e.key, shiftKey: !!e.shiftKey, keyCode: e.keyCode, isComposing: composing })) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        handleSend();
        return;
      }
      if (e.key === 'Escape' && mentionOpen) setMentionOpen(false);
    }

    function renderAvatar(name, member, memberId, size) {
      const mem = member || {
        id: memberId || 'unknown', name: name || '未知成员', role: null, seat: null, mentorId: null,
      };
      return h('button', {
        type: 'button',
        className: 'dsc-avatar-btn',
        title: name,
        'aria-label': `查看成员：${name}`,
        onClick: () => { if (memberId) emit('openMember', memberId); },
      }, h(AvatarComp, { member: mem, size }));
    }

    function renderFileCard(it) {
      const f = it.file;
      if (!f) return h('div', { key: 'file-missing', className: 'dsc-file-missing' }, '文件不可用（未找到该文件）');
      const author = displayNameOf(safe, f.authorId, selfId);
      const reviewer = f.reviewerId ? displayNameOf(safe, f.reviewerId, selfId) : null;
      return h('button', {
        key: 'file',
        type: 'button',
        className: 'dsc-file-card',
        title: '打开文件',
        onClick: () => emit('openFile', f.id),
      },
        h('div', { className: 'dsc-file-name' }, `${f.name} · v${f.version}`),
        h('div', { className: 'dsc-file-meta' },
          h('span', { className: `dsc-file-state dsc-file-state-${f.state}` }, it.fileStateLabel),
          ` 作者：${author}${reviewer ? ` · 审稿：${reviewer}` : ''}`),
        f.reason ? h('div', { className: 'dsc-file-reason' }, `退回原因：${f.reason}`) : null);
    }

    function renderMessageItem(it) {
      const msg = it.message;
      const exp = !!expanded[it.id];
      const showText = it.needsExpand && !exp ? msg.summary : msg.text;
      const isFileLike = msg.kind === 'file' || msg.kind === 'review';
      const bodyChildren = [];
      if (it.reply) {
        bodyChildren.push(h('button', {
          key: 'quote',
          type: 'button',
          className: 'dsc-quote',
          title: '定位原消息',
          onClick: () => locateMessage(it.reply.id),
        }, `${it.reply.name}：${it.reply.summary}`));
      }
      if (showText) {
        bodyChildren.push(h('div', {
          key: 'text',
          className: isFileLike ? 'dsc-text-caption' : 'dsc-text',
        }, showText));
        if (it.needsExpand) {
          bodyChildren.push(h('button', {
            key: 'expand',
            type: 'button',
            className: 'dsc-link-btn',
            'aria-expanded': exp,
            onClick: () => toggleExpand(it.id),
          }, exp ? '收起' : '展开全文'));
        }
      }
      if (isFileLike) bodyChildren.push(renderFileCard(it));

      const bubble = h('div', { key: 'bubble', className: 'dsc-bubble' }, ...bodyChildren);
      const rowChildren = [];
      if (!it.isSelf) {
        if (it.senderMember) {
          rowChildren.push(h('button', {
            key: 'sender',
            type: 'button',
            className: 'dsc-sender',
            onClick: () => emit('openMember', msg.from),
          }, it.senderName));
        } else {
          rowChildren.push(h('span', { key: 'sender', className: 'dsc-sender' }, it.senderName+(it.senderRole&&it.senderRole!==it.senderName?' · '+it.senderRole:'')));
        }
      }
      rowChildren.push(bubble);
      if (it.isSelf && it.statusLabel) {
        const retryBtn = it.retryable
          ? h('button', {
            key: 'retry',
            type: 'button',
            className: 'dsc-retry',
            disabled: !canSend,
            title: canSend ? '重试发送这条消息' : (note || '当前不可重试'),
            onClick: () => handleRetry(msg),
          }, '重试')
          : null;
        rowChildren.push(h('div', {
          key: 'status',
          className: 'dsc-status' + (msg.status === 'failed' ? ' dsc-status-failed' : ''),
        }, it.statusLabel, retryBtn));
      }
      rowChildren.push(h('div', { key: 'actions', className: 'dsc-msg-actions' },
        h('button', {
          key: 'reply',
          type: 'button',
          className: 'dsc-msg-action',
          disabled: !canSend,
          title: canSend ? '引用这条消息' : (note || '当前不可引用'),
          onClick: () => { if (canSend) setReplyTo(msg.id); },
        }, '引用'),
        h('button', {
          key: 'locate',
          type: 'button',
          className: 'dsc-msg-action',
          title: '定位这条消息',
          onClick: () => locateMessage(msg.id),
        }, '定位')));

      return h('div', {
        key: it.key,
        className: 'dsc-row ' + (it.isSelf ? 'dsc-self' : 'dsc-other') + (flashId === it.id ? ' dsc-flash' : ''),
        'data-ref': msg.synthetic ? undefined : msg.id, 'data-located': !msg.synthetic && focusId === msg.id ? 'true' : undefined,
        ref: (node) => {
          if (node) msgRefs.current.set(it.id, node);
          else msgRefs.current.delete(it.id);
        },
      },
        renderAvatar(it.senderName, it.senderMember, it.senderMember?.id, 36),
        h('div', { className: 'dsc-row-main' }, ...(msg.late?[h('small',{key:'late'},'晚到补记')]:[]), ...rowChildren));
    }

    function renderActivity(it){
      const msg=it.message,exp=!!expanded[it.id],focused=focusCard===it.id;
      const source=msg.evidence?.find(e=>e.id===focusId);
      const first=source||msg.evidence?.at(-1);
      return h('div',{key:it.key,className:'dsc-activity'+(flashId===it.id?' dsc-flash':''),
        'data-ref':msg.synthetic?undefined:msg.id,'data-located':focused?'true':undefined,
        ref:node=>{if(node)msgRefs.current.set(it.id,node);else msgRefs.current.delete(it.id);}},
        h('div',{className:'dsc-activity-meta'},(msg.plan?'阶段简报':'工作动态')+' · '+msg.author+(msg.authorRole&&msg.authorRole!==msg.author?' · '+msg.authorRole:'')+(it.at==null?'':' · '+formatTimeSeparator(it.at,safe.now))+(msg.resolved?' · 已解决':'')),
        h('div',{className:'dsc-text dsc-bubble'},it.text),
        h('button',{type:'button',className:'dsc-link-btn','aria-expanded':exp,onClick:()=>toggleExpand(it.id)},exp?'收起依据':'查看依据'),
        canSend&&!msg.synthetic&&first?h('button',{type:'button',className:'dsc-link-btn',onClick:()=>setReplyTo(first.id)},'引用'):null,
        exp?h('ol',{className:'dsc-evidence'},...(msg.evidence||[]).map(e=>h('li',{key:e.id,
          'data-ref':msg.synthetic?undefined:e.id,'data-located':e.id===focusId?'true':undefined},
          h('small',null,[e.author,e.at==null?'':formatTimeSeparator(e.at,safe.now),e.taskId,msg.synthetic?'':e.id].filter(Boolean).join(' · ')),
          h('div',{className:'dsc-text'},e.text)))):null);
    }

    async function convertTopic(id, actionItemId) {
      if (!canSend || pending.current) return;
      pending.current=true;setSending(true);setSendError('');
      try {
        const result=await emit('discussionTask', id, { actionItemId });
        if (!result?.ok) setSendError(result?.error||'未确认转任务，请核对纪要');
        return result?.ok===true;
      } catch { setSendError('未确认转任务，请核对纪要'); }
      finally { pending.current=false;setSending(false); }
    }
    function renderTopic(topic) {
      const labels={solo:'主控答复，未形成多人意见',incomplete:'讨论不完整',summarized:'讨论纪要',coordinating:'待主控协调',collecting:'收集独立观点',summarizing:'主控整理纪要'};
      const summary=topic.summary;
      const lines=(label, values)=>Array.isArray(values)&&values.length?h('p',null,label+'：'+values.join('；')):null;
      return h('details',{key:'topic:'+topic.id,className:'dsc-reply-preview'},
        h('summary',null,labels[topic.status]||'讨论'),
        h('div',null,
          summary ? h('p',null,'结论：'+(summary.conclusion||summary.text)):null,
          lines('依据',summary?.evidence),lines('分歧',summary?.disagreements),
          lines('尚未回复',topic.unanswered?.map(x=>x.name||'未回复成员')),
          h('button',{type:'button',className:'dsc-tool-btn',onClick:()=>locateMessage(topic.id)},'回到问题'),
          ...(summary?.actions||[]).map(a=>{
            const conversion=topic.conversions?.[a.id];
            return h('p',{key:a.id},a.title+(a.owner?' · '+a.owner:'')+' ',
              conversion?h('span',null,conversion.taskId?'已转任务':conversion.status==='unknown'?'未确认，请先核对':'已请主控核对'):
              h('button',{type:'button',className:'dsc-tool-btn',disabled:!canSend,onClick:()=>convertTopic(topic.id,a.id)},'转任务'));
          })));
    }
    const listChildren = [];
    if (!items.length) {
      listChildren.push(h('div', { key: 'empty', className: 'dsc-empty' }, '还没有消息'));
    } else {
      for (const it of items) {
        if (it.type === 'time') listChildren.push(h('div', { key: it.key, className: 'dsc-time' }, it.label));
        else if (it.type === 'unread') listChildren.push(h('div', { key: it.key, className: 'dsc-unread-divider' }, '以下为新消息'));
        else if (it.type === 'activity') listChildren.push(renderActivity(it));
        else if (it.type === 'system') listChildren.push(h('div', { key: it.key, className: 'dsc-system' }, h('span', null, it.text)));
        else {
          listChildren.push(renderMessageItem(it));
          const topic=topics.find(t=>t.id===it.id);
          if(topic)listChildren.push(renderTopic(topic));
        }
      }
    }

    const replyRow = replyTo ? sourceIds.get(replyTo) : null;
    const replyTarget = replyRow?.evidence?.find(e=>e.id===replyTo)||replyRow;
    const replyPreview = replyTarget ? h('div', { className: 'dsc-reply-preview' },
      h('span', { className: 'dsc-reply-text' },
        `引用 ${replyTarget.author||replyTarget.displayAuthor||displayNameOf(safe, replyTarget.from, selfId)}：${replyTarget.summary || replyTarget.text || ''}`),
      h('button', {
        type: 'button', className: 'dsc-icon-btn', 'aria-label': '取消引用', onClick: () => setReplyTo(null),
      }, '取消')) : null;

    const mentionMembers = members.filter((m) => m && m.id && m.id !== selfId && typeof m.name === 'string');
    const mentionPanel = mentionOpen && canSend ? h('div', {
      className: 'dsc-mention-panel', role: 'listbox', 'aria-label': '选择要提醒的成员',
    }, ...mentionMembers.map((m) => h('button', {
      key: m.id,
      type: 'button',
      className: 'dsc-mention-item',
      role: 'option',
      onClick: () => selectMention(m),
    },
      h('span', { className: 'dsc-mention-avatar', 'aria-hidden': 'true' }, h(AvatarComp, { member: m, size: 20 })),
      h('span', null, m.name)))) : null;

    const footer = h('div', { key: 'footer', className: 'dsc-footer' },
      replyPreview,
      mentionPanel,
      h('div', { className: 'dsc-toolbar' },
        h('button', {
          type: 'button',
          className: 'dsc-tool-btn',
          disabled: !canSend,
          'aria-expanded': mentionOpen,
          'aria-label': '提醒成员',
          onClick: () => setMentionOpen((v) => !v),
        }, '@'),
        coordinated ? h('button',{type:'button',className:'dsc-tool-btn',disabled:!canSend||!draft.trim(),onClick:()=>handleSend(null,true)},'请主控协调') :
        h('button',{type:'button',className:'dsc-tool-btn',disabled:!canSend,'aria-pressed':discussion,
          style:discussion?{color:'#89f0d7',borderColor:'#38977f'}:null,onClick:()=>{setDiscussion(!discussion);setMentionOpen(!discussion);setSendError('')}},'多人讨论'),
        h('span', { className: 'dsc-hint' }, !coordinated&&discussion?'点名 2–8 人 · 首位总结':'@ 提醒 · Enter 发送')),
      !coordinated&&discussion&&mentionMembers.length<2?h('div',{className:'dsc-wire-note'},'群内不足两人，需先加入可对话的成员。'):null,
      h('div', { className: 'dsc-composer' },
        h('textarea', {
          ref: inputRef,
          className: 'dsc-input',
          value: draft,
          rows: 1,
          disabled: !canSend,
          placeholder: canSend ? '输入消息，@ 提醒成员' : '发送已禁用（见下方说明）',
          'aria-label': '输入消息',
          onChange: handleDraftChange,
          onKeyDown: handleKeyDown,
          onCompositionStart: () => { composingRef.current = true; },
          onCompositionEnd: () => { composingRef.current = false; },
        }),
        h('button', {
          type: 'button',
          className: 'dsc-send',
          disabled: !canSend || !draft.trim(),
          onClick: handleSend,
        }, '发送')),
      (note || sendError || sending) ? h('div', { className: 'dsc-wire-note', role: 'status' }, note || sendError || '正在等待回执…') : null);

    const rootClass = 'dsc-root' + (reducedMotion ? ' dsc-reduced' : '');
    const children = [
      h('div', { key: 'header', className: 'dsc-header' },
        h('span', { className: 'dsc-title' }, '工作群聊'),
        h('span', { className: 'dsc-sub' }, `${members.length} 人`)),
      highlights.length?h('section',{key:'latest',className:'dsc-latest','aria-label':'近期工作变化'},
        h('strong',null,changes.size?'上次查看后新增 '+changes.size+' 条工作记录':'近期工作变化'),...highlights.map(m=>h('button',{key:m.id,type:'button',onClick:()=>revealMessage(m.id,'smooth'),className:'dsc-highlight'},
          h('small',null,[m.evidence?.some(e=>changes.has(e.id))?'新增':'',({block:'卡点',decision:'待决定',rework:'返工',result:'结果'})[m.category],m.author,m.at==null?'':formatTimeSeparator(m.at,safe.now)].filter(Boolean).join(' · ')),h('span',null,m.text)))):null,
      h('div', {
        key: 'list',
        className: 'dsc-list',
        ref: listRef,
        role: 'log',
        'aria-live': 'polite',
        'aria-label': '群聊消息',
      }, ...listChildren),
    ];
    if (safe.unread > 0) {
      children.push(h('button', {
        key: 'unread-pill',
        type: 'button',
        className: 'dsc-jump-pill dsc-unread-pill',
        onClick: handleReadPill,
      }, `${safe.unread} 条未读 · 点击定位`));
    }
    if (newCount > 0) {
      children.push(h('button', {
        key: 'new-pill',
        type: 'button',
        className: 'dsc-jump-pill dsc-new-pill',
        onClick: () => { scrollToBottom('smooth'); setNewCount(0); },
      }, `${newCount} 条新消息`));
    }
    children.push(footer);

    return h('div', {
      className: rootClass,
      ref: rootRef,
      role: 'region',
      'aria-label': '工作群聊',
      'data-ds-core': 'chat',
    }, ...children);
  }

  Chat.displayName = 'DsCoreChat';
  return Chat;
}
