import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  MAX_WEBGL_CONTEXT_LOSSES,
  desiredWebglSessionIds,
  diffWebglSessions,
  shouldUseTransparentTerminal,
} from '../src/terminal-webgl-utils.js';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');

test('仅可见的开发模式纯色窗格持有 WebGL，后台隐藏标签全部释放', () => {
  const sevenTabs = ['t1', 't2', 't3', 't4', 't5', 't6', 't7'];
  const desiredSingle = desiredWebglSessionIds({
    visibleSessionIds: ['t1'],
    dockActive: true,
    appView: 'developer',
    hasImageTheme: false,
  });
  assert.deepEqual([...desiredSingle], ['t1']);

  const switchDiff = diffWebglSessions({
    activeWebglIds: ['t1'],
    desiredWebglIds: desiredWebglSessionIds({
      visibleSessionIds: ['t6'],
      dockActive: true,
      appView: 'developer',
      hasImageTheme: false,
    }),
  });
  assert.deepEqual(switchDiff, { detach: ['t1'], attach: ['t6'] });

  const splitDesired = desiredWebglSessionIds({
    visibleSessionIds: sevenTabs.slice(0, 4),
    dockActive: true,
    appView: 'developer',
    hasImageTheme: false,
  });
  assert.deepEqual([...splitDesired], ['t1', 't2', 't3', 't4']);
});

test('图片主题、收起终端抽屉、对话工作台或连续丢失上下文时不挂 WebGL', () => {
  assert.equal(desiredWebglSessionIds({
    visibleSessionIds: ['t1'],
    dockActive: true,
    appView: 'developer',
    hasImageTheme: true,
  }).size, 0);

  assert.equal(desiredWebglSessionIds({
    visibleSessionIds: ['t1'],
    dockActive: false,
    appView: 'developer',
    hasImageTheme: false,
  }).size, 0);

  assert.equal(desiredWebglSessionIds({
    visibleSessionIds: ['t1'],
    dockActive: true,
    appView: 'conversation',
    hasImageTheme: false,
  }).size, 0);

  const losses = new Map([['t1', MAX_WEBGL_CONTEXT_LOSSES + 1], ['t2', MAX_WEBGL_CONTEXT_LOSSES]]);
  const desired = desiredWebglSessionIds({
    visibleSessionIds: ['t1', 't2'],
    dockActive: true,
    appView: 'developer',
    hasImageTheme: false,
    contextLossCounts: losses,
  });
  assert.deepEqual([...desired], ['t2']);
});

test('仅图片主题启用透明终端画布，纯色主题关闭 allowTransparency', () => {
  assert.equal(shouldUseTransparentTerminal(null), false);
  assert.equal(shouldUseTransparentTerminal({ id: 'classic', theme: {} }), false);
  assert.equal(shouldUseTransparentTerminal({ id: 'guofeng', bg: 'builtin:guofeng' }), true);
});

test('main.js 按可见窗格同步 WebGL、收窄透明通道并在前台恢复时刷新图集', async () => {
  const main = await read('src/main.js');
  assert.match(main, /from '\.\/terminal-webgl-utils\.js'/);
  assert.match(main, /allowTransparency:\s*shouldUseTransparentTerminal\(currentThemeDef \|\| TERM_THEMES\.classic\)/);
  assert.match(main, /s\.term\.options\.allowTransparency = hasBg/);
  assert.match(main, /function detachSessionWebgl\(session\)/);
  assert.match(main, /function syncVisibleSessionWebgl\(/);
  assert.match(main, /detach\.forEach[\s\S]{0,220}attach\.forEach/);
  assert.match(main, /function renderTerminalPaneLayout\(\)[\s\S]{0,2400}syncVisibleSessionWebgl\(\)/);
  assert.match(main, /function setCenterView\(view\)[\s\S]{0,600}syncVisibleSessionWebgl\(\)/);
  assert.match(main, /function setCenterView\(view\)[\s\S]{0,900}syncVisibleSessionWebgl\(\{ forceClearAtlas: true \}\)/);
  assert.match(main, /scheduleVisibleAtlasRefresh\(\)/);
});
