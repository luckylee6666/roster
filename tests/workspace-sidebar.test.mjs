import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  COLLAPSED_GROUPS_KEY,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_OPEN_KEY,
  clampSidebarWidth,
  groupProjectsForSidebar,
  readCollapsedGroups,
  readSidebarOpen,
  recentProjectsForEmptyStage,
  sidebarGitSummary,
  writeCollapsedGroups,
  writeSidebarOpen,
} from '../src/workspace-sidebar.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
  };
}

test('侧栏分组排序把未分组放最后，搜索时自动展开命中分组', () => {
  const projects = [
    { id: '1', name: '直播大屏', localPath: '/git/siyu/live-screen', group: 'siyu' },
    { id: '2', name: '好验收', localPath: '/git/siyu/haoyanshou', group: 'siyu' },
    { id: '3', name: 'Roster', localPath: '/git/self/roster', group: 'self' },
    { id: '4', name: '临时实验', localPath: '/tmp/exp', group: '' },
  ];
  const collapsed = new Set(['siyu']);

  const all = groupProjectsForSidebar(projects, { collapsedGroups: collapsed });
  assert.deepEqual(all.map(g => g.name), ['self', 'siyu', '未分组']);
  assert.equal(all[1].collapsed, true);
  assert.equal(all[1].count, 2);

  const searched = groupProjectsForSidebar(projects, { query: 'live', collapsedGroups: collapsed });
  assert.equal(searched.length, 1);
  assert.equal(searched[0].name, 'siyu');
  assert.equal(searched[0].collapsed, false, '带搜索词时应自动展开命中分组');
  assert.deepEqual(searched[0].projects.map(p => p.id), ['1']);
});

test('无终端空状态按最近活动倒序取前 N 个项目', () => {
  const projects = [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
    { id: 'c', name: 'C' },
    { id: 'd', name: 'D' },
    { id: 'e', name: 'E' },
  ];
  const recent = recentProjectsForEmptyStage(projects, { c: { at: 300 }, e: { at: 500 }, a: { at: 100 } }, 4);
  assert.deepEqual(recent.map(p => p.id), ['e', 'c', 'a', 'b']);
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

  writeCollapsedGroups(storage, new Set(['self', 'dc']));
  assert.deepEqual([...readCollapsedGroups(storage)], ['self', 'dc']);
  assert.deepEqual([...readCollapsedGroups(memoryStorage({ [COLLAPSED_GROUPS_KEY]: '{bad' }))], []);
});

test('Git 极简摘要区分脏改动、干净与非仓库', () => {
  assert.equal(sidebarGitSummary(null).kind, 'none');
  assert.equal(sidebarGitSummary({ isRepo: false }).kind, 'none');
  const dirty = sidebarGitSummary({ isRepo: true, branch: 'develop', dirty: 3, ahead: 1, behind: 0 });
  assert.equal(dirty.kind, 'dirty');
  assert.match(dirty.title, /develop/);
  assert.match(dirty.title, /3 处未提交改动/);
  const clean = sidebarGitSummary({ isRepo: true, branch: 'master', dirty: 0, ahead: 0, behind: 0 });
  assert.equal(clean.kind, 'clean');
  assert.match(clean.title, /工作区干净/);
});

test('项目右键菜单与统一侧栏已完整接入主页面和快捷键', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(html, /id="term-project-nav"/);
  assert.match(html, /id="term-running-section"/);
  assert.match(html, /id="workspace-project-tree"/);
  assert.match(html, /id="terminal-empty-stage"/);
  assert.match(html, /id="project-context-menu"/);
  assert.match(main, /function renderWorkspaceProjectTree\(/);
  assert.match(main, /function renderEmptyTerminalStage\(/);
  assert.match(main, /function openProjectCtxMenu\(/);
  assert.match(main, /e\.key === 'k' \|\| e\.key === 'K'/);
});
