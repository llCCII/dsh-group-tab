// ds-core 入口：事件投影、群聊组件、中文摘要与常量。

export { VERSION } from './src/constants.mjs';
export {
  SEAT_ROLES, MEMBER_STATES, FILE_STATES, FILE_STATE_LABELS,
  MESSAGE_KINDS, MESSAGE_STATUSES, MESSAGE_STATUS_LABELS,
  EFFECT_TYPES, FAULT_PRIORITY, EVENT_DICTIONARY, EVENT_TYPE_GROUPS,
  MEMBER_FIELDS, MESSAGE_FIELDS, FILE_FIELDS, EFFECT_FIELDS, VIEW_FIELDS,
} from './src/constants.mjs';

export { project } from './src/project.mjs';
export { createChat } from './src/chat.mjs';
export { createDefaultAvatar } from './src/avatar.mjs';
export { CHAT_CSS, injectStyles } from './src/styles.mjs';
export {
  normalizeText, splitSentences, summarizeText, buildBubble, summarizeMessage,
  extractMentionIds, truncateWithEllipsis, SHORT_LIMIT, SUMMARY_MAX, BUBBLE_TARGET,
} from './src/summary.mjs';
export {
  EMPTY_VIEW, toSafeView, buildChatItems, formatTimeSeparator, shouldShowTime,
  isSendKey, insertMention, wiringNote, displayNameOf, nameOfMap,
} from './src/chatModel.mjs';