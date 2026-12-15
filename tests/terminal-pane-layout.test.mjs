import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assignSessionToTerminalPane,
  assignSideBySidePane,
  closeTerminalPaneSession,
  normalizeTerminalPaneLayout,
  reconcileTerminalPanes,
  removeTerminalPaneSession,
  removeSessionFromTerminalPanes,
  selectTerminalPaneSession,
  splitLayoutForSessionCount,
  terminalPaneArrangement,
  terminalPaneCapacity,
  terminalSessionIdAtPoint,
  visibleTerminalSessionIds,
} from '../src/terminal-pane-layout.js';

test('终端布局只接受单窗、左右、上下、主从和四宫格', () => {
  assert.equal(normalizeTerminalPaneLayout('grid'), 'grid');
  assert.equal(normalizeTerminalPaneLayout('main'), 'main');
  assert.equal(normalizeTerminalPaneLayout('unknown'), 'single');
  assert.equal(terminalPaneCapacity('single'), 1);
  assert.equal(terminalPaneCapacity('columns'), 2);
  assert.equal(terminalPaneCapacity('rows'), 2);
  assert.equal(terminalPaneCapacity('main'), 3);
  assert.equal(terminalPaneCapacity('grid'), 4);
});

test('旧 WebKit 没有 Object.hasOwn 时仍可计算分屏并拒绝原型属性', () => {
  const hasOwn = Object.hasOwn;
  Object.hasOwn = undefined;
  try {
    assert.equal(terminalPaneCapacity('grid'), 4);
    assert.equal(terminalPaneArrangement('main', 3), 'main');
    for (const layout of ['toString', '__proto__', 'unknown', null]) {
      assert.equal(normalizeTerminalPaneLayout(layout), 'single');
    }
  } finally {
    Object.hasOwn = hasOwn;
  }
});

test('可见窗格不足容量时收拢成单窗、左右或主从，不留空位', () => {
  assert.equal(terminalPaneArrangement('columns', 1), 'single');
  assert.equal(terminalPaneArrangement('rows', 1), 'single');
  assert.equal(terminalPaneArrangement('main', 1), 'single');
  assert.equal(terminalPaneArrangement('grid', 1), 'single');
  assert.equal(terminalPaneArrangement('columns', 2), 'columns');
  assert.equal(terminalPaneArrangement('rows', 2), 'rows');
  assert.equal(terminalPaneArrangement('main', 2), 'columns');
  assert.equal(terminalPaneArrangement('grid', 2), 'columns');
  assert.equal(terminalPaneArrangement('main', 3), 'main');
  assert.equal(terminalPaneArrangement('grid', 3), 'main');
  assert.equal(terminalPaneArrangement('grid', 4), 'grid');
  assert.equal(terminalPaneArrangement('unknown', 3), 'single');
});

test('切到主从分屏只保留三个槽位并按标签顺序填满', () => {
  assert.deepEqual(reconcileTerminalPanes({
    assignments: ['b'],
    sessionIds: ['a', 'b', 'c', 'd'],
    activeSessionId: 'b',
    layout: 'main',
  }), ['b', 'a', 'c']);
});

test('主从分屏下第四个会话替换聚焦槽位', () => {
  assert.deepEqual(
    assignSessionToTerminalPane(['a', 'b', 'c'], 'd', 'b', 'main'),
    ['a', 'd', 'c'],
  );
});

test('切到四宫格会保留当前会话并按标签顺序填满空槽', () => {
  assert.deepEqual(reconcileTerminalPanes({
    assignments: ['b'],
    sessionIds: ['a', 'b', 'c', 'd', 'e'],
    activeSessionId: 'b',
    layout: 'grid',
  }), ['b', 'a', 'c', 'd']);
});

test('第五个会话替换聚焦槽位但不改动其他三个槽位', () => {
  assert.deepEqual(
    assignSessionToTerminalPane(['a', 'b', 'c', 'd'], 'e', 'b', 'grid'),
    ['a', 'e', 'c', 'd'],
  );
});

test('点击已显示会话不改变槽位，空槽则优先接纳隐藏会话', () => {
  assert.deepEqual(
    assignSessionToTerminalPane(['a', 'b', 'c', 'd'], 'c', 'b', 'grid'),
    ['a', 'b', 'c', 'd'],
  );
  assert.deepEqual(
    assignSessionToTerminalPane(['a', null, 'c', 'd'], 'e', 'a', 'grid'),
    ['a', 'e', 'c', 'd'],
  );
});

