import {
  readAppShellPreference,
  selectConversationProject,
  writeAppShellPreference,
} from './app-shell-utils.js';
import {
  applyConversationChatEvent,
  conversationHasOpenSession,
  conversationRunContext,
  createConversationState,
  loadConversationTranscript,
  rotateConversationTranscript,
  selectConversationProvider,
  startConversationTurn,
} from './conversation-state.js';
import { createConversationRunController } from './conversation-run-controller.js';
import {
  conversationSlashHelpText,
  inspectConversationSlash,
  mergeConversationSlashCommands,
  planConversationSlash,
  validateConversationEffort,
  validateConversationModel,
} from './conversation-slash.js';
import {
  CONVERSATION_ATTACHMENT_LIMITS,
  conversationHistoryKey,
  conversationProvider,
  conversationProviderOptions,
  dataUrlBase64,
  flattenConversationHistory,
  inspectPastedImage,
  latestConversationSession,
} from './conversation-tools.js';
import { sessionBudgetBadge, sessionBudgetBlocks } from './session-budget-utils.js';
import {
  composePromptWithReviewNotes,
  parseUnifiedDiff,
  removeReviewNote,
  upsertReviewNote,
} from './conversation-diff-utils.js';
import {
  MAX_QUEUED_FOLLOW_UPS,
  enqueueProjectFollowUp,
  projectFollowUps,
  removeProjectFollowUp,
  shiftProjectFollowUp,
  shouldAutoDispatchFollowUp,
} from './conversation-queue-utils.js';

export const CONVERSATION_PROMPT_MAX_BYTES = 64 * 1024;
const STOPPING_WATCHDOG_MS = 10_000;
// Mirrors codex_chat.rs MAX_ACTIVE_RUNS: the backend refuses a fifth turn.
export const MAX_PARALLEL_CONVERSATION_RUNS = 4;
const MAX_DROPPED_PATH_COUNT = 16;
const MAX_DROPPED_PATH_BYTES = 16 * 1024;
const MAX_DROPPED_PATH_CHARS = 4096;
const DROPPED_PATH_CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const CONVERSATION_LINK_MEDIA_DATA_URL_MAX_CHARS = 24 * 1024 * 1024;
const CONVERSATION_LINK_IMAGE_DATA_URL = /^data:image\/(?:png|jpeg|gif|webp|bmp|x-icon|avif|heic);base64,[a-z\d+/]*={0,2}$/i;
const CONVERSATION_LINK_VIDEO_DATA_URL = /^data:video\/(?:mp4|webm);base64,[a-z\d+/]*={0,2}$/i;

const utf8Encoder = typeof globalThis.TextEncoder === 'function'
  ? new globalThis.TextEncoder()
  : null;

