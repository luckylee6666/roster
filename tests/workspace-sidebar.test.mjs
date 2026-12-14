import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  EXPANDED_GROUPS_KEY,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_OPEN_KEY,
  clampSidebarWidth,
  defaultCliForProject,
  filterProjectsForHub,
  groupProjectsForSidebar,
  readExpandedGroups,
  readSidebarOpen,
  sidebarGitSummary,
  writeExpandedGroups,
  writeSidebarOpen,
} from '../src/workspace-sidebar.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
  };
}

test('侧栏分组默认全部折叠，未分组放最后，搜索时自动展开命中分组', () => {
  const projects = [
    { id: '1', name: '直播大屏', localPath: '/git/siyu/live-screen', group: 'siyu' },
    { id: '2', name: '好验收', localPath: '/git/siyu/haoyanshou', group: 'siyu' },
    { id: '3', name: 'Roster', localPath: '/git/self/roster', group: 'self' },
    { id: '4', name: '临时实验', localPath: '/tmp/exp', group: '' },
  ];

  const initial = groupProjectsForSidebar(projects, { expandedGroups: new Set() });
  assert.deepEqual(initial.map(g => g.name), ['self', 'siyu', '未分组']);
  assert.ok(initial.every(g => g.collapsed === true), '默认全部折叠避免 30+ 项目刷满窄栏');

  const withExpanded = groupProjectsForSidebar(projects, { expandedGroups: new Set(['siyu']) });
  assert.equal(withExpanded[1].collapsed, false);
  assert.equal(withExpanded[0].collapsed, true);

  const searched = groupProjectsForSidebar(projects, { query: 'live', expandedGroups: new Set() });
  assert.equal(searched.length, 1);
  assert.equal(searched[0].name, 'siyu');
  assert.equal(searched[0].collapsed, false, '带搜索词时自动展开命中分组');
  assert.deepEqual(searched[0].projects.map(p => p.id), ['1']);
});

test('项目总览按分组与关键词过滤，并按最近活动排序', () => {
  const projects = [
    { id: 'a', name: 'A', localPath: '/git/a', group: 'siyu' },
    { id: 'b', name: 'B', localPath: '/git/b', group: 'self' },
    { id: 'c', name: 'C', localPath: '/git/c', group: 'siyu' },
  ];
  const activity = { a: { cli: 'claude', at: 100 }, c: { cli: 'opencode', at: 300 } };
  assert.deepEqual(
    filterProjectsForHub(projects, { group: 'all', activityMap: activity }).map(p => p.id),
    ['c', 'a', 'b'],
  );
  assert.deepEqual(
    filterProjectsForHub(projects, { group: 'siyu', activityMap: activity }).map(p => p.id),
    ['c', 'a'],
  );
  assert.equal(defaultCliForProject('c', activity, ['claude', 'opencode']), 'opencode');
  assert.equal(defaultCliForProject('b', activity, ['claude', 'opencode']), 'claude');
  assert.equal(defaultCliForProject('c', activity, ['codex']), 'codex');
});

test('侧栏宽度与折展状态安全读写并夹取边界', () => {
  assert.equal(clampSidebarWidth('abc'), SIDEBAR_DEFAULT_WIDTH);
  assert.equal(clampSidebarWidth(100), SIDEBAR_MIN_WIDTH);
  assert.equal(clampSidebarWidth(999), SIDEBAR_MAX_WIDTH);
  assert.equal(clampSidebarWidth('260'), 260);

  const storage = memoryStorage();
  assert.equal(readSidebarOpen(storage), true);
  writeSidebarOpen(storage, false);
  assert.equal(storage.getItem(SIDEBAR_OPEN_KEY), '0');
  assert.equal(readSidebarOpen(storage), false);

  writeExpandedGroups(storage, new Set(['self', 'dc']));
  assert.deepEqual([...readExpandedGroups(storage)], ['self', 'dc']);
  assert.deepEqual([...readExpandedGroups(memoryStorage({ [EXPANDED_GROUPS_KEY]: '{bad' }))], []);
});

test('Git 摘要兼容后端 changed+untracked 数值与布尔 dirty', () => {
  assert.equal(sidebarGitSummary(null).kind, 'none');
  assert.equal(sidebarGitSummary({ isRepo: false }).kind, 'none');
  const fromRust = sidebarGitSummary({ isRepo: true, branch: 'develop', changed: 4, untracked: 2, dirty: true, ahead: 1, behind: 0 });
  assert.equal(fromRust.kind, 'dirty');
  assert.equal(fromRust.dirty, 6);
  assert.match(fromRust.title, /6 处未提交改动/);
  const clean = sidebarGitSummary({ isRepo: true, branch: 'master', changed: 0, untracked: 0, dirty: false });
  assert.equal(clean.kind, 'clean');
  assert.equal(clean.dirty, 0);
});

test('深色项目总览视图、单行分体 CLI 按钮与顶栏项目标签已完整接入', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(html, /id="terminal-projects-tab"/);
  assert.match(html, /id="projects-hub"/);
  assert.match(html, /id="project-cli-picker"/);
  assert.match(html, /id="project-context-menu"/);
  assert.match(html, /id="project-ctx-cli-bar"/);
  assert.match(html, /id="term-tab-context-menu"/);
  assert.match(main, /function setCenterView\(/);
  assert.match(main, /function renderProjectsHub\(/);
  assert.match(main, /function openProjectCliPicker\(/);
  assert.match(main, /function openTermTabCtxMenu\(/);
  assert.match(main, /function splitProjectSessions\(/);
  assert.match(main, /function openSessionInSplitPane\(/);
  assert.match(main, /function jumpToNextAttentionSession\(/);
  assert.match(main, /function confirmCloseSessions\(/);
  assert.match(main, /e\.key === 'k' \|\| e\.key === 'K'/);
});