test('移出布局只清空视图槽位且保留其他会话顺序', () => {
  const assignments = removeSessionFromTerminalPanes(['a', 'b', 'c', 'd'], 'b', 'grid');
  assert.deepEqual(assignments, ['a', null, 'c', 'd']);
  assert.deepEqual(visibleTerminalSessionIds(assignments), ['a', 'c', 'd']);
});

test('收回单窗时确保当前聚焦会话仍然可见', () => {
  assert.deepEqual(reconcileTerminalPanes({
    assignments: ['a', 'b', 'c', 'd'],
    sessionIds: ['a', 'b', 'c', 'd', 'e'],
    activeSessionId: 'c',
    layout: 'single',
  }), ['c']);
});

test('五个会话下选择、移出和关闭只改变目标窗格的视图状态', () => {
  const selected = selectTerminalPaneSession({
    assignments: ['a', 'b', 'c', 'd'],
    activeSessionId: 'b',
    layout: 'grid',
  }, 'e');
  assert.deepEqual(selected, {
    assignments: ['a', 'e', 'c', 'd'],
    activeSessionId: 'e',
  });

  const removed = removeTerminalPaneSession({ ...selected, layout: 'grid' }, 'e');
  assert.deepEqual(removed, {
    assignments: ['a', null, 'c', 'd'],
    activeSessionId: 'a',
  });

  const closed = closeTerminalPaneSession({
    ...selected,
    layout: 'grid',
    remainingSessionIds: ['a', 'b', 'd', 'e'],
  }, 'c');
  assert.deepEqual(closed, {
    assignments: ['a', 'e', 'b', 'd'],
    activeSessionId: 'e',
  });
});

test('拖放命中测试返回鼠标所在窗格而非当前活动窗格', () => {
  const panes = [
    { id: 'a', left: 0, right: 99, top: 0, bottom: 99 },
    { id: 'b', left: 100, right: 200, top: 0, bottom: 99 },
  ];
  assert.equal(terminalSessionIdAtPoint(panes, 30, 40), 'a');
  assert.equal(terminalSessionIdAtPoint(panes, 150, 40), 'b');
  assert.equal(terminalSessionIdAtPoint(panes, 250, 40), null);
});

test('同项目按会话数选择最紧凑分屏布局，并排拉入保留当前终端', () => {
  assert.equal(splitLayoutForSessionCount(1), 'single');
  assert.equal(splitLayoutForSessionCount(2), 'columns');
  assert.equal(splitLayoutForSessionCount(3), 'main');
  assert.equal(splitLayoutForSessionCount(4), 'grid');
  assert.equal(splitLayoutForSessionCount(6), 'grid');

  // 单窗态下把另一个会话拉到并排分屏：自动升为左右分屏，当前会话留在左窗格。
  assert.deepEqual(assignSideBySidePane({
    assignments: ['a'],
    activeSessionId: 'a',
    layout: 'single',
  }, 'b'), {
    layout: 'columns',
    assignments: ['a', 'b'],
    activeSessionId: 'b',
  });

  // 已在分屏中：有空槽填空槽，无空槽替换非当前槽位，不挤掉正在看的终端。
  assert.deepEqual(assignSideBySidePane({
    assignments: ['a', null, 'c'],
    activeSessionId: 'a',
    layout: 'main',
  }, 'd'), {
    layout: 'main',
    assignments: ['a', 'd', 'c'],
    activeSessionId: 'd',
  });
  assert.deepEqual(assignSideBySidePane({
    assignments: ['a', 'b'],
    activeSessionId: 'a',
    layout: 'columns',
  }, 'c'), {
    layout: 'columns',
    assignments: ['a', 'c'],
    activeSessionId: 'c',
  });
  // 已在屏幕上时仅切换焦点，不改布局。
  assert.deepEqual(assignSideBySidePane({
    assignments: ['a', 'b'],
    activeSessionId: 'a',
    layout: 'columns',
  }, 'b'), {
    layout: 'columns',
    assignments: ['a', 'b'],
    activeSessionId: 'b',
  });
});