export function utf8ByteLength(value) {
  const source = String(value ?? '');
  if (utf8Encoder) return utf8Encoder.encode(source).byteLength;

  let bytes = 0;
  for (const character of source) {
    const codePoint = character.codePointAt(0);
    if (codePoint <= 0x7f) bytes += 1;
    else if (codePoint <= 0x7ff) bytes += 2;
    else if (codePoint <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

export function inspectConversationPrompt(value) {
  const prompt = String(value ?? '').trim();
  const byteLength = utf8ByteLength(prompt);
  return {
    prompt,
    byteLength,
    tooLong: byteLength > CONVERSATION_PROMPT_MAX_BYTES,
  };
}

const MANAGE_SNIPPETS_VALUE = '__manage__';
const COLLAPSE_MESSAGE_CHARS = 3000;

/** 历史里实际出现过的 CLI，按条数从多到少，用来生成筛选。 */
export function conversationHistoryTools(sessions) {
  const counts = new Map();
  for (const session of Array.isArray(sessions) ? sessions : []) {
    const tool = String(session?.tool || '').trim();
    if (!tool) continue;
    const seen = counts.get(tool) || { tool, label: session.label || tool, count: 0 };
    seen.count += 1;
    counts.set(tool, seen);
  }
  return [...counts.values()].sort((left, right) => (
    right.count - left.count || left.tool.localeCompare(right.tool)
  ));
}

/** 长回答默认收起。按字数判定，避免每帧去量高度触发重排。 */
export function shouldCollapseMessage(message) {
  return Boolean(
    message
    && message.role === 'assistant'
    && !message.pending
    && String(message.text || '').length > COLLAPSE_MESSAGE_CHARS,
  );
}

const BASE_CONVERSATION_STARTERS = [
  { label: '梳理项目现状', prompt: '帮我看看这个项目目前做到哪里了，并给出下一步建议' },
  { label: '整理下一步计划', prompt: '阅读这个项目，帮我把接下来要做的事情整理成清晰计划' },
];

/** 空状态的快捷句跟着项目现场走，别永远是同样三句。 */
export function conversationStarters(context) {
  const suggestions = [BASE_CONVERSATION_STARTERS[0]];
  if (context?.isRepo && context.dirty) {
    suggestions.push({
      label: '看看这些改动',
      prompt: '看看当前未提交的改动都改了什么，指出可能的问题和影响',
    });
  }
  if (context?.exists && !context.claudeMd) {
    suggestions.push({
      label: '写份项目说明',
      prompt: '阅读这个项目，帮我写一份给新人看的简明项目说明',
    });
  }
  if (context?.isRepo && Array.isArray(context.commits) && context.commits.length) {
    suggestions.push({
      label: '说说最近提交',
      prompt: '总结这个项目最近几次提交分别做了什么',
    });
  }
  suggestions.push(BASE_CONVERSATION_STARTERS[1]);
  return suggestions.slice(0, 3);
}

/**
 * 光标处正在写的 `@xxx`。只有紧跟空白或行首的 `@` 才算，token 里不允许空格，
 * 免得把邮箱、装饰符号和普通文本都当成引用。
 */
export function inspectConversationMention(value, caret) {
  const text = String(value ?? '');
  const position = Number.isInteger(caret)
    ? Math.max(0, Math.min(caret, text.length))
    : text.length;
  const head = text.slice(0, position);
  const at = head.lastIndexOf('@');
  const idle = { active: false, query: '', start: position, end: position };
  if (at < 0) return idle;
  const before = at === 0 ? '' : head[at - 1];
  if (before && !/\s/.test(before)) return idle;
  const query = head.slice(at + 1);
  if (/\s/.test(query) || query.length > 120) return idle;
  return { active: true, query, start: at, end: position };
}

/** 命中的是消息序号，交给渲染层去定位节点。 */
export function conversationSearchHits(messages, query) {
  const needle = String(query || '').trim().toLocaleLowerCase('zh-CN');
  if (!needle) return [];
  return (Array.isArray(messages) ? messages : []).flatMap((message, index) => (
    String(message?.text || '').toLocaleLowerCase('zh-CN').includes(needle) ? [index] : []
  ));
}

/** 把当前对话拼成一份能直接读的 Markdown，不带任何内部字段。 */
export function conversationMarkdown({ projectName = '', messages = [], now = Date.now() } = {}) {
  const head = [
    `# ${String(projectName || '对话记录').trim() || '对话记录'}`,
    '',
    `导出时间：${new Date(now).toLocaleString('zh-CN')}`,
    '',
  ];
  const body = (Array.isArray(messages) ? messages : []).flatMap(message => {
    const text = String(message?.text || '').trim();
    if (!text) return [];
    const who = message.role === 'user' ? '你' : String(message.tool || '助手');
    return [`## ${who}`, '', text, ''];
  });
  return [...head, ...body].join('\n');
}

const CHANGED_FILE_LABELS = {
  M: '修改',
  A: '新增',
  D: '删除',
  R: '重命名',
  C: '复制',
  U: '冲突',
  '??': '新文件',
  gone: '已提交或还原',
};

export function changedFileLabel(status) {
  const key = String(status || '').trim().toUpperCase();
  if (key === 'GONE') return CHANGED_FILE_LABELS.gone;
  return CHANGED_FILE_LABELS[key] || CHANGED_FILE_LABELS[key.slice(0, 1)] || '改动';
}

export function normalizeProjectChanges(context) {
  if (!context || !context.isRepo) return null;
  const files = Array.isArray(context.files) ? context.files : [];
  return {
    files: files
      .filter(file => file && typeof file.path === 'string' && file.path)
      .map(file => ({ status: String(file.status || 'M'), path: file.path })),
    more: Math.max(0, Number(context.filesMore) || 0),
  };
}

/**
 * What this turn changed on disk, not what the CLI said it did. Git's status is
 * capped at 20 entries, so a truncated snapshot can only be reported as partial.
 */
export function diffProjectChanges(before, after) {
  if (!before || !after) return { files: [], more: 0, partial: false };
  const beforeStatus = new Map(before.files.map(file => [file.path, file.status]));
  const afterPaths = new Set(after.files.map(file => file.path));
  const touched = after.files.filter(file => beforeStatus.get(file.path) !== file.status);
  const settled = before.files
    .filter(file => !afterPaths.has(file.path))
    .map(file => ({ status: 'gone', path: file.path }));
  return {
    files: [...touched, ...settled].slice(0, 20),
    more: after.more,
    partial: before.more > 0 || after.more > 0,
  };
}

const DEFERRED_CONVERSATION_EVENT_KINDS = new Set([
  'assistant_delta',
  'activity',
  'plan',
  'thread',
  'notice',
]);

// Streaming metadata can arrive in bursts. Keep terminal events immediate so
// their final state is never held behind a queued visual update.
export function conversationEventRenderMode(previousState, nextState, event) {
  if (nextState === previousState) return 'none';
  return DEFERRED_CONVERSATION_EVENT_KINDS.has(event?.kind) ? 'deferred' : 'immediate';
}

export async function confirmConversationDeletion(confirm, notify, message, unavailableMessage) {
  if (typeof confirm !== 'function') {
    notify?.(unavailableMessage, 'error');
    return false;
  }
  return Boolean(await confirm({
    title: '确认删除',
    message,
    confirmText: '删除',
    danger: true,
  }));
}

function promptTooLongMessage(byteLength) {
  return `消息过长：当前 ${byteLength.toLocaleString('zh-CN')} 字节，最多 64 KiB，请删减后再发送`;
}

function element(document, tag, className, text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function relativeTime(value, now = Date.now()) {
  const stamp = Number(value || 0);
  const diff = Math.max(0, now - stamp);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  return days < 30 ? `${days} 天前` : new Date(stamp).toLocaleDateString('zh-CN');
}

function conversationMediaFallback(document, node, label = '媒体文件暂时无法显示') {
  const fallback = element(document, 'span', 'conversation-media-fallback', label);
  fallback.setAttribute('role', 'status');
  if (typeof node?.replaceWith === 'function') node.replaceWith(fallback);
  else node?.parentElement?.replaceChild?.(fallback, node);
}

function isLocalConversationMediaSource(source) {
  const value = String(source || '').trim();
  if (!value || value.length > 4096 || /[\0-\x1f\x7f]/.test(value)) return false;
  if (/^(?:data|blob|https?):/i.test(value)) return false;
  return !/^[a-z][a-z\d+.-]*:/i.test(value) || value.startsWith('file://');
}

function renderConversationAttachments(document, target, attachments) {
  if (!Array.isArray(attachments) || !attachments.length) return;
  const group = element(document, 'div', 'conversation-message-attachments');
  attachments.forEach(attachment => {
    if (attachment?.kind !== 'image' || !String(attachment.dataUrl || '').startsWith('data:image/')) {
      return;
    }
    const image = element(document, 'img', 'conversation-message-attachment');
    image.alt = String(attachment.alt || '会话图片');
    image.loading = 'lazy';
    image.decoding = 'async';
    image.setAttribute('referrerpolicy', 'no-referrer');
    image.addEventListener('error', () => conversationMediaFallback(document, image, '这张历史图片无法显示'));
    image.addEventListener('click', () => openImagePreview(attachment.dataUrl, document));
    image.src = attachment.dataUrl;
    group.appendChild(image);
  });
  if (group.children.length) target.appendChild(group);
}

function openImagePreview(source, document = globalThis.document) {
  const mask = document.getElementById('conversation-image-preview');
  const image = document.getElementById('conversation-image-preview-img');
  if (!mask || !image || !String(source || '').startsWith('data:image/')) return;
  image.src = source;
  mask.hidden = false;
  mask.focus?.();
}

function closeImagePreview() {
  const mask = document.getElementById('conversation-image-preview');
  const image = document.getElementById('conversation-image-preview-img');
  if (!mask || mask.hidden) return;
  mask.hidden = true;
  if (image) image.src = '';
}

function renderMarkdown(document, target, text, loadLocalMedia) {
  const source = String(text || '');
  if (!window.marked || !window.DOMPurify) {
    target.textContent = source;
    return;
  }
  try {
    const raw = window.marked.parse(source, { gfm: true, breaks: true });
    target.innerHTML = window.DOMPurify.sanitize(raw, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['style', 'iframe', 'object', 'embed'],
      FORBID_ATTR: ['style', 'id', 'name'],
    });
  } catch (_) {
    // Rendering must not hide a completed reply or prevent run-state cleanup.
    // Plain text is safe even when Markdown parsing or sanitization fails.
    target.textContent = source;
    return;
  }
  target.querySelectorAll('a[href]').forEach(link => {
    link.setAttribute('rel', 'noopener noreferrer');
    link.setAttribute('target', '_blank');
  });
  target.querySelectorAll('img[src]').forEach(image => {
    const source = image.getAttribute('src') || '';
    image.alt = image.alt || '对话媒体';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.setAttribute('referrerpolicy', 'no-referrer');
    image.removeAttribute('src');
    if (!isLocalConversationMediaSource(source) || typeof loadLocalMedia !== 'function') {
      conversationMediaFallback(document, image);
      return;
    }
    image.classList.add('is-loading');
    image.setAttribute('aria-busy', 'true');
    void loadLocalMedia(image, source);
  });
}

function newRunId() {
  const token = globalThis.crypto?.randomUUID?.()
    || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `chat-${token}`.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 90);
}

export const CONVERSATION_UNGROUPED_LABEL = '未分组';

export function conversationProjectGroupName(project) {
  const name = String(project?.group || '').trim();
  return name || CONVERSATION_UNGROUPED_LABEL;
}

export function conversationProjectMatchesQuery(project, query) {
  const needle = String(query || '').trim().toLocaleLowerCase('zh-CN');
  if (!needle) return true;
  const haystack = `${project?.name || ''} ${project?.localPath || ''} ${project?.group || ''}`
    .toLocaleLowerCase('zh-CN');
  return haystack.includes(needle);
}

export function shouldAutoResumeLatestConversation({
  requested = false,
  running = false,
  hasOpenSession = false,
  composerDraft = '',
  session = null,
} = {}) {
  return Boolean(
    requested
    && !running
    && !hasOpenSession
    && !String(composerDraft || '').trim()
    && typeof session?.id === 'string'
    && session.id
  );
}

export function groupConversationProjects(projects) {
  const buckets = new Map();
  for (const project of Array.isArray(projects) ? projects : []) {
    const name = conversationProjectGroupName(project);
    if (!buckets.has(name)) buckets.set(name, []);
    buckets.get(name).push(project);
  }
  return [...buckets.keys()]
    .sort((left, right) => {
      if (left === CONVERSATION_UNGROUPED_LABEL) return 1;
      if (right === CONVERSATION_UNGROUPED_LABEL) return -1;
      return left.localeCompare(right, 'zh-CN');
    })
    .map(name => ({ name, projects: buckets.get(name) }));
}

export function installConversationMode({
  document,
  storage,
  invoke,
  listen,
  notify,
  loadHistory,
  invalidateHistory,
  onProjectPreference,
  onOpenFolder,
  onOpenInTerminal,
  onRefreshProject,
  onManageSnippets,
  onMemoryRead,
  onMemorySaved,
  onReloadProjects,
  confirm,
}) {
  const dom = {
    projectSearch: document.getElementById('conversation-project-search'),
    projectList: document.getElementById('conversation-project-list'),
    historyList: document.getElementById('conversation-history-list'),
    historyFilter: document.getElementById('conversation-history-filter'),
    historyState: document.getElementById('conversation-history-state'),
    newChat: document.getElementById('conversation-new-chat'),
    exportChat: document.getElementById('conversation-export'),
    projectName: document.getElementById('conversation-project-name'),
    projectPath: document.getElementById('conversation-project-path'),
    assistantBadge: document.getElementById('conversation-assistant-badge'),
    assistantName: document.getElementById('conversation-assistant-name'),
    providerState: document.getElementById('conversation-provider-state'),
    status: document.getElementById('conversation-status'),
    stream: document.getElementById('conversation-messages'),
    empty: document.getElementById('conversation-empty'),
    starters: document.getElementById('conversation-starter-list'),
    scrollBottom: document.getElementById('conversation-scroll-bottom'),
    searchBar: document.getElementById('conversation-search-bar'),
    searchInput: document.getElementById('conversation-search-input'),
    searchCount: document.getElementById('conversation-search-count'),
    searchPrev: document.getElementById('conversation-search-prev'),
    searchNext: document.getElementById('conversation-search-next'),
    searchClose: document.getElementById('conversation-search-close'),
    composer: document.getElementById('conversation-composer'),
    queueBar: document.getElementById('conversation-queue-bar'),
    reviewNotes: document.getElementById('conversation-review-notes'),
    attachments: document.getElementById('conversation-attachments'),
    attachImage: document.getElementById('conversation-attach-image'),
    composerMore: document.getElementById('conversation-compose-more'),
    moreToggle: document.getElementById('conversation-more-toggle'),
    moreMenu: document.getElementById('conversation-more-menu'),
    manageSnippets: document.getElementById('conversation-manage-snippets'),
    composerBox: document.querySelector('.conversation-composer-box'),
    imagePreview: document.getElementById('conversation-image-preview'),
    filePreview: document.getElementById('conversation-file-preview'),
    filePreviewTitle: document.getElementById('conversation-file-preview-title'),
    filePreviewPath: document.getElementById('conversation-file-preview-path'),
    filePreviewBody: document.getElementById('conversation-file-preview-body'),
    filePreviewSwitch: document.getElementById('conversation-file-preview-switch'),
    filePreviewClose: document.getElementById('conversation-file-preview-close'),
    filePreviewOk: document.getElementById('conversation-file-preview-ok'),
    addProject: document.getElementById('conversation-add-project'),
    createOverlay: document.getElementById('conversation-create-overlay'),
    createClose: document.getElementById('conversation-create-close'),
    createFolder: document.getElementById('conversation-create-folder'),
    createFolderPath: document.getElementById('conversation-create-folder-path'),
    createName: document.getElementById('conversation-create-name'),
    createGroup: document.getElementById('conversation-create-group'),
    createGroupList: document.getElementById('conversation-create-group-list'),
    createCancel: document.getElementById('conversation-create-cancel'),
    createSave: document.getElementById('conversation-create-save'),
    slashMenu: document.getElementById('conversation-slash-menu'),
    mentionMenu: document.getElementById('conversation-mention-menu'),
    snippetSelect: document.getElementById('conversation-snippet-select'),
    snippetPicker: document.getElementById('conversation-snippet-picker'),
    handoffNote: document.getElementById('conversation-handoff-note'),
    approval: document.getElementById('conversation-approval'),
    approvalBadge: document.getElementById('conversation-approval-badge'),
    approvalReason: document.getElementById('conversation-approval-reason'),
    approvalCommand: document.getElementById('conversation-approval-command'),
    approvalAllow: document.getElementById('conversation-approval-allow'),
    approvalDeny: document.getElementById('conversation-approval-deny'),
    tuningToggle: document.getElementById('conversation-tuning-toggle'),
    tuningSummary: document.getElementById('conversation-tuning-summary'),
    tuningPanel: document.getElementById('conversation-tuning-panel'),
    openTerminal: document.getElementById('conversation-open-terminal'),
    handoff: document.getElementById('conversation-handoff'),
    assistantOverlay: document.getElementById('conversation-assistant-overlay'),
    assistantTitle: document.getElementById('conversation-assistant-title'),
    assistantHint: document.getElementById('conversation-assistant-hint'),
    assistantList: document.getElementById('conversation-assistant-list'),
    assistantClose: document.getElementById('conversation-assistant-close'),
    assistantCancel: document.getElementById('conversation-assistant-cancel'),
    safetyNote: document.getElementById('conversation-safety-note'),
    send: document.getElementById('conversation-send'),
    stop: document.getElementById('conversation-stop'),
    composerHint: document.getElementById('conversation-composer-hint'),
    changesSection: document.querySelector('.conversation-changes-section'),
    changesList: document.getElementById('conversation-changes-list'),
    changesCount: document.getElementById('conversation-changes-count'),
    activityList: document.getElementById('conversation-activity-list'),
    planList: document.getElementById('conversation-plan-list'),
    planSection: document.querySelector('.conversation-plan-section'),
    activitySection: document.querySelector('.conversation-activity-section'),
    projectContext: document.getElementById('conversation-project-context'),
    openFolder: document.getElementById('conversation-open-folder'),
    refreshProject: document.getElementById('conversation-refresh-project'),
  };

  const initialPreference = readAppShellPreference(storage);
  let projects = [];
  let snippets = [];
  let installedCliIds = null;
  let selectedProject = null;
  let pendingAttachments = [];
  // 正在异步读取（尚未落进待发送区）的图片数：并发粘贴/拖放的预检要把它们算上，
  // 否则两次事件都看到旧长度，合计会超过上限、发送时才被后端整轮拒绝。
  let attachmentLoadReservations = 0;
  let createFolderValue = '';
  let state = createConversationState({ providerId: initialPreference.providerId });
  let projectContext = null;
  let projectContextError = '';
  let contextLoading = false;
  let historyRevision = 0;
  let transcriptRevision = 0;
  let contextRevision = 0;
  let filePreviewRevision = 0;
  let filePreviewTrigger = null;
  let filePreviewCurrentPath = '';
  let destroyed = false;
  let composerComposing = false;
  const startComposerComposition = () => { composerComposing = true; };
  const resetComposerComposition = () => { composerComposing = false; };
  let unlisten = null;
  const dragUnlisteners = [];
  let listenerReady = false;
  let listenerError = '';
  let renderTimer = null;
  let elapsedTimer = null;
  let inlineAlert = null;
  let inlineResume = null;
  let inlineRetry = null;
  let searchOpen = false;
  let searchIndex = 0;
  let mentionFiles = [];
  let mentionIndex = 0;
  let mentionRevision = 0;
  let mentionDismissed = false;
  let historyToolFilter = '';
  let sessionTitles = {};
  let renamingKey = '';
  let deletingHistory = null;
  let resumeLatestOnHistory = false;
  let remoteUnlisten = null;
  // 手机请求在读历史/转录的 await 期间先占住项目，免得桌面或另一条手机请求插进来。
  const remotePending = new Map();
  const remotePreparingRuns = new Map();
  // Each project keeps its own transcript, draft and run, so a turn started in
  // one project keeps streaming while the user reads or types in another.
  const conversationStates = new Map();
  const conversationDrafts = new Map();
  const activeRuns = new Map();
  const settledRuns = new Map();
  const stoppingWatchdogs = new Map();
  const deleteAfterRun = new Map();
  const lastRunSummary = new Map();
  const changeReports = new Map();
  const collapsedProjectGroups = new Set();
  const seenProjectGroups = new Set();
  const projectMediaCache = new Map();
  const projectReviewNotes = new Map();
  const followUpQueues = new Map();
  const sendQueuedOnStop = new Set();
  const turnStepsByMessageKey = new Map();
  const expandedTurnSteps = new Set();
  const messageNodes = new Map();
  const expandedMessages = new Set();
  let messageFollowRevision = 0;
  let messageFollowActive = false;
  let forceFollowOnNextMessageRender = false;
  const trackedMessageMedia = new WeakSet();
  const runController = createConversationRunController({ invoke });

  function closeFilePreview() {
    filePreviewRevision += 1;
    dom.filePreview?.classList?.remove('active');
    dom.filePreview?.removeAttribute?.('aria-busy');
    stopFilePreviewMedia();
    if (dom.filePreviewBody) dom.filePreviewBody.replaceChildren();
    if (dom.filePreviewSwitch) {
      dom.filePreviewSwitch.hidden = true;
      dom.filePreviewSwitch.onclick = null;
    }
    const trigger = filePreviewTrigger;
    filePreviewTrigger = null;
    filePreviewCurrentPath = '';
    trigger?.focus?.({ preventScroll: true });
  }

  function stopFilePreviewMedia() {
    dom.filePreviewBody?.querySelectorAll?.('video')?.forEach(video => {
      try {
        video.pause?.();
        video.removeAttribute?.('src');
        video.load?.();
      } catch (_) {}
    });
  }

  function validLinkPreviewMedia(preview) {
    const kind = preview?.kind;
    const dataUrl = typeof preview?.dataUrl === 'string' ? preview.dataUrl : '';
    if (!dataUrl || dataUrl.length > CONVERSATION_LINK_MEDIA_DATA_URL_MAX_CHARS
      || /[\0\r\n]/.test(dataUrl)) return null;
    const mimeType = typeof preview?.mimeType === 'string' ? preview.mimeType.toLowerCase() : '';
    if (kind === 'image' && CONVERSATION_LINK_IMAGE_DATA_URL.test(dataUrl)) {
      const expectedMime = dataUrl.slice(5, dataUrl.indexOf(';')).toLowerCase();
      return !mimeType || mimeType === expectedMime ? { kind, dataUrl } : null;
    }
    if (kind === 'video' && CONVERSATION_LINK_VIDEO_DATA_URL.test(dataUrl)) {
      const expectedMime = dataUrl.slice(5, dataUrl.indexOf(';')).toLowerCase();
      return !mimeType || mimeType === expectedMime ? { kind, dataUrl } : null;
    }
    return null;
  }

  async function openFilePreview(source, trigger = null, basePath = null) {
    const project = selectedProject;
    if (!project || !dom.filePreview || !dom.filePreviewBody) return;
    const revision = ++filePreviewRevision;
    filePreviewCurrentPath = '';
    if (!dom.filePreview.classList.contains('active')) filePreviewTrigger = trigger;
    dom.filePreview.classList.add('active');
    dom.filePreview.setAttribute('aria-busy', 'true');
    if (dom.filePreviewTitle) dom.filePreviewTitle.textContent = '正在打开文件…';
    if (dom.filePreviewPath) dom.filePreviewPath.textContent = String(source || '');
    dom.filePreviewBody.className = 'conversation-file-preview-body';
    if (dom.filePreviewSwitch) {
      dom.filePreviewSwitch.hidden = true;
      dom.filePreviewSwitch.onclick = null;
    }
    stopFilePreviewMedia();
    dom.filePreviewBody.replaceChildren(
      element(document, 'div', 'conversation-file-preview-loading', '正在读取只读预览…'),
    );
    try {
      const preview = await invoke('read_conversation_link_file', {
        projectId: project.id,
        source: String(source || ''),
        basePath,
      });
      if (destroyed || revision !== filePreviewRevision || selectedProject?.id !== project.id) return;
      dom.filePreview.removeAttribute('aria-busy');
      filePreviewCurrentPath = preview?.path || '';
      if (dom.filePreviewTitle) dom.filePreviewTitle.textContent = preview?.name || '文件预览';
      if (dom.filePreviewPath) {
        dom.filePreviewPath.textContent = `${preview?.path || source}${preview?.line ? ` · 第 ${preview.line} 行` : ''}`;
        dom.filePreviewPath.title = preview?.path || String(source || '');
      }
      if (dom.filePreviewSwitch && preview?.path && preview.kind !== 'image' && preview.kind !== 'video') {
        const relPath = preview.path;
        dom.filePreviewSwitch.hidden = false;
        dom.filePreviewSwitch.textContent = '查看改动对比';
        dom.filePreviewSwitch.onclick = () => { void openDiffPreview(relPath, filePreviewTrigger); };
      }
      dom.filePreviewBody.replaceChildren();
      let lineTarget = null;
      if (preview?.kind === 'image' || preview?.kind === 'video') {
        const media = validLinkPreviewMedia(preview);
        if (!media) {
          dom.filePreviewBody.appendChild(element(
            document,
            'div',
            'conversation-file-preview-error',
            '图片或视频数据无效，无法预览',
          ));
        } else if (media.kind === 'image') {
          const image = element(document, 'img', 'conversation-file-preview-media conversation-file-preview-image');
          image.alt = preview.name || '项目图片';
          image.decoding = 'async';
          image.addEventListener('error', () => conversationMediaFallback(document, image, '此图片格式无法显示或文件已损坏'));
          image.src = media.dataUrl;
          dom.filePreviewBody.appendChild(image);
        } else {
          const video = element(document, 'video', 'conversation-file-preview-media conversation-file-preview-video');
          video.controls = true;
          video.preload = 'metadata';
          video.playsInline = true;
          video.setAttribute('aria-label', preview.name || '项目视频');
          video.addEventListener('error', () => conversationMediaFallback(document, video, '此视频格式无法播放或文件已损坏'));
          video.src = media.dataUrl;
          dom.filePreviewBody.appendChild(video);
        }
      } else if (preview?.kind === 'markdown' && !preview?.line) {
        dom.filePreviewBody.classList.add('is-markdown');
        renderMarkdown(document, dom.filePreviewBody, preview.content, null);
        decorateCodeBlocks(dom.filePreviewBody);
      } else {
        const pre = element(document, 'pre', 'conversation-file-preview-text');
        const content = String(preview?.content || '');
        if (preview?.line) {
          const lines = content.split(/\r\n|\r|\n/);
          const index = Math.min(lines.length - 1, Math.max(0, preview.line - 1));
          const before = element(document, 'span', '', lines.slice(0, index).join('\n') + (index ? '\n' : ''));
          lineTarget = element(document, 'mark', 'conversation-file-preview-line', lines[index] || ' ');
          const after = element(document, 'span', '', index + 1 < lines.length ? '\n' + lines.slice(index + 1).join('\n') : '');
          pre.append(before, lineTarget, after);
        } else pre.textContent = content;
        dom.filePreviewBody.appendChild(pre);
      }
      dom.filePreviewBody.scrollTop = 0;
      dom.filePreviewBody.focus?.();
      if (lineTarget) requestAnimationFrame(() => {
        if (destroyed || revision !== filePreviewRevision) return;
        lineTarget.scrollIntoView?.({ block: 'center', behavior: 'instant' });
      });
    } catch (error) {
      if (destroyed || revision !== filePreviewRevision || selectedProject?.id !== project.id) return;
      dom.filePreview.removeAttribute('aria-busy');
      if (dom.filePreviewTitle) dom.filePreviewTitle.textContent = '无法预览文件';
      dom.filePreviewBody.replaceChildren(
        element(
          document,
          'div',
          'conversation-file-preview-error',
          error?.message || String(error),
        ),
      );
    }
  }

  function currentReviewNotes(projectId = selectedProject?.id || '') {
    const key = String(projectId || '').trim();
    return key && Array.isArray(projectReviewNotes.get(key)) ? projectReviewNotes.get(key) : [];
  }

  function setProjectReviewNotes(projectId, nextNotes) {
    const key = String(projectId || '').trim();
    if (!key) return;
    if (Array.isArray(nextNotes) && nextNotes.length) projectReviewNotes.set(key, nextNotes);
    else projectReviewNotes.delete(key);
    if (selectedProject?.id === key) {
      renderReviewNotes();
      renderControls();
    }
  }

  function renderReviewNotes() {
    const bar = dom.reviewNotes;
    if (!bar) return;
    const notes = currentReviewNotes();
    bar.replaceChildren();
    bar.hidden = notes.length === 0;
    if (!notes.length) return;
    const projectId = selectedProject?.id || '';
    notes.forEach(note => {
      const chip = element(document, 'div', 'conversation-review-chip');
      const openBtn = element(document, 'button', 'conversation-review-chip-open');
      openBtn.type = 'button';
      const lineLabel = note.side === 'old' ? `-${note.line}` : `:${note.line}`;
      const fileShort = String(note.path || '').split('/').pop() || note.path;
      openBtn.title = `${note.path}${lineLabel} — ${note.comment}`;
      openBtn.append(
        element(document, 'strong', '', `${fileShort}${lineLabel}`),
        element(document, 'span', '', note.comment),
      );
      openBtn.addEventListener('click', () => { void openDiffPreview(note.path, openBtn); });
      const removeBtn = element(document, 'button', 'conversation-review-chip-remove', '×');
      removeBtn.type = 'button';
      removeBtn.title = '移除这条审阅批注';
      removeBtn.setAttribute('aria-label', '移除这条审阅批注');
      removeBtn.addEventListener('click', () => {
        setProjectReviewNotes(projectId, removeReviewNote(currentReviewNotes(projectId), note.id));
      });
      chip.append(openBtn, removeBtn);
      bar.appendChild(chip);
    });
    if (notes.length > 1) {
      const clearAll = element(document, 'button', 'conversation-review-clear', '清空批注');
      clearAll.type = 'button';
      clearAll.addEventListener('click', () => setProjectReviewNotes(projectId, []));
      bar.appendChild(clearAll);
    }
  }

  async function openDiffPreview(relativePath, trigger = null) {
    const project = selectedProject;
    const cleanPath = String(relativePath || '').trim();
    if (!project || !cleanPath || !dom.filePreview || !dom.filePreviewBody) return;
    const revision = ++filePreviewRevision;
    filePreviewCurrentPath = cleanPath;
    if (!dom.filePreview.classList.contains('active')) filePreviewTrigger = trigger;
    dom.filePreview.classList.add('active');
    dom.filePreview.setAttribute('aria-busy', 'true');
    const fileName = cleanPath.split('/').pop() || cleanPath;
    if (dom.filePreviewTitle) dom.filePreviewTitle.textContent = `${fileName} · 改动对比`;
    if (dom.filePreviewPath) dom.filePreviewPath.textContent = cleanPath;
    if (dom.filePreviewSwitch) {
      dom.filePreviewSwitch.hidden = true;
      dom.filePreviewSwitch.onclick = null;
    }
    dom.filePreviewBody.className = 'conversation-file-preview-body is-diff';
    stopFilePreviewMedia();
    dom.filePreviewBody.replaceChildren(
      element(document, 'div', 'conversation-file-preview-loading', '正在读取只读 Git 改动对比…'),
    );
    try {
      const diff = await invoke('read_conversation_git_diff', {
        projectId: project.id,
        path: cleanPath,
      });
      if (destroyed || revision !== filePreviewRevision || selectedProject?.id !== project.id) return;
      dom.filePreview.removeAttribute('aria-busy');
      const resolvedPath = String(diff?.path || cleanPath);
      filePreviewCurrentPath = resolvedPath;
      const parsed = parseUnifiedDiff(diff?.patch || '');
      if (dom.filePreviewTitle) {
        dom.filePreviewTitle.textContent = `${resolvedPath.split('/').pop() || resolvedPath} · 改动对比`;
      }
      if (dom.filePreviewPath) {
        const stats = diff?.binary
          ? '二进制文件'
          : `+${parsed.additions}  -${parsed.deletions}${diff?.truncated ? ' · 已截断至 256 KB' : ''}`;
        dom.filePreviewPath.textContent = `${resolvedPath} · ${stats}`;
        dom.filePreviewPath.title = resolvedPath;
      }
      if (dom.filePreviewSwitch && String(diff?.status || '').toUpperCase() !== 'D') {
        dom.filePreviewSwitch.hidden = false;
        dom.filePreviewSwitch.textContent = '查看完整文件';
        dom.filePreviewSwitch.onclick = () => { void openFilePreview(resolvedPath, filePreviewTrigger); };
      }
      const renderDiffContent = () => {
        dom.filePreviewBody.replaceChildren();
        if (diff?.binary) {
          dom.filePreviewBody.appendChild(element(
            document,
            'div',
            'conversation-file-preview-loading',
            '这是一个二进制文件，不支持文本行级对比。',
          ));
          return;
        }
        if (!parsed.hunks.length) {
          dom.filePreviewBody.appendChild(element(
            document,
            'div',
            'conversation-file-preview-loading',
            '当前文件没有未提交的文本改动（可点击右下角「查看完整文件」浏览源码）。',
          ));
          return;
        }
        const notes = currentReviewNotes(project.id);
        const noteByKey = new Map(notes.map(item => [item.id, item]));
        const wrap = element(document, 'div', 'conversation-diff-view');
        wrap.appendChild(element(
          document,
          'div',
          'conversation-diff-tip',
          '点击任意代码行可添加逐行审阅意见，发送消息时会自动附带精确行号给助手。',
        ));
        parsed.hunks.forEach(hunk => {
          const section = element(document, 'section', 'conversation-diff-hunk');
          section.appendChild(element(document, 'div', 'conversation-diff-hunk-head', hunk.header));
          hunk.lines.forEach(lineItem => {
            const side = lineItem.kind === 'del' ? 'old' : 'new';
            const lineNumber = side === 'old' ? lineItem.oldLine : lineItem.newLine;
            const noteKey = `${resolvedPath}:${side}:${lineNumber}`;
            const existing = noteByKey.get(noteKey) || null;
            const lineWrap = element(document, 'div', 'conversation-diff-line-group');
            const row = element(document, 'div', `conversation-diff-line is-${lineItem.kind}`);
            if (existing) row.classList.add('has-note');
            row.dataset.side = side;
            row.dataset.line = String(lineNumber || '');
            const oldNum = element(document, 'span', 'conversation-diff-num', lineItem.oldLine ? String(lineItem.oldLine) : '');
            const newNum = element(document, 'span', 'conversation-diff-num', lineItem.newLine ? String(lineItem.newLine) : '');
            const sign = element(
              document,
              'span',
              'conversation-diff-sign',
              lineItem.kind === 'add' ? '+' : lineItem.kind === 'del' ? '-' : ' ',
            );
            const code = element(document, 'span', 'conversation-diff-code', lineItem.text || ' ');
            const commentBtn = element(
              document,
              'button',
              'conversation-diff-comment-btn',
              existing ? '改批注' : '+ 批注',
            );
            commentBtn.type = 'button';
            row.append(oldNum, newNum, sign, code, commentBtn);
            lineWrap.appendChild(row);
            if (existing) {
              const saved = element(document, 'div', 'conversation-diff-saved-note');
              saved.append(
                element(document, 'strong', '', `批注（${side === 'old' ? `原第 ${lineNumber} 行` : `第 ${lineNumber} 行`}）：`),
                element(document, 'span', '', existing.comment),
              );
              lineWrap.appendChild(saved);
            }
            const openEditor = event => {
              event?.stopPropagation?.();
              if (!lineNumber) return;
              const openExisting = lineWrap.querySelector?.('.conversation-diff-note-editor');
              if (openExisting) {
                lineWrap.removeChild(openExisting);
                return;
              }
              const editor = element(document, 'div', 'conversation-diff-note-editor');
              const input = element(document, 'input', 'conversation-diff-note-input');
              input.type = 'text';
              input.maxLength = 1000;
              input.placeholder = '输入对这一行的审阅修改意见（Enter 保存，Esc 取消）…';
              input.value = existing?.comment || '';
              const actions = element(document, 'div', 'conversation-diff-note-actions');
              const saveBtn = element(document, 'button', 'btn btn-primary btn-sm', '保存批注');
              saveBtn.type = 'button';
              const cancelBtn = element(document, 'button', 'btn btn-default btn-sm', '取消');
              cancelBtn.type = 'button';
              const commitNote = () => {
                const text = String(input.value || '').trim();
                if (!text) {
                  notify?.('请先输入批注内容', 'info');
                  input.focus?.();
                  return;
                }
                const updated = upsertReviewNote(currentReviewNotes(project.id), {
                  path: resolvedPath,
                  side,
                  line: lineNumber,
                  code: lineItem.text,
                  comment: text,
                });
                if (!updated.ok) {
                  notify?.(updated.reason === 'limit' ? '单个项目最多保留 20 条行级批注' : '批注无效', 'info');
                  return;
                }
                setProjectReviewNotes(project.id, updated.notes);
                renderDiffContent();
              };
              saveBtn.addEventListener('click', commitNote);
              cancelBtn.addEventListener('click', () => {
                if (editor.parentElement === lineWrap) lineWrap.removeChild(editor);
              });
              if (existing) {
                const removeNoteBtn = element(document, 'button', 'btn btn-default btn-sm', '删除');
                removeNoteBtn.type = 'button';
                removeNoteBtn.addEventListener('click', () => {
                  setProjectReviewNotes(project.id, removeReviewNote(currentReviewNotes(project.id), existing.id));
                  renderDiffContent();
                });
                actions.appendChild(removeNoteBtn);
              }
              actions.append(cancelBtn, saveBtn);
              input.addEventListener('keydown', keyEvent => {
                if (keyEvent.key === 'Enter') {
                  keyEvent.preventDefault();
                  keyEvent.stopPropagation();
                  commitNote();
                } else if (keyEvent.key === 'Escape') {
                  keyEvent.preventDefault();
                  keyEvent.stopPropagation();
                  if (editor.parentElement === lineWrap) lineWrap.removeChild(editor);
                }
              });
              editor.append(input, actions);
              lineWrap.appendChild(editor);
              input.focus?.();
            };
            row.addEventListener('click', openEditor);
            commentBtn.addEventListener('click', openEditor);
            section.appendChild(lineWrap);
          });
          wrap.appendChild(section);
        });
        dom.filePreviewBody.appendChild(wrap);
      };
      renderDiffContent();
      dom.filePreviewBody.scrollTop = 0;
      dom.filePreviewBody.focus?.();
    } catch (error) {
      if (destroyed || revision !== filePreviewRevision || selectedProject?.id !== project.id) return;
      dom.filePreview.removeAttribute('aria-busy');
      if (dom.filePreviewTitle) dom.filePreviewTitle.textContent = '无法读取改动对比';
      dom.filePreviewBody.replaceChildren(
        element(document, 'div', 'conversation-file-preview-error', error?.message || String(error)),
      );
    }
  }

  function cancelMessageFollow() {
    messageFollowRevision += 1;
    messageFollowActive = false;
  }

  function forceLatestOnNextMessageRender() {
    cancelMessageFollow();
    forceFollowOnNextMessageRender = true;
  }

  function jumpToLatestFor(revision) {
    const scroller = dom.stream?.parentElement;
    if (!scroller || destroyed || !messageFollowActive || revision !== messageFollowRevision) return;
    scroller.scrollTop = scroller.scrollHeight;
    updateScrollAffordance();
  }

  function trackMediaLayoutForLatest(media, revision = messageFollowRevision) {
    if (!media?.addEventListener || !messageFollowActive || revision !== messageFollowRevision) return;
    if (trackedMessageMedia.has(media)) return;
    trackedMessageMedia.add(media);
    const settle = () => {
      if (!messageFollowActive || !dom.stream?.contains?.(media)) return;
      const currentRevision = messageFollowRevision;
      requestAnimationFrame(() => jumpToLatestFor(currentRevision));
    };
    media.addEventListener(media.tagName === 'VIDEO' ? 'loadedmetadata' : 'load', settle);
  }

  function followLatestAfterLayout() {
    const scroller = dom.stream?.parentElement;
    if (!scroller) return;
    const revision = ++messageFollowRevision;
    messageFollowActive = true;
    jumpToLatestFor(revision);
    // 一帧负责 DOM 插入，下一帧覆盖字体/图片 intrinsic size 已参与布局的情况。
    requestAnimationFrame(() => {
      jumpToLatestFor(revision);
      requestAnimationFrame(() => jumpToLatestFor(revision));
    });
    dom.stream?.querySelectorAll?.('img, video')?.forEach(media => {
      trackMediaLayoutForLatest(media, revision);
    });
  }

  function cachedProjectMedia(projectId, source) {
    const key = `${projectId}\0${source}`;
    if (projectMediaCache.has(key)) return projectMediaCache.get(key);
    while (projectMediaCache.size >= 8) {
      projectMediaCache.delete(projectMediaCache.keys().next().value);
    }
    const pending = invoke('read_conversation_project_media', { projectId, source });
    projectMediaCache.set(key, pending);
    pending.catch(() => projectMediaCache.delete(key));
    return pending;
  }

  async function hydrateLocalMedia(node, source) {
    const projectId = selectedProject?.id;
    if (!projectId) {
      conversationMediaFallback(document, node);
      return;
    }
    try {
      const media = await cachedProjectMedia(projectId, source);
      if (destroyed || selectedProject?.id !== projectId || node?.isConnected === false) return;
      if (!media?.dataUrl || (media.kind !== 'image' && media.kind !== 'video')) {
        conversationMediaFallback(document, node);
        return;
      }
      if (media.kind === 'video') {
        const video = element(document, 'video', 'conversation-message-media');
        video.controls = true;
        video.preload = 'metadata';
        video.playsInline = true;
        video.setAttribute('aria-label', node.alt || '对话视频');
        video.addEventListener('error', () => conversationMediaFallback(document, video, '这个视频无法播放'));
        trackMediaLayoutForLatest(video);
        video.src = media.dataUrl;
        node.replaceWith(video);
        jumpToLatestFor(messageFollowRevision);
        return;
      }
      node.classList.remove('is-loading');
      node.removeAttribute('aria-busy');
      node.addEventListener('error', () => conversationMediaFallback(document, node));
      trackMediaLayoutForLatest(node);
      node.src = media.dataUrl;
    } catch (_) {
      if (destroyed || selectedProject?.id !== projectId || node?.isConnected === false) return;
      conversationMediaFallback(document, node);
    }
  }

  const conversationRunning = value => ['starting', 'running', 'stopping'].includes(value?.status);
  const isActiveProject = projectId => Boolean(projectId) && selectedProject?.id === projectId;
  const isRunning = () => conversationRunning(state);
  const isDeletingHistory = () => Boolean(deletingHistory && isActiveProject(deletingHistory.projectId));
  const selectedProjectExists = () => Boolean(selectedProject
    && projects.some(project => project.id === selectedProject.id));
  const projectIsRunning = projectId => [...activeRuns.values()]
    .some(entry => entry.projectId === projectId);

  function stateForProject(projectId) {
    if (isActiveProject(projectId)) return state;
    return conversationStates.get(projectId) || null;
  }

  // Writing through this keeps the visible project in `state` and every other
  // project in its own slot, so background turns never touch the open view.
  function commitState(projectId, next) {
    if (isActiveProject(projectId)) {
      state = next;
      return true;
    }
    conversationStates.set(projectId, next);
    return false;
  }

  function clearStoppingWatchdog(runId) {
    if (!runId) {
      stoppingWatchdogs.forEach(timer => clearTimeout(timer));
      stoppingWatchdogs.clear();
      return;
    }
    const timer = stoppingWatchdogs.get(runId);
    if (timer === undefined) return;
    clearTimeout(timer);
    stoppingWatchdogs.delete(runId);
  }

  function armStoppingWatchdog(runId, projectId) {
    clearStoppingWatchdog(runId);
    stoppingWatchdogs.set(runId, setTimeout(() => {
      stoppingWatchdogs.delete(runId);
      if (destroyed) return;
      const current = stateForProject(projectId);
      if (!current || current.runId !== runId || current.status !== 'stopping') return;
      const active = commitState(projectId, {
        ...current,
        status: 'running',
        notice: '停止请求尚未确认；你可以再次停止，或继续等待结果',
      });
      if (active) renderState();
      else renderProjects();
    }, STOPPING_WATCHDOG_MS));
  }
  const installedSet = () => new Set(Array.isArray(installedCliIds) ? installedCliIds : []);
  const providerReady = providerId => {
    const provider = conversationProvider(providerId);
    return provider.runnable && installedSet().has(provider.id);
  };
  const currentProvider = () => conversationProvider(state.providerId);

  function runnableProviders() {
    return conversationProviderOptions(installedCliIds || []);
  }

  function providerForNewChat() {
    if (providerReady(state.providerId)) return state.providerId;
    return runnableProviders()[0]?.id || state.providerId || 'codex';
  }

  const MODEL_STORAGE_KEY = 'roster-conversation-models-v1';
  const EFFORT_STORAGE_KEY = 'roster-conversation-efforts-v1';
  const MODE_STORAGE_KEY = 'roster-conversation-modes-v1';
  let providerModels = {};
  let providerEfforts = {};
  let providerModes = {};
  // 模式表必须带上它属于哪个助手：换助手时异步请求还没回来，旧表绝不能
  // 被当成新助手的表渲染，更不能让用户在这个空档里选中别家的档位。
  let modeOptions = { providerId: '', entries: [] };
  let modeRevision = 0;
  let tuningOpen = false;
  let tuningSection = '';
  try {
    const storedModels = JSON.parse(storage?.getItem(MODEL_STORAGE_KEY) || 'null');
    if (storedModels?.version === 1 && storedModels.models && typeof storedModels.models === 'object') {
      providerModels = { ...storedModels.models };
    }
  } catch (_) {}
  try {
    const storedEfforts = JSON.parse(storage?.getItem(EFFORT_STORAGE_KEY) || 'null');
    if (storedEfforts?.version === 1 && storedEfforts.efforts && typeof storedEfforts.efforts === 'object') {
      providerEfforts = { ...storedEfforts.efforts };
    }
  } catch (_) {}
  try {
    const storedModes = JSON.parse(storage?.getItem(MODE_STORAGE_KEY) || 'null');
    if (storedModes?.version === 1 && storedModes.modes && typeof storedModes.modes === 'object') {
      providerModes = { ...storedModes.modes };
    }
  } catch (_) {}
  let slashIndex = 0;
  let slashQuery = '';
  let slashDismissed = false;
  let slashCommands = mergeConversationSlashCommands([]);
  let slashModels = [];
  let slashEfforts = [];
  let slashModelError = '';
  let slashEffortError = '';
  let slashModelsLoading = false;
  let slashRevision = 0;
  // 这三份列表是"某个助手在某个项目"下发现的，必须带归属。
  // 模式表和额度都在这上面栽过：切了助手却没触发刷新，旧列表就挂到新助手名下了。
  let slashOwner = '';

  async function refreshSlashCommands() {
    const revision = ++slashRevision;
    const project = selectedProject;
    const provider = currentProvider();
    if (!project || !providerReady(provider.id)) {
      slashCommands = mergeConversationSlashCommands([]);
      slashModels = [];
      slashEfforts = [];
      slashModelError = '';
      slashEffortError = '';
      slashOwner = '';
      slashModelsLoading = false;
      renderSlashMenu();
      return;
    }
    const includeModel = provider.supportsModel;
    const includeEffort = provider.supportsEffort;
    slashModels = [];
    slashEfforts = [];
    slashModelError = '';
    slashEffortError = '';
    slashOwner = provider.id;
    slashModelsLoading = true;
    slashCommands = mergeConversationSlashCommands([], { includeModel, includeEffort });
    renderSlashMenu();
    renderTuning();
    try {
      const [commandsResult, modelsResult, effortsResult] = await Promise.allSettled([
        invoke('conversation_slash_list', {
          projectId: project.id,
          providerId: provider.id,
        }),
        invoke('conversation_model_list', {
          projectId: project.id,
          providerId: provider.id,
        }),
        invoke('conversation_effort_list', {
          projectId: project.id,
          providerId: provider.id,
        }),
      ]);
      if (destroyed || revision !== slashRevision || selectedProject?.id !== project.id) {
        if (revision === slashRevision) slashModelsLoading = false;
        return;
      }
      slashCommands = mergeConversationSlashCommands(
        commandsResult.status === 'fulfilled' ? commandsResult.value?.commands : [],
        { includeModel, includeEffort },
      );
      slashModels = modelsResult.status === 'fulfilled' && Array.isArray(modelsResult.value?.models)
        ? modelsResult.value.models
        : [];
      slashEfforts = effortsResult.status === 'fulfilled' && Array.isArray(effortsResult.value?.efforts)
        ? effortsResult.value.efforts
        : [];
      // Codex 的本地目录可能为空；不把查询失败伪装成「不支持模型选择」。
      // 不展示原始 IPC 错误，其中可能有本机路径或服务端配置。
      slashModelError = includeModel && (modelsResult.status === 'rejected'
        || (provider.id === 'codex' && !slashModels.length))
        ? '暂未读取到模型列表。可重试，已有选择不会丢失。' : '';
      slashEffortError = includeEffort && (effortsResult.status === 'rejected'
        || (provider.id === 'codex' && !slashModels.length && !slashEfforts.length))
        ? '暂未读取到推理强度列表。可重试，已有选择不会丢失。' : '';
      // 存着的模型/强度这家现在没有了（CLI 升级换过目录、或从别的会话继承来的）
      // 就丢掉。留着它每一轮都会原样发给 CLI，对方只回一句 "Model not found"，
      // 用户看到每轮都失败却不知道为什么。模式表早就是这套做法；列表为空
      // （探测失败）时不能清，免得把有效选择误删。
      dropStaleTuning(provider.id, slashModels, slashEfforts);
    } catch (_) {
      if (destroyed || revision !== slashRevision) {
        if (revision === slashRevision) slashModelsLoading = false;
        return;
      }
      slashCommands = mergeConversationSlashCommands([], { includeModel, includeEffort });
      slashModels = [];
      slashEfforts = [];
      slashModelError = includeModel ? '读取模型列表失败，请重试。' : '';
      slashEffortError = includeEffort ? '读取推理强度列表失败，请重试。' : '';
    }
    slashOwner = provider.id;
    slashModelsLoading = false;
    renderSlashMenu();
    renderControls();
  }

  function persistProviderModes() {
    try {
      storage?.setItem(MODE_STORAGE_KEY, JSON.stringify({ version: 1, modes: providerModes }));
    } catch (_) {}
  }

  const currentModeEntries = () => (
    modeOptions.providerId === currentProvider().id ? modeOptions.entries : []
  );

  /** 存着的档位必须是当前助手真有的，否则当作没选过。 */
  const currentMode = () => {
    const stored = String(providerModes[currentProvider().id] || '').trim();
    return currentModeEntries().some(entry => entry.id === stored) ? stored : '';
  };

  const currentModeEntry = () => {
    const entries = currentModeEntries();
    const stored = currentMode();
    return entries.find(entry => entry.id === stored) || entries[0] || null;
  };

  const currentModeWrites = () => Boolean(currentModeEntry()?.writes);

  // 模式表由后端给，界面不自己维护一份，免得和真正的白名单漂移。
  async function refreshModeOptions() {
    const provider = currentProvider().id;
    const revision = ++modeRevision;
    // 先清空并改挂到新助手名下，旧表立刻失效，不留可选的空档。
    modeOptions = { providerId: provider, entries: [] };
    renderModePicker();
    renderControls();
    try {
      const options = await invoke('conversation_mode_list', { providerId: provider });
      if (destroyed || revision !== modeRevision) return;
      modeOptions = { providerId: provider, entries: Array.isArray(options) ? options : [] };
    } catch (_) {
      if (revision !== modeRevision) return;
      modeOptions = { providerId: provider, entries: [] };
    }
    // 存着的档位这家没有（换过 CLI、升级过版本）就丢掉，别留个用不了的值。
    // 列表为空只代表探测失败，不能拿它当"这家没有"——那样一次 IPC 抖动
    // 就会删掉用户选的写入档。
    const stored = String(providerModes[provider] || '').trim();
    if (stored && modeOptions.entries.length
      && !modeOptions.entries.some(entry => entry.id === stored)) {
      delete providerModes[provider];
      persistProviderModes();
    }
    renderModePicker();
    renderControls();
  }

  // 归属对不上就当没有：宁可少列几项，也不能把上一个助手的模型和命令挂在这家名下。
  function ownsSlashLists() {
    return slashOwner === currentProvider().id;
  }

  // 后端模型列表上限（conversation_slash::MAX_MODELS）；拿到整整一屏就可能是
  // 截断过的，不能当完整清单用来删选择。
  const SLASH_MODEL_LIST_CAP = 40;

  // 只有"这家 CLI 真会全量列出取值"的列表才能拿来删选择：
  // - Claude 的模型来自 `--help` 里的别名示例，完整模型名可以手打；
  // - OpenCode/MiMo/Kilo 的强度来自 `run --help` 的 --variant 示例，官方明说不是完整枚举；
  // - Command Code 的强度是拿非法 `--effort` 探当前模型探出来的（它按模型给取值），
  //   换个模型就未必是这几个，同样不能拿来删手打的值。
  // 另外列表是按当前项目探测的（OpenCode/MiMo 会合并项目级配置），而选择按
  // provider 持久化；项目目录不同造成的差异不在这里删。
  function tuningListAuthoritative(providerId, kind) {
    // Pi 的 --model/--thinking 动态列表可能不是当前选择的 provider/model 的权威全集；
    // 保留用户手输值，且模型变化不据此误删 thinking 选择。
    if (providerId === 'pi' && (kind === 'model' || kind === 'effort')) return false;
    if (kind === 'model' && providerId === 'claude') return false;
    if (kind === 'effort'
      && (providerId === 'opencode' || providerId === 'mimo' || providerId === 'kilo' || providerId === 'cmd')) {
      return false;
    }
    return true;
  }

  // 列表非空才校验：空列表代表"探测失败或不支持"，不能拿它清掉用户的有效选择。
  function dropStaleTuning(providerId, models, efforts) {
    const modelListComplete = models.length > 0 && models.length < SLASH_MODEL_LIST_CAP;
    const storedModel = String(providerModels[providerId] || '').trim();
    if (modelListComplete && tuningListAuthoritative(providerId, 'model') && storedModel
      && !models.some(item => String(item?.id || '') === storedModel)) {
      delete providerModels[providerId];
      persistProviderModels();
    }
    const storedEffort = String(providerEfforts[providerId] || '').trim();
    if (efforts.length && tuningListAuthoritative(providerId, 'effort') && storedEffort
      && !efforts.some(item => String(item?.id || '') === storedEffort)) {
      delete providerEfforts[providerId];
      persistProviderEfforts();
    }
  }

  function activeSlashModels() {
    return ownsSlashLists() ? slashModels : [];
  }

  // Codex 的每个模型支持的强度不一样（比如 gpt-5.5 没有 max / ultra）。
  // 实测选了不支持的档，Codex 会照单收下再悄悄降级——不报错，用户也不知道
  // 自己选的没生效。所以模型说得清的时候，只列它真支持的那几档。
  function activeSlashEfforts() {
    if (!ownsSlashLists()) return [];
    const model = currentModel();
    const supported = model
      ? activeSlashModels().find(item => item.id === model)?.efforts
      : null;
    if (!Array.isArray(supported) || !supported.length) return slashEfforts;
    return slashEfforts.filter(item => supported.includes(item.id));
  }

  function activeSlashCommands() {
    if (ownsSlashLists()) return slashCommands;
    const provider = currentProvider();
    return mergeConversationSlashCommands([], {
      includeModel: provider.supportsModel,
      includeEffort: provider.supportsEffort,
    });
  }

  /**
   * 换模型后，原来选的强度可能这个模型根本没有。留着只会静默失效——实测 Codex
   * 会照单收下再降级、什么都不说。调音面板和 `/model` 命令都必须过这一道。
   */
  function dropEffortUnsupportedByModel(providerId) {
    const kept = String(providerEfforts[providerId] || '').trim();
    if (!kept) return;
    // 模型自己报了支持列表：不在其中就是真不支持，可以丢。
    const model = currentModel();
    const supported = model
      ? activeSlashModels().find(item => item.id === model)?.efforts
      : null;
    if (Array.isArray(supported) && supported.length) {
      if (supported.includes(kept)) return;
    } else {
      // 没有模型级信息时，只有"权威且非空"的强度列表才有资格判定陈旧；
      // 探测失败的空列表和 OpenCode/MiMo 的示例列表都不能拿来删手打的值
      // （与 dropStaleTuning 同一约定）。
      if (!tuningListAuthoritative(providerId, 'effort') || !slashEfforts.length) return;
      if (slashEfforts.some(item => item.id === kept)) return;
    }
    delete providerEfforts[providerId];
    persistProviderEfforts();
  }

  /** 模型、推理强度、模式：都是"这一轮怎么跑"的设置，收进同一个入口。 */
  function tuningSections() {
    const sections = [];
    const provider = currentProvider();
    const loadingLists = slashModelsLoading && ownsSlashLists();
    const modelError = ownsSlashLists() ? slashModelError : '';
    const effortError = ownsSlashLists() ? slashEffortError : '';
    const models = activeSlashModels();
    if (models.length || (provider.supportsModel && (loadingLists || modelError))) {
      sections.push({
        key: 'model',
        label: '模型',
        value: modelError ? '读取失败 · 重试' : (!models.length && loadingLists ? '读取中' : (currentModel() || '默认')),
        error: modelError,
        loading: loadingLists,
        options: models.map(item => ({ id: item.id, label: item.label || item.id })),
        current: currentModel(),
        apply: id => {
          const providerId = currentProvider().id;
          if (id) providerModels[providerId] = id;
          else delete providerModels[providerId];
          persistProviderModels();
          dropEffortUnsupportedByModel(providerId);
        },
      });
    }
    const efforts = activeSlashEfforts();
    if (efforts.length || (provider.supportsEffort && (loadingLists || effortError))) {
      sections.push({
        key: 'effort',
        label: '推理强度',
        value: effortError ? '读取失败 · 重试' : (!efforts.length && loadingLists ? '读取中' : (currentEffort() || '默认')),
        error: effortError,
        loading: loadingLists,
        options: efforts.map(item => ({ id: item.id, label: item.label || item.id })),
        current: currentEffort(),
        apply: id => {
          if (id) providerEfforts[currentProvider().id] = id;
          else delete providerEfforts[currentProvider().id];
          persistProviderEfforts();
        },
      });
    }
    const modes = currentModeEntries();
    if (modes.length) {
      const active = currentModeEntry();
      sections.push({
        key: 'mode',
        label: '模式',
        value: active ? active.label.split(' · ').pop() : '默认',
        options: modes.map(entry => ({
          id: entry.id,
          label: entry.label,
          hint: entry.hint,
          unsandboxed: Boolean(entry.unsandboxed),
        })),
        current: active?.id || '',
        writes: Boolean(active?.writes),
        // 不开沙箱这件事比"会改文件"重一档，视觉上不能混为一谈。
        unsandboxed: Boolean(active?.unsandboxed),
        apply: id => {
          if (id) providerModes[currentProvider().id] = id;
          else delete providerModes[currentProvider().id];
          persistProviderModes();
        },
      });
    }
    return sections;
  }

  function closeTuning() {
    tuningOpen = false;
    tuningSection = '';
    if (dom.tuningPanel) dom.tuningPanel.hidden = true;
    dom.tuningToggle?.setAttribute?.('aria-expanded', 'false');
  }

  function renderTuning() {
    const toggle = dom.tuningToggle;
    const panel = dom.tuningPanel;
    if (!toggle || !panel) return;
    const sections = tuningSections();
    const busy = isRunning();
    toggle.disabled = !sections.length || busy || !selectedProjectExists();
    if (toggle.disabled && tuningOpen) closeTuning();
    const modeSection = sections.find(section => section.key === 'mode');
    toggle.dataset.writes = modeSection?.writes ? 'true' : 'false';
    toggle.dataset.unsandboxed = modeSection?.unsandboxed ? 'true' : 'false';
    if (dom.tuningSummary) {
      // 摘要只反映"你真正选过的值"，不跟着异步列表到没到而变形状；
      // 没选过的项不占位——一个「默认」字样什么也没告诉人。
      const parts = [currentModel(), currentEffort()].filter(Boolean);
      const activeMode = currentModeEntry();
      if (activeMode) parts.push(activeMode.label.split(' · ').pop());
      dom.tuningSummary.textContent = parts.length ? parts.join(' · ') : '默认';
    }
    toggle.title = sections.length
      ? sections.map(section => `${section.label}：${section.value}`).join('\n')
      : '这个助手没有可调的选项';
    toggle.setAttribute('aria-expanded', tuningOpen ? 'true' : 'false');
    panel.hidden = !tuningOpen;
    if (!tuningOpen) {
      panel.replaceChildren();
      return;
    }
    panel.replaceChildren();
    const section = sections.find(item => item.key === tuningSection);
    if (!section) {
      tuningSection = '';
      sections.forEach(item => {
        const row = element(document, 'button', 'conversation-tuning-row');
        row.type = 'button';
        row.dataset.section = item.key;
        row.append(
          element(document, 'span', 'conversation-tuning-row-label', item.label),
          element(document, 'span', 'conversation-tuning-row-value', item.value),
          element(document, 'span', 'conversation-tuning-row-arrow', '›'),
        );
        row.addEventListener('click', event => {
          // 这一下会把面板内容整个换掉，被点的节点随即离开 DOM；若让它继续
          // 冒泡，document 上那个"点外面收起"的判断会因为 contains 落空而误收。
          event?.stopPropagation?.();
          tuningSection = item.key;
          renderTuning();
        });
        panel.appendChild(row);
      });
      return;
    }
    const back = element(document, 'button', 'conversation-tuning-back');
    back.type = 'button';
    back.append(
      element(document, 'span', 'conversation-tuning-row-arrow', '‹'),
      element(document, 'span', '', section.label),
    );
    back.addEventListener('click', event => {
      event?.stopPropagation?.();
      tuningSection = '';
      renderTuning();
    });
    panel.appendChild(back);
    if (section.loading || section.error) {
      const status = element(document, 'p', 'conversation-tuning-status',
        section.loading ? '正在读取可用选项…' : section.error);
      status.setAttribute('role', 'status');
      panel.appendChild(status);
      if (section.error) {
        const retry = element(document, 'button', 'conversation-tuning-option', '重新读取');
        retry.type = 'button';
        retry.dataset.retryCatalog = 'true';
        retry.disabled = busy;
        retry.addEventListener('click', event => {
          event?.stopPropagation?.();
          if (!isRunning() && !slashModelsLoading) void refreshSlashCommands();
        });
        panel.appendChild(retry);
      }
      return;
    }
    [{ id: '', label: '默认', hint: '不指定，交给这家 CLI 自己决定' }, ...section.options]
      .filter(option => option.id !== '' || section.key !== 'mode')
      .forEach(option => {
        const item = element(document, 'button', 'conversation-tuning-option');
        item.type = 'button';
        item.dataset.optionId = option.id;
        item.dataset.active = option.id === section.current ? 'true' : 'false';
        if (option.unsandboxed) item.dataset.unsandboxed = 'true';
        const copy = element(document, 'span', 'conversation-tuning-option-copy');
        copy.appendChild(element(document, 'strong', '', option.label));
        if (option.hint) copy.appendChild(element(document, 'small', '', option.hint));
        item.append(copy, element(document, 'span', 'conversation-tuning-check', option.id === section.current ? '✓' : ''));
        item.addEventListener('click', event => {
          event?.stopPropagation?.();
          section.apply(option.id);
          closeTuning();
          renderState();
          dom.composer?.focus();
        });
        panel.appendChild(item);
      });
  }

  function renderModePicker() {
    renderTuning();
  }

  function persistProviderModels() {
    try {
      storage?.setItem(MODEL_STORAGE_KEY, JSON.stringify({ version: 1, models: providerModels }));
    } catch (_) {}
  }

  function persistProviderEfforts() {
    try {
      storage?.setItem(EFFORT_STORAGE_KEY, JSON.stringify({ version: 1, efforts: providerEfforts }));
    } catch (_) {}
  }

  function modelFor(providerId) {
    const model = String(providerModels[providerId] || '').trim();
    return validateConversationModel(model).ok ? model : '';
  }

  function effortFor(providerId) {
    const effort = String(providerEfforts[providerId] || '').trim();
    return validateConversationEffort(effort).ok ? effort : '';
  }

  const currentModel = () => modelFor(currentProvider().id);
  const currentEffort = () => effortFor(currentProvider().id);

  function slashInspect(value = dom.composer?.value) {
    return inspectConversationSlash(
      value,
      activeSlashCommands(),
      activeSlashModels(),
      currentModel(),
      activeSlashEfforts(),
      currentEffort(),
    );
  }

  function slashPlan(value, index) {
    return planConversationSlash(
      value,
      activeSlashCommands(),
      index,
      activeSlashModels(),
      currentModel(),
      activeSlashEfforts(),
      currentEffort(),
    );
  }

  function applySlashPlan(plan) {
    if (plan?.type === 'new-chat') {
      if (dom.composer) dom.composer.value = '';
      newChat();
      return true;
    }
    if (plan?.type === 'help') {
      if (dom.composer) dom.composer.value = '';
      slashDismissed = true;
      state = {
        ...state,
        notice: conversationSlashHelpText(activeSlashCommands(), currentProvider().label),
        error: '',
      };
      syncComposer();
      renderState();
      dom.composer?.focus();
      return true;
    }
    if (plan?.type === 'complete') {
      if (dom.composer) {
        dom.composer.value = plan.text;
        slashDismissed = false;
        syncComposer();
        dom.composer.focus();
      }
      return true;
    }
    if (plan?.type === 'set-model') {
      providerModels[currentProvider().id] = plan.model;
      persistProviderModels();
      dropEffortUnsupportedByModel(currentProvider().id);
      if (dom.composer) dom.composer.value = '';
      slashDismissed = true;
      syncComposer();
      notify?.(`已为 ${currentProvider().label} 指定模型 ${plan.model}`, 'success');
      renderHeader();
      renderControls();
      return true;
    }
    if (plan?.type === 'set-effort') {
      providerEfforts[currentProvider().id] = plan.effort;
      persistProviderEfforts();
      if (dom.composer) dom.composer.value = '';
      slashDismissed = true;
      syncComposer();
      notify?.(`已为 ${currentProvider().label} 指定推理强度 ${plan.effort}`, 'success');
      renderHeader();
      renderControls();
      return true;
    }
    if (plan?.type === 'error') {
      notify?.(plan.error, 'error');
      return true;
    }
    if (plan?.type === 'terminal-only') {
      notify?.(`${plan.command?.hint || `/${plan.command?.id}`} 需要在开发模式的终端里使用`, 'info');
      return true;
    }
    return false;
  }

  function renderSlashMenu() {
    if (!dom.slashMenu) return;
    const parsed = slashInspect();
    const slashKey = `${parsed.query}\0${parsed.mode}\0${parsed.argument}\0${slashModelsLoading}`;
    if (slashKey !== slashQuery) {
      slashQuery = slashKey;
      slashIndex = 0;
    }
    const waitingPicker = (parsed.mode === 'models' || parsed.mode === 'efforts') && !parsed.matches.length;
    const show = Boolean(
      parsed.active
      && (parsed.matches.length || waitingPicker)
      && !slashDismissed
      && !isRunning()
      && selectedProject
    );
    dom.slashMenu.hidden = !show;
    dom.slashMenu.setAttribute(
      'aria-label',
      parsed.mode === 'models' ? '选择模型' : parsed.mode === 'efforts' ? '选择推理强度' : '斜杠命令',
    );
    if (!show) {
      dom.slashMenu.replaceChildren();
      return;
    }
    dom.slashMenu.replaceChildren();
    if (waitingPicker) {
      const note = element(document, 'div', 'conversation-slash-note');
      const kind = parsed.mode === 'efforts' ? '推理强度' : '模型';
      const command = parsed.mode === 'efforts' ? '/effort' : '/model';
      note.textContent = slashModelsLoading
        ? `正在读取 ${currentProvider().label} 的${kind}…`
        : `${currentProvider().label} 没有返回${kind}列表，可继续输入 ${command} 名称`;
      dom.slashMenu.appendChild(note);
      return;
    }
    slashIndex = Math.min(Math.max(0, slashIndex), parsed.matches.length - 1);
    parsed.matches.forEach((command, index) => {
      const button = element(document, 'button', 'conversation-slash-item');
      button.type = 'button';
      button.id = `conversation-slash-${command.id}`;
      button.dataset.kind = parsed.mode;
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', index === slashIndex ? 'true' : 'false');
      const name = parsed.mode === 'models' || parsed.mode === 'efforts' ? command.id : `/${command.id}`;
      const title = element(document, 'span', command.current ? 'is-current' : '', command.title);
      button.append(
        element(document, 'strong', '', name),
        title,
      );
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', () => {
        applySlashPlan(slashPlan(dom.composer?.value, index));
      });
      dom.slashMenu.appendChild(button);
    });
    const selected = dom.slashMenu.children[slashIndex];
    selected?.scrollIntoView?.({ block: 'nearest' });
  }

  function persistSelection() {
    const current = readAppShellPreference(storage);
    writeAppShellPreference(storage, {
      ...current,
      projectId: selectedProject?.id || '',
      providerId: state.providerId,
    });
    onProjectPreference?.(selectedProject?.id || '');
  }

  function projectPathLabel(project) {
    const parts = String(project?.localPath || '').split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] || project.group || '本地项目';
  }

  function renderProjectButton(project, { subtitle } = {}) {
    const button = element(document, 'button', 'conversation-project-item');
    button.type = 'button';
    button.dataset.projectId = project.id;
    button.classList.toggle('active', selectedProject?.id === project.id);
    button.setAttribute('aria-current', selectedProject?.id === project.id ? 'true' : 'false');
    const copy = element(document, 'span', 'conversation-project-copy');
    copy.append(
      element(document, 'strong', '', project.name || '未命名项目'),
      element(document, 'small', '', subtitle || projectPathLabel(project)),
    );
    button.append(copy);
    // 后台项目卡在等审批时，如果只画一个"正在处理"的点，人会一直干等到超时。
    // 这里要明确区分：那一轮其实停着，在等你回来拍板。
    const awaiting = Boolean(stateForProject(project.id)?.approval);
    const running = projectIsRunning(project.id);
    const queuedCount = projectFollowUps(followUpQueues, project.id).length;
    if (awaiting || running) {
      button.classList.add(awaiting ? 'is-awaiting' : 'is-running');
      const dot = element(document, 'span', awaiting
        ? 'conversation-project-await-dot'
        : 'conversation-project-run-dot');
      const label = awaiting ? '等你批准' : '正在处理';
      dot.setAttribute('title', label);
      dot.setAttribute('aria-label', label);
      const pill = element(
        document,
        'span',
        'conversation-project-status-pill',
        awaiting ? '待批准' : (queuedCount ? `处理中 +${queuedCount}` : '处理中'),
      );
      pill.dataset.tone = awaiting ? 'awaiting' : 'running';
      button.append(dot, pill);
    } else if (queuedCount) {
      const pill = element(document, 'span', 'conversation-project-status-pill', `待发 ${queuedCount}`);
      pill.dataset.tone = 'queued';
      button.append(pill);
    }
    button.addEventListener('click', () => selectProject(project.id));
    return button;
  }

  function renderProjects() {
    if (!dom.projectList) return;
    dom.projectList.replaceChildren();
    const query = String(dom.projectSearch?.value || '').trim();
    const visible = projects.filter(project => conversationProjectMatchesQuery(project, query));
    if (!visible.length) {
      dom.projectList.appendChild(element(document, 'p', 'conversation-list-empty', query ? '没有匹配的项目' : '还没有项目'));
      if (!query) {
        const create = element(document, 'button', 'conversation-create-project', '新建项目');
        create.type = 'button';
        create.addEventListener('click', () => openCreateProject());
        dom.projectList.appendChild(create);
      }
      return;
    }

    if (query) {
      visible.forEach(project => {
        const group = conversationProjectGroupName(project);
        const subtitle = group === CONVERSATION_UNGROUPED_LABEL ? projectPathLabel(project) : group;
        dom.projectList.appendChild(renderProjectButton(project, { subtitle }));
      });
      return;
    }

    const groups = groupConversationProjects(visible);
    // A group starts folded the first time it appears; later renders keep
    // whatever the user opened or closed in this session.
    groups.forEach(group => {
      if (seenProjectGroups.has(group.name)) return;
      seenProjectGroups.add(group.name);
      collapsedProjectGroups.add(group.name);
    });
    const onlyUngrouped = groups.length === 1 && groups[0].name === CONVERSATION_UNGROUPED_LABEL;
    if (onlyUngrouped) {
      groups[0].projects.forEach(project => {
        dom.projectList.appendChild(renderProjectButton(project));
      });
      return;
    }

    groups.forEach(group => {
      const containsSelected = group.projects.some(project => project.id === selectedProject?.id);
      const collapsed = collapsedProjectGroups.has(group.name) && !containsSelected;
      const section = element(document, 'div', 'conversation-project-group');
      section.dataset.group = group.name;
      section.classList.toggle('is-collapsed', collapsed);
      const toggle = element(document, 'button', 'conversation-project-group-toggle');
      toggle.type = 'button';
      toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      chevron.setAttribute('viewBox', '0 0 24 24');
      chevron.setAttribute('fill', 'none');
      chevron.setAttribute('stroke', 'currentColor');
      chevron.setAttribute('stroke-width', '2');
      chevron.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M8 10l4 4 4-4');
      chevron.appendChild(path);
      toggle.append(
        chevron,
        element(document, 'span', 'conversation-project-group-name', group.name),
        element(document, 'span', 'conversation-project-group-count', String(group.projects.length)),
      );
      toggle.addEventListener('click', () => {
        if (collapsedProjectGroups.has(group.name)) collapsedProjectGroups.delete(group.name);
        else collapsedProjectGroups.add(group.name);
        renderProjects();
      });
      const items = element(document, 'div', 'conversation-project-group-items');
      group.projects.forEach(project => items.appendChild(renderProjectButton(project)));
      section.append(toggle, items);
      dom.projectList.appendChild(section);
    });
  }

  function renderAssistantBadge() {
    const provider = currentProvider();
    const started = conversationHasOpenSession(state);
    if (dom.assistantName) {
      dom.assistantName.textContent = installedCliIds === null && !selectedProject
        ? '选择助手'
        : provider.label;
    }
    if (!dom.assistantBadge) return;
    const options = runnableProviders();
    // 开始之后助手就定了，这时它只是个标识；没开始才让点。
    const changeable = Boolean(selectedProject) && !started && !isRunning() && options.length > 0;
    dom.assistantBadge.disabled = !changeable;
    dom.assistantBadge.dataset.locked = started ? 'true' : 'false';
    const base = started
      ? `这条对话由 ${provider.label} 负责，开始后不再更换；要换人请用「交接」`
      : changeable
        ? `当前用 ${provider.label}，点击可换一个助手`
        : provider.label;
    dom.assistantBadge.title = base;
  }

  function providerConnectionLabel() {
    const provider = currentProvider();
    if (installedCliIds === null) return '正在检查本机 CLI';
    if (!provider.runnable) return provider.unavailableReason;
    if (!providerReady(provider.id)) return `本机未安装 ${provider.label}`;
    if (state.sourceTool && state.sourceSessionId && state.sourceTool !== provider.id) {
      return `将从 ${conversationProvider(state.sourceTool).label} 交接给 ${provider.label}`;
    }
    return `${provider.label} 已连接`;
  }

  // How long this turn has been running is the only progress signal a headless
  // CLI gives us, so it ticks once a second without rebuilding the header.
  function renderRunStatus() {
    if (!dom.status) return;
    const provider = currentProvider();
    const labels = {
      idle: '等待你的消息',
      starting: `正在连接 ${provider.label}`,
      running: `${provider.label} 正在处理`,
      stopping: '正在停止',
      completed: '已完成',
      failed: '处理失败',
      cancelled: '已停止',
    };
    const running = activeRuns.get(state.runId);
    const summary = lastRunSummary.get(selectedProject?.id || '');
    // 等审批时这一轮其实停着不动，别再说"正在处理"——那会让人以为还要再等。
    const base = state.approval
      ? '等你批准后继续'
      : labels[state.status] || labels.idle;
    const suffix = running && conversationRunning(state)
      ? ` · ${elapsedLabel(running.startedAt)}`
      : summary && ['completed', 'failed', 'cancelled'].includes(state.status)
        ? ` · 用时 ${summary.elapsed}`
        : '';
    dom.status.textContent = `${base}${suffix}`;
    dom.status.dataset.status = state.approval ? 'awaiting' : state.status;
  }

  function syncElapsedTimer() {
    const ticking = conversationRunning(state) && activeRuns.has(state.runId);
    if (ticking && elapsedTimer === null) {
      elapsedTimer = setInterval(() => {
        if (destroyed || !conversationRunning(state) || !activeRuns.has(state.runId)) {
          syncElapsedTimer();
          return;
        }
        renderRunStatus();
      }, 1000);
    } else if (!ticking && elapsedTimer !== null) {
      clearInterval(elapsedTimer);
      elapsedTimer = null;
    }
  }

  function renderHeader() {
    const provider = currentProvider();
    const ready = providerReady(provider.id);
    if (dom.projectName) dom.projectName.textContent = selectedProject?.name || '选择一个项目';
    if (dom.projectPath) dom.projectPath.textContent = selectedProject?.localPath || '先在开发模式中添加项目';
    renderAssistantBadge();
    if (dom.providerState) {
      const label = providerConnectionLabel();
      dom.providerState.dataset.state = installedCliIds === null
        ? 'loading'
        : ready ? 'ready' : provider.historyOnly ? 'history' : 'missing';
      dom.providerState.title = label;
      const labelNode = dom.providerState.querySelector('.visually-hidden');
      if (labelNode) labelNode.textContent = label;
    }
    renderRunStatus();
    if (dom.safetyNote) {
      const active = currentModeEntry();
      if (provider.id === 'pi') {
        dom.safetyNote.textContent = active
          ? `Pi 工具配置「${active.label}」：${active.hint}。这只限制 CLI 工具允许列表，不提供审批或系统沙箱。`
          : 'Pi 使用 CLI 工具配置；工具允许列表不提供审批或系统沙箱。';
      } else {
        dom.safetyNote.textContent = active
          ? `当前用 ${provider.label} 自己的「${active.label}」模式（${active.id}）：${active.hint}。模式由该 CLI 自己执行，Roster 不额外提供系统级隔离。`
          : `${provider.label} 由其自身的默认策略执行，Roster 不额外提供系统级隔离。`;
      }
    }
  }

  // Reuse the DOM node of every message whose own content did not change.
  // Streaming only rewrites the trailing assistant message, so rebuilding the
  // whole transcript each frame re-parsed every Markdown body and recreated
  // every <img>/<video> — long sessions stuttered and local media flickered.
  function messageNodeFor(message) {
    const key = `${state.projectId || ''}\u0000${String(message.id || '')}`;
    const provider = conversationProvider(message.tool || state.providerId);
    let entry = messageNodes.get(key);
    if (!entry) {
      const row = element(document, 'article', `conversation-message is-${message.role}`);
      const body = element(document, 'div', 'conversation-message-body');
      const label = element(document, 'div', 'conversation-message-label');
      const content = element(document, 'div', 'conversation-message-content');
      const expand = element(document, 'button', 'conversation-message-expand');
      expand.type = 'button';
      expand.hidden = true;
      expand.addEventListener('click', () => {
        if (expandedMessages.has(key)) expandedMessages.delete(key);
        else expandedMessages.add(key);
        renderMessages();
      });
      const steps = element(document, 'details', 'conversation-turn-steps');
      steps.hidden = true;
      steps.addEventListener('toggle', () => {
        if (steps.open) expandedTurnSteps.add(key);
        else expandedTurnSteps.delete(key);
      });
      body.append(label, content, expand, steps);
      row.append(body, messageToolsNode(message, () => entry.text || ''));
      entry = {
        row,
        label,
        content,
        expand,
        steps,
        stepsSignature: '',
        labelText: '',
        tool: '',
        text: null,
        pending: null,
        streaming: null,
        attachments: null,
      };
      messageNodes.set(key, entry);
    }
    if (message.role === 'assistant' && entry.tool !== provider.id) {
      entry.tool = provider.id;
      entry.row.dataset.tool = provider.id;
    }
    const labelText = message.role === 'user' ? '你' : provider.label;
    if (entry.labelText !== labelText) {
      entry.labelText = labelText;
      entry.label.textContent = labelText;
    }
    const text = String(message.text || '');
    const attachments = message.attachments || null;
    const streaming = Boolean(message.pending);
    const thinking = streaming && !text;
    if (entry.text !== text
      || entry.pending !== thinking
      || entry.streaming !== streaming
      || entry.attachments !== attachments) {
      entry.text = text;
      entry.pending = thinking;
      entry.streaming = streaming;
      entry.attachments = attachments;
      entry.content.replaceChildren();
      if (message.role === 'assistant') {
        renderMarkdown(document, entry.content, text, hydrateLocalMedia);
        // Only a finished reply gets copy buttons; a streaming one rebuilds
        // its body on every frame.
        if (!streaming) decorateCodeBlocks(entry.content);
      } else entry.content.textContent = text;
      renderConversationAttachments(document, entry.content, attachments);
      if (thinking) {
        const dots = element(document, 'span', 'conversation-thinking');
        dots.setAttribute('aria-label', `${provider.label} 正在思考`);
        dots.append(element(document, 'i'), element(document, 'i'), element(document, 'i'));
        entry.content.appendChild(dots);
      }
    }
    const collapsible = shouldCollapseMessage(message);
    const collapsed = collapsible && !expandedMessages.has(key);
    entry.row.classList?.toggle('is-collapsed', collapsed);
    if (entry.expand) {
      entry.expand.hidden = !collapsible;
      const label = collapsed
        ? `展开全部（约 ${Math.round(text.length / 100) / 10} 千字）`
        : '收起';
      if (entry.expand.textContent !== label) entry.expand.textContent = label;
    }
    if (message.role === 'assistant' && entry.steps) {
      if (state.runId && message.id === `${state.runId}-assistant`
        && (state.plan.length > 0 || state.activities.length > 0)) {
        turnStepsByMessageKey.set(key, {
          plan: state.plan.slice(0, 16),
          activities: state.activities.slice(-16),
        });
      }
      const stepSnapshot = turnStepsByMessageKey.get(key);
      const planItems = stepSnapshot?.plan || [];
      const activityItems = stepSnapshot?.activities || [];
      const totalSteps = planItems.length + activityItems.length;
      if (!totalSteps) {
        entry.steps.hidden = true;
      } else {
        const touchedFiles = new Set();
        activityItems.forEach(item => {
          if (Array.isArray(item.files)) {
            item.files.forEach(file => { if (file?.path) touchedFiles.add(String(file.path)); });
          }
        });
        const latestTitle = activityItems[activityItems.length - 1]?.title
          || planItems.find(item => item.status !== 'completed')?.step
          || planItems[planItems.length - 1]?.step
          || '处理项目';
        const sig = JSON.stringify({
          streaming,
          plan: planItems.map(i => `${i.status}:${i.step}`),
          act: activityItems.map(i => `${i.id}:${i.status}:${i.title}:${(i.files || []).length}`),
        });
        entry.steps.hidden = false;
        entry.steps.open = expandedTurnSteps.has(key);
        if (entry.stepsSignature !== sig) {
          entry.stepsSignature = sig;
          entry.steps.replaceChildren();
          const summary = element(document, 'summary', 'conversation-turn-steps-summary');
          const summaryTitle = streaming
            ? `正在执行：${latestTitle}`
            : `已执行 ${totalSteps} 步${touchedFiles.size ? ` · 涉及 ${touchedFiles.size} 个文件` : ''}`;
          summary.append(
            element(document, 'span', 'conversation-turn-steps-dot'),
            element(document, 'span', 'conversation-turn-steps-label', summaryTitle),
            element(document, 'span', 'conversation-turn-steps-meta', streaming ? `${totalSteps} 步` : '展开详情'),
          );
          summary.dataset.streaming = streaming ? 'true' : 'false';
          const list = element(document, 'div', 'conversation-turn-steps-body');
          planItems.forEach((item, index) => {
            const row = element(document, 'div', 'conversation-turn-step-row');
            row.dataset.status = item.status || 'pending';
            row.append(
              element(document, 'span', 'conversation-turn-step-tag', item.status === 'completed' ? '✓' : String(index + 1)),
              element(document, 'span', 'conversation-turn-step-text', String(item.step || '处理任务')),
            );
            list.appendChild(row);
          });
          activityItems.slice(-10).forEach(item => {
            const row = element(document, 'div', 'conversation-turn-step-row');
            row.dataset.status = item.status || 'inProgress';
            const copy = element(document, 'span', 'conversation-turn-step-text');
            copy.appendChild(element(document, 'strong', '', String(item.title || '处理项目')));
            if (item.detail) copy.appendChild(element(document, 'small', '', ` · ${item.detail}`));
            if (Array.isArray(item.files) && item.files.length) {
              const filesWrap = element(document, 'div', 'conversation-turn-step-files');
              item.files.slice(0, 4).forEach(file => {
                if (!file?.path) return;
                const fileBtn = element(document, 'button', 'conversation-turn-step-file', String(file.path));
                fileBtn.type = 'button';
                fileBtn.addEventListener('click', event => {
                  event.stopPropagation();
                  void openDiffPreview(String(file.path), fileBtn);
                });
                filesWrap.appendChild(fileBtn);
              });
              copy.appendChild(filesWrap);
            }
            row.append(
              element(document, 'span', 'conversation-turn-step-tag', item.type === 'file' ? '文' : item.type === 'search' ? '搜' : '做'),
              copy,
            );
            list.appendChild(row);
          });
          entry.steps.append(summary, list);
        }
      }
    }
    return entry.row;
  }

  async function copyConversationText(text, button) {
    const value = String(text || '');
    if (!value.trim()) return;
    try {
      const clipboard = globalThis.navigator?.clipboard;
      if (typeof clipboard?.writeText !== 'function') throw new Error('clipboard unavailable');
      await clipboard.writeText(value);
    } catch (_) {
      notify?.('复制失败，请手动选择这段文字', 'error');
      return;
    }
    if (!button) return;
    // 连点两次时第二次不能把 "已复制" 当成静止标签存下来；每次重置旧计时器，
    // 静止标签只在第一次捕获。
    if (button.copyResetTimer) clearTimeout(button.copyResetTimer);
    if (button.idleLabel === undefined) button.idleLabel = button.textContent;
    button.textContent = '已复制';
    button.classList.add('is-done');
    button.copyResetTimer = setTimeout(() => {
      button.copyResetTimer = null;
      if (destroyed) return;
      button.textContent = button.idleLabel;
      button.classList.remove('is-done');
    }, 1400);
  }

  function reuseConversationText(text) {
    const value = String(text || '').trim();
    if (!dom.composer || !value) return;
    dom.composer.value = [dom.composer.value.trim(), value].filter(Boolean).join('\n\n');
    dom.composer.focus();
    syncComposer();
  }

  // The copy button lives inside <pre>, so the code text has to be read before
  // it is appended or the label ends up in the clipboard.
  function decorateCodeBlocks(container) {
    const blocks = container.querySelectorAll?.('pre') || [];
    blocks.forEach(block => {
      const code = block.textContent || '';
      if (!code.trim()) return;
      const button = element(document, 'button', 'conversation-code-copy', '复制');
      button.type = 'button';
      button.title = '复制这段代码';
      button.addEventListener('click', event => {
        event?.stopPropagation?.();
        void copyConversationText(code, button);
      });
      // The button anchors to a wrapper instead of <pre>, which scrolls
      // horizontally and would carry the button out of view with it.
      const parent = block.parentElement;
      if (!parent?.insertBefore) return;
      const wrap = element(document, 'div', 'conversation-code-block');
      parent.insertBefore(wrap, block);
      wrap.appendChild(block);
      wrap.appendChild(button);
    });
  }

  function messageToolsNode(message, readText) {
    const tools = element(document, 'div', 'conversation-message-tools');
    const copy = element(document, 'button', 'conversation-message-tool', '复制');
    copy.type = 'button';
    copy.title = '复制这条内容';
    copy.addEventListener('click', () => void copyConversationText(readText(), copy));
    tools.appendChild(copy);
    if (message.role === 'user') {
      const again = element(document, 'button', 'conversation-message-tool', '重新提问');
      again.type = 'button';
      again.title = '把这条内容放回输入框';
      again.addEventListener('click', () => reuseConversationText(readText()));
      tools.appendChild(again);
    }
    return tools;
  }

  function restoreFailedPrompt() {
    const failed = [...state.messages].reverse().find(message => message.role === 'user');
    if (!dom.composer || !failed) return;
    dom.composer.value = String(failed.text || '');
    const images = (Array.isArray(failed.attachments) ? failed.attachments : [])
      .filter(item => item?.kind === 'image' && String(item.dataUrl || '').startsWith('data:image/'))
      .slice(0, CONVERSATION_ATTACHMENT_LIMITS.maxCount)
      .map((item, index) => ({
        id: `retry-${Date.now()}-${index}`,
        mime: String(item.mime || item.mimeType || '').toLowerCase(),
        dataUrl: item.dataUrl,
      }));
    pendingAttachments = images;
    renderPendingAttachments();
    dom.composer.focus();
    syncComposer();
  }

  function inlineAlertNode() {
    const text = state.error || state.notice;
    if (!text) {
      inlineAlert = null;
      return null;
    }
    if (!inlineAlert) {
      inlineAlert = element(document, 'div', 'conversation-inline-alert');
      inlineAlert.setAttribute('role', 'status');
    }
    inlineAlert.className = `conversation-inline-alert${state.error ? ' is-error' : ''}`;
    if (inlineAlert.dataset.text !== text) {
      inlineAlert.dataset.text = text;
      inlineAlert.replaceChildren(element(document, 'span', 'conversation-inline-alert-text', text));
    }
    // 停止不会让已产出的内容作废，所以给一条明确的接着聊的路。
    const resumable = state.status === 'cancelled'
      && state.messages.some(message => message.role === 'assistant' && message.text);
    // 失败最常见的原因是没登录或参数不对，修好之后不该让人重打一遍消息。
    const retryable = state.status === 'failed'
      && state.messages.some(message => message.role === 'user' && String(message.text || '').trim());
    if (retryable) {
      if (!inlineRetry) {
        inlineRetry = element(document, 'button', 'conversation-inline-resume', '重试这条');
        inlineRetry.type = 'button';
        inlineRetry.title = '把刚才那条消息和图片放回输入框，由你确认后重发';
        inlineRetry.addEventListener('click', () => restoreFailedPrompt());
      }
      if (inlineRetry.parentElement !== inlineAlert) inlineAlert.appendChild(inlineRetry);
    } else if (inlineRetry?.parentElement === inlineAlert) {
      inlineAlert.removeChild(inlineRetry);
    }
    if (resumable) {
      if (!inlineResume) {
        inlineResume = element(document, 'button', 'conversation-inline-resume', '接着刚才继续');
        inlineResume.type = 'button';
        inlineResume.title = '把「接着刚才没说完的继续」放进输入框，由你确认后发送';
        inlineResume.addEventListener('click', () => {
          reuseConversationText('接着刚才没说完的部分继续，不用重复已经说过的内容');
        });
      }
      if (inlineResume.parentElement !== inlineAlert) inlineAlert.appendChild(inlineResume);
    } else if (inlineResume?.parentElement === inlineAlert) {
      inlineAlert.removeChild(inlineResume);
    }
    return inlineAlert;
  }

  // Moving a node out of the document pauses <video> and restarts CSS
  // animations, so only touch positions that actually differ.
  function reconcileStream(parent, nodes) {
    const existing = parent.childNodes;
    for (let index = 0; index < nodes.length; index += 1) {
      const desired = nodes[index];
      if (existing[index] === desired) continue;
      parent.insertBefore(desired, existing[index] || null);
    }
    while (existing.length > nodes.length) parent.removeChild(parent.lastChild);
  }

  function renderMessages() {
    if (!dom.stream || !dom.empty) return;
    const scrollParent = dom.stream.parentElement;
    const forceFollow = forceFollowOnNextMessageRender;
    forceFollowOnNextMessageRender = false;
    const shouldFollow = forceFollow || !scrollParent
      || scrollParent.scrollHeight - scrollParent.scrollTop - scrollParent.clientHeight < 120;
    const empty = state.messages.length === 0 && !state.notice && !state.error;
    dom.empty.hidden = !empty;
    // 失败的一轮会留下一个没有正文的助手气泡，只显示一个名字，属于噪音。
    const visible = state.messages.filter(message => (
      message.role !== 'assistant'
      || message.pending
      || String(message.text || '').trim()
      || message.attachments?.length
    ));
    const live = new Set();
    const nodes = visible.map(message => {
      live.add(`${state.projectId || ''}\u0000${String(message.id || '')}`);
      return messageNodeFor(message);
    });
    messageNodes.forEach((_, key) => { if (!live.has(key)) messageNodes.delete(key); });
    const alert = inlineAlertNode();
    if (alert) nodes.push(alert);
    reconcileStream(dom.stream, nodes);
    if (shouldFollow) {
      followLatestAfterLayout();
    } else {
      cancelMessageFollow();
      updateScrollAffordance();
    }
  }

  // 第一次打开时项目列表是空的，「今天想推进什么」这句话没有落点，
  // 不如直接把这三步说清楚。
  function renderEmptyState() {
    if (!dom.empty) return;
    const signature = projects.length === 0
      ? 'onboarding'
      : selectedProject ? 'ready' : 'pick';
    if (dom.empty.dataset.mode === signature) return;
    dom.empty.dataset.mode = signature;
    dom.empty.replaceChildren();
    if (signature === 'ready') {
      dom.empty.append(
        element(document, 'h2', '', '今天想推进什么？'),
        element(document, 'p', '', '用日常语言说明目标，Roster 会在当前项目里处理。'),
      );
      return;
    }
    if (signature === 'pick') {
      dom.empty.append(
        element(document, 'h2', '', '先选一个项目'),
        element(document, 'p', '', '在左边点一个项目，就能和它的最近一次对话接着聊。'),
      );
      return;
    }
    dom.empty.append(
      element(document, 'h2', '', '先添加一个项目'),
      element(document, 'p', '', 'Roster 把本机已安装的 AI 命令行工具接进对话，只在你指定的项目目录里干活。'),
    );
    const steps = element(document, 'ol', 'conversation-onboarding');
    [
      '选一个本机的项目文件夹，Roster 只在这个目录里工作。',
      '用日常语言说你想做什么，再挑一个已安装的助手。',
      '默认走这家 CLI 最保守的那一档；要让它改文件，在输入框旁把「模式」换成会写入的档。',
    ].forEach(text => steps.appendChild(element(document, 'li', '', text)));
    const create = element(document, 'button', 'conversation-create-project', '新建项目');
    create.type = 'button';
    create.addEventListener('click', () => openCreateProject());
    dom.empty.append(steps, create);
  }

  function renderStarters() {
    if (!dom.starters) return;
    const wanted = conversationStarters(projectContext);
    const signature = wanted.map(item => item.label).join('\u0000');
    if (dom.starters.dataset.signature !== signature) {
      dom.starters.dataset.signature = signature;
      dom.starters.replaceChildren();
      wanted.forEach(item => {
        const button = element(document, 'button', '', item.label);
        button.type = 'button';
        button.title = item.prompt;
        button.addEventListener('click', () => {
          if (button.disabled || !dom.composer || dom.composer.disabled || isRunning()) return;
          dom.composer.value = item.prompt;
          dom.composer.focus();
          syncComposer();
        });
        dom.starters.appendChild(button);
      });
    }
    dom.starters.hidden = state.messages.length > 0 || !selectedProject;
  }

  const mentionInspect = () => inspectConversationMention(
    dom.composer?.value,
    dom.composer?.selectionStart,
  );

  const mentionOpen = () => Boolean(
    !mentionDismissed
    && mentionFiles.length
    && mentionInspect().active
    && selectedProject,
  );

  function renderMentionMenu() {
    const menu = dom.mentionMenu;
    if (!menu) return;
    const open = mentionOpen();
    menu.hidden = !open;
    if (!open) {
      menu.replaceChildren();
      return;
    }
    mentionIndex = Math.max(0, Math.min(mentionIndex, mentionFiles.length - 1));
    menu.replaceChildren();
    mentionFiles.forEach((file, index) => {
      const item = element(document, 'button', 'conversation-slash-item');
      item.type = 'button';
      item.dataset.active = index === mentionIndex ? 'true' : 'false';
      item.append(
        element(document, 'strong', '', file.name || file.path),
        element(document, 'span', '', file.path),
      );
      item.addEventListener('mousedown', event => event.preventDefault?.());
      item.addEventListener('click', () => applyMention(index));
      menu.appendChild(item);
    });
  }

  async function refreshMentionFiles() {
    const parsed = mentionInspect();
    const project = selectedProject;
    if (!parsed.active || !project) {
      mentionFiles = [];
      renderMentionMenu();
      return;
    }
    const revision = ++mentionRevision;
    try {
      const files = await invoke('conversation_project_files', {
        projectId: project.id,
        query: parsed.query,
      });
      if (destroyed || revision !== mentionRevision || selectedProject?.id !== project.id) return;
      mentionFiles = Array.isArray(files) ? files : [];
      mentionIndex = 0;
    } catch (_) {
      if (revision !== mentionRevision) return;
      mentionFiles = [];
    }
    renderMentionMenu();
  }

  function applyMention(index) {
    const parsed = mentionInspect();
    const file = mentionFiles[index];
    if (!parsed.active || !file || !dom.composer) return;
    const text = String(dom.composer.value || '');
    const inserted = `${file.path} `;
    dom.composer.value = `${text.slice(0, parsed.start)}${inserted}${text.slice(parsed.end)}`;
    const caret = parsed.start + inserted.length;
    dom.composer.setSelectionRange?.(caret, caret);
    mentionFiles = [];
    mentionDismissed = false;
    renderMentionMenu();
    dom.composer.focus();
    syncComposer();
  }

  function messageRowAt(index) {
    const message = state.messages[index];
    if (!message) return null;
    return messageNodes.get(`${state.projectId || ''}\u0000${String(message.id || '')}`)?.row || null;
  }

  function clearSearchMarks() {
    messageNodes.forEach(entry => {
      entry.row.classList?.remove('is-search-hit');
      entry.row.classList?.remove('is-search-current');
    });
  }

  function renderSearch({ reveal = false } = {}) {
    if (!dom.searchBar) return;
    dom.searchBar.hidden = !searchOpen;
    clearSearchMarks();
    if (!searchOpen) {
      if (dom.searchCount) dom.searchCount.textContent = '';
      return;
    }
    const hits = conversationSearchHits(state.messages, dom.searchInput?.value);
    if (!hits.length) {
      searchIndex = 0;
      if (dom.searchCount) {
        dom.searchCount.textContent = String(dom.searchInput?.value || '').trim() ? '没有匹配' : '';
      }
      if (dom.searchPrev) dom.searchPrev.disabled = true;
      if (dom.searchNext) dom.searchNext.disabled = true;
      return;
    }
    searchIndex = ((searchIndex % hits.length) + hits.length) % hits.length;
    if (dom.searchCount) dom.searchCount.textContent = `${searchIndex + 1}/${hits.length}`;
    if (dom.searchPrev) dom.searchPrev.disabled = hits.length < 2;
    if (dom.searchNext) dom.searchNext.disabled = hits.length < 2;
    hits.forEach((messageIndex, order) => {
      const row = messageRowAt(messageIndex);
      if (!row) return;
      row.classList?.add('is-search-hit');
      if (order === searchIndex) row.classList?.add('is-search-current');
    });
    if (!reveal) return;
    cancelMessageFollow();
    messageRowAt(hits[searchIndex])?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }

  function stepSearch(delta) {
    const hits = conversationSearchHits(state.messages, dom.searchInput?.value);
    if (!hits.length) return;
    searchIndex += delta;
    renderSearch({ reveal: true });
  }

  function toggleSearch(open) {
    searchOpen = open;
    if (open) {
      searchIndex = 0;
      renderSearch({ reveal: false });
      dom.searchInput?.focus?.();
      dom.searchInput?.select?.();
      return;
    }
    if (dom.searchInput) dom.searchInput.value = '';
    renderSearch({ reveal: false });
    dom.composer?.focus?.();
  }

  // 滚上去看历史时，新回复会滚出视野；给一个明确的回去入口。
  function updateScrollAffordance() {
    const scroller = dom.stream?.parentElement;
    if (!dom.scrollBottom || !scroller) return;
    const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    dom.scrollBottom.hidden = !(distance > 160 && state.messages.length > 0);
  }

  function scrollToLatest() {
    followLatestAfterLayout();
  }

  function renderPlan() {
    if (dom.planSection) dom.planSection.hidden = true;
    if (!dom.planList) return;
    dom.planList.replaceChildren();
  }

  function renderActivities() {
    if (dom.activitySection) dom.activitySection.hidden = true;
    if (!dom.activityList) return;
    dom.activityList.replaceChildren();
  }

  function renderChangeReport() {
    if (!dom.changesList) return;
    const report = changeReports.get(selectedProject?.id || '');
    const show = Boolean(report && (report.files.length || report.partial));
    if (dom.changesSection) dom.changesSection.hidden = !show;
    if (!show) return;
    if (dom.changesCount) {
      dom.changesCount.textContent = report.partial
        ? `${report.files.length}+ 个文件`
        : `${report.files.length} 个文件`;
    }
    dom.changesList.replaceChildren();
    report.files.forEach(file => {
      const row = element(document, 'div', 'conversation-change-item is-clickable');
      row.dataset.status = String(file.status || '').toLowerCase();
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      row.append(
        element(document, 'span', 'conversation-change-tag', changedFileLabel(file.status)),
        element(document, 'span', 'conversation-change-path', file.path),
      );
      row.title = `${changedFileLabel(file.status)} · ${file.path}（点击查看改动对比与逐行批注）`;
      row.addEventListener('click', () => { void openDiffPreview(file.path, row); });
      row.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          void openDiffPreview(file.path, row);
        }
      });
      dom.changesList.appendChild(row);
    });
    if (report.partial) {
      dom.changesList.appendChild(element(
        document,
        'p',
        'conversation-rail-empty',
        '改动文件较多，这里只列出 Git 返回的前 20 个',
      ));
    }
  }

  function renderProjectContext() {
    if (!dom.projectContext) return;
    dom.projectContext.replaceChildren();
    if (!selectedProject) {
      dom.projectContext.dataset.state = 'empty';
      dom.projectContext.appendChild(element(document, 'p', 'conversation-rail-empty', '选择项目后，这里会显示分支、改动和最近提交'));
      return;
    }
    if (contextLoading) {
      dom.projectContext.dataset.state = 'loading';
      dom.projectContext.appendChild(element(document, 'p', 'conversation-rail-empty', '正在读取项目现场'));
      return;
    }
    if (projectContextError) {
      dom.projectContext.dataset.state = 'error';
      dom.projectContext.appendChild(element(document, 'p', 'conversation-rail-empty', projectContextError));
      return;
    }
    if (!projectContext?.exists) {
      dom.projectContext.dataset.state = 'error';
      dom.projectContext.appendChild(element(document, 'p', 'conversation-rail-empty', '项目目录不存在，请检查项目设置'));
      return;
    }

    dom.projectContext.dataset.state = 'ready';
    const summary = element(document, 'div', 'conversation-context-summary');
    const branch = projectContext.isRepo
      ? projectContext.branch || 'Git 仓库'
      : '普通项目文件夹';
    const changed = Number(projectContext.changed || 0);
    const untracked = Number(projectContext.untracked || 0);
    const statusText = projectContext.isRepo
      ? projectContext.dirty
        ? `${changed} 项改动 · ${untracked} 个未跟踪`
        : '工作区干净'
      : projectContext.claudeMd ? '已读取项目说明' : '未检测到 Git';
    const branchNode = element(document, 'span', 'conversation-context-branch', branch);
    const statusNode = element(document, 'span', 'conversation-context-status', statusText);
    statusNode.dataset.dirty = projectContext.dirty ? 'true' : 'false';
    summary.append(branchNode, statusNode);
    dom.projectContext.appendChild(summary);

    const list = element(document, 'div', 'conversation-context-list');
    const files = Array.isArray(projectContext.files) ? projectContext.files.slice(0, 4) : [];
    const commits = Array.isArray(projectContext.commits) ? projectContext.commits.slice(0, 2) : [];
    files.forEach(file => {
      const row = element(document, 'div', 'conversation-context-item is-clickable');
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      row.title = `${file.path || ''} · 点击查看 Git 改动对比并逐行批注`;
      row.append(
        element(document, 'span', '', String(file.status || '改')),
        element(document, 'span', '', String(file.path || '')),
      );
      row.addEventListener('click', () => { if (file.path) void openDiffPreview(file.path, row); });
      row.addEventListener('keydown', event => {
        if ((event.key === 'Enter' || event.key === ' ') && file.path) {
          event.preventDefault();
          void openDiffPreview(file.path, row);
        }
      });
      list.appendChild(row);
    });
    if (!files.length) {
      commits.forEach(commit => {
        const row = element(document, 'div', 'conversation-context-item');
        row.title = `${commit.hash || ''} ${commit.rel || ''}`.trim();
        row.append(
          element(document, 'span', '', '提'),
          element(document, 'span', '', String(commit.subject || '最近提交')),
        );
        list.appendChild(row);
      });
    }
    if (files.length || commits.length) dom.projectContext.appendChild(list);
  }

  function renderSnippets() {
    if (dom.snippetPicker) dom.snippetPicker.hidden = snippets.length === 0;
    if (!dom.snippetSelect) return;
    dom.snippetSelect.replaceChildren();
    const placeholder = element(document, 'option', '', '常用指令');
    placeholder.value = '';
    dom.snippetSelect.appendChild(placeholder);
    snippets.forEach(snippet => {
      const option = element(document, 'option', '', String(snippet.title || '未命名指令'));
      option.value = String(snippet.id || '');
      dom.snippetSelect.appendChild(option);
    });
    if (onManageSnippets) {
      const manage = element(document, 'option', '', '管理常用指令…');
      manage.value = MANAGE_SNIPPETS_VALUE;
      dom.snippetSelect.appendChild(manage);
    }
    dom.snippetSelect.value = '';
  }

  // Switching the assistant while a session is open is what actually hands the
  // conversation over, so the consequence is spelled out where it happens
  // instead of hiding behind a separate button.
  function renderHandoffNote() {
    const note = dom.handoffNote;
    if (!note) return;
    const context = conversationRunContext(state);
    const show = Boolean(context.handoffProviderId && context.handoffSessionId);
    note.hidden = !show;
    note.replaceChildren();
    if (!show) return;
    const source = conversationProvider(context.handoffProviderId);
    const target = conversationProvider(context.providerId);
    // 同一位助手也能轮换（超窗会话的出路）：这时是"新开会话带摘要"，不是换人接手，
    // 所以不显示"改回 X"——没有另一家可回，旧会话本来就没动。
    const sameTool = source.id === target.id;
    const pendingText = state.handoffPending && isRunning()
      ? `正在交接 ${source.label} → ${target.label}，来源记录保留到本轮成功完成。`
      : state.handoffPending && ['failed', 'cancelled'].includes(state.status)
        ? `上次交接未完成；再次发送会带上 ${source.label} 的来源内容，在新的 ${target.label} 会话中重试。`
        : '';
    note.appendChild(element(
      document,
      'span',
      'conversation-handoff-text',
      pendingText || (sameTool
        ? `发送后开一条新的 ${target.label} 会话继续这段对话：只带最近 24 条正文，旧会话保持不动。`
        : `发送后由 ${target.label} 接手 ${source.label} 的这段对话：只带最近 24 条正文，${source.label} 的会话保持不动。`),
    ));
    if (sameTool) return;
    const back = element(document, 'button', 'conversation-handoff-undo', `改回 ${source.label}`);
    back.type = 'button';
    back.disabled = isRunning() || !providerReady(source.id);
    back.addEventListener('click', () => selectProvider(source.id));
    note.appendChild(back);
  }

  /**
   * Codex 的「请求批准」档下，助手要越出沙箱（联网、写到项目外）时会先问一句。
   * 这张卡片只在等你拍板时出现，答复或轮次结束后立刻消失。
   */
  function renderApproval() {
    const card = dom.approval;
    if (!card) return;
    const pending = state.approval;
    card.hidden = !pending;
    if (!pending) return;
    if (dom.approvalBadge) {
      dom.approvalBadge.textContent = pending.kind === 'fileChange'
        ? '需要你批准改动'
        : '需要你批准操作';
    }
    if (dom.approvalReason) {
      dom.approvalReason.textContent = pending.reason || '助手请求执行一个超出当前权限的操作。';
    }
    if (dom.approvalCommand) {
      dom.approvalCommand.hidden = !pending.command;
      dom.approvalCommand.textContent = pending.command || '';
    }
    [dom.approvalAllow, dom.approvalDeny].forEach(button => {
      if (button) button.disabled = Boolean(pending.submitting);
    });
  }

  /**
   * 送出决定。按钮先停，避免连点变成两次答复。
   *
   * 协议还有一个 `acceptForSession`（"本次会话都允许"），但实测它并没有抑制
   * 之后另一条命令的审批，作用范围没查清楚，所以先不放这个按钮——权限控件上
   * 写一句兑现不了的承诺，比少一个选项糟得多。后端仍然接受这个取值。
   */
  async function answerApproval(decision) {
    const pending = state.approval;
    if (!pending || pending.submitting || !state.runId) return;
    // 提交期间用户可能切到别的项目：后续写回必须按项目归属找状态，
    // 否则 catch 里拿到的是别的项目的 state，失败后按钮永远停在提交中。
    const projectId = state.projectId;
    const runId = state.runId;
    state = { ...state, approval: { ...pending, submitting: true } };
    commitState(projectId, state);
    renderApproval();
    try {
      await invoke('conversation_chat_approve', {
        runId,
        approvalId: pending.id,
        decision,
      });
    } catch (error) {
      // 后端拒了（这轮已结束、或这条已处理过）：把按钮放开，让卡片跟着
      // 后续事件收掉，不自己猜结果。
      const current = stateForProject(projectId);
      if (current?.approval?.id === pending.id) {
        const next = { ...current, approval: { ...current.approval, submitting: false } };
        if (commitState(projectId, next)) renderApproval();
        else renderProjects();
      }
      notify?.(`提交批准失败：${error?.message || error}`, 'error');
    }
  }

  dom.approvalAllow?.addEventListener('click', () => { void answerApproval('accept'); });
  dom.approvalDeny?.addEventListener('click', () => { void answerApproval('decline'); });

  function renderQueueBar() {
    const bar = dom.queueBar;
    if (!bar) return;
    const projectId = selectedProject?.id || '';
    const items = projectFollowUps(followUpQueues, projectId);
    bar.replaceChildren();
    bar.hidden = items.length === 0;
    if (!items.length) return;
    const busy = isRunning();
    const head = element(document, 'div', 'conversation-queue-head');
    head.append(
      element(document, 'strong', '', `待发送队列（${items.length}）`),
      element(
        document,
        'span',
        'conversation-queue-sub',
        busy ? '当前轮正常结束后自动发出' : '上一轮未正常结束，已暂停自动发送',
      ),
    );
    if (!busy) {
      const sendNow = element(document, 'button', 'conversation-queue-action is-primary', '立即发送下一条');
      sendNow.type = 'button';
      sendNow.addEventListener('click', () => { void dispatchNextFollowUp(projectId); });
      head.appendChild(sendNow);
    } else {
      const stopAndSend = element(document, 'button', 'conversation-queue-action', '停止并立即发首条');
      stopAndSend.type = 'button';
      stopAndSend.addEventListener('click', () => {
        sendQueuedOnStop.add(projectId);
        void stop();
      });
      head.appendChild(stopAndSend);
    }
    bar.appendChild(head);

    const list = element(document, 'div', 'conversation-queue-list');
    items.forEach((item, index) => {
      const row = element(document, 'div', 'conversation-queue-item');
      const summaryParts = [];
      if (item.text) summaryParts.push(item.text);
      if (item.reviewNotes?.length) summaryParts.push(`[${item.reviewNotes.length} 条批注]`);
      if (item.attachments?.length) summaryParts.push(`[${item.attachments.length} 张图片]`);
      const summaryText = summaryParts.join(' · ') || '待发送消息';
      row.append(
        element(document, 'span', 'conversation-queue-index', `#${index + 1}`),
        element(document, 'span', 'conversation-queue-text', summaryText),
      );
      const editBtn = element(document, 'button', 'conversation-queue-btn', '取回编辑');
      editBtn.type = 'button';
      editBtn.addEventListener('click', () => {
        const removed = removeProjectFollowUp(followUpQueues, projectId, item.id);
        if (!removed) return;
        if (dom.composer && removed.text) {
          dom.composer.value = [dom.composer.value.trim(), removed.text].filter(Boolean).join('\n\n');
        }
        if (removed.attachments?.length) {
          pendingAttachments = [...pendingAttachments, ...removed.attachments]
            .slice(0, CONVERSATION_ATTACHMENT_LIMITS.maxCount);
          renderPendingAttachments();
        }
        if (removed.reviewNotes?.length) {
          let merged = currentReviewNotes(projectId);
          removed.reviewNotes.forEach(note => {
            const res = upsertReviewNote(merged, note);
            if (res.ok) merged = res.notes;
          });
          setProjectReviewNotes(projectId, merged);
        }
        renderQueueBar();
        renderProjects();
        syncComposer();
        dom.composer?.focus?.();
      });
      const delBtn = element(document, 'button', 'conversation-queue-btn', '×');
      delBtn.type = 'button';
      delBtn.title = '从待发送队列移除';
      delBtn.setAttribute('aria-label', '从待发送队列移除');
      delBtn.addEventListener('click', () => {
        removeProjectFollowUp(followUpQueues, projectId, item.id);
        renderQueueBar();
        renderProjects();
        renderControls();
      });
      row.append(editBtn, delBtn);
      list.appendChild(row);
    });
    bar.appendChild(list);
  }

  function renderControls() {
    const provider = currentProvider();
    const unavailable = !selectedProjectExists() || !providerReady(provider.id) || !listenerReady;
    const busy = isRunning();
    const deleting = isDeletingHistory();
    const reviewNotes = currentReviewNotes();
    const queuedItems = projectFollowUps(followUpQueues, selectedProject?.id);
    const composedText = composePromptWithReviewNotes(
      String(dom.composer?.value || '').trim(),
      reviewNotes,
    );
    const promptState = inspectConversationPrompt(composedText);
    // 只附图片或行级批注没有额外文字也算可发送：send() 会补兜底指令。
    const hasPrompt = Boolean(promptState.prompt) || pendingAttachments.length > 0 || reviewNotes.length > 0;
    if (dom.send) {
      dom.send.hidden = false;
      dom.send.dataset.mode = busy ? 'queue' : 'send';
      dom.send.title = busy ? '加入待发送队列（当前轮完成后自动发送）' : '发送消息';
      dom.send.setAttribute('aria-label', busy ? '加入待发送队列' : '发送消息');
      dom.send.disabled = unavailable || deleting || !hasPrompt || promptState.tooLong || (busy && queuedItems.length >= MAX_QUEUED_FOLLOW_UPS);
    }
    if (dom.stop) {
      dom.stop.hidden = !busy;
      dom.stop.disabled = false;
      dom.stop.textContent = state.status === 'starting' ? '取消连接' : '停止';
    }
    if (dom.composer) dom.composer.disabled = unavailable;
    renderTuning();
    if (dom.openTerminal) {
      const canOpenTerm = Boolean(onOpenInTerminal && selectedProject && provider.runnable && providerReady(provider.id));
      dom.openTerminal.hidden = !canOpenTerm;
      dom.openTerminal.disabled = busy || deleting;
      dom.openTerminal.title = busy
        ? '等当前轮处理结束后可在终端继续该会话'
        : '切到开发模式并在终端里打开或续接当前会话';
    }
    if (dom.handoff) {
      const started = conversationHasOpenSession(state);
      dom.handoff.hidden = !started;
      dom.handoff.disabled = busy || deleting || runnableProviders().length < 2;
    }
    if (dom.snippetSelect) {
      dom.snippetSelect.disabled = deleting || !selectedProject
        || snippets.length === 0;
    }
    if (dom.manageSnippets) dom.manageSnippets.hidden = !onManageSnippets;
    if (dom.moreToggle) dom.moreToggle.disabled = deleting;
    if (deleting) closeComposerMore();
    if (dom.attachImage) dom.attachImage.disabled = unavailable || deleting;
    if (dom.newChat) {
      const showNewChat = Boolean(selectedProject && conversationHasOpenSession(state));
      dom.newChat.hidden = !showNewChat;
      dom.newChat.disabled = busy || !showNewChat;
    }
    if (dom.exportChat) {
      const exportable = state.messages.some(message => String(message.text || '').trim());
      dom.exportChat.hidden = !exportable;
      dom.exportChat.disabled = busy || !exportable;
    }
    renderAssistantBadge();
    if (dom.openFolder) dom.openFolder.disabled = !selectedProject;
    if (dom.refreshProject) dom.refreshProject.disabled = !selectedProject || contextLoading;
    dom.starters?.childNodes?.forEach?.(button => { button.disabled = unavailable || busy || deleting; });
    if (dom.composerHint) {
      dom.composerHint.textContent = !selectedProjectExists()
        ? '先选择一个项目'
        : listenerError
          ? listenerError
          : installedCliIds === null
            ? '正在检查本机 CLI'
            : !provider.runnable
              ? `${provider.label} 目前只支持历史查看，请选择另一个助手接手`
              : !providerReady(provider.id)
                ? `本机未安装 ${provider.label}，请选择已安装的助手`
                : !listenerReady
                  ? '正在连接对话服务'
                  : slashInspect().active
                    && !slashDismissed
                  ? '↑↓ 选择，Tab 补全，Enter 执行'
                  : deleting
                    ? '正在删除历史对话，暂时不能发送'
                    : promptState.tooLong
                      ? promptTooLongMessage(promptState.byteLength)
                      : busy
                        ? `${provider.label} 正在处理；Enter 加入待发送队列${queuedItems.length ? `（已排 ${queuedItems.length} 条）` : ''}`
                        : 'Enter 发送，Shift + Enter 换行';
    }
  }

  function renderState() {
    if (renderTimer !== null) {
      clearTimeout(renderTimer);
      renderTimer = null;
    }
    renderHeader();
    renderMessages();
    renderPlan();
    renderActivities();
    renderProjectContext();
    renderChangeReport();
    renderEmptyState();
    renderStarters();
    renderSearch();
    renderSnippets();
    renderSlashMenu();
    renderMentionMenu();
    renderHandoffNote();
    renderApproval();
    renderQueueBar();
    renderReviewNotes();
    renderModePicker();
    renderControls();
    syncElapsedTimer();
  }

  function scheduleRender() {
    if (renderTimer !== null) return;
    renderTimer = setTimeout(() => {
      renderTimer = null;
      renderState();
    }, 48);
  }

  function syncComposer() {
    if (dom.composer) {
      dom.composer.style.height = 'auto';
      dom.composer.style.height = `${Math.min(180, Math.max(52, dom.composer.scrollHeight))}px`;
    }
    renderSlashMenu();
    renderMentionMenu();
    renderControls();
  }

  function activeHistoryKey() {
    if (state.threadId && state.threadTool) {
      return conversationHistoryKey(state.threadTool, state.threadId);
    }
    if (state.sourceTool && state.sourceSessionId) {
      return conversationHistoryKey(state.sourceTool, state.sourceSessionId);
    }
    return '';
  }

  function renderHistoryFilter(sessions, onPick) {
    const bar = dom.historyFilter;
    if (!bar) return;
    const tools = conversationHistoryTools(sessions);
    // 只有一家的时候筛选没有意义，别占地方。
    const show = tools.length > 1;
    bar.hidden = !show;
    bar.replaceChildren();
    if (!show) return;
    [{ tool: '', label: '全部', count: sessions.length }, ...tools].forEach(entry => {
      const chip = element(document, 'button', 'conversation-history-chip');
      chip.type = 'button';
      chip.dataset.tool = entry.tool;
      chip.dataset.active = entry.tool === historyToolFilter ? 'true' : 'false';
      chip.append(
        element(document, 'span', '', entry.label),
        element(document, 'small', '', String(entry.count)),
      );
      chip.addEventListener('click', () => onPick(entry.tool));
      bar.appendChild(chip);
    });
  }

  function renderHistory(history, project) {
    if (!dom.historyList || !dom.historyState || selectedProject?.id !== project?.id) return;
    dom.historyList.replaceChildren();
    const all = flattenConversationHistory(history, { limit: 30 });
    if (historyToolFilter && !all.some(session => session.tool === historyToolFilter)) {
      historyToolFilter = '';
    }
    renderHistoryFilter(all, tool => {
      historyToolFilter = historyToolFilter === tool ? '' : tool;
      renderHistory(history, project);
    });
    const sessions = historyToolFilter
      ? all.filter(session => session.tool === historyToolFilter)
      : all;
    dom.historyState.textContent = all.length ? '' : '这个项目还没有历史对话';
    const activeKey = activeHistoryKey();
    sessions.forEach(session => {
      const row = element(document, 'div', 'conversation-history-row');
      row.dataset.sessionKey = session.key;
      row.classList.toggle('active', session.key === activeKey);
      const button = element(document, 'button', 'conversation-history-item');
      button.type = 'button';
      button.dataset.sessionId = session.id;
      button.dataset.tool = session.tool;
      button.classList.toggle('active', session.key === activeKey);
      const badge = element(document, 'span', 'conversation-history-tool', session.label);
      badge.dataset.tool = session.tool;
      const copy = element(document, 'span', 'conversation-history-copy');
      const alias = String(sessionTitles[session.key] || '').trim();
      const meta = element(document, 'span', 'conversation-history-meta', session.tool === 'agy'
        ? `${relativeTime(session.atMs)} · 仅含用户记录`
        : relativeTime(session.atMs));
      const budget = sessionBudgetBadge(session.budget);
      if (budget) {
        const chip = element(
          document,
          'span',
          `conversation-history-budget is-${budget.level}`,
          budget.text,
        );
        chip.title = budget.title;
        meta.append(chip);
      }
      copy.append(
        element(document, 'strong', '', alias || session.title),
        meta,
      );
      button.append(badge, copy);
      button.addEventListener('click', () => void openHistory(session));
      if (renamingKey === session.key) {
        const input = element(document, 'input', 'conversation-history-rename');
        input.type = 'text';
        input.value = alias || session.title;
        input.maxLength = 80;
        input.setAttribute('aria-label', '重命名这条会话');
        input.addEventListener('keydown', event => {
          if (event.key === 'Enter') {
            event.preventDefault();
            void renameHistory(session, input.value);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            renamingKey = '';
            renderHistory(history, project);
          }
        });
        input.addEventListener('blur', () => {
          if (renamingKey !== session.key) return;
          renamingKey = '';
          renderHistory(history, project);
        });
        row.append(input);
        dom.historyList.appendChild(row);
        input.focus?.();
        input.select?.();
        return;
      }
      const rename = element(document, 'button', 'conversation-history-rename-action', '改名');
      rename.type = 'button';
      rename.title = alias ? `重命名（现在是「${alias}」）` : '给这条会话起个名字';
      rename.setAttribute('aria-label', `重命名 ${alias || session.title}`);
      rename.addEventListener('click', () => {
        renamingKey = session.key;
        renderHistory(history, project);
      });
      const remove = element(document, 'button', 'conversation-history-delete', '×');
      remove.type = 'button';
      remove.title = `删除 ${session.label} 历史对话`;
      remove.setAttribute('aria-label', `删除 ${session.title}`);
      remove.addEventListener('click', () => void deleteHistory(session, row));
      row.append(button, rename, remove);
      dom.historyList.appendChild(row);
    });
  }

  async function refreshHistory(historyOverride = null) {
    const revision = ++historyRevision;
    const project = selectedProject;
    if (!dom.historyList || !dom.historyState) return;
    dom.historyList.replaceChildren();
    if (!project) {
      dom.historyState.textContent = '选择项目后显示历史对话';
      return;
    }
    dom.historyState.textContent = '正在读取最近对话';
    try {
      const history = historyOverride || await loadHistory(project.localPath);
      if (destroyed || revision !== historyRevision || selectedProject?.id !== project.id) return;
      renderHistory(history, project);
      if (resumeLatestOnHistory) {
        resumeLatestOnHistory = false;
        const latest = latestConversationSession(history);
        if (shouldAutoResumeLatestConversation({
          requested: true,
          running: isRunning(),
          hasOpenSession: conversationHasOpenSession(state),
          composerDraft: dom.composer?.value,
          session: latest,
        })) {
          void openHistory(latest, { auto: true });
        }
      }
    } catch (error) {
      if (revision !== historyRevision) return;
      dom.historyState.textContent = `历史对话读取失败：${error?.message || error}`;
    }
  }

  /**
   * 超窗会话的续接闸门。判据来自后端（`sessionBudgetBlocks`：体积越过窗口，且这家 CLI 的
   * 历史就是下一轮要发的上下文）。命中时**不给"仍然续接"**：这种会话按体积已经越窗，续接
   * 换来的只会是一次上下文超限报错，所以直接把它改成"新会话 + 交接摘要"。只提示不拦的那些
   * 家（claude/codex 的转录是只增日志、由 CLI 自己压缩）不走这条路。真要硬开旧会话，
   * 开发模式仍可自己敲命令。
   */
  async function confirmOversizedHistory(session) {
    if (typeof confirm !== 'function') return false;
    const badge = sessionBudgetBadge(session.budget);
    return Boolean(await confirm({
      title: '这条会话已经很大',
      message: `${badge?.title || '这条会话的体积已经超过登记窗口'}。\n\n改用新会话继续吗？新会话会带上这条旧会话的最近对话摘要，旧会话原样保留。`,
      confirmText: '新会话继续',
      danger: false,
    }));
  }

  async function openHistory(session, { auto = false } = {}) {
    if (!selectedProject || isRunning()) return;
    const rotating = sessionBudgetBlocks(session.budget);
    if (rotating) {
      if (auto) {
        // 自动打开撞上超窗会话时不硬开：换不换会话应该由用户决定。
        if (dom.historyState) {
          dom.historyState.textContent = '最近这条会话已经很大，没有自动打开；点它可以选择改用新会话继续';
        }
        return;
      }
      if (!await confirmOversizedHistory(session)) {
        if (dom.historyState) dom.historyState.textContent = '已取消打开这条会话';
        return;
      }
    }
    const revision = ++transcriptRevision;
    const project = selectedProject;
    if (dom.historyState) dom.historyState.textContent = '正在打开对话';
    try {
      const preview = await invoke('preview_conversation_transcript', {
        projectId: project.id,
        sourceTool: session.tool,
        id: session.id,
      });
      // 早退时不能把"正在打开对话"留在侧栏：下一次 history 渲染前它一直挂着。
      const dropPendingLabel = () => {
        if (dom.historyState) dom.historyState.textContent = '';
      };
      if (destroyed || revision !== transcriptRevision || selectedProject?.id !== project.id) {
        if (revision === transcriptRevision) dropPendingLabel();
        return;
      }
      if (isRunning()) {
        dropPendingLabel();
        return;
      }
      if (auto && (conversationHasOpenSession(state) || String(dom.composer?.value || '').trim())) {
        dropPendingLabel();
        return;
      }
      forceLatestOnNextMessageRender();
      const transcript = {
        projectId: project.id,
        providerId: session.tool,
        sourceTool: session.tool,
        messages: preview?.messages,
      };
      state = rotating
        ? rotateConversationTranscript({ ...transcript, sourceSessionId: session.id })
        : loadConversationTranscript({ ...transcript, threadId: session.id });
      persistSelection();
      if (dom.historyState) {
        dom.historyState.textContent = rotating
          ? '已切到新会话：下一条消息会带上这条旧会话的最近对话，旧会话保持不动'
          : (preview?.truncated ? '这条对话非常长，已展示最近一段内容（最多 500 条）' : '');
      }
      renderState();
      renderProjects();
      void refreshSlashCommands();
      void refreshModeOptions();
      await refreshHistory();
    } catch (error) {
      if (revision !== transcriptRevision) return;
      notify?.(`打开对话失败：${error?.message || error}`, 'error');
      if (dom.historyState) dom.historyState.textContent = '无法打开这条历史对话';
    }
  }

  async function renameHistory(session, title) {
    renamingKey = '';
    const next = String(title || '').trim();
    const current = String(sessionTitles[session.key] || '').trim();
    // 改回 CLI 自己的标题就是清掉别名。
    const value = next === session.title ? '' : next;
    if (value === current) {
      await refreshHistory();
      return;
    }
    try {
      sessionTitles = await invoke('set_conversation_session_title', {
        tool: session.tool,
        id: session.id,
        title: value,
      }) || {};
    } catch (error) {
      notify?.(`重命名失败：${error?.message || error}`, 'error');
    }
    await refreshHistory();
  }

  async function deleteHistory(session, row) {
    if (!selectedProject || isDeletingHistory() || row?.dataset.status === 'deleting') return;
    deletingHistory = { projectId: selectedProject.id, key: session.key };
    renderControls();
    const approved = await confirmConversationDeletion(
      confirm,
      notify,
      `确定删除这条 ${session.label} 历史对话吗？`,
      '确认功能不可用，未删除历史对话',
    );
    if (!approved || !selectedProject || selectedProject.id !== deletingHistory.projectId
      || row?.dataset.status === 'deleting') {
      deletingHistory = null;
      renderControls();
      return;
    }
    const project = selectedProject;
    row.dataset.status = 'deleting';
    row.querySelectorAll('button').forEach(button => { button.disabled = true; });
    try {
      await invoke('delete_conversation_project_session', {
        projectId: project.id,
        tool: session.tool,
        id: session.id,
      });
      invalidateHistory?.(project.localPath);
      const selectedKey = activeHistoryKey();
      if (selectedKey === session.key && isRunning()) deleteAfterRun.set(project.id, session.key);
      else if (selectedKey === session.key) resetChat();
      else await refreshHistory();
      notify?.('历史对话已删除', 'success');
    } catch (error) {
      row.dataset.status = 'failed';
      row.querySelectorAll('button').forEach(button => { button.disabled = false; });
      notify?.(`删除历史对话失败：${error?.message || error}`, 'error');
    } finally {
      deletingHistory = null;
      renderControls();
    }
  }

  async function refreshProjectContext({ force = false } = {}) {
    const revision = ++contextRevision;
    const project = selectedProject;
    projectContext = null;
    projectContextError = '';
    if (!project) {
      contextLoading = false;
      renderProjectContext();
      return;
    }
    contextLoading = true;
    renderProjectContext();
    renderControls();
    try {
      const result = force && onRefreshProject
        ? await onRefreshProject({ projectId: project.id })
        : await invoke('project_context', { path: project.localPath });
      if (destroyed || revision !== contextRevision || selectedProject?.id !== project.id) return;
      projectContext = result?.context || result;
      contextLoading = false;
      renderProjectContext();
      if (result?.history) await refreshHistory(result.history);
      renderControls();
    } catch (error) {
      if (revision !== contextRevision) return;
      contextLoading = false;
      projectContextError = `读取项目现场失败：${error?.message || error}`;
      renderProjectContext();
      renderControls();
    }
  }

  function stashActiveConversation() {
    const projectId = selectedProject?.id || '';
    if (!projectId) return;
    conversationStates.set(projectId, state);
    conversationDrafts.set(projectId, {
      text: String(dom.composer?.value || ''),
      attachments: pendingAttachments,
    });
  }

  // Only a project the user has already typed in owns a draft; the others keep
  // whatever is in the composer, exactly as a single-project switch used to.
  function restoreDraft(projectId) {
    if (!conversationDrafts.has(projectId)) return;
    const draft = conversationDrafts.get(projectId) || {};
    if (dom.composer) dom.composer.value = String(draft.text || '');
    pendingAttachments = Array.isArray(draft.attachments) ? draft.attachments : [];
    renderPendingAttachments();
  }

  function activateProject(next) {
    resetComposerComposition();
    if (dom.filePreview?.classList.contains('active')) closeFilePreview();
    stashActiveConversation();
    forceLatestOnNextMessageRender();
    historyToolFilter = '';
    selectedProject = next;
    transcriptRevision += 1;
    contextRevision += 1;
    projectContext = null;
    projectContextError = '';
    contextLoading = false;
    const restored = next ? conversationStates.get(next.id) : null;
    state = restored || createConversationState({
      projectId: next?.id || '',
      providerId: providerForNewChat(),
    });
    if (next) conversationStates.set(next.id, state);
    restoreDraft(next?.id || '');
    resumeLatestOnHistory = Boolean(next) && !conversationHasOpenSession(state);
  }

  function selectProject(projectId) {
    const next = selectConversationProject(projects, projectId);
    if (next?.id === selectedProject?.id) {
      dom.composer?.focus();
      return true;
    }
    activateProject(next);
    persistSelection();
    renderProjects();
    renderState();
    syncComposer();
    void refreshHistory();
    void refreshProjectContext();
    void refreshSlashCommands();
    void refreshModeOptions();
    dom.composer?.focus();
    return true;
  }

  // 一条对话属于哪家 CLI，是它的会话 ID、沙箱绑定和历史文件共同决定的。
  // 所以助手只在对话尚未开启时可选；开启之后要换人只能走交接（另开一条）。
  function openAssistantPicker({ title, hint, exclude = '', onPick }) {
    const overlay = dom.assistantOverlay;
    if (!overlay || !dom.assistantList) return;
    const options = runnableProviders().filter(provider => provider.id !== exclude);
    if (!options.length) {
      notify?.('本机没有其他可用的助手', 'info');
      return;
    }
    if (dom.assistantTitle) dom.assistantTitle.textContent = title;
    if (dom.assistantHint) dom.assistantHint.textContent = hint;
    dom.assistantList.replaceChildren();
    options.forEach(provider => {
      const row = element(document, 'button', 'conversation-assistant-item');
      row.type = 'button';
      row.dataset.tool = provider.id;
      const badge = element(document, 'span', 'conversation-history-tool', provider.label);
      badge.dataset.tool = provider.id;
      const copy = element(document, 'span', 'conversation-assistant-copy');
      copy.append(
        element(document, 'strong', '', provider.label),
        element(document, 'small', '', [providerModels[provider.id], providerEfforts[provider.id]]
          .filter(Boolean)
          .join(' · ') || '本机已安装'),
      );
      row.append(badge, copy);
      row.addEventListener('click', () => {
        closeAssistantPicker();
        onPick(provider.id);
      });
      dom.assistantList.appendChild(row);
    });
    overlay.classList.add('active');
    dom.assistantList.querySelector?.('button')?.focus?.();
  }

  function closeAssistantPicker() {
    dom.assistantOverlay?.classList.remove('active');
  }

  function startChatWith(providerId) {
    if (!selectedProject || isRunning()) return;
    changeReports.delete(selectedProject.id);
    resumeLatestOnHistory = false;
    transcriptRevision += 1;
    state = createConversationState({
      projectId: selectedProject.id,
      providerId: providerId || providerForNewChat(),
    });
    conversationStates.set(selectedProject.id, state);
    persistSelection();
    renderState();
    void refreshHistory();
    void refreshSlashCommands();
    void refreshModeOptions();
    dom.composer?.focus();
  }

  function newChat() {
    if (!selectedProject || isRunning()) return;
    openAssistantPicker({
      title: '新对话用哪个助手？',
      hint: '一条对话固定由一个助手负责；开始之后要换人得走交接，会另开一条。',
      onPick: startChatWith,
    });
    return;
  }

  /** 程序内部触发的重置：沿用当前助手，不打断用户弹窗。 */
  function resetChat() {
    if (!selectedProject || isRunning()) return;
    changeReports.delete(selectedProject.id);
    resumeLatestOnHistory = false;
    transcriptRevision += 1;
    state = createConversationState({
      projectId: selectedProject.id,
      providerId: providerForNewChat(),
    });
    conversationStates.set(selectedProject.id, state);
    persistSelection();
    renderState();
    void refreshHistory();
    dom.composer?.focus();
  }

  function selectProvider(providerId) {
    if (isRunning() || !providerReady(providerId)) return;
    const next = selectConversationProvider(state, providerId);
    if (next === state) return;
    state = next;
    persistSelection();
    renderState();
    void refreshHistory();
    void refreshSlashCommands();
    void refreshModeOptions();
    dom.composer?.focus();
  }

  function renderPendingAttachments() {
    const target = dom.attachments;
    if (!target) return;
    target.replaceChildren();
    target.hidden = pendingAttachments.length === 0;
    pendingAttachments.forEach(attachment => {
      const thumb = element(document, 'div', 'conversation-attachment-thumb');
      const image = element(document, 'img');
      image.src = attachment.dataUrl;
      image.alt = '待发送图片';
      image.title = '点击放大预览';
      image.addEventListener('click', () => openImagePreview(attachment.dataUrl));
      const remove = element(document, 'button', 'conversation-attachment-remove', '×');
      remove.type = 'button';
      remove.title = '移除这张图片';
      remove.setAttribute('aria-label', '移除这张图片');
      remove.addEventListener('click', () => {
        pendingAttachments = pendingAttachments.filter(item => item.id !== attachment.id);
        renderPendingAttachments();
        dom.composer?.focus();
      });
      thumb.append(image, remove);
      target.append(thumb);
    });
  }

  const IMAGE_PATH_PATTERN = /\.(?:png|jpe?g|gif|webp)$/i;

  const attachmentCount = () => pendingAttachments.length + attachmentLoadReservations;
  const attachmentCapacity = () => CONVERSATION_ATTACHMENT_LIMITS.maxCount - attachmentCount();

  const attachmentDropAllowed = () => Boolean(
    !destroyed
    && document.documentElement?.dataset?.appView !== 'developer'
    && selectedProjectExists()
    && !isRunning()
    && !dom.composer?.disabled,
  );

  function insertDroppedPaths(paths) {
    const composer = dom.composer;
    if (!attachmentDropAllowed() || !composer) return;
    const rawPaths = Array.isArray(paths) ? paths : [];
    const boundedPaths = rawPaths.slice(0, MAX_DROPPED_PATH_COUNT);
    let rejected = Math.max(0, rawPaths.length - boundedPaths.length);
    const imagePaths = [];
    const textPaths = [];
    let textPathBytes = 0;

    for (const path of boundedPaths) {
      if (typeof path !== 'string' || !path || DROPPED_PATH_CONTROL.test(path)
        || path.length > MAX_DROPPED_PATH_CHARS
        || utf8ByteLength(path) > MAX_DROPPED_PATH_BYTES) {
        rejected += 1;
        continue;
      }
      if (IMAGE_PATH_PATTERN.test(path)) {
        imagePaths.push(path);
        continue;
      }
      const encoded = JSON.stringify(path);
      const bytes = utf8ByteLength(encoded) + (textPaths.length ? 1 : 0);
      if (textPathBytes + bytes > MAX_DROPPED_PATH_BYTES) {
        rejected += 1;
        continue;
      }
      textPaths.push(encoded);
      textPathBytes += bytes;
    }

    if (textPaths.length) {
      const value = String(composer.value || '');
      const start = Number.isInteger(composer.selectionStart)
        ? Math.max(0, Math.min(value.length, composer.selectionStart)) : value.length;
      const end = Number.isInteger(composer.selectionEnd)
        ? Math.max(start, Math.min(value.length, composer.selectionEnd)) : start;
      const before = value.slice(0, start);
      const after = value.slice(end);
      const pathsText = textPaths.join(' ');
      const leadingSpace = before && !/\s$/.test(before) ? ' ' : '';
      const trailingSpace = after && !/^\s/.test(after) ? ' ' : (after ? '' : ' ');
      const insertion = `${leadingSpace}${pathsText}${trailingSpace}`;
      const nextValue = `${before}${insertion}${after}`;
      if (inspectConversationPrompt(nextValue).tooLong) {
        rejected += textPaths.length;
        notify?.('路径未插入：输入内容超过 64KB 上限', 'error');
      } else {
        composer.focus?.();
        if (typeof composer.setRangeText === 'function') {
          composer.setRangeText(insertion, start, end, 'end');
        } else {
          composer.value = nextValue;
          const caret = start + insertion.length;
          composer.setSelectionRange?.(caret, caret);
        }
        slashDismissed = false;
        mentionDismissed = false;
        syncComposer();
      }
    }

    if (rejected) {
      notify?.(`有 ${rejected} 个拖入项因控制字符或数量/长度限制未插入`, 'error');
    }
    if (imagePaths.length) void addAttachmentPaths(imagePaths);
  }

  // 图片路径读取与内容校验交给后端；普通文件和目录只作为带引号的路径文本插入。
  async function addAttachmentPaths(paths) {
    const candidates = (Array.isArray(paths) ? paths : [])
      .filter(path => typeof path === 'string' && IMAGE_PATH_PATTERN.test(path.trim()));
    if (!candidates.length) {
      if (Array.isArray(paths) && paths.length) notify?.('只支持 PNG、JPEG、GIF、WebP 图片', 'error');
      return;
    }
    const available = Math.max(0, attachmentCapacity());
    const accepted = candidates.slice(0, available);
    const skipped = candidates.length - accepted.length;
    if (skipped) {
      notify?.(`一条消息最多附带 ${CONVERSATION_ATTACHMENT_LIMITS.maxCount} 张图片，本次有 ${skipped} 张未读取`, 'error');
    }
    if (!accepted.length) return;
    const projectId = selectedProject?.id || '';
    for (const path of accepted) {
      if (attachmentCapacity() <= 0) {
        notify?.(`一条消息最多附带 ${CONVERSATION_ATTACHMENT_LIMITS.maxCount} 张图片`, 'error');
        break;
      }
      attachmentLoadReservations += 1;
      try {
        const media = await invoke('read_conversation_attachment_image', { path });
        // 逐张读取期间可能已经切了项目：图片属于发起拖放的项目，不能追加进
        // 新项目的输入框，随下一轮发出去。
        if (destroyed || selectedProject?.id !== projectId) return;
        const dataUrl = String(media?.dataUrl || '');
        if (!dataUrl.startsWith('data:image/')) continue;
        pendingAttachments = [...pendingAttachments, {
          id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          mime: String(media.mimeType || '').trim().toLowerCase(),
          dataUrl,
        }];
        renderPendingAttachments();
      } catch (error) {
        notify?.(`添加图片失败：${error?.message || error}`, 'error');
      } finally {
        attachmentLoadReservations -= 1;
      }
    }
    renderControls();
  }

  function addPastedImages(files) {
    const accepted = [];
    for (const file of files) {
      // 读取是异步的：预检要算上"已排队但还没落进待发送区"的那几张，
      // 否则连续两次粘贴会各自看到旧长度，合计超过上限。
      const checked = inspectPastedImage(file, attachmentCount());
      if (!checked.ok) {
        notify?.(checked.reason, 'error');
        continue;
      }
      accepted.push(file);
      attachmentLoadReservations += 1;
    }
    accepted.forEach(file => {
      const projectId = selectedProject?.id || '';
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        attachmentLoadReservations -= 1;
      };
      const reader = new FileReader();
      reader.onload = () => {
        release();
        if (selectedProject?.id !== projectId) return;
        const dataUrl = String(reader.result || '');
        if (!dataUrl.startsWith('data:image/')) return;
        pendingAttachments = [...pendingAttachments, {
          id: `paste-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          mime: String(file.type || '').trim().toLowerCase(),
          dataUrl,
        }];
        renderPendingAttachments();
        renderControls();
      };
      reader.onerror = release;
      reader.readAsDataURL(file);
    });
  }

  function openCreateProject() {
    if (!dom.createOverlay) return;
    createFolderValue = '';
    if (dom.createFolderPath) dom.createFolderPath.textContent = '未选择';
    if (dom.createName) dom.createName.value = '';
    if (dom.createGroup) dom.createGroup.value = '';
    if (dom.createGroupList) {
      dom.createGroupList.replaceChildren();
      const names = Array.from(new Set(
        projects.map(project => String(project.group || '').trim()).filter(Boolean),
      )).sort((left, right) => left.localeCompare(right, 'zh-CN'));
      names.forEach(name => {
        const option = element(document, 'option');
        option.value = name;
        dom.createGroupList.appendChild(option);
      });
    }
    dom.createOverlay.classList.add('active');
    dom.createFolder?.focus();
  }

  function closeCreateProject() {
    dom.createOverlay?.classList.remove('active');
  }

  async function chooseCreateFolder() {
    try {
      const folder = String(await invoke('open_folder_dialog') || '').trim();
      if (!folder) return;
      createFolderValue = folder;
      if (dom.createFolderPath) dom.createFolderPath.textContent = folder;
      if (dom.createName && !dom.createName.value.trim()) {
        const parts = folder.split(/[\\/]/).filter(Boolean);
        dom.createName.value = parts[parts.length - 1] || '';
      }
    } catch (error) {
      notify?.(`选择文件夹失败：${error?.message || error}`, 'error');
    }
  }

  async function saveCreatedProject() {
    if (!createFolderValue) {
      notify?.('请先选择项目文件夹', 'error');
      return;
    }
    if (dom.createSave) dom.createSave.disabled = true;
    try {
      const parts = createFolderValue.split(/[\\/]/).filter(Boolean);
      const created = await invoke('add_project', {
        name: (dom.createName?.value || '').trim() || parts[parts.length - 1] || '本地项目',
        localPath: createFolderValue,
        remoteUrl: '',
        description: '',
        machine: 'local',
        serverId: '',
        group: (dom.createGroup?.value || '').trim(),
      });
      closeCreateProject();
      notify?.('项目已添加', 'success');
      await onReloadProjects?.();
      if (created?.id) selectProject(created.id);
      dom.composer?.focus();
    } catch (error) {
      notify?.(`添加项目失败：${error?.message || error}`, 'error');
    } finally {
      if (dom.createSave) dom.createSave.disabled = false;
    }
  }

  async function dispatchProjectTurn(project, {
    prompt,
    attachments = [],
    mode = '',
    allowWrite = false,
    model = '',
    effort = '',
    clearActiveComposer = false,
  } = {}) {
    if (!project || destroyed || !listenerReady) return false;
    const baseState = stateForProject(project.id);
    if (!baseState || conversationRunning(baseState) || projectIsRunning(project.id)) return false;
    const runContext = conversationRunContext(baseState);
    if (!providerReady(runContext.providerId)) return false;
    if (remotePending.has(project.id)) {
      notify?.('手机刚在这个项目发起了一轮，稍等片刻', 'info');
      return false;
    }
    if (activeRuns.size + remotePreparingRuns.size >= MAX_PARALLEL_CONVERSATION_RUNS) {
      notify?.(`最多同时处理 ${MAX_PARALLEL_CONVERSATION_RUNS} 个项目，请先等其中一个完成`, 'info');
      return false;
    }
    const active = isActiveProject(project.id);
    if (active) {
      resumeLatestOnHistory = false;
      transcriptRevision += 1;
    }
    const runId = newRunId();
    const runEntry = {
      runId,
      projectId: project.id,
      providerId: runContext.providerId,
      project: { ...project },
      startedAt: Date.now(),
    };
    if (allowWrite) {
      // 本轮到底改了什么以磁盘为准，所以先拍一张 Git 现状作基线。
      runEntry.baseline = invoke('project_context', { path: project.localPath })
        .then(result => normalizeProjectChanges(result?.context || result))
        .catch(() => null);
      changeReports.delete(project.id);
    }
    activeRuns.set(runId, runEntry);
    const sentAttachments = Array.isArray(attachments) ? attachments : [];
    const nextState = startConversationTurn(baseState, {
      runId,
      projectId: project.id,
      providerId: runContext.providerId,
      prompt,
      attachments: sentAttachments.map(item => ({
        kind: 'image',
        id: item.id,
        mime: item.mime,
        dataUrl: item.dataUrl,
      })),
    });
    commitState(project.id, nextState);
    if (clearActiveComposer && active) {
      dom.composer.value = '';
      pendingAttachments = [];
      projectReviewNotes.delete(project.id);
      conversationDrafts.delete(project.id);
      renderPendingAttachments();
      renderReviewNotes();
      syncComposer();
    }
    if (active) renderState();
    renderProjects();
    try {
      await runController.start({
        projectId: project.id,
        providerId: runContext.providerId,
        runId,
        threadId: runContext.threadId,
        prompt,
        mode,
        handoffProviderId: runContext.handoffProviderId,
        handoffSessionId: runContext.handoffSessionId,
        model,
        effort,
        attachments: sentAttachments.map(item => ({
          id: item.id,
          mime: item.mime,
          dataBase64: dataUrlBase64(item.dataUrl),
        })),
      });
      const current = stateForProject(project.id);
      if (current?.runId === runId && current.status === 'starting') {
        if (commitState(project.id, { ...current, status: 'running' })) renderState();
      }
      return true;
    } catch (error) {
      // await 期间用户可能已切到别的项目：错误必须还给发起这轮的项目，
      // 应用到当前闭包 state 会把失败静默吞掉，让那个项目永远停在"连接中"。
      const envelope = {
        runId,
        providerId: runContext.providerId,
        kind: 'error',
        data: { message: error?.message || String(error) },
      };
      const owned = stateForProject(runEntry.projectId);
      if (owned && owned.runId === runId) handleEvent(envelope);
      else {
        activeRuns.delete(runId);
        runController.clear(runId);
      }
      renderState();
      renderProjects();
      return false;
    }
  }

  async function dispatchNextFollowUp(projectId) {
    const project = projects.find(item => item.id === projectId);
    if (!project || projectIsRunning(projectId) || deletingHistory?.projectId === projectId) return false;
    if (activeRuns.size + remotePreparingRuns.size >= MAX_PARALLEL_CONVERSATION_RUNS) return false;
    const baseState = stateForProject(projectId);
    const providerId = conversationRunContext(baseState || {}).providerId;
    const active = isActiveProject(projectId);
    let resolvedMode = active ? currentMode() : '';
    let resolvedWrites = active ? currentModeWrites() : false;
    if (!active && providerId) {
      const listed = await invoke('conversation_mode_list', { providerId }).catch(() => []);
      const entries = Array.isArray(listed) ? listed : [];
      const stored = String(providerModes[providerId] || '').trim();
      resolvedMode = entries.some(entry => entry.id === stored) ? stored : '';
      const modeEntry = entries.find(entry => entry.id === resolvedMode) || entries[0] || null;
      resolvedWrites = Boolean(modeEntry?.writes);
    }
    const item = shiftProjectFollowUp(followUpQueues, projectId);
    if (!item) return false;
    const composed = composePromptWithReviewNotes(item.text, item.reviewNotes);
    const finalPrompt = composed || (item.attachments?.length ? '请查看我粘贴的图片，结合图片回答。' : '');
    if (!finalPrompt) {
      if (isActiveProject(projectId)) renderQueueBar();
      renderProjects();
      return false;
    }
    const started = await dispatchProjectTurn(project, {
      prompt: finalPrompt,
      attachments: item.attachments || [],
      mode: resolvedMode,
      allowWrite: resolvedWrites,
      model: modelFor(providerId),
      effort: effortFor(providerId),
    });
    if (!started) {
      const existing = projectFollowUps(followUpQueues, projectId);
      followUpQueues.set(projectId, [item, ...existing]);
    }
    if (isActiveProject(projectId)) {
      renderQueueBar();
      renderControls();
    }
    renderProjects();
    return started;
  }

  async function send() {
    const project = selectedProject;
    const provider = currentProvider();
    // 菜单被 Escape 收起就是"这次按字面发送"；仍然按斜杠解析会违背提示语。
    const planned = slashDismissed
      ? { type: 'prompt', prompt: String(dom.composer?.value || '').trim() }
      : slashPlan(dom.composer?.value, slashIndex);
    if (planned.type !== 'prompt') {
      if (isRunning()) {
        notify?.('当前对话正在处理中，请等这一轮结束后再执行斜杠指令', 'info');
        return;
      }
      applySlashPlan(planned);
      return;
    }
    const reviewNotes = currentReviewNotes();
    const composedText = composePromptWithReviewNotes(planned.prompt, reviewNotes);
    const promptState = inspectConversationPrompt(composedText);
    const prompt = promptState.prompt
      || (pendingAttachments.length ? '请查看我粘贴的图片，结合图片回答。' : '');
    if (!project || !selectedProjectExists() || !prompt || isDeletingHistory() || !providerReady(provider.id) || !listenerReady) return;
    if (promptState.tooLong) {
      syncComposer();
      dom.composer?.focus();
      notify?.(promptTooLongMessage(promptState.byteLength), 'error');
      return;
    }
    if (isRunning()) {
      const queued = enqueueProjectFollowUp(followUpQueues, project.id, {
        text: String(planned.prompt || '').trim(),
        attachments: pendingAttachments,
        reviewNotes,
      });
      if (!queued.ok) {
        if (queued.reason === 'limit') notify?.(`待发送队列最多保留 ${MAX_QUEUED_FOLLOW_UPS} 条消息`, 'info');
        return;
      }
      dom.composer.value = '';
      pendingAttachments = [];
      projectReviewNotes.delete(project.id);
      conversationDrafts.delete(project.id);
      renderPendingAttachments();
      renderReviewNotes();
      renderQueueBar();
      renderProjects();
      syncComposer();
      return;
    }
    await dispatchProjectTurn(project, {
      prompt,
      attachments: pendingAttachments,
      mode: currentMode(),
      allowWrite: currentModeWrites(),
      model: currentModel(),
      effort: currentEffort(),
      clearActiveComposer: true,
    });
  }

  async function cancelAcceptedRun(runId, projectId) {
    try {
      await runController.cancel(runId);
    } catch (error) {
      const current = stateForProject(projectId);
      if (!current || current.runId !== runId || !conversationRunning(current)) return;
      clearStoppingWatchdog(runId);
      const active = commitState(projectId, {
        ...current,
        status: 'running',
        notice: `停止请求失败：${error?.message || error}。仍在处理中，可重试。`,
      });
      if (active) renderState();
      else renderProjects();
    }
  }

  /** 停止某个项目的一轮：桌面停止按钮和手机的停止请求共用，后台项目也能停。 */
  async function stopConversationRun(projectId, runId) {
    const current = stateForProject(projectId);
    if (!runId || !current || current.runId !== runId
      || !['starting', 'running'].includes(current.status)) return;
    const awaitingStart = current.status === 'starting';
    const active = commitState(projectId, { ...current, status: 'stopping' });
    armStoppingWatchdog(runId, projectId);
    if (active) renderState();
    else renderProjects();
    if (awaitingStart) await runController.cancel(runId, { backendReady: false });
    else await cancelAcceptedRun(runId, projectId);
  }

  async function stop() {
    await stopConversationRun(state.projectId || selectedProject?.id || '', state.runId);
  }

  // ===== 手机远程 =====
  // 手机只是第二块屏：它发来的一轮和桌面输入框走同一条路（同一项目一轮、并发上限、
  // 记忆附加、续接复核），这里只多做一件事——替手机把这个项目的会话状态准备好。
  // 运行 ID 由手机生成，事件因此能直接对上号；被拒绝的原因经后端发回手机。
  function rejectRemote(runId, providerId, message) {
    invoke('remote_conversation_reject', { runId, providerId, message }).catch(() => {});
  }

  function cancelPreparingRemote(preparation) {
    if (preparation.cancelled) return;
    preparation.cancelled = true;
    if (remotePending.get(preparation.projectId) === preparation) remotePending.delete(preparation.projectId);
    invoke('remote_conversation_cancel_pending', {
      runId: preparation.runId, providerId: preparation.providerId,
    }).catch(() => rejectRemote(preparation.runId, preparation.providerId, '已停止准备，但取消状态同步失败'));
  }

  function remoteProjectBusy(projectId) {
    return projectIsRunning(projectId)
      || conversationRunning(stateForProject(projectId) || {})
      || (deletingHistory?.projectId === projectId);
  }

  async function remoteSend(command) {
    const runId = String(command?.runId || '');
    const providerId = String(command?.providerId || '');
    const projectId = String(command?.projectId || '');
    const threadId = String(command?.threadId || '');
    const prompt = String(command?.prompt || '').trim();
    const mode = String(command?.mode || '');
    let preparation = null;
    const fail = message => {
      if (preparation?.cancelled) return false;
      rejectRemote(runId, providerId, message);
      return false;
    };
    if (!runId || !prompt || activeRuns.has(runId) || settledRuns.has(runId) || remotePreparingRuns.has(runId)) return fail('这次请求无效或重复');
    if (destroyed || !listenerReady) return fail('电脑端的对话服务还没准备好');
    const project = projects.find(item => item.id === projectId);
    if (!project) return fail('电脑上找不到这个项目');
    const provider = conversationProvider(providerId);
    if (!providerReady(providerId)) return fail(`电脑上的 ${provider.label} 当前不可用`);
    const busyMessage = '这个项目正在处理另一轮对话，等它结束再发';
    if (remotePending.has(projectId)) return fail('这个项目上一条手机请求还在准备，稍等再发');
    if (remoteProjectBusy(projectId)) return fail(busyMessage);
    if (activeRuns.size + remotePreparingRuns.size >= MAX_PARALLEL_CONVERSATION_RUNS) {
      return fail(`电脑上最多同时处理 ${MAX_PARALLEL_CONVERSATION_RUNS} 个项目，请先等其中一个完成`);
    }
    preparation = { runId, providerId, projectId, cancelled: false };
    remotePending.set(projectId, preparation);
    remotePreparingRuns.set(runId, preparation);
    try {
      const listed = await invoke('conversation_mode_list', { providerId }).catch(() => []);
      if (preparation.cancelled) return false;
      const entries = Array.isArray(listed) ? listed : [];
      if (mode && !entries.some(entry => entry.id === mode)) return fail('这个权限档位在电脑上不可用');
      const modeEntry = entries.find(entry => entry.id === mode) || entries[0] || null;
      let base;
      if (threadId) {
        // 手机上的列表比桌面侧栏长（后端最多给 80 条），这里按同样的范围核对。
        const session = flattenConversationHistory(await loadHistory(project.localPath), { limit: 80 })
          .find(item => item.tool === providerId && item.id === threadId);
        if (preparation.cancelled) return false;
        if (!session) return fail('电脑上找不到这条历史对话');
        if (sessionBudgetBlocks(session.budget)) {
          return fail('这条会话已经超出上下文窗口，续接只会报错；请在电脑上打开它改用新会话继续');
        }
        const current = stateForProject(projectId);
        if (current?.threadId === threadId && current.threadTool === providerId && !current.handoffPending) {
          base = current;
        } else {
          const preview = await invoke('preview_conversation_transcript', {
            projectId,
            sourceTool: providerId,
            id: threadId,
          });
          if (preparation.cancelled) return false;
          base = loadConversationTranscript({
            projectId,
            providerId,
            sourceTool: providerId,
            threadId,
            messages: preview?.messages,
          });
        }
      } else {
        base = createConversationState({ projectId, providerId });
      }
      // 上面的 await 期间桌面可能已经动过这个项目，落地前再核一遍。
      if (destroyed || preparation.cancelled) return false;
      if (!projects.some(item => item.id === projectId)) return fail('这个项目刚在电脑上被删除');
      if (remoteProjectBusy(projectId)) return fail(busyMessage);
      if (activeRuns.size >= MAX_PARALLEL_CONVERSATION_RUNS) {
        return fail(`电脑上最多同时处理 ${MAX_PARALLEL_CONVERSATION_RUNS} 个项目，请先等其中一个完成`);
      }
      const runContext = conversationRunContext(base);
      const runEntry = {
        runId,
        projectId,
        providerId: runContext.providerId,
        project: { ...project },
        startedAt: Date.now(),
        remote: true,
      };
      if (modeEntry?.writes) {
        runEntry.baseline = invoke('project_context', { path: project.localPath })
          .then(result => normalizeProjectChanges(result?.context || result))
          .catch(() => null);
        changeReports.delete(projectId);
      }
      activeRuns.set(runId, runEntry);
      remotePreparingRuns.delete(runId);
      const active = isActiveProject(projectId);
      if (active) {
        transcriptRevision += 1;
        resumeLatestOnHistory = false;
        forceLatestOnNextMessageRender();
      }
      commitState(projectId, startConversationTurn(base, {
        runId,
        projectId,
        providerId: runContext.providerId,
        prompt,
      }));
      if (remotePending.get(projectId) === preparation) remotePending.delete(projectId);
      if (active) {
        renderState();
        void refreshModeOptions();
        void refreshSlashCommands();
      }
      renderProjects();
      notify?.(`手机发起：${project.name} · ${provider.label}`, 'info');
      try {
        await runController.start({
          projectId,
          providerId: runContext.providerId,
          runId,
          threadId: runContext.threadId,
          prompt,
          mode,
          handoffProviderId: runContext.handoffProviderId,
          handoffSessionId: runContext.handoffSessionId,
          model: modelFor(runContext.providerId),
          effort: effortFor(runContext.providerId),
          attachments: [],
        });
        const current = stateForProject(projectId);
        if (current?.runId === runId && current.status === 'starting') {
          if (commitState(projectId, { ...current, status: 'running' })) renderState();
        }
      } catch (error) {
        const message = error?.message || String(error);
        rejectRemote(runId, runContext.providerId, message);
        const owned = stateForProject(projectId);
        if (owned && owned.runId === runId) {
          handleEvent({ runId, providerId: runContext.providerId, kind: 'error', data: { message } });
        } else {
          activeRuns.delete(runId);
          runController.clear(runId);
        }
        renderState();
        renderProjects();
      }
      return true;
    } catch (error) {
      return fail(`电脑端准备这一轮时出错：${error?.message || error}`);
    } finally {
      if (remotePending.get(projectId) === preparation) remotePending.delete(projectId);
      if (remotePreparingRuns.get(runId) === preparation) remotePreparingRuns.delete(runId);
    }
  }

  function handleRemoteCommand(command) {
    if (!command || typeof command !== 'object') return;
    if (command.type === 'send') {
      void remoteSend(command);
      return;
    }
    if (command.type === 'cancel') {
      const runId = String(command.runId || '');
      const entry = activeRuns.get(runId);
      if (entry) void stopConversationRun(entry.projectId, runId);
      else {
        const preparation = remotePreparingRuns.get(runId);
        if (preparation) cancelPreparingRemote(preparation);
      }
    }
  }

  function elapsedLabel(startedAt) {
    const seconds = Math.max(0, Math.round((Date.now() - Number(startedAt || 0)) / 1000));
    if (seconds < 60) return `${seconds} 秒`;
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分`;
  }

  const windowFocused = () => {
    if (document?.hidden) return false;
    return typeof document?.hasFocus === 'function' ? document.hasFocus() : true;
  };

  // The transcript update is only a reply the user can see while the
  // conversation workspace itself is on screen.
  const conversationVisible = () => {
    const view = document?.documentElement?.dataset?.appView;
    return view === undefined || view === 'conversation';
  };

  // A turn can finish while the user reads another project or another app, so
  // the result has to reach them without stealing the view they are using.
  function announceFinishedRun(entry, finalState) {
    const provider = conversationProvider(finalState.runProviderId || finalState.providerId);
    const projectName = entry.project?.name || '项目';
    const elapsed = lastRunSummary.get(entry.projectId)?.elapsed || elapsedLabel(entry.startedAt);
    const outcome = finalState.status === 'completed'
      ? '已完成'
      : finalState.status === 'cancelled' ? '已停止' : '处理失败';
    const active = isActiveProject(entry.projectId);
    if (!active) {
      notify?.(
        `${projectName} · ${provider.label}${outcome}（用时 ${elapsed}）`,
        finalState.status === 'failed' ? 'error' : 'info',
      );
    }
    if (finalState.status === 'cancelled') return;
    if (active && windowFocused() && conversationVisible()) return;
    invoke('notify', {
      title: `${projectName} · ${provider.label}${outcome}`,
      body: finalState.status === 'failed'
        ? finalState.error || '这一轮没有正常结束，回到 Roster 查看原因'
        : `用时 ${elapsed}，回到 Roster 查看回复`,
    }).catch(() => {});
  }

  async function buildChangeReport(entry) {
    let after = null;
    try {
      const before = await entry.baseline;
      if (!before) return;
      const result = await invoke('project_context', { path: entry.project.localPath });
      after = normalizeProjectChanges(result?.context || result);
      if (destroyed || !after) return;
      const report = diffProjectChanges(before, after);
      if (!report.files.length && !report.partial) changeReports.delete(entry.projectId);
      else changeReports.set(entry.projectId, report);
    } catch (_) {
      return;
    }
    if (isActiveProject(entry.projectId)) renderChangeReport();
  }

  function rememberSettledRun(entry) {
    settledRuns.set(entry.runId, entry);
    while (settledRuns.size > 8) settledRuns.delete(settledRuns.keys().next().value);
  }

  function finishRun(entry, finalState) {
    lastRunSummary.set(entry.projectId, {
      status: finalState.status,
      elapsed: elapsedLabel(entry.startedAt),
    });
    clearStoppingWatchdog(entry.runId);
    runController.clear(entry.runId);
    activeRuns.delete(entry.runId);
    rememberSettledRun(entry);
    if (entry.project?.localPath) invalidateHistory?.(entry.project.localPath);
    if (entry.baseline) void buildChangeReport(entry);
    const latest = projects.find(project => project.id === entry.projectId) || null;
    if (!isActiveProject(entry.projectId)) {
      if (deleteAfterRun.delete(entry.projectId)) {
        conversationStates.set(entry.projectId, createConversationState({
          projectId: entry.projectId,
          providerId: finalState.providerId,
        }));
      }
      renderProjects();
      announceFinishedRun(entry, finalState);
      return;
    }
    renderRunStatus();
    if (latest) {
      selectedProject = latest;
      persistSelection();
      renderProjects();
      setTimeout(() => {
        void refreshHistory();
        void refreshProjectContext();
      }, 450);
    } else {
      notify?.('当前项目已被删除；本轮对话保留在屏幕上，无法再刷新项目数据', 'info');
      renderState();
      renderProjects();
    }
    if (deleteAfterRun.delete(entry.projectId)) resetChat();
    announceFinishedRun(entry, finalState);
  }

  function handleEvent(envelope) {
    if (!envelope?.runId) return;
    // A settled run still accepts its own late cancellation, which the reducer
    // lets win over a completion that raced it.
    const entry = activeRuns.get(envelope.runId)
      || (['cancelled','memory_saved'].includes(envelope.kind) ? settledRuns.get(envelope.runId) : null);
    if (!entry) return;
    if (envelope.kind==='memory_saved') {
      if(envelope.providerId===entry.providerId&&envelope.data?.projectId===entry.projectId)onMemorySaved?.(entry.projectId,envelope.data);
      return;
    }
    const previousState = stateForProject(entry.projectId);
    if (!previousState || previousState.runId !== envelope.runId) return;
    if (envelope.kind === 'memory') {
      if (envelope.providerId === previousState.providerId && envelope.data?.projectId === entry.projectId) {
        onMemoryRead?.(entry.projectId, envelope.data.receipt);
      }
      return;
    }
    const wasRunning = conversationRunning(previousState);
    const nextState = applyConversationChatEvent(previousState, envelope);
    const stillRunning = conversationRunning(nextState);
    const active = commitState(entry.projectId, nextState);
    if (active) {
      const renderMode = conversationEventRenderMode(previousState, nextState, envelope);
      if (renderMode === 'deferred' && stillRunning) scheduleRender();
      else if (renderMode === 'immediate') renderState();
    }
    if (wasRunning && !stillRunning) {
      finishRun(entry, nextState);
      const forceSendAfterStop = sendQueuedOnStop.delete(entry.projectId) && envelope.kind === 'cancelled';
      if ((forceSendAfterStop || shouldAutoDispatchFollowUp(envelope.kind, nextState))
        && !deleteAfterRun.has(entry.projectId)
        && projectFollowUps(followUpQueues, entry.projectId).length > 0) {
        queueMicrotask(() => {
          if (!destroyed) void dispatchNextFollowUp(entry.projectId);
        });
      } else if (active) {
        renderQueueBar();
        renderControls();
      }
    }
    // 后台项目的审批只改它自己那份状态，上面的分支不会重画列表；
    // 不在这里补一次，侧栏就永远不会亮起"等你批准"。
    if (!active && Boolean(previousState.approval) !== Boolean(nextState.approval)) {
      renderProjects();
    }
    if (envelope.kind === 'approval' && !previousState.approval && nextState.approval) {
      announceApproval(entry, nextState.approval);
    }
  }

  /**
   * 审批把整轮挡住了，用户不点就一直停着。所以它比"跑完了"更需要被看见：
   * 不在当前项目就提示，窗口不在前台就发桌面通知。
   */
  function announceApproval(entry, approval) {
    const projectName = entry.project?.name || '项目';
    const provider = conversationProvider(entry.providerId);
    const active = isActiveProject(entry.projectId);
    if (!active) {
      notify?.(`${projectName} · ${provider.label} 需要你批准才能继续`, 'warn');
    }
    if (active && windowFocused() && conversationVisible()) return;
    invoke('notify', {
      title: `${projectName} · 需要你批准`,
      body: approval.reason || '助手请求执行一个超出当前权限的操作',
    }).catch(() => {});
  }

  async function openProjectFolder() {
    if (!selectedProject) return;
    try {
      if (onOpenFolder) await onOpenFolder({ projectId: selectedProject.id });
      else await invoke('open_folder', { path: selectedProject.localPath });
    } catch (error) {
      notify?.(`打开项目文件夹失败：${error?.message || error}`, 'error');
    }
  }

  const messageScroller = dom.stream?.parentElement;
  let scrollTick = false;
  messageScroller?.addEventListener?.('scroll', () => {
    if (scrollTick) return;
    scrollTick = true;
    requestAnimationFrame(() => {
      scrollTick = false;
      const distance = messageScroller.scrollHeight
        - messageScroller.scrollTop
        - messageScroller.clientHeight;
      if (distance > 120) cancelMessageFollow();
      updateScrollAffordance();
    });
  });
  ['wheel', 'touchstart', 'pointerdown'].forEach(eventName => {
    messageScroller?.addEventListener?.(eventName, cancelMessageFollow, { passive: true });
  });
  dom.scrollBottom?.addEventListener('click', () => scrollToLatest());

  // 只在对话工作台生效，且避开系统菜单已占用的组合键。
  const onWorkspaceKeydown = event => {
    if (event.isComposing || event.keyCode === 229
      || (event.target === dom.composer && composerComposing)) return;
    if (event.key === 'Escape' && dom.moreMenu && !dom.moreMenu.hidden) {
      event.preventDefault();
      closeComposerMore(true);
      return;
    }
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    if (document.documentElement?.dataset?.appView === 'developer') return;
    if (document.querySelector?.('.modal-mask.active')) return;
    const key = String(event.key || '').toLowerCase();
    if (key === 'f' && !event.shiftKey) {
      event.preventDefault();
      toggleSearch(true);
      return;
    }
    if (key === 'k' && !event.shiftKey) {
      event.preventDefault();
      dom.projectSearch?.focus?.();
      dom.projectSearch?.select?.();
      return;
    }
    if (key === 'n' && event.shiftKey) {
      event.preventDefault();
      if (selectedProject && !isRunning()) newChat();
    }
  };
  document.addEventListener?.('keydown', onWorkspaceKeydown);

  dom.projectSearch?.addEventListener('input', renderProjects);
  dom.searchInput?.addEventListener('input', () => {
    searchIndex = 0;
    renderSearch({ reveal: true });
  });
  dom.searchInput?.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      toggleSearch(false);
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    stepSearch(event.shiftKey ? -1 : 1);
  });
  dom.searchPrev?.addEventListener('click', () => stepSearch(-1));
  dom.searchNext?.addEventListener('click', () => stepSearch(1));
  dom.searchClose?.addEventListener('click', () => toggleSearch(false));
  dom.newChat?.addEventListener('click', newChat);
  dom.exportChat?.addEventListener('click', async () => {
    if (dom.exportChat.disabled) return;
    const content = conversationMarkdown({
      projectName: selectedProject?.name || '',
      messages: state.messages,
    });
    try {
      const saved = await invoke('export_conversation_markdown', {
        suggestedName: `${selectedProject?.name || '对话记录'}.md`,
        content,
      });
      notify?.(`已导出到 ${saved}`, 'success');
    } catch (error) {
      const reason = error?.message || String(error);
      if (!/未选择保存位置/.test(reason)) notify?.(`导出失败：${reason}`, 'error');
    }
  });
  dom.assistantBadge?.addEventListener('click', () => {
    if (dom.assistantBadge.disabled) return;
    openAssistantPicker({
      title: '这条对话用哪个助手？',
      hint: '还没开始的对话可以随便换；发出第一条消息之后就定下来了。',
      onPick: startChatWith,
    });
  });
  dom.openTerminal?.addEventListener('click', () => {
    if (dom.openTerminal.disabled || !selectedProject || !onOpenInTerminal) return;
    const context = conversationRunContext(state);
    void onOpenInTerminal({
      projectId: selectedProject.id,
      providerId: context.providerId || currentProvider().id,
      threadId: context.threadId || '',
    });
  });
  dom.handoff?.addEventListener('click', () => {
    if (dom.handoff.disabled) return;
    const source = currentProvider();
    openAssistantPicker({
      title: '让谁接手这段对话？',
      hint: `会在目标助手那边新开一条对话，带上最近 24 条正文；${source.label} 的会话保持不动。`,
      exclude: source.id,
      onPick: selectProvider,
    });
  });
  dom.assistantClose?.addEventListener('click', closeAssistantPicker);
  dom.assistantCancel?.addEventListener('click', closeAssistantPicker);
  dom.assistantOverlay?.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeAssistantPicker();
  });
  dom.tuningToggle?.addEventListener('click', () => {
    if (dom.tuningToggle.disabled) return;
    tuningOpen = !tuningOpen;
    tuningSection = '';
    renderTuning();
  });
  // 点面板以外的地方就收起，避免它一直悬在输入框上。
  const onDocumentClickForTuning = event => {
    if (!dom.composerMore?.contains?.(event?.target)) closeComposerMore();
    if (!tuningOpen) return;
    const target = event?.target;
    if (target && (dom.tuningPanel?.contains?.(target) || dom.tuningToggle?.contains?.(target))) return;
    closeTuning();
    renderTuning();
  };
  document.addEventListener?.('click', onDocumentClickForTuning);
  function closeComposerMore(restoreFocus = false) {
    if (dom.moreMenu) dom.moreMenu.hidden = true;
    dom.moreToggle?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) dom.moreToggle?.focus();
  }
  dom.moreToggle?.addEventListener('click', () => {
    if (dom.moreToggle.disabled || !dom.moreMenu) return;
    const open = dom.moreMenu.hidden;
    dom.moreMenu.hidden = !open;
    dom.moreToggle.setAttribute('aria-expanded', String(open));
    if (open) dom.moreMenu.querySelector('button:not([disabled]):not([hidden])')?.focus();
  });
  dom.composerMore?.addEventListener('focusout', event => {
    if (!dom.composerMore.contains(event.relatedTarget)) closeComposerMore();
  });
  dom.manageSnippets?.addEventListener('click', () => {
    closeComposerMore();
    onManageSnippets?.();
  });
  dom.snippetSelect?.addEventListener('change', () => {
    if (dom.snippetSelect.value === MANAGE_SNIPPETS_VALUE) {
      dom.snippetSelect.value = '';
      onManageSnippets?.();
      return;
    }
    const snippet = snippets.find(item => String(item.id || '') === dom.snippetSelect.value);
    dom.snippetSelect.value = '';
    if (!snippet || !dom.composer) return;
    dom.composer.value = [dom.composer.value.trim(), String(snippet.content || '').trim()]
      .filter(Boolean)
      .join('\n\n');
    dom.composer.focus();
    syncComposer();
  });
  dom.attachImage?.addEventListener('click', async () => {
    if (dom.attachImage.disabled) return;
    closeComposerMore();
    try {
      await addAttachmentPaths(await invoke('pick_attachment_images'));
    } catch (error) {
      notify?.(`选择图片失败：${error?.message || error}`, 'error');
    }
  });
  dom.composer?.addEventListener('input', () => {
    slashDismissed = false;
    mentionDismissed = false;
    void refreshMentionFiles();
    syncComposer();
  });
  dom.composer?.addEventListener('paste', event => {
    const files = Array.from(event.clipboardData?.files || [])
      .filter(file => String(file.type || '').startsWith('image/'));
    if (!files.length) return;
    event.preventDefault();
    addPastedImages(files);
  });
  dom.imagePreview?.addEventListener('click', () => closeImagePreview());
  dom.imagePreview?.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeImagePreview();
  });
  dom.filePreviewClose?.addEventListener('click', closeFilePreview);
  dom.filePreviewOk?.addEventListener('click', closeFilePreview);
  dom.filePreview?.addEventListener('click', event => {
    if (event.target === dom.filePreview || event.target?.classList?.contains('modal-wrap')) {
      closeFilePreview();
    }
  });
  dom.filePreview?.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    closeFilePreview();
  });
  dom.addProject?.addEventListener('click', () => openCreateProject());
  dom.createFolder?.addEventListener('click', () => void chooseCreateFolder());
  dom.createCancel?.addEventListener('click', () => closeCreateProject());
  dom.createClose?.addEventListener('click', () => closeCreateProject());
  dom.createSave?.addEventListener('click', () => void saveCreatedProject());
  dom.createOverlay?.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeCreateProject();
  });
  dom.composer?.addEventListener('compositionstart', startComposerComposition);
  dom.composer?.addEventListener('compositionend', resetComposerComposition);
  dom.composer?.addEventListener('blur', resetComposerComposition);
  dom.composer?.addEventListener('keydown', event => {
    // WebKit may emit compositionend before the confirming Enter keydown.
    // That key still carries the IME keyCode 229 even when isComposing is false.
    // Leave its default action intact, before either completion menus or send().
    if (destroyed || composerComposing || event.isComposing || event.keyCode === 229) return;
    if (mentionOpen()) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        mentionIndex = (mentionIndex + step + mentionFiles.length) % mentionFiles.length;
        renderMentionMenu();
        return;
      }
      if (event.key === 'Tab' || event.key === 'Enter') {
        event.preventDefault();
        applyMention(mentionIndex);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        mentionDismissed = true;
        renderMentionMenu();
        return;
      }
    }
    const parsed = slashInspect();
    const slashOpen = parsed.active && parsed.matches.length > 0 && !slashDismissed;
    if (slashOpen && event.key === 'ArrowDown') {
      event.preventDefault();
      slashIndex = (slashIndex + 1) % parsed.matches.length;
      renderSlashMenu();
      return;
    }
    if (slashOpen && event.key === 'ArrowUp') {
      event.preventDefault();
      slashIndex = (slashIndex - 1 + parsed.matches.length) % parsed.matches.length;
      renderSlashMenu();
      return;
    }
    if (slashOpen && event.key === 'Tab') {
      event.preventDefault();
      applySlashPlan(slashPlan(dom.composer?.value, slashIndex));
      return;
    }
    if (slashOpen && event.key === 'Escape') {
      event.preventDefault();
      slashDismissed = true;
      renderSlashMenu();
      renderControls();
      return;
    }
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    void send();
  });
  dom.send?.addEventListener('click', () => void send());
  dom.stop?.addEventListener('click', () => void stop());
  dom.openFolder?.addEventListener('click', () => void openProjectFolder());
  dom.refreshProject?.addEventListener('click', () => void refreshProjectContext({ force: true }));
  const handleConversationLink = event => {
    const link = event.target?.closest?.('a[href]');
    if (!link) return;
    event.preventDefault();
    const source = link.getAttribute('href') || '';
    if (/^https?:\/\//i.test(source)) {
      invoke('open_url', { url: source }).catch(error => {
        notify?.(`打开链接失败：${error?.message || error}`, 'error');
      });
      return;
    }
    const basePath = dom.filePreviewBody?.contains?.(link) ? filePreviewCurrentPath : null;
    void openFilePreview(source, link, basePath);
  };
  dom.stream?.addEventListener('click', handleConversationLink);
  dom.filePreviewBody?.addEventListener('click', handleConversationLink);

  // Tauri 的原生拖放会吞掉 DOM drop 事件，所以走 tauri:// 这组事件；
  // 开发模式的终端拖放监听在对话视图下命中不到目标，两边不会打架。
  void invoke('list_conversation_session_titles')
    .then(titles => {
      if (destroyed) return;
      sessionTitles = titles && typeof titles === 'object' ? titles : {};
      void refreshHistory();
    })
    .catch(() => {});

  if (typeof listen === 'function') {
    const markDropTarget = on => {
      dom.composerBox?.classList?.[on ? 'add' : 'remove']('is-drop-target');
    };
    ['tauri://drag-enter', 'tauri://drag-over'].forEach(name => {
      void listen(name, () => markDropTarget(attachmentDropAllowed()))
        .then(stop => { if (destroyed) stop?.(); else dragUnlisteners.push(stop); })
        .catch(() => {});
    });
    void listen('tauri://drag-leave', () => markDropTarget(false))
      .then(stop => { if (destroyed) stop?.(); else dragUnlisteners.push(stop); })
      .catch(() => {});
    void listen('tauri://drag-drop', event => {
      markDropTarget(false);
      if (!attachmentDropAllowed()) return;
      insertDroppedPaths(event?.payload?.paths);
    })
      .then(stop => { if (destroyed) stop?.(); else dragUnlisteners.push(stop); })
      .catch(() => {});
  }

  if (typeof listen === 'function') {
    void listen('conversation-chat-event', event => handleEvent(event?.payload)).then(stopListening => {
      if (destroyed) stopListening?.();
      else {
        unlisten = stopListening;
        listenerReady = true;
        listenerError = '';
        renderState();
      }
    }).catch(error => {
      listenerError = `对话服务连接失败：${error?.message || error}`;
      renderState();
      notify?.(listenerError, 'error');
    });
    void listen('remote-conversation-command', event => handleRemoteCommand(event?.payload))
      .then(stopListening => {
        if (destroyed) stopListening?.();
        else remoteUnlisten = stopListening;
      })
      .catch(() => {});
  } else {
    listenerError = '当前环境无法连接对话服务';
  }

  return {
    setProjects(nextProjects) {
      projects = Array.isArray(nextProjects) ? nextProjects : [];
      const known = new Set(projects.map(project => project.id));
      [...conversationStates.keys()].forEach(projectId => {
        if (known.has(projectId)
          || projectIsRunning(projectId)
          || projectId === selectedProject?.id) return;
        conversationStates.delete(projectId);
        conversationDrafts.delete(projectId);
        projectReviewNotes.delete(projectId);
        followUpQueues.delete(projectId);
        sendQueuedOnStop.delete(projectId);
        lastRunSummary.delete(projectId);
        changeReports.delete(projectId);
      });
      if (isRunning()) {
        const current = projects.find(project => project.id === selectedProject?.id);
        if (current) selectedProject = current;
        renderProjects();
        renderState();
        return;
      }
      const preferred = selectedProject?.id || readAppShellPreference(storage).projectId;
      const next = selectConversationProject(projects, preferred);
      const changed = next?.id !== selectedProject?.id;
      if (changed) activateProject(next);
      else selectedProject = next;
      persistSelection();
      renderProjects();
      renderState();
      if (changed) {
        void refreshHistory();
        void refreshProjectContext();
        void refreshSlashCommands();
      }
    },
    setInstalledCliIds(ids) {
      installedCliIds = Array.isArray(ids) ? [...ids] : null;
      const hasConversation = conversationHasOpenSession(state);
      if (!hasConversation && installedCliIds !== null && !providerReady(state.providerId)) {
        const fallback = runnableProviders()[0]?.id;
        if (fallback) state = selectConversationProvider(state, fallback);
      }
      persistSelection();
      renderState();
      void refreshSlashCommands();
      void refreshModeOptions();
    },
    setSnippets(nextSnippets) {
      snippets = Array.isArray(nextSnippets) ? nextSnippets : [];
      renderSnippets();
      renderControls();
    },
    refreshHistory,
    refreshProjectContext,
    async openProjectSession({ projectId, providerId = '', sessionId = '' } = {}) {
      if (!projectId) return false;
      selectProject(projectId);
      if (isRunning()) {
        dom.composer?.focus?.();
        return true;
      }
      const cleanTool = String(providerId || '').trim().toLowerCase();
      const cleanId = String(sessionId || '').trim();
      if (cleanTool && cleanId) {
        const provider = conversationProvider(cleanTool);
        await openHistory({
          tool: cleanTool,
          id: cleanId,
          label: provider.label,
          key: conversationHistoryKey({ tool: cleanTool, id: cleanId }),
        });
      } else if (cleanTool && providerReady(cleanTool) && !conversationHasOpenSession(state)) {
        startChatWith(cleanTool);
      }
      dom.composer?.focus?.();
      return true;
    },
    focusComposer() { dom.composer?.focus(); },
    isRunning,
    destroy() {
      resetComposerComposition();
      dom.composer?.removeEventListener?.('compositionstart', startComposerComposition);
      dom.composer?.removeEventListener?.('compositionend', resetComposerComposition);
      dom.composer?.removeEventListener?.('blur', resetComposerComposition);
      closeComposerMore();
      destroyed = true;
      remotePreparingRuns.forEach(cancelPreparingRemote);
      filePreviewRevision += 1;
      stopFilePreviewMedia();
      historyRevision += 1;
      transcriptRevision += 1;
      contextRevision += 1;
      slashRevision += 1;
      document.removeEventListener?.('keydown', onWorkspaceKeydown);
      document.removeEventListener?.('click', onDocumentClickForTuning);
      dragUnlisteners.splice(0).forEach(stop => stop?.());
      if (renderTimer !== null) clearTimeout(renderTimer);
      if (elapsedTimer !== null) clearInterval(elapsedTimer);
      elapsedTimer = null;
      clearStoppingWatchdog();
      unlisten?.();
      remoteUnlisten?.();
    },
  };
}

export { relativeTime, renderMarkdown };
