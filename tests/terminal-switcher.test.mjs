import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  adjacentSessionId,
  computeProjectDropTarget,
  createTerminalProjectNav,
  nextAttentionSessionId,
  preferredProjectTerminal,
  reorderSessionIdsByGroup,
  runningGroupContextTarget,
  runningGroupToolCounts,
  sessionsForProjectSplit,
  stepSidebarSearchIndex,
} from '../src/terminal-project-nav.js';
import { createTerminalSwitcher, switcherGroups } from '../src/terminal-switcher.js';

const rows = [
  { id: 'a', project: '直播', cwd: '/studio/live', name: '排版', tool: 'agy', status: 'running' },
  { id: 'b', project: '直播', cwd: '/tools/live', name: '构建', tool: 'claude', status: 'running' },
  { id: 'c', project: '直播', cwd: '/studio/live', name: '字幕', tool: 'agy', status: 'running' },
  { id: 'd', project: '', cwd: '', name: '终端 4', tool: '', status: 'running' },
];

test('按目录区分同名项目，同一 CLI 的序号跨搜索保持稳定', () => {
  const all = switcherGroups(rows, '');
  assert.deepEqual(all.map(g => g.rows.map(r => r.id)), [['a', 'c'], ['b'], ['d']]);
  const [result] = switcherGroups(rows, '直播 AGY 字幕');
  assert.deepEqual(result.rows.map(r => [r.id, r.index]), [['c', 2]]);
  assert.equal(result.counts.get('agy'), 2);
});

test('点击项目名切回最近使用的终端，在当前项目内保留当前 CLI', () => {
  const rows = [{ id: 'shell', lastUsed: 5 }, { id: 'claude', lastUsed: 8 }];
  assert.equal(preferredProjectTerminal(rows).id, 'claude');
  assert.equal(preferredProjectTerminal([{ ...rows[0], active: true }, rows[1]]).id, 'shell');
});

test('搜索也包含普通终端并处理无结果', () => {
  assert.deepEqual(switcherGroups(rows, 'shell').map(g => g.label), ['独立终端']);
  assert.deepEqual(switcherGroups(rows, 'missing'), []);
});

test('运行中会话行统计在跑 CLI 数，忽略已退出、失败与空白终端', () => {
  const counts = runningGroupToolCounts([
    { tool: 'opencode', status: 'running' },
    { tool: 'opencode', status: 'running' },
    { tool: 'codex', status: 'exited' },
    { tool: 'claude', status: 'failed' },
    { tool: 'shell', status: 'running' },
    { tool: 'agy', status: 'running' },
  ]);
  assert.equal(counts.get('opencode'), 2);
  assert.equal(counts.get('agy'), 1);
  assert.equal(counts.has('codex'), false);
  assert.equal(counts.has('claude'), false);
  assert.equal(counts.has('shell'), false);
});

test('运行中会话行右键目标同时兼容已登记项目、未登记目录与独立终端', () => {
  const [liveGroup] = switcherGroups([
    { id: 't1', project: 'Roster(多cli)', cwd: '/git/roster', name: 'Roster(多cli)', tool: 'opencode', status: 'running' },
    { id: 't2', project: 'Roster(多cli)', cwd: '/git/roster', name: 'Roster(多cli)', tool: 'codex', status: 'running' },
  ], '');

  const registered = runningGroupContextTarget(liveGroup, { id: 'p-1', name: 'Roster(多cli)', localPath: '/git/roster' });
  assert.equal(registered.id, 'p-1');
  assert.equal(registered.registered, true);
  assert.equal(registered.localPath, '/git/roster');
  assert.equal(registered.name, 'Roster(多cli)');
  assert.equal(registered.heading, 'Roster(多cli)');
  assert.equal(registered.runningToolCounts.get('opencode'), 1);
  assert.equal(registered.runningToolCounts.get('codex'), 1);

  const unregistered = runningGroupContextTarget({ cwd: '/tmp/scratch', label: 'scratch', rows: [{ tool: 'codex', status: 'running' }] }, null);
  assert.equal(unregistered.id, '');
  assert.equal(unregistered.registered, false);
  assert.equal(unregistered.localPath, '/tmp/scratch');
  assert.equal(unregistered.name, 'scratch');
  assert.equal(unregistered.heading, 'scratch');

  const standalone = runningGroupContextTarget({ cwd: '', label: '独立终端', rows: [{ tool: 'shell', status: 'running' }] }, null);
  assert.equal(standalone.id, '');
  assert.equal(standalone.registered, false);
  assert.equal(standalone.localPath, '');
  assert.equal(standalone.name, '');
  assert.equal(standalone.heading, '独立终端');

  // 搜索过滤后 group.allRows 仍保留同目录全部在跑 CLI，避免漏标「已开」。
  const filteredTarget = runningGroupContextTarget({
    cwd: '/git/roster',
    label: 'Roster(多cli)',
    rows: [liveGroup.rows[1]],
    allRows: liveGroup.rows,
  }, { id: 'p-1', name: 'Roster(多cli)', localPath: '/git/roster' });
  assert.equal(filteredTarget.runningToolCounts.get('opencode'), 1);
  assert.equal(filteredTarget.runningToolCounts.get('codex'), 1);
});

