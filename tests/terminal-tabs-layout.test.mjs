import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  scrollOffsetForActiveTab,
  terminalTabsOverflowState,
  visibleTerminalTabIds,
} from '../src/terminal-tabs-utils.js';

const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');

test('收起的仅是标签：优先当前和最近使用，窄窗也保留当前标签', () => {
  const tabs = [
    { id: 'a', width: 110, lastUsed: 4 },
    { id: 'b', width: 130, lastUsed: 2 },
    { id: 'c', width: 150, lastUsed: 3 },
    { id: 'd', width: 180, lastUsed: 1 },
  ];
  const shown = width => tabs.filter(t => visibleTerminalTabIds(tabs, 'd', width).has(t.id)).map(t => t.id);
  assert.deepEqual(shown(700), ['a', 'b', 'c', 'd']);
  assert.deepEqual(shown(440), ['a', 'c', 'd']);
  assert.deepEqual(shown(290), ['a', 'd']);
  assert.deepEqual(shown(120), ['d']);
  assert.deepEqual(shown(700), ['a', 'b', 'c', 'd']);
});

test('终端标签溢出状态区分无溢出、单侧溢出与双侧溢出', () => {
  assert.equal(terminalTabsOverflowState({ scrollLeft: 0, clientWidth: 800, scrollWidth: 800 }), 'none');
  assert.equal(terminalTabsOverflowState({ scrollLeft: 0, clientWidth: 800, scrollWidth: 1200 }), 'right');
  assert.equal(terminalTabsOverflowState({ scrollLeft: 200, clientWidth: 800, scrollWidth: 1200 }), 'both');
  assert.equal(terminalTabsOverflowState({ scrollLeft: 400, clientWidth: 800, scrollWidth: 1200 }), 'left');
});

test('最右侧激活标签异步插入分支徽标变宽后仍完整滚出分支与关闭按钮', () => {
  // 复现用户截图场景：第 8 个激活标签刚创建时无分支（宽 155），随后异步查回 develop 撑宽到 230
  const initialScroll = scrollOffsetForActiveTab({
    containerScrollLeft: 0,
    containerClientWidth: 760,
    containerScrollWidth: 1345,
    tabOffsetLeft: 1190,
    tabOffsetWidth: 155,
  });
  assert.equal(initialScroll, 585);

  const afterBranchLoaded = scrollOffsetForActiveTab({
    containerScrollLeft: initialScroll,
    containerClientWidth: 760,
    containerScrollWidth: 1420,
    tabOffsetLeft: 1190,
    tabOffsetWidth: 230,
  });
  assert.equal(afterBranchLoaded, 660, '分支徽标异步出现后必须推进到新的 maxScroll，避免 develop 和 × 被遮挡');

  // 切换到最左侧被遮挡的标签时滚回左缘并留出内边距
  const backToFirst = scrollOffsetForActiveTab({
    containerScrollLeft: afterBranchLoaded,
    containerClientWidth: 760,
    containerScrollWidth: 1420,
    tabOffsetLeft: 0,
    tabOffsetWidth: 140,
  });
  assert.equal(backToFirst, 0);
});

test('样式禁用触发 WebKit 底部黑滚动槽的 scrollbar-width: thin，并保留标签不压缩约束', () => {
  const tabsBlock = styles.slice(styles.indexOf('.terminal-tabs {'), styles.indexOf('.term-tab:hover'));
  assert.match(tabsBlock, /scrollbar-width:\s*none;/);
  assert.doesNotMatch(tabsBlock, /scrollbar-width:\s*thin;/);
  assert.match(tabsBlock, /flex-shrink:\s*0;/);
  assert.match(tabsBlock, /height:\s*100%;/);
  assert.match(styles, /@container term-head/);
  assert.match(main, /async function updateBranchBadges\(\)[\s\S]*?ensureActiveTabVisible\(\);/);
});
