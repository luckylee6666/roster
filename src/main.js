import './webkit-compat.js';
import {
  createLineNumberText,
  editorChangedDuringSave,
  editorTextFromFile,
  fileTextFromEditor,
  textLineCount,
} from './file-editor-utils.js';
import {
  clearImageTerminalCellBackgrounds,
  scheduleImageTerminalCellBackgroundSync as scheduleCellBackgroundSync,
  syncImageTerminalCellBackgrounds,
} from './terminal-theme-utils.js';
import { installThemePointer } from './terminal-theme-pointer.js';
import { installTerminalCharacterTheme } from './terminal-theme-character.js';
import { seedThemePresets } from './terminal-theme-presets.js';
import {
  MAX_WEBGL_CONTEXT_LOSSES,
  desiredWebglSessionIds,
  diffWebglSessions,
  shouldUseTransparentTerminal,
} from './terminal-webgl-utils.js';
import { CLI_TOOLS, CLI_TOOL_IDS, cliDisplayLabel, installedCliTools, normalizeInstalledCliIds } from './cli-tools.js';
import {
  cliCommandName,
  extractResumedSessionId,
  normalizeCliToolName,
  prefersExactResume,
  normalizeSessionLayout,
  restoreSessionLayout,
  restoredCliCommand,
  launchCliCommand,
  resumeCliCommand,
  sessionLayoutEntries,
} from './session-restore-utils.js';
import { sessionBudgetBadge, sessionBudgetBlocks } from './session-budget-utils.js';
import {
  PROJECT_KIT_LAYOUT,
  createHistoryActionGate,
  createProjectSessionHistoryLoader,
  filterHistoryGroups,
  findRunningProjectTool,
  historySessionKey,
  launchCommandForProjectTool,
  latestHistorySession,
  latestResumableHistorySession,
  runningHistoryLookup,
  runningTerminalIdForHistory,
  sameProjectCwd,
} from './project-history-utils.js';
import {
  buildSessionHandoffMarkdown,
  handoffLaunchPrompt,
  handoffTargetTools,
  latestHandoffSession,
  SESSION_HANDOFF_FILE_MAX_BYTES,
  sessionHandoffAvailability,
  validateSessionHandoffContent,
} from './session-handoff-utils.js';
import {
  SESSION_RAIL_HEIGHT_KEY,
  SESSION_RAIL_HIDDEN_KEY,
  buildSessionRailModel,
  clampSessionRailHeight,
  formatRailRelativeTime,
  isRailCliTool,
  sessionRailAction,
  sessionRailHiddenFromStorage,
  sessionRailViewLoading,
} from './session-rail-utils.js';
import {
  DEFAULT_ORCHESTRA_BRAIN,
  ORCHESTRA_GOAL_FILE,
  ORCHESTRA_PLAN_FILE,
  orchestraBrainPrompt,
  orchestraBroadcastPrompt,
  orchestraInboxFile,
  orchestraRoleForTool,
  orchestraRoleLabel,
  orchestraToolLabel,
  orchestraWorkerPrompt,
  normalizeOrchestraConfig,
} from './orchestra-utils.js';
import {
  commitOrchestraFilesTransaction,
  createLatestRequestGate,
  restoreOrchestraFileSnapshot,
  runOrchestraLaunchTransaction,
} from './orchestra-launch-utils.js';
import {
  isNativeEscOverlayOpen,
  isXtermHelperTextarea,
  shouldWriteNativeEscapeToPty,
} from './native-esc-utils.js';
import { setFilePreviewLayerOpen } from './file-preview-layer.js';
import { formatDiffAnnotationsPrompt, joinRepoPath, parseUnifiedDiff } from './git-diff-utils.js';
import { parseTerminalLineLinks, resolveTerminalLinkPath } from './terminal-links-utils.js';
import { findBufferMatches, formatFindCounter, stepFindMatchIndex } from './terminal-find-utils.js';
import { createTerminalOutputBatcher } from './terminal-output-batcher.js';
import {
  filterClosableOtherTabs,
  orderTabsWithPins,
  popClosedTab,
  pushClosedTab,
} from './terminal-tabs-enhancements.js';
import { installTerminalScrollbarSync } from './terminal-scrollbar-sync.js';
import { createProjectVideoPreview } from './video-preview.js';
import { createTerminalInputBuffer } from './terminal-input-buffer.js';
import { scrollOffsetForActiveTab, terminalTabsOverflowState, visibleTerminalTabIds } from './terminal-tabs-utils.js';
import { createTerminalSwitcher } from './terminal-switcher.js';
import {
  adjacentSessionId,
  createTerminalProjectNav,
  nextAttentionSessionId,
  reorderSessionIdsByGroup,
  runningGroupContextTarget,
  sessionsForProjectSplit,
} from './terminal-project-nav.js';
import {
  SIDEBAR_WIDTH_KEY,
  clampSidebarWidth,
  defaultCliForProject,
  filterProjectsForHub,
  groupProjectsForSidebar,
  readExpandedGroups,
  readSidebarOpen,
  sidebarGitSummary,
  writeExpandedGroups,
  writeSidebarOpen,
} from './workspace-sidebar.js';
import { nativeFileDropPoint } from './native-file-drop.js';
import { installWorkspaceMode } from './workspace-mode.js';
import { installSharedMemory, sharedMemoryMigration } from './shared-memory.js';
import {
  createShellScriptCommand,
  isShellScriptEntry,
  shellQuotePath as quoteShellPath,
  shouldCloseShellScriptPreview,
} from './shell-script-utils.js';
import {
  assignSideBySidePane,
  closeTerminalPaneSession,
  normalizeTerminalPaneLayout,
  reconcileTerminalPanes,
  removeTerminalPaneSession,
  selectTerminalPaneSession,
  splitLayoutForSessionCount,
  terminalPaneArrangement,
  terminalSessionIdAtPoint,
  visibleTerminalSessionIds,
} from './terminal-pane-layout.js';
import {
  PROJECT_MEMORY_UNIFY_STORAGE_KEY,
  memoryBannerText,
  normalizeProjectMemoryCwd,
  shouldMountProjectMemory,
} from './project-memory-utils.js';
import { createTerminalSessionCloseCoordinator } from './terminal-session-close.js';
import {
  applyUiScale,
  readUiScale,
  writeUiScale,
} from './ui-scale-utils.js';
import {
  DEFAULT_NO_PROXY,
  isValidProxyUrl,
  normalizeProxySettings,
  redactProxyUrl,
} from './proxy-settings-utils.js';

let invoke;
try {
  invoke = window.__TAURI__.core.invoke;
} catch (e) {
  document.body.innerHTML = '<div style="padding:40px;color:red;font-size:16px;">Tauri API 未加载，请用 <code>pnpm tauri dev</code> 启动</div>';
  throw e;
}

// 把前端日志/未捕获异常转发到后端统一的 app.log（排查问题用）。
function appLog(level, msg) {
  // .catch 兜底：app_log 自身若被拒，绝不能再冒泡成 unhandledrejection（否则会自我放大成日志风暴）
  try { invoke('app_log', { level, msg: String(msg) }).catch(() => {}); } catch (_) {}
}
function formatErrorStack(err) {
  const raw = err && typeof err.stack === 'string' ? err.stack : '';
  if (!raw) return '';
  const compact = raw.split('\n').map(line => line.trim()).filter(Boolean).slice(0, 4).join(' | ');
  return compact ? ` | stack: ${compact.slice(0, 600)}` : '';
}
window.addEventListener('error', e => {
  // 跳过资源加载错误（img/script 404 等，message 为空），只记真正的脚本错误
  if (!e.message) return;
  appLog('error', `JS 错误：${e.message} @ ${e.filename}:${e.lineno}:${e.colno}${formatErrorStack(e.error)}`);
});
window.addEventListener('unhandledrejection', e => {
  const r = e.reason;
  let detail;
  if (r && r.message) detail = r.message;
  else if (typeof r === 'string') detail = r;
  else { try { detail = JSON.stringify(r); } catch (_) { detail = String(r); } }
  appLog('error', `未处理的 Promise 拒绝：${detail}${formatErrorStack(r)}`);
});

let projects = [];
let snippets = [];
let currentEditId = null;
let pendingConfirm = null;
let pendingConfirmCancel = null;
let centerView = 'projects';
let activeProjectGroup = 'all';
let expandedSidebarGroups = readExpandedGroups(localStorage);
let sidebarOpen = readSidebarOpen(localStorage);
const projectGitCache = new Map();

const $ = id => document.getElementById(id);

const el = {
  projectTree: $('workspace-project-tree'),
  allProjectsBtn: $('ws-all-projects-btn'),
  sidebarFilter: $('term-project-filter'),
  countAll: $('count-all'),
  addBtn: $('add-btn'),
  projectsHub: $('projects-hub'),
  projectsHubGroups: $('projects-hub-groups'),
  projectsHubList: $('projects-hub-list'),
  projectCliPicker: $('project-cli-picker'),
  modal: $('modal-overlay'),
  modalTitle: $('modal-title'),
  modalClose: $('modal-close'),
  form: $('project-form'),
  id: $('project-id'),
  name: $('project-name'),
  path: $('project-path'),
  url: $('project-url'),
  group: $('project-group'),
  groupSuggestions: $('group-suggestions'),
  desc: $('project-desc'),
  browse: $('browse-btn'),
  cancel: $('cancel-btn'),
  submit: $('submit-btn'),
  confirm: $('confirm-overlay'),
  confirmClose: $('confirm-close'),
  confirmTitle: $('confirm-title'),
  confirmMessage: $('confirm-message'),
  confirmCancel: $('confirm-cancel'),
  confirmDelete: $('confirm-delete'),
  sessionPreview: $('session-preview-overlay'),
  sessionPreviewTitle: $('session-preview-title'),
  sessionPreviewMeta: $('session-preview-meta'),
  sessionPreviewBody: $('session-preview-body'),
  sessionPreviewClose: $('session-preview-close'),
  sessionPreviewCancel: $('session-preview-cancel'),
  sessionPreviewOpen: $('session-preview-open'),
  sessionHandoff: $('session-handoff-overlay'),
  sessionHandoffSource: $('session-handoff-source'),
  sessionHandoffTargets: $('session-handoff-targets'),
  sessionHandoffStatus: $('session-handoff-status'),
  sessionHandoffContent: $('session-handoff-content'),
  sessionHandoffClose: $('session-handoff-close'),
  sessionHandoffCancel: $('session-handoff-cancel'),
  sessionHandoffStart: $('session-handoff-start'),
  orchestra: $('orchestra-overlay'),
  orchestraGoal: $('orchestra-goal'),
  orchestraBrainPicks: $('orchestra-brain-picks'),
  orchestraWorkerPicks: $('orchestra-worker-picks'),
  orchestraWorkersHint: $('orchestra-workers-hint'),
  orchestraModalClose: $('orchestra-modal-close'),
  orchestraModalCancel: $('orchestra-modal-cancel'),
  orchestraModalStart: $('orchestra-modal-start'),
  proxyEntry: $('proxy-settings-entry'),
  proxyDot: $('proxy-switch-dot'),
  remoteDot: $('remote-switch-dot'),
  proxyOverlay: $('proxy-overlay'),
  proxyEnabled: $('proxy-enabled'),
  proxyUrl: $('proxy-url'),
  proxyNoProxy: $('proxy-noproxy'),
  proxyClose: $('proxy-modal-close'),
  proxyCancel: $('proxy-modal-cancel'),
  proxySave: $('proxy-modal-save'),
  toasts: $('toast-container'),
  scanBtn: $('scan-btn'),
  scanModal: $('scan-modal-overlay'),
  scanModalTitle: $('scan-modal-title'),
  scanModalClose: $('scan-modal-close'),
  scanStatus: $('scan-status'),
  scanList: $('scan-list'),
  scanEmpty: $('scan-empty'),
  scanCancelBtn: $('scan-cancel-btn'),
  scanImportBtn: $('scan-import-btn'),
  treeCtxMenu: $('tree-context-menu'),
  projectCtxMenu: $('project-context-menu'),
  projectCtxCliBar: $('project-ctx-cli-bar'),
  projectCtxCliSep: $('project-ctx-cli-sep'),
  termTabCtxMenu: $('term-tab-context-menu'),
};

let sharedMemoryController = null;
let terminalRestoreOffered = false;

function developerTerminalVisible() {
  return Boolean(termEl?.dock?.classList?.contains('active')) && centerView === 'terminal';
}

function canSwitchToProjectsView() {
  if (fileEditorSaving) {
    msg('文件正在保存，请稍候', 'info');
    return false;
  }
  if (isFileEditorDirty()) {
    showConfirm({
      title: '放弃未保存修改？',
      message: `对 ${previewTextState.name} 的修改尚未保存，切换到项目总览会丢失这些修改。`,
      confirmText: '放弃并切换',
      danger: true,
      onConfirm: () => {
        closePreview(true);
        setCenterView('projects');
      },
    });
    return false;
  }
  return true;
}

function closeCenterMenus() {
  closeProjectCliPicker();
  closeTermTabCtxMenu();
  closeTreeCtx();
  closeCliLaunchMenu();
}

function setCenterView(view) {
  const next = view === 'terminal' && sessions.size > 0 ? 'terminal' : 'projects';
  if (next === 'projects' && centerView === 'terminal' && !canSwitchToProjectsView()) return false;
  centerView = next;
  if (termEl?.dock) termEl.dock.dataset.centerView = next;
  if (termEl?.projectsTab) {
    termEl.projectsTab.classList.toggle('active', next === 'projects');
    termEl.projectsTab.setAttribute('aria-pressed', String(next === 'projects'));
  }
  if (el.projectsHub) el.projectsHub.hidden = next !== 'projects';
  closeCenterMenus();
  if (next === 'projects') {
    syncVisibleSessionWebgl();
    closeTerminalFind();
    if (termEl?.preview?.classList.contains('active')) closePreview(true);
    projectVideoPreview.pause();
    void workspaceController?.setFloatingUiOpen('projects-hub', true);
    renderProjectsHub();
    renderWorkspaceProjectTree();
  } else {
    syncVisibleSessionWebgl({ forceClearAtlas: true });
    void workspaceController?.setFloatingUiOpen('projects-hub', false);
    renderWorkspaceProjectTree();
    requestAnimationFrame(() => {
      applySessionRailHeight();
      scheduleFitVisibleSessions(true);
      if (activeSession) sessions.get(activeSession)?.term.focus();
    });
  }
  return true;
}

async function init() {
  await load();
  bind();
  installApplicationSurfaces();
  void refreshInstalledClis();
  void refreshProxyIndicator();
  try {
    await setupEditorExitGuard();
  } catch (e) {
    appLog('error', `注册未保存退出保护失败：${e.message || e}`);
  }
  await initTermTheme(); // 自定义主题表 + 恢复上次主题（可能是 custom:*），先于会话还原
  await bindNativeEscListener();
  offerTerminalSessionRestore();
}

function offerTerminalSessionRestore() {
  if (terminalRestoreOffered) return;
  terminalRestoreOffered = true;
  maybeRestoreSessions();
}

function installApplicationSurfaces() {
  if (sharedMemoryController) return;
  sharedMemoryController = installSharedMemory({
    document, invoke, confirm: requestConfirm, notify: msg,
    onFloating: open => {
      termEl.memoryBtn?.setAttribute('aria-expanded', String(open));
      return workspaceController?.setFloatingUiOpen('shared-memory', open);
    },
  });
}

let nativeEscBound = false;
async function bindNativeEscListener() {
  if (nativeEscBound) return;
  nativeEscBound = true;
  const listen = window.__TAURI__?.event?.listen;
  if (typeof listen !== 'function') return;
  await listen('native-esc', () => {
    cleanupTreeDrag();
    const renameInput = document.querySelector('.group-rename-input');
    if (renameInput) {
      renameInput.blur();
      return;
    }
    if (isNativeEscOverlayOpen(document)) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return;
    }
    if (!developerTerminalVisible()) return;
    const session = activeSession ? sessions.get(activeSession) : null;
    if (!shouldWriteNativeEscapeToPty({
      dockActive: termEl.dock.classList.contains('active'),
      sessionStatus: session?.status || '',
      overlayOpen: false,
      terminalFocused: isXtermHelperTextarea(document.activeElement),
    })) return;
    queueTerminalInput(activeSession, '\x1b');
  });
}



async function load() {
  try {
    projects = await invoke('get_projects');
    let legacyMemory = null;
    try { legacyMemory = localStorage.getItem(PROJECT_MEMORY_UNIFY_STORAGE_KEY); } catch { legacyMemory = '{}'; }
    try { await invoke('shared_memory_initialize', sharedMemoryMigration(projects, legacyMemory)); }
    catch { msg('项目记忆暂不可用，其他功能可正常使用', 'info'); }
    try { snippets = await invoke('get_snippets'); } catch (_) { snippets = []; }
    const validGroups = new Set(Object.keys(getGroups()));
    if (activeProjectGroup !== 'all' && !validGroups.has(activeProjectGroup)) {
      activeProjectGroup = 'all';
    }
    renderWorkspaceProjectTree();
    renderProjectsHub();
    syncSessionHandoffButton();
    renderSnippetQuick();
    startScheduler();
    void refreshGitStatus();
  } catch (e) {
    console.error('加载失败:', e);
    appLog('error', '初始数据加载失败：' + (e.message || e));
    msg('加载失败: ' + (e.message || e), 'error');
  }
}

function getGroups() {
  const groups = {};
  projects.forEach(p => {
    const g = p.group || '未分组';
    groups[g] = (groups[g] || 0) + 1;
  });
  const sorted = {};
  Object.keys(groups)
    .sort((a, b) => a === '未分组' ? 1 : b === '未分组' ? -1 : a.localeCompare(b, 'zh-CN'))
    .forEach(k => sorted[k] = groups[k]);
  return sorted;
}

function readProjectActivityMap() {
  try {
    const parsed = JSON.parse(localStorage.getItem('project-activity') || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function activeTerminalForProject(project) {
  if (!project?.localPath) return null;
  let best = null;
  sessions.forEach((s, id) => {
    if (!sameProjectCwd(s.cwd, project.localPath)) return;
    if (!best || id === activeSession || ((s.tabLastUsed || 0) > (best.tabLastUsed || 0) && best.id !== activeSession)) {
      best = { id, tabLastUsed: s.tabLastUsed || 0 };
    }
  });
  return best?.id || null;
}

function selectProjectGroup(groupName) {
  activeProjectGroup = groupName || 'all';
  setCenterView('projects');
}

function renderWorkspaceProjectTree() {
  if (!el.projectTree) return;
  const query = el.sidebarFilter?.value || '';
  const groups = groupProjectsForSidebar(projects, { query, expandedGroups: expandedSidebarGroups });
  if (el.countAll) el.countAll.textContent = String(projects.length);
  if (el.allProjectsBtn) {
    el.allProjectsBtn.classList.toggle('is-selected', centerView === 'projects' && activeProjectGroup === 'all');
  }
  if (el.groupSuggestions) {
    el.groupSuggestions.innerHTML = Object.keys(getGroups())
      .filter(g => g !== '未分组')
      .map(g => `<option value="${escAttr(g)}">`)
      .join('');
  }
  if (!projects.length) {
    el.projectTree.innerHTML = '<div class="ws-tree-empty">暂无项目</div>';
    return;
  }
  if (!groups.length) {
    el.projectTree.innerHTML = '<div class="ws-tree-empty">没有匹配的项目</div>';
    return;
  }
  const activeCwd = centerView === 'terminal' && activeSession ? sessions.get(activeSession)?.cwd || '' : '';
  el.projectTree.innerHTML = groups.map(group => {
    const selected = centerView === 'projects' && activeProjectGroup === group.name;
    return `
    <div class="ws-group${group.collapsed ? ' is-collapsed' : ''}${selected ? ' is-selected' : ''}" data-group="${escAttr(group.name)}">
      <div class="ws-group-head" role="button" tabindex="0" aria-expanded="${group.collapsed ? 'false' : 'true'}">
        <button class="ws-group-toggle" type="button" aria-label="${group.collapsed ? '展开分组' : '收起分组'}">
          <svg class="ws-group-chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m6 4 4 4-4 4"/></svg>
        </button>
        <span class="ws-group-name">${esc(group.name)}</span>
        ${group.name !== '未分组' ? '<button class="ws-group-rename" type="button" title="重命名分组" aria-label="重命名分组"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M16.5 4.5l3 3M4 20l1-4L16.5 4.5l3 3L8 19l-4 1z"/></svg></button>' : ''}
        <span class="ws-group-count">${group.count}</span>
      </div>
      <div class="ws-group-items">
        ${group.projects.map(p => {
          const isCurrent = Boolean(activeCwd && sameProjectCwd(activeCwd, p.localPath));
          const git = sidebarGitSummary(projectGitCache.get(p.localPath));
          const rowTitle = [p.name, p.localPath, git.title].filter(Boolean).join('\n');
          return `
            <div class="ws-project-item${isCurrent ? ' is-current' : ''}" data-id="${escAttr(p.id)}">
              <div class="ws-project-row">
                <button class="ws-project-main" type="button" title="${escAttr(rowTitle)}">
                  <svg class="ws-project-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25"><path d="M2 4.3c0-.7.5-1.2 1.2-1.2h3.1l1.5 1.8h5c.7 0 1.2.5 1.2 1.2v5.6c0 .7-.5 1.2-1.2 1.2H3.2c-.7 0-1.2-.5-1.2-1.2z"/></svg>
                  <span class="ws-project-label">${esc(p.name)}</span>
                  <span class="ws-project-git is-${escAttr(git.kind)}" data-git-id="${escAttr(p.id)}" title="${escAttr(git.title)}"></span>
                </button>
                <button class="ws-project-more" type="button" title="项目操作" aria-label="项目操作">
                  <svg viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="12.5" cy="8" r="1.2"/></svg>
                </button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
  }).join('');

  el.projectTree.querySelectorAll('.ws-group').forEach(groupEl => {
    const groupName = groupEl.dataset.group;
    const head = groupEl.querySelector('.ws-group-head');
    const toggleExpand = () => {
      if (expandedSidebarGroups.has(groupName)) expandedSidebarGroups.delete(groupName);
      else expandedSidebarGroups.add(groupName);
      writeExpandedGroups(localStorage, expandedSidebarGroups);
      renderWorkspaceProjectTree();
    };
    head.querySelector('.ws-group-toggle').onclick = (e) => {
      e.stopPropagation();
      toggleExpand();
    };
    head.onclick = (e) => {
      if (e.target.closest('.ws-group-rename') || e.target.closest('.group-rename-input')) return;
      selectProjectGroup(groupName);
    };
    head.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectProjectGroup(groupName); }
    };
    const renameBtn = head.querySelector('.ws-group-rename');
    if (renameBtn) {
      renameBtn.onclick = (e) => {
        e.stopPropagation();
        startRenameGroup(groupEl, groupName);
      };
    }
  });

  el.projectTree.querySelectorAll('.ws-project-item').forEach(itemEl => {
    const project = projects.find(p => p.id === itemEl.dataset.id);
    if (!project) return;
    itemEl.querySelector('.ws-project-main').onclick = () => {
      const runningId = activeTerminalForProject(project);
      if (runningId) {
        activateSession(runningId);
        return;
      }
      const tool = defaultCliForProject(project.id, readProjectActivityMap(), installedCliTools(installedCliIds).map(t => t.id));
      if (tool) void openTerminal(project, tool);
      else void createSession({ cwd: project.localPath, name: project.name });
    };
    itemEl.querySelector('.ws-project-row').oncontextmenu = (e) => {
      e.preventDefault();
      e.stopPropagation();
      openProjectCtxMenu(project, e.clientX, e.clientY);
    };
    itemEl.querySelector('.ws-project-more').onclick = (e) => {
      e.stopPropagation();
      const r = e.currentTarget.getBoundingClientRect();
      openProjectCtxMenu(project, r.right - 150, r.bottom + 4);
    };
  });
}

function renderProjectsHub() {
  if (!el.projectsHub || !el.projectsHubList || !el.projectsHubGroups) return;
  closeProjectCliPicker();
  const query = el.sidebarFilter?.value || '';
  const groupCounts = getGroups();
  const groupEntries = [['all', projects.length], ...Object.entries(groupCounts)];
  el.projectsHubGroups.innerHTML = groupEntries.map(([name, count]) => {
    const selected = activeProjectGroup === name;
    const label = name === 'all' ? '全部' : name;
    return `<button type="button" class="hub-group-pill${selected ? ' active' : ''}" role="tab" aria-selected="${selected ? 'true' : 'false'}" data-hub-group="${escAttr(name)}"><span>${esc(label)}</span><span class="hub-group-num">${count}</span></button>`;
  }).join('');
  el.projectsHubGroups.querySelectorAll('.hub-group-pill').forEach(btn => {
    btn.onclick = () => selectProjectGroup(btn.dataset.hubGroup);
  });

  const activityMap = readProjectActivityMap();
  const installed = installedCliTools(installedCliIds);
  const installedIds = installed.map(t => t.id);
  const list = filterProjectsForHub(projects, { group: activeProjectGroup, query, activityMap });

  if (!projects.length) {
    el.projectsHubList.innerHTML = `
      <div class="hub-empty">
        <p>还没有添加项目</p>
        <div class="hub-empty-actions">
          <button class="btn btn-primary" type="button" data-hub-empty="add">新建项目</button>
          <button class="btn btn-default" type="button" data-hub-empty="scan">扫描导入</button>
          <button class="btn btn-default" type="button" data-hub-empty="blank">空白终端</button>
        </div>
      </div>
    `;
    el.projectsHubList.querySelector('[data-hub-empty="add"]')?.addEventListener('click', () => openModal());
    el.projectsHubList.querySelector('[data-hub-empty="scan"]')?.addEventListener('click', startScan);
    el.projectsHubList.querySelector('[data-hub-empty="blank"]')?.addEventListener('click', () => void createSession({}));
    return;
  }
  if (!list.length) {
    el.projectsHubList.innerHTML = '<div class="hub-empty"><p>没有匹配的项目</p></div>';
    return;
  }

  el.projectsHubList.innerHTML = list.map(p => {
    const runningId = activeTerminalForProject(p);
    const git = sidebarGitSummary(projectGitCache.get(p.localPath));
    const defaultCli = defaultCliForProject(p.id, activityMap, installedIds);
    const defaultLabel = defaultCli ? (CLI_TOOLS.find(t => t.id === defaultCli)?.id || defaultCli) : '终端';
    const gitHtml = git.kind !== 'none'
      ? `<span class="hub-git is-${escAttr(git.kind)}" data-hub-git-id="${escAttr(p.id)}" title="${escAttr(git.title)}">`
        + `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35"><circle cx="5" cy="3.5" r="1.5"/><circle cx="11" cy="5.5" r="1.5"/><circle cx="5" cy="12.5" r="1.5"/><path d="M5 5v6M11 7c0 2-1.5 3-6 3"/></svg>`
        + `<span class="hub-git-branch">${esc(git.branch)}</span>`
        + (git.dirty > 0 ? `<span class="hub-git-dirty">●${git.dirty}</span>` : '<span class="hub-git-clean">✓</span>')
        + `</span>`
      : `<span class="hub-git is-none" data-hub-git-id="${escAttr(p.id)}"></span>`;
    return `
      <div class="hub-row${runningId ? ' is-running' : ''}" data-id="${escAttr(p.id)}">
        <div class="hub-row-main">
          <div class="hub-row-title">
            <strong class="hub-row-name">${esc(p.name)}</strong>
            ${activeProjectGroup === 'all' && p.group ? `<span class="hub-row-group">${esc(p.group)}</span>` : ''}
            ${runningId ? '<span class="hub-row-live">运行中</span>' : ''}
          </div>
          <div class="hub-row-path" title="${escAttr(p.localPath)}">${esc(shortHomePath(p.localPath))}</div>
        </div>
        <div class="hub-row-git">${gitHtml}</div>
        <div class="hub-row-ops">
          <div class="hub-row-hover-actions">
            <button class="hub-icon-btn ws-cli-orchestra" type="button" title="开协作" aria-label="开协作">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="7" cy="8" r="2.2"/><circle cx="17" cy="8" r="2.2"/><circle cx="12" cy="16.2" r="2.2"/><path d="M8.8 9.4l2.4 5.2M15.2 9.4l-2.4 5.2"/></svg>
            </button>
            <button class="hub-icon-btn" type="button" data-hub-action="edit" title="编辑项目" aria-label="编辑项目">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M16.5 4.5l3 3M4 20l1-4L16.5 4.5l3 3L8 19l-4 1z"/></svg>
            </button>
            <button class="hub-icon-btn" type="button" data-hub-action="more" title="更多操作" aria-label="更多操作">
              <svg viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="12.5" cy="8" r="1.2"/></svg>
            </button>
          </div>
          <div class="ws-cli-split">
            <button class="ws-cli-split-main" type="button" data-cmd="${escAttr(defaultCli)}" title="${defaultCli ? `打开 ${escAttr(defaultLabel)}` : '打开空白终端'}">
              ${defaultCli ? `<i class="ws-cli-dot tool-${escAttr(defaultCli)}" aria-hidden="true"></i>` : ''}
              <span>${esc(defaultLabel)}</span>
            </button>
            ${installed.length > 0 ? `<button class="ws-cli-split-caret" type="button" title="选择其他 CLI" aria-label="选择其他 CLI" aria-haspopup="menu">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="m4.5 6.5 3.5 3.5 3.5-3.5"/></svg>
            </button>` : ''}
          </div>
        </div>
      </div>
    `;
  }).join('');

  el.projectsHubList.querySelectorAll('.hub-row').forEach(rowEl => {
    const project = projects.find(p => p.id === rowEl.dataset.id);
    if (!project) return;
    rowEl.oncontextmenu = (e) => {
      if (e.target.closest('.card-cli-btn')) return;
      e.preventDefault();
      openProjectCtxMenu(project, e.clientX, e.clientY);
    };
    rowEl.querySelector('.hub-row-main').onclick = () => {
      const runningId = activeTerminalForProject(project);
      if (runningId) { activateSession(runningId); return; }
      const mainBtn = rowEl.querySelector('.ws-cli-split-main');
      mainBtn?.click();
    };
    rowEl.querySelector('.ws-cli-split-main').onclick = (e) => {
      e.stopPropagation();
      const cmd = e.currentTarget.dataset.cmd;
      if (cmd) void openTerminal(project, cmd);
      else void createSession({ cwd: project.localPath, name: project.name });
    };
    const caret = rowEl.querySelector('.ws-cli-split-caret');
    if (caret) {
      caret.onclick = (e) => {
        e.stopPropagation();
        openProjectCliPicker(project, e.currentTarget);
      };
    }
    rowEl.querySelector('.ws-cli-orchestra').onclick = (e) => {
      e.stopPropagation();
      void openOrchestraModal(project);
    };
    rowEl.querySelector('[data-hub-action="edit"]').onclick = (e) => {
      e.stopPropagation();
      openModal(project);
    };
    rowEl.querySelector('[data-hub-action="more"]').onclick = (e) => {
      e.stopPropagation();
      const r = e.currentTarget.getBoundingClientRect();
      openProjectCtxMenu(project, r.right - 150, r.bottom + 4);
    };
  });
}

let projectCliPickerProjectId = '';
let projectCliPickerContextLine = null;
function openProjectCliPicker(project, anchorOrPoint, options = {}) {
  const picker = el.projectCliPicker;
  if (!picker || !project) return;
  const fromRunningRow = Boolean(options.fromRunningRow);
  const isAnchor = Boolean(anchorOrPoint && typeof anchorOrPoint.getBoundingClientRect === 'function');
  if (!fromRunningRow && isAnchor && picker.classList.contains('active') && projectCliPickerProjectId === project.id) {
    closeProjectCliPicker();
    return;
  }
  closeProjectCtxMenu();
  closeTermTabCtxMenu();
  closeCliLaunchMenu();
  if (projectCliPickerContextLine) {
    projectCliPickerContextLine.classList.remove('is-context-open');
    projectCliPickerContextLine = null;
  }
  const wasOpen = picker.classList.contains('active');
  projectCliPickerProjectId = project.id || '';
  if (options.contextLine) {
    projectCliPickerContextLine = options.contextLine;
    projectCliPickerContextLine.classList.add('is-context-open');
  }
  if (installedCliIds === null) void refreshInstalledClis();
  const tools = installedCliTools(installedCliIds);
  const last = project.id ? normalizeCliToolName(getProjectActivity(project.id)?.cli) : '';
  const runningToolCounts = options.runningToolCounts instanceof Map ? options.runningToolCounts : null;
  const registeredProject = options.registeredProject || (project.id ? project : null);
  const contextRow = options.contextRow || null;
  const splitIds = fromRunningRow ? sessionsForProjectSplit(options.group, contextRow?.id || '') : [];
  const groupSessionIds = fromRunningRow
    ? (options.group?.allRows || options.group?.rows || []).map(item => item?.id).filter(id => id && sessions.has(id))
    : [];
  const heading = String(options.heading || '').trim();
  const headerHtml = heading
    ? `<div class="picker-cli-head"><span class="picker-cli-head-title" title="${escAttr(heading)}">${esc(heading)}</span><span class="picker-cli-head-tag">新增会话</span></div>`
    : '';
  const cliListHtml = tools.length
    ? `<div class="card-cli-row" data-cli-id="${escAttr(project.id || '')}">`
      + tools.map(tool => {
        const variants = cliLaunchVariants(tool.id);
        const runningCount = runningToolCounts?.get(tool.id) || 0;
        const forceNew = fromRunningRow && runningCount > 0;
        const hint = variants.length && !fromRunningRow ? `（右键可选${variants.map(v => v.label).join('、')}）` : '';
        const actionTitle = forceNew
          ? `新开一个 ${tool.label}`
          : `打开 ${tool.label}${hint}`;
        const rightMeta = runningCount > 0
          ? `<span class="picker-cli-running">${runningCount > 1 ? `已开 ${runningCount}` : '已开'}</span>`
          : `<span class="picker-cli-cmd">${esc(tool.id)}</span>`;
        return `<div class="picker-cli-row">`
          + `<button type="button" class="card-cli-btn picker-cli-btn${tool.id === last ? ' is-recent' : ''}${runningCount > 0 ? ' is-running' : ''}" data-cmd="${escAttr(tool.id)}"${forceNew ? ' data-force-new="1"' : ''}${variants.length ? ' data-variants="1"' : ''} title="${escAttr(actionTitle)}">`
          + `<i class="ws-cli-dot tool-${escAttr(tool.id)}" aria-hidden="true"></i>`
          + `<span class="picker-cli-name">${esc(tool.label)}</span>`
          + rightMeta
          + `</button>`
          + variants.map(v => {
            const shortLabel = String(v.label || '').split(/[（(]/)[0] || v.label;
            return `<button type="button" class="picker-cli-variant${v.danger ? ' is-danger' : ''}" data-variant-cmd="${escAttr(`${tool.id} ${v.args}`)}"${fromRunningRow || runningCount > 0 ? ' data-force-new="1"' : ''} title="${escAttr(v.label)}">${esc(shortLabel)}</button>`;
          }).join('')
          + `</div>`;
      }).join('')
      + `</div>`
    : `<div class="picker-cli-empty">未检测到已安装的 CLI</div>`;
  const extraParts = [
    `<button type="button" class="picker-cli-extra" data-picker-extra="blank">`
      + `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M7.5 9.5l3 2.5-3 2.5M13 15h3.5"/></svg>`
      + `<span>空白终端</span></button>`,
  ];
  if (fromRunningRow && splitIds.length >= 2) {
    extraParts.push(
      `<button type="button" class="picker-cli-extra" data-picker-extra="split">`
        + `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M12 4.5v15"/></svg>`
        + `<span>并排分屏（${splitIds.length}）</span></button>`,
    );
  }
  if (fromRunningRow && registeredProject) {
    extraParts.push(
      `<button type="button" class="picker-cli-extra" data-picker-extra="orchestra">`
        + `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="7" cy="8" r="2.2"/><circle cx="17" cy="8" r="2.2"/><circle cx="12" cy="16.2" r="2.2"/><path d="M8.8 9.4l2.4 5.2M15.2 9.4l-2.4 5.2"/></svg>`
        + `<span>开协作</span></button>`,
    );
  }
  if (fromRunningRow && project.localPath) {
    extraParts.push(
      `<button type="button" class="picker-cli-extra" data-picker-extra="folder">`
        + `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/></svg>`
        + `<span>打开文件夹</span></button>`,
    );
  }
  const dangerParts = [];
  if (fromRunningRow && contextRow?.id) {
    const closeSuffix = options.group?.counts?.get(contextRow.tool) > 1 ? ` ${contextRow.index}` : '';
    const closeLabel = `${contextRow.tool || '终端'}${closeSuffix}`;
    dangerParts.push(
      `<button type="button" class="picker-cli-extra is-danger" data-picker-extra="close-session">`
        + `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M6 18L18 6M6 6l12 12"/></svg>`
        + `<span>关闭 ${esc(closeLabel)}</span></button>`,
    );
  }
  if (fromRunningRow && groupSessionIds.length >= 2) {
    dangerParts.push(
      `<button type="button" class="picker-cli-extra is-danger" data-picker-extra="close-group">`
        + `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M9 9.5l6 5M15 9.5l-6 5"/></svg>`
        + `<span>关闭该项目全部（${groupSessionIds.length}）</span></button>`,
    );
  }
  const closeRowHtml = dangerParts.length
    ? `<div class="picker-cli-sep"></div>${dangerParts.join('')}`
    : '';
  picker.innerHTML = headerHtml
    + cliListHtml
    + `<div class="picker-cli-sep"></div>`
    + extraParts.join('')
    + closeRowHtml;
  picker.classList.add('active');
  if (!wasOpen) void workspaceController?.setFloatingUiOpen('project-cli-picker', true);
  const pw = picker.offsetWidth || 224;
  const ph = picker.offsetHeight || 240;
  let left = 8;
  let top = 8;
  if (isAnchor) {
    const rect = anchorOrPoint.getBoundingClientRect();
    left = Math.max(8, Math.min(rect.right - pw, window.innerWidth - pw - 8));
    top = rect.bottom + ph + 10 > window.innerHeight
      ? Math.max(8, rect.top - ph - 6)
      : rect.bottom + 6;
  } else {
    const px = Number(anchorOrPoint?.x) || 8;
    const py = Number(anchorOrPoint?.y) || 8;
    left = Math.max(8, Math.min(px + 2, window.innerWidth - pw - 8));
    top = py + ph + 8 > window.innerHeight
      ? Math.max(8, py - ph - 4)
      : Math.max(8, py + 2);
  }
  picker.style.left = `${left}px`;
  picker.style.top = `${top}px`;

  picker.querySelectorAll('.card-cli-btn').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const cmd = btn.dataset.cmd;
      const forceNew = btn.dataset.forceNew === '1';
      closeProjectCliPicker();
      void openTerminal(project, cmd, { forceNew });
    };
  });
  picker.querySelectorAll('.picker-cli-variant').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const cmd = btn.dataset.variantCmd;
      const forceNew = btn.dataset.forceNew === '1';
      closeProjectCliPicker();
      void openTerminal(project, cmd, { forceNew });
    };
  });
  picker.querySelector('[data-picker-extra="blank"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeProjectCliPicker();
    void createSession({ cwd: project.localPath || '', name: project.name || '' });
  });
  picker.querySelector('[data-picker-extra="split"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeProjectCliPicker();
    splitProjectSessions(splitIds);
  });
  picker.querySelector('[data-picker-extra="orchestra"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeProjectCliPicker();
    if (registeredProject) void openOrchestraModal(registeredProject);
  });
  picker.querySelector('[data-picker-extra="folder"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeProjectCliPicker();
    if (project.localPath) {
      invoke('open_folder', { path: project.localPath }).catch(err => msg('打开失败: ' + err, 'error'));
    }
  });
  picker.querySelector('[data-picker-extra="close-session"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeProjectCliPicker();
    if (contextRow?.id) confirmCloseSession(contextRow.id);
  });
  picker.querySelector('[data-picker-extra="close-group"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeProjectCliPicker();
    confirmCloseSessions(groupSessionIds, {
      title: '关闭该项目全部终端',
      scopeLabel: `「${heading || project.name || '该项目'}」下的 ${groupSessionIds.length} 个终端`,
    });
  });
}

function closeProjectCliPicker() {
  if (!el.projectCliPicker) return;
  const wasOpen = el.projectCliPicker.classList.contains('active');
  el.projectCliPicker.classList.remove('active');
  projectCliPickerProjectId = '';
  if (projectCliPickerContextLine) {
    projectCliPickerContextLine.classList.remove('is-context-open');
    projectCliPickerContextLine = null;
  }
  document.querySelectorAll('.term-project-line.is-context-open').forEach(node => node.classList.remove('is-context-open'));
  if (wasOpen) void workspaceController?.setFloatingUiOpen('project-cli-picker', false);
}

let projectCtxTarget = null;
function openProjectCtxMenu(project, x, y) {
  closeTreeCtx();
  closeCliLaunchMenu();
  closeProjectCliPicker();
  closeTermTabCtxMenu();
  projectCtxTarget = project;
  const menu = el.projectCtxMenu;
  if (!menu) return;
  const wasOpen = menu.classList.contains('active');
  if (el.projectCtxCliBar && el.projectCtxCliSep) {
    if (installedCliIds === null) void refreshInstalledClis();
    const tools = installedCliTools(installedCliIds);
    const last = normalizeCliToolName(getProjectActivity(project.id)?.cli);
    if (tools.length) {
      el.projectCtxCliBar.hidden = false;
      el.projectCtxCliSep.hidden = false;
      el.projectCtxCliBar.innerHTML = `<div class="card-cli-row" data-cli-id="${escAttr(project.id)}">`
        + tools.map(tool => {
          const variants = cliLaunchVariants(tool.id);
          const hint = variants.length ? `；右键可选${variants.map(v => v.label).join('、')}` : '';
          return `<button type="button" class="card-cli-btn ctx-cli-pill${tool.id === last ? ' is-recent' : ''}" data-cmd="${escAttr(tool.id)}"${variants.length ? ' data-variants="1"' : ''} title="用 ${escAttr(tool.label)} 打开${escAttr(hint)}">`
            + `<i class="ws-cli-dot tool-${escAttr(tool.id)}" aria-hidden="true"></i>`
            + `<span>${esc(tool.id)}</span>`
            + `</button>`;
        }).join('')
        + `</div>`;
      el.projectCtxCliBar.querySelectorAll('.ctx-cli-pill').forEach(btn => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const cmd = btn.dataset.cmd;
          closeProjectCtxMenu();
          void openTerminal(project, cmd);
        };
      });
    } else {
      el.projectCtxCliBar.hidden = true;
      el.projectCtxCliSep.hidden = true;
      el.projectCtxCliBar.innerHTML = '';
    }
  }
  menu.classList.add('active');
  if (!wasOpen) void workspaceController?.setFloatingUiOpen('project-ctx-menu', true);
  const w = menu.offsetWidth || 200;
  const h = menu.offsetHeight || 220;
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - w - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - h - 8))}px`;
}
function closeProjectCtxMenu() {
  if (!el.projectCtxMenu) return;
  const wasOpen = el.projectCtxMenu.classList.contains('active');
  el.projectCtxMenu.classList.remove('active');
  projectCtxTarget = null;
  if (wasOpen) void workspaceController?.setFloatingUiOpen('project-ctx-menu', false);
}

function sameProjectSplitIdsForSession(id) {
  const session = sessions.get(id);
  const cwdKey = normalizeProjectMemoryCwd(session?.cwd);
  if (!cwdKey) return [];
  const rows = terminalNavigationRows().filter(r => r.cwd === cwdKey);
  return sessionsForProjectSplit({ allRows: rows }, id);
}

let termTabCtxSessionId = '';
let termTabCtxPoint = { x: 8, y: 8 };
function openTermTabCtxMenu(id, x, y) {
  const session = sessions.get(id);
  const menu = el.termTabCtxMenu;
  if (!session || !menu) return;
  closeTreeCtx();
  closeCliLaunchMenu();
  closeProjectCliPicker();
  closeProjectCtxMenu();
  termTabCtxSessionId = id;
  termTabCtxPoint = { x, y };
  const wasOpen = menu.classList.contains('active');
  const hasCwd = Boolean(session.cwd);
  const visibleIds = visibleTerminalSessionIds(terminalPaneAssignments);
  const canRemoveFromSplit = visibleIds.length > 1 && visibleIds.includes(id);
  const sameProjectIds = (!canRemoveFromSplit && id === activeSession)
    ? sameProjectSplitIdsForSession(id)
    : [];
  const splitItem = menu.querySelector('[data-action="split"]');
  const splitLabel = menu.querySelector('[data-tab-ctx-split-label]');
  if (splitItem) {
    if (canRemoveFromSplit) {
      splitItem.hidden = false;
      splitItem.dataset.splitMode = 'remove';
      if (splitLabel) splitLabel.textContent = '移出分屏';
    } else if (id === activeSession) {
      const canProjectSplit = sameProjectIds.length >= 2;
      splitItem.hidden = !canProjectSplit;
      splitItem.dataset.splitMode = canProjectSplit ? 'project' : '';
      if (splitLabel) splitLabel.textContent = `同项目并排分屏（${sameProjectIds.length}）`;
    } else {
      splitItem.hidden = sessions.size <= 1;
      splitItem.dataset.splitMode = 'side';
      if (splitLabel) splitLabel.textContent = '与当前并排分屏';
    }
  }
  const folderItem = menu.querySelector('[data-action="folder"]');
  const copyPathItem = menu.querySelector('[data-action="copy-path"]');
  const worktreeItem = menu.querySelector('[data-action="worktree"]');
  const pinLabel = menu.querySelector('[data-tab-ctx-pin-label]');
  if (pinLabel) pinLabel.textContent = pinnedSessionIds.has(id) ? '取消置顶' : '置顶标签';
  if (folderItem) folderItem.hidden = !hasCwd;
  if (copyPathItem) copyPathItem.hidden = !hasCwd;
  if (worktreeItem) worktreeItem.hidden = !hasCwd;
  const closeOthersItem = menu.querySelector('[data-action="close-others"]');
  if (closeOthersItem) closeOthersItem.hidden = filterClosableOtherTabs([...sessions.keys()], id, pinnedSessionIds).length === 0;

  menu.classList.add('active');
  if (!wasOpen) void workspaceController?.setFloatingUiOpen('term-tab-ctx-menu', true);
  const w = menu.offsetWidth || 176;
  const h = menu.offsetHeight || 200;
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - w - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - h - 8))}px`;
}
function closeTermTabCtxMenu() {
  if (!el.termTabCtxMenu) return;
  const wasOpen = el.termTabCtxMenu.classList.contains('active');
  el.termTabCtxMenu.classList.remove('active');
  termTabCtxSessionId = '';
  if (wasOpen) void workspaceController?.setFloatingUiOpen('term-tab-ctx-menu', false);
}

// 分组就地重命名：把名字 span 换成输入框，回车提交 / 点击外部或 Esc 取消（WKWebView 无原生 prompt）。
// 注意：macOS WKWebView 会在系统层吞掉 Esc，JS 永远收不到，所以不能把它当唯一取消路径——
// 失焦（点击外部）也必须走取消，否则用户在 Esc 失效的平台上根本没法放弃一次误改。
function startRenameGroup(groupEl, oldName) {
  const nameSpan = groupEl.querySelector(':scope > .ws-group-head > .ws-group-name');
  if (!nameSpan) return;
  const input = document.createElement('input');
  input.className = 'group-rename-input';
  input.value = oldName;
  nameSpan.replaceWith(input);
  input.focus();
  input.select();

  let finished = false;
  const finish = async (save) => {
    if (finished) return;
    finished = true;
    input.removeEventListener('keydown', onKey);
    input.removeEventListener('blur', onBlur);
    const newName = input.value.trim();
    if (save && newName && newName !== oldName) {
      try {
        await invoke('rename_group', { old: oldName, new: newName });
        if (activeProjectGroup === oldName) activeProjectGroup = newName;
        if (expandedSidebarGroups.has(oldName)) {
          expandedSidebarGroups.delete(oldName);
          expandedSidebarGroups.add(newName);
          writeExpandedGroups(localStorage, expandedSidebarGroups);
        }
        await load();
        return;
      } catch (e) {
        msg('重命名失败: ' + (e.message || e), 'error');
      }
    }
    renderWorkspaceProjectTree();
  };
  const onKey = (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  };
  const onBlur = () => finish(false);
  input.addEventListener('keydown', onKey);
  input.addEventListener('blur', onBlur);
  input.addEventListener('click', e => e.stopPropagation());
}

let installedCliIds = null;
let installedCliAt = 0;
let installedCliProbeRevision = 0;
let installedCliProbeRetries = 0;
let installedCliRetryTimer = null;
const INSTALLED_CLI_TTL_MS = 60_000;
const INSTALLED_CLI_MAX_RETRIES = 2;

function scheduleInstalledCliRetry() {
  clearTimeout(installedCliRetryTimer);
  installedCliRetryTimer = setTimeout(() => {
    installedCliRetryTimer = null;
    void refreshInstalledClis({ force: true });
  }, 500 * installedCliProbeRetries);
}

function cardCliButtonsHtml(project) {
  const last = normalizeCliToolName(getProjectActivity(project?.id)?.cli);
  return installedCliTools(installedCliIds).map(tool => {
    const recent = tool.id === last;
    const variants = cliLaunchVariants(tool.id);
    const hint = variants.length
      ? `；右键可选${variants.map(item => item.label).join('、')}`
      : '';
    return `<button type="button" class="card-cli-btn${recent ? ' is-recent' : ''}" data-cmd="${escAttr(tool.id)}"${variants.length ? ' data-variants="1"' : ''} title="打开 ${escAttr(tool.label)}，续上一次会话${escAttr(hint)}">`
      + `<span class="term-tab-tool tool-${esc(tool.id)}">${esc(tool.id)}</span>`
      + `</button>`;
  }).join('');
}

/** 这家 CLI 除默认之外的启动档（登记表的 launchVariants）；没有就空数组。 */
function cliLaunchVariants(toolId) {
  const tool = CLI_TOOLS.find(item => item.id === normalizeCliToolName(toolId));
  return Array.isArray(tool?.launchVariants) ? tool.launchVariants : [];
}

let cliLaunchMenuEl = null;

function closeCliLaunchMenu() {
  if (!cliLaunchMenuEl) return;
  cliLaunchMenuEl.remove();
  cliLaunchMenuEl = null;
  document.removeEventListener('mousedown', onCliLaunchMenuOutside, true);
  document.removeEventListener('keydown', onCliLaunchMenuKey, true);
  window.removeEventListener('blur', closeCliLaunchMenu);
  void workspaceController?.setFloatingUiOpen('cli-launch-menu', false);
}

function onCliLaunchMenuOutside(event) {
  if (cliLaunchMenuEl && !cliLaunchMenuEl.contains(event.target)) closeCliLaunchMenu();
}

function onCliLaunchMenuKey(event) {
  if (event.key !== 'Escape') return;
  event.stopPropagation();
  closeCliLaunchMenu();
}

/** 卡片色标右键：选这一档的启动方式。默认那项永远不带绕过参数。 */
function openCliLaunchMenu(project, toolId, x, y, { forceNew = false } = {}) {
  closeCliLaunchMenu();
  closeProjectCtxMenu();
  closeTermTabCtxMenu();
  closeProjectCliPicker();
  const tool = CLI_TOOLS.find(item => item.id === normalizeCliToolName(toolId)) || { id: toolId, label: toolId };
  const variants = cliLaunchVariants(tool.id);
  if (!variants.length) return;
  void workspaceController?.setFloatingUiOpen('cli-launch-menu', true);
  const items = [{ label: `以默认方式打开 ${tool.label}`, args: '', danger: false }].concat(variants);
  const menu = document.createElement('div');
  menu.className = 'cli-launch-menu';
  menu.innerHTML = items
    .map(item => `<button type="button" class="cli-launch-item${item.danger ? ' is-danger' : ''}" data-args="${escAttr(item.args)}">${esc(item.label)}</button>`)
    .join('');
  document.body.appendChild(menu);
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - rect.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - rect.height - 8))}px`;
  menu.querySelectorAll('.cli-launch-item').forEach(btn => {
    btn.onclick = () => {
      const args = btn.dataset.args;
      closeCliLaunchMenu();
      void openTerminal(project, args ? `${tool.id} ${args}` : tool.id, { forceNew });
    };
  });
  cliLaunchMenuEl = menu;
  document.addEventListener('mousedown', onCliLaunchMenuOutside, true);
  document.addEventListener('keydown', onCliLaunchMenuKey, true);
  window.addEventListener('blur', closeCliLaunchMenu);
}

function paintCardCliRows() {
  // 重绘时收掉可能还开着的启动档菜单，并刷新项目总览里的默认 CLI 分体按钮。
  closeCliLaunchMenu();
  if (centerView === 'projects') renderProjectsHub();
}

// 卡片色标的右键**必须走委托**：`render()` 会重建整列卡片、`paintCardCliRows()` 会重画每一行，
// 处理器挂在按钮上就会被后一次重绘冲掉——v1.7.0 起"右键时有时无"就是这么来的（左键由
// render() 也接了一次，所以只有右键会坏）。挂在 document 上一次，谁重绘都不影响。
document.addEventListener('contextmenu', event => {
  const btn = event.target?.closest?.('.card-cli-btn');
  if (!btn) return;
  const row = btn.closest('.card-cli-row[data-cli-id]');
  const project = projects.find(item => item.id === row?.dataset.cliId);
  // 没有启动档的家不吞右键，保持系统默认行为。
  if (!project || !cliLaunchVariants(btn.dataset.cmd).length) return;
  event.preventDefault();
  if (btn.dataset.forceNew === '1') {
    openCliLaunchMenu(project, btn.dataset.cmd, event.clientX, event.clientY, { forceNew: true });
  } else {
    openCliLaunchMenu(project, btn.dataset.cmd, event.clientX, event.clientY);
  }
});

async function refreshInstalledClis({ force = false } = {}) {
  if (!force && installedCliIds && Date.now() - installedCliAt < INSTALLED_CLI_TTL_MS) {
    paintCardCliRows();
    syncSessionHandoffButton();
    return installedCliIds;
  }
  // A pending retry is an older probe. If it fires while this forced request is
  // in flight it would advance the revision and discard this newer result,
  // briefly turning an installed CLI into “not installed”.
  if (force && installedCliRetryTimer !== null) {
    clearTimeout(installedCliRetryTimer);
    installedCliRetryTimer = null;
  }
  const revision = ++installedCliProbeRevision;
  try {
    // 探测的是终端里真正的命令名（Windows 上 Command Code 是 `cmdc`，`cmd` 被系统占用）。
    const found = await invoke('list_installed_clis', { names: CLI_TOOL_IDS.map(id => cliCommandName(id)) });
    if (revision !== installedCliProbeRevision) return null;
    const detected = normalizeInstalledCliIds(found);
    // Login-shell startup can fail transiently while the app itself is still
    // opening. Do not turn one empty probe into a false “not installed” state.
    if (!detected.length && installedCliProbeRetries < INSTALLED_CLI_MAX_RETRIES) {
      installedCliProbeRetries += 1;
      installedCliAt = 0;
      scheduleInstalledCliRetry();
      return null;
    }
    installedCliIds = detected;
  } catch (_) {
    if (revision !== installedCliProbeRevision) return null;
    // 探测失败不能谎报“全部已安装”；保留上一次成功结果，
    // 首次启动则先有界重试，多次失败后才安全显示为空。
    if (installedCliProbeRetries < INSTALLED_CLI_MAX_RETRIES) {
      installedCliProbeRetries += 1;
      installedCliAt = 0;
      scheduleInstalledCliRetry();
      return null;
    }
    installedCliIds ??= [];
    installedCliAt = 0;
    paintCardCliRows();
    syncSessionHandoffButton();
    return installedCliIds;
  }
  clearTimeout(installedCliRetryTimer);
  installedCliRetryTimer = null;
  installedCliProbeRetries = 0;
  installedCliAt = Date.now();
  paintCardCliRows();
  syncSessionHandoffButton();
  return installedCliIds;
}

const projectSessionCache = new Map();
const projectSessionHistoryLoader = createProjectSessionHistoryLoader(
  path => invoke('list_project_sessions', { path }),
);
const projectSessionLoads = projectSessionHistoryLoader.pending;
const projectSessionQueries = new Map();
const sessionRailHistoryByCwd = new Map();
// 卡片与左侧会话条共用一次磁盘读取；同 cwd 不各发一遍 IPC。
const sessionRailLoads = projectSessionLoads;
let sessionRailRevision = 0;
let sessionRailModel = null;
let sessionPreviewContext = null;
let projectKitOpening = null;
const sessionHandoffGate = createLatestRequestGate();
let sessionHandoffContext = null;
let sessionHandoffBusy = false;
let sessionHandoffContentDirty = false;
let sessionHandoffOperation = null;

function listLiveTerminals() {
  return [...sessions.entries()].map(([id, session]) => ({
    id,
    cwd: session.cwd,
    tool: session.tool,
    status: session.status,
    name: session.name,
    startedAt: session.startedAt,
  }));
}

function findProjectByCwd(cwd) {
  return projects.find(project => sameProjectCwd(project.localPath, cwd)) || null;
}

function cacheProjectSessionHistory(cwd, history) {
  const key = normalizeProjectMemoryCwd(cwd);
  if (!key) return;
  sessionRailHistoryByCwd.set(key, history);
  const project = findProjectByCwd(key);
  if (project) projectSessionCache.set(project.id, history);
}

async function loadProjectSessionHistory(cwd) {
  const history = await projectSessionHistoryLoader.load(cwd);
  cacheProjectSessionHistory(cwd, history);
  return history;
}

function invalidateProjectSessionHistory(cwd) {
  const key = projectSessionHistoryLoader.invalidate(cwd);
  if (!key) return '';
  sessionRailHistoryByCwd.delete(key);
  const project = findProjectByCwd(key);
  if (project) projectSessionCache.delete(project.id);
  return key;
}

function invalidateTerminalProjectSessionHistory(session) {
  if (!session || session.historyCacheInvalidated || session.status === 'failed') return '';
  const tool = normalizeCliToolName(session.tool);
  if (!tool || !isRailCliTool(tool) || !normalizeProjectMemoryCwd(session.cwd)) return '';
  session.historyCacheInvalidated = true;
  return invalidateProjectSessionHistory(session.cwd);
}

function reloadVisibleProjectSessionHistory(cwd) {
  const key = normalizeProjectMemoryCwd(cwd);
  if (!key) return;
  const visibleCwd = (activeSession && sessions.get(activeSession)?.cwd) || treeRoot || '';
  if (sameProjectCwd(visibleCwd, key)) void syncSessionRail(key);
}

function projectTabName(cwd, fallback = '') {
  return String(findProjectByCwd(cwd)?.name || fallback || '').trim();
}

const historyOpenGate = createHistoryActionGate(1500);
const historyPreviewGate = createHistoryActionGate(1200);
let sessionPreviewRevision = 0;

function historyActionKey(project, session) {
  return `${project?.id || ''}:${historySessionKey(session?.tool, session?.id)}`;
}

function openHistorySession(project, session) {
  if (session.runningId && sessions.has(session.runningId)) {
    activateSession(session.runningId);
    return;
  }
  const autoCmd = resumeCliCommand(session.tool, session.id);
  if (!autoCmd) {
    msg('还不支持续接这个工具的历史会话', 'info');
    return;
  }
  // 体积越过窗口、且这家 CLI 的"历史就是下一轮上下文"时续接必然换来一次超限报错：
  // 先问一句，改成新开终端。只提示不拦的那些家（转录只增日志 + 自己压缩）直接续。
  if (sessionBudgetBlocks(session.budget)) {
    const badge = sessionBudgetBadge(session.budget);
    const label = CLI_TOOLS.find(item => item.id === normalizeCliToolName(session.tool))?.label || session.tool;
    showConfirm({
      title: '这条会话已经很大',
      message: `${badge?.title || '体积已经超过登记窗口'}。\n\n续接很可能直接失败，改为新开一个 ${label} 终端并带上最近对话摘要吗？旧会话保持不动。`,
      confirmText: '带摘要新开',
      danger: false,
      onConfirm: () => openFreshSessionForTool(project, session),
    });
    return;
  }
  // 双击续接按钮会连开两个终端；同一条会话短时间内只放行一次。
  if (!historyOpenGate.allow(historyActionKey(project, session))) return;
  recordProjectActivity(project.id, autoCmd);
  void createSession({ cwd: project.localPath, name: project.name, autoCmd });
}

/** 超窗轮换只读原转录，在同家新终端注入有界交接，不续接/截断原会话。 */
async function openFreshSessionForTool(project, source) {
  const tool = normalizeCliToolName(source?.tool);
  if (!CLI_TOOL_IDS.includes(tool) || !source?.id || !project?.localPath) return;
  if (!historyOpenGate.allow(historyActionKey(project, source))) return;
  const openingToken = beginProjectToolOpening();
  if (!openingToken) { msg('正在打开另一组终端，请稍后再试', 'info'); return; }
  const terminalState = captureTerminalPaneState();
  let createdId = '';
  try {
    const [preview, context] = await Promise.all([
      invoke('preview_session_handoff', { path: project.localPath, sourceTool: tool, id: source.id }),
      invoke('project_context', { path: project.localPath }),
    ]);
    const content = buildSessionHandoffMarkdown({ project, sourceTool: tool, targetTool: tool, preview, context });
    const validation = validateSessionHandoffContent(content);
    if (!validation.valid) throw new Error(validation.error);
    const handoff = await invoke('write_session_handoff', { path: project.localPath, content });
    // Only a bare registered executable: never reuse source resume/yolo flags.
    createdId = await createProjectToolSession(project, cliCommandName(tool), {
      initialPrompt: handoffLaunchPrompt(handoff.relativePath, tool, tool),
    });
    const created = sessions.get(createdId);
    if (!created?.restorable || created.status !== 'running'
      || normalizeCliToolName(created.tool) !== tool || !sameProjectCwd(created.cwd, project.localPath)) {
      throw new Error('新终端启动失败');
    }
    activateSession(createdId);
    msg('已请求携带摘要启动，请在终端确认助手状态；旧会话保持不动', 'info');
  } catch (error) {
    if (createdId) {
      try { await rollbackCreatedSessions([createdId], terminalState); }
      catch (_) { appLog('warn', '会话轮换失败后新终端清理失败'); }
    }
    msg(`新会话轮换失败：${error?.message || error}`, 'error');
  } finally {
    releaseProjectToolOpening(openingToken);
  }
}

function closeSessionPreview() {
  sessionPreviewContext = null;
  // 在途预览的结果不能再回写：关掉弹窗后它已经不是当前上下文了。
  sessionPreviewRevision += 1;
  // 「关掉预览马上再点同一条」是正常操作，不该被自己的双击去重挡下。
  historyPreviewGate.reset();
  el.sessionPreview?.classList.remove('active');
}

function resumePreviewedSession() {
  const context = sessionPreviewContext;
  closeSessionPreview();
  if (context?.project && context.session) openHistorySession(context.project, context.session);
}

async function previewHistorySession(project, session) {
  if (!project.localPath) {
    msg('这个项目没有本地路径', 'info');
    return;
  }
  // 双击预览按钮不重复请求同一条。
  if (!historyPreviewGate.allow(historyActionKey(project, session))) return;
  const revision = ++sessionPreviewRevision;
  try {
    const preview = await invoke('preview_project_session', {
      path: project.localPath,
      tool: session.tool,
      id: session.id,
    });
    // 快速连点两条时，先发出的旧请求不能覆盖后点的那条。
    if (revision !== sessionPreviewRevision) return;
    sessionPreviewContext = { project, session: { ...session, title: preview.title || session.title } };
    el.sessionPreviewTitle.textContent = preview.title || session.title || '会话预览';
    const when = preview.atMs ? relTimeFromMs(preview.atMs) : '';
    el.sessionPreviewMeta.innerHTML = `<span class="term-tab-tool tool-${esc(session.tool)}">${esc(session.tool)}</span>`
      + (when ? `<span>${esc(when)}</span>` : '');
    el.sessionPreviewBody.textContent = preview.body || preview.title || '这条会话没有可预览的正文';
    el.sessionPreviewOpen.textContent = session.runningId ? '回到终端' : '续接';
    el.sessionPreview.classList.add('active');
  } catch (error) {
    if (revision !== sessionPreviewRevision) return;
    msg('预览失败：' + (error?.message || error), 'error');
  }
}

function deleteHistorySession(project, session) {
  const runningHint = session.runningId
    ? '\n对应终端仍在运行，删的是磁盘记录，不会关掉终端。'
    : '';
  showConfirm({
    title: '删除历史会话',
    message: `确定删除 ${session.tool} 的「${session.title}」吗？这会从该工具的本地记录里移除，不可恢复。${runningHint}`,
    confirmText: '删除',
    danger: true,
    onConfirm: async () => {
      try {
        await invoke('delete_project_session', {
          path: project.localPath,
          tool: session.tool,
          id: session.id,
        });
        invalidateProjectSessionHistory(project.localPath);
        if (sameProjectCwd(treeRoot, project.localPath)) void syncSessionRail(project.localPath);
        msg('已删除历史会话', 'success');
      } catch (error) {
        msg('删除失败：' + (error?.message || error), 'error');
      }
    },
  });
}

function refreshExpandedHistoryCards() {
  refreshSessionRailView();
}

function applyProjectKitLayout(sessionIds, force = false) {
  const ids = sessionIds.filter(id => sessions.has(id));
  if (!ids.length) return;
  if (!force && fileEditorSaving) {
    msg('文件正在保存，请稍候', 'info');
    return;
  }
  if (!force && isFileEditorDirty()) {
    showConfirm({
      title: '放弃未保存修改？',
      message: `对 ${previewTextState.name} 的修改尚未保存，切换分屏布局会丢失这些修改。`,
      confirmText: '放弃并切换',
      danger: true,
      onConfirm: () => applyProjectKitLayout(ids, true),
    });
    return;
  }
  if (termEl.preview.classList.contains('active')) closePreview(true);
  const layout = ids.length >= 4 ? 'grid' : PROJECT_KIT_LAYOUT;
  terminalPaneLayout = layout;
  terminalPaneAssignments = reconcileTerminalPanes({
    assignments: ids,
    sessionIds: [...sessions.keys()],
    activeSessionId: ids[0],
    layout,
    fill: false,
  });
  activeSession = ids[0];
  const active = sessions.get(activeSession);
  if (centerView !== 'terminal') setCenterView('terminal');
  if (active && active.cwd !== treeRoot) renderTree(active.cwd);
  renderTerminalPaneLayout();
  persistSessionLayout();
  if (active) {
    requestAnimationFrame(() => {
      fitSession(activeSession);
      active.term.focus();
    });
  }
}

function splitProjectSessions(sessionIds, force = false) {
  const ids = (Array.isArray(sessionIds) ? sessionIds : [])
    .filter(id => sessions.has(id) && !sessionCloseCoordinator.isClosing(id))
    .slice(0, 4);
  if (!ids.length) return;
  if (ids.length === 1) {
    activateSession(ids[0], force);
    return;
  }
  if (!force && fileEditorSaving) {
    msg('文件正在保存，请稍候', 'info');
    return;
  }
  if (!force && isFileEditorDirty()) {
    showConfirm({
      title: '放弃未保存修改？',
      message: `对 ${previewTextState.name} 的修改尚未保存，切换到并排分屏会丢失这些修改。`,
      confirmText: '放弃并分屏',
      danger: true,
      onConfirm: () => splitProjectSessions(ids, true),
    });
    return;
  }
  const layout = splitLayoutForSessionCount(ids.length);
  terminalPaneLayout = layout;
  terminalPaneAssignments = reconcileTerminalPanes({
    assignments: ids,
    sessionIds: [...sessions.keys()],
    activeSessionId: ids[0],
    layout,
    fill: false,
  });
  activeSession = ids[0];
  const active = sessions.get(activeSession);
  if (active) active.tabLastUsed = ++tabUseSequence;
  closePreview(true);
  if (centerView !== 'terminal') setCenterView('terminal');
  if (active && active.cwd !== treeRoot) renderTree(active.cwd);
  else refreshSessionRailView();
  renderTerminalPaneLayout();
  syncSessionHandoffButton();
  renderWorkspaceProjectTree();
  persistSessionLayout();
  if (active) {
    clearAttention(activeSession);
    characterTheme.setState(active.status === 'exited' ? 'rest' : 'idle');
    requestAnimationFrame(() => {
      fitSession(activeSession);
      active.term.focus();
    });
  }
}

function openSessionInSplitPane(id, force = false) {
  const target = sessions.get(id);
  if (!target || sessionCloseCoordinator.isClosing(id)) return;
  if (!activeSession || activeSession === id) {
    activateSession(id, force);
    return;
  }
  if (!force && fileEditorSaving) {
    msg('文件正在保存，请稍候', 'info');
    return;
  }
  if (!force && isFileEditorDirty()) {
    showConfirm({
      title: '放弃未保存修改？',
      message: `对 ${previewTextState.name} 的修改尚未保存，并排分屏会丢失这些修改。`,
      confirmText: '放弃并分屏',
      danger: true,
      onConfirm: () => openSessionInSplitPane(id, true),
    });
    return;
  }
  const next = assignSideBySidePane({
    assignments: terminalPaneAssignments,
    activeSessionId: activeSession,
    layout: terminalPaneLayout,
  }, id);
  terminalPaneLayout = next.layout;
  terminalPaneAssignments = next.assignments;
  activeSession = next.activeSessionId;
  target.tabLastUsed = ++tabUseSequence;
  closePreview(true);
  if (centerView !== 'terminal') setCenterView('terminal');
  if (target.cwd !== treeRoot) renderTree(target.cwd);
  else refreshSessionRailView();
  renderTerminalPaneLayout();
  syncSessionHandoffButton();
  renderWorkspaceProjectTree();
  clearAttention(id);
  characterTheme.setState(target.status === 'exited' ? 'rest' : 'idle');
  persistSessionLayout();
  requestAnimationFrame(() => {
    fitSession(id);
    if (id === activeSession && $('terminal-switcher-panel').hidden) target.term.focus();
  });
}

function jumpToNextAttentionSession() {
  const nextId = nextAttentionSessionId(terminalNavigationRows(), activeSession);
  if (!nextId) {
    msg('当前没有待处理的终端', 'info');
    return false;
  }
  activateSession(nextId);
  return true;
}

function cycleTerminalSession(delta) {
  const ids = [...sessions.keys()];
  const nextId = adjacentSessionId(ids, activeSession, delta);
  if (!nextId) return false;
  activateSession(nextId);
  return true;
}

async function fetchProjectSessions(project) {
  if (!project?.localPath) return { groups: [] };
  const cached = (project.id ? projectSessionCache.get(project.id) : null) || getSessionRailHistory(project.localPath);
  if (cached) {
    if (project.id) projectSessionCache.set(project.id, cached);
    return cached;
  }
  const history = await loadProjectSessionHistory(project.localPath);
  if (sameProjectCwd(treeRoot, project.localPath)) refreshSessionRailView();
  return history;
}

function beginProjectToolOpening() {
  if (projectKitOpening) return null;
  const token = Symbol('project-tool-opening');
  projectKitOpening = token;
  return token;
}

function releaseProjectToolOpening(token) {
  if (projectKitOpening === token) projectKitOpening = null;
}

async function createProjectToolSession(project, autoCmd, { initialPrompt = '' } = {}) {
  recordProjectActivity(project.id, autoCmd);
  return createSession({ cwd: project.localPath, name: project.name, autoCmd, initialPrompt });
}

function activeSessionHandoffContext() {
  const id = activeSession;
  const session = id ? sessions.get(id) : null;
  const running = session?.status === 'running'
    && !sessionCloseCoordinator.isClosing(id);
  const sourceTool = running ? normalizeCliToolName(session.tool) : '';
  const project = running ? findProjectByCwd(session.cwd) : null;
  return { id, session, running, sourceTool, project };
}

function sessionHandoffTargets(sourceTool) {
  return handoffTargetTools(installedCliIds, sourceTool);
}

function syncSessionHandoffButton() {
  if (!termEl?.handoffBtn) return;
  const current = activeSessionHandoffContext();
  const availability = sessionHandoffAvailability({
    running: current.running,
    sourceTool: current.sourceTool,
    hasProject: Boolean(current.project),
    busy: sessionHandoffBusy,
  });
  termEl.handoffBtn.disabled = !availability.enabled;
  termEl.handoffBtn.classList.toggle('is-ready', availability.enabled);
  termEl.handoffBtn.title = availability.title;
  if (el.sessionHandoff?.classList.contains('active')) {
    const sameSource = sessionHandoffContext
      && sessionHandoffContext.sourceSessionId === current.id
      && sessionHandoffContext.sourceTool === current.sourceTool
      && sessionHandoffContext.project.id === current.project?.id;
    if (!sameSource && !sessionHandoffBusy) closeSessionHandoff(false);
  }
}

function selectedSessionHandoffTarget() {
  return el.sessionHandoffTargets
    ?.querySelector('input[name="session-handoff-target"]:checked')?.value || '';
}

function setSessionHandoffBusy(busy) {
  sessionHandoffBusy = Boolean(busy);
  if (el.sessionHandoffContent) el.sessionHandoffContent.disabled = sessionHandoffBusy;
  if (el.sessionHandoffClose) el.sessionHandoffClose.disabled = sessionHandoffBusy;
  if (el.sessionHandoffCancel) el.sessionHandoffCancel.disabled = sessionHandoffBusy;
  el.sessionHandoffTargets?.querySelectorAll('input').forEach(input => {
    input.disabled = sessionHandoffBusy;
  });
  if (el.sessionHandoffStart) {
    el.sessionHandoffStart.disabled = sessionHandoffBusy
      || !sessionHandoffContext?.preview
      || !el.sessionHandoffContent.value.trim();
    if (sessionHandoffBusy) {
      el.sessionHandoffStart.textContent = '正在交接…';
    } else if (sessionHandoffContext) {
      const target = sessionHandoffContext.targetTool;
      const label = CLI_TOOLS.find(tool => tool.id === target)?.label || target;
      el.sessionHandoffStart.textContent = `交给 ${label}`;
      syncSessionHandoffDraftState();
    }
  }
  syncSessionHandoffButton();
}

function syncSessionHandoffDraftState() {
  const validation = validateSessionHandoffContent(el.sessionHandoffContent?.value || '');
  const count = sessionHandoffContext?.preview?.messages?.length || 0;
  if (el.sessionHandoffStatus) {
    el.sessionHandoffStatus.textContent = validation.error
      || `${count} 条最近对话 · ${validation.bytes}/${SESSION_HANDOFF_FILE_MAX_BYTES} 字节`;
    el.sessionHandoffStatus.classList.toggle('is-error', !validation.valid);
  }
  if (!sessionHandoffBusy && el.sessionHandoffStart) {
    el.sessionHandoffStart.disabled = !sessionHandoffContext?.preview || !validation.valid;
  }
  return validation;
}

function sessionHandoffTargetPickHtml(tool, selected) {
  return `<label class="orchestra-pick">`
    + `<input type="radio" name="session-handoff-target" value="${escAttr(tool.id)}"${tool.id === selected ? ' checked' : ''} />`
    + `<span class="term-tab-tool tool-${escAttr(tool.id)}">${esc(tool.id)}</span>`
    + `<span>${esc(tool.label)}</span>`
    + `</label>`;
}

function rebuildSessionHandoffContent() {
  if (!sessionHandoffContext?.preview || !sessionHandoffContext?.workspace) return;
  const targetTool = sessionHandoffContext.targetTool;
  const previousTarget = sessionHandoffContext.previousTargetTool;
  if (sessionHandoffContentDirty && previousTarget && previousTarget !== targetTool) {
    const previousLabel = CLI_TOOLS.find(tool => tool.id === previousTarget)?.label || previousTarget;
    const nextLabel = CLI_TOOLS.find(tool => tool.id === targetTool)?.label || targetTool;
    el.sessionHandoffContent.value = el.sessionHandoffContent.value.replace(
      new RegExp(`^- 接手：${previousLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'),
      `- 接手：${nextLabel}`,
    );
  } else {
    el.sessionHandoffContent.value = buildSessionHandoffMarkdown({
      project: sessionHandoffContext.project,
      sourceTool: sessionHandoffContext.sourceTool,
      targetTool,
      preview: sessionHandoffContext.preview,
      context: sessionHandoffContext.workspace,
    });
    sessionHandoffContentDirty = false;
  }
  sessionHandoffContext.previousTargetTool = targetTool;
  const targetLabel = CLI_TOOLS.find(tool => tool.id === targetTool)?.label || targetTool;
  el.sessionHandoffStart.textContent = `交给 ${targetLabel}`;
  syncSessionHandoffDraftState();
}

function renderSessionHandoffTargets(targets, selected) {
  el.sessionHandoffTargets.innerHTML = targets
    .map(tool => sessionHandoffTargetPickHtml(tool, selected))
    .join('');
  el.sessionHandoffTargets.querySelectorAll('input').forEach(input => {
    input.onchange = () => {
      if (!input.checked || !sessionHandoffContext) return;
      sessionHandoffContext.targetTool = input.value;
      rebuildSessionHandoffContent();
    };
  });
}

function closeSessionHandoff(restoreButtonFocus = true, { force = false } = {}) {
  if (sessionHandoffBusy && !force) return false;
  const wasOpen = el.sessionHandoff?.classList.contains('active');
  sessionHandoffGate.invalidate();
  sessionHandoffOperation = null;
  sessionHandoffContext = null;
  sessionHandoffContentDirty = false;
  el.sessionHandoff?.classList.remove('active');
  termEl?.handoffBtn?.classList.remove('active');
  termEl?.handoffBtn?.setAttribute('aria-expanded', 'false');
  // setSessionHandoffBusy 会同步交接按钮；必须先清空上下文并关闭弹窗，
  // 否则活动终端已切到接手 CLI 时，同步逻辑会再次进入本函数并递归爆栈。
  setSessionHandoffBusy(false);
  if (wasOpen && restoreButtonFocus) requestAnimationFrame(() => termEl.handoffBtn?.focus());
  return true;
}

async function openSessionHandoff() {
  const initial = activeSessionHandoffContext();
  if (!initial.project || !CLI_TOOL_IDS.includes(initial.sourceTool)) {
    msg('请先切到已登记项目的运行中 CLI 终端', 'info');
    return;
  }
  const request = sessionHandoffGate.begin();
  closeSnippetMenu();
  closeMemoryMenu();
  closeThemeMenu();
  closeTerminalLayoutMenu();
  closeFontMenu();
  await refreshInstalledClis({ force: true });
  if (!sessionHandoffGate.isCurrent(request)) return;
  const current = activeSessionHandoffContext();
  if (current.id !== initial.id
    || current.sourceTool !== initial.sourceTool
    || current.project?.id !== initial.project.id) return;
  const targets = sessionHandoffTargets(current.sourceTool);
  if (!targets.length) {
    msg('没有检测到可接手的其他 CLI', 'info');
    return;
  }
  const targetTool = targets[0].id;
  sessionHandoffContext = {
    sourceSessionId: current.id,
    sourceTool: current.sourceTool,
    project: current.project,
    targetTool,
    previousTargetTool: targetTool,
    preview: null,
    workspace: null,
  };
  sessionHandoffContentDirty = false;
  renderSessionHandoffTargets(targets, targetTool);
  const sourceLabel = CLI_TOOLS.find(tool => tool.id === current.sourceTool)?.label || current.sourceTool;
  el.sessionHandoffSource.textContent = `正在读取 ${sourceLabel} 最新会话…`;
  el.sessionHandoffSource.classList.remove('is-error');
  el.sessionHandoffStatus.textContent = '准备中';
  el.sessionHandoffStatus.classList.remove('is-error');
  el.sessionHandoffContent.value = '';
  el.sessionHandoffContent.disabled = true;
  el.sessionHandoffStart.disabled = true;
  el.sessionHandoffStart.textContent = `交给 ${CLI_TOOLS.find(tool => tool.id === targetTool)?.label || targetTool}`;
  el.sessionHandoff.classList.add('active');
  termEl.handoffBtn.classList.add('active');
  termEl.handoffBtn.setAttribute('aria-expanded', 'true');

  try {
    invalidateProjectSessionHistory(current.project.localPath);
    const [history, workspace] = await Promise.all([
      loadProjectSessionHistory(current.project.localPath),
      invoke('project_context', { path: current.project.localPath }),
    ]);
    if (!sessionHandoffGate.isCurrent(request)) return;
    const latest = latestHandoffSession(history.groups, current.sourceTool);
    if (!latest) throw new Error(`没有找到这个项目的 ${sourceLabel} 历史会话`);
    const preview = await invoke('preview_session_handoff', {
      path: current.project.localPath,
      sourceTool: current.sourceTool,
      id: latest.id,
    });
    if (!sessionHandoffGate.isCurrent(request)) return;
    sessionHandoffContext.preview = preview;
    sessionHandoffContext.workspace = workspace;
    const at = preview.sourceAtMs ? new Date(preview.sourceAtMs).toLocaleString('zh-CN', { hour12: false }) : '';
    el.sessionHandoffSource.textContent = `${sourceLabel} 最新磁盘会话 · ${preview.sourceTitle || latest.title}${at ? ` · ${at}` : ''}`;
    el.sessionHandoffStatus.textContent = `${preview.messages?.length || 0} 条最近对话，可编辑`;
    el.sessionHandoffStatus.classList.remove('is-error');
    el.sessionHandoffContent.disabled = false;
    rebuildSessionHandoffContent();
    el.sessionHandoffContent.focus();
    el.sessionHandoffContent.setSelectionRange(0, 0);
  } catch (error) {
    if (!sessionHandoffGate.isCurrent(request)) return;
    el.sessionHandoffSource.textContent = error?.message || String(error);
    el.sessionHandoffSource.classList.add('is-error');
    el.sessionHandoffStatus.textContent = '读取失败';
    el.sessionHandoffStart.disabled = true;
  }
}

async function startSessionHandoff() {
  const context = sessionHandoffContext;
  const current = activeSessionHandoffContext();
  const targetTool = selectedSessionHandoffTarget();
  const content = el.sessionHandoffContent.value.trim();
  if (!context || sessionHandoffBusy || !context.preview) return;
  if (current.id !== context.sourceSessionId
    || current.sourceTool !== context.sourceTool
    || current.project?.id !== context.project.id) {
    msg('来源终端已变化，请重新打开交接', 'error');
    closeSessionHandoff();
    return;
  }
  if (!sessionHandoffTargets(context.sourceTool).some(tool => tool.id === targetTool)) {
    msg('目标 CLI 当前不可用', 'error');
    return;
  }
  const validation = validateSessionHandoffContent(content);
  if (!validation.valid) {
    msg(validation.error, 'info');
    syncSessionHandoffDraftState();
    el.sessionHandoffContent.focus();
    return;
  }
  const openingToken = beginProjectToolOpening();
  if (!openingToken) {
    msg('正在打开另一组终端，请稍后再试', 'info');
    return;
  }
  const operation = Object.freeze({ context, openingToken });
  sessionHandoffOperation = operation;
  setSessionHandoffBusy(true);
  const terminalState = captureTerminalPaneState();
  let createdId = '';
  try {
    const handoff = await invoke('write_session_handoff', {
      path: context.project.localPath,
      content,
    });
    if (sessionHandoffOperation !== operation) throw new Error('交接任务已失效');
    const prompt = handoffLaunchPrompt(
      handoff.relativePath,
      context.sourceTool,
      targetTool,
    );
    // These adapters accept a native initial message. Do not race their TUI
    // initialization by typing into a PTY after a fixed delay.
    const nativePrompt = ['opencode', 'mimo', 'cmd', 'pi', 'kilo'].includes(targetTool);
    createdId = await createProjectToolSession(context.project, cliCommandName(targetTool),
      nativePrompt ? { initialPrompt: prompt } : undefined);
    if (sessionHandoffOperation !== operation) throw new Error('交接任务已失效');
    const created = sessions.get(createdId);
    if (!created
      || !created.restorable
      || created.status === 'failed'
      || created.status === 'exited'
      || normalizeCliToolName(created.tool) !== targetTool
      || !sameProjectCwd(created.cwd, context.project.localPath)) {
      throw new Error('目标终端启动失败');
    }
    if (!nativePrompt && !await injectToSession(createdId, prompt)) throw new Error('交接提示写入失败');
    const targetLabel = CLI_TOOLS.find(tool => tool.id === targetTool)?.label || targetTool;
    closeSessionHandoff(false, { force: true });
    activateSession(createdId);
    invalidateProjectSessionHistory(context.project.localPath);
    reloadVisibleProjectSessionHistory(context.project.localPath);
    const sourceLabel = CLI_TOOLS.find(tool => tool.id === context.sourceTool)?.label || context.sourceTool;
    msg(nativePrompt
      ? `交接提示已随启动参数交给 ${targetLabel}，请在目标终端确认；${sourceLabel} 原会话仍保留`
      : `已交给 ${targetLabel}，${sourceLabel} 原会话仍保留`, nativePrompt ? 'info' : 'success');
  } catch (error) {
    let rollbackError = '';
    if (createdId) {
      try {
        await rollbackCreatedSessions([createdId], terminalState);
      } catch (rollback) {
        rollbackError = `；终端清理失败：${rollback?.message || rollback}`;
      }
    }
    msg(`交接失败：${error?.message || error}${rollbackError}`, 'error');
  } finally {
    releaseProjectToolOpening(openingToken);
    if (sessionHandoffOperation === operation) {
      sessionHandoffOperation = null;
      if (sessionHandoffContext === context) setSessionHandoffBusy(false);
    }
  }
}

let orchestraProject = null;
let activeOrchestra = null;
let orchestraSending = false;
let orchestraDraftConfig = null;
const orchestraModalGate = createLatestRequestGate();
const ORCHESTRA_CONFIG_STORAGE_KEY = 'orchestra-config-v1';

function orchestraInstalledKit() {
  return installedCliTools(installedCliIds).map(tool => tool.id);
}

function readOrchestraConfig(kit) {
  if (!kit.length) return { brain: '', workers: [], kit: [] };
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(ORCHESTRA_CONFIG_STORAGE_KEY) || 'null');
  } catch (_) {}
  const savedWorkers = Array.isArray(saved?.workers) ? saved.workers : undefined;
  const normalized = normalizeOrchestraConfig({
    brain: saved?.brain,
    workers: savedWorkers,
    kit,
  });
  return savedWorkers?.length && !normalized.workers.length
    ? normalizeOrchestraConfig({ brain: normalized.brain, kit })
    : normalized;
}

function saveOrchestraConfig(config) {
  try {
    localStorage.setItem(ORCHESTRA_CONFIG_STORAGE_KEY, JSON.stringify({
      version: 1,
      brain: config.brain,
      workers: config.workers,
    }));
  } catch (_) {}
}

function selectedOrchestraBrain() {
  return document.querySelector('input[name="orchestra-brain"]:checked')?.value || DEFAULT_ORCHESTRA_BRAIN;
}

function selectedOrchestraWorkers() {
  return [...document.querySelectorAll('input[name="orchestra-worker"]:checked')]
    .map(input => input.value);
}

function syncOrchestraWorkersHint(config = orchestraDraftConfig) {
  if (!el.orchestraWorkersHint) return;
  const workers = config?.workers || [];
  el.orchestraWorkersHint.classList.toggle('is-empty', workers.length === 0);
  el.orchestraWorkersHint.textContent = workers.length
    ? `已选 ${workers.length} 个：${workers.map(orchestraToolLabel).join(' · ')}`
    : '至少选择 1 个终端';
}

function orchestraPickHtml(tool, role, config) {
  const isBrain = tool.id === config.brain;
  const disabled = role === 'worker' && isBrain;
  const checked = role === 'brain' ? isBrain : config.workers.includes(tool.id);
  const name = role === 'brain' ? 'orchestra-brain' : 'orchestra-worker';
  const type = role === 'brain' ? 'radio' : 'checkbox';
  const reason = isBrain && role === 'worker' ? '已选为大脑' : '';
  return `<label class="orchestra-pick${disabled ? ' is-disabled' : ''}"${reason ? ` title="${escAttr(reason)}"` : ''}>`
    + `<input type="${type}" name="${name}" value="${escAttr(tool.id)}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''} />`
    + `<span>${esc(tool.label)}</span>`
    + `</label>`;
}

function renderOrchestraPicks(config) {
  orchestraDraftConfig = config;
  const availableTools = installedCliTools(config.kit);
  const empty = '<span class="orchestra-tools-empty">未检测到已安装的 CLI</span>';
  if (el.orchestraBrainPicks) {
    el.orchestraBrainPicks.innerHTML = availableTools.length
      ? availableTools.map(tool => orchestraPickHtml(tool, 'brain', config)).join('')
      : empty;
    el.orchestraBrainPicks.querySelectorAll('input:not(:disabled)').forEach(input => {
      input.onchange = () => {
        const previousBrain = orchestraDraftConfig.brain;
        const nextBrain = input.value;
        const selected = new Set(orchestraDraftConfig.workers);
        selected.delete(nextBrain);
        if (previousBrain && previousBrain !== nextBrain && orchestraDraftConfig.kit.includes(previousBrain)) {
          selected.add(previousBrain);
        }
        renderOrchestraPicks(normalizeOrchestraConfig({
          brain: nextBrain,
          workers: orchestraDraftConfig.kit.filter(tool => selected.has(tool)),
          kit: orchestraDraftConfig.kit,
        }));
      };
    });
  }
  if (el.orchestraWorkerPicks) {
    el.orchestraWorkerPicks.innerHTML = availableTools.length
      ? availableTools.map(tool => orchestraPickHtml(tool, 'worker', config)).join('')
      : empty;
    el.orchestraWorkerPicks.querySelectorAll('input:not(:disabled)').forEach(input => {
      input.onchange = () => {
        orchestraDraftConfig = normalizeOrchestraConfig({
          brain: selectedOrchestraBrain(),
          workers: selectedOrchestraWorkers(),
          kit: orchestraDraftConfig.kit,
        });
        syncOrchestraWorkersHint();
      };
    });
  }
  syncOrchestraWorkersHint(config);
}

async function openOrchestraModal(project) {
  const request = orchestraModalGate.begin();
  orchestraProject = null;
  el.orchestra?.classList.remove('active');
  if (!project?.localPath) {
    msg('这个项目没有本地路径', 'info');
    return;
  }
  await refreshInstalledClis({ force: true });
  if (!orchestraModalGate.isCurrent(request)) return;
  orchestraProject = project;
  if (el.orchestraGoal && !el.orchestraGoal.value.trim()) el.orchestraGoal.value = '';
  renderOrchestraPicks(readOrchestraConfig(orchestraInstalledKit()));
  el.orchestra.classList.add('active');
  el.orchestraGoal?.focus();
}

function closeOrchestraModal() {
  orchestraModalGate.invalidate();
  orchestraProject = null;
  el.orchestra?.classList.remove('active');
}

let currentProxySettings = { enabled: false, url: '', noProxy: DEFAULT_NO_PROXY };

function paintProxyIndicator(settings) {
  currentProxySettings = normalizeProxySettings(settings);
  if (el.proxyDot) el.proxyDot.dataset.on = currentProxySettings.enabled ? '1' : '0';
  if (el.proxyEntry) {
    el.proxyEntry.title = currentProxySettings.enabled
      ? `代理已开：新启动的 CLI 走 ${redactProxyUrl(currentProxySettings.url)}`
      : '代理已关：新启动的 CLI 不走应用代理';
  }
}

async function refreshProxyIndicator() {
  try {
    paintProxyIndicator(await invoke('get_proxy_settings'));
  } catch (_) {
    paintProxyIndicator({ enabled: false, url: '', noProxy: DEFAULT_NO_PROXY });
  }
}

async function openProxyModal() {
  await refreshProxyIndicator();
  el.proxyEnabled.checked = currentProxySettings.enabled;
  el.proxyUrl.value = currentProxySettings.url || '';
  el.proxyNoProxy.value = currentProxySettings.noProxy || DEFAULT_NO_PROXY;
  el.proxyOverlay.classList.add('active');
  el.proxyUrl.focus();
}

function closeProxyModal() {
  el.proxyOverlay?.classList.remove('active');
}

async function saveProxyModal() {
  const enabled = Boolean(el.proxyEnabled.checked);
  const url = String(el.proxyUrl.value || '').trim();
  if (enabled && !isValidProxyUrl(url)) {
    msg('代理地址不对，例如 127.0.0.1:7890 或 socks5://127.0.0.1:7891', 'error');
    el.proxyUrl.focus();
    return;
  }
  try {
    const saved = await invoke('save_proxy_settings', {
      settings: {
        enabled,
        url,
        noProxy: el.proxyNoProxy.value,
      },
    });
    paintProxyIndicator(saved);
    closeProxyModal();
    msg(saved.enabled ? '代理已开，新启动的 CLI 会走代理' : '代理已关', 'success');
  } catch (error) {
    msg('保存代理失败：' + (error?.message || error), 'error');
  }
}

function syncOrchestraChrome() {
  const bar = termEl.orchestraBar;
  if (!bar) return;
  const active = Boolean(activeOrchestra);
  bar.hidden = !active;
  bar.classList.toggle('active', active);
  sessions.forEach((session, id) => {
    const tool = normalizeCliToolName(session.tool);
    const isBoundSession = active && tool && activeOrchestra.sessionIds?.[tool] === id;
    const role = isBoundSession ? orchestraRoleForTool(activeOrchestra, tool) : '';
    let badge = session.paneHeadEl?.querySelector('.term-pane-role');
    if (!role) {
      badge?.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'term-pane-role';
      session.paneHeadEl?.querySelector('.term-pane-name')?.after(badge);
    }
    badge.dataset.role = role;
    badge.textContent = orchestraRoleLabel(role);
  });
  if (!active || !termEl.orchestraRoles) return;
  const chips = [
    { tool: activeOrchestra.brain, role: 'brain' },
    ...activeOrchestra.workers.map(tool => ({ tool, role: 'worker' })),
  ];
  termEl.orchestraRoles.innerHTML = chips.map(item => (
    `<span class="orchestra-chip" data-role="${escAttr(item.role)}">`
    + `<small>${esc(orchestraRoleLabel(item.role))}</small>${esc(orchestraToolLabel(item.tool))}`
    + `</span>`
  )).join('');
}

function closeOrchestra() {
  activeOrchestra = null;
  syncOrchestraChrome();
}

function detachOrchestraSession(id, session) {
  if (!activeOrchestra) return;
  const tool = normalizeCliToolName(session?.tool);
  if (!tool || activeOrchestra.sessionIds?.[tool] !== id) return;
  delete activeOrchestra.sessionIds[tool];
  if (tool === activeOrchestra.brain) {
    closeOrchestra();
    return;
  }
  activeOrchestra.workers = activeOrchestra.workers.filter(worker => worker !== tool);
  if (!activeOrchestra.workers.length) closeOrchestra();
  else syncOrchestraChrome();
}

async function waitForCliPrompt(session) {
  const elapsed = Date.now() - (session?.startedAt || 0);
  const wait = Math.max(0, 3200 - elapsed);
  if (wait) await new Promise(resolve => setTimeout(resolve, wait));
}

async function injectToSession(id, text, send = true) {
  const session = sessions.get(id);
  if (!session || session.status === 'failed' || session.status === 'exited') return false;
  const data = send ? String(text || '').replace(/[\r\n]+$/, '') + '\r' : String(text || '');
  if (!data.trim()) return false;
  await waitForCliPrompt(session);
  if (sessions.get(id) !== session || session.status === 'failed' || session.status === 'exited') return false;
  if (session.inputBuffer) {
    // 队列会吞掉单次发送错误，注入方必须等 flush 才知道有没有真的写进 PTY。
    if (!session.inputBuffer.write(data)) return false;
    return session.inputBuffer.flush();
  }
  return false;
}

// All desktop input sources share the startup barrier, not just xterm.onData.
function queueTerminalInput(id, data) {
  const session = sessions.get(id);
  if (!session || session.status === 'failed' || session.status === 'exited') return false;
  return session.inputBuffer?.write(data) === true;
}

// File paths are pasted text, not keystrokes. Let xterm apply the CLI's negotiated
// bracketed-paste mode; onData still passes the result through the startup queue.
function queueTerminalPaste(id, data) {
  const session = sessions.get(id);
  if (!data || !session?.inputBuffer || session.status === 'failed' || session.status === 'exited') return false;
  session.lastInputAccepted = false;
  session.pastingInput = true;
  try {
    session.term.paste(data);
    return session.lastInputAccepted === true;
  } catch (error) {
    appLog('warn', `终端粘贴失败（${id}）：${error?.message || error}`);
    return false;
  } finally {
    session.pastingInput = false;
  }
}

function orchestraSessionId(tool) {
  const id = activeOrchestra?.sessionIds?.[tool] || '';
  const session = id ? sessions.get(id) : null;
  return session && session.status !== 'failed' && session.status !== 'exited' ? id : '';
}

async function sendOrchestra(target) {
  if (!activeOrchestra || orchestraSending) return;
  const text = termEl.orchestraInput?.value || '';
  const goal = activeOrchestra.goal || text;
  orchestraSending = true;
  try {
    if (target === 'brain' || target === 'broadcast') {
      const id = orchestraSessionId(activeOrchestra.brain);
      const prompt = target === 'broadcast' && text.trim()
        ? orchestraBroadcastPrompt({ role: 'brain', tool: activeOrchestra.brain, text })
        : orchestraBrainPrompt({ goal: text.trim() || goal, workers: activeOrchestra.workers });
      if (!id || !(await injectToSession(id, prompt))) {
        msg('大脑那个终端还没准备好', 'error');
        return;
      }
      activateSession(id);
    }
    if (target === 'workers' || target === 'broadcast') {
      let plan = '';
      try {
        plan = await invoke('read_orchestra_file', {
          path: activeOrchestra.projectPath,
          name: ORCHESTRA_PLAN_FILE,
        });
      } catch (_) {}
      let sent = 0;
      for (const tool of activeOrchestra.workers) {
        const id = orchestraSessionId(tool);
        const prompt = text.trim() && target === 'broadcast'
          ? orchestraBroadcastPrompt({ role: 'worker', tool, text })
          : orchestraWorkerPrompt({
            tool,
            brain: activeOrchestra.brain,
            goal: text.trim() || goal,
            plan,
            extra: text.trim(),
            inboxFile: `.vibe/orchestra/${orchestraInboxFile(tool)}`,
          });
        if (id && await injectToSession(id, prompt)) sent += 1;
      }
      if (!sent) {
        msg('干活的终端还没准备好', 'error');
        return;
      }
    }
    if (termEl.orchestraInput) termEl.orchestraInput.value = '';
    msg(
      target === 'brain'
        ? '已发给大脑'
        : target === 'workers'
          ? '已派给干活的人'
          : `已广播到 ${activeOrchestra.workers.length + 1} 个协作终端`,
      'success',
    );
  } catch (error) {
    msg('发送失败：' + (error?.message || error), 'error');
  } finally {
    orchestraSending = false;
  }
}

function captureTerminalPaneState() {
  return {
    layout: terminalPaneLayout,
    assignments: [...terminalPaneAssignments],
    activeSessionId: activeSession,
  };
}

function restoreTerminalPaneState(snapshot) {
  if (!snapshot) return;
  terminalPaneLayout = snapshot.layout;
  terminalPaneAssignments = snapshot.assignments.map(id => (id && sessions.has(id) ? id : null));
  activeSession = snapshot.activeSessionId && sessions.has(snapshot.activeSessionId)
    ? snapshot.activeSessionId
    : (visibleTerminalSessionIds(terminalPaneAssignments)[0] || null);
  const active = activeSession ? sessions.get(activeSession) : null;
  if (active && active.cwd !== treeRoot) renderTree(active.cwd);
  else refreshSessionRailView();
  renderTerminalPaneLayout();
  persistSessionLayout();
  if (active) requestAnimationFrame(() => active.term.focus());
}

async function closeCreatedSessions(createdIds) {
  const ids = [...new Set(createdIds)].filter(id => sessions.has(id));
  const outcomes = await Promise.allSettled(ids.map(async id => ({ id, closed: await closeSession(id) })));
  const remaining = outcomes.flatMap((outcome, index) => {
    if (outcome.status === 'rejected') return sessions.has(ids[index]) ? [ids[index]] : [];
    return !outcome.value.closed && sessions.has(outcome.value.id) ? [outcome.value.id] : [];
  });
  if (remaining.length) throw new Error(`部分终端清理失败：${remaining.join('、')}`);
}

async function rollbackCreatedSessions(createdIds, terminalState) {
  try {
    await closeCreatedSessions(createdIds);
  } finally {
    restoreTerminalPaneState(terminalState);
  }
}

async function restoreOrchestraFiles(projectPath, previous) {
  return restoreOrchestraFileSnapshot({
    snapshot: previous,
    goalFile: ORCHESTRA_GOAL_FILE,
    planFile: ORCHESTRA_PLAN_FILE,
    write: (name, content) => invoke('write_orchestra_file', {
      path: projectPath,
      name,
      content,
    }),
  });
}

async function commitOrchestraFiles(projectPath, goal) {
  return commitOrchestraFilesTransaction({
    goalFile: ORCHESTRA_GOAL_FILE,
    planFile: ORCHESTRA_PLAN_FILE,
    goalContent: `# 目标\n\n${goal}\n`,
    read: name => invoke('read_orchestra_file', { path: projectPath, name }),
    write: (name, content) => invoke('write_orchestra_file', {
      path: projectPath,
      name,
      content,
    }),
  });
}

function isReadyOrchestraSession(id, tool, projectPath) {
  const session = sessions.get(id);
  return Boolean(
    session
    && session.status !== 'failed'
    && session.status !== 'exited'
    && normalizeCliToolName(session.tool) === tool
    && sameProjectCwd(session.cwd, projectPath),
  );
}

async function startOrchestraFromModal() {
  const project = orchestraProject;
  if (!project?.localPath) return;
  const goal = el.orchestraGoal?.value.trim() || '';
  if (!goal) {
    msg('先写这次要做什么', 'info');
    el.orchestraGoal?.focus();
    return;
  }
  const kit = orchestraInstalledKit();
  const config = normalizeOrchestraConfig({
    brain: selectedOrchestraBrain(),
    workers: selectedOrchestraWorkers(),
    kit,
  });
  if (kit.length < 2) {
    msg('至少安装两个 CLI 才能开始协作', 'info');
    el.orchestraBrainPicks?.querySelector('input:not(:disabled)')?.focus();
    return;
  }
  if (!config.workers.length) {
    msg('至少选择一个干活的终端', 'info');
    el.orchestraWorkerPicks?.querySelector('input:not(:disabled)')?.focus();
    syncOrchestraWorkersHint(config);
    return;
  }
  const openingToken = beginProjectToolOpening();
  if (!openingToken) {
    msg('正在打开另一组终端，请稍后再试', 'info');
    return;
  }
  orchestraDraftConfig = config;
  const terminalState = captureTerminalPaneState();
  const participants = [config.brain, ...config.workers];
  closeOrchestraModal();
  try {
    let previousFiles = null;
    const result = await runOrchestraLaunchTransaction({
      brain: config.brain,
      workers: config.workers,
      participants,
      create: tool => createProjectToolSession(project, tool),
      isReady: (id, tool) => isReadyOrchestraSession(id, tool, project.localPath),
      commit: async launch => {
        if (!isReadyOrchestraSession(
          launch.sessionIds[config.brain],
          config.brain,
          project.localPath,
        )) {
          throw new Error(`${orchestraToolLabel(config.brain)} 大脑终端启动失败`);
        }
        const hasReadyWorker = launch.readyWorkers.some(tool => isReadyOrchestraSession(
          launch.sessionIds[tool],
          tool,
          project.localPath,
        ));
        if (!hasReadyWorker) throw new Error('干活终端都没有启动成功');
        previousFiles = await commitOrchestraFiles(project.localPath, goal);
      },
      rollback: createdIds => rollbackCreatedSessions(createdIds, terminalState),
    });
    let failedCleanupError = null;
    if (result.failedIds.length) {
      try {
        await closeCreatedSessions(result.failedIds);
      } catch (error) {
        failedCleanupError = error;
      }
    }
    const brainReady = isReadyOrchestraSession(
      result.sessionIds[config.brain],
      config.brain,
      project.localPath,
    );
    const readyWorkers = result.readyWorkers.filter(tool => isReadyOrchestraSession(
      result.sessionIds[tool],
      tool,
      project.localPath,
    ));
    if (!brainReady || !readyWorkers.length) {
      const recoveryErrors = [];
      try {
        await restoreOrchestraFiles(project.localPath, previousFiles);
      } catch (error) {
        recoveryErrors.push(`恢复原协作文件失败：${error?.message || error}`);
      }
      try {
        await rollbackCreatedSessions(result.createdIds, terminalState);
      } catch (error) {
        recoveryErrors.push(error?.message || error);
      }
      const reason = brainReady
        ? '干活终端在启动期间已退出'
        : `${orchestraToolLabel(config.brain)} 大脑终端在启动期间已退出`;
      throw new Error([reason, ...recoveryErrors].join('；'));
    }
    activeOrchestra = {
      ...config,
      sessionIds: result.sessionIds,
      workers: readyWorkers,
      projectId: project.id,
      projectPath: project.localPath,
      goal,
    };
    saveOrchestraConfig(activeOrchestra);
    applyProjectKitLayout([
      result.sessionIds[config.brain],
      ...readyWorkers.map(tool => result.sessionIds[tool]),
    ]);
    if (termEl.orchestraInput) termEl.orchestraInput.value = goal;
    syncOrchestraChrome();
    const failedCount = config.workers.length - readyWorkers.length;
    const failedSuffix = failedCount ? `；另有 ${failedCount} 个干活终端启动失败` : '';
    const cleanupSuffix = failedCleanupError ? `；${failedCleanupError.message}` : '';
    msg(
      `协作已就位：${readyWorkers.length + 1} 个终端，等输入框出现后点「发给大脑」${failedSuffix}${cleanupSuffix}`,
      failedCount || failedCleanupError ? 'info' : 'success',
    );
  } catch (error) {
    const detail = error?.code === 'brain_not_ready'
      ? `${orchestraToolLabel(config.brain)} 大脑终端启动失败`
      : (error?.message || error);
    const rollbackHint = error?.rollbackError
      ? `；关闭本次终端失败：${error.rollbackError?.message || error.rollbackError}`
      : '';
    const restoreHint = error?.restoreError
      ? `；${error.restoreError?.message || error.restoreError}`
      : '';
    msg(`开协作失败：${detail}${rollbackHint}${restoreHint}`, 'error');
  } finally {
    releaseProjectToolOpening(openingToken);
  }
}

// ===== 项目卡片 Git 状态徽标 =====
function gitBadgeHtml(r) {
  if (!r || !r.isRepo || r.error) return '';
  const branchIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="6" cy="6" r="2.2"/><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="7.5" r="2.2"/><path d="M6 8.2v7.6M18 9.7c0 4-3.5 3.3-6 5.3"/></svg>';
  let metrics = '';
  if (r.changed) metrics += `<span class="git-m git-changed" title="已改动（含暂存）文件">●${r.changed}</span>`;
  if (r.untracked) metrics += `<span class="git-m git-untracked" title="未追踪文件">+${r.untracked}</span>`;
  if (r.ahead) metrics += `<span class="git-m git-ahead" title="领先上游提交">↑${r.ahead}</span>`;
  if (r.behind) metrics += `<span class="git-m git-behind" title="落后上游提交">↓${r.behind}</span>`;
  if (!r.dirty && !r.ahead && !r.behind) metrics = '<span class="git-m git-ok" title="干净，与上游同步">✓</span>';
  return `<span class="git-badge ${r.dirty ? 'is-dirty' : 'is-clean'}">`
    + `<span class="git-branch" title="当前分支：${escAttr(r.branch)}">${branchIcon}${esc(r.branch || '?')}</span>`
    + metrics + '</span>';
}

let gitRefreshing = false;
async function refreshGitStatus() {
  if (gitRefreshing) return;
  const targets = projects.filter(p => p?.localPath && p.machine !== 'server');
  if (!targets.length) return;
  gitRefreshing = true;
  try {
    const results = await invoke('git_status_batch', { paths: targets.map(p => p.localPath) });
    const byPath = new Map(results.map(r => [r.path, r]));
    targets.forEach(p => {
      const info = byPath.get(p.localPath);
      if (info) projectGitCache.set(p.localPath, info);
    });
    document.querySelectorAll('.ws-project-git[data-git-id]').forEach(dot => {
      const project = projects.find(p => p.id === dot.dataset.gitId);
      if (!project) return;
      const summary = sidebarGitSummary(projectGitCache.get(project.localPath));
      dot.className = `ws-project-git is-${summary.kind}`;
      dot.title = summary.title;
      const btn = dot.closest('.ws-project-main');
      if (btn) btn.title = [project.name, project.localPath, summary.title].filter(Boolean).join('\n');
    });
    if (centerView === 'projects') renderProjectsHub();
  } catch (e) {
    /* git 不可用就不显示徽标 */
  } finally {
    gitRefreshing = false;
  }
}

function installUiScale() {
  const scale = applyUiScale(readUiScale());
  const root = document.querySelector('.ui-scale-picks');
  if (!root) return;
  const sync = (current) => {
    root.querySelectorAll('[data-ui-scale]').forEach((btn) => {
      btn.setAttribute('aria-checked', btn.dataset.uiScale === current ? 'true' : 'false');
    });
  };
  root.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-ui-scale]');
    if (!btn) return;
    sync(applyUiScale(writeUiScale(btn.dataset.uiScale)));
  });
  sync(scale);
}

function bind() {
  installUiScale();
  el.addBtn.onclick = () => openModal();
  el.modalClose.onclick = closeModal;
  el.cancel.onclick = closeModal;
  el.modal.onclick = e => { if (e.target === el.modal) closeModal(); };
  el.form.onsubmit = submit;
  el.submit.type = 'button';
  el.submit.onclick = () => submit(new Event('submit'));
  el.browse.onclick = browse;
  el.confirmClose.onclick = closeDel;
  el.confirmCancel.onclick = closeDel;
  el.confirm.onclick = e => { if (e.target === el.confirm) closeDel(); };
  el.confirmDelete.onclick = doDelete;
  el.sessionPreviewClose.onclick = closeSessionPreview;
  el.sessionPreviewCancel.onclick = closeSessionPreview;
  el.sessionPreview.onclick = e => { if (e.target === el.sessionPreview) closeSessionPreview(); };
  el.sessionPreviewOpen.onclick = resumePreviewedSession;
  el.sessionHandoffClose.onclick = () => closeSessionHandoff();
  el.sessionHandoffCancel.onclick = () => closeSessionHandoff();
  el.sessionHandoff.onclick = e => { if (e.target === el.sessionHandoff) closeSessionHandoff(); };
  el.sessionHandoffStart.onclick = () => void startSessionHandoff();
  el.sessionHandoffContent.addEventListener('input', () => {
    sessionHandoffContentDirty = true;
    syncSessionHandoffDraftState();
  });
  el.orchestraModalClose.onclick = closeOrchestraModal;
  el.orchestraModalCancel.onclick = closeOrchestraModal;
  el.orchestra.onclick = e => { if (e.target === el.orchestra) closeOrchestraModal(); };
  el.orchestraModalStart.onclick = () => void startOrchestraFromModal();
  termEl.orchestraToBrain.onclick = () => void sendOrchestra('brain');
  termEl.orchestraToWorkers.onclick = () => void sendOrchestra('workers');
  termEl.orchestraBroadcast.onclick = () => void sendOrchestra('broadcast');
  termEl.orchestraClose.onclick = closeOrchestra;
  termEl.orchestraInput.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void sendOrchestra('brain');
    }
  });
  document.onkeydown = e => {
    if (e.key !== 'Escape') return;
    if (e.defaultPrevented) return;
    if (el.confirm.classList.contains('active')) { closeDel(); return; }
    if (cliLaunchMenuEl) { closeCliLaunchMenu(); return; }
    if (el.treeCtxMenu.classList.contains('active')) { closeTreeCtx(); return; }
    if (el.projectCtxMenu?.classList.contains('active')) { closeProjectCtxMenu(); return; }
    if (el.termTabCtxMenu?.classList.contains('active')) { closeTermTabCtxMenu(); return; }
    if (el.projectCliPicker?.classList.contains('active')) { closeProjectCliPicker(); return; }
    if (termEl.themeMenu.classList.contains('active')) { closeThemeMenu(); return; }
    if (termEl.snippetMenu.classList.contains('active')) { closeSnippetMenu(); return; }
    if (termEl.memoryMenu?.classList.contains('active')) { closeMemoryMenu(); return; }
    if (termEl.layoutMenu.classList.contains('active')) { closeTerminalLayoutMenu(); return; }
    if (termEl.fontMenu.classList.contains('active')) { closeFontMenu(); return; }
    if (diyEl?.classList.contains('active')) { void diyCancel(); return; }
    if ($('shared-memory-overlay')?.classList.contains('active')) return; // 由 shared-memory.js 走未保存保护关闭
    if ($('tab-rename-overlay')?.classList.contains('active')) { closeTabRenameModal(); return; }
    if ($('worktree-overlay')?.classList.contains('active')) { closeWorktreeModal(); return; }
    if (el.scanModal.classList.contains('active')) { closeScanModal(); return; }
    if ($('snippet-modal-overlay')?.classList.contains('active')) { closeSnippetModal(); return; }
    if ($('remote-overlay')?.classList.contains('active')) { hideRemotePanel(); return; }
    if (el.proxyOverlay.classList.contains('active')) { closeProxyModal(); return; }
    if (el.orchestra.classList.contains('active')) { closeOrchestraModal(); return; }
    if (el.sessionHandoff.classList.contains('active')) { closeSessionHandoff(); return; }
    if (el.sessionPreview.classList.contains('active')) { closeSessionPreview(); return; }
    if (el.modal.classList.contains('active')) { closeModal(); return; }
    if (termEl.findBar && !termEl.findBar.hidden) { closeTerminalFind(); return; }
  };

  el.proxyEntry.onclick = () => void openProxyModal();
  el.proxyClose.onclick = closeProxyModal;
  el.proxyCancel.onclick = closeProxyModal;
  el.proxyOverlay.onclick = e => { if (e.target === el.proxyOverlay) closeProxyModal(); };
  el.proxySave.onclick = () => void saveProxyModal();

  // 手机远程入口
  $('remote-entry').onclick = openRemote;
  $('remote-close').onclick = closeRemote;
  $('remote-stop').onclick = closeRemote;
  $('remote-ok').onclick = hideRemotePanel;
  $('remote-overlay').onclick = e => { if (e.target === $('remote-overlay')) hideRemotePanel(); };
  $('remote-copy-pin').onclick = () => copyText($('remote-pin').textContent);

  // 扫描导入
  el.scanBtn.onclick = startScan;
  el.scanModalClose.onclick = closeScanModal;
  el.scanCancelBtn.onclick = closeScanModal;
  el.scanModal.onclick = e => { if (e.target === el.scanModal) closeScanModal(); };
  el.scanImportBtn.onclick = importScanned;

  // 工作区侧栏与内置终端
  termEl.sidebarBtn.onclick = () => setSidebarOpen(!sidebarOpen);
  termEl.projectsTab.onclick = () => setCenterView('projects');
  el.allProjectsBtn.onclick = () => selectProjectGroup('all');
  termEl.newBtn.onclick = () => createSession({});
  termEl.bellBtn.onclick = toggleNotify;
  applyBellState();
  // 项目右键/更多菜单动作
  el.projectCtxMenu?.querySelectorAll('.ctx-item').forEach(item => {
    item.onclick = () => {
      const action = item.dataset.action;
      const project = projectCtxTarget;
      closeProjectCtxMenu();
      if (!project) return;
      if (action === 'orchestra') void openOrchestraModal(project);
      else if (action === 'blank-term') void createSession({ cwd: project.localPath, name: project.name });
      else if (action === 'worktree') void openWorktreeModal(project.localPath, project.name);
      else if (action === 'edit') openModal(project);
      else if (action === 'folder') invoke('open_folder', { path: project.localPath }).catch(e => msg('打开失败: ' + e, 'error'));
      else if (action === 'copy-path') copyText(project.localPath);
      else if (action === 'delete') del(project.id, project.name);
    };
  });
  // 顶部终端标签右键菜单动作
  el.termTabCtxMenu?.querySelectorAll('.ctx-item').forEach(item => {
    item.onclick = () => {
      const action = item.dataset.action;
      const id = termTabCtxSessionId;
      const point = termTabCtxPoint;
      closeTermTabCtxMenu();
      const session = id ? sessions.get(id) : null;
      if (!session) return;
      if (action === 'add-cli') {
        const cwdKey = normalizeProjectMemoryCwd(session.cwd);
        const rows = terminalNavigationRows().filter(r => r.cwd === cwdKey);
        const registeredProject = session.cwd ? findProjectByCwd(session.cwd) : null;
        const label = registeredProject?.name || session.name || (cwdKey ? cwdKey.split(/[\\/]/).filter(Boolean).pop() : '独立终端');
        const group = { cwd: cwdKey, label, rows, allRows: rows, counts: new Map() };
        const target = runningGroupContextTarget(group, registeredProject);
        openProjectCliPicker(target, point, {
          fromRunningRow: true,
          heading: target.heading,
          group,
          registeredProject,
          runningToolCounts: target.runningToolCounts,
        });
      } else if (action === 'split') {
        const splitMode = item.dataset.splitMode || '';
        const visibleIds = visibleTerminalSessionIds(terminalPaneAssignments);
        if (splitMode === 'remove' || (visibleIds.length > 1 && visibleIds.includes(id))) {
          removeSessionFromPane(id);
        } else if (splitMode === 'project') {
          splitProjectSessions(sameProjectSplitIdsForSession(id));
        } else {
          openSessionInSplitPane(id);
        }
      } else if (action === 'pin') {
        togglePinSession(id);
      } else if (action === 'rename') {
        openTabRenameModal(id);
      } else if (action === 'restart') {
        void restartSession(id);
      } else if (action === 'worktree') {
        if (session.cwd) void openWorktreeModal(session.cwd, session.name);
      } else if (action === 'folder') {
        if (session.cwd) invoke('open_folder', { path: session.cwd }).catch(e => msg('打开失败: ' + e, 'error'));
      } else if (action === 'copy-path') {
        if (session.cwd) copyText(session.cwd);
      } else if (action === 'close') {
        confirmCloseSession(id);
      } else if (action === 'close-others') {
        const others = filterClosableOtherTabs([...sessions.keys()], id, pinnedSessionIds);
        if (others.length) {
          confirmCloseSessions(others, {
            title: '关闭其他终端',
            scopeLabel: `除「${session.name}」与置顶标签外的 ${others.length} 个终端`,
          });
        }
      }
    };
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#project-context-menu') && !e.target.closest('.ws-project-more') && !e.target.closest('[data-hub-action="more"]')) closeProjectCtxMenu();
    if (!e.target.closest('#term-tab-context-menu')) closeTermTabCtxMenu();
    if (!e.target.closest('#project-cli-picker') && !e.target.closest('.ws-cli-split-caret')) closeProjectCliPicker();
  });
  document.addEventListener('mousedown', (e) => {
    if (el.projectCliPicker?.classList.contains('active')
      && !e.target.closest('#project-cli-picker')
      && !e.target.closest('.ws-cli-split-caret')) {
      closeProjectCliPicker();
    }
    if (el.projectCtxMenu?.classList.contains('active')
      && !e.target.closest('#project-context-menu')
      && !e.target.closest('.ws-project-more')
      && !e.target.closest('[data-hub-action="more"]')) {
      closeProjectCtxMenu();
    }
    if (el.termTabCtxMenu?.classList.contains('active')
      && !e.target.closest('#term-tab-context-menu')) {
      closeTermTabCtxMenu();
    }
  }, true);
  window.addEventListener('blur', () => { closeProjectCtxMenu(); closeTermTabCtxMenu(); closeProjectCliPicker(); });
  document.addEventListener('scroll', (e) => {
    closeProjectCtxMenu();
    closeTermTabCtxMenu();
    if (e.target !== el.projectCliPicker && !el.projectCliPicker?.contains?.(e.target)) closeProjectCliPicker();
  }, true);
  termEl.handoffBtn.onclick = event => {
    event.stopPropagation();
    if (el.sessionHandoff.classList.contains('active')) closeSessionHandoff();
    else void openSessionHandoff();
  };
  // Prompt 片段库
  termEl.snippetBtn.onclick = (ev) => {
    ev.stopPropagation();
    closeTerminalLayoutMenu();
    closeFontMenu();
    closeMemoryMenu();
    toggleSnippetMenu(ev.currentTarget);
  };
  termEl.memoryBtn.onclick = (ev) => {
    ev.stopPropagation();
    closeTerminalLayoutMenu();
    closeFontMenu();
    closeSnippetMenu();
    toggleMemoryMenu(ev.currentTarget);
  };
  // 片段快捷浮层：展开/收起（记忆状态）
  $('snippet-quick-fab').onclick = () => { localStorage.setItem('snippet-quick-collapsed', '0'); $('snippet-quick').classList.remove('collapsed'); };
  $('snippet-quick-collapse').onclick = () => { localStorage.setItem('snippet-quick-collapsed', '1'); $('snippet-quick').classList.add('collapsed'); };
  $('snippet-modal-close').onclick = closeSnippetModal;
  $('snippet-modal-overlay').onclick = e => { if (e.target === $('snippet-modal-overlay')) closeSnippetModal(); };
  $('snippet-save-btn').onclick = saveSnippetFromEditor;
  $('snippet-clear-btn').onclick = clearSnippetEditor;
  $('snippet-sched-mode').onchange = updateSnippetSchedFields;
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#snippet-menu') && !e.target.closest('#terminal-snippet-btn')) closeSnippetMenu();
    if (!e.target.closest('#terminal-memory-menu') && !e.target.closest('#terminal-memory-btn')) closeMemoryMenu();
  });
  window.addEventListener('resize', () => {
    closeSnippetMenu();
    closeMemoryMenu();
  });
  // WebKit 偶尔会在应用切出再切回后留下“看似聚焦、实际不收键盘”的 xterm textarea。
  // 只在切出前焦点确实位于当前终端时恢复，避免抢走表单、弹窗和文件编辑器的焦点。
  let restoreTerminalFocus = false;
  window.addEventListener('blur', () => {
    const session = activeSession ? sessions.get(activeSession) : null;
    restoreTerminalFocus = !!(session && session.bodyEl.contains(document.activeElement));
  });
  // 窗口重新获得焦点时，正在看的会话就别再亮"需要关注"了 + 刷新 git 状态
  let gitFocusTimer = null;
  window.addEventListener('focus', () => {
    if (activeSession && developerTerminalVisible()) {
      clearAttention(activeSession);
      scheduleVisibleAtlasRefresh();
    }
    if (restoreTerminalFocus && activeSession && developerTerminalVisible()) {
      requestAnimationFrame(() => sessions.get(activeSession)?.term.focus());
    }
    restoreTerminalFocus = false;
    clearTimeout(gitFocusTimer);
    gitFocusTimer = setTimeout(() => {
      refreshGitStatus();
      void refreshInstalledClis({ force: true });
    }, 400); // 防抖：回到窗口稍候再扫
  });
  termEl.themeBtn.onclick = (e) => {
    e.stopPropagation();
    (themeMenuOpening || termEl.themeMenu.classList.contains('active')) ? closeThemeMenu() : void openThemeMenu();
  };
  termEl.layoutBtn.onclick = (e) => {
    e.stopPropagation();
    (terminalLayoutMenuOpening || termEl.layoutMenu.classList.contains('active'))
      ? closeTerminalLayoutMenu()
      : void openTerminalLayoutMenu();
  };
  termEl.fontBtn.onclick = (e) => {
    e.stopPropagation();
    (fontMenuOpening || termEl.fontMenu.classList.contains('active'))
      ? closeFontMenu()
      : void openFontMenu();
  };
  $('term-font-dec').onclick = (e) => {
    e.stopPropagation();
    setTermFontSize(currentFontSize - 1);
  };
  $('term-font-inc').onclick = (e) => {
    e.stopPropagation();
    setTermFontSize(currentFontSize + 1);
  };
  $('term-font-reset').onclick = (e) => {
    e.stopPropagation();
    setTermFontSize(TERM_FONT_DEFAULT);
  };
  termEl.layoutMenu.querySelectorAll('[data-layout]').forEach(option => {
    option.onclick = () => setTerminalPaneLayout(option.dataset.layout);
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.term-theme-wrap')) closeThemeMenu();
    if (!e.target.closest('.terminal-layout-wrap')) closeTerminalLayoutMenu();
    if (!e.target.closest('.term-font-wrap')) closeFontMenu();
  });
  // 终端字号快捷键与工作区快切快捷键（capture 阶段抢在 xterm 之前）
  const isMacPlatform = /mac/i.test(navigator.platform || navigator.userAgent || '');
  document.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const primaryMod = isMacPlatform
      ? (e.metaKey && !e.ctrlKey)
      : (e.ctrlKey && !e.metaKey);
    if (primaryMod && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
      if (document.querySelector('.modal-mask.active')) return;
      e.preventDefault();
      if (!sidebarOpen) setSidebarOpen(true);
      el.sidebarFilter?.focus();
      el.sidebarFilter?.select();
      return;
    }
    if (primaryMod && e.shiftKey && (e.code === 'KeyT' || e.key === 't' || e.key === 'T')) {
      if (document.querySelector('.modal-mask.active')) return;
      e.preventDefault();
      void reopenLastClosedTab();
      return;
    }
    const findMod = isMacPlatform
      ? (e.metaKey && !e.ctrlKey && !e.shiftKey)
      : (e.ctrlKey && e.shiftKey && !e.metaKey);
    if (findMod && developerTerminalVisible() && !document.querySelector('.modal-mask.active')
      && (e.code === 'KeyF' || e.key === 'f' || e.key === 'F')) {
      e.preventDefault();
      openTerminalFind();
      return;
    }
    // macOS 用 ⌘（不与终端 Ctrl-B / Ctrl-[ / Ctrl-J 冲突）；Win/Linux 用 Ctrl+Shift。
    const navMod = isMacPlatform
      ? (e.metaKey && !e.ctrlKey && !e.shiftKey)
      : (e.ctrlKey && e.shiftKey && !e.metaKey);
    if (navMod && !document.querySelector('.modal-mask.active')) {
      if (e.code === 'KeyB' || e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        setSidebarOpen(!sidebarOpen);
        return;
      }
      if (e.code === 'KeyJ' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        jumpToNextAttentionSession();
        return;
      }
      if (e.code === 'BracketLeft' || e.key === '[') {
        e.preventDefault();
        cycleTerminalSession(-1);
        return;
      }
      if (e.code === 'BracketRight' || e.key === ']') {
        e.preventDefault();
        cycleTerminalSession(1);
        return;
      }
    }
    if (!developerTerminalVisible() || !primaryMod) return;
    if (e.key === '=' || e.key === '+') { e.preventDefault(); setTermFontSize(currentFontSize + 1); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); setTermFontSize(currentFontSize - 1); }
    else if (e.key === '0') { e.preventDefault(); setTermFontSize(TERM_FONT_DEFAULT); }
  }, true);
  // ⌘/Ctrl + 滚轮缩放字号
  termEl.bodies.addEventListener('wheel', (e) => {
    if (!(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    setTermFontSize(currentFontSize + (e.deltaY < 0 ? 1 : -1));
  }, { passive: false });
  applyTermBackground(currentThemeDef || TERM_THEMES.classic); // custom:* 由 initTermTheme 异步精确应用
  applySidebarState();
  setupNavSplitter();
  setupTerminalPaneSplitters();
  setupWorkspaceMode();
  workspaceController?.setDockOpen(true);
  characterTheme.setDockOpen(true);
  // 文件树 + Git 改动 + 内容预览
  termEl.treeBtn.onclick = toggleTree;
  $('tree-collapse-btn').onclick = () => { toggleTree(); termEl.treeBtn.focus(); };
  termEl.treeTabFiles?.addEventListener('click', () => setRightRailTab('files'));
  termEl.treeTabChanges?.addEventListener('click', () => setRightRailTab('changes'));
  termEl.treeRefreshBtn.onclick = () => {
    const key = normalizeProjectMemoryCwd(treeRoot);
    if (key) invalidateProjectSessionHistory(key);
    renderTree(treeRoot);
  };
  termEl.diffReviewClear?.addEventListener('click', clearDiffReviewNotes);
  termEl.diffReviewSend?.addEventListener('click', sendDiffReviewNotesToTerminal);
  setupTerminalFind();
  setupTabRenameModal();
  setupWorktreeModal();
  termEl.previewInsert.onclick = () => insertPathToTerminal(termEl.previewInsert.dataset.path || '');
  termEl.previewToggle.onclick = togglePreviewMode;
  termEl.previewEdit.onclick = beginFileEdit;
  termEl.previewSave.onclick = saveFileEdit;
  termEl.previewCancel.onclick = requestCancelFileEdit;
  termEl.previewClose.onclick = () => closePreview();
  setupFileEditor();
  // 渲染视图里的链接走系统浏览器，别让主 webview 导航走
  termEl.previewRich.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href') || '';
    if (/^https?:\/\//i.test(href)) invoke('open_url', { url: href }).catch(() => {});
  });
  setupTreeSplitter();
  setupSessionRail();
  setupTreeDrag();
  // 文件树右键菜单
  el.treeCtxMenu.querySelectorAll('.ctx-item').forEach(item => {
    item.onclick = () => {
      const action = item.dataset.action;
      const ctx = treeCtx;
      closeTreeCtx();
      if (!ctx) return;
      if (action === 'open') {
        const target = ctx.entry.isDir ? ctx.entry.path : parentDir(ctx.entry.path);
        invoke('open_folder', { path: target }).catch(e => msg('打开失败: ' + e, 'error'));
      } else if (action === 'insert') {
        insertPathToTerminal(ctx.entry.path);
      } else if (action === 'run-script') {
        insertShellScriptCommand(ctx.entry);
      } else if (action === 'copy') {
        navigator.clipboard?.writeText(ctx.entry.path).then(
          () => msg('路径已复制', 'success'),
          () => msg('复制失败', 'error'),
        );
      } else if (action === 'trash') {
        const previewPath = previewTextState?.path || '';
        const targetNorm = ctx.entry.path.replace(/[/\\]+$/, '');
        const affectsOpenFile = previewPath === ctx.entry.path
          || (ctx.entry.isDir && (previewPath.startsWith(targetNorm + '/') || previewPath.startsWith(targetNorm + '\\')));
        if (affectsOpenFile && fileEditorSaving) {
          msg('文件正在保存，请稍候', 'info');
          return;
        }
        const dirtyNote = affectsOpenFile && isFileEditorDirty()
          ? '\n当前编辑中的未保存修改也会一并丢失。'
          : '';
        showConfirm({
          title: '移到废纸篓',
          message: `确定将${ctx.entry.isDir ? '文件夹' : '文件'} ${ctx.entry.name} 移到废纸篓吗？${dirtyNote}`,
          confirmText: '移到废纸篓',
          danger: true,
          onConfirm: async () => {
            try {
              await invoke('trash_path', { path: ctx.entry.path });
              if (ctx.row === treeActiveRow || affectsOpenFile) closePreview(true);
              const next = ctx.row.nextElementSibling;
              if (next && next.classList.contains('tree-children')) next.remove();
              ctx.row.remove();
              msg('已移到废纸篓', 'success');
            } catch (e) {
              msg('删除失败: ' + e, 'error');
            }
          },
        });
      }
    };
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('#tree-context-menu')) closeTreeCtx(); });
  document.addEventListener('scroll', closeTreeCtx, true);
  const savedTreeW = parseInt(localStorage.getItem('term-tree-width'), 10);
  if (savedTreeW >= 140 && savedTreeW <= 480) termEl.tree.style.width = savedTreeW + 'px';
  setInspectorOpen(localStorage.getItem('term-inspector-open-v1') === '1');
  window.addEventListener('resize', () => {
    if (termEl.dock.classList.contains('maximized')) termEl.dock.style.height = window.innerHeight + 'px';
    closeTerminalLayoutMenu();
    closeFontMenu();
    applySessionRailHeight();
    ensureActiveTabVisible();
    scheduleFitVisibleSessions();
  });
  renderTerminalPaneLayout();
}

function openModal(p = null) {
  currentEditId = p ? p.id : null;
  el.modalTitle.textContent = p ? '编辑项目' : '新建项目';
  if (p) {
    el.id.value = p.id;
    el.name.value = p.name;
    el.path.value = p.localPath;
    el.url.value = p.remoteUrl;
    el.group.value = p.group || '';
    el.desc.value = p.description;
  } else {
    el.form.reset();
    el.id.value = '';
  }
  el.modal.classList.add('active');
  el.name.focus();
}

function closeModal() {
  el.modal.classList.remove('active');
  currentEditId = null;
}

// 通用确认弹窗（WKWebView 不支持原生 confirm，统一走应用内弹窗）
function showConfirm({ title = '确认', message, confirmText = '确认', danger = true, onConfirm, onCancel }) {
  // A later application-level prompt supersedes the visible one. Resolve the
  // previous Promise-backed request as cancelled instead of leaving its caller
  // suspended forever behind callbacks that are about to be replaced.
  const supersededCancel = pendingConfirmCancel;
  pendingConfirm = null;
  pendingConfirmCancel = null;
  supersededCancel?.();
  el.confirmTitle.textContent = title;
  el.confirmMessage.textContent = message;
  el.confirmDelete.textContent = confirmText;
  el.confirmDelete.classList.toggle('btn-danger', danger);
  el.confirmDelete.classList.toggle('btn-primary', !danger);
  pendingConfirm = onConfirm;
  pendingConfirmCancel = onCancel;
  el.confirm.classList.add('active');
}

// Promise adapter for feature modules. It deliberately reuses the one app-wide
// dialog because WKWebView does not provide reliable native confirm dialogs.
function requestConfirm(options) {
  if (!el.confirm || !el.confirmTitle || !el.confirmMessage || !el.confirmDelete) {
    return Promise.resolve(false);
  }
  return new Promise(resolve => {
    showConfirm({
      ...options,
      onConfirm: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
}

// 删除类确认的便捷封装
function askConfirm(kind, name, onConfirm) {
  showConfirm({ title: '确认删除', message: `确定要删除${kind} ${name} 吗？`, confirmText: '删除', danger: true, onConfirm });
}

function del(id, name) {
  askConfirm('项目', name, async () => {
    await invoke('delete_project', { id });
    msg('删除成功', 'success');
    await load();
  });
}

function closeDel() {
  el.confirm.classList.remove('active');
  pendingConfirm = null;
  const onCancel = pendingConfirmCancel;
  pendingConfirmCancel = null;
  onCancel?.();
  exitPromptPending = false;
}

async function browse() {
  try {
    const r = await invoke('open_folder_dialog');
    if (r) el.path.value = r;
  } catch (e) {
    console.error('选择文件夹失败:', e);
  }
}

async function openTerminal(p, cmd, { forceNew = false } = {}) {
  try {
    const tool = normalizeCliToolName(cmd);
    if (tool && isRailCliTool(tool)) {
      const existing = forceNew ? null : findRunningProjectTool(listLiveTerminals(), p.localPath, tool);
      if (existing) {
        openDock();
        activateSession(existing.id);
        return;
      }
      // 启动变体（如 cmd 的 --yolo）只可能来自卡片右键菜单，追加在续接参数后面；
      // 左键的默认路径永远不带绕过参数。
      const variant = cliLaunchVariants(tool).find(item => String(cmd).includes(item.args));
      let autoCmd = '';
      if (forceNew) {
        // 同家 CLI 已在运行时再新开一个，不带 --continue/--resume 抢占活跃会话，直接起新实例。
        autoCmd = `${cliCommandName(tool)}${variant ? ` ${variant.args}` : ''}`;
      } else {
        let history = { groups: [] };
        if (p.localPath) {
          try {
            history = await fetchProjectSessions(p);
          } catch (_) {
            history = { groups: [] };
          }
        }
        const launch = launchCommandForProjectTool(tool, history.groups);
        autoCmd = `${launch.autoCmd || cliCommandName(tool)}${variant ? ` ${variant.args}` : ''}`;
      }
      if (p.id) recordProjectActivity(p.id, autoCmd);
      await createSession({
        cwd: p.localPath || '',
        name: p.name || '',
        autoCmd,
      });
      return;
    }
    if (p.id) recordProjectActivity(p.id, cmd);
    await createSession({ cwd: p.localPath || '', name: p.name || '', autoCmd: cmd });
  } catch (e) {
    console.error('打开终端失败:', e);
    appLog('error', `打开终端失败：${String(e?.message || e).slice(0, 1000)}`);
    msg('打开终端失败: ' + (e.message || e), 'error');
  }
}

let submitting = false;
async function submit(e) {
  e.preventDefault();
  if (!el.form.checkValidity()) {
    el.form.reportValidity();
    return;
  }

  const data = {
    name: el.name.value.trim(),
    localPath: el.path.value.trim(),
    remoteUrl: el.url.value.trim(),
    group: el.group.value.trim(),
    description: el.desc.value.trim(),
  };
  if (currentEditId) data.id = currentEditId;

  if (submitting) return; // 防止 invoke 在途时重复点「确定」产生重复项目
  submitting = true;

  try {
    if (currentEditId) {
      await invoke('update_project', data);
      msg('更新成功', 'success');
    } else {
      await invoke('add_project', data);
      msg('创建成功', 'success');
    }
    closeModal();
    await load();
  } catch (e) {
    console.error('操作失败:', e);
    msg('操作失败: ' + (e.message || e), 'error');
  } finally {
    submitting = false;
  }
}

async function doDelete() {
  if (!pendingConfirm) return;
  const fn = pendingConfirm;
  pendingConfirm = null;
  pendingConfirmCancel = null;
  el.confirm.classList.remove('active');
  exitPromptPending = false;
  try {
    await fn();
  } catch (e) {
    msg(typeof e === 'string' ? e : (e.message || '删除失败'), 'error');
  }
}

// ===== 手机远程 =====
// 手机远程是否在对外监听。收起面板不等于停止：用户明确选「保持连接」后服务继续，
// 两个工作台的入口都挂上"已开启"标记，随时能回来停掉——暴露中的状态必须看得见。
let remoteLive = false;
let remoteOpenRevision = 0;

function syncRemoteIndicators() {
  $('remote-entry')?.classList.toggle('is-live', remoteLive);
  if (el.remoteDot) el.remoteDot.dataset.on = remoteLive ? '1' : '0';
}

async function openRemote() {
  const revision = ++remoteOpenRevision;
  $('remote-overlay').classList.add('active');
  const box = $('remote-addrs');
  box.innerHTML = '<div class="remote-loading">获取地址中…</div>';
  try {
    const info = await invoke('terminal_remote_info');
    if (revision !== remoteOpenRevision) {
      // 用户在等待期间已经点了停止，确保后端彻底停下、不再翻回 live。
      invoke('terminal_remote_stop').catch(() => {});
      return;
    }
    remoteLive = true;
    syncRemoteIndicators();
    $('remote-pin').textContent = info.pin;
    const addrs = info.addrs || [];
    if (!addrs.length) {
      box.innerHTML = '<div class="remote-loading">未找到局域网地址，请检查是否已连接 WiFi / 网线。</div>';
      return;
    }
    box.innerHTML = '';
    addrs.forEach((a) => {
      const card = document.createElement('div');
      card.className = 'remote-card';
      card.innerHTML =
        `<div class="remote-qr">${a.qr || ''}</div>` +
        `<div class="remote-card-info">` +
          `<span class="remote-kind kind-${a.kind === '局域网' ? 'lan' : 'other'}">${esc(a.kind)}</span>` +
          `<code class="remote-card-url">${esc(a.url)}</code>` +
          `<button class="btn btn-default btn-xs">复制地址</button>` +
        `</div>`;
      card.querySelector('button').onclick = () => copyText(a.url);
      box.appendChild(card);
    });
  } catch (e) {
    if (revision !== remoteOpenRevision) return;
    box.innerHTML = '<div class="remote-loading">获取失败</div>';
    $('remote-pin').textContent = '——————';
    msg('获取远程信息失败: ' + e, 'error');
  }
}

function hideRemotePanel() {
  $('remote-overlay').classList.remove('active');
}

function closeRemote() {
  remoteOpenRevision += 1;
  hideRemotePanel();
  // 真正停掉手机远程服务（清空 PIN、断开已连接的手机、停止监听），
  // 不只是隐藏这个面板——不然 PIN 和监听会一直有效到应用退出。
  invoke('terminal_remote_stop').catch(() => {});
  remoteLive = false;
  syncRemoteIndicators();
}

function copyText(text) {
  // 去掉占位符（单个或多个破折号，如获取失败时的「——————」）后为空则不复制
  if (!text || !text.replace(/[—-]/g, '').trim()) return;
  navigator.clipboard.writeText(text).then(
    () => msg('已复制', 'success'),
    () => msg('复制失败', 'error')
  );
}

// ========== 工具函数 ==========

function msg(text, type = 'info') {
  const icon = type === 'success'
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"/></svg>';
  const d = document.createElement('div');
  d.className = `message ${type}`;
  d.innerHTML = icon; // icon 是固定的内置 SVG 字符串，不含用户数据
  const span = document.createElement('span');
  span.textContent = text; // text 可能来自用户数据（如片段标题），必须转义
  d.appendChild(span);
  el.toasts.appendChild(d);
  setTimeout(() => d.remove(), 3000);
}

function esc(s) {
  if (!s) return '';
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML;
}

// 用于 HTML 属性值（如 title="..."）：在 esc 基础上再转义引号，防内容里的 " 截断属性
function escAttr(s) {
  return esc(s).replace(/"/g, '&quot;');
}

// 整表保存后，把后端生成的 id/时间戳按发送顺序回填到原对象引用（不整体替换数组）。
// 只回填 fields 指定的后端元字段，绝不覆盖标题/内容等用户可编辑字段——
// 否则会把「保存在途期间的并发编辑」一并冲掉。
function backfillMeta(snapshot, saved, fields) {
  if (!Array.isArray(saved)) return;
  saved.forEach((row, i) => {
    const obj = snapshot[i];
    if (!obj || !row) return;
    fields.forEach(f => { if (row[f] != null) obj[f] = row[f]; });
  });
}

function short(p) {
  if (!p || p.length <= 30) return p || '';
  const parts = p.split(/[/\\]/);
  return parts.length <= 3 ? p : `${parts[0]}/…/${parts.at(-1)}`;
}

function repo(url) {
  if (!url) return '';
  try { return url.split('/').pop().replace('.git', ''); } catch { return url; }
}

// ========== 扫描导入 ==========

let scannedProjects = [];
let scanBusy = false;
let scanImporting = false;

async function startScan() {
  if (scanBusy) return;
  scanBusy = true;
  try {
    const dir = await invoke('open_pick_directory');
    if (!dir) return;
    el.scanStatus.textContent = '扫描中...';
    el.scanList.innerHTML = '';
    el.scanEmpty.style.display = 'none';
    el.scanModal.classList.add('active');

    scannedProjects = await invoke('scan_directory', { path: dir });

    el.scanStatus.textContent = `在 ${dir} 中发现 ${scannedProjects.length} 个项目`;

    if (!scannedProjects.length) {
      el.scanEmpty.style.display = '';
      return;
    }

    el.scanList.innerHTML = scannedProjects.map((p, i) => `
      <label class="scan-item" data-index="${i}">
        <input type="checkbox" checked class="scan-checkbox" />
        <div class="scan-item-info">
          <div class="scan-item-name">${esc(p.name)}</div>
          <div class="scan-item-path">${esc(p.path)}</div>
          ${p.remoteUrl ? `<div class="scan-item-url">${esc(p.remoteUrl)}</div>` : ''}
        </div>
      </label>
    `).join('');
  } catch (e) {
    console.error('扫描失败:', e);
    msg('扫描失败: ' + (e.message || e), 'error');
  } finally {
    scanBusy = false;
  }
}

function closeScanModal() {
  el.scanModal.classList.remove('active');
  scannedProjects = [];
}

async function importScanned() {
  if (scanImporting) return;
  const checkboxes = el.scanList.querySelectorAll('.scan-checkbox');
  const toImport = [];
  checkboxes.forEach((cb, i) => {
    if (cb.checked && scannedProjects[i]) {
      toImport.push(scannedProjects[i]);
    }
  });

  if (!toImport.length) {
    msg('请至少选择一个项目', 'error');
    return;
  }

  scanImporting = true;
  try {
    // 按本地路径去重，跳过已存在的项目，避免重复扫描导入产生重复条目
    const existingPaths = new Set(projects.map(p => p.localPath));

    let success = 0;
    let fail = 0;
    let skipped = 0;
    for (const p of toImport) {
      if (existingPaths.has(p.path)) {
        skipped++;
        continue;
      }
      try {
        await invoke('add_project', {
          name: p.name,
          localPath: p.path,
          remoteUrl: p.remoteUrl || '',
          group: p.group || '',
          description: '',
        });
        existingPaths.add(p.path);
        success++;
      } catch (e) {
        console.error('导入失败:', p.name, e);
        fail++;
      }
    }

    closeScanModal();
    await load();

    const parts = [`${success} 个成功`];
    if (skipped) parts.push(`${skipped} 个已存在跳过`);
    if (fail) parts.push(`${fail} 个失败`);
    msg(`导入完成：${parts.join('，')}`, fail ? 'error' : 'success');
  } finally {
    scanImporting = false;
  }
}

// ========== 内置终端 ==========

const termEl = {
  dock: $('terminal-dock'),
  backdrop: $('terminal-theme-backdrop'),
  sidebarBtn: $('terminal-sidebar-btn'),
  projectsTab: $('terminal-projects-tab'),
  nav: $('term-project-nav'),
  navSplitter: $('term-nav-splitter'),
  runningSection: $('term-running-section'),
  tabs: $('terminal-tabs'),
  switcherWrap: $('terminal-switcher-wrap'),
  switcherBtn: $('terminal-switcher-btn'),
  switcherCount: document.querySelector('#terminal-switcher-btn .switcher-count'),
  bodies: $('terminal-bodies'),
  characterStage: $('terminal-character-stage'),
  newBtn: $('terminal-new-btn'),
  treeBtn: $('terminal-tree-btn'),
  bellBtn: $('terminal-bell-btn'),
  snippetBtn: $('terminal-snippet-btn'),
  handoffBtn: $('terminal-handoff-btn'),
  memoryBtn: $('terminal-memory-btn'),
  memoryMenu: $('terminal-memory-menu'),
  layoutBtn: $('terminal-layout-btn'),
  layoutMenu: $('terminal-layout-menu'),
  fontBtn: $('terminal-font-btn'),
  fontMenu: $('terminal-font-menu'),
  fontValue: $('term-font-value'),
  themeBtn: $('terminal-theme-btn'),
  themeMenu: $('terminal-theme-menu'),
  orchestraBar: $('orchestra-bar'),
  orchestraRoles: $('orchestra-roles'),
  orchestraInput: $('orchestra-input'),
  orchestraToBrain: $('orchestra-to-brain'),
  orchestraToWorkers: $('orchestra-to-workers'),
  orchestraBroadcast: $('orchestra-broadcast'),
  orchestraClose: $('orchestra-close'),
  tree: $('terminal-tree'),
  treeBody: $('tree-body'),
  treeRootName: $('tree-root-name'),
  treeTabFiles: $('tree-tab-files'),
  treeTabChanges: $('tree-tab-changes'),
  treeChangesCount: $('tree-changes-count'),
  treeChangesBody: $('tree-changes-body'),
  treeRefreshBtn: $('tree-refresh-btn'),
  treeSplitter: $('tree-splitter'),
  previewDiff: $('file-preview-diff'),
  diffReviewBar: $('diff-review-bar'),
  diffReviewCount: $('diff-review-count'),
  diffReviewClear: $('diff-review-clear'),
  diffReviewSend: $('diff-review-send'),
  findBar: $('term-find-bar'),
  findInput: $('term-find-input'),
  findCount: $('term-find-count'),
  findCase: $('term-find-case'),
  findPrev: $('term-find-prev'),
  findNext: $('term-find-next'),
  findClose: $('term-find-close'),
  sessionRail: $('session-rail'),
  sessionRailSearch: $('session-rail-search'),
  sessionRailFilter: $('session-rail-filter'),
  sessionRailBody: $('session-rail-body'),
  sessionRailToggle: $('session-rail-toggle'),
  sessionRailSplitter: $('session-rail-splitter'),
  paneSplitterVertical: $('terminal-pane-splitter-vertical'),
  paneSplitterHorizontal: $('terminal-pane-splitter-horizontal'),
  main: document.querySelector('.terminal-main'),
  preview: $('file-preview'),
  previewName: $('file-preview-name'),
  previewText: $('file-preview-text'),
  previewLineNumbers: $('file-preview-line-numbers'),
  previewCode: $('file-preview-code'),
  previewImage: $('file-preview-image'),
  previewImg: $('file-preview-img'),
  previewRich: $('file-preview-rich'),
  previewPdf: $('file-preview-pdf'),
  previewVideo: $('file-preview-video-wrap'),
  previewVideoElement: $('file-preview-video'),
  previewVideoStatus: $('file-preview-video-status'),
  previewToggle: $('file-preview-toggle'),
  previewEdit: $('file-preview-edit'),
  previewSave: $('file-preview-save'),
  previewCancel: $('file-preview-cancel'),
  previewStatus: $('file-preview-status'),
  previewBody: $('file-preview-body'),
  previewInsert: $('file-preview-insert'),
  previewClose: $('file-preview-close'),
  editor: $('file-editor'),
  editorLineNumbers: $('file-editor-line-numbers'),
  editorInput: $('file-editor-input'),
  editorMeta: $('file-editor-meta'),
  editorPosition: $('file-editor-position'),
};
const themePointer = installThemePointer(termEl.dock);
const characterTheme = installTerminalCharacterTheme(termEl.characterStage, termEl.dock, {
  onAvailabilityChange: () => {
    if (currentThemeDef && currentThemeDef.characterScene) applyTermBackground(currentThemeDef);
  },
  onError: error => appLog('warn', `国风分层人物已降级到静态原画：${error?.message || error}`),
});
const projectVideoPreview = createProjectVideoPreview({
  video: termEl.previewVideoElement,
  invoke,
  replaceVideo: (current, next) => {
    current.replaceWith(next);
    termEl.previewVideoElement = next;
  },
  onError: message => {
    termEl.previewVideoStatus.textContent = message;
    termEl.previewVideoStatus.hidden = !message;
  },
});
let workspaceController = null;

function syncTerminalTabsOverflow() {
  if (!termEl.tabs) return;
  const state = terminalTabsOverflowState({
    scrollLeft: termEl.tabs.scrollLeft,
    clientWidth: termEl.tabs.clientWidth,
    scrollWidth: termEl.tabs.scrollWidth,
  });
  if (state === 'none') delete termEl.tabs.dataset.overflow;
  else termEl.tabs.dataset.overflow = state;
}

let tabLayoutFrame = 0;
function ensureActiveTabVisible() {
  if (tabLayoutFrame) return;
  tabLayoutFrame = requestAnimationFrame(() => {
    tabLayoutFrame = 0;
    fitTerminalTabStrip();
  });
}

function applySidebarState() {
  if (!termEl.nav) return;
  const savedWidth = clampSidebarWidth(localStorage.getItem(SIDEBAR_WIDTH_KEY));
  termEl.nav.style.width = `${savedWidth}px`;
  termEl.nav.hidden = !sidebarOpen;
  if (termEl.navSplitter) termEl.navSplitter.hidden = !sidebarOpen;
  if (termEl.sidebarBtn) {
    termEl.sidebarBtn.classList.toggle('active', sidebarOpen);
    termEl.sidebarBtn.setAttribute('aria-expanded', String(sidebarOpen));
    termEl.sidebarBtn.title = sidebarOpen ? '收起侧栏' : '展开侧栏';
  }
}

function setSidebarOpen(open) {
  sidebarOpen = Boolean(open);
  writeSidebarOpen(localStorage, sidebarOpen);
  applySidebarState();
  workspaceController?.scheduleBoundsSync();
  ensureActiveTabVisible();
  scheduleFitVisibleSessions();
}

function setupNavSplitter() {
  if (!termEl.navSplitter || !termEl.nav) return;
  let startX = 0;
  let startW = 0;
  const onMove = (e) => {
    const w = clampSidebarWidth(startW + (e.clientX - startX));
    termEl.nav.style.width = `${w}px`;
    scheduleFitVisibleSessions();
  };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    window.removeEventListener('blur', onUp);
    document.body.style.userSelect = '';
    termEl.dock.classList.remove('is-tree-resizing');
    try { localStorage.setItem(SIDEBAR_WIDTH_KEY, String(termEl.nav.offsetWidth)); } catch (_) {}
    workspaceController?.scheduleBoundsSync();
    ensureActiveTabVisible();
    scheduleFitVisibleSessions(true);
  };
  termEl.navSplitter.addEventListener('mousedown', (e) => {
    e.preventDefault();
    startX = e.clientX;
    startW = termEl.nav.offsetWidth;
    document.body.style.userSelect = 'none';
    termEl.dock.classList.add('is-tree-resizing');
    themePointer.hide();
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp, { once: true });
  });
}

function fitTerminalTabStrip() {
  const total = sessions.size;
  const narrowCompanion = termEl.dock.classList.contains('has-companion') && termEl.main.clientWidth <= 1100;
  const sidebarVisible = sidebarOpen && termEl.main.clientWidth > 0 && !narrowCompanion;
  if (termEl.nav) termEl.nav.hidden = !sidebarVisible;
  if (termEl.navSplitter) termEl.navSplitter.hidden = !sidebarVisible;
  terminalProjectNav.refresh(sidebarVisible);
  if (!termEl.tabs.clientWidth) return;
  // Measure intrinsic widths together so a hidden tab can return after a resize.
  sessions.forEach(s => { s.tabEl.hidden = false; });
  const tabs = Array.from(sessions, ([id, s]) => ({
    id, width: s.tabEl.getBoundingClientRect().width, lastUsed: s.tabLastUsed || 0,
  }));
  const active = sessions.get(activeSession);
  const candidates = sidebarVisible && active ? tabs.filter(({ id }) => {
    const s = sessions.get(id);
    return id === activeSession || s.tabPaneEl.textContent || (active.cwd && sameProjectCwd(s.cwd, active.cwd));
  }) : tabs;
  const switcherWidth = termEl.switcherWrap.hidden ? 0 : termEl.switcherWrap.getBoundingClientRect().width + 8;
  const available = termEl.tabs.clientWidth + switcherWidth;
  const overflow = tabs.reduce((sum, t) => sum + t.width, 0) > available;
  termEl.switcherWrap.hidden = sidebarVisible || total < 2 || !overflow;
  if (termEl.switcherWrap.hidden) terminalSwitcher.close();
  const visible = visibleTerminalTabIds(candidates, activeSession, termEl.tabs.clientWidth);
  let waiting = 0;
  sessions.forEach((s, id) => {
    s.tabEl.hidden = !visible.has(id);
    if (s.tabEl.hidden && s.attention) waiting++;
  });
  const count = waiting ? `${waiting} 待处理` : String(total);
  if (termEl.switcherCount.textContent !== count) termEl.switcherCount.textContent = count;
  termEl.switcherBtn.dataset.attention = String(waiting > 0);
  const description = `全部 ${total} 个终端${waiting ? `，${waiting} 个隐藏终端待处理` : ''}`;
  termEl.switcherBtn.title = description;
  termEl.switcherBtn.setAttribute('aria-label', description);
  terminalSwitcher.refresh();
  const s = sessions.get(activeSession);
  if (s?.tabEl) {
    const nextScroll = scrollOffsetForActiveTab({
      containerScrollLeft: termEl.tabs.scrollLeft,
      containerClientWidth: termEl.tabs.clientWidth,
      containerScrollWidth: termEl.tabs.scrollWidth,
      tabOffsetLeft: s.tabEl.offsetLeft,
      tabOffsetWidth: s.tabEl.offsetWidth,
    });
    if (Math.abs(termEl.tabs.scrollLeft - nextScroll) > 0.5) {
      termEl.tabs.scrollLeft = nextScroll;
    }
  }
  syncTerminalTabsOverflow();
}

// 标签一屏放不下时横向滚动查看；触控板本来能横滑，这里让鼠标竖向滚轮也能滚
termEl.tabs.addEventListener('wheel', (ev) => {
  if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
  if (termEl.tabs.scrollWidth <= termEl.tabs.clientWidth) return;
  ev.preventDefault();
  termEl.tabs.scrollLeft += ev.deltaY;
  syncTerminalTabsOverflow();
}, { passive: false });
termEl.tabs.addEventListener('scroll', syncTerminalTabsOverflow, { passive: true });

// 主题资源路径集中定义，预设、DIY 和旧数据迁移共用，避免路径更新遗漏。
const SAKURA_BACKGROUND = 'assets/term-bg-sakura-v2.png';
const SAKURA_ICON = 'assets/theme-icon-sakura-v2.png';
const NEON_RAIN_BACKGROUND = 'assets/term-bg-neon-rain.png';
const NEON_RAIN_ICON = 'assets/theme-icon-neon-rain.png';
const GUOFENG_BACKGROUND = 'assets/term-bg-guofeng-beauty-retina.png';
const GUOFENG_ICON = 'assets/theme-icon-guofeng-beauty.png';
const AURORA_SILK_BACKGROUND = 'assets/term-bg-aurora-silk.jpg';
const AURORA_SILK_ICON = 'assets/theme-icon-aurora-silk.png';
const MISTY_PINE_BACKGROUND = 'assets/term-bg-misty-pine.jpg';
const MISTY_PINE_ICON = 'assets/theme-icon-misty-pine.png';
const BUILTIN_BG_POSITIONS = {
  [`builtin:${AURORA_SILK_BACKGROUND}`]: 'right center',
  [`builtin:${MISTY_PINE_BACKGROUND}`]: 'right bottom',
};
const LEGACY_SAKURA_BACKGROUND = 'assets/term-bg-kawaii.png';
const LEGACY_SAKURA_ICON = 'assets/theme-icon-sakura.png';
const LEGACY_GUOFENG_BACKGROUND = 'assets/term-bg-guofeng-beauty.png';

// 终端配色方案
const TERM_THEMES = {
  // 默认深色：深蓝灰底 + 克制现代 16 色 ANSI 调色板
  'classic': {
    name: '默认深色',
    icon: 'assets/theme-icon-classic.png',
    theme: {
      background: '#14171e', foreground: '#e6eaf2', cursor: '#4d9bff', cursorAccent: '#0f131b',
      selectionBackground: 'rgba(77, 155, 255, 0.28)',
      black: '#1e2430', red: '#f07178', green: '#7cd992', yellow: '#ebc170',
      blue: '#6ca8ff', magenta: '#c792ea', cyan: '#66d9e8', white: '#cfd7e6',
      brightBlack: '#5c677d', brightRed: '#ff8a90', brightGreen: '#9ae6ac', brightYellow: '#f5d48d',
      brightBlue: '#8cbcff', brightMagenta: '#d8aff2', brightCyan: '#8ee6f2', brightWhite: '#f5f8ff',
    },
  },
  // 东京夜色：深靛蓝夜空 + 清透天蓝/淡紫/薄荷绿（主力护眼深色）
  'tokyo-night': {
    name: '东京夜色',
    icon: 'assets/theme-icon-tokyo-night.png',
    ui: 'tokyo-night',
    solidBackground: '#1a1b26',
    theme: {
      background: '#1a1b26', foreground: '#c0caf5', cursor: '#7aa2f7', cursorAccent: '#1a1b26',
      selectionBackground: 'rgba(122, 162, 247, 0.28)',
      black: '#15161e', red: '#f7768e', green: '#9ece6a', yellow: '#e0af68',
      blue: '#7aa2f7', magenta: '#bb9af7', cyan: '#7dcfff', white: '#a9b1d6',
      brightBlack: '#545c7e', brightRed: '#ff899d', brightGreen: '#b9f27c', brightYellow: '#ff9e64',
      brightBlue: '#8db0ff', brightMagenta: '#cbaeff', brightCyan: '#b4f9f8', brightWhite: '#e0e7ff',
    },
  },
  // 摩卡奶咖：暖炭咖底 + 柔和莫兰迪奶油配色（久看不累）
  'catppuccin-mocha': {
    name: '摩卡奶咖',
    icon: 'assets/theme-icon-catppuccin-mocha.png',
    ui: 'catppuccin-mocha',
    solidBackground: '#1f1a17',
    theme: {
      background: '#1f1a17', foreground: '#e9ddcf', cursor: '#f2c79a', cursorAccent: '#1f1a17',
      selectionBackground: 'rgba(224, 168, 114, 0.26)',
      black: '#3a302a', red: '#ea8f86', green: '#a9cf95', yellow: '#f0cf8f',
      blue: '#8fb4e0', magenta: '#e2a4c4', cyan: '#8fd0c4', white: '#d6c8b8',
      brightBlack: '#7d6c60', brightRed: '#f2a69d', brightGreen: '#bddcab', brightYellow: '#f6dca8',
      brightBlue: '#a8c6ea', brightMagenta: '#ebb9d3', brightCyan: '#a7dcd2', brightWhite: '#f6ebdd',
    },
  },
  // 暮林苔绿：温润深墨灰绿 + 鼠尾草绿与暖沙金（低饱和夜间护眼）
  'everforest': {
    name: '暮林苔绿',
    icon: 'assets/theme-icon-everforest.png',
    ui: 'everforest',
    solidBackground: '#232a2e',
    theme: {
      background: '#232a2e', foreground: '#d3c6aa', cursor: '#a7c080', cursorAccent: '#232a2e',
      selectionBackground: 'rgba(167, 192, 128, 0.25)',
      black: '#343f44', red: '#e67e80', green: '#a7c080', yellow: '#dbbc7f',
      blue: '#7fbbb3', magenta: '#d699b6', cyan: '#83c092', white: '#d3c6aa',
      brightBlack: '#7a8478', brightRed: '#f09092', brightGreen: '#b9cf96', brightYellow: '#e7cb93',
      brightBlue: '#94cbc3', brightMagenta: '#e1adc6', brightCyan: '#99d1a6', brightWhite: '#ede3cc',
    },
  },
  // 黑曜微光：碳黑底 + 顶/侧栏微氛围流光与香槟琥珀强调色（保留 WebGL 性能）
  'obsidian': {
    name: '黑曜微光',
    icon: 'assets/theme-icon-obsidian.png',
    ui: 'obsidian',
    solidBackground: '#0b0d12',
    theme: {
      background: '#0b0d12', foreground: '#e4e8f1', cursor: '#f5b855', cursorAccent: '#0b0d12',
      selectionBackground: 'rgba(245, 184, 85, 0.24)',
      black: '#1a1e28', red: '#f87171', green: '#4ade80', yellow: '#f5b855',
      blue: '#78a9ff', magenta: '#c084fc', cyan: '#5eead4', white: '#d8dee9',
      brightBlack: '#5c677d', brightRed: '#fca5a5', brightGreen: '#86efac', brightYellow: '#fcd38d',
      brightBlue: '#a5c8ff', brightMagenta: '#d8b4fe', brightCyan: '#99f6e4', brightWhite: '#f8fafc',
    },
  },
  // 素笺暖白：温润米纸浅色主题（白天/强光护眼，高对比墨色 ANSI 调色板）
  'warm-paper': {
    name: '素笺暖白',
    icon: 'assets/theme-icon-warm-paper.png',
    ui: 'warm-paper',
    tone: 'light',
    solidBackground: '#fbf8f2',
    theme: {
      background: '#fbf8f2', foreground: '#2b2926', cursor: '#2f65d6', cursorAccent: '#fbf8f2',
      selectionBackground: 'rgba(47, 101, 214, 0.20)',
      black: '#2b2926', red: '#b9382c', green: '#2d7a47', yellow: '#9a6700',
      blue: '#2b5fc7', magenta: '#88439c', cyan: '#177582', white: '#6b655c',
      brightBlack: '#766f65', brightRed: '#d14334', brightGreen: '#378f54', brightYellow: '#b37b09',
      brightBlue: '#3b73e0', brightMagenta: '#9e52b5', brightCyan: '#1e8c9b', brightWhite: '#1c1a18',
    },
  },
  // 极光流影 / 松岚暮雾：只作预装背景主题的配色基座（hidden），各自独立强调色，不再借用东京夜色 / 暮林苔绿。
  'aurora-silk': {
    name: '极光流影',
    hidden: true,
    ui: 'aurora-silk',
    solidBackground: '#0d1020',
    theme: {
      background: 'rgba(13, 16, 32, 0)', foreground: '#d6e2ff', cursor: '#6fe0ff', cursorAccent: '#0d1020',
      selectionBackground: 'rgba(111, 224, 255, 0.24)',
      black: '#151a33', red: '#ff7a9a', green: '#8be0b0', yellow: '#ecc985',
      blue: '#7aa2f7', magenta: '#b892ff', cyan: '#6fe0ff', white: '#b8c4e6',
      brightBlack: '#56618a', brightRed: '#ff94ae', brightGreen: '#a6ecc5', brightYellow: '#f4d9a0',
      brightBlue: '#9dbcff', brightMagenta: '#cfb2ff', brightCyan: '#9cecff', brightWhite: '#f2f6ff',
    },
    bg: { image: AURORA_SILK_BACKGROUND, dim: 0.08, tint: '10, 12, 28', base: '#0d1020', position: 'right center' },
  },
  'misty-pine': {
    name: '松岚暮雾',
    hidden: true,
    ui: 'misty-pine',
    solidBackground: '#121a1d',
    theme: {
      background: 'rgba(18, 26, 29, 0)', foreground: '#dbe5e1', cursor: '#7fc4bd', cursorAccent: '#121a1d',
      selectionBackground: 'rgba(127, 196, 189, 0.24)',
      black: '#1c2629', red: '#e88a84', green: '#a9c98a', yellow: '#e2c280',
      blue: '#84b5c4', magenta: '#cfa1b8', cyan: '#7fc4bd', white: '#cfd8d2',
      brightBlack: '#6b807c', brightRed: '#f2a09a', brightGreen: '#bed9a2', brightYellow: '#ecd29c',
      brightBlue: '#9fcad6', brightMagenta: '#ddb6c8', brightCyan: '#9ed6d0', brightWhite: '#f1f5f1',
    },
    bg: { image: MISTY_PINE_BACKGROUND, dim: 0.04, tint: '14, 22, 25', base: '#121a1d', position: 'right bottom' },
  },
  // macOS 终端 Homebrew 描述文件：黑底绿字 + 标准 ANSI 调色板
  'homebrew': {
    name: 'Homebrew',
    icon: 'assets/theme-icon-homebrew.png',
    ui: 'homebrew',
    solidBackground: '#000000',
    theme: {
      background: '#000000', foreground: '#00ff00', cursor: '#23ff18', cursorAccent: '#000000', selectionBackground: '#0860a8',
      black: '#000000', red: '#990000', green: '#00a600', yellow: '#999900',
      blue: '#0000b2', magenta: '#b200b2', cyan: '#00a6b2', white: '#bfbfbf',
      brightBlack: '#666666', brightRed: '#e50000', brightGreen: '#00d900', brightYellow: '#e5e500',
      brightBlue: '#0000ff', brightMagenta: '#e500e5', brightCyan: '#00e5e5', brightWhite: '#e5e5e5',
    },
  },
  // 樱花暮色：仅作 DIY 的深梅紫 base 调色板保留（hidden：不在主题菜单单列，
  // 招牌樱花主题由 initTermTheme 预装成「可删的自定义主题」，见 SAKURA_PRESET）。
  'sakura': {
    name: '🌸 樱花暮色',
    hidden: true,
    ui: 'sakura',
    solidBackground: '#2b1833',
    theme: {
      // 底色全透明：带图主题靠 DOM 渲染 + CSS 强制透明，让立绘透上来；文字对比靠 .terminal-bodies 暗化
      background: 'rgba(43, 24, 51, 0)', foreground: '#f7e7ef', cursor: '#ff98cb',
      cursorAccent: '#2b1833', selectionBackground: 'rgba(234, 162, 197, 0.34)',
      black: '#34243d', red: '#f27f9d', green: '#99d6b9', yellow: '#e8c98c',
      blue: '#9f9ae8', magenta: '#df8fc2', cyan: '#95d7d4', white: '#e7d8e3',
      brightBlack: '#705a78', brightRed: '#f6a0b7', brightGreen: '#b4e4ca', brightYellow: '#f2dba8',
      brightBlue: '#bbb5f2', brightMagenta: '#edaad2', brightCyan: '#b5e7e4', brightWhite: '#fff4f8',
    },
    bg: { image: SAKURA_BACKGROUND, dim: 0.22, tint: '71, 31, 68', base: '#2b1833' },
    cursorFx: 'sakura',
    clickFx: true, // 点击迸出爱心/花瓣
  },
  // Image 2 生成的「霓虹雨夜」：和樱花一样只作为可编辑预装主题的配色 base，
  // hidden 避免菜单同时出现一份不可编辑内置项和一份可编辑预装项。
  'neon-rain': {
    name: '🌧️ 霓虹雨夜',
    hidden: true,
    ui: 'neon-rain',
    solidBackground: '#07111f',
    theme: {
      background: 'rgba(7, 17, 31, 0)', foreground: '#d7f5ff', cursor: '#40e0ff',
      cursorAccent: '#07111f', selectionBackground: 'rgba(64, 224, 255, 0.26)',
      black: '#07111f', red: '#ff6b8a', green: '#55e6b2', yellow: '#e8cf78',
      blue: '#66a8ff', magenta: '#b18cff', cyan: '#40e0ff', white: '#c8d9ec',
      brightBlack: '#53657d', brightRed: '#ff8ca2', brightGreen: '#79f2c5', brightYellow: '#f4df93',
      brightBlue: '#8bc0ff', brightMagenta: '#c6a8ff', brightCyan: '#83efff', brightWhite: '#f0f8ff',
    },
    bg: { image: NEON_RAIN_BACKGROUND, dim: 0.18, tint: '7, 17, 31', base: '#07111f' },
    cursorFx: 'neon-rain',
    clickFx: false,
  },
  // 黛月华裳：青黛、玉色与鎏金组成的国风配色；人物右置，左侧保留代码阅读区。
  'guofeng': {
    name: '🪷 黛月华裳',
    hidden: true,
    ui: 'guofeng',
    cursorFx: 'guofeng',
    // 图片主题的半透明输入区会放大块状光标的明暗切换；保持光标常亮，
    // 避免看起来像整条输入框随 1s 光标动画闪动。
    cursorBlink: false,
    solidBackground: '#0e1a1c',
    theme: {
      background: 'rgba(14, 26, 28, 0)', foreground: '#e8e0cf', cursor: '#ebb95b',
      cursorAccent: '#0e1a1c', selectionBackground: 'rgba(190, 70, 58, 0.32)',
      black: '#152326', red: '#cf665b', green: '#7fab86', yellow: '#d4b36a',
      blue: '#739ab3', magenta: '#ae7f98', cyan: '#72b3aa', white: '#d8d2c2',
      brightBlack: '#657578', brightRed: '#eb897d', brightGreen: '#a4c5a8', brightYellow: '#e6cb85',
      brightBlue: '#98b8cd', brightMagenta: '#c9a3b6', brightCyan: '#9fd1ca', brightWhite: '#fff7e6',
    },
    bg: {
      image: GUOFENG_BACKGROUND,
      dim: 0.22,
      tint: '14, 27, 29',
      base: '#0e1a1c',
      position: 'center 14%',
    },
    characterScene: { id: 'guofeng-beauty' },
    clickFx: true,
  },
};
let currentTheme = localStorage.getItem('term-theme') || 'classic';

// 将当前主题标记同步到 dock 与根文档，确保左栏、顶栏、项目总览、右栏与独立浮层菜单一致换肤。
function syncThemeUiRoot(def) {
  const ui = def?.ui || '';
  const tone = def?.tone === 'light' ? 'light' : 'dark';
  const hasBg = Boolean(def?.bg?.image);
  const tint = hasBg && def.bg.tint ? def.bg.tint : '';
  const roots = [termEl.dock, document.documentElement];
  roots.forEach(node => {
    if (!node) return;
    node.dataset.themeUi = ui;
    node.dataset.themeTone = tone;
    if (hasBg) node.dataset.themeHasBg = '1';
    else delete node.dataset.themeHasBg;
    if (tint) node.style.setProperty('--theme-tint-rgb', tint);
    else node.style.removeProperty('--theme-tint-rgb');
  });
  syncNativeWindowTheme(tone);
}

// 系统标题栏跟随主题深浅：浅色主题不再顶着一条深色标题栏。
let nativeWindowTone = '';
function syncNativeWindowTheme(tone) {
  if (tone === nativeWindowTone) return;
  nativeWindowTone = tone;
  try {
    const win = window.__TAURI__?.window?.getCurrentWindow?.();
    const pending = win?.setTheme?.(tone);
    if (pending && typeof pending.catch === 'function') {
      pending.catch(err => console.warn('同步窗口标题栏主题失败：', err));
    }
  } catch (err) {
    console.warn('同步窗口标题栏主题失败：', err);
  }
}

// 应用终端图片背景：有 bg.image 时在独立背景层铺图并叠加遮罩，否则使用纯色底。
// 普通模式铺满 dock；并排模式由 CSS 收进左侧 Coding 区，xterm 保持透明。
function applyTermBackground(def) {
  const dock = termEl.dock, backdrop = termEl.backdrop, b = termEl.bodies;
  if (!dock || !backdrop || !b) return;
  syncThemeUiRoot(def);
  if (def && def.bg && def.bg.image) {
    const dim = def.bg.dim != null ? def.bg.dim : 0.3;
    const tint = def.bg.tint || '20, 12, 20';
    // 背景层在普通模式覆盖整个 dock；并排模式由 CSS 将它收进左侧 Coding 区，
    // 使右置人物不会被网页/游戏面板盖住。头栏、侧栏和终端仍共享连续画面。
    dock.style.backgroundColor = def.bg.base || '#1b1420';
    dock.style.backgroundImage = 'none';
    backdrop.style.backgroundImage =
      `linear-gradient(rgba(${tint}, ${dim}), rgba(${tint}, ${dim})), url("${def.bg.image}")`;
    backdrop.style.backgroundSize = 'cover';
    backdrop.style.backgroundPosition = def.bg.position || 'center';
    backdrop.style.backgroundRepeat = 'no-repeat';
    dock.classList.add('has-bg');
    b.classList.add('has-bg');       // 触发 CSS 强制 xterm 各层透明，让 dock 背景透上来
    b.style.background = 'transparent';
    b.style.backgroundImage = 'none';
  } else {
    dock.classList.remove('has-bg');
    b.classList.remove('has-bg');
    dock.style.backgroundImage = 'none';
    dock.style.backgroundColor = '';   // 还原到 CSS 的 #1b1f27
    backdrop.style.backgroundImage = 'none';
    backdrop.style.backgroundSize = '';
    backdrop.style.backgroundPosition = '';
    backdrop.style.backgroundRepeat = '';
    b.style.backgroundImage = 'none';
    b.style.background = def.theme.background;
  }
}
if (!TERM_THEMES[currentTheme] && !String(currentTheme).startsWith('custom:')) currentTheme = 'classic';

// ===== DIY 自定义主题：换背景图 / 遮罩调节 / 多套保存（term-themes.json）+ 点击特效 =====
let termCustomThemes = [];       // 自定义主题表（get_term_themes 拉取）
let currentThemeDef = TERM_THEMES[currentTheme] || TERM_THEMES.classic; // custom:* 启动先兜底，initTermTheme 精确应用
const themeImageCache = new Map(); // 'file:<name>' → data URL，避免重复 IPC 读图

// 主题 key（内置 key 或 'custom:<id>'）→ 可应用的 def {name, theme, bg?, clickFx}
async function resolveThemeDef(key) {
  if (TERM_THEMES[key]) return TERM_THEMES[key];
  if (String(key).startsWith('custom:')) {
    const t = termCustomThemes.find(x => x.id === key.slice(7));
    if (t) return buildCustomDef(t);
  }
  return TERM_THEMES.classic;
}

async function buildCustomDef(t) {
  const base = TERM_THEMES[t.base] || TERM_THEMES.classic;
  const def = {
    name: t.name,
    theme: { ...base.theme },
    clickFx: !!t.clickFx,
    ui: base.ui || '',
    tone: base.tone || 'dark',
    cursorFx: base.cursorFx || '',
    cursorBlink: base.cursorBlink !== false,
    characterScene: base.characterScene && t.image === `builtin:${base.bg?.image}`
      ? { ...base.characterScene }
      : null,
  };
  const url = await resolveThemeImage(t.image);
  if (url) {
    def.theme.background = 'rgba(0, 0, 0, 0)'; // 带图必须全透底，立绘才透得上来
    def.bg = {
      image: url,
      dim: t.dim != null ? t.dim : 0.3,
      tint: t.tint || '120, 45, 95',
      base: (base.bg && base.bg.base) || base.solidBackground || '#1b1420',
      position: (base.bg && t.image === `builtin:${base.bg.image}` ? base.bg.position : BUILTIN_BG_POSITIONS[t.image]) || 'center',
    };
  } else {
    // 带图 base 的调色板背景本身是透明的；用户切到「无图」时必须补回实色。
    def.theme.background = base.solidBackground || base.theme.background;
  }
  return def;
}

// 背景图引用 → 可用 URL："builtin:<path>" 直接用；"file:<name>" 走后端读成 data URL 并缓存
async function resolveThemeImage(image) {
  if (!image) return '';
  if (image.startsWith('builtin:')) return image.slice(8);
  if (image.startsWith('file:')) {
    if (themeImageCache.has(image)) return themeImageCache.get(image);
    try {
      const url = await invoke('load_theme_image', { name: image.slice(5) });
      themeImageCache.set(image, url);
      return url;
    } catch (e) { appLog('error', '加载主题背景图失败：' + e); return ''; }
  }
  return image;
}

// 把解析好的 def 应用到所有会话与 dock（DIY 面板实时预览也走这里，不落盘）
function applyThemeDef(def) {
  currentThemeDef = def;
  syncThemeUiRoot(def);
  const hasBg = !!def.bg;
  themePointer.applyTheme({
    cursor: hasBg ? def.cursorFx : '',
    clickFx: !!def.clickFx,
    effect: def.cursorFx,
  });
  sessions.forEach(s => {
    clearImageTerminalCellBackgrounds(s.bodyEl);
    s.term.options.allowTransparency = hasBg;
    s.term.options.theme = def.theme;
    // 仅明确关闭的主题使用常亮光标；切回其他主题时同步恢复闪烁。
    s.term.options.cursorBlink = def.cursorBlink !== false;
    if (hasBg) clearTermAtlas(s.term);
    if (hasBg) scheduleImageCellBackgroundSync(s);
  });
  // 带图主题拆掉全部 WebGL；切回纯色主题只给当前可见窗格挂回 WebGL 并清图集。
  syncVisibleSessionWebgl({ forceClearAtlas: !hasBg });
  characterTheme.applyTheme(def.characterScene?.id || '');
  applyTermBackground(def);
}

// 预装「樱花暮色」主题：Image 2 立绘作为可编辑可删除的自定义主题。
// base 仍指向 TERM_THEMES.sakura 的深梅紫调色板(hidden 保留),icon 用专属花朵图。
const SAKURA_PRESET = {
  id: 'sakura-default', name: '🌸 樱花暮色', base: 'sakura',
  image: `builtin:${SAKURA_BACKGROUND}`, dim: 0.22, tint: '71, 31, 68',
  clickFx: true, icon: SAKURA_ICON, createdAt: '',
};
const NEON_RAIN_PRESET = {
  id: 'neon-rain-default', name: '🌧️ 霓虹雨夜', base: 'neon-rain',
  image: `builtin:${NEON_RAIN_BACKGROUND}`, dim: 0.18, tint: '7, 17, 31',
  clickFx: false, icon: NEON_RAIN_ICON, createdAt: '',
};
const GUOFENG_PRESET = {
  id: 'guofeng-beauty-default', name: '🪷 黛月华裳', base: 'guofeng',
  image: `builtin:${GUOFENG_BACKGROUND}`, dim: 0.22, tint: '14, 27, 29',
  clickFx: true, icon: GUOFENG_ICON, createdAt: '',
};
const AURORA_SILK_PRESET = {
  id: 'aurora-silk-default', name: '极光流影', base: 'aurora-silk',
  image: `builtin:${AURORA_SILK_BACKGROUND}`, dim: 0.08, tint: '10, 12, 28',
  clickFx: false, icon: AURORA_SILK_ICON, createdAt: '',
};
const MISTY_PINE_PRESET = {
  id: 'misty-pine-default', name: '松岚暮雾', base: 'misty-pine',
  image: `builtin:${MISTY_PINE_BACKGROUND}`, dim: 0.04, tint: '14, 22, 25',
  clickFx: false, icon: MISTY_PINE_ICON, createdAt: '',
};
// 早期预装版本借用了东京夜色 / 暮林苔绿配色且遮罩偏重；未被用户改过的字段启动时迁移到新参数。
const BACKGROUND_PRESET_MIGRATIONS = [
  { preset: AURORA_SILK_PRESET, legacyBase: 'tokyo-night', legacyDim: 0.16, legacyTint: '16, 20, 38' },
  { preset: MISTY_PINE_PRESET, legacyBase: 'everforest', legacyDim: 0.20, legacyTint: '22, 30, 33' },
];

// 启动：拉自定义主题表 + 恢复上次主题（可能是 custom:*）
async function initTermTheme() {
  try { termCustomThemes = await invoke('get_term_themes'); } catch (_) { termCustomThemes = []; }
  // 旧资源已从安装包移除：所有仍引用旧内置图的主题都换到 v2，避免自定义主题断图。
  // 名称、遮罩和浓度只迁移默认樱花项，其他用户设置保持不动。
  let themesDirty = false;
  termCustomThemes.forEach(t => {
    let migrated = false;
    if (t.image === `builtin:${LEGACY_SAKURA_BACKGROUND}`) {
      t.image = SAKURA_PRESET.image;
      migrated = true;
    }
    if (t.icon === LEGACY_SAKURA_ICON) {
      t.icon = SAKURA_PRESET.icon;
      migrated = true;
    }
    if (t.image === `builtin:${LEGACY_GUOFENG_BACKGROUND}`) {
      t.image = GUOFENG_PRESET.image;
      migrated = true;
    }
    if (t.id === SAKURA_PRESET.id && t.base === 'sakura') {
      if (t.name === '🌸 樱花') { t.name = SAKURA_PRESET.name; migrated = true; }
      if (t.dim === 0.30) { t.dim = SAKURA_PRESET.dim; migrated = true; }
      if (t.tint === '120, 45, 95') { t.tint = SAKURA_PRESET.tint; migrated = true; }
    }
    BACKGROUND_PRESET_MIGRATIONS.forEach(({ preset, legacyBase, legacyDim, legacyTint }) => {
      if (t.id !== preset.id) return;
      if (t.base === legacyBase) { t.base = preset.base; migrated = true; }
      if (t.dim === legacyDim) { t.dim = preset.dim; migrated = true; }
      if (t.tint === legacyTint) { t.tint = preset.tint; migrated = true; }
    });
    themesDirty ||= migrated;
  });

  // 每个预装主题各有一次性标记：用户删掉后不复活；首次保存失败则不写标记，下次启动重试。
  const themeSeeds = [
    ['term-aurora-silk-seeded', AURORA_SILK_PRESET],
    ['term-misty-pine-seeded', MISTY_PINE_PRESET],
    ['term-sakura-seeded', SAKURA_PRESET],
    ['term-neon-rain-seeded', NEON_RAIN_PRESET],
    ['term-guofeng-beauty-seeded', GUOFENG_PRESET],
  ];
  const seedResult = await seedThemePresets({
    themes: termCustomThemes,
    entries: themeSeeds,
    hasMarker: marker => !!localStorage.getItem(marker),
    markMarker: marker => localStorage.setItem(marker, '1'),
    saveThemes: themes => invoke('save_term_themes', { themes }),
    dirty: themesDirty,
  });
  termCustomThemes = seedResult.themes;
  if (seedResult.error) appLog('error', '保存预装终端主题失败：' + seedResult.error);

  // 老用户此前选中的是已降级的内置樱花时，迁移到可编辑预装项。
  if (currentTheme === 'sakura') {
    currentTheme = termCustomThemes.some(t => t.id === SAKURA_PRESET.id)
      ? 'custom:' + SAKURA_PRESET.id
      : 'classic';
    localStorage.setItem('term-theme', currentTheme);
  } else if (
    String(currentTheme).startsWith('custom:') &&
    !termCustomThemes.some(t => t.id === currentTheme.slice(7))
  ) {
    // JSON 被恢复/手动修改后，不能让 localStorage 永久指向不存在的主题。
    currentTheme = 'classic';
    localStorage.setItem('term-theme', currentTheme);
  }
  try { applyThemeDef(await resolveThemeDef(currentTheme)); } catch (_) {}
}

// —— DIY 面板：所有控件改动实时预览，保存整表回写 term-themes.json ——
const DIY_BASES = [
  ['tokyo-night', '东京夜色'],
  ['catppuccin-mocha', '摩卡奶咖'],
  ['everforest', '暮林苔绿'],
  ['obsidian', '黑曜微光'],
  ['warm-paper', '素笺暖白'],
  ['aurora-silk', '极光流影'],
  ['misty-pine', '松岚暮雾'],
  ['guofeng', '黛月华裳'],
  ['sakura', '樱花暮色'],
  ['neon-rain', '霓虹雨夜'],
  ['homebrew', 'Homebrew'],
  ['classic', '默认深色'],
];
const DIY_TINTS = [
  { name: '青黛', v: '14, 27, 29' },
  { name: '玫瑰粉', v: '120, 45, 95' },
  { name: '薰衣草', v: '96, 64, 160' },
  { name: '薄荷', v: '30, 90, 75' },
  { name: '天蓝', v: '40, 70, 140' },
  { name: '暗夜', v: '20, 12, 20' },
];
let diyEl = null, diyEditing = null, diyPrevKey = null;

function ensureDiyPanel() {
  if (diyEl) return;
  diyEl = document.createElement('div');
  diyEl.className = 'term-diy';
  diyEl.innerHTML =
    `<div class="term-diy-head"><span>DIY 主题</span>` +
    `<span class="term-diy-x" title="取消并关闭"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 18L18 6M6 6l12 12"/></svg></span></div>` +
    `<div class="term-diy-row"><label>名称</label><input class="term-diy-input" id="diy-name" placeholder="我的主题" maxlength="12"></div>` +
    `<div class="term-diy-row"><label>配色</label><div class="term-diy-chips" id="diy-base"></div></div>` +
    `<div class="term-diy-row"><label>背景</label><div class="term-diy-chips" id="diy-img"></div></div>` +
    `<div class="term-diy-row"><label>遮罩</label><div class="term-diy-swatches" id="diy-tint"></div></div>` +
    `<div class="term-diy-row"><label>浓度</label><input type="range" id="diy-dim" min="0" max="0.7" step="0.02"><span class="term-diy-dimval" id="diy-dim-val"></span></div>` +
    `<div class="term-diy-row"><label>特效</label><label class="term-diy-fx"><input type="checkbox" id="diy-fx"> 点击主题粒子</label></div>` +
    `<div class="term-diy-btns">` +
    `<button class="btn btn-danger btn-sm" id="diy-del" style="display:none;">删除</button>` +
    `<span class="term-diy-spacer"></span>` +
    `<button class="btn btn-default btn-sm" id="diy-cancel">取消</button>` +
    `<button class="btn btn-primary btn-sm" id="diy-save">保存</button></div>`;
  termEl.dock.appendChild(diyEl);
  diyEl.querySelector('.term-diy-x').onclick = diyCancel;
  diyEl.querySelector('#diy-cancel').onclick = diyCancel;
  diyEl.querySelector('#diy-save').onclick = diySave;
  diyEl.querySelector('#diy-del').onclick = diyDelete;
  diyEl.querySelector('#diy-name').oninput = (e) => { diyEditing.name = e.target.value; };
  diyEl.querySelector('#diy-dim').oninput = (e) => {
    diyEditing.dim = parseFloat(e.target.value);
    diyEl.querySelector('#diy-dim-val').textContent = Math.round(diyEditing.dim * 100) + '%';
    diyPreview();
  };
  diyEl.querySelector('#diy-fx').onchange = (e) => { diyEditing.clickFx = e.target.checked; diyPreview(); };
}

function fillDiyForm() {
  diyEl.querySelector('#diy-name').value = diyEditing.name || '';
  diyEl.querySelector('#diy-dim').value = diyEditing.dim;
  diyEl.querySelector('#diy-dim-val').textContent = Math.round(diyEditing.dim * 100) + '%';
  diyEl.querySelector('#diy-fx').checked = !!diyEditing.clickFx;
  diyEl.querySelector('#diy-del').style.display =
    diyEditing.id && termCustomThemes.some(t => t.id === diyEditing.id) ? '' : 'none';
  // 基础配色
  const baseBox = diyEl.querySelector('#diy-base');
  baseBox.innerHTML = '';
  DIY_BASES.forEach(([key, name]) => {
    const c = document.createElement('span');
    c.className = 'term-diy-chip' + (diyEditing.base === key ? ' on' : '');
    c.textContent = name;
    c.onclick = () => { diyEditing.base = key; fillDiyForm(); diyPreview(); };
    baseBox.appendChild(c);
  });
  // 背景图：无图 / 预装背景 / 选本地图片（拷入 appdata，生成的新图从这里换上）
  const imgBox = diyEl.querySelector('#diy-img');
  imgBox.innerHTML = '';
  const isFile = (diyEditing.image || '').startsWith('file:');
  [
    ['', '无图'],
    [`builtin:${AURORA_SILK_BACKGROUND}`, '极光流影'],
    [`builtin:${MISTY_PINE_BACKGROUND}`, '松岚暮雾'],
    [`builtin:${GUOFENG_BACKGROUND}`, '黛月华裳'],
    [`builtin:${SAKURA_BACKGROUND}`, '樱花暮色'],
    [`builtin:${NEON_RAIN_BACKGROUND}`, '霓虹雨夜'],
  ].forEach(([v, name]) => {
    const c = document.createElement('span');
    c.className = 'term-diy-chip' + (diyEditing.image === v ? ' on' : '');
    c.textContent = name;
    c.onclick = () => { diyEditing.image = v; fillDiyForm(); diyPreview(); };
    imgBox.appendChild(c);
  });
  const pick = document.createElement('span');
  pick.className = 'term-diy-chip' + (isFile ? ' on' : '');
  pick.textContent = isFile ? '已选图片 · 重选…' : '选择图片…';
  pick.onclick = async () => {
    try {
      const name = await invoke('pick_theme_image');
      if (name) { diyEditing.image = 'file:' + name; fillDiyForm(); diyPreview(); }
    } catch (e) { msg('选图失败：' + e, 'error'); }
  };
  imgBox.appendChild(pick);
  // 遮罩色
  const tintBox = diyEl.querySelector('#diy-tint');
  tintBox.innerHTML = '';
  DIY_TINTS.forEach(t => {
    const s = document.createElement('span');
    s.className = 'term-diy-swatch' + (diyEditing.tint === t.v ? ' on' : '');
    s.title = t.name;
    s.style.background = `rgb(${t.v})`;
    s.onclick = () => { diyEditing.tint = t.v; fillDiyForm(); diyPreview(); };
    tintBox.appendChild(s);
  });
}

function openDiyPanel(theme) {
  ensureDiyPanel();
  diyPrevKey = currentTheme;
  diyEditing = theme
    ? { ...theme }
    : {
        id: '', name: '', base: 'sakura', image: SAKURA_PRESET.image,
        dim: SAKURA_PRESET.dim, tint: SAKURA_PRESET.tint, clickFx: true, createdAt: '',
      };
  fillDiyForm();
  diyEl.classList.add('active');
  diyPreview();
}

let themeApplyRevision = 0;

async function diyPreview() {
  const revision = ++themeApplyRevision;
  const draft = diyEditing ? { ...diyEditing } : null;
  if (!draft) return;
  try {
    const def = await buildCustomDef(draft);
    if (revision !== themeApplyRevision || !diyEditing) return;
    applyThemeDef(def);
  } catch (_) {}
}

async function diyCancel() {
  const revision = ++themeApplyRevision;
  diyEl.classList.remove('active');
  diyEditing = null;
  try {
    const def = await resolveThemeDef(diyPrevKey);
    if (revision !== themeApplyRevision) return;
    applyThemeDef(def);
  } catch (_) {}
  renderThemeMenu();
}

async function diySave() {
  if (!diyEditing) return;
  if (!diyEditing.name.trim()) diyEditing.name = '我的主题';
  if (!diyEditing.id) diyEditing.id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const nextThemes = termCustomThemes.map(t => ({ ...t }));
  const i = termCustomThemes.findIndex(t => t.id === diyEditing.id);
  if (i >= 0) nextThemes[i] = { ...diyEditing };
  else nextThemes.push({ ...diyEditing });
  try {
    termCustomThemes = await invoke('save_term_themes', { themes: nextThemes });
  } catch (e) { msg('保存失败：' + e, 'error'); return; }
  const key = 'custom:' + diyEditing.id;
  diyEl.classList.remove('active');
  diyEditing = null;
  await setTermTheme(key);
  msg('主题已保存', 'success');
}

function diyDelete() {
  if (!diyEditing || !diyEditing.id) return;
  const deletedId = diyEditing.id;
  const deletedKey = 'custom:' + deletedId;
  const deletedName = diyEditing.name || '未命名主题';
  askConfirm('主题', deletedName, async () => {
    const nextThemes = termCustomThemes.filter(t => t.id !== deletedId);
    termCustomThemes = await invoke('save_term_themes', { themes: nextThemes });
    diyEl.classList.remove('active');
    diyEditing = null;
    await setTermTheme(diyPrevKey === deletedKey ? 'classic' : diyPrevKey);
    msg('主题已删除', 'success');
  });
}

// 终端字号（⌘+ / ⌘- / ⌘0 调整，⌘+滚轮缩放，持久化）
const TERM_FONT_MIN = 8, TERM_FONT_MAX = 32, TERM_FONT_DEFAULT = 13;
let currentFontSize = parseInt(localStorage.getItem('term-fontsize'), 10) || TERM_FONT_DEFAULT;
if (currentFontSize < TERM_FONT_MIN || currentFontSize > TERM_FONT_MAX) currentFontSize = TERM_FONT_DEFAULT;

const sessions = new Map(); // id -> { term, fit, tabEl, bodyEl, name, status, attention }
let activeSession = null;
let termSeq = 0;
let termEventsBound = false;
let terminalPaneLayout = 'single';
let terminalPaneAssignments = [null];
let tabUseSequence = 0;
let closedTabs = [];
const pinnedSessionIds = new Set();

function syncPinnedTabOrder() {
  const ordered = orderTabsWithPins([...sessions.keys()], pinnedSessionIds);
  for (const sid of ordered) {
    const s = sessions.get(sid);
    if (!s) continue;
    s.tabEl.classList.toggle('is-pinned', pinnedSessionIds.has(sid));
    termEl.tabs.appendChild(s.tabEl);
  }
  ensureActiveTabVisible();
}

function togglePinSession(id) {
  if (!sessions.has(id)) return;
  if (pinnedSessionIds.has(id)) pinnedSessionIds.delete(id);
  else pinnedSessionIds.add(id);
  syncPinnedTabOrder();
}

let tabRenameTargetId = '';
function openTabRenameModal(id) {
  const session = sessions.get(id);
  const overlay = $('tab-rename-overlay');
  const input = $('tab-rename-input');
  if (!session || !overlay || !input) return;
  tabRenameTargetId = id;
  input.value = session.name || '';
  overlay.classList.add('active');
  void workspaceController?.setFloatingUiOpen('tab-rename-modal', true);
  requestAnimationFrame(() => {
    input.focus();
    input.select();
  });
}

function closeTabRenameModal() {
  const overlay = $('tab-rename-overlay');
  if (!overlay) return;
  const wasOpen = overlay.classList.contains('active');
  overlay.classList.remove('active');
  tabRenameTargetId = '';
  if (wasOpen) void workspaceController?.setFloatingUiOpen('tab-rename-modal', false);
}

function setupTabRenameModal() {
  const overlay = $('tab-rename-overlay');
  const form = $('tab-rename-form');
  const input = $('tab-rename-input');
  if (!overlay || !form || !input) return;
  $('tab-rename-close')?.addEventListener('click', closeTabRenameModal);
  $('tab-rename-cancel')?.addEventListener('click', closeTabRenameModal);
  overlay.addEventListener('click', e => { if (e.target === overlay) closeTabRenameModal(); });
  form.addEventListener('submit', e => {
    e.preventDefault();
    const id = tabRenameTargetId;
    const nextName = input.value.trim();
    closeTabRenameModal();
    const session = id ? sessions.get(id) : null;
    if (!session || !nextName) return;
    session.name = nextName;
    const tabNameEl = session.tabEl.querySelector('.term-tab-name');
    if (tabNameEl) {
      tabNameEl.textContent = nextName;
      tabNameEl.title = nextName;
    }
    const paneNameEl = session.paneHeadEl?.querySelector('.term-pane-name');
    if (paneNameEl) {
      paneNameEl.textContent = nextName;
      paneNameEl.title = nextName;
    }
    persistSessionLayout();
    renderWorkspaceProjectTree();
  });
}

async function reopenLastClosedTab() {
  const { entry, rest } = popClosedTab(closedTabs);
  if (!entry) {
    msg('没有可恢复的已关闭终端', 'info');
    return;
  }
  closedTabs = rest;
  const tool = normalizeCliToolName(entry.autoCmd);
  const autoCmd = tool ? restoredCliCommand(entry.autoCmd) : entry.autoCmd;
  await createSession({ cwd: entry.cwd, name: entry.name, autoCmd });
}

async function restartSession(id) {
  const session = sessions.get(id);
  if (!session) return;
  const { cwd, name, tool } = session;
  if (session.status === 'running') {
    const closed = await closeSession(id);
    if (!closed) return;
  } else {
    finalizeSessionClose(id);
  }
  const toolId = normalizeCliToolName(tool);
  const nextCmd = toolId ? restoredCliCommand(tool) : tool;
  await createSession({ cwd, name, autoCmd: nextCmd });
}

let worktreeRepoPath = '';
let worktreeLoading = false;

async function refreshWorktreeList() {
  const listEl = $('worktree-list');
  if (!listEl || !worktreeRepoPath) return;
  listEl.innerHTML = '<div class="tree-empty">加载中…</div>';
  try {
    const items = await invoke('git_worktree_list', { path: worktreeRepoPath });
    if (!items.length) {
      listEl.innerHTML = '<div class="tree-empty">暂无 Worktree</div>';
      return;
    }
    listEl.innerHTML = '';
    for (const wt of items) {
      const row = document.createElement('div');
      row.className = 'worktree-row';
      const label = wt.branch || (wt.isDetached ? `HEAD ${wt.head}` : 'detached');
      row.innerHTML =
        `<div class="worktree-row-main">`
        + `<div class="worktree-row-head">`
        + `<span>${esc(label)}</span>`
        + (wt.isMain ? `<span class="worktree-pill is-main">主工作区</span>` : '')
        + (wt.dirty ? `<span class="worktree-pill is-dirty">有改动</span>` : '')
        + `</div>`
        + `<div class="worktree-row-path" title="${escAttr(wt.path)}">${esc(wt.path)}</div>`
        + `</div>`
        + `<div class="worktree-row-ops">`
        + `<button type="button" class="btn btn-default btn-xs" data-wt-open="1">打开终端</button>`
        + (!wt.isMain ? `<button type="button" class="btn btn-danger btn-xs" data-wt-remove="1">移除</button>` : '')
        + `</div>`;
      row.querySelector('[data-wt-open]')?.addEventListener('click', () => {
        closeWorktreeModal();
        const folderName = wt.branch || wt.path.split(/[/\\]/).filter(Boolean).pop() || 'worktree';
        const reg = findProjectByCwd(worktreeRepoPath);
        const lastCli = reg ? normalizeCliToolName(getProjectActivity(reg.id)?.cli) : '';
        const autoCmd = lastCli ? cliCommandName(lastCli) : '';
        void createSession({ cwd: wt.path, name: folderName, autoCmd });
      });
      row.querySelector('[data-wt-remove]')?.addEventListener('click', () => {
        const doRemove = async (force) => {
          try {
            await invoke('git_worktree_remove', {
              repoPath: worktreeRepoPath,
              worktreePath: wt.path,
              force,
            });
            msg('已移除 Worktree', 'success');
            await refreshWorktreeList();
          } catch (err) {
            const text = String(err?.message || err);
            if (!force && text.includes('未提交修改')) {
              showConfirm({
                title: '强制移除 Worktree',
                message: `${label} 存在未提交修改，强制移除将丢弃该目录改动。`,
                confirmText: '强制移除',
                danger: true,
                onConfirm: () => doRemove(true),
              });
            } else {
              msg('移除失败：' + text, 'error');
            }
          }
        };
        void doRemove(false);
      });
      listEl.appendChild(row);
    }
  } catch (err) {
    listEl.innerHTML = `<div class="tree-empty">${esc(String(err?.message || err))}</div>`;
  }
}

async function openWorktreeModal(repoPath, title = '') {
  const overlay = $('worktree-overlay');
  if (!overlay || !repoPath) return;
  worktreeRepoPath = repoPath;
  const titleEl = $('worktree-title');
  if (titleEl) titleEl.textContent = title ? `Worktree · ${title}` : 'Worktree';
  const branchInput = $('worktree-branch-input');
  const baseInput = $('worktree-base-input');
  if (branchInput) branchInput.value = '';
  if (baseInput) baseInput.value = '';
  overlay.classList.add('active');
  void workspaceController?.setFloatingUiOpen('worktree-modal', true);
  await refreshWorktreeList();
  branchInput?.focus();
}

function closeWorktreeModal() {
  const overlay = $('worktree-overlay');
  if (!overlay) return;
  const wasOpen = overlay.classList.contains('active');
  overlay.classList.remove('active');
  worktreeRepoPath = '';
  if (wasOpen) void workspaceController?.setFloatingUiOpen('worktree-modal', false);
}

function setupWorktreeModal() {
  const overlay = $('worktree-overlay');
  const form = $('worktree-create-form');
  if (!overlay || !form) return;
  $('worktree-close')?.addEventListener('click', closeWorktreeModal);
  overlay.addEventListener('click', e => { if (e.target === overlay) closeWorktreeModal(); });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (worktreeLoading || !worktreeRepoPath) return;
    const branch = $('worktree-branch-input')?.value.trim() || '';
    const base = $('worktree-base-input')?.value.trim() || '';
    if (!branch) {
      msg('请输入分支名', 'error');
      return;
    }
    worktreeLoading = true;
    const btn = $('worktree-create-btn');
    if (btn) btn.disabled = true;
    try {
      const res = await invoke('git_worktree_create', {
        path: worktreeRepoPath,
        branch,
        base: base || null,
      });
      if ($('worktree-branch-input')) $('worktree-branch-input').value = '';
      if ($('worktree-base-input')) $('worktree-base-input').value = '';
      const copied = Array.isArray(res?.copiedFiles) && res.copiedFiles.length
        ? `（已同步 ${res.copiedFiles.length} 份环境配置）`
        : '';
      msg(`已创建 ${res?.worktree?.branch || branch}${copied}`, 'success');
      await refreshWorktreeList();
    } catch (err) {
      msg('创建失败：' + (err?.message || err), 'error');
    } finally {
      worktreeLoading = false;
      if (btn) btn.disabled = false;
    }
  });
}

// ===== 终端内查找（⌘F）=====
let findMatches = [];
let findCurrentIndex = -1;
let findCaseSensitive = false;

function readActiveTerminalBufferLines() {
  const session = activeSession ? sessions.get(activeSession) : null;
  const buf = session?.term?.buffer?.active;
  if (!buf) return [];
  const lines = [];
  for (let i = 0; i < buf.length; i += 1) {
    const line = buf.getLine(i);
    lines.push(line ? line.translateToString(true) : '');
  }
  return lines;
}

function focusFindMatch(index) {
  const session = activeSession ? sessions.get(activeSession) : null;
  if (!session || !findMatches.length || index < 0 || index >= findMatches.length) {
    if (termEl.findCount) termEl.findCount.textContent = formatFindCounter(-1, 0, termEl.findInput?.value || '');
    return;
  }
  findCurrentIndex = index;
  const m = findMatches[index];
  try {
    session.term.select(m.col, m.row, m.length);
    session.term.scrollToLine(Math.max(0, m.row - Math.floor((session.term.rows || 24) / 3)));
  } catch (_) {}
  if (termEl.findCount) termEl.findCount.textContent = formatFindCounter(findCurrentIndex, findMatches.length, termEl.findInput?.value || '');
}

function runTerminalFind(jumpDelta = 0) {
  const query = termEl.findInput?.value || '';
  if (!query) {
    findMatches = [];
    findCurrentIndex = -1;
    if (termEl.findCount) termEl.findCount.textContent = '';
    try { sessions.get(activeSession)?.term?.clearSelection?.(); } catch (_) {}
    return;
  }
  findMatches = findBufferMatches(readActiveTerminalBufferLines(), query, { caseSensitive: findCaseSensitive });
  if (!findMatches.length) {
    findCurrentIndex = -1;
    if (termEl.findCount) termEl.findCount.textContent = formatFindCounter(-1, 0, query);
    return;
  }
  const nextIdx = jumpDelta === 0
    ? (findCurrentIndex >= 0 && findCurrentIndex < findMatches.length ? findCurrentIndex : findMatches.length - 1)
    : stepFindMatchIndex(findCurrentIndex, findMatches.length, jumpDelta);
  focusFindMatch(nextIdx);
}

function openTerminalFind() {
  if (!termEl.findBar || !termEl.findInput || !activeSession) return;
  termEl.findBar.hidden = false;
  termEl.findInput.focus();
  termEl.findInput.select();
  if (termEl.findInput.value) runTerminalFind(0);
}

function closeTerminalFind() {
  if (!termEl.findBar || termEl.findBar.hidden) return;
  termEl.findBar.hidden = true;
  findMatches = [];
  findCurrentIndex = -1;
  if (termEl.findCount) termEl.findCount.textContent = '';
  if (activeSession) sessions.get(activeSession)?.term.focus();
}

function setupTerminalFind() {
  if (!termEl.findInput) return;
  termEl.findInput.addEventListener('input', () => {
    findCurrentIndex = -1;
    runTerminalFind(0);
  });
  termEl.findInput.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      runTerminalFind(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeTerminalFind();
    }
  });
  termEl.findPrev?.addEventListener('click', () => runTerminalFind(-1));
  termEl.findNext?.addEventListener('click', () => runTerminalFind(1));
  termEl.findClose?.addEventListener('click', closeTerminalFind);
  termEl.findCase?.addEventListener('click', () => {
    findCaseSensitive = !findCaseSensitive;
    termEl.findCase.setAttribute('aria-pressed', String(findCaseSensitive));
    findCurrentIndex = -1;
    runTerminalFind(0);
  });
}
function terminalNavigationRows() {
  return Array.from(sessions, ([id, s]) => ({
    id, name: s.name, cwd: normalizeProjectMemoryCwd(s.cwd),
    project: s.cwd ? findProjectByCwd(s.cwd)?.name || s.cwd.split(/[\\/]/).filter(Boolean).pop() || s.cwd : '',
    tool: normalizeCliToolName(s.tool), fullAccess: s.fullAccess,
    status: s.status, attention: s.attention, active: id === activeSession,
    pane: s.tabPaneEl.textContent ? Number(s.tabPaneEl.textContent) : null,
    lastUsed: s.tabLastUsed || 0,
  }));
}
function reorderRunningProjectGroup({ draggedCwd, targetCwd, placement } = {}) {
  const entries = Array.from(sessions, ([id, s]) => ({
    id,
    cwd: normalizeProjectMemoryCwd(s.cwd),
  }));
  const orderedIds = reorderSessionIdsByGroup(entries, draggedCwd, targetCwd, placement);
  if (!orderedIds) return false;
  const ordered = [];
  const seen = new Set();
  for (const id of orderedIds) {
    const session = sessions.get(id);
    if (!session) continue;
    ordered.push([id, session]);
    seen.add(id);
  }
  for (const [id, session] of sessions) {
    if (!seen.has(id)) ordered.push([id, session]);
  }
  sessions.clear();
  for (const [id, session] of ordered) sessions.set(id, session);
  if (termEl.tabs) {
    for (const [, session] of ordered) {
      if (session.tabEl && session.tabEl.parentElement === termEl.tabs) {
        termEl.tabs.appendChild(session.tabEl);
      }
    }
  }
  syncRestoredOrderToSessions();
  persistSessionLayout();
  fitTerminalTabStrip();
  return true;
}
const terminalProjectNav = createTerminalProjectNav({
  nav: $('term-project-nav'),
  section: $('term-running-section'),
  list: $('term-project-list'),
  input: $('term-project-filter'),
  count: $('term-project-nav-count'),
  getRows: terminalNavigationRows,
  activate: (id, event) => {
    if (event && (event.metaKey || event.altKey || event.ctrlKey)) {
      openSessionInSplitPane(id);
      return;
    }
    activateSession(id);
  },
  onContextMenu: ({ group, row, x, y, line }) => {
    const registeredProject = group.cwd ? findProjectByCwd(group.cwd) : null;
    const target = runningGroupContextTarget(group, registeredProject);
    openProjectCliPicker(target, { x, y }, {
      fromRunningRow: true,
      heading: target.heading,
      group,
      registeredProject,
      runningToolCounts: target.runningToolCounts,
      contextRow: row,
      contextLine: line,
    });
  },
  onMiddleClick: id => confirmCloseSession(id),
  onJumpAttention: jumpToNextAttentionSession,
  onReorder: reorderRunningProjectGroup,
  attentionShortcut: /mac/i.test(navigator.platform || navigator.userAgent || '') ? '⌘J' : 'Ctrl+Shift+J',
  getSearchTargets: () => {
    const runningTargets = termEl.runningSection?.hidden
      ? []
      : [...$('term-project-list').querySelectorAll('.term-project-line > .term-project-name')];
    const treeTargets = el.projectTree
      ? [...el.projectTree.querySelectorAll('.ws-group:not(.is-collapsed) .ws-project-main')]
      : [];
    return [...runningTargets, ...treeTargets];
  },
  onFilterChange: () => {
    renderWorkspaceProjectTree();
    if (centerView === 'projects') renderProjectsHub();
  },
});
const terminalSwitcher = createTerminalSwitcher({
  button: termEl.switcherBtn,
  panel: $('terminal-switcher-panel'),
  input: $('terminal-switcher-input'),
  list: $('terminal-switcher-list'),
  getRows: terminalNavigationRows,
  activate: id => activateSession(id),
  setFloating: open => workspaceController?.setFloatingUiOpen('terminal-switcher', open),
});
const terminalNavObserver = new ResizeObserver(ensureActiveTabVisible);
terminalNavObserver.observe(termEl.tabs);
terminalNavObserver.observe(termEl.main);
let terminalFitFrame = 0;
let terminalFitTimer = null;
let terminalFitLastRunAt = 0;
let terminalFitForceResize = false;
const TERMINAL_RESIZE_INTERVAL_MS = 100;

const TERMINAL_LAYOUT_LABELS = {
  single: '单窗',
  columns: '左右分屏',
  rows: '上下分屏',
  main: '主从分屏',
  grid: '四宫格',
};

const sessionCloseCoordinator = createTerminalSessionCloseCoordinator({
  closeBackend: id => invoke('terminal_close', { id }),
  onClosed: finalizeSessionClose,
  onError: error => msg('关闭终端失败: ' + (error?.message || error), 'error'),
});

function scheduleImageCellBackgroundSync(session, renderRange = null) {
  if (!session || !(currentThemeDef && currentThemeDef.bg)) return;
  scheduleCellBackgroundSync(session, renderRange, range => {
    if (!session.bodyEl.isConnected || !(currentThemeDef && currentThemeDef.bg)) return;
    syncImageTerminalCellBackgrounds(session.bodyEl, range);
  });
}

// ===== 会话状态感知：AI 跑完/在等你时提醒 =====
let notifyEnabled = localStorage.getItem('term-notify') !== '0'; // 默认开
function applyBellState() {
  termEl.bellBtn.classList.toggle('active', notifyEnabled);
  termEl.bellBtn.title = notifyEnabled
    ? '会话提醒：开（AI 跑完/在等你时通知，点击关闭）'
    : '会话提醒：关（点击开启）';
}
function toggleNotify() {
  notifyEnabled = !notifyEnabled;
  localStorage.setItem('term-notify', notifyEnabled ? '1' : '0');
  applyBellState();
  msg(notifyEnabled ? '会话提醒已开启' : '会话提醒已关闭', notifyEnabled ? 'success' : 'info');
}
// 提示音（Web Audio，无需权限）
let audioCtx = null;
function beep() {
  try {
    const AC = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
    audioCtx = audioCtx || new AC();
    const t = audioCtx.currentTime;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.connect(g); g.connect(audioCtx.destination);
    o.type = 'sine'; o.frequency.setValueAtTime(880, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.start(t); o.stop(t + 0.32);
  } catch (_) {}
}
// 是否该弹系统通知：开关开 且 用户没在盯着这个会话看（在看就别打扰）
function shouldNotify(id) {
  if (!notifyEnabled) return false;
  const focusedOnIt = document.hasFocus()
    && developerTerminalVisible()
    && activeSession === id;
  return !focusedOnIt;
}
function markAttention(id) {
  const s = sessions.get(id);
  if (!s) return;
  s.attention = true;
  s.tabEl.classList.add('attention');
  updateTerminalPaneStatus(s);
  updateFabBadge();
}
function clearAttention(id) {
  const s = sessions.get(id);
  if (!s || !s.attention) return;
  s.attention = false;
  s.tabEl.classList.remove('attention');
  updateTerminalPaneStatus(s);
  updateFabBadge();
}

// ===== 会话恢复：记住上次的终端标签布局，重开应用一键还原 =====
// PTY 进程随应用退出无法真正续命，恢复的是"布局"——同目录、同 CLI 重新拉起；
// Claude/OpenCode/Grok 用 --continue，Codex 用 resume --last 接回该项目目录最近的对话。
let pendingSessionLayout = [];
try { pendingSessionLayout = normalizeSessionLayout(JSON.parse(localStorage.getItem('term-session-layout') || '[]')); } catch (_) {}
let sessionRestoreOrder = pendingSessionLayout.slice();
let restoringSessions = false;
function forgetPendingSessionRestore(session) {
  pendingSessionLayout = pendingSessionLayout.filter(entry => entry !== session.restoreEntry);
}
function syncRestoredOrderToSessions() {
  sessionRestoreOrder = sessionRestoreOrder.filter(entry => pendingSessionLayout.includes(entry));
}
function persistSessionLayout() {
  const layout = sessionLayoutEntries(sessions, pendingSessionLayout, sessionRestoreOrder);
  try { localStorage.setItem('term-session-layout', JSON.stringify(layout)); }
  catch (_) { appLog('warn', '终端布局保存失败，磁盘记录未更新'); }
}
function maybeRestoreSessions() {
  const layout = pendingSessionLayout.slice();
  if (!layout.length) return;
  const cmds = layout.filter(it => it && typeof it.autoCmd === 'string' && it.autoCmd)
    .map(it => normalizeCliToolName(it.autoCmd));
  const hasClaude = cmds.includes('claude');
  const hasCodex = cmds.includes('codex');
  const hasOpencode = cmds.includes('opencode');
  const hasGrok = cmds.includes('grok');
  const resumeNotes = [];
  if (hasClaude) resumeNotes.push('Claude 标签会用 --continue 接上次对话。');
  if (hasCodex) resumeNotes.push('Codex 标签会按项目目录续接最近一次对话。');
  if (hasOpencode) resumeNotes.push('OpenCode 标签会用 --continue 接上次对话。');
  if (hasGrok) resumeNotes.push('Grok 标签会用 --continue 接上次对话。');
  showConfirm({
    title: '恢复终端会话',
    message: `上次有 ${layout.length} 个终端会话，要恢复吗？\n同目录重新拉起对应 CLI。暂不恢复或恢复失败的标签会保留到下次。${resumeNotes.length ? '\n' + resumeNotes.join('\n') : ''}`,
    confirmText: '恢复',
    danger: false,
    onConfirm: () => restoreSessions(layout),
  });
}
async function restoreSessions(layout) {
  if (restoringSessions) return;
  restoringSessions = true;
  const startedAt = Date.now();
  const deferred = [];
  const slowTimers = new Map();
  const clearSlowTimer = item => {
    const timer = slowTimers.get(item);
    if (timer) {
      clearTimeout(timer);
      slowTimers.delete(item);
    }
  };
  try {
    const result = await restoreSessionLayout(layout, async (options, item) => {
      const autoCmd = await resumeCommandForRestoredTab(options.cwd, options.autoCmd);
      let startupTask = null;
      const id = await createSession({
        ...options,
        name: projectTabName(options.cwd, options.name),
        autoCmd,
        restoreEntry: item,
        onStartupTask: task => { startupTask = task; },
      });
      if (startupTask) {
        deferred.push({ item, task: startupTask });
        return 'deferred';
      }
      if (!pendingSessionLayout.includes(item)) return 'cancelled';
      return sessions.get(id)?.restorable === true;
    }, ({ phase, item, index, error }) => {
      const label = `${index + 1}/${layout.length} ${cliDisplayLabel(item.autoCmd) || '终端'}`;
      if (phase === 'start') {
        clearSlowTimer(item);
        const timer = setTimeout(() => {
          appLog('warn', `恢复终端：${label} 等待超过 15 秒，未完成布局仍保留`);
          msg(`终端恢复仍在进行（${label}），未完成的标签已保留`, 'info');
        }, 15000);
        slowTimers.set(item, timer);
      } else if (phase === 'deferred') {
        // 创建阶段已完成，继续沿用慢启动计时直到并发命令下发结算。
      } else {
        clearSlowTimer(item);
        if (phase === 'failure') {
          appLog('warn', `恢复终端：失败 ${label}${error ? `（${String(error?.message || error).slice(0, 200)}）` : ''}`);
        } else if (phase === 'cancelled') {
          appLog('info', `恢复终端：已取消 ${label}`);
        }
        if (phase === 'success') pendingSessionLayout = pendingSessionLayout.filter(entry => entry !== item);
        persistSessionLayout();
      }
    });
    if (deferred.length) {
      const outcomes = await Promise.all(deferred.map(async ({ item, task }) => {
        try {
          const ok = await task;
          if (!pendingSessionLayout.includes(item)) return 'cancelled';
          return ok === true ? 'success' : 'failure';
        } catch (error) {
          if (!pendingSessionLayout.includes(item)) return 'cancelled';
          appLog('warn', `恢复终端：启动命令失败（${String(error?.message || error).slice(0, 200)}）`);
          return 'failure';
        } finally {
          clearSlowTimer(item);
        }
      }));
      for (let i = 0; i < outcomes.length; i++) {
        const outcome = outcomes[i];
        const { item } = deferred[i];
        if (outcome === 'success') {
          result.succeeded++;
          pendingSessionLayout = pendingSessionLayout.filter(entry => entry !== item);
        } else if (outcome === 'cancelled') {
          result.cancelled++;
        } else {
          result.failed++;
        }
      }
      persistSessionLayout();
    }
    const elapsedMs = Date.now() - startedAt;
    appLog(
      result.failed ? 'warn' : 'info',
      `恢复终端完成：成功 ${result.succeeded}/${layout.length}，失败 ${result.failed}，已取消 ${result.cancelled}，耗时 ${elapsedMs} ms`,
    );
    msg(`终端恢复完成：成功 ${result.succeeded} 个，失败 ${result.failed} 个${result.failed ? '（已保留，下次可重试）' : ''}${result.cancelled ? `，已取消 ${result.cancelled} 个` : ''}`, result.failed ? 'info' : 'success');
  } finally {
    for (const timer of slowTimers.values()) clearTimeout(timer);
    slowTimers.clear();
    restoringSessions = false;
  }
}

/**
 * 恢复标签时要拼的续接命令。多数 CLI 的 `--continue` 能自己找回最近的会话；
 * Command Code 的 `--continue` 只认交互会话（对话工作台跑出来的 `-p` 会话不在
 * 里面），扑空就退出、标签会变成一个死 shell——所以先查本项目磁盘历史，拿精确
 * ID 续，真没有会话再开新会话。查询失败按"没有历史"处理，不拦住恢复。
 */
async function resumeCommandForRestoredTab(cwd, toolCommand) {
  const trimmed = String(toolCommand || '').trim();
  const tool = normalizeCliToolName(trimmed);
  if (!tool || !prefersExactResume(tool)) return restoredCliCommand(trimmed);
  // 布局里已经是精确续接（--session/--resume）就原样用；`--continue` 不可信，重算。
  if (extractResumedSessionId(trimmed)) return trimmed;
  // 启动变体（如 cmd 的 --yolo）是用户当时选的档，重算续接命令时必须留住。
  const variant = cliLaunchVariants(tool).find(item => trimmed.includes(item.args));
  const suffix = variant ? ` ${variant.args}` : '';
  let groups = [];
  try {
    const history = await loadProjectSessionHistory(cwd);
    groups = history?.groups || [];
  } catch (_) {
    groups = [];
  }
  // 自动续接要跳过体积超窗的会话：续一条已知必死的会话只会开出一个死标签，
  // 所以顺延到最近一条还装得下的；一条都没有时开新会话（跳过时写日志留痕）。
  const last = latestResumableHistorySession(groups, tool);
  if (!last) {
    const skipped = latestHistorySession(groups, tool);
    if (skipped?.id) {
      appLog('warn', `恢复 ${tool} 标签时跳过了体积超窗的会话 ${skipped.id}，改为新会话`);
    }
  }
  return `${last?.id ? launchCliCommand(tool, last.id) : cliCommandName(tool)}${suffix}`;
}

// ===== Prompt/Snippet 库：常用指令一键注入当前终端 =====
const SNIPPET_ICONS = {
  inject: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 9l5 5 5-5M12 14V3"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125"/></svg>',
  del: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166M18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
};
function snippetPreview(text) {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  return t.length > 44 ? t.slice(0, 44) + '…' : t;
}

let snippetMenuRevision = 0;
let snippetMenuOpening = false;

async function openSnippetMenu(anchorEl) {
  const revision = ++snippetMenuRevision;
  snippetMenuOpening = true;
  closeMemoryMenu();
  const webviewHidden = await workspaceController?.setFloatingUiOpen('snippet-menu', true);
  if (revision !== snippetMenuRevision) return;
  if (webviewHidden === false) {
    snippetMenuOpening = false;
    return;
  }
  snippetMenuOpening = false;
  const menu = $('snippet-menu');
  renderSnippetMenu();
  menu.classList.add('active'); // 先显示以测量尺寸
  const r = anchorEl.getBoundingClientRect();
  const left = Math.max(8, r.right - menu.offsetWidth);
  let top = r.bottom + 6;
  if (top + menu.offsetHeight > window.innerHeight - 8) top = r.top - menu.offsetHeight - 6;
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
}

function toggleSnippetMenu(anchorEl) {
  const menu = $('snippet-menu');
  if (snippetMenuOpening || menu.classList.contains('active')) closeSnippetMenu();
  else void openSnippetMenu(anchorEl);
}

function closeSnippetMenu() {
  const menu = $('snippet-menu');
  const wasOpen = snippetMenuOpening || menu.classList.contains('active');
  snippetMenuRevision += 1;
  snippetMenuOpening = false;
  menu.classList.remove('active');
  if (wasOpen) void workspaceController?.setFloatingUiOpen('snippet-menu', false);
}

let memoryMenuRevision = 0;
let memoryMenuOpening = false;

function shortHomePath(path) {
  const value = String(path || '');
  return value.replace(/^\/Users\/[^/]+/, '~').replace(/^\/home\/[^/]+/, '~');
}


async function mountProjectMemory(cwd, session = null) {
  if (!shouldMountProjectMemory(cwd)) return null;
  try {
    const state = await invoke('ensure_project_memory', { path: cwd });
    if (session) session.memory = state;
    return state;
  } catch (error) {
    const warning = error?.message || String(error);
    const failed = { mounted: false, skipped: false, warning, topics: [], inboxCount: 0, memoryPath: '' };
    if (session) session.memory = failed;
    return failed;
  }
}

function writeMemoryBanner(term, state) {
  const line = memoryBannerText(state);
  if (!term || !line) return;
  term.write(`\r\n\x1b[90m${line}\x1b[0m\r\n`);
}

async function openMemoryMenu(anchorEl) {
  const session = activeSession ? sessions.get(activeSession) : null;
  const cwd = String(session?.cwd || '').replace(/[\\/]+$/, '');
  const project = projects.find(p => String(p.localPath || '').replace(/[\\/]+$/, '') === cwd);
  if (!project) { msg('请先把当前目录登记为项目，再管理项目共享记忆', 'info'); return; }
  await sharedMemoryController?.open(project);
}

function toggleMemoryMenu(anchorEl) {
  if (memoryMenuOpening || termEl.memoryMenu.classList.contains('active')) closeMemoryMenu();
  else void openMemoryMenu(anchorEl);
}

function closeMemoryMenu() {
  const wasOpen = memoryMenuOpening || termEl.memoryMenu.classList.contains('active');
  memoryMenuRevision += 1;
  memoryMenuOpening = false;
  termEl.memoryMenu.classList.remove('active');
  termEl.memoryBtn.setAttribute('aria-expanded', 'false');
  if (wasOpen) void workspaceController?.setFloatingUiOpen('memory-menu', false);
}

function renderSnippetMenu() {
  const menu = $('snippet-menu');
  const items = snippets.length
    ? snippets.map(s => `
        <div class="snippet-item" data-id="${escAttr(s.id)}" title="${escAttr(s.content)}">
          <span class="snippet-item-title">${esc(s.title)}</span>
          <span class="snippet-item-preview">${esc(snippetPreview(s.content))}</span>
        </div>`).join('')
    : '<div class="snippet-menu-empty">暂无片段，点下方「管理」添加</div>';
  menu.innerHTML = items
    + '<div class="snippet-menu-sep"></div>'
    + `<div class="snippet-item snippet-item-manage" data-manage="1">${SNIPPET_ICONS.edit}<span>管理片段…</span></div>`;
  menu.querySelectorAll('.snippet-item').forEach(it => {
    it.onclick = () => {
      if (it.dataset.manage) { closeSnippetMenu(); openSnippetModal(); return; }
      const s = snippets.find(x => x.id === it.dataset.id);
      closeSnippetMenu();
      if (s) injectSnippet(s.content);
    };
  });
}

async function injectSnippet(content, send = false) {
  if (!content) return;
  let id = activeSession;
  if (!id || !sessions.has(id)) {
    id = await createSession({}); // 没有活动终端就先开一个空白的
  }
  openDock();
  // send=true：注入后追加回车（\r）直接发送；先去掉结尾换行，避免多发空行
  const data = send ? content.replace(/[\r\n]+$/, '') + '\r' : content;
  if (!queueTerminalInput(id, data)) { msg('注入失败：终端不可用或输入缓存已满', 'error'); return; }
  sessions.get(id)?.term.focus();
}

// ---- 片段管理 Modal ----
let snippetEditId = null;
function openSnippetModal() {
  clearSnippetEditor();
  renderSnippetList();
  $('snippet-modal-overlay').classList.add('active');
}
function closeSnippetModal() { $('snippet-modal-overlay').classList.remove('active'); }
function clearSnippetEditor() {
  snippetEditId = null;
  $('snippet-title').value = '';
  $('snippet-content').value = '';
  $('snippet-edit-hint').textContent = '';
  $('snippet-save-btn').textContent = '保存片段';
  setSnippetSchedUI(null);
}
function loadSnippetIntoEditor(s) {
  snippetEditId = s.id;
  $('snippet-title').value = s.title;
  $('snippet-content').value = s.content;
  $('snippet-edit-hint').textContent = '编辑中：' + s.title;
  $('snippet-save-btn').textContent = '更新片段';
  setSnippetSchedUI(s.schedule);
  $('snippet-title').focus();
}
async function saveSnippetFromEditor() {
  const title = $('snippet-title').value.trim();
  const content = $('snippet-content').value;
  if (!title) { msg('请填写标题', 'error'); $('snippet-title').focus(); return; }
  if (!content.trim()) { msg('请填写内容', 'error'); $('snippet-content').focus(); return; }
  const schedule = readSnippetSchedUI();
  if (snippetEditId) {
    const s = snippets.find(x => x.id === snippetEditId);
    if (s) {
      // 模式没变就保留原有启用/暂停状态——改标题/内容不应悄悄重新启用已暂停的定时
      if (schedule && s.schedule && s.schedule.mode === schedule.mode) {
        schedule.enabled = s.schedule.enabled;
      }
      s.title = title; s.content = content; s.schedule = schedule;
    }
    schedRuntime.delete(snippetEditId); // 配置变了，重置该片段的定时运行态
  } else {
    snippets.push({ id: '', title, content, createdAt: '', schedule });
  }
  try { await persistSnippets(); } catch (_) { return; } // 保存失败已弹错，别再弹「已保存」
  clearSnippetEditor();
  renderSnippetList();
  msg('已保存', 'success');
}
// 串行化保存，避免快速增改时整表快照乱序覆盖。
// 关键：不再用后端返回值整体替换数组——那会把「保存在途期间新增/删除的条目」一并覆盖丢掉。
// 改为按发送顺序把后端补的 id/时间戳回填到原对象引用上（后端保持顺序、只补空字段）。
// 保存失败时上抛（且弹错），让调用方据此不再弹「已保存」等假成功提示。
let snippetSaveChain = Promise.resolve();
function persistSnippets() {
  const run = snippetSaveChain.then(async () => {
    const snapshot = snippets.slice(); // 定格本次发送的成员引用
    const saved = await invoke('save_snippets', { snippets: snapshot });
    backfillMeta(snapshot, saved, ['id', 'createdAt']);
    renderSnippetQuick();
  }).catch(e => { msg('保存失败: ' + (e.message || e), 'error'); throw e; });
  snippetSaveChain = run.catch(() => {}); // 链子始终保持 resolved，避免一次失败后续保存全被跳过
  return run;
}

// 终端右下角片段快捷浮层：列出片段卡片，单击即注入并回车。无片段时整体隐藏。
function renderSnippetQuick() {
  const root = $('snippet-quick');
  if (!root) return;
  if (!snippets.length) { root.style.display = 'none'; return; }
  root.style.display = '';
  root.classList.toggle('collapsed', localStorage.getItem('snippet-quick-collapsed') === '1');
  const cards = $('snippet-quick-cards');
  cards.innerHTML = snippets.map(s =>
    `<button class="snippet-quick-card" data-id="${escAttr(s.id)}" title="${escAttr(s.content)}">${esc(s.title)}</button>`
  ).join('');
  cards.querySelectorAll('.snippet-quick-card').forEach(btn => {
    btn.onclick = () => {
      const s = snippets.find(x => x.id === btn.dataset.id);
      if (s) injectSnippet(s.content, true); // true = 注入并回车
    };
  });
}
function renderSnippetList() {
  const list = $('snippet-list');
  const empty = $('snippet-empty');
  if (!snippets.length) { list.style.display = 'none'; empty.style.display = ''; return; }
  empty.style.display = 'none';
  list.style.display = '';
  list.innerHTML = snippets.map(s => {
    const sc = s.schedule;
    const badge = (sc && sc.mode)
      ? `<span class="snippet-sched-badge${sc.enabled ? '' : ' off'}">🕐 ${esc(schedLabel(sc))}${sc.enabled ? '' : '（已停）'}</span>`
      : '';
    const toggle = (sc && sc.mode)
      ? `<button class="action-btn snippet-sched-toggle${sc.enabled ? ' on' : ''}" title="${sc.enabled ? '暂停定时' : '启用定时'}">${SNIPPET_ICONS.clock}</button>`
      : '';
    return `
    <div class="snippet-row" data-id="${escAttr(s.id)}">
      <div class="snippet-row-main">
        <div class="snippet-row-title">${esc(s.title)}${badge}</div>
        <div class="snippet-row-preview">${esc(snippetPreview(s.content))}</div>
      </div>
      <div class="snippet-row-actions">
        ${toggle}
        <button class="action-btn snippet-inject-btn" title="注入当前终端">${SNIPPET_ICONS.inject}</button>
        <button class="action-btn snippet-edit-btn" title="编辑">${SNIPPET_ICONS.edit}</button>
        <button class="action-btn danger snippet-del-btn" title="删除">${SNIPPET_ICONS.del}</button>
      </div>
    </div>`;
  }).join('');
  list.querySelectorAll('.snippet-row').forEach(row => {
    const s = snippets.find(x => x.id === row.dataset.id);
    if (!s) return;
    const tgl = row.querySelector('.snippet-sched-toggle');
    if (tgl) tgl.onclick = async () => {
      s.schedule.enabled = !s.schedule.enabled;
      schedRuntime.delete(s.id);
      try { await persistSnippets(); }
      catch (_) { s.schedule.enabled = !s.schedule.enabled; renderSnippetList(); return; } // 失败回滚
      renderSnippetList();
      msg(s.schedule.enabled ? '已启用定时' : '已暂停定时', 'info');
    };
    row.querySelector('.snippet-inject-btn').onclick = () => { closeSnippetModal(); injectSnippet(s.content); };
    row.querySelector('.snippet-edit-btn').onclick = () => loadSnippetIntoEditor(s);
    row.querySelector('.snippet-del-btn').onclick = () => {
      askConfirm('片段', s.title, async () => {
        snippets = snippets.filter(x => x.id !== s.id);
        try { await persistSnippets(); } catch (_) { return; }
        renderSnippetList();
        msg('已删除', 'success');
      });
    };
  });
}

// ---- 片段定时发送：编辑器控件读写 ----
function setSnippetSchedUI(sc) {
  $('snippet-sched-mode').value = (sc && sc.mode) || '';
  $('snippet-sched-min').value = (sc && sc.intervalMin) || 30;
  $('snippet-sched-time').value = (sc && sc.time) || '09:00';
  updateSnippetSchedFields();
}
function updateSnippetSchedFields() {
  const mode = $('snippet-sched-mode').value;
  $('snippet-sched-interval').style.display = mode === 'interval' ? '' : 'none';
  $('snippet-sched-daily').style.display = mode === 'daily' ? '' : 'none';
  $('snippet-sched-hint').style.display = mode ? '' : 'none';
}
function readSnippetSchedUI() {
  const mode = $('snippet-sched-mode').value;
  if (!mode) return null;
  if (mode === 'interval') {
    const m = Math.max(1, parseInt($('snippet-sched-min').value, 10) || 30);
    return { mode, intervalMin: m, time: '', enabled: true };
  }
  return { mode: 'daily', intervalMin: 0, time: $('snippet-sched-time').value || '09:00', enabled: true };
}

// ===== 片段定时发送引擎：间隔重复 / 每天定时，应用打开时运行 =====
// 配置存进片段(snippets.json)；运行态(下次/上次)仅内存，关应用即清、重开按配置重挂。
const schedRuntime = new Map(); // snippetId -> { lastSentMs? | lastFiredDate? }
let schedTimer = null;

function schedLabel(sc) {
  if (!sc || !sc.mode) return '';
  if (sc.mode === 'interval') return `每 ${sc.intervalMin} 分钟`;
  if (sc.mode === 'daily') return `每天 ${sc.time}`;
  return '';
}
function schedDateKey(d) { return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; }
function dailyDue(sc, now) {
  const [hh, mm] = String(sc.time || '').split(':').map(Number);
  if (isNaN(hh) || isNaN(mm)) return false;
  return now.getHours() > hh || (now.getHours() === hh && now.getMinutes() >= mm);
}
function checkSchedules() {
  const now = new Date();
  const nowMs = now.getTime();
  const today = schedDateKey(now);
  snippets.forEach(s => {
    const sc = s.schedule;
    if (!sc || !sc.mode || !sc.enabled) return;
    let rt = schedRuntime.get(s.id);
    if (!rt) {
      // 首次见到：武装运行态，不立刻发（interval 从现在起算；daily 已过点则今天不补发）
      rt = sc.mode === 'interval'
        ? { lastSentMs: nowMs }
        : { lastFiredDate: dailyDue(sc, now) ? today : null };
      schedRuntime.set(s.id, rt);
      return;
    }
    if (sc.mode === 'interval') {
      const ms = (Number(sc.intervalMin) || 0) * 60000;
      if (ms > 0 && nowMs - rt.lastSentMs >= ms) { rt.lastSentMs = nowMs; fireSchedule(s); }
    } else if (dailyDue(sc, now) && rt.lastFiredDate !== today) {
      rt.lastFiredDate = today;
      fireSchedule(s);
    }
  });
}
function fireSchedule(s) {
  // 没有活动终端就不发（不擅自开新终端），记一条日志
  if (!activeSession || !sessions.has(activeSession)) {
    appLog('warn', `定时片段「${s.title}」到点但无活动终端，已跳过`);
    return;
  }
  appLog('info', `定时发送片段「${s.title}」`);
  msg(`已定时发送：${s.title}`, 'info');
  injectSnippet(s.content, true); // 注入 + 回车
}
function startScheduler() {
  if (schedTimer) return;
  schedTimer = setInterval(checkSchedules, 30000); // 30s 一跳
  checkSchedules(); // 立即武装运行态（不会立刻发）
}

// 记录某项目最近一次启动了哪个 CLI
function recordProjectActivity(projectId, cmd) {
  if (!projectId) return;
  try {
    const log = JSON.parse(localStorage.getItem('project-activity') || '{}');
    log[projectId] = { cli: (cmd || '').trim().split(/\s+/)[0] || '', at: Date.now() };
    localStorage.setItem('project-activity', JSON.stringify(log));
  } catch (_) {}
}
function getProjectActivity(projectId) {
  try {
    const log = JSON.parse(localStorage.getItem('project-activity') || '{}');
    return log[projectId] || null;
  } catch (_) { return null; }
}
function relTimeFromMs(ms) {
  const d = Date.now() - ms;
  const m = Math.floor(d / 60000);
  if (m < 1) return '刚刚';
  if (m < 60) return m + ' 分钟前';
  const h = Math.floor(m / 60);
  if (h < 24) return h + ' 小时前';
  return Math.floor(h / 24) + ' 天前';
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

const terminalOutputBatcher = createTerminalOutputBatcher({
  write: (id, bytes) => {
    const s = sessions.get(id);
    if (s) s.term.write(bytes);
  },
  isVisible: id => developerTerminalVisible() && visibleTerminalSessionIds(terminalPaneAssignments).includes(id),
  requestFrame: cb => requestAnimationFrame(cb),
  setTimer: (cb, ms) => setTimeout(cb, ms),
  clearTimer: id => clearTimeout(id),
  backgroundIntervalMs: 80,
});

async function bindTermEvents() {
  if (termEventsBound) return;
  termEventsBound = true;
  const listen = window.__TAURI__.event.listen;
  await listen('terminal-output', e => {
    const id = e.payload.id;
    const s = sessions.get(id);
    if (s) {
      if (s.resolveReady) {
        const resolve = s.resolveReady;
        s.resolveReady = null;
        resolve();
      }
      terminalOutputBatcher.push(id, b64ToBytes(e.payload.data));
      if (s.attention) clearAttention(id); // 又有新输出 = 重新在干活，撤掉提醒
      if (s.status !== 'exited' && activeSession === id && developerTerminalVisible()) {
        characterTheme.handleTerminalEvent('output');
      }
    }
  });
  await listen('terminal-exit', e => {
    const s = sessions.get(e.payload);
    if (s) {
      s.inputBuffer?.markFailed();
      s.status = 'exited';
      const historyCwd = invalidateTerminalProjectSessionHistory(s);
      s.tabEl.classList.add('exited');
      ensureActiveTabVisible();
      updateTerminalPaneStatus(s);
      s.term.write('\r\n\x1b[90m[会话已结束]\x1b[0m\r\n');
      if (activeSession === e.payload) characterTheme.handleTerminalEvent('exit');
      if (shouldNotify(e.payload)) {
        beep();
        invoke('notify', { title: `${s.name || '终端'} 已结束`, body: '终端会话已退出' }).catch(() => {});
      }
      if (historyCwd) reloadVisibleProjectSessionHistory(historyCwd);
      refreshExpandedHistoryCards();
      detachOrchestraSession(e.payload, s);
      if (activeSession === e.payload) syncSessionHandoffButton();
    }
  });
  // 会话状态感知：某会话活跃后静默 → AI 可能跑完/在等你输入
  await listen('terminal-attention', e => {
    const { id, name, tool } = e.payload || {};
    const s = sessions.get(id);
    if (!s || s.status === 'exited') return;
    markAttention(id);
    if (activeSession === id) characterTheme.handleTerminalEvent('attention');
    if (shouldNotify(id)) {
      beep();
      const label = name || s.name || '终端';
      const what = tool ? `${tool} 可能跑完了，或在等你输入` : '命令已结束，或在等你输入';
      invoke('notify', { title: `${label} 需要关注`, body: what }).catch(() => {});
    }
  });

  // 拖拽文件/文件夹到终端窗格 → 写入鼠标命中的会话（同 macOS 终端）。
  const targetAtNativePosition = (pos) => {
    if (!developerTerminalVisible()) return null;
    const point = nativeFileDropPoint(pos, IS_WINDOWS, window.devicePixelRatio);
    if (!point) return null;
    const { x, y } = point;
    return terminalSessionAtViewportPoint(x, y);
  };
  await listen('tauri://drag-over', e => {
    setTerminalPaneDragTarget(targetAtNativePosition(e.payload && e.payload.position));
  });
  await listen('tauri://drag-leave', () => {
    setTerminalPaneDragTarget(null);
  });
  await listen('tauri://drag-drop', e => {
    const p = e.payload || {};
    const targetSessionId = targetAtNativePosition(p.position);
    setTerminalPaneDragTarget(null);
    if (!targetSessionId) return;
    const paths = p.paths;
    if (!Array.isArray(paths) || !paths.length) return;
    activateSession(targetSessionId, false, () => {
      insertPathsToTerminal(paths, targetSessionId);
    });
  });
}

const IS_WINDOWS = navigator.userAgent.includes('Windows');
let bashAvailabilityPromise = null;

// shell 路径转义。Windows 终端是 PowerShell；Unix 终端是用户登录 shell。
function shellQuotePath(p) {
  return quoteShellPath(p, IS_WINDOWS);
}

async function ensureBashAvailable() {
  bashAvailabilityPromise ||= invoke('has_bash').catch(() => false);
  const available = await bashAvailabilityPromise;
  if (!available) {
    bashAvailabilityPromise = null; // 安装 Bash 后无需重启应用即可重试。
    msg(IS_WINDOWS
      ? '未检测到 Bash，请先安装 Git Bash 或配置可用的 bash 命令'
      : '未检测到 Bash，无法运行 .sh 文件', 'error');
  }
  return available;
}

// 应用配色方案：更新所有已开会话 + 终端面板背景，并持久化
// 清空 WebGL 字形纹理图集：主题/字号/DPR 变化后，旧条目（旧色、旧字号）会残留成重影，
// 主动清一次让渲染器按新状态重建。core 无此 API（DOM 渲染器）时静默跳过。
function clearTermAtlas(term) {
  try { term.clearTextureAtlas && term.clearTextureAtlas(); } catch (_) {}
}

// 挂 WebGL 渲染器（防选区 ghosting）；无 WebGL 环境安全降级回 DOM 渲染器。
// onLost 在 GPU 上下文丢失后回调，交给调用方决定是否重挂。
function attachWebgl(term, onLost) {
  try {
    const w = new window.WebglAddon.WebglAddon();
    w.onContextLoss(() => {
      try { w.dispose(); } catch (_) {}
      if (typeof onLost === 'function') onLost();
    });
    term.loadAddon(w);
    return w;
  } catch (_) {
    return null;
  }
}

function detachSessionWebgl(session) {
  if (!session) return;
  if (session.webglReattachTimer) {
    clearTimeout(session.webglReattachTimer);
    session.webglReattachTimer = null;
  }
  if (!session.webgl) return;
  const addon = session.webgl;
  session.webgl = null;
  try { addon.dispose(); } catch (_) {}
}

// 给会话挂 WebGL，并在 GPU 上下文丢失后自动重挂：WKWebView 会在后台/显存紧张时
// 回收上下文，丢掉后不重挂就会永久退回 DOM 渲染器（选区 ghosting 回来）。连续
// 丢两次就留在 DOM 兜底，不再反复抢 GPU。
function attachSessionWebgl(session) {
  if (!session || session.webgl || shouldUseTransparentTerminal(currentThemeDef)) return;
  if ((session.contextLosses || 0) > MAX_WEBGL_CONTEXT_LOSSES) return;
  session.webgl = attachWebgl(session.term, () => {
    session.webgl = null;
    session.contextLosses = (session.contextLosses || 0) + 1;
    if (session.contextLosses > MAX_WEBGL_CONTEXT_LOSSES || sessions.get(session.id) !== session) return;
    if (session.webglReattachTimer) clearTimeout(session.webglReattachTimer);
    session.webglReattachTimer = setTimeout(() => {
      session.webglReattachTimer = null;
      if (sessions.get(session.id) !== session) return;
      syncVisibleSessionWebgl({ forceClearAtlas: true });
    }, 300);
  });
  if (session.webgl) clearTermAtlas(session.term);
}

// 只给当前可见的纯色终端窗格（最多 1–4 个）持有 WebGL 上下文，隐藏到后台的标签
// 立刻释放，避免多标签同时占满 WKWebView GPU 上下文导致纹理图集失效、字符变空白。
function syncVisibleSessionWebgl({ forceClearAtlas = false } = {}) {
  const dockActive = Boolean(termEl?.dock?.classList?.contains('active')) && centerView === 'terminal';
  const appView = document.documentElement?.dataset?.appView || 'developer';
  const hasImageTheme = shouldUseTransparentTerminal(currentThemeDef);
  const visibleIds = visibleTerminalSessionIds(terminalPaneAssignments);
  const lossCounts = new Map();
  const activeWebglIds = [];
  sessions.forEach((s, id) => {
    if (s.contextLosses) lossCounts.set(id, s.contextLosses);
    if (s.webgl) activeWebglIds.push(id);
  });
  const desired = desiredWebglSessionIds({
    visibleSessionIds: visibleIds,
    dockActive,
    appView,
    hasImageTheme,
    contextLossCounts: lossCounts,
  });
  const { detach, attach } = diffWebglSessions({ activeWebglIds, desiredWebglIds: desired });
  // 先释放隐藏标签的 WebGL，再给新可见标签挂载，保证峰值上下文数严格不超过可见窗格数。
  detach.forEach(id => detachSessionWebgl(sessions.get(id)));
  attach.forEach(id => attachSessionWebgl(sessions.get(id)));
  desired.forEach(id => sessions.get(id)?.scrollbarSync?.sync());
  if (forceClearAtlas) {
    desired.forEach(id => {
      const s = sessions.get(id);
      if (s?.webgl) clearTermAtlas(s.term);
    });
  }
}

let lastVisibleAtlasRefreshAt = 0;
function scheduleVisibleAtlasRefresh() {
  const now = Date.now();
  if (now - lastVisibleAtlasRefreshAt < 1000) return;
  lastVisibleAtlasRefreshAt = now;
  requestAnimationFrame(() => syncVisibleSessionWebgl({ forceClearAtlas: true }));
}

async function setTermTheme(key, persist = true) {
  const revision = ++themeApplyRevision;
  const def = await resolveThemeDef(key); // 内置 key 或 custom:<id>
  if (!def || revision !== themeApplyRevision) return;
  currentTheme = key;
  if (persist) localStorage.setItem('term-theme', key);
  applyThemeDef(def);
  renderThemeMenu();
}

const DIY_ICON = 'assets/theme-icon-diy.png'; // 自定义主题无背景图时的兜底图标 + DIY 新建行图标

function renderThemeMenu() {
  termEl.themeMenu.innerHTML = '';
  // icon: 内置主题用专属高清图标；自定义主题优先用其显式 icon 或背景图缩略图。
  const addOpt = (key, name, icon, custom) => {
    const opt = document.createElement('div');
    opt.className = 'term-theme-opt' + (key === currentTheme ? ' active' : '');
    const img = document.createElement('img');
    img.className = 'term-theme-icon';
    img.src = icon || DIY_ICON;
    img.alt = '';
    const label = document.createElement('span');
    label.className = 'term-theme-label';
    label.textContent = name;
    opt.append(img, label);
    if (custom) {
      const edit = document.createElement('span');
      edit.className = 'term-theme-edit';
      edit.title = '编辑此主题';
      edit.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16.9 4.5l2.6 2.6L8 18.6l-3.6 1 1-3.6z"/></svg>';
      opt.appendChild(edit);
    }
    const check = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    check.setAttribute('class', 'term-theme-check');
    check.setAttribute('viewBox', '0 0 24 24');
    check.innerHTML = '<path d="M5 13l4 4L19 7" fill="none" stroke="currentColor" stroke-width="3"/>';
    opt.appendChild(check);
    opt.onclick = (e) => {
      if (custom && e.target.closest('.term-theme-edit')) { closeThemeMenu(); openDiyPanel(custom); return; }
      setTermTheme(key); closeThemeMenu();
    };
    termEl.themeMenu.appendChild(opt);
    // 自定义主题缩略图：显式 icon（预装樱花的花朵图）优先；否则异步用背景图缩略图；
    // 都没有则保留 DIY 兜底图标。
    if (custom && !custom.icon && custom.image) {
      resolveThemeImage(custom.image).then(url => { if (url) img.src = url; }).catch(() => {});
    }
  };
  // hidden 的内置项（如 sakura）只作 DIY base 调色板，不在菜单单列
  Object.entries(TERM_THEMES).forEach(([key, def]) => {
    if (!def.hidden) addOpt(key, def.name, def.icon, null);
  });
  if (termCustomThemes.length) {
    const sep = document.createElement('div');
    sep.className = 'term-theme-sep';
    termEl.themeMenu.appendChild(sep);
  }
  termCustomThemes.forEach(t => addOpt('custom:' + t.id, t.name, t.icon || DIY_ICON, t));
  // ＋ 新建 DIY 主题
  const add = document.createElement('div');
  add.className = 'term-theme-opt term-theme-add';
  const plus = document.createElement('span');
  plus.className = 'term-theme-plus';
  plus.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14m7-7H5"/></svg>';
  const addLabel = document.createElement('span');
  addLabel.className = 'term-theme-label';
  addLabel.textContent = 'DIY 自定义主题…';
  add.append(plus, addLabel);
  add.onclick = () => { closeThemeMenu(); openDiyPanel(null); };
  termEl.themeMenu.appendChild(add);
}

let themeMenuRevision = 0;
let themeMenuOpening = false;
let terminalLayoutMenuRevision = 0;
let terminalLayoutMenuOpening = false;
let fontMenuRevision = 0;
let fontMenuOpening = false;

function syncTermFontMenu() {
  if (termEl.fontValue) termEl.fontValue.textContent = String(currentFontSize);
}

async function openFontMenu() {
  const revision = ++fontMenuRevision;
  fontMenuOpening = true;
  closeThemeMenu();
  closeTerminalLayoutMenu();
  closeSnippetMenu();
  closeMemoryMenu();
  const webviewHidden = await workspaceController?.setFloatingUiOpen('terminal-font-menu', true);
  if (revision !== fontMenuRevision) return;
  if (webviewHidden === false) {
    fontMenuOpening = false;
    return;
  }
  fontMenuOpening = false;
  syncTermFontMenu();
  termEl.fontMenu.classList.add('active');
  termEl.fontBtn.classList.add('active');
  termEl.fontBtn.setAttribute('aria-expanded', 'true');
}

function closeFontMenu() {
  const wasOpen = fontMenuOpening || termEl.fontMenu.classList.contains('active');
  fontMenuRevision += 1;
  fontMenuOpening = false;
  termEl.fontMenu.classList.remove('active');
  termEl.fontBtn.classList.remove('active');
  termEl.fontBtn.setAttribute('aria-expanded', 'false');
  if (wasOpen) void workspaceController?.setFloatingUiOpen('terminal-font-menu', false);
}

async function openTerminalLayoutMenu() {
  const revision = ++terminalLayoutMenuRevision;
  terminalLayoutMenuOpening = true;
  closeThemeMenu();
  closeFontMenu();
  closeSnippetMenu();
  closeMemoryMenu();
  const webviewHidden = await workspaceController?.setFloatingUiOpen('terminal-layout-menu', true);
  if (revision !== terminalLayoutMenuRevision) return;
  if (webviewHidden === false) {
    terminalLayoutMenuOpening = false;
    return;
  }
  terminalLayoutMenuOpening = false;
  termEl.layoutMenu.classList.add('active');
  termEl.layoutBtn.setAttribute('aria-expanded', 'true');
}

function closeTerminalLayoutMenu() {
  const wasOpen = terminalLayoutMenuOpening || termEl.layoutMenu.classList.contains('active');
  terminalLayoutMenuRevision += 1;
  terminalLayoutMenuOpening = false;
  termEl.layoutMenu.classList.remove('active');
  termEl.layoutBtn.setAttribute('aria-expanded', 'false');
  if (wasOpen) void workspaceController?.setFloatingUiOpen('terminal-layout-menu', false);
}

async function openThemeMenu() {
  const revision = ++themeMenuRevision;
  themeMenuOpening = true;
  closeTerminalLayoutMenu();
  closeFontMenu();
  closeMemoryMenu();
  const webviewHidden = await workspaceController?.setFloatingUiOpen('terminal-theme-menu', true);
  if (revision !== themeMenuRevision) return;
  if (webviewHidden === false) {
    themeMenuOpening = false;
    return;
  }
  themeMenuOpening = false;
  renderThemeMenu();
  termEl.themeMenu.classList.add('active');
}

function closeThemeMenu() {
  const wasOpen = themeMenuOpening || termEl.themeMenu.classList.contains('active');
  themeMenuRevision += 1;
  themeMenuOpening = false;
  termEl.themeMenu.classList.remove('active');
  if (wasOpen) void workspaceController?.setFloatingUiOpen('terminal-theme-menu', false);
}

// 调整终端字号：更新所有会话 + 重新 fit（行列数随字号变），并持久化
function setTermFontSize(size) {
  size = Math.max(TERM_FONT_MIN, Math.min(TERM_FONT_MAX, size));
  if (size !== currentFontSize) {
    currentFontSize = size;
    localStorage.setItem('term-fontsize', String(size));
    sessions.forEach(s => { s.term.options.fontSize = size; clearTermAtlas(s.term); });
    scheduleFitVisibleSessions();
  }
  syncTermFontMenu();
}

// DPR 变化（窗口在不同缩放的显示器间移动）会让 WebGL 图集坐标错位 → 花屏。
// 监听并清图集 + 重新 fit。matchMedia 一次性触发，回调里重新挂监听。
function watchDprChange() {
  const dpr = window.devicePixelRatio || 1;
  const mq = window.matchMedia(`(resolution: ${dpr}dppx)`);
  const onChange = () => {
    sessions.forEach(s => clearTermAtlas(s.term));
    scheduleFitVisibleSessions();
    watchDprChange();
  };
  mq.addEventListener('change', onChange, { once: true });
}
watchDprChange();

// 页面从后台恢复时同步可见 WebGL 并清一次图集：WKWebView 后台可能回收 GPU 上下文或留下空白字形。
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    projectVideoPreview?.pause();
    return;
  }
  requestAnimationFrame(() => syncVisibleSessionWebgl({ forceClearAtlas: true }));
});

// ===== 文件树 + 内容预览 =====

let treeRoot = null;      // 当前树根（活动会话的 cwd）
let treeActiveRow = null; // 当前选中的文件行
// 目录读取是异步的：切标签/关会话会并发触发 renderTree，旧目录的结果不能
// 覆盖新树（否则行上是 A 项目的路径，点一下却填进 B 项目的终端）。
let treeRenderRevision = 0;

const TREE_ICONS = {
  folder: '<svg class="tree-icon" viewBox="0 0 24 24" fill="none" stroke="#7aa2cf" stroke-width="1.8"><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/></svg>',
  code: '<svg class="tree-icon" viewBox="0 0 24 24" fill="none" stroke="#98c379" stroke-width="1.9"><path d="M8 9l-3 3 3 3M16 9l3 3-3 3M13 7l-2 10"/></svg>',
  config: '<svg class="tree-icon" viewBox="0 0 24 24" fill="none" stroke="#e5c07b" stroke-width="1.8"><path d="M4 7h8M17 7h3M4 17h3M12 17h8"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>',
  doc: '<svg class="tree-icon" viewBox="0 0 24 24" fill="none" stroke="#61afef" stroke-width="1.7"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 13h6M9 16h6"/></svg>',
  image: '<svg class="tree-icon" viewBox="0 0 24 24" fill="none" stroke="#c678dd" stroke-width="1.7"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M5 19l5-5 4 4 2-2 3 3"/></svg>',
  video: '<svg class="tree-icon" viewBox="0 0 24 24" fill="none" stroke="#c678dd" stroke-width="1.7"><rect x="3" y="5" width="13" height="14" rx="2"/><path d="m16 10 5-3v10l-5-3z"/></svg>',
  file: '<svg class="tree-icon" viewBox="0 0 24 24" fill="none" stroke="#8b94a4" stroke-width="1.7"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/></svg>',
};

// 扩展名 → highlight.js 语言；返回 null 走自动识别。仅在该语言已注册时才用。
const HLJS_EXT = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', tsx: 'typescript', go: 'go', rs: 'rust', py: 'python',
  rb: 'ruby', java: 'java', kt: 'kotlin', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp',
  cs: 'csharp', php: 'php', swift: 'swift', sh: 'bash', bash: 'bash', zsh: 'bash',
  fish: 'shell', ps1: 'powershell', bat: 'dos', cmd: 'dos', lua: 'lua', sql: 'sql',
  dart: 'dart', r: 'r', scala: 'scala', groovy: 'groovy', gradle: 'gradle',
  proto: 'protobuf', graphql: 'graphql', gql: 'graphql', diff: 'diff', patch: 'diff',
  html: 'xml', htm: 'xml', xml: 'xml', svg: 'xml', plist: 'xml', vue: 'xml', css: 'css',
  scss: 'scss', less: 'less', json: 'json', yaml: 'yaml', yml: 'yaml',
  jsonc: 'json', json5: 'json', toml: 'ini', ini: 'ini', conf: 'ini', cfg: 'ini',
  properties: 'properties', env: 'bash', md: 'markdown', markdown: 'markdown',
  dockerfile: 'dockerfile', makefile: 'makefile',
};
function hljsLangFor(name) {
  const lower = name.toLowerCase();
  let lang = HLJS_EXT[lower] || HLJS_EXT[lower.split('.').pop() || ''];
  if (lang && window.hljs && window.hljs.getLanguage(lang)) return lang;
  return null;
}

function fileIconKey(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (/^(js|mjs|cjs|ts|tsx|jsx|vue|go|rs|py|rb|java|kt|c|h|hpp|cpp|cc|cs|php|swift|sh|bash|zsh|fish|ps1|bat|cmd|lua|sql|dart|r|scala|groovy|proto|graphql|gql|html?|css|scss|less)$/.test(ext)) return 'code';
  if (/^(json5?|jsonc|ya?ml|toml|ini|env|conf|cfg|lock|xml|plist|gradle|properties)$/.test(ext)) return 'config';
  if (/^(md|markdown|txt|rst|adoc|log|pdf|csv|tsv)$/.test(ext)) return 'doc';
  if (/^(png|jpe?g|gif|webp|bmp|ico|svg|avif)$/.test(ext)) return 'image';
  if (/^(mp4|m4v|mov|webm|ogv)$/.test(ext)) return 'video';
  return 'file';
}

function makeTreeRow(entry, depth) {
  const row = document.createElement('div');
  row.className = 'tree-row';
  row.style.paddingLeft = (8 + depth * 14) + 'px';
  const chevron = `<svg class="tree-chevron${entry.isDir ? '' : ' leaf'}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M9 6l6 6-6 6"/></svg>`;
  const icon = entry.isDir ? TREE_ICONS.folder : TREE_ICONS[fileIconKey(entry.name)];
  row.innerHTML = chevron + icon + `<span class="tree-name">${esc(entry.name)}</span>`;

  // 拖入终端 + 右键菜单（文件/文件夹通用）
  row.addEventListener('mousedown', (e) => startTreeDragWatch(entry, e));
  row.addEventListener('contextmenu', (e) => openTreeCtx(entry, row, e));

  if (!entry.isDir) {
    let clickTimer = null;
    // 单击=预览，双击=插入路径。延时去抖：双击时取消单击的预览
    row.onclick = () => {
      if (treeDragSuppressClick) { treeDragSuppressClick = false; return; }
      if (clickTimer) return;
      clickTimer = setTimeout(() => {
        clickTimer = null;
        if (!row.isConnected) return;
        requestOpenPreview(entry.path, entry.name, row);
      }, 220);
    };
    row.ondblclick = () => {
      if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
      insertPathToTerminal(entry.path);
    };
    return [row];
  }

  const childWrap = document.createElement('div');
  childWrap.className = 'tree-children';
  childWrap.style.display = 'none';
  let loaded = false;
  row.onclick = async () => {
    if (treeDragSuppressClick) { treeDragSuppressClick = false; return; }
    const expanded = row.classList.toggle('expanded');
    childWrap.style.display = expanded ? '' : 'none';
    if (expanded && !loaded) {
      loaded = true;
      childWrap.innerHTML = '<div class="tree-loading">…</div>';
      try {
        const items = await invoke('list_dir', { path: entry.path });
        childWrap.innerHTML = '';
        if (!items.length) childWrap.innerHTML = '<div class="tree-empty">空目录</div>';
        else items.forEach(it => makeTreeRow(it, depth + 1).forEach(n => childWrap.appendChild(n)));
      } catch (e) {
        childWrap.innerHTML = `<div class="tree-empty">${esc(String(e))}</div>`;
        loaded = false;
      }
    }
  };
  return [row, childWrap];
}

let rightRailTab = 'files';
let gitChangesRevision = 0;
let previewDiffState = null; // { cwd, relPath, fullPath }
const diffReviewNotes = new Map(); // `${relPath}:${line}` -> { path, line, snippet, comment }

function setRightRailTab(tab) {
  rightRailTab = tab === 'changes' ? 'changes' : 'files';
  termEl.treeTabFiles?.classList.toggle('active', rightRailTab === 'files');
  termEl.treeTabChanges?.classList.toggle('active', rightRailTab === 'changes');
  termEl.treeTabFiles?.setAttribute('aria-selected', String(rightRailTab === 'files'));
  termEl.treeTabChanges?.setAttribute('aria-selected', String(rightRailTab === 'changes'));
  if (termEl.treeBody) termEl.treeBody.hidden = rightRailTab !== 'files';
  if (termEl.treeChangesBody) termEl.treeChangesBody.hidden = rightRailTab !== 'changes';
  if (rightRailTab === 'changes' && treeRoot) void renderGitChanges(treeRoot);
}

function syncDiffReviewBar() {
  if (!termEl.diffReviewBar || !termEl.diffReviewCount) return;
  const count = diffReviewNotes.size;
  termEl.diffReviewBar.hidden = count === 0;
  termEl.diffReviewCount.textContent = `${count} 条批注`;
}

function clearDiffReviewNotes() {
  diffReviewNotes.clear();
  syncDiffReviewBar();
  if (previewDiffState) void openDiffPreview(previewDiffState.cwd, previewDiffState.relPath);
}

function pasteTextToTerminal(text, sessionId = activeSession) {
  const session = sessionId ? sessions.get(sessionId) : null;
  if (!session || session.status !== 'running' || !text) return false;
  session.lastInputAccepted = false;
  session.pastingInput = true;
  try {
    session.term.paste(text);
  } finally {
    session.pastingInput = false;
  }
  if (!session.lastInputAccepted) return queueTerminalInput(sessionId, text);
  session.term.focus();
  return true;
}

function sendDiffReviewNotesToTerminal() {
  const prompt = formatDiffAnnotationsPrompt([...diffReviewNotes.values()]);
  if (!prompt) return;
  if (!pasteTextToTerminal(prompt, activeSession)) {
    msg('当前无可用终端', 'error');
    return;
  }
  diffReviewNotes.clear();
  syncDiffReviewBar();
  closePreview(true);
  msg('批注已填入终端', 'success');
}

async function renderGitChanges(cwd) {
  const revision = ++gitChangesRevision;
  if (!termEl.treeChangesBody || !termEl.treeChangesCount) return;
  if (!cwd) {
    termEl.treeChangesCount.hidden = true;
    termEl.treeChangesBody.innerHTML = '<div class="tree-empty">无 Git 仓库</div>';
    return;
  }
  try {
    const ctx = await invoke('project_context', { path: cwd });
    if (revision !== gitChangesRevision) return;
    if (!ctx?.isRepo) {
      termEl.treeChangesCount.hidden = true;
      termEl.treeChangesBody.innerHTML = '<div class="tree-empty">非 Git 仓库</div>';
      return;
    }
    const files = Array.isArray(ctx.files) ? ctx.files : [];
    const total = (ctx.changed || 0) + (ctx.untracked || 0);
    termEl.treeChangesCount.textContent = String(total);
    termEl.treeChangesCount.hidden = total === 0;
    if (!files.length) {
      termEl.treeChangesBody.innerHTML = '<div class="tree-empty">工作区干净</div>';
      return;
    }
    termEl.treeChangesBody.innerHTML = '';
    for (const f of files) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tree-change-row';
      const code = String(f.status || 'M').trim();
      const cls = code === '??' ? 'U' : (code[0] || 'M');
      btn.innerHTML = `<span class="tree-change-status st-${escAttr(cls)}">${esc(code)}</span>`
        + `<span class="tree-change-path" title="${escAttr(f.path)}">${esc(f.path)}</span>`;
      btn.onclick = () => {
        termEl.treeChangesBody.querySelectorAll('.tree-change-row.active').forEach(el => el.classList.remove('active'));
        btn.classList.add('active');
        void openDiffPreview(cwd, f.path);
      };
      termEl.treeChangesBody.appendChild(btn);
    }
  } catch (err) {
    if (revision !== gitChangesRevision) return;
    termEl.treeChangesCount.hidden = true;
    termEl.treeChangesBody.innerHTML = `<div class="tree-empty">${esc(String(err?.message || err))}</div>`;
  }
}

async function openDiffPreview(cwd, relPath) {
  if (fileEditorSaving) { msg('文件正在保存，请稍候', 'info'); return; }
  if (isFileEditorDirty()) {
    showConfirm({
      title: '放弃未保存修改？',
      message: `对 ${previewTextState.name} 的修改尚未保存，查看 Diff 会丢失这些修改。`,
      confirmText: '放弃并查看',
      danger: true,
      onConfirm: () => { closePreview(true); void openDiffPreview(cwd, relPath); },
    });
    return;
  }
  const loadSeq = ++previewLoadSeq;
  const fullPath = joinRepoPath(cwd, relPath);
  const baseName = relPath.split(/[/\\]/).pop() || relPath;
  previewDiffState = { cwd, relPath, fullPath, baseName };
  previewRichState = null;
  previewTextState = null;
  termEl.preview.querySelector('.file-preview-truncated')?.remove();
  termEl.preview.querySelector('.file-preview-jump-line')?.remove();
  termEl.previewName.textContent = `${relPath} (Diff)`;
  termEl.previewName.title = fullPath;
  termEl.previewInsert.dataset.path = fullPath;
  setFilePreviewLayerOpen(termEl.preview, termEl.bodies, true);
  positionFilePreview();
  revokePreviewPdf();
  projectVideoPreview.close();
  termEl.previewToggle.style.display = '';
  termEl.previewToggle.classList.remove('active');
  termEl.previewToggle.title = '查看源码';
  showPreviewView('diff');
  updateFileEditorActions();
  syncDiffReviewBar();
  if (termEl.previewDiff) termEl.previewDiff.innerHTML = '<div class="tree-empty">读取 Diff…</div>';

  try {
    const res = await invoke('git_file_diff', { cwd, relPath });
    if (loadSeq !== previewLoadSeq || !termEl.previewDiff) return;
    if (res.fullPath && previewDiffState) {
      previewDiffState.fullPath = res.fullPath;
      termEl.previewName.title = res.fullPath;
      termEl.previewInsert.dataset.path = res.fullPath;
    }
    if (res.binary) {
      termEl.previewDiff.innerHTML = '<div class="tree-empty">二进制文件，无法展示文本 Diff</div>';
      return;
    }
    const rows = parseUnifiedDiff(res.diff);
    if (!rows.length) {
      termEl.previewDiff.innerHTML = '<div class="tree-empty">无文本差异</div>';
      return;
    }
    termEl.previewName.textContent = `${relPath} (+${res.additions} / -${res.deletions})`;
    const frag = document.createDocumentFragment();
    rows.forEach(r => {
      const rowEl = document.createElement('div');
      rowEl.className = `diff-row is-${r.type}${r.annotatable ? ' is-annotatable' : ''}`;
      if (r.type === 'meta' || r.type === 'hunk') {
        rowEl.textContent = r.text;
      } else {
        const sign = r.type === 'add' ? '+' : r.type === 'del' ? '-' : ' ';
        rowEl.innerHTML =
          `<span class="diff-ln">${r.oldLine ?? ''}</span>`
          + `<span class="diff-ln">${r.newLine ?? ''}</span>`
          + `<span class="diff-sign">${sign}</span>`
          + `<span class="diff-code">${esc(r.text)}</span>`;
      }
      frag.appendChild(rowEl);

      if (r.annotatable && r.anchorLine) {
        const noteKey = `${relPath}:${r.anchorLine}`;
        const existing = diffReviewNotes.get(noteKey);
        if (existing) {
          const chip = document.createElement('div');
          chip.className = 'diff-note-chip';
          chip.innerHTML = `<span>L${existing.line}: ${esc(existing.comment)}</span><button type="button" class="diff-note-del" title="删除批注">&times;</button>`;
          chip.querySelector('.diff-note-del').onclick = () => {
            diffReviewNotes.delete(noteKey);
            syncDiffReviewBar();
            chip.remove();
          };
          frag.appendChild(chip);
        }
        rowEl.onclick = () => {
          const next = rowEl.nextElementSibling;
          if (next?.classList.contains('diff-note-editor')) {
            next.remove();
            return;
          }
          const editor = document.createElement('div');
          editor.className = 'diff-note-editor';
          const input = document.createElement('input');
          input.type = 'text';
          input.placeholder = `批注 ${relPath}:L${r.anchorLine}（回车保存，Esc 取消）`;
          input.value = diffReviewNotes.get(noteKey)?.comment || '';
          const okBtn = document.createElement('button');
          okBtn.type = 'button';
          okBtn.className = 'btn btn-primary btn-xs';
          okBtn.textContent = '添加';
          const commit = () => {
            const val = input.value.trim();
            editor.remove();
            if (val) {
              diffReviewNotes.set(noteKey, { path: relPath, line: r.anchorLine, snippet: r.text, comment: val });
            } else {
              diffReviewNotes.delete(noteKey);
            }
            syncDiffReviewBar();
            void openDiffPreview(cwd, relPath);
          };
          okBtn.onclick = commit;
          input.addEventListener('keydown', ev => {
            if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); ev.stopPropagation(); commit(); }
            else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); editor.remove(); }
          });
          editor.append(input, okBtn);
          rowEl.after(editor);
          input.focus();
        };
      }
    });
    termEl.previewDiff.replaceChildren(frag);
    if (res.truncated) {
      const note = document.createElement('div');
      note.className = 'file-preview-truncated';
      note.textContent = 'Diff 超过 512KB，已截断显示';
      termEl.preview.appendChild(note);
    }
  } catch (err) {
    if (loadSeq === previewLoadSeq && termEl.previewDiff) {
      termEl.previewDiff.innerHTML = `<div class="tree-empty">${esc(String(err?.message || err))}</div>`;
    }
  }
}

async function openPreviewAtLine(fullPath, lineNumber) {
  const name = fullPath.split(/[/\\]/).pop() || fullPath;
  await openPreview(fullPath, name);
  const line = Number(lineNumber);
  if (!Number.isFinite(line) || line <= 0) return;
  termEl.preview.querySelector('.file-preview-jump-line')?.remove();
  const banner = document.createElement('div');
  banner.className = 'file-preview-jump-line';
  banner.textContent = `定位到第 ${line} 行`;
  termEl.previewBody.prepend(banner);
  requestAnimationFrame(() => {
    const lineHeight = 19.375;
    termEl.previewBody.scrollTop = Math.max(0, (line - 4) * lineHeight);
  });
}

async function renderTree(cwd) {
  cleanupTreeDrag();
  const revision = ++treeRenderRevision;
  treeRoot = cwd || null;
  treeActiveRow = null;
  void syncSessionRail(cwd);
  void renderGitChanges(cwd);
  if (!cwd) {
    termEl.treeRootName.textContent = '无目录';
    termEl.treeRootName.title = '';
    termEl.treeBody.innerHTML = '<div class="tree-empty">此会话无项目根目录</div>';
    return;
  }
  termEl.treeRootName.textContent = cwd.replace(/[/\\]+$/, '').split(/[/\\]/).pop() || cwd;
  termEl.treeRootName.title = cwd;
  termEl.treeBody.innerHTML = '<div class="tree-loading">加载中…</div>';
  try {
    const items = await invoke('list_dir', { path: cwd });
    if (revision !== treeRenderRevision) return;
    termEl.treeBody.innerHTML = '';
    if (!items.length) { termEl.treeBody.innerHTML = '<div class="tree-empty">空目录</div>'; return; }
    items.forEach(it => makeTreeRow(it, 0).forEach(n => termEl.treeBody.appendChild(n)));
  } catch (e) {
    if (revision !== treeRenderRevision) return;
    termEl.treeBody.innerHTML = `<div class="tree-empty">${esc(String(e))}</div>`;
  }
}

function insertPathsToTerminal(paths, sessionId = activeSession) {
  if (!Array.isArray(paths) || !paths.length || paths.length > 16
    || paths.some(path => typeof path !== 'string' || !path || path.length > 4096
      || /[\u0000-\u001f\u007f-\u009f]/.test(path))) {
    msg('无法插入路径：每次最多 16 项，且路径不能含控制字符或超过长度限制', 'error');
    return false;
  }
  const data = paths.map(shellQuotePath).join(' ') + ' ';
  if (new TextEncoder().encode(data).length > 64 * 1024) {
    msg('无法插入路径：路径总长度超过 64KB', 'error');
    return false;
  }
  if (!queueTerminalPaste(sessionId, data)) {
    msg('插入路径失败：终端不可用或输入缓存已满', 'error');
    return false;
  }
  sessions.get(sessionId)?.term.focus();
  return true;
}

function insertPathToTerminal(path, sessionId = activeSession) {
  return insertPathsToTerminal([path], sessionId);
}

async function insertShellScriptCommand(entry) {
  if (!isShellScriptEntry(entry) || !activeSession) return;
  if (fileEditorSaving) {
    msg('文件正在保存，请稍候再填入运行命令', 'info');
    return;
  }
  if (isFileEditorDirty()) {
    msg('当前文件有未保存修改，请先保存', 'info');
    return;
  }
  const sessionId = activeSession;
  const previewSeqAtStart = previewLoadSeq;
  if (!await ensureBashAvailable() || !sessions.has(sessionId)) return;
  if (!queueTerminalInput(sessionId, createShellScriptCommand(entry.path, IS_WINDOWS))) {
    msg('填入命令失败：终端不可用或输入缓存已满', 'error');
    return;
  }
  if (shouldCloseShellScriptPreview({
    sessionId,
    activeSessionId: activeSession,
    previewSeqAtStart,
    currentPreviewSeq: previewLoadSeq,
    previewOpen: termEl.preview.classList.contains('active'),
    hasUnsavedChanges: hasUnsavedFileChanges(),
  })) closePreview();
  requestAnimationFrame(() => {
    if (activeSession === sessionId) sessions.get(sessionId)?.term.focus();
  });
  msg('运行命令已填入，请检查并按回车执行', 'info');
}

function isImageFile(name) { return /\.(png|jpe?g|gif|webp|bmp|ico|svg|avif)$/i.test(name); }
function isPdfFile(name) { return /\.pdf$/i.test(name); }
function isVideoFile(name) { return /\.(mp4|m4v|mov|webm|ogv)$/i.test(name); }
function isMarkdownFile(name) { return /\.(md|markdown)$/i.test(name); }
function isCsvFile(name) { return /\.(csv|tsv)$/i.test(name); }

let previewPdfUrl = null;            // 当前 PDF 的 object URL（需手动 revoke）
let previewRichState = null;         // { kind:'md'|'csv', content, name } 供源码/渲染切换
let previewTextState = null;         // 当前可作为文本查看/编辑的文件状态
let previewLoadSeq = 0;              // 连点不同文件时忽略过期的异步读取结果
let fileEditorSaving = false;
let fileEditorLineCount = 0;
let currentAppWindow = null;
let allowWindowClose = false;
let exitPromptPending = false;
let appExitResolutionPending = false;

function hasUnsavedFileChanges() {
  return fileEditorSaving || isFileEditorDirty();
}

async function discardChangesAndExit(kind) {
  try {
    if (kind === 'window') {
      await invoke('confirm_window_close');
      allowWindowClose = true;
      await currentAppWindow?.close();
    } else {
      appExitResolutionPending = true;
      await invoke('confirm_app_exit');
    }
  } catch (e) {
    allowWindowClose = false;
    appExitResolutionPending = false;
    msg('退出失败: ' + (e.message || e), 'error');
  }
}

function requestDiscardChangesAndExit(kind) {
  // 别的确认框开着时不能再把退出请求吞掉：showConfirm 本来就会接管旧弹窗
  // （旧请求按取消结算），所以这里只挡"退出确认已经开着"的重复请求。
  if (exitPromptPending) return;
  exitPromptPending = true;
  showConfirm({
    title: '修改尚未保存',
    message: sharedMemoryController?.hasUnsavedChanges()
      ? '项目共享记忆仍有未保存的草稿或正在保存。确定放弃并退出吗？'
      : fileEditorSaving
      ? '文件仍在保存中。现在退出可能丢失本次修改，确定退出吗？'
      : `对 ${previewTextState?.name || '当前文件'} 的修改尚未保存，确定退出吗？`,
    confirmText: '放弃修改并退出',
    danger: true,
    onConfirm: () => discardChangesAndExit(kind),
  });
}

async function setupEditorExitGuard() {
  const tauri = window.__TAURI__;
  currentAppWindow = tauri.window.getCurrentWindow();
  await currentAppWindow.onCloseRequested(async event => {
    if (allowWindowClose) return;
    if (hasUnsavedFileChanges() || sharedMemoryController?.hasUnsavedChanges()) {
      event.preventDefault();
      requestDiscardChangesAndExit('window');
      return;
    }
    try {
      await invoke('confirm_window_close');
      allowWindowClose = true;
    } catch (e) {
      event.preventDefault();
      msg('退出失败: ' + (e.message || e), 'error');
    }
  });
  await tauri.event.listen('app-quit-requested', async () => {
    if (hasUnsavedFileChanges() || sharedMemoryController?.hasUnsavedChanges()) {
      requestDiscardChangesAndExit('app');
      return;
    }
    if (appExitResolutionPending) return;
    appExitResolutionPending = true;
    try {
      await invoke('confirm_app_exit');
    } catch (e) {
      appExitResolutionPending = false;
      msg('退出失败: ' + (e.message || e), 'error');
    }
  });
}

// 在六个视图(pre/image/rich/pdf/video/editor/diff)间切换显示
function showPreviewView(which) {
  termEl.previewText.classList.toggle('active', which === 'text');
  termEl.previewImage.classList.toggle('active', which === 'image');
  termEl.previewRich.classList.toggle('active', which === 'rich');
  termEl.previewPdf.classList.toggle('active', which === 'pdf');
  termEl.previewVideo.classList.toggle('active', which === 'video');
  termEl.editor.classList.toggle('active', which === 'editor');
  termEl.previewDiff?.classList.toggle('active', which === 'diff');
  termEl.previewBody.classList.toggle('editor-active', which === 'editor');
}

function revokePreviewPdf() {
  if (previewPdfUrl) { URL.revokeObjectURL(previewPdfUrl); previewPdfUrl = null; }
  termEl.previewPdf.removeAttribute('src');
}

function renderTextPreview(content, name, truncatedNote) {
  termEl.preview.querySelector('.file-preview-truncated')?.remove();
  showPreviewView('text');
  termEl.previewCode.className = 'hljs';
  termEl.previewCode.removeAttribute('data-highlighted');
  termEl.previewCode.textContent = content;
  termEl.previewLineNumbers.textContent = createLineNumberText(textLineCount(content));
  const lang = hljsLangFor(name);
  termEl.previewCode.className = lang ? `hljs language-${lang}` : 'hljs';
  try { window.hljs.highlightElement(termEl.previewCode); } catch (e) {}
  if (truncatedNote) {
    const note = document.createElement('div');
    note.className = 'file-preview-truncated';
    note.textContent = truncatedNote;
    termEl.preview.appendChild(note);
  }
}

function isFileEditorOpen() {
  return termEl.editor.classList.contains('active') && !!previewTextState;
}

function isFileEditorDirty() {
  return isFileEditorOpen()
    && termEl.editorInput.value !== editorTextFromFile(previewTextState.content);
}

function lineEndingLabel(lineEnding) {
  if (lineEnding === 'crlf') return 'CRLF';
  if (lineEnding === 'cr') return 'CR';
  if (lineEnding === 'mixed') return 'MIXED';
  return 'LF';
}

function updateFileEditorPosition() {
  if (!isFileEditorOpen()) return;
  const value = termEl.editorInput.value;
  const before = value.slice(0, termEl.editorInput.selectionStart);
  const line = textLineCount(before);
  const lastBreak = before.lastIndexOf('\n');
  const column = before.length - lastBreak;
  const lines = textLineCount(value);
  if (fileEditorLineCount !== lines) {
    fileEditorLineCount = lines;
    termEl.editorLineNumbers.textContent = createLineNumberText(lines);
    termEl.editorLineNumbers.scrollTop = termEl.editorInput.scrollTop;
  }
  const encoding = previewTextState.utf8Bom ? 'UTF-8 BOM' : 'UTF-8';
  termEl.editorMeta.textContent =
    `${encoding} · ${lineEndingLabel(previewTextState.lineEnding)} · ${lines} 行`;
  termEl.editorPosition.textContent = `第 ${line} 行，第 ${column} 列`;
}

function updateFileEditorActions() {
  const editing = isFileEditorOpen();
  const hasText = !!previewTextState;
  termEl.previewEdit.style.display = hasText && !editing ? '' : 'none';
  termEl.previewEdit.disabled = hasText && !previewTextState.editable;
  termEl.previewEdit.title = hasText && !previewTextState.editable
    ? (previewTextState.editReason || '此文件只能预览')
    : '编辑文件';
  termEl.previewSave.style.display = editing ? '' : 'none';
  termEl.previewCancel.style.display = editing ? '' : 'none';
  termEl.previewCancel.disabled = fileEditorSaving;
  termEl.previewToggle.style.display = !editing && previewRichState ? '' : 'none';

  termEl.previewStatus.classList.toggle('active', editing || (hasText && !previewTextState.editable));
  if (editing) {
    const dirty = isFileEditorDirty();
    termEl.previewStatus.textContent = fileEditorSaving ? '保存中…' : (dirty ? '未保存' : '编辑中');
    termEl.previewStatus.title = dirty ? '当前修改尚未保存' : '';
    termEl.previewSave.disabled = fileEditorSaving || !dirty;
  } else if (hasText && !previewTextState.editable) {
    termEl.previewStatus.textContent = '只读';
    termEl.previewStatus.title = previewTextState.editReason || '';
  } else {
    termEl.previewStatus.textContent = '';
    termEl.previewStatus.title = '';
  }
  updateFileEditorPosition();
}

// CSV/TSV 解析（处理引号包裹的字段）
function parseCSV(text, delim) {
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += c;
    } else if (c === '"') inQ = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function renderCsvRich(content, name) {
  const rows = parseCSV(content, /\.tsv$/i.test(name) ? '\t' : ',');
  const MAXROW = 1000;
  const shown = rows.slice(0, MAXROW);
  let html = '<table class="csv-table">';
  shown.forEach((r, i) => {
    const tag = i === 0 ? 'th' : 'td';
    html += '<tr>' + r.map(c => `<${tag}>${esc(c)}</${tag}>`).join('') + '</tr>';
  });
  html += '</table>';
  if (rows.length > MAXROW) html += `<div class="csv-note">仅显示前 ${MAXROW} 行(共 ${rows.length} 行)</div>`;
  termEl.previewRich.innerHTML = html;
  showPreviewView('rich');
}

function renderRich() {
  if (!previewRichState) return;
  const { kind, content, name } = previewRichState;
  if (kind === 'md') {
    termEl.previewRich.className = 'file-preview-rich markdown-body';
    // marked 默认透传原始 HTML 且不净化 → 必须 DOMPurify 过滤，防止恶意 .md 在应用内执行脚本
    const raw = window.marked ? window.marked.parse(content) : esc(content);
    // 与对话工作台的 Markdown 用同一套净化配置：预览 .md 同样不允许 <style>、
    // style 属性等，避免恶意文件覆盖应用 UI。
    termEl.previewRich.innerHTML = window.DOMPurify
      ? window.DOMPurify.sanitize(raw, {
          USE_PROFILES: { html: true },
          FORBID_TAGS: ['style', 'iframe', 'object', 'embed'],
          FORBID_ATTR: ['style', 'id', 'name'],
        })
      : esc(content);
    showPreviewView('rich');
  } else {
    termEl.previewRich.className = 'file-preview-rich';
    renderCsvRich(content, name);
  }
}

function positionFilePreview() {
  if (!termEl.preview.classList.contains('active')) return;
  if (currentTerminalPaneArrangement() === 'single') {
    termEl.preview.style.inset = '0';
    termEl.preview.style.width = '';
    termEl.preview.style.height = '';
    return;
  }
  const session = activeSession ? sessions.get(activeSession) : null;
  const content = termEl.preview.parentElement;
  if (!session || !content) return;
  const paneRect = session.bodyEl.getBoundingClientRect();
  const contentRect = content.getBoundingClientRect();
  termEl.preview.style.inset = 'auto';
  termEl.preview.style.left = `${Math.round(paneRect.left - contentRect.left)}px`;
  termEl.preview.style.top = `${Math.round(paneRect.top - contentRect.top)}px`;
  termEl.preview.style.width = `${Math.round(paneRect.width)}px`;
  termEl.preview.style.height = `${Math.round(paneRect.height)}px`;
}

async function openPreview(path, name) {
  const loadSeq = ++previewLoadSeq;
  previewDiffState = null;
  if (termEl.diffReviewBar) termEl.diffReviewBar.hidden = true;
  termEl.preview.querySelector('.file-preview-truncated')?.remove();
  termEl.preview.querySelector('.file-preview-jump-line')?.remove();
  termEl.previewName.textContent = name;
  termEl.previewName.title = path;
  termEl.previewInsert.dataset.path = path;
  setFilePreviewLayerOpen(termEl.preview, termEl.bodies, true);
  positionFilePreview();
  revokePreviewPdf();
  projectVideoPreview.close();
  termEl.previewVideoStatus.textContent = '';
  termEl.previewVideoStatus.hidden = true;
  previewRichState = null;
  previewTextState = null;
  termEl.previewToggle.style.display = 'none';
  termEl.previewToggle.classList.remove('active');
  showPreviewView('text');
  updateFileEditorActions();

  if (isVideoFile(name)) {
    showPreviewView('video');
    const cwd = activeSession ? sessions.get(activeSession)?.cwd : '';
    const project = cwd ? findProjectByCwd(cwd) : null;
    await projectVideoPreview.open(project?.id || '', path);
    return;
  }

  // 图片
  if (isImageFile(name)) {
    showPreviewView('image');
    termEl.previewImg.removeAttribute('src');
    termEl.previewImg.alt = '加载中…';
    try {
      const src = await invoke('read_image', { path });
      if (loadSeq !== previewLoadSeq) return;
      termEl.previewImg.src = src;
      termEl.previewImg.alt = name;
    } catch (e) {
      if (loadSeq === previewLoadSeq) renderTextPreview(String(e), name);
    }
    return;
  }

  // PDF
  if (isPdfFile(name)) {
    showPreviewView('pdf');
    try {
      const b64 = await invoke('read_binary_base64', { path });
      if (loadSeq !== previewLoadSeq) return;
      const blob = new Blob([b64ToBytes(b64)], { type: 'application/pdf' });
      previewPdfUrl = URL.createObjectURL(blob);
      termEl.previewPdf.src = previewPdfUrl;
    } catch (e) {
      if (loadSeq === previewLoadSeq) renderTextPreview(String(e), name);
    }
    return;
  }

  // Markdown / CSV：默认渲染，提供源码/渲染切换
  if (isMarkdownFile(name) || isCsvFile(name)) {
    try {
      const res = await invoke('read_file', { path });
      if (loadSeq !== previewLoadSeq) return;
      previewTextState = { path, name, ...res };
      previewRichState = { kind: isMarkdownFile(name) ? 'md' : 'csv', content: res.content, name };
      termEl.previewToggle.classList.add('active'); // active=渲染态
      renderRich();
      updateFileEditorActions();
      return;
    } catch (e) {
      if (loadSeq === previewLoadSeq) renderTextPreview(String(e), name);
      return;
    }
  }

  // 普通文本
  try {
    const res = await invoke('read_file', { path });
    if (loadSeq !== previewLoadSeq) return;
    previewTextState = { path, name, ...res };
    renderTextPreview(
      res.content, name,
      res.truncated ? `文件超过 1MB，仅显示前 1MB（共 ${(res.size / 1048576).toFixed(1)} MB）` : null,
    );
    updateFileEditorActions();
  } catch (e) {
    if (loadSeq === previewLoadSeq) renderTextPreview(String(e), name);
  }
}

// 源码 / 渲染切换（md/csv，或 Diff 切完整源码）
function togglePreviewMode() {
  if (previewDiffState && !isFileEditorOpen()) {
    const { fullPath, baseName } = previewDiffState;
    void openPreview(fullPath, baseName);
    return;
  }
  if (!previewRichState || isFileEditorOpen()) return;
  const toRich = !termEl.previewToggle.classList.contains('active');
  termEl.previewToggle.classList.toggle('active', toRich);
  if (toRich) renderRich();
  else renderTextPreview(previewRichState.content, previewRichState.name, null);
}

function renderCurrentTextFile() {
  if (!previewTextState) return;
  if (previewRichState) {
    termEl.previewToggle.classList.add('active');
    renderRich();
  } else {
    renderTextPreview(
      previewTextState.content,
      previewTextState.name,
      previewTextState.truncated
        ? `文件超过 1MB，仅显示前 1MB（共 ${(previewTextState.size / 1048576).toFixed(1)} MB）`
        : null,
    );
  }
  updateFileEditorActions();
}

function beginFileEdit() {
  if (!previewTextState) return;
  if (!previewTextState.editable) {
    msg(previewTextState.editReason || '此文件只能预览，不能编辑', 'error');
    return;
  }
  termEl.editorInput.value = editorTextFromFile(previewTextState.content);
  termEl.editorInput.scrollTop = 0;
  termEl.editorInput.scrollLeft = 0;
  termEl.editorLineNumbers.scrollTop = 0;
  fileEditorLineCount = 0;
  showPreviewView('editor');
  updateFileEditorActions();
  termEl.editorInput.focus();
}

function finishFileEdit() {
  fileEditorSaving = false;
  renderCurrentTextFile();
}

function requestCancelFileEdit() {
  if (!isFileEditorOpen()) return;
  if (fileEditorSaving) {
    msg('文件正在保存，请稍候', 'info');
    return;
  }
  if (!isFileEditorDirty()) {
    finishFileEdit();
    return;
  }
  showConfirm({
    title: '放弃未保存修改？',
    message: `对 ${previewTextState.name} 的修改尚未保存，确定放弃吗？`,
    confirmText: '放弃修改',
    danger: true,
    onConfirm: finishFileEdit,
  });
}

async function saveFileEdit() {
  if (!isFileEditorOpen() || fileEditorSaving || !isFileEditorDirty()) return;
  const editorValueAtSave = termEl.editorInput.value;
  fileEditorSaving = true;
  updateFileEditorActions();
  const stateAtSave = previewTextState;
  const content = fileTextFromEditor(editorValueAtSave, stateAtSave.lineEnding);
  try {
    const res = await invoke('write_file', {
      path: stateAtSave.path,
      content,
      expectedContent: stateAtSave.content,
      utf8Bom: !!stateAtSave.utf8Bom,
    });
    if (previewTextState !== stateAtSave) {
      fileEditorSaving = false;
      updateFileEditorActions();
      return;
    }
    previewTextState = { path: stateAtSave.path, name: stateAtSave.name, ...res };
    if (previewRichState) {
      previewRichState.content = res.content;
      previewRichState.name = stateAtSave.name;
    }
    if (!editorChangedDuringSave(editorValueAtSave, termEl.editorInput.value)) {
      finishFileEdit();
      msg(`${stateAtSave.name} 已保存`, 'success');
    } else {
      fileEditorSaving = false;
      updateFileEditorActions();
      msg('已保存提交时的内容；保存期间的新修改仍未保存', 'info');
    }
  } catch (e) {
    fileEditorSaving = false;
    updateFileEditorActions();
    msg('保存失败: ' + (e.message || e), 'error');
  }
}

function detectEditorIndent() {
  const lines = editorTextFromFile(previewTextState?.content || '').split('\n');
  for (const line of lines) {
    const leading = line.match(/^(\t+| +)\S/);
    if (!leading) continue;
    if (leading[1][0] === '\t') return '\t';
    return ' '.repeat(leading[1].length >= 4 ? 4 : 2);
  }
  return '  ';
}

function handleEditorTab(e) {
  e.preventDefault();
  const input = termEl.editorInput;
  const indent = detectEditorIndent();
  const value = input.value;
  const start = input.selectionStart;
  const end = input.selectionEnd;

  if (start === end) {
    if (!e.shiftKey) {
      input.setRangeText(indent, start, end, 'end');
    } else {
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const prefix = value.slice(lineStart, start);
      const removable = prefix.match(new RegExp(`^(?:\\t| {1,${indent.length}})`))?.[0] || '';
      if (removable) {
        input.setRangeText('', lineStart, lineStart + removable.length, 'end');
        input.setSelectionRange(start - removable.length, start - removable.length);
      }
    }
  } else {
    const blockStart = value.lastIndexOf('\n', start - 1) + 1;
    const nextBreak = value.indexOf('\n', end);
    const blockEnd = nextBreak < 0 ? value.length : nextBreak;
    const block = value.slice(blockStart, blockEnd);
    const changed = e.shiftKey
      ? block.replace(new RegExp(`^(?:\\t| {1,${indent.length}})`, 'gm'), '')
      : block.replace(/^/gm, indent);
    input.setRangeText(changed, blockStart, blockEnd, 'select');
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function setupFileEditor() {
  termEl.editorInput.addEventListener('input', updateFileEditorActions);
  termEl.editorInput.addEventListener('scroll', () => {
    termEl.editorLineNumbers.scrollTop = termEl.editorInput.scrollTop;
  });
  ['click', 'keyup', 'select'].forEach(type => {
    termEl.editorInput.addEventListener(type, updateFileEditorPosition);
  });
  termEl.editorInput.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveFileEdit();
    } else if (e.key === 'Tab') {
      handleEditorTab(e);
    }
  });
}

function requestOpenPreview(path, name, row) {
  if (fileEditorSaving) {
    msg('文件正在保存，请稍候', 'info');
    return;
  }
  const open = () => {
    if (treeActiveRow) treeActiveRow.classList.remove('active');
    treeActiveRow = row;
    row.classList.add('active');
    openPreview(path, name);
  };
  if (previewTextState?.path === path && isFileEditorOpen()) return;
  if (!isFileEditorDirty()) {
    open();
    return;
  }
  showConfirm({
    title: '放弃未保存修改？',
    message: `对 ${previewTextState.name} 的修改尚未保存，打开其他文件会丢失这些修改。`,
    confirmText: '放弃并打开',
    danger: true,
    onConfirm: open,
  });
}

function closePreview(force = false) {
  if (!force && fileEditorSaving) {
    msg('文件正在保存，请稍候', 'info');
    return false;
  }
  if (!force && isFileEditorDirty()) {
    showConfirm({
      title: '放弃未保存修改？',
      message: `对 ${previewTextState.name} 的修改尚未保存，确定关闭吗？`,
      confirmText: '放弃并关闭',
      danger: true,
      onConfirm: () => closePreview(true),
    });
    return false;
  }
  previewLoadSeq++;
  projectVideoPreview.close();
  setFilePreviewLayerOpen(termEl.preview, termEl.bodies, false);
  revokePreviewPdf();
  previewRichState = null;
  previewTextState = null;
  previewDiffState = null;
  if (termEl.diffReviewBar) termEl.diffReviewBar.hidden = true;
  termEl.preview.querySelector('.file-preview-jump-line')?.remove();
  fileEditorSaving = false;
  showPreviewView('text');
  updateFileEditorActions();
  if (treeActiveRow) { treeActiveRow.classList.remove('active'); treeActiveRow = null; }
  const restoredSessionId = activeSession;
  if (restoredSessionId) {
    requestAnimationFrame(() => {
      if (activeSession !== restoredSessionId) return;
      const session = sessions.get(restoredSessionId);
      if (!session) return;
      fitSession(restoredSessionId);
      try { session.term.refresh(0, Math.max(0, session.term.rows - 1)); } catch (_) {}
    });
  }
  return true;
}

function setInspectorOpen(open) {
  termEl.tree.classList.toggle('hidden', !open);
  termEl.treeSplitter.hidden = !open;
  termEl.treeBtn.classList.toggle('active', open);
  termEl.treeBtn.setAttribute('aria-expanded', String(open));
  termEl.treeBtn.title = open ? '收起文件与会话' : '展开文件与会话';
}

function toggleTree() {
  cleanupTreeDrag();
  const open = termEl.tree.classList.contains('hidden');
  setInspectorOpen(open);
  try { localStorage.setItem('term-inspector-open-v1', open ? '1' : '0'); } catch (_) {}
  if (open) {
    if (treeRoot === null && activeSession) renderTree(sessions.get(activeSession).cwd);
    else void syncSessionRail(treeRoot);
    requestAnimationFrame(() => applySessionRailHeight());
  }
  workspaceController?.scheduleBoundsSync();
  scheduleFitVisibleSessions();
}

function setupTreeSplitter() {
  let startX = 0, startW = 0;
  const onMove = (e) => {
    const w = Math.min(Math.max(startW + startX - e.clientX, 140), 480);
    termEl.tree.style.width = w + 'px';
    scheduleFitVisibleSessions();
  };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    window.removeEventListener('blur', onUp);
    document.body.style.userSelect = '';
    termEl.dock.classList.remove('is-tree-resizing');
    localStorage.setItem('term-tree-width', String(termEl.tree.offsetWidth));
    scheduleFitVisibleSessions(true);
  };
  termEl.treeSplitter.addEventListener('mousedown', (e) => {
    startX = e.clientX;
    startW = termEl.tree.offsetWidth;
    document.body.style.userSelect = 'none';
    termEl.dock.classList.add('is-tree-resizing');
    themePointer.hide();
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp, { once: true });
  });
}

function getSessionRailHistory(cwd) {
  const key = normalizeProjectMemoryCwd(cwd);
  if (!key) return null;
  if (sessionRailHistoryByCwd.has(key)) return sessionRailHistoryByCwd.get(key);
  const project = findProjectByCwd(key);
  if (project && projectSessionCache.has(project.id)) {
    const history = projectSessionCache.get(project.id);
    sessionRailHistoryByCwd.set(key, history);
    return history;
  }
  return null;
}

function sessionRailItemHtml(item, activeId, budget) {
  const active = item.terminalId && item.terminalId === activeId;
  const meta = item.running ? '运行中' : formatRailRelativeTime(item.atMs);
  const badge = !item.running && budget ? sessionBudgetBadge(budget) : null;
  if (item.running) {
    return `<button type="button" class="session-rail-item${active ? ' is-active' : ''} is-running" data-rail-key="${escAttr(item.key)}" title="${escAttr(item.title)}">`
      + `<span class="term-tab-tool tool-${esc(item.tool)}">${esc(item.tool)}</span>`
      + `<span class="session-rail-name">${esc(item.title)}</span>`
      + (meta ? `<span class="session-rail-meta">${esc(meta)}</span>` : '')
      + `</button>`;
  }
  return `<div class="session-rail-row" data-rail-key="${escAttr(item.key)}">`
    + `<button type="button" class="session-rail-item" data-rail-key="${escAttr(item.key)}" title="${escAttr(item.title)}">`
    + `<span class="term-tab-tool tool-${esc(item.tool)}">${esc(item.tool)}</span>`
    + `<span class="session-rail-name">${esc(item.title)}</span>`
    + (badge ? `<span class="session-rail-budget is-${escAttr(badge.level)}" title="${escAttr(badge.title)}">${esc(badge.text)}</span>` : '')
    + (meta ? `<span class="session-rail-meta">${esc(meta)}</span>` : '')
    + `</button>`
    + `<span class="session-rail-actions">`
    + `<button type="button" class="session-rail-action-btn" data-rail-action="preview" data-rail-key="${escAttr(item.key)}" title="预览" aria-label="预览">`
    + `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.6"/></svg>`
    + `</button>`
    + `<button type="button" class="session-rail-action-btn is-danger" data-rail-action="delete" data-rail-key="${escAttr(item.key)}" title="删除" aria-label="删除">`
    + `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 7h14M9.5 7V5.6A1.6 1.6 0 0111.1 4h1.8A1.6 1.6 0 0114.5 5.6V7m-6 0l.5 11.2A1.6 1.6 0 0010.6 20h2.8a1.6 1.6 0 001.6-1.8L15.5 7"/></svg>`
    + `</button>`
    + `</span>`
    + `</div>`;
}

function findHistorySessionEntry(history, tool, sessionId) {
  for (const group of (history?.groups || [])) {
    if (normalizeCliToolName(group.tool) !== normalizeCliToolName(tool)) continue;
    const match = (group.sessions || []).find(s => s.id === sessionId);
    if (match) return match;
  }
  return null;
}

function renderSessionRail(cwd, history, { loading = false, error = '' } = {}) {
  if (!termEl.sessionRailBody) return;
  const rawGroups = history?.groups || [];
  const totalHistory = rawGroups.reduce((sum, g) => sum + (g.sessions?.length || 0), 0);
  if (termEl.sessionRailSearch) {
    termEl.sessionRailSearch.hidden = totalHistory <= 3;
    if (termEl.sessionRailSearch.hidden && termEl.sessionRailFilter) termEl.sessionRailFilter.value = '';
  }
  const query = termEl.sessionRailFilter?.value || '';
  const filteredGroups = query ? filterHistoryGroups(rawGroups, query) : rawGroups;
  const model = buildSessionRailModel({
    cwd,
    runningSessions: listLiveTerminals(),
    historyGroups: filteredGroups,
  });
  sessionRailModel = model;
  if (!normalizeProjectMemoryCwd(cwd)) {
    termEl.sessionRailBody.innerHTML = '<div class="session-rail-empty">当前终端没有项目目录</div>';
    return;
  }
  const parts = [];
  if (model.live.length) {
    parts.push('<div class="session-rail-label">进行中</div>');
    parts.push(model.live.map(item => sessionRailItemHtml(item, activeSession, null)).join(''));
  }
  if (model.history.length) {
    parts.push('<div class="session-rail-label">最近</div>');
    parts.push(model.history.map(item => {
      const full = findHistorySessionEntry(history, item.tool, item.sessionId);
      return sessionRailItemHtml(item, activeSession, full?.budget || null);
    }).join(''));
  }
  if (loading && !model.history.length) {
    parts.push('<div class="session-rail-empty">加载历史会话…</div>');
  } else if (error && !model.history.length) {
    parts.push(`<div class="session-rail-empty">${esc(error)}</div>`);
  } else if (!model.live.length && !model.history.length && !loading) {
    parts.push(`<div class="session-rail-empty">${query ? '没有匹配的历史会话' : '这个项目还没有 AI 会话'}</div>`);
  }
  termEl.sessionRailBody.innerHTML = parts.join('');
  termEl.sessionRailBody.querySelectorAll('.session-rail-item').forEach(button => {
    button.onclick = () => openRailSession(button.dataset.railKey);
  });
  termEl.sessionRailBody.querySelectorAll('.session-rail-action-btn').forEach(button => {
    button.onclick = (event) => {
      event.stopPropagation();
      const item = (sessionRailModel?.history || []).find(entry => entry.key === button.dataset.railKey);
      if (!item) return;
      const project = findProjectByCwd(cwd) || { id: cwd, name: projectTabName(cwd, item.tool), localPath: cwd };
      const full = findHistorySessionEntry(history, item.tool, item.sessionId);
      const session = {
        tool: item.tool,
        id: item.sessionId,
        title: item.title,
        runningId: '',
        budget: full?.budget || null,
      };
      if (button.dataset.railAction === 'preview') void previewHistorySession(project, session);
      else if (button.dataset.railAction === 'delete') deleteHistorySession(project, session);
    };
  });
}

function refreshSessionRailView() {
  const cwd = (activeSession && sessions.get(activeSession)?.cwd) || treeRoot || '';
  const history = getSessionRailHistory(cwd);
  renderSessionRail(cwd, history, {
    loading: sessionRailViewLoading(cwd, history, sessionRailLoads),
  });
}

async function syncSessionRail(cwd, { reload = false } = {}) {
  const revision = ++sessionRailRevision;
  const key = normalizeProjectMemoryCwd(cwd);
  if (reload && key) invalidateProjectSessionHistory(key);
  const cached = reload ? null : getSessionRailHistory(cwd);
  renderSessionRail(cwd, cached, { loading: Boolean(key && !cached) });
  if (!key || cached) return;
  try {
    const history = await loadProjectSessionHistory(cwd);
    if (revision !== sessionRailRevision) return;
    renderSessionRail(cwd, history);
  } catch (error) {
    if (revision !== sessionRailRevision) return;
    renderSessionRail(cwd, null, { error: error?.message || String(error) });
  }
}

function openRailSession(key) {
  const item = [...(sessionRailModel?.live || []), ...(sessionRailModel?.history || [])]
    .find(entry => entry.key === key);
  const action = sessionRailAction(item);
  if (action.type === 'focus') {
    activateSession(action.terminalId);
    return;
  }
  if (action.type !== 'resume') return;
  const cwd = sessionRailModel?.cwd || '';
  const project = findProjectByCwd(cwd);
  const history = getSessionRailHistory(cwd);
  const full = findHistorySessionEntry(history, action.tool, action.sessionId);
  if (project && full) {
    openHistorySession(project, { tool: action.tool, id: action.sessionId, title: item.title, runningId: '', budget: full.budget });
    return;
  }
  const autoCmd = resumeCliCommand(action.tool, action.sessionId);
  if (!autoCmd) {
    msg('还不支持续接这个工具的历史会话', 'info');
    return;
  }
  if (project) recordProjectActivity(project.id, autoCmd);
  void createSession({ cwd, name: projectTabName(cwd, action.tool), autoCmd });
}

function applySessionRailCollapsed(hidden) {
  if (!termEl.sessionRail) return;
  termEl.tree.classList.toggle('is-rail-collapsed', hidden);
  termEl.sessionRail.classList.toggle('is-collapsed', hidden);
  termEl.sessionRailToggle.setAttribute('aria-expanded', hidden ? 'false' : 'true');
  termEl.sessionRailToggle.title = hidden ? '展开会话' : '收起会话';
  try { localStorage.setItem(SESSION_RAIL_HIDDEN_KEY, hidden ? '1' : '0'); } catch (_) {}
}

// 高度只在拖拽mouseup时落盘；布局变化只做视觉夹取，避免把用户选的高度回写成夹小的值
function applySessionRailHeight() {
  if (!termEl.tree || !termEl.sessionRail) return;
  const laidOut = termEl.dock.classList.contains('active') && !termEl.tree.classList.contains('hidden');
  const treeHeight = laidOut ? sessionRailAvailableHeight() : 0;
  const height = clampSessionRailHeight(localStorage.getItem(SESSION_RAIL_HEIGHT_KEY), treeHeight);
  termEl.tree.style.setProperty('--session-rail-height', `${height}px`);
}

function sessionRailAvailableHeight() {
  return termEl.tree.clientHeight - termEl.treeRootName.parentElement.offsetHeight - termEl.sessionRailSplitter.offsetHeight;
}

function setupSessionRailSplitter() {
  let startY = 0;
  let startH = 0;
  const onMove = (event) => {
    const next = clampSessionRailHeight(startH - (event.clientY - startY), sessionRailAvailableHeight());
    termEl.tree.style.setProperty('--session-rail-height', `${next}px`);
  };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    window.removeEventListener('blur', onUp);
    document.body.style.userSelect = '';
    termEl.dock.classList.remove('is-session-rail-resizing');
    try { localStorage.setItem(SESSION_RAIL_HEIGHT_KEY, String(termEl.sessionRail.offsetHeight)); } catch (_) {}
  };
  termEl.sessionRailSplitter.addEventListener('mousedown', (event) => {
    if (termEl.sessionRail.classList.contains('is-collapsed')) return;
    event.preventDefault();
    startY = event.clientY;
    startH = termEl.sessionRail.offsetHeight;
    document.body.style.userSelect = 'none';
    termEl.dock.classList.add('is-session-rail-resizing');
    themePointer.hide();
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp, { once: true });
  });
}

function setupSessionRail() {
  if (!termEl.sessionRail) return;
  applySessionRailCollapsed(sessionRailHiddenFromStorage(localStorage.getItem(SESSION_RAIL_HIDDEN_KEY)));
  applySessionRailHeight();
  termEl.sessionRailToggle.onclick = () => {
    applySessionRailCollapsed(!termEl.sessionRail.classList.contains('is-collapsed'));
  };
  termEl.sessionRailFilter?.addEventListener('input', () => refreshSessionRailView());
  setupSessionRailSplitter();
}

// ===== 树项拖入终端（自实现鼠标拖拽，绕开 Tauri 原生 drag-drop 对 HTML5 DnD 的干扰）=====
let treeDrag = null;
let treeDragSuppressClick = false;
let treeDragCleanupTimer = null;
let treeDragUserSelect = null;

function renewTreeDragCleanup() {
  clearTimeout(treeDragCleanupTimer);
  // Native child WebViews can consume every terminating DOM event. Keep the
  // overlay bounded even if focus and mouseup never return to this document.
  treeDragCleanupTimer = setTimeout(cleanupTreeDrag, 10000);
}

function terminalSessionAtViewportPoint(x, y) {
  if (!developerTerminalVisible()) return null;
  const panes = visibleTerminalSessionIds(terminalPaneAssignments).map(id => {
    const rect = sessions.get(id)?.bodyEl.getBoundingClientRect();
    return rect ? { id, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom } : null;
  }).filter(Boolean);
  return terminalSessionIdAtPoint(panes, x, y);
}

function setTerminalPaneDragTarget(sessionId) {
  termEl.dock.classList.toggle('drag-target', !!sessionId);
  sessions.forEach((session, id) => {
    session.bodyEl.classList.toggle('drag-target-pane', id === sessionId);
  });
}

function startTreeDragWatch(entry, e) {
  cleanupTreeDrag(); // clear the old ghost before replacing its reference
  treeDragSuppressClick = false;
  if (e.button !== 0 || !developerTerminalVisible()) return;
  treeDrag = { entry, x: e.clientX, y: e.clientY, started: false, ghost: null };
  renewTreeDragCleanup();
}

// 兜底清理：无论拖拽如何结束（含离开窗口/失焦），都移除残留 ghost
function cleanupTreeDrag() {
  const interrupted = !!treeDrag;
  clearTimeout(treeDragCleanupTimer);
  treeDragCleanupTimer = null;
  treeDrag?.ghost?.remove();
  // Remove any previously orphaned node too, even if the active state is gone.
  document.querySelectorAll('.tree-drag-ghost').forEach(ghost => ghost.remove());
  treeDrag = null;
  // A focus/duplicate termination event after successful mouseup must not
  // re-enable the synthetic row click. A new mousedown clears it explicitly.
  if (interrupted) treeDragSuppressClick = false;
  if (treeDragUserSelect !== null) document.body.style.userSelect = treeDragUserSelect;
  treeDragUserSelect = null;
  setTerminalPaneDragTarget(null);
}

function setupTreeDrag() {
  document.addEventListener('mousemove', (e) => {
    if (!treeDrag) return;
    if (!developerTerminalVisible() || document.hidden || (e.buttons & 1) === 0) {
      cleanupTreeDrag();
      return;
    }
    renewTreeDragCleanup();
    if (!treeDrag.started) {
      if (Math.hypot(e.clientX - treeDrag.x, e.clientY - treeDrag.y) < 5) return; // 阈值，区分点击
      treeDrag.started = true;
      const g = document.createElement('div');
      g.className = 'tree-drag-ghost';
      g.textContent = treeDrag.entry.name;
      document.body.appendChild(g);
      treeDrag.ghost = g;
      treeDragUserSelect = document.body.style.userSelect;
      document.body.style.userSelect = 'none';
    }
    treeDrag.ghost.style.left = (e.clientX + 12) + 'px';
    treeDrag.ghost.style.top = (e.clientY + 14) + 'px';
    setTerminalPaneDragTarget(terminalSessionAtViewportPoint(e.clientX, e.clientY));
  });
  const finish = e => {
    if (!treeDrag) return;
    const d = treeDrag;
    const started = d.started;
    cleanupTreeDrag();
    if (started) {
      treeDragSuppressClick = true; // 抑制随后的 click（预览/展开）
      const targetSessionId = terminalSessionAtViewportPoint(e.clientX, e.clientY);
      if (targetSessionId) {
        activateSession(targetSessionId, false, () => insertPathToTerminal(d.entry.path, targetSessionId));
      }
    }
  };
  document.addEventListener('mouseup', finish, true);
  window.addEventListener('mouseup', finish, true);
  // 鼠标移出窗口 / 应用失焦时 mouseup 收不到，ghost 会卡住——兜底清理
  document.addEventListener('mouseleave', (e) => {
    if (treeDrag && (!e.relatedTarget && !e.toElement)) cleanupTreeDrag();
  });
  window.addEventListener('blur', cleanupTreeDrag);
  window.addEventListener('focus', cleanupTreeDrag);
  window.addEventListener('pagehide', cleanupTreeDrag);
  document.addEventListener('pointercancel', cleanupTreeDrag, true);
  document.addEventListener('contextmenu', cleanupTreeDrag, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') cleanupTreeDrag(); }, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cleanupTreeDrag(); });
}

// ===== 文件树右键菜单：插入路径 / 复制路径 / 移到废纸篓 =====
let treeCtx = null;
function parentDir(p) {
  const norm = p.replace(/[/\\]+$/, '');
  const idx = Math.max(norm.lastIndexOf('/'), norm.lastIndexOf('\\'));
  return idx > 0 ? norm.slice(0, idx) : norm;
}

function openTreeCtx(entry, row, e) {
  e.preventDefault();
  const wasOpen = el.treeCtxMenu.classList.contains('active');
  treeCtx = { entry, row };
  $('ctx-open-label').textContent = entry.isDir ? '打开文件夹' : '打开所在文件夹';
  $('ctx-run-script').style.display = isShellScriptEntry(entry) ? '' : 'none';
  const menu = el.treeCtxMenu;
  menu.classList.add('active');
  menu.style.left = Math.max(8, Math.min(e.clientX, window.innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(e.clientY, window.innerHeight - menu.offsetHeight - 8)) + 'px';
  if (!wasOpen) void workspaceController?.setFloatingUiOpen('tree-ctx-menu', true);
}
function closeTreeCtx() {
  const wasOpen = el.treeCtxMenu.classList.contains('active');
  el.treeCtxMenu.classList.remove('active');
  treeCtx = null;
  if (wasOpen) void workspaceController?.setFloatingUiOpen('tree-ctx-menu', false);
}

function focusActiveTerminal() {
  if (!activeSession) return;
  if (termEl.preview.classList.contains('active') && !closePreview()) return;
  const session = sessions.get(activeSession);
  if (!session) return;
  requestAnimationFrame(() => session.term.focus());
}

function setupWorkspaceMode() {
  if (workspaceController) return;
  workspaceController = installWorkspaceMode({
    dock: termEl.dock,
    terminalMain: termEl.main,
    initialAppVisible: true,
    onExpandedChange: expanded => {
      if (expanded) openDock();
    },
    onLayoutChange: () => {
      scheduleFitVisibleSessions();
    },
    onFocusTerminal: focusActiveTerminal,
    openExternal: url => invoke('open_url', { url }).catch(error => {
      msg('打开浏览器失败: ' + (error?.message || error), 'error');
    }),
    notify: msg,
    onModeChange: () => {
      ensureActiveTabVisible();
      // Workspace mode controls layout; the selected terminal theme remains
      // active in the Coding area in normal, relax and entertainment modes.
      characterTheme.setDockOpen(termEl.dock.classList.contains('active'));
      if (activeSession) requestAnimationFrame(() => sessions.get(activeSession)?.term.focus());
    },
  });
}

function openDock() {
  termEl.dock.classList.add('active', 'maximized');
  characterTheme.setDockOpen(true);
  workspaceController?.setDockOpen(true);
  setCenterView(sessions.size > 0 ? 'terminal' : 'projects');
  requestAnimationFrame(() => applySessionRailHeight());
  scheduleFitVisibleSessions();
}

function collapseDock() {
  terminalSwitcher.close();
  projectVideoPreview.pause();
  cleanupTreeDrag();
  closeThemeMenu();
  closeSnippetMenu();
  closeMemoryMenu();
  closeTerminalLayoutMenu();
  closeFontMenu();
  closeSessionHandoff(false);
  closeProjectCtxMenu();
  closeTermTabCtxMenu();
  closeProjectCliPicker();
  setCenterView('projects');
}

function updateFabBadge() {
  ensureActiveTabVisible();
  if (centerView === 'projects') renderProjectsHub();
  renderWorkspaceProjectTree();
}

// 终端标签上下文用量：claude 会话读自己项目的 transcript 估算当前上下文占比
let ctxPollTimer = null;
async function updateContextBadges() {
  for (const [id, s] of sessions) {
    const tool = (s.tool || '').trim().split(/\s+/)[0];
    const ctxEl = s.tabEl && s.tabEl.querySelector('.term-tab-ctx');
    if (!ctxEl) continue;
    if (tool !== 'claude' || !s.cwd) { ctxEl.style.display = 'none'; continue; }
    try {
      const c = await invoke('context_usage', { id, cwd: s.cwd, startedAt: s.startedAt || 0 });
      if (c && c.ok) {
        ctxEl.textContent = `${c.percent}%`;
        ctxEl.title = `上下文 ${c.percent}%（${c.tokens.toLocaleString()} / ${c.limit.toLocaleString()} tokens）`;
        ctxEl.className = 'term-tab-ctx' + (c.percent >= 90 ? ' danger' : c.percent >= 70 ? ' warn' : '');
        ctxEl.style.display = '';
      } else {
        ctxEl.style.display = 'none';
      }
    } catch (_) { ctxEl.style.display = 'none'; }
  }
  ensureActiveTabVisible();
}
function ensureCtxPoll() {
  if (ctxPollTimer) return;
  ctxPollTimer = setInterval(() => { updateContextBadges(); updateBranchBadges(); }, 20000);
}

// 终端标签 git 分支：显示每个会话工作目录的当前分支（有 git 才显示），随 checkout 在轮询/切换时刷新。
const TAB_BRANCH_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="6" cy="6" r="2.2"/><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="7.5" r="2.2"/><path d="M6 8.2v7.6M8.2 6.2c5.6.4 7.6 1.7 7.6 5.3"/></svg>';
async function updateBranchBadges() {
  for (const s of sessions.values()) {
    const el = s.tabEl && s.tabEl.querySelector('.term-tab-branch');
    if (!el) continue;
    if (!s.cwd) {
      el.style.display = 'none';
      continue;
    }
    try {
      const b = await invoke('git_branch', { path: s.cwd });
      if (b) {
        el.innerHTML = TAB_BRANCH_SVG + `<span>${esc(b)}</span>`;
        el.title = `git 分支：${b}`;
        el.style.display = '';
      } else {
        el.style.display = 'none';
      }
    } catch (_) {
      el.style.display = 'none';
    }
  }
  ensureActiveTabVisible();
}

function flushTerminalResize(id, session) {
  if (session.resizeTimer) {
    clearTimeout(session.resizeTimer);
    session.resizeTimer = null;
  }
  const pending = session.pendingResize;
  if (!pending || sessions.get(id) !== session) return;
  session.pendingResize = null;
  session.lastResizeKey = pending.key;
  session.lastResizeSentAt = Date.now();
  invoke('terminal_resize', { id, cols: pending.cols, rows: pending.rows }).catch(() => {
    if (sessions.get(id) === session && session.lastResizeKey === pending.key) {
      session.lastResizeKey = '';
    }
  });
}

function queueTerminalResize(id, session, forceResize = false) {
  const cols = session.term.cols;
  const rows = session.term.rows;
  const key = `${cols}x${rows}`;
  if (key === session.lastResizeKey && !session.pendingResize) return;
  session.pendingResize = { cols, rows, key };

  const elapsed = Date.now() - session.lastResizeSentAt;
  if (forceResize || elapsed >= TERMINAL_RESIZE_INTERVAL_MS) {
    flushTerminalResize(id, session);
  } else if (!session.resizeTimer) {
    session.resizeTimer = setTimeout(
      () => flushTerminalResize(id, session),
      TERMINAL_RESIZE_INTERVAL_MS - elapsed,
    );
  }
}

function scheduleFitVisibleSessions(forceResize = false) {
  terminalFitForceResize ||= forceResize;
  if (terminalFitFrame) return;
  const elapsed = Date.now() - terminalFitLastRunAt;
  if (!terminalFitForceResize && elapsed < TERMINAL_RESIZE_INTERVAL_MS) {
    terminalFitTimer ||= setTimeout(() => {
      terminalFitTimer = null;
      scheduleFitVisibleSessions();
    }, TERMINAL_RESIZE_INTERVAL_MS - elapsed);
    return;
  }
  if (terminalFitTimer) {
    clearTimeout(terminalFitTimer);
    terminalFitTimer = null;
  }
  terminalFitFrame = requestAnimationFrame(() => {
    const shouldForceResize = terminalFitForceResize;
    terminalFitFrame = 0;
    terminalFitLastRunAt = Date.now();
    terminalFitForceResize = false;
    visibleTerminalSessionIds(terminalPaneAssignments).forEach(id => {
      fitSession(id, { forceResize: shouldForceResize });
    });
    positionFilePreview();
  });
}

function updateTerminalPaneStatus(session) {
  if (!session) return;
  session.bodyEl.classList.toggle('attention', !!session.attention);
  session.bodyEl.classList.toggle('failed', session.status === 'failed');
  session.bodyEl.classList.toggle('exited', session.status === 'exited');
  if (!session.paneStatusEl) return;
  let label = '运行中';
  if (session.status === 'failed') label = '启动失败';
  else if (session.status === 'exited') label = '已结束';
  else if (session.attention) label = '等待处理';
  session.paneStatusEl.title = label;
  session.paneStatusEl.setAttribute('aria-label', label);
}

function currentTerminalPaneArrangement() {
  return terminalPaneArrangement(
    terminalPaneLayout,
    visibleTerminalSessionIds(terminalPaneAssignments).length,
  );
}

function renderTerminalPaneLayout() {
  const sessionIds = [...sessions.keys()];
  terminalPaneLayout = normalizeTerminalPaneLayout(terminalPaneLayout);
  terminalPaneAssignments = reconcileTerminalPanes({
    assignments: terminalPaneAssignments,
    sessionIds,
    activeSessionId: activeSession,
    layout: terminalPaneLayout,
    fill: false,
  });
  const visibleIds = visibleTerminalSessionIds(terminalPaneAssignments);
  const arrangement = terminalPaneArrangement(terminalPaneLayout, visibleIds.length);
  termEl.bodies.dataset.layout = terminalPaneLayout;
  termEl.bodies.dataset.arrangement = arrangement;
  termEl.bodies.querySelectorAll('.term-pane-empty').forEach(node => node.remove());

  sessions.forEach((session, id) => {
    const visualIndex = visibleIds.indexOf(id);
    const visible = visualIndex >= 0;
    session.bodyEl.classList.toggle('pane-visible', visible);
    session.bodyEl.classList.toggle('active', id === activeSession && visible);
    session.tabEl.classList.toggle('active', id === activeSession);
    session.tabEl.classList.toggle('pane-visible', visible);
    session.bodyEl.style.order = visible ? String(visualIndex) : '';
    if (visible) session.bodyEl.dataset.paneSlot = String(visualIndex);
    else delete session.bodyEl.dataset.paneSlot;
    session.paneIndexEl.textContent = visible ? String(visualIndex + 1) : '';
    session.tabPaneEl.textContent = visible ? String(visualIndex + 1) : '';
    session.tabPaneEl.title = visible ? `当前显示在窗格 ${visualIndex + 1}` : '';
    updateTerminalPaneStatus(session);
  });
  syncOrchestraChrome();

  const label = TERMINAL_LAYOUT_LABELS[terminalPaneLayout];
  termEl.layoutBtn.classList.toggle('active', terminalPaneLayout !== 'single');
  termEl.layoutBtn.title = `终端布局：${label}`;
  termEl.layoutBtn.setAttribute('aria-label', `终端布局：${label}`);
  termEl.layoutMenu.querySelectorAll('[data-layout]').forEach(option => {
    const selected = option.dataset.layout === terminalPaneLayout;
    option.classList.toggle('active', selected);
    option.setAttribute('aria-checked', selected ? 'true' : 'false');
  });
  ensureActiveTabVisible();
  syncVisibleSessionWebgl();
  scheduleFitVisibleSessions();
}

function setTerminalPaneLayout(layout, force = false) {
  const nextLayout = normalizeTerminalPaneLayout(layout);
  if (!force && fileEditorSaving) {
    msg('文件正在保存，请稍候', 'info');
    return;
  }
  if (!force && isFileEditorDirty()) {
    showConfirm({
      title: '放弃未保存修改？',
      message: `对 ${previewTextState.name} 的修改尚未保存，切换分屏布局会丢失这些修改。`,
      confirmText: '放弃并切换',
      danger: true,
      onConfirm: () => setTerminalPaneLayout(nextLayout, true),
    });
    return;
  }
  if (termEl.preview.classList.contains('active')) closePreview(true);
  terminalPaneLayout = nextLayout;
  terminalPaneAssignments = reconcileTerminalPanes({
    assignments: terminalPaneAssignments,
    sessionIds: [...sessions.keys()],
    activeSessionId: activeSession,
    layout: terminalPaneLayout,
    fill: true,
  });
  if (!activeSession || !terminalPaneAssignments.includes(activeSession)) {
    activeSession = visibleTerminalSessionIds(terminalPaneAssignments)[0] || null;
  }
  const active = activeSession ? sessions.get(activeSession) : null;
  if (active && active.cwd !== treeRoot) renderTree(active.cwd);
  closeTerminalLayoutMenu();
  renderTerminalPaneLayout();
  syncSessionHandoffButton();
  if (active) active.term.focus();
}

function fitSession(id, { forceResize = false } = {}) {
  const s = sessions.get(id);
  if (!s) return;
  try {
    s.fit.fit();
    s.scrollbarSync?.sync();
    queueTerminalResize(id, s, forceResize);
  } catch (e) {}
}

function activateSession(id, force = false, onActivated = null) {
  const s = sessions.get(id);
  if (!s || sessionCloseCoordinator.isClosing(id)) return false;
  if (!force && fileEditorSaving) {
    msg('文件正在保存，请稍候', 'info');
    return false;
  }
  if (!force && isFileEditorDirty()) {
    showConfirm({
      title: '放弃未保存修改？',
      message: `对 ${previewTextState.name} 的修改尚未保存，返回终端会丢失这些修改。`,
      confirmText: '放弃并切换',
      danger: true,
      onConfirm: () => activateSession(id, true, onActivated),
    });
    return false;
  }
  const rootChanged = s.cwd !== treeRoot;
  const selected = selectTerminalPaneSession({
    assignments: terminalPaneAssignments,
    activeSessionId: activeSession,
    layout: terminalPaneLayout,
  }, id);
  terminalPaneAssignments = selected.assignments;
  activeSession = selected.activeSessionId;
  s.tabLastUsed = ++tabUseSequence;
  terminalOutputBatcher.flush(id);
  if (termEl.findBar && !termEl.findBar.hidden) {
    findCurrentIndex = -1;
    requestAnimationFrame(() => runTerminalFind(0));
  }
  closePreview(true);
  if (centerView !== 'terminal') setCenterView('terminal');
  if (rootChanged) renderTree(s.cwd);
  else refreshSessionRailView();
  renderTerminalPaneLayout();
  syncSessionHandoffButton();
  renderWorkspaceProjectTree();
  requestAnimationFrame(() => {
    fitSession(id);
    s.scrollbarSync?.sync();
    if (id === activeSession && $('terminal-switcher-panel').hidden) s.term.focus();
  });
  clearAttention(id);
  characterTheme.setState(s.status === 'exited' ? 'rest' : 'idle');
  updateBranchBadges(); // 切到该标签时刷新分支（catch 终端里的 git checkout）
  if (typeof onActivated === 'function') onActivated();
  return true;
}

function removeSessionFromPane(id, force = false) {
  const session = sessions.get(id);
  if (!session || sessionCloseCoordinator.isClosing(id) || !terminalPaneAssignments.includes(id)) return;
  if (!force && activeSession === id && fileEditorSaving) {
    msg('文件正在保存，请稍候', 'info');
    return;
  }
  if (!force && activeSession === id && isFileEditorDirty()) {
    showConfirm({
      title: '移出分屏？',
      message: `对 ${previewTextState.name} 的修改尚未保存，移出「${session.name}」会关闭文件预览，但终端会话仍在后台运行。`,
      confirmText: '放弃修改并移出',
      danger: true,
      onConfirm: () => removeSessionFromPane(id, true),
    });
    return;
  }
  if (activeSession === id) closePreview(true);
  const removed = removeTerminalPaneSession({
    assignments: terminalPaneAssignments,
    activeSessionId: activeSession,
    layout: terminalPaneLayout,
  }, id);
  terminalPaneAssignments = removed.assignments;
  if (activeSession === id) {
    activeSession = removed.activeSessionId;
    const next = activeSession ? sessions.get(activeSession) : null;
    if (next) renderTree(next.cwd);
    else {
      treeRoot = null;
      treeRenderRevision += 1;
      termEl.treeRootName.textContent = '文件树';
      termEl.treeRootName.title = '';
      termEl.treeBody.innerHTML = '<div class="tree-empty">选择上方标签以显示会话</div>';
      void syncSessionRail('');
    }
  }
  renderTerminalPaneLayout();
  syncSessionHandoffButton();
  if (activeSession) requestAnimationFrame(() => sessions.get(activeSession)?.term.focus());
  msg(`「${session.name}」已移出分屏，会话仍在后台运行`, 'info');
}

// 关闭终端前确认（提醒先让 AI 更新记忆）
function confirmCloseSession(id) {
  const s = sessions.get(id);
  if (!s || sessionCloseCoordinator.isClosing(id)) return;
  if (activeSession === id && fileEditorSaving) {
    msg('文件正在保存，请稍候再关闭终端', 'info');
    return;
  }
  const running = s.status !== 'exited';
  const toolLabel = cliDisplayLabel(s.tool);
  const aiHint = toolLabel
    ? `\n如需保留项目进度，可先让 ${toolLabel}「更新记忆」再关闭。`
    : '';
  showConfirm({
    title: '关闭终端',
    message: `确定关闭「${s.name}」吗？${running ? '\n关闭后该会话立即结束。' : ''}${activeSession === id && isFileEditorDirty() ? '\n当前文件中未保存的修改也会丢失。' : ''}${aiHint}`,
    confirmText: '关闭',
    danger: true,
    onConfirm: () => closeSession(id),
  });
}

function confirmCloseSessions(ids, { title = '批量关闭终端', scopeLabel = '' } = {}) {
  const targets = [...new Set((Array.isArray(ids) ? ids : []).filter(id => sessions.has(id) && !sessionCloseCoordinator.isClosing(id)))];
  if (!targets.length) return;
  if (targets.length === 1) {
    confirmCloseSession(targets[0]);
    return;
  }
  if (activeSession && targets.includes(activeSession) && fileEditorSaving) {
    msg('文件正在保存，请稍候再关闭终端', 'info');
    return;
  }
  const hasRunning = targets.some(id => sessions.get(id)?.status !== 'exited');
  const hasDirtyFile = Boolean(activeSession && targets.includes(activeSession) && isFileEditorDirty());
  const hasAiTool = targets.some(id => Boolean(cliDisplayLabel(sessions.get(id)?.tool)));
  const targetText = scopeLabel || `${targets.length} 个终端`;
  showConfirm({
    title,
    message: `确定关闭${targetText}吗？${hasRunning ? '\n关闭后这些进行中的会话会立即结束。' : ''}${hasDirtyFile ? '\n当前文件中未保存的修改也会丢失。' : ''}${hasAiTool ? '\n如需保留项目进度，可先让对应 CLI「更新记忆」再关闭。' : ''}`,
    confirmText: `关闭 ${targets.length} 个`,
    danger: true,
    onConfirm: async () => {
      for (const sid of targets) {
        if (sessions.has(sid)) await closeSession(sid);
      }
    },
  });
}

function setSessionClosingState(session, closing) {
  session.tabEl.classList.toggle('closing', closing);
  session.bodyEl.classList.toggle('closing', closing);
  session.tabEl.setAttribute('aria-busy', closing ? 'true' : 'false');
  const tabClose = session.tabEl.querySelector('.term-tab-close');
  if (tabClose) tabClose.setAttribute('aria-disabled', closing ? 'true' : 'false');
  const paneClose = session.paneHeadEl?.querySelector('.term-pane-close');
  if (paneClose) paneClose.disabled = closing;
}

function finalizeSessionClose(id) {
  const session = sessions.get(id);
  if (!session) return;
  terminalOutputBatcher.drop(id);
  pinnedSessionIds.delete(id);
  closedTabs = pushClosedTab(closedTabs, {
    cwd: session.cwd,
    name: session.name,
    autoCmd: session.tool,
  });
  const historyCwd = invalidateTerminalProjectSessionHistory(session);
  if (activeSession === id) closePreview(true);
  if (session.resizeTimer) clearTimeout(session.resizeTimer);
  session.scrollbarSync?.dispose();
  detachSessionWebgl(session);
  try { session.term.dispose(); } catch (_) {}
  session.tabEl.remove();
  session.bodyEl.remove();
  session.inputBuffer?.markFailed();
  sessions.delete(id);
  forgetPendingSessionRestore(session);

  const nextState = closeTerminalPaneSession({
    assignments: terminalPaneAssignments,
    activeSessionId: activeSession,
    layout: terminalPaneLayout,
    remainingSessionIds: [...sessions.keys()],
  }, id);
  terminalPaneAssignments = nextState.assignments;
  activeSession = nextState.activeSessionId;

  if (activeSession) {
    const next = sessions.get(activeSession);
    if (next && next.cwd !== treeRoot) renderTree(next.cwd);
    else refreshSessionRailView();
    renderTerminalPaneLayout();
    requestAnimationFrame(() => next?.term.focus());
  } else if (!sessions.size) {
    renderTerminalPaneLayout();
    void syncSessionRail('');
    collapseDock();
  } else {
    renderTerminalPaneLayout();
    refreshSessionRailView();
  }
  syncSessionHandoffButton();
  ensureActiveTabVisible();
  updateFabBadge();
  persistSessionLayout();
  if (historyCwd) reloadVisibleProjectSessionHistory(historyCwd);
  refreshExpandedHistoryCards();
  detachOrchestraSession(id, session);
}

async function closeSession(id) {
  cleanupTreeDrag();
  const session = sessions.get(id);
  if (!session || sessionCloseCoordinator.isClosing(id)) return false;
  setSessionClosingState(session, true);
  const closed = await sessionCloseCoordinator.close(id);
  if (!closed && sessions.get(id) === session) setSessionClosingState(session, false);
  return closed;
}

async function createSession({ cwd = '', name = '', autoCmd = '', restoreEntry = null, initialPrompt = '', onStartupTask = null }) {
  await bindTermEvents();
  const id = `term-${Date.now()}-${++termSeq}`;
  const label = name || `终端 ${termSeq}`;

  const bodyEl = document.createElement('div');
  bodyEl.className = 'term-body';
  bodyEl.dataset.id = id;
  const toolName = (autoCmd || '').trim().split(/\s+/)[0] || '';
  // 以绕过权限启动的标签要在界面上看得出来：徽标转 danger 配色并带 title。
  // 识别 cmd 的 --yolo 与 agy/claude 的 --dangerously-skip-permissions，title 写实际命中的参数。
  const fullAccessFlag = (autoCmd || '').match(/(?:^|\s)(--yolo|--dangerously-skip-permissions)(?=\s|$)/)?.[1] || '';
  const fullAccess = Boolean(fullAccessFlag);
  const paneHeadEl = document.createElement('div');
  paneHeadEl.className = 'term-pane-head';
  paneHeadEl.innerHTML =
    '<span class="term-pane-index"></span>' +
    '<span class="term-pane-status" role="status" aria-label="运行中"></span>' +
    `<span class="term-pane-name" title="${escAttr(label)}">${esc(label)}</span>` +
    '<span class="term-pane-spacer"></span>' +
    '<button class="term-pane-restart" type="button" title="重启会话">↻ 重启</button>' +
    '<button class="term-pane-close" type="button" title="移出分屏（会话继续运行）" aria-label="移出分屏">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3.5" y="5.5" width="11" height="13" rx="1.2"/><path d="M14 12h6.5M17.5 9l3 3-3 3"/></svg>' +
    '</button>';
  const terminalHostEl = document.createElement('div');
  terminalHostEl.className = 'term-pane-terminal';
  bodyEl.append(paneHeadEl, terminalHostEl);
  termEl.bodies.appendChild(bodyEl);

  const tabEl = document.createElement('div');
  tabEl.className = 'term-tab';
  tabEl.dataset.id = id;
  // 徽标只显示工具名（命令首词），不显示参数——否则恢复命令会整条塞进徽标
  const toolBadge = toolName
    ? `<span class="term-tab-tool tool-${escAttr(toolName)}${fullAccess ? ' is-full-access' : ''}"${fullAccess ? ` title="以完全访问启动（${escAttr(fullAccessFlag)}）：不再逐条确认"` : ''}>${esc(toolName)}</span>`
    : '';
  tabEl.innerHTML =
    `<span class="term-tab-dot"></span>` +
    `<span class="term-tab-pin" title="已置顶"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M14.5 4.5l5 5-2 2-2.5-.5-4.5 4.5.5 2.5-2 2-3.5-3.5L3 19l2.5-2.5L2 13l2-2 2.5.5 4.5-4.5-.5-2.5z"/></svg></span>` +
    `<span class="term-tab-pane"></span>` +
    `<span class="term-tab-name" title="${escAttr(label)}">${esc(label)}</span>` +
    toolBadge +
    `<span class="term-tab-branch" style="display:none;"></span>` +
    `<span class="term-tab-ctx" style="display:none;" title="上下文用量"></span>` +
    `<span class="term-tab-close" title="关闭"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 18L18 6M6 6l12 12"/></svg></span>`;
  termEl.tabs.appendChild(tabEl);
  tabEl.onclick = (ev) => {
    if (ev.target.closest('.term-tab-close')) { confirmCloseSession(id); return; }
    if (ev.metaKey || ev.altKey || ev.ctrlKey) { openSessionInSplitPane(id); return; }
    activateSession(id);
  };
  tabEl.onmousedown = (ev) => {
    if (ev.button === 1) ev.preventDefault();
  };
  tabEl.onauxclick = (ev) => {
    if (ev.button !== 1) return;
    ev.preventDefault();
    ev.stopPropagation();
    confirmCloseSession(id);
  };
  tabEl.oncontextmenu = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    openTermTabCtxMenu(id, ev.clientX, ev.clientY);
  };
  bodyEl.addEventListener('mousedown', (event) => {
    if (event.target.closest('.term-pane-close, .term-pane-restart') || activeSession === id) return;
    activateSession(id);
  });
  paneHeadEl.querySelector('.term-pane-restart').onclick = (event) => {
    event.stopPropagation();
    void restartSession(id);
  };
  paneHeadEl.querySelector('.term-pane-close').onclick = (event) => {
    event.stopPropagation();
    removeSessionFromPane(id);
  };

  const term = new window.Terminal({
    fontSize: currentFontSize,
    fontFamily: '"JetBrains Mono", Menlo, Monaco, "Courier New", monospace',
    cursorBlink: (currentThemeDef || TERM_THEMES.classic).cursorBlink !== false,
    scrollback: 5000,
    // CLI 开启鼠标上报时仍让普通拖动选中文字；Option/Alt 才传递点击和拖动，滚轮不受影响。
    mouseEventsRequireAlt: true,
    // 仅图片主题开启透明画布透出壁纸；纯色主题关闭透明合成，降低 WKWebView WebGL 图集异常。
    allowTransparency: shouldUseTransparentTerminal(currentThemeDef || TERM_THEMES.classic),
    theme: (currentThemeDef || TERM_THEMES.classic).theme,
    // 默认 4.5：会为对比度再生成一批变体字形，配上彩色中文把 WebGL 纹理图集塞爆
    // → 字形错位/残影。设 1 关掉对比度调整，大幅降低图集条目数（修中文花屏的关键）。
    minimumContrastRatio: 1,
  });
  const fit = new window.FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(terminalHostEl);
  const scrollbarSync = installTerminalScrollbarSync(term);
  // WebGL 渲染器：默认 DOM 渲染器在触控板滚动时选区会糊成一大块（ghosting），
  // 改用 GPU 渲染正确重绘选区/滚动；挂载与上下文丢失恢复见 attachSessionWebgl。
  // 图片主题的 xterm 必须走 DOM 渲染——xterm WebGL 画布是像素级不透明，背景透不上来。
  const inputBuffer = createTerminalInputBuffer({
    send: data => invoke('terminal_write', { id, data }),
    onError: error => appLog('warn', `终端输入写入失败（${id}）：${error}`),
    onOverflow: () => term.write('\r\n\x1b[33m启动期间输入过多，仅保留前 1MB\x1b[0m\r\n'),
  });
  let resolveReady = null;
  const readyPromise = new Promise(resolve => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    resolveReady = done;
    setTimeout(done, 400);
  });
  const session = {
    id,
    term, fit, scrollbarSync, tabEl, bodyEl, webgl: null, webglReattachTimer: null, contextLosses: 0, name: label, status: 'running', cwd, tool: autoCmd,
    inputBuffer, lastInputAccepted: false, fullAccess,
    readyPromise, resolveReady,
    paneHeadEl,
    paneIndexEl: paneHeadEl.querySelector('.term-pane-index'),
    paneStatusEl: paneHeadEl.querySelector('.term-pane-status'),
    tabPaneEl: tabEl.querySelector('.term-tab-pane'),
    terminalHostEl,
    lastResizeKey: '', lastResizeSentAt: 0, pendingResize: null, resizeTimer: null,
    startedAt: Date.now(), restorable: false, restoreEntry,
  };
  sessions.set(id, session);
  term.onData(data => { session.lastInputAccepted = inputBuffer.write(data, { atomic: session.pastingInput === true }); });
  term.onRender(renderRange => scheduleImageCellBackgroundSync(session, renderRange));
  // 智能终端链接（⌘/Ctrl + 点击打开 URL 或直接预览并定位到 file:line）
  if (typeof term.registerLinkProvider === 'function') {
    term.registerLinkProvider({
      provideLinks(bufferLineNumber, callback) {
        const line = term.buffer?.active?.getLine(bufferLineNumber - 1);
        const text = line ? line.translateToString(true) : '';
        const parsed = parseTerminalLineLinks(text);
        if (!parsed.length) { callback(undefined); return; }
        callback(parsed.map(link => ({
          range: {
            start: { x: link.start, y: bufferLineNumber },
            end: { x: link.end, y: bufferLineNumber },
          },
          text: link.raw,
          decorations: { pointerCursor: true, underline: true },
          activate(event) {
            if (!(event?.metaKey || event?.ctrlKey)) return;
            if (link.kind === 'url') {
              invoke('open_url', { url: link.href }).catch(() => {});
            } else {
              const target = resolveTerminalLinkPath(session.cwd, link.path);
              if (target) void openPreviewAtLine(target, link.line);
            }
          },
        })));
      },
    });
  }
  // 剪贴板截图粘贴（⌘V）：仅在剪贴板有图片且无纯文本时，落盘 ~/.roster/clipboard/ 并插入路径
  terminalHostEl.addEventListener('paste', event => {
    const dt = event.clipboardData;
    if (!dt || dt.getData('text/plain')) return;
    const imgItem = [...(dt.items || [])].find(it => /^image\/(png|jpe?g|webp)$/i.test(it.type));
    if (!imgItem) return;
    const file = imgItem.getAsFile();
    if (!file) return;
    event.preventDefault();
    event.stopPropagation();
    const ext = imgItem.type.split('/')[1].replace('jpeg', 'jpg');
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      const idx = dataUrl.indexOf(',');
      if (idx < 0) return;
      try {
        const savedPath = await invoke('save_clipboard_image', { base64Data: dataUrl.slice(idx + 1), ext });
        insertPathToTerminal(savedPath, id);
      } catch (err) {
        msg('粘贴图片失败：' + (err?.message || err), 'error');
      }
    };
    reader.readAsDataURL(file);
  }, true);

  openDock();
  activateSession(id);
  requestAnimationFrame(() => fitSession(id));
  updateFabBadge();
  ensureCtxPoll();
  updateBranchBadges(); // 立即显示该会话的分支徽标
  // claude 会话起来后稍等再首刷一次上下文徽标（等它写出 transcript）
  if ((autoCmd || '').trim().split(/\s+/)[0] === 'claude') {
    setTimeout(updateContextBadges, 6000);
  }
  const handleStartupFailure = e => {
    appLog('warn', `终端启动失败（${id}）：${String(e?.message || e).slice(0, 200)}`);
    inputBuffer.markFailed();
    session.status = 'failed';
    session.restorable = false;
    // A failed startup can still own a PTY; never leave it running behind the
    // failed tab while retaining the original layout for a later retry.
    void invoke('terminal_close', { id }).catch(() => {});
    if (sessions.get(id) !== session) return false; // user already closed/disposed it
    tabEl.classList.add('failed');
    ensureActiveTabVisible();
    updateTerminalPaneStatus(session);
    characterTheme.handleTerminalEvent('failure');
    persistSessionLayout();
    term.write(`\r\n\x1b[31m启动失败: ${e}\x1b[0m\r\n`);
    return false;
  };

  try {
    // tool 只传工具名（命令首词，如 claude），不传整条命令——手机端用作标签/图标
    const tool = normalizeCliToolName(autoCmd);
    await invoke('terminal_create', {
      id, cwd, cols: term.cols || 80, rows: term.rows || 24, name: label, tool,
      // Native argv owned by the backend, not a command to type into a shell.
      ...(initialPrompt ? { initialPrompt } : {}),
    });
    characterTheme.setState('idle');
    fitSession(id);
    const memoryProject = projects.find(p => String(p.localPath || '').replace(/[\\/]+$/, '') === String(cwd || '').replace(/[\\/]+$/, ''));
    if (memoryProject) {
      // 记忆状态/挂载失败只少一张提示，不能连带把已经建好的终端标成"启动失败"。
      try {
        const shared = await invoke('shared_memory_state', { projectId: memoryProject.id });
        if (shared.enabled) {
          const memory = await mountProjectMemory(cwd, session);
          writeMemoryBanner(term, memory);
        }
      } catch (error) {
        appLog('warn', `终端记忆信息读取失败：${error?.message || error}`);
      }
    }
    let proxyHook = '';
    if (!initialPrompt) {
      try {
        const hook = await invoke('get_proxy_shell_hook');
        proxyHook = String(hook?.command || '').trim();
      } catch (_) {}
    }
    const runStartup = async () => {
      if (!initialPrompt && (autoCmd || proxyHook)) {
        await (session.readyPromise || new Promise(resolve => setTimeout(resolve, 400)));
      }
      const startup = initialPrompt ? '' : (proxyHook ? `${proxyHook}\r` : '') + (autoCmd ? `${autoCmd}\r` : '');
      if (sessions.get(id) !== session || session.status === 'exited') throw new Error('终端在启动期间已关闭');
      if (!await inputBuffer.markReady(startup)) throw new Error('启动命令发送失败');
      session.restorable = session.status !== 'exited' && sessions.get(id) === session;
      persistSessionLayout();
      return session.restorable;
    };
    if (typeof onStartupTask === 'function') {
      // 批量恢复时按序先建 PTY 与标签，再把 400ms 等待与发命令交回上层并发结算。
      onStartupTask(runStartup().catch(handleStartupFailure));
    } else {
      await runStartup();
    }
  } catch (e) {
    handleStartupFailure(e);
  }

  refreshExpandedHistoryCards();
  syncSessionHandoffButton();
  return id;
}

function setupTerminalPaneSplitters() {
  let drag = null;

  const onMove = (event) => {
    if (!drag) return;
    const rect = termEl.bodies.getBoundingClientRect();
    const raw = drag.axis === 'vertical'
      ? ((event.clientX - rect.left) / Math.max(1, rect.width)) * 100
      : ((event.clientY - rect.top) / Math.max(1, rect.height)) * 100;
    const percent = Math.max(20, Math.min(80, raw));
    const property = drag.axis === 'vertical' ? '--terminal-split-column' : '--terminal-split-row';
    termEl.bodies.style.setProperty(property, `${percent}%`);
    scheduleFitVisibleSessions();
  };

  const onUp = () => {
    if (!drag) return;
    drag.splitter.classList.remove('is-dragging');
    drag = null;
    termEl.bodies.classList.remove('is-pane-resizing');
    termEl.dock.classList.remove('is-pane-resizing');
    document.body.style.userSelect = '';
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    window.removeEventListener('blur', onUp);
    scheduleFitVisibleSessions(true);
  };

  const start = (axis, splitter, event) => {
    const arrangement = currentTerminalPaneArrangement();
    const allowed = axis === 'vertical'
      ? arrangement === 'columns' || arrangement === 'main' || arrangement === 'grid'
      : arrangement === 'rows' || arrangement === 'main' || arrangement === 'grid';
    if (!allowed) return;
    event.preventDefault();
    drag = { axis, splitter };
    splitter.classList.add('is-dragging');
    termEl.bodies.classList.add('is-pane-resizing');
    termEl.dock.classList.add('is-pane-resizing');
    document.body.style.userSelect = 'none';
    themePointer.hide();
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp, { once: true });
  };

  termEl.paneSplitterVertical.addEventListener('mousedown', event => {
    start('vertical', termEl.paneSplitterVertical, event);
  });
  termEl.paneSplitterHorizontal.addEventListener('mousedown', event => {
    start('horizontal', termEl.paneSplitterHorizontal, event);
  });
}

init();