function createFakeElement(tag) {
  const classes = new Set();
  const listeners = new Map();
  const attributes = new Map();
  const node = {
    tagName: String(tag).toUpperCase(),
    className: '',
    dataset: {},
    style: {},
    children: [],
    parentElement: null,
    textContent: '',
    title: '',
    value: '',
    hidden: false,
    disabled: false,
    _rect: { top: 0, height: 32, bottom: 32 },
    getBoundingClientRect: () => ({ ...node._rect }),
    remove: () => {
      if (!node.parentElement) return;
      node.parentElement.children = node.parentElement.children.filter(item => item !== node);
      node.parentElement = null;
    },
    appendChild: item => {
      node.append(item);
      return item;
    },
    classList: {
      add: (...names) => names.forEach(name => classes.add(name)),
      remove: (...names) => names.forEach(name => classes.delete(name)),
      toggle: (name, force) => (force === undefined ? (classes.has(name) ? (classes.delete(name), false) : (classes.add(name), true)) : (force ? (classes.add(name), true) : (classes.delete(name), false))),
      contains: name => classes.has(name) || node.className.split(/\s+/).includes(name),
      get 0() { return [...classes][0] || node.className.split(/\s+/)[0] || ''; },
    },
    setAttribute: (name, val) => attributes.set(name, String(val)),
    getAttribute: name => attributes.get(name) ?? null,
    append: (...items) => {
      for (const item of items) {
        if (!item) continue;
        item.parentElement = node;
        node.children.push(item);
      }
    },
    replaceChildren: (...items) => {
      node.children = [];
      node.append(...items);
    },
    contains: target => {
      let cur = target;
      while (cur) {
        if (cur === node) return true;
        cur = cur.parentElement;
      }
      return false;
    },
    matches: selector => {
      const parts = String(selector || '').split(',').map(s => s.trim()).filter(Boolean);
      return parts.some(part => {
        if (part === '.term-project-line') return node.classList.contains('term-project-line');
        if (part === '.term-project-drag-ghost') return node.classList.contains('term-project-drag-ghost');
        if (part === '.term-project-name span') {
          return node.tagName === 'SPAN' && Boolean(node.parentElement?.classList?.contains('term-project-name'));
        }
        if (part === '.ws-project-row') return node.classList.contains('ws-project-row');
        if (part === 'button.term-project-chip[data-id]') {
          return node.tagName === 'BUTTON' && node.classList.contains('term-project-chip') && Boolean(node.dataset.id);
        }
        if (part === 'button.term-project-name[data-id]') {
          return node.tagName === 'BUTTON' && node.classList.contains('term-project-name') && Boolean(node.dataset.id);
        }
        if (part === 'button[data-id]') return node.tagName === 'BUTTON' && Boolean(node.dataset.id);
        if (part === 'button') return node.tagName === 'BUTTON';
        return false;
      });
    },
    closest: selector => {
      let cur = node;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelector: selector => node.querySelectorAll(selector)[0] || null,
    querySelectorAll: selector => {
      const out = [];
      const walk = current => {
        for (const child of current.children || []) {
          if (child.matches?.(selector)) out.push(child);
          walk(child);
        }
      };
      walk(node);
      return out;
    },
    click: () => node.dispatch('click', {
      target: node,
      preventDefault: () => {},
      stopPropagation: () => {},
    }),
    blur: () => {
      if (globalThis.document?.activeElement === node) globalThis.document.activeElement = null;
      node.dispatch('blur', { target: node });
    },
    scrollIntoView: () => {},
    addEventListener: (type, fn) => {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    dispatch: (type, event) => {
      for (const fn of listeners.get(type) || []) fn(event);
    },
  };
  return node;
}

test('运行中列表右键整行与右键具体 CLI 芯片均能透传准确上下文', () => {
  const prevDocument = globalThis.document;
  globalThis.document = {
    activeElement: null,
    createElement: tag => createFakeElement(tag),
    createElementNS: (_ns, tag) => createFakeElement(tag),
  };
  try {
    const nav = createFakeElement('nav');
    const section = createFakeElement('section');
    const list = createFakeElement('div');
    const input = createFakeElement('input');
    const count = createFakeElement('span');
    const events = [];
    const sampleRows = [
      { id: 't1', project: 'Roster(多cli)', cwd: '/git/roster', name: 'Roster(多cli)', tool: 'opencode', status: 'running', active: true, lastUsed: 10 },
      { id: 't2', project: 'Roster(多cli)', cwd: '/git/roster', name: 'Roster(多cli)', tool: 'codex', status: 'running', active: false, lastUsed: 8 },
    ];
    const controller = createTerminalProjectNav({
      nav,
      section,
      list,
      input,
      count,
      getRows: () => sampleRows,
      activate: () => {},
      onContextMenu: payload => events.push(payload),
    });

    controller.refresh(true);
    const line = list.children[0];
    assert.equal(line.dataset.cwd, '/git/roster');

    let prevented = false;
    let stopped = false;
    list.dispatch('contextmenu', {
      target: line,
      clientX: 120,
      clientY: 260,
      preventDefault: () => { prevented = true; },
      stopPropagation: () => { stopped = true; },
    });
    assert.equal(prevented, true);
    assert.equal(stopped, true);
    assert.equal(events.length, 1);
    assert.equal(events[0].group.cwd, '/git/roster');
    assert.equal(events[0].row, null);
    assert.equal(events[0].x, 120);
    assert.equal(events[0].y, 260);

    // 右键具体 CLI 芯片（codex）时，row 指向对应终端。
    const toolsBox = line.children[1];
    const codexChip = toolsBox.children[1];
    list.dispatch('contextmenu', {
      target: codexChip,
      clientX: 185,
      clientY: 264,
      preventDefault: () => {},
      stopPropagation: () => {},
    });
    assert.equal(events.length, 2);
    assert.equal(events[1].row?.id, 't2');
    assert.equal(events[1].row?.tool, 'codex');

    // 搜索仅显示 codex 时，右键仍保留未过滤的全部运行中 CLI（含 opencode）。
    input.value = 'codex';
    controller.refresh(true);
    const filteredLine = list.children[0];
    list.dispatch('contextmenu', {
      target: filteredLine,
      clientX: 100,
      clientY: 200,
      preventDefault: () => {},
      stopPropagation: () => {},
    });
    assert.equal(events.length, 3);
    assert.equal(events[2].group.rows.length, 1);
    assert.equal(events[2].group.allRows.length, 2);
    const target = runningGroupContextTarget(events[2].group, null);
    assert.equal(target.runningToolCounts.get('opencode'), 1);
    assert.equal(target.runningToolCounts.get('codex'), 1);
  } finally {
    globalThis.document = prevDocument;
  }
});

test('sessionsForProjectSplit 优先挑运行中会话、把指定或当前放首位且最多 4 路', () => {
  const group = {
    allRows: [
      { id: 's1', status: 'running', active: false },
      { id: 's2', status: 'running', active: true },
      { id: 's3', status: 'exited', active: false },
      { id: 's4', status: 'running', active: false },
      { id: 's5', status: 'running', active: false },
      { id: 's6', status: 'running', active: false },
    ],
  };
  assert.deepEqual(sessionsForProjectSplit(group), ['s2', 's1', 's4', 's5']);
  assert.deepEqual(sessionsForProjectSplit(group, 's4'), ['s4', 's1', 's2', 's5']);

  // 运行中不足 2 路时退回到含已退出会话，保证至少能排开同项目历史对比。
  assert.deepEqual(sessionsForProjectSplit({
    rows: [
      { id: 'r1', status: 'running', active: false },
      { id: 'r2', status: 'exited', active: false },
    ],
  }), ['r1', 'r2']);
  assert.deepEqual(sessionsForProjectSplit({ rows: [] }), []);
});

test('nextAttentionSessionId 轮跳冒黄点运行中终端，忽略已退出与无待处理项', () => {
  const list = [
    { id: 'a', status: 'running', attention: false },
    { id: 'b', status: 'running', attention: true },
    { id: 'c', status: 'exited', attention: true },
    { id: 'd', status: 'running', attention: true },
  ];
  assert.equal(nextAttentionSessionId(list, 'a'), 'b');
  assert.equal(nextAttentionSessionId(list, 'b'), 'd');
  assert.equal(nextAttentionSessionId(list, 'd'), 'b');
  assert.equal(nextAttentionSessionId([{ id: 'a', status: 'running', attention: false }], 'a'), '');
});

test('adjacentSessionId 与 stepSidebarSearchIndex 支持首尾循环步进与空列表保护', () => {
  assert.equal(adjacentSessionId(['t1', 't2', 't3'], 't1', 1), 't2');
  assert.equal(adjacentSessionId(['t1', 't2', 't3'], 't3', 1), 't1');
  assert.equal(adjacentSessionId(['t1', 't2', 't3'], 't1', -1), 't3');
  assert.equal(adjacentSessionId(['t1', 't2', 't3'], 'missing', 1), 't1');
  assert.equal(adjacentSessionId(['t1', 't2', 't3'], 'missing', -1), 't3');
  assert.equal(adjacentSessionId([], 't1', 1), '');

  assert.equal(stepSidebarSearchIndex(-1, 3, 1), 0);
  assert.equal(stepSidebarSearchIndex(-1, 3, -1), 2);
  assert.equal(stepSidebarSearchIndex(2, 3, 1), 0);
  assert.equal(stepSidebarSearchIndex(0, 3, -1), 2);
  assert.equal(stepSidebarSearchIndex(0, 0, 1), -1);
});

test('待处理胶囊点击、芯片中键关闭与修饰键分屏事件均按预期触发', () => {
  const prevDocument = globalThis.document;
  globalThis.document = {
    activeElement: null,
    createElement: tag => createFakeElement(tag),
    createElementNS: (_ns, tag) => createFakeElement(tag),
  };
  try {
    const nav = createFakeElement('nav');
    const section = createFakeElement('section');
    const list = createFakeElement('div');
    const input = createFakeElement('input');
    const count = createFakeElement('button');
    let sampleRows = [
      { id: 't1', project: 'Roster', cwd: '/git/roster', name: 'Roster', tool: 'agy', status: 'running', active: true, attention: false, lastUsed: 10 },
      { id: 't2', project: 'Roster', cwd: '/git/roster', name: 'Roster', tool: 'codex', status: 'running', active: false, attention: true, lastUsed: 8 },
    ];
    const activations = [];
    const middleClicks = [];
    let attentionJumps = 0;

    const controller = createTerminalProjectNav({
      nav,
      section,
      list,
      input,
      count,
      getRows: () => sampleRows,
      activate: (id, event) => activations.push({ id, metaKey: Boolean(event?.metaKey), altKey: Boolean(event?.altKey) }),
      onMiddleClick: id => middleClicks.push(id),
      onJumpAttention: () => { attentionJumps += 1; },
      attentionShortcut: '⌘J',
    });

    controller.refresh(true);
    assert.equal(count.textContent, '1 待处理');
    assert.equal(count.classList.contains('is-waiting'), true);
    assert.equal(count.disabled, false);
    assert.equal(count.title, '跳到下一个待处理终端（⌘J）');

    count.click();
    assert.equal(attentionJumps, 1);

    // 修饰键点击芯片透传 event 给 activate（用于 ⌘/Alt 拉入分屏）。
    const codexChip = list.children[0].children[1].children[1];
    list.dispatch('click', { target: codexChip, metaKey: true, altKey: false });
    assert.deepEqual(activations, [{ id: 't2', metaKey: true, altKey: false }]);

    // 中键 auxclick 触发 onMiddleClick；左键 auxclick 不触发。
    list.dispatch('auxclick', {
      target: codexChip,
      button: 0,
      preventDefault: () => {},
      stopPropagation: () => {},
    });
    assert.deepEqual(middleClicks, []);
    let midPrevented = false;
    list.dispatch('auxclick', {
      target: codexChip,
      button: 1,
      preventDefault: () => { midPrevented = true; },
      stopPropagation: () => {},
    });
    assert.equal(midPrevented, true);
    assert.deepEqual(middleClicks, ['t2']);

    // 待处理清零后，胶囊禁用且点击不再触发跳待处理。
    sampleRows = sampleRows.map(row => ({ ...row, attention: false }));
    controller.refresh(true);
    assert.equal(count.textContent, '2');
    assert.equal(count.classList.contains('is-waiting'), false);
    assert.equal(count.disabled, true);
    assert.equal(count.title, '');
    count.click();
    assert.equal(attentionJumps, 1);
  } finally {
    globalThis.document = prevDocument;
  }
});

test('筛选框支持 ↑/↓ 跨运行中与未运行项目选行、回车直开、Esc 清空及 IME 保护', () => {
  const prevDocument = globalThis.document;
  globalThis.document = {
    activeElement: null,
    createElement: tag => createFakeElement(tag),
    createElementNS: (_ns, tag) => createFakeElement(tag),
  };
  try {
    const nav = createFakeElement('nav');
    const section = createFakeElement('section');
    const list = createFakeElement('div');
    const input = createFakeElement('input');
    const count = createFakeElement('button');

    // 构造一个未运行项目的侧栏分组树行。
    const unopenedRow = createFakeElement('div');
    unopenedRow.className = 'ws-project-row';
    const unopenedBtn = createFakeElement('button');
    unopenedBtn.className = 'ws-project-main';
    unopenedRow.append(unopenedBtn);
    let unopenedClicks = 0;
    unopenedBtn.addEventListener('click', () => { unopenedClicks += 1; });

    const sampleRows = [
      { id: 't1', project: 'Roster', cwd: '/git/roster', name: 'Roster', tool: 'agy', status: 'running', active: true, lastUsed: 10 },
    ];
    const filterChanges = [];
    const controller = createTerminalProjectNav({
      nav,
      section,
      list,
      input,
      count,
      getRows: () => sampleRows,
      activate: () => {},
      onFilterChange: value => filterChanges.push(value),
      getSearchTargets: () => [
        ...list.querySelectorAll('button.term-project-name[data-id]'),
        unopenedBtn,
      ],
    });

    controller.refresh(true);
    globalThis.document.activeElement = input;
    input.value = 'r';
    input.dispatch('input', { target: input });

    const runningLine = list.children[0];
    assert.equal(runningLine.classList.contains('is-kbd-selected'), true);
    assert.equal(unopenedRow.classList.contains('is-kbd-selected'), false);

    // IME 组合输入期间按回车不触发打开。
    input.dispatch('keydown', { key: 'Enter', isComposing: true, preventDefault: () => {} });
    assert.equal(unopenedClicks, 0);
    assert.equal(input.value, 'r');

    // ↓ 切到未运行项目行并高亮 .ws-project-row。
    let arrowPrevented = false;
    input.dispatch('keydown', { key: 'ArrowDown', preventDefault: () => { arrowPrevented = true; } });
    assert.equal(arrowPrevented, true);
    assert.equal(runningLine.classList.contains('is-kbd-selected'), false);
    assert.equal(unopenedRow.classList.contains('is-kbd-selected'), true);

    // 后台 refresh 更新列表后，仍保持未运行项的键盘选中高亮。
    sampleRows[0] = { ...sampleRows[0], attention: true };
    controller.refresh(true);
    assert.equal(unopenedRow.classList.contains('is-kbd-selected'), true);

    // 回车直开未运行项目、清空筛选并失焦。
    let enterPrevented = false;
    input.dispatch('keydown', { key: 'Enter', preventDefault: () => { enterPrevented = true; } });
    assert.equal(enterPrevented, true);
    assert.equal(unopenedClicks, 1);
    assert.equal(input.value, '');
    assert.equal(unopenedRow.classList.contains('is-kbd-selected'), false);
    assert.equal(globalThis.document.activeElement, null);
    assert.equal(filterChanges.at(-1), '');

    // Esc 清空筛选并清除高亮。
    globalThis.document.activeElement = input;
    input.value = 'abc';
    input.dispatch('input', { target: input });
    input.dispatch('keydown', { key: 'Escape', preventDefault: () => {} });
    assert.equal(input.value, '');
    assert.equal(globalThis.document.activeElement, null);
    assert.equal(unopenedRow.classList.contains('is-kbd-selected'), false);
  } finally {
    globalThis.document = prevDocument;
  }
});

test('main.js 已接入 5 项侧栏/标签快捷操作与未保存修改守卫', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /runningGroupContextTarget\(/);
  assert.match(main, /onContextMenu:\s*\(\{\s*group,\s*row,\s*x,\s*y,\s*line\s*\}\)/);
  assert.match(main, /async function openTerminal\(p, cmd, \{ forceNew = false \} = \{\}\)/);
  assert.match(main, /function splitProjectSessions\(sessionIds, force = false\)[\s\S]{0,600}?isFileEditorDirty\(\)/);
  assert.match(main, /function openSessionInSplitPane\(id, force = false\)[\s\S]{0,600}?isFileEditorDirty\(\)/);
  assert.match(main, /function sameProjectSplitIdsForSession\(id\)/);
  assert.match(main, /dataset\.splitMode = canProjectSplit \? 'project' : ''/);
  assert.match(main, /projectCtxCliBar/);
  assert.match(main, /function confirmCloseSessions\(/);
  assert.match(main, /e\.code === 'KeyB'/);
  assert.match(main, /e\.code === 'KeyJ'/);
  assert.match(main, /e\.code === 'BracketLeft'/);
  assert.match(main, /e\.code === 'BracketRight'/);
  assert.match(main, /function reorderRunningProjectGroup\(/);
  assert.match(main, /onReorder:\s*reorderRunningProjectGroup/);
  assert.match(main, /syncRestoredOrderToSessions\(\)/);
});

test('computeProjectDropTarget 与 reorderSessionIdsByGroup 准确计算落点并整体移动项目会话', () => {
  const rects = [
    { cwd: '/a', top: 0, height: 32 },
    { cwd: '/b', top: 32, height: 32 },
    { cwd: '/c', top: 64, height: 32 },
  ];
  // 拖 /c 到顶部、/a 到底部、拖回原位附近（no-op）。
  assert.deepEqual(computeProjectDropTarget(rects, '/c', 5), { cwd: '/a', placement: 'before', slot: 0 });
  assert.deepEqual(computeProjectDropTarget(rects, '/c', 40), { cwd: '/b', placement: 'before', slot: 1 });
  assert.equal(computeProjectDropTarget(rects, '/c', 70), null, '落在自己原位槽内返回 null');
  assert.deepEqual(computeProjectDropTarget(rects, '/a', 90), { cwd: '/c', placement: 'after', slot: 3 });
  assert.equal(computeProjectDropTarget(rects, '/a', 20), null);
  assert.equal(computeProjectDropTarget(rects, '/b', 30), null);
  assert.equal(computeProjectDropTarget(rects, '/b', 50), null);
  assert.equal(computeProjectDropTarget([rects[0]], '/a', 5), null);

  // 同项目多会话（含交错）与独立终端（cwd: ''）整体移动并保持组内相对顺序。
  const entries = [
    { id: 'a1', cwd: '/a' },
    { id: 'b1', cwd: '/b' },
    { id: 'a2', cwd: '/a' },
    { id: 's1', cwd: '' },
    { id: 'c1', cwd: '/c' },
  ];
  assert.deepEqual(
    reorderSessionIdsByGroup(entries, '/c', '/a', 'before'),
    ['c1', 'a1', 'a2', 'b1', 's1'],
  );
  assert.deepEqual(
    reorderSessionIdsByGroup(entries, '', '/a', 'before'),
    ['s1', 'a1', 'a2', 'b1', 'c1'],
  );
  assert.deepEqual(
    reorderSessionIdsByGroup(entries, '/a', '/c', 'after'),
    ['b1', 's1', 'c1', 'a1', 'a2'],
  );
  // 放到相邻原位属于无变化，返回 null。
  assert.equal(reorderSessionIdsByGroup(entries, '/a', '/b', 'before'), null);
  assert.equal(reorderSessionIdsByGroup(entries, '/b', '/a', 'after'), null);
  assert.equal(reorderSessionIdsByGroup(entries, '/a', '/a', 'before'), null);
});

test('运行中列表支持按住拖拽重排优先级、延迟后台刷新、抑制松手误点与 Esc 取消', () => {
  const prevDocument = globalThis.document;
  const docListeners = new Map();
  const body = createFakeElement('body');
  globalThis.document = {
    activeElement: null,
    hidden: false,
    body,
    createElement: tag => createFakeElement(tag),
    createElementNS: (_ns, tag) => createFakeElement(tag),
    querySelectorAll: selector => body.querySelectorAll(selector),
    addEventListener: (type, fn) => {
      const bucket = docListeners.get(type) || [];
      bucket.push(fn);
      docListeners.set(type, bucket);
    },
    dispatch: (type, event) => {
      for (const fn of docListeners.get(type) || []) fn(event);
    },
  };
  try {
    const nav = createFakeElement('nav');
    const section = createFakeElement('section');
    const list = createFakeElement('div');
    const input = createFakeElement('input');
    const count = createFakeElement('button');
    let sampleRows = [
      { id: 't1', project: '企枢', cwd: '/p/a', name: '企枢', tool: 'agy', status: 'running', active: true, lastUsed: 10 },
      { id: 't2', project: 'Roster', cwd: '/p/b', name: 'Roster', tool: 'agy', status: 'running', active: false, lastUsed: 8 },
      { id: 't3', project: '直播大屏', cwd: '/p/c', name: '直播大屏', tool: 'codex', status: 'running', active: false, lastUsed: 6 },
    ];
    const activations = [];
    const reorders = [];
    const controller = createTerminalProjectNav({
      nav,
      section,
      list,
      input,
      count,
      getRows: () => sampleRows,
      activate: id => activations.push(id),
      onReorder: payload => reorders.push(payload),
    });

    const assignRects = () => {
      list.children.forEach((line, idx) => {
        line._rect = { top: idx * 32, height: 32, bottom: (idx + 1) * 32 };
      });
    };

    controller.refresh(true);
    assignRects();

    // 1. 移动不足 5px 不进入拖拽，正常点击可切换会话。
    const firstBtn = list.children[0].children[0];
    list.dispatch('mousedown', { target: firstBtn, button: 0, clientX: 40, clientY: 16 });
    globalThis.document.dispatch('mousemove', { buttons: 1, clientX: 41, clientY: 18 });
    assert.equal(list.classList.contains('is-reordering'), false);
    globalThis.document.dispatch('mouseup', {});
    list.dispatch('click', { target: firstBtn });
    assert.deepEqual(activations, ['t1']);
    assert.deepEqual(reorders, []);

    // 2. 按住第三行拖到第一行上方：显示拖拽态、浮层与插入线，延迟后台 refresh，松手触发 onReorder 且抑制误点。
    const thirdLine = list.children[2];
    const thirdBtn = thirdLine.children[0];
    list.dispatch('mousedown', { target: thirdBtn, button: 0, clientX: 50, clientY: 80 });
    globalThis.document.dispatch('mousemove', { buttons: 1, clientX: 50, clientY: 8 });
    assert.equal(list.classList.contains('is-reordering'), true);
    assert.equal(thirdLine.classList.contains('is-dragging'), true);
    assert.equal(list.children[0].classList.contains('is-drop-before'), true);
    assert.equal(body.querySelectorAll('.term-project-drag-ghost').length, 1);

    // 拖拽期间后台有状态变更 refresh 不会把当前 DOM 拆掉。
    sampleRows = sampleRows.map(row => (row.id === 't2' ? { ...row, attention: true } : row));
    controller.refresh(true);
    assert.equal(list.children[2], thirdLine, '拖拽中延迟刷新不破坏当前拖拽节点');

    globalThis.document.dispatch('mouseup', {});
    assert.equal(list.classList.contains('is-reordering'), false);
    assert.equal(body.querySelectorAll('.term-project-drag-ghost').length, 0);
    assert.deepEqual(reorders, [{ draggedCwd: '/p/c', targetCwd: '/p/a', placement: 'before' }]);
    // 紧随 mouseup 的合成 click 被抑制。
    list.dispatch('click', { target: list.children[0].children[0], preventDefault: () => {}, stopPropagation: () => {} });
    assert.deepEqual(activations, ['t1'], '拖拽松手后的合成 click 不误切会话');

    // 3. Esc 取消拖拽：清理视觉状态且不触发 onReorder。
    assignRects();
    list.dispatch('mousedown', { target: list.children[0].children[0], button: 0, clientX: 50, clientY: 16 });
    globalThis.document.dispatch('mousemove', { buttons: 1, clientX: 50, clientY: 92 });
    assert.equal(list.children[2].classList.contains('is-drop-after'), true);
    let escPrevented = false;
    globalThis.document.dispatch('keydown', { key: 'Escape', preventDefault: () => { escPrevented = true; }, stopPropagation: () => {} });
    assert.equal(escPrevented, true);
    assert.equal(list.classList.contains('is-reordering'), false);
    assert.equal(list.children[2].classList.contains('is-drop-after'), false);
    assert.equal(body.querySelectorAll('.term-project-drag-ghost').length, 0);
    assert.equal(reorders.length, 1);

    // 4. 筛选中禁止拖拽。
    input.value = 'Roster';
    controller.refresh(true);
    assignRects();
    list.dispatch('mousedown', { target: list.children[0].children[0], button: 0, clientX: 50, clientY: 16 });
    globalThis.document.dispatch('mousemove', { buttons: 1, clientX: 50, clientY: 80 });
    assert.equal(list.classList.contains('is-reordering'), false);
  } finally {
    globalThis.document = prevDocument;
  }
});

test('switcherGroups 保留 lastUsed 字段，使点击项目名按 MRU 切回最近终端', () => {
  const [group] = switcherGroups([
    { id: 'old', project: 'Roster', cwd: '/git/roster', name: 'Roster', tool: 'claude', status: 'running', lastUsed: 3 },
    { id: 'recent', project: 'Roster', cwd: '/git/roster', name: 'Roster', tool: 'codex', status: 'running', lastUsed: 12 },
  ], '');
  assert.equal(group.rows[0].lastUsed, 3);
  assert.equal(group.rows[1].lastUsed, 12);
  assert.equal(preferredProjectTerminal(group.rows).id, 'recent');
});

test('createTerminalSwitcher 支持打开、过滤、IME 保护、键盘导航、异步防竞态与失焦关闭', async () => {
  const docListeners = new Map();
  const winListeners = new Map();
  let focused = null;
  const fakeDoc = {
    createElement: tag => {
      const el = createFakeElement(tag);
      el.ownerDocument = fakeDoc;
      el.removeAttribute = () => {};
      el.focus = () => { focused = el; };
      const origAppend = el.append;
      el.append = (...items) => {
        for (const item of items) {
          if (item?.tagName === 'FRAGMENT') origAppend(...item.children);
          else origAppend(item);
        }
      };
      return el;
    },
    createDocumentFragment: () => {
      const frag = createFakeElement('fragment');
      return frag;
    },
    addEventListener: (type, fn) => {
      const arr = docListeners.get(type) || [];
      arr.push(fn);
      docListeners.set(type, arr);
    },
    dispatch: (type, event) => {
      for (const fn of docListeners.get(type) || []) fn(event);
    },
  };
  fakeDoc.defaultView = {
    innerHeight: 720,
    addEventListener: (type, fn) => {
      const arr = winListeners.get(type) || [];
      arr.push(fn);
      winListeners.set(type, arr);
    },
  };
  const button = fakeDoc.createElement('button');
  const panel = fakeDoc.createElement('div');
  const input = fakeDoc.createElement('input');
  const list = fakeDoc.createElement('div');
  list.id = 'switcher-list';
  panel.append(input, list);

  let sampleRows = [
    { id: 't1', project: 'Alpha', cwd: '/p/alpha', name: 'Alpha', tool: 'claude', status: 'running', active: true, lastUsed: 10 },
    { id: 't2', project: 'Beta', cwd: '/p/beta', name: 'Beta', tool: 'codex', status: 'running', active: false, attention: true, lastUsed: 9 },
  ];
  const activated = [];
  const floatingStates = [];
  const switcher = createTerminalSwitcher({
    button,
    panel,
    input,
    list,
    getRows: () => sampleRows,
    activate: id => activated.push(id),
    setFloating: open => { floatingStates.push(open); return true; },
  });

  assert.equal(panel.hidden, true);
  button.click();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(panel.hidden, false);
  assert.equal(focused, input);
  assert.deepEqual(floatingStates, [true]);

  // ArrowDown 移到第二项并 Enter 选中激活
  fakeDoc.dispatch('keydown', { key: 'ArrowDown', target: input, preventDefault: () => {} });
  fakeDoc.dispatch('keydown', { key: 'Enter', target: input, preventDefault: () => {} });
  assert.deepEqual(activated, ['t2']);
  assert.equal(panel.hidden, true);
  assert.deepEqual(floatingStates, [true, false]);

  // 重新打开并测试 IME 组合期间不提前过滤、Escape 归还焦点到按钮
  button.click();
  await Promise.resolve();
  await Promise.resolve();
  input.dispatch('compositionstart', {});
  input.value = 'beta';
  input.dispatch('input', {});
  assert.equal(list.children.length, 2, 'IME 组合期间不触发过早过滤');
  input.dispatch('compositionend', {});
  assert.equal(list.children.length, 1, 'IME 结束后立即按关键词过滤');
  fakeDoc.dispatch('keydown', { key: 'Escape', target: input, preventDefault: () => {} });
  assert.equal(panel.hidden, true);
  assert.equal(focused, button);

  // 异步 getRows 竞态：先发后到的旧结果不得覆盖新结果
  let resolveOld;
  let callIndex = 0;
  const asyncList = fakeDoc.createElement('div');
  const asyncSwitcher = createTerminalSwitcher({
    button: fakeDoc.createElement('button'),
    panel: fakeDoc.createElement('div'),
    input: fakeDoc.createElement('input'),
    list: asyncList,
    getRows: () => {
      callIndex += 1;
      if (callIndex === 1) return new Promise(r => { resolveOld = r; });
      return Promise.resolve([{ id: 'new-only', project: 'New', cwd: '/new', name: 'New', tool: 'agy', status: 'running' }]);
    },
    activate: () => {},
  });
  const firstReq = asyncSwitcher.refresh(true);
  const secondReq = asyncSwitcher.refresh(true);
  await secondReq;
  resolveOld([{ id: 'stale-old', project: 'Old', cwd: '/old', name: 'Old', tool: 'claude', status: 'running' }]);
  await firstReq;
  assert.equal(asyncList.children.length, 1);
  assert.equal(asyncList.children[0].dataset.cwd, '/new', '先发后到的旧异步结果不得覆盖新列表');
  switcher.close();
});
