// 局部作用域样式：所有选择器以 .dsc- 开头，不污染宿主全局样式。

export const CHAT_CSS = `
.dsc-root {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  min-width: 0;
  box-sizing: border-box;
  color-scheme: dark;
  background: #15171e;
  color: #eef1f7;
  font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", system-ui, sans-serif;
  font-size: 14px;
  line-height: 1.45;
  border-radius: inherit;
  overflow: hidden;
  -webkit-font-smoothing: antialiased;
}
.dsc-root *, .dsc-root *::before, .dsc-root *::after { box-sizing: border-box; }
.dsc-root button { font-family: inherit; }
.dsc-root button:focus-visible,
.dsc-root textarea:focus-visible {
  outline: 2px solid #63e2c4;
  outline-offset: 1px;
}
.dsc-header {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 14px;
  background: #1b1e27;
  border-bottom: 1px solid #343945;
  min-width: 0;
}
.dsc-title { font-weight: 600; font-size: 15px; color: #f0f3fa; white-space: nowrap; }
.dsc-sub { font-size: 12px; color: #a6b0c2; white-space: nowrap; }
.dsc-list {
  flex: 1 1 0%;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 8px 12px 14px;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
}
.dsc-empty { text-align: center; color: #a6b0c2; font-size: 13px; padding: 36px 8px; }
.dsc-time { text-align: center; color: #a6b0c2; font-size: 12px; margin: 10px 0 6px; user-select: none; }
.dsc-unread-divider {
  display: flex; align-items: center; gap: 8px;
  color: #fed085; font-size: 12px; margin: 10px 0 6px; user-select: none;
}
.dsc-unread-divider::before, .dsc-unread-divider::after {
  content: ""; flex: 1 1 auto; height: 1px; background: #735c32;
}
.dsc-system { text-align: center; margin: 8px 0; }
.dsc-latest { flex: none; display: grid; gap: 4px; padding: 7px 12px; border-bottom: 1px solid #354255; max-height: 34%; overflow: auto; }
.dsc-highlight small { flex: none; max-width: 36%; }
.dsc-highlight { display: flex; font: inherit; gap: 8px; align-items: baseline; text-align: left; color: inherit; background: #1c2a3c; border: 0; border-radius: 5px; padding: 5px 8px; cursor: pointer; overflow-wrap: anywhere; }
.dsc-highlight small, .dsc-activity-meta, .dsc-evidence small { color: #c2c9d7; }
.dsc-activity { margin: 6px 0; border-left: 2px solid #59868f; padding: 4px 8px; }
.dsc-activity-meta { font-size: 12px; margin-bottom: 4px; }
.dsc-evidence { margin: 5px 0; padding-left: 20px; }
.dsc-evidence li { padding: 4px; overflow-wrap: anywhere; }
.dsc-activity [data-located=true] { outline: 1px solid #78d5c2; }
.dsc-system > span {
  display: inline-block; max-width: 92%;
  padding: 2px 8px; border-radius: 4px;
  background: rgba(255,255,255,.055); color: #a6b0c2;
  font-size: 12px; line-height: 1.5;
  overflow-wrap: anywhere; word-break: break-word; white-space: pre-wrap;
}
.dsc-row { display: flex; align-items: flex-start; gap: 8px; margin: 8px 0; max-width: 100%; }
.dsc-row.dsc-self { flex-direction: row-reverse; }
.dsc-avatar-btn {
  flex: 0 0 auto; padding: 0; margin: 0; border: 0; background: none;
  width: 36px; height: 36px; border-radius: 6px; overflow: hidden; cursor: pointer;
  line-height: 0;
}
.dsc-avatar-btn:hover { filter: brightness(0.96); }
.dsc-avatar-svg { display: block; width: 100%; height: 100%; image-rendering: pixelated; border-radius: 6px; }
.dsc-row-main { display: flex; flex-direction: column; align-items: flex-start; min-width: 0; max-width: min(78%, 560px); }
.dsc-row.dsc-self .dsc-row-main { align-items: flex-end; }
.dsc-sender {
  margin: 0 4px 2px; padding: 0; border: 0; background: none;
  font-size: 12px; color: #c7cedc; max-width: 100%;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
button.dsc-sender { cursor: pointer; }
button.dsc-sender:hover { color: #f0f3fa; text-decoration: underline; }
.dsc-bubble {
  position: relative;
  max-width: 100%;
  padding: 8px 10px;
  background: #262b37;
  border: 1px solid rgba(0, 0, 0, 0.05);
  border-radius: 8px;
  box-shadow: 0 1px 1px rgba(0, 0, 0, 0.05);
  font-size: 14px;
  line-height: 1.5;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.dsc-row.dsc-self .dsc-bubble { background: #19493f; border-color: #286257; }
.dsc-text { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
.dsc-text-caption { margin: 0 0 6px; font-size: 13px; color: #c7cedc; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
.dsc-link-btn {
  display: inline-block; margin-top: 4px; padding: 2px 0;
  border: 0; background: none; color: #63e2c4; font-size: 12px; cursor: pointer; text-align: left;
}
.dsc-link-btn:hover { text-decoration: underline; }
.dsc-quote {
  display: block; width: 100%; max-width: 100%;
  margin: 0 0 6px; padding: 4px 6px;
  border: 0; border-left: 3px solid #b3b3b3; border-radius: 4px;
  background: rgba(0, 0, 0, 0.055);
  color: #c7cedc; font-size: 12px; line-height: 1.4; text-align: left; cursor: pointer;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.dsc-quote:hover { background: rgba(0, 0, 0, 0.09); }
.dsc-file-card {
  display: block; width: 100%; min-width: 180px; max-width: 100%;
  margin: 0; padding: 8px 10px;
  border: 1px solid #343945; border-radius: 8px;
  background: #1c212c; color: inherit; text-align: left; cursor: pointer;
  font: inherit;
}
.dsc-file-card:hover { border-color: #63e2c4; background: #303949; }
.dsc-file-name { font-weight: 600; font-size: 13px; color: #f0f3fa; overflow-wrap: anywhere; word-break: break-word; }
.dsc-file-meta { margin-top: 3px; font-size: 12px; color: #a6b0c2; overflow-wrap: anywhere; word-break: break-word; }
.dsc-file-reason { margin-top: 4px; font-size: 12px; color: #ff979d; overflow-wrap: anywhere; word-break: break-word; }
.dsc-file-state { display: inline-block; padding: 0 5px; border-radius: 3px; font-size: 11px; line-height: 17px; }
.dsc-file-state-submitted { background: #423722; color: #fed085; }
.dsc-file-state-received { background: #213a55; color: #98caf5; }
.dsc-file-state-reviewing { background: #393055; color: #ccbaff; }
.dsc-file-state-returned { background: #49302b; color: #ff979d; }
.dsc-file-state-approved { background: #19493f; color: #8bf0ce; }
.dsc-file-state-accepted { background: #19493f; color: #8bf0ce; }
.dsc-file-state-delivered { background: #19493f; color: #8bf0ce; }
.dsc-file-missing { font-size: 12px; color: #ff979d; }
.dsc-status { margin: 2px 4px 0; font-size: 11px; color: #a6b0c2; }
.dsc-status-failed { color: #ff979d; }
.dsc-retry {
  margin-left: 4px; padding: 0 4px;
  border: 1px solid #343945; border-radius: 3px; background: #262b37;
  color: #63e2c4; font-size: 11px; cursor: pointer;
}
.dsc-retry:disabled { color: #a6b0c2; border-color: #343945; cursor: not-allowed; }
.dsc-msg-actions {
  display: flex; gap: 6px; margin: 2px 4px 0;
  transition: opacity 0.12s ease;
}
.dsc-row.dsc-self .dsc-msg-actions { flex-direction: row-reverse; }
.dsc-msg-action {
  padding: 1px 4px; border: 0; border-radius: 3px; background: none;
  color: #a6b0c2; font-size: 11px; line-height: 1.5; cursor: pointer;
}
.dsc-msg-action:hover { background: rgba(0, 0, 0, 0.06); color: #f0f3fa; }
.dsc-msg-action:disabled { color: #a6b0c2; cursor: not-allowed; }
@media (hover: hover) and (pointer: fine) {
  .dsc-row .dsc-msg-actions { opacity: 0; }
  .dsc-row:hover .dsc-msg-actions,
  .dsc-row:focus-within .dsc-msg-actions,
  .dsc-flash .dsc-msg-actions { opacity: 1; }
}
.dsc-jump-pill {
  position: absolute; right: 12px; z-index: 4;
  max-width: min(230px, 70%);
  padding: 4px 10px;
  border: 1px solid #343945; border-radius: 14px;
  background: #262b37; color: #63e2c4; font-size: 12px; line-height: 1.5;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.1); cursor: pointer;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.dsc-unread-pill { top: 50px; }
.dsc-new-pill { bottom: 132px; }
.dsc-flash .dsc-bubble { animation: dsc-flash 1.3s ease-out 1; }
@keyframes dsc-flash {
  0% { box-shadow: 0 0 0 3px rgba(255, 176, 32, 0.85); }
  100% { box-shadow: 0 0 0 0 rgba(255, 176, 32, 0); }
}
.dsc-footer {
  position: relative; flex: 0 0 auto;
  padding: 8px 10px 9px;
  background: #1b1e27; border-top: 1px solid #343945;
  min-width: 0;
}
.dsc-reply-preview {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 5px 8px; margin-bottom: 6px;
  background: #262b37; border-radius: 4px; font-size: 12px; color: #c7cedc; min-width: 0;
}
.dsc-reply-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsc-icon-btn { flex: 0 0 auto; border: 0; background: none; color: #c7cedc; font-size: 12px; cursor: pointer; padding: 2px 4px; }
.dsc-toolbar { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; min-width: 0; }
.dsc-tool-btn {
  padding: 2px 9px; border: 1px solid #343945; border-radius: 5px;
  background: #262b37; color: #f0f3fa; font-size: 13px; cursor: pointer;
}
.dsc-tool-btn:disabled { color: #a6b0c2; cursor: not-allowed; }
.dsc-hint { margin-left: auto; font-size: 11px; color: #a6b0c2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsc-mention-panel {
  position: absolute; left: 10px; right: 10px; bottom: 100%; z-index: 5;
  margin-bottom: 4px; padding: 4px;
  max-height: 180px; overflow-y: auto;
  background: #262b37; border: 1px solid #343945; border-radius: 8px;
  box-shadow: 0 -4px 12px rgba(0, 0, 0, 0.1);
}
.dsc-mention-item {
  display: flex; align-items: center; gap: 6px; width: 100%;
  padding: 5px 6px; border: 0; border-radius: 6px; background: none;
  text-align: left; font-size: 13px; color: #f0f3fa; cursor: pointer;
}
.dsc-mention-item:hover { background: #303949; }
.dsc-mention-avatar { flex: 0 0 auto; width: 20px; height: 20px; border-radius: 4px; overflow: hidden; line-height: 0; }
.dsc-mention-avatar .dsc-avatar-svg { width: 20px; height: 20px; }
.dsc-composer { display: flex; align-items: flex-end; gap: 6px; min-width: 0; }
.dsc-input {
  flex: 1 1 auto; min-width: 0; min-height: 36px; max-height: 120px;
  padding: 7px 10px;
  border: 1px solid #343945; border-radius: 6px;
  background: #262b37; color: #f0f3fa;
  font: inherit; line-height: 1.4;
  resize: none; overflow-y: auto; outline: none;
}
.dsc-input:focus { border-color: #63e2c4; }
.dsc-input:disabled { background: #1b1e27; color: #a6b0c2; cursor: not-allowed; }
.dsc-send {
  flex: 0 0 auto; min-height: 36px; padding: 7px 14px;
  border: 0; border-radius: 6px; background: #6be3c5; color: #10221f;
  font: inherit; cursor: pointer;
}
.dsc-send:hover { background: #8df3d9; }
.dsc-send:disabled { background: #2a403e; color: #afcac4; cursor: not-allowed; }
.dsc-wire-note {
  margin-top: 6px; padding: 4px 7px;
  background: #423722; border: 1px solid #735c32; border-radius: 4px;
  color: #fed085; font-size: 11px; line-height: 1.5;
  overflow-wrap: anywhere; word-break: break-word;
}
.dsc-reduced *, .dsc-reduced *::before, .dsc-reduced *::after {
  animation: none !important;
  transition: none !important;
  scroll-behavior: auto !important;
}
@media (max-width: 480px) {
  .dsc-list { padding: 6px 8px 10px; }
  .dsc-row-main { max-width: 84%; }
  .dsc-hint { display: none; }
  .dsc-file-card { min-width: 150px; }
  .dsc-bubble { padding: 7px 9px; }
}
@media (max-height: 420px) {
  .dsc-header { padding: 5px 12px; }
  .dsc-footer { padding: 5px 8px 6px; }
}
`;

const STYLE_ID = 'dsc-chat-styles';

export function injectStyles() {
  if (typeof document === 'undefined' || !document) return false;
  const mounted=document.getElementById?.(STYLE_ID);
  if (mounted) {
    if (mounted.textContent !== CHAT_CSS) mounted.textContent=CHAT_CSS;
    return false;
  }
  const head = document.head || document.getElementsByTagName('head')[0];
  if (!head || typeof document.createElement !== 'function') return false;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CHAT_CSS;
  head.appendChild(style);
  return true;
}
