import assert from 'node:assert/strict';
import test from 'node:test';
import { formatDiffAnnotationsPrompt, joinRepoPath, parseUnifiedDiff } from '../src/git-diff-utils.js';
import { parseTerminalLineLinks, resolveTerminalLinkPath } from '../src/terminal-links-utils.js';
import { findBufferMatches, formatFindCounter, stepFindMatchIndex } from '../src/terminal-find-utils.js';
import { createTerminalOutputBatcher } from '../src/terminal-output-batcher.js';
import {
  filterClosableOtherTabs,
  orderTabsWithPins,
  popClosedTab,
  pushClosedTab,
} from '../src/terminal-tabs-enhancements.js';

test('parseUnifiedDiff 准确计算旧/新行号并格式化批注提示词', () => {
  const diff = [
    'diff --git a/src/app.js b/src/app.js',
    '--- a/src/app.js',
    '+++ b/src/app.js',
    '@@ -10,3 +10,4 @@ function demo() {',
    ' const a = 1;',
    '-const b = 2;',
    '+const b = 3;',
    '+const c = 4;',
  ].join('\n');
  const rows = parseUnifiedDiff(diff);
  const contentRows = rows.filter(r => r.annotatable);
  assert.deepEqual(
    contentRows.map(r => [r.type, r.oldLine, r.newLine, r.anchorLine, r.text]),
    [
      ['context', 10, 10, 10, 'const a = 1;'],
      ['del', 11, null, 11, 'const b = 2;'],
      ['add', null, 11, 11, 'const b = 3;'],
      ['add', null, 12, 12, 'const c = 4;'],
    ],
  );
  const prompt = formatDiffAnnotationsPrompt([
    { path: 'src/app.js', line: 12, snippet: 'const c = 4;', comment: '改名为 total' },
  ]);
  assert.match(prompt, /src\/app\.js:L12/);
  assert.match(prompt, /改名为 total/);
  assert.equal(joinRepoPath('/Users/demo/repo/', 'src/app.js'), '/Users/demo/repo/src/app.js');
});

test('parseTerminalLineLinks 识别 URL、Rust 诊断和 file:line:col 且跳过超长行', () => {
  const links = parseTerminalLineLinks('查看 https://example.com/docs?a=1. 以及 --> src/lib.rs:42:10 和 ./web/app.ts:9');
  assert.equal(links.length, 3);
  assert.equal(links[0].kind, 'url');
  assert.equal(links[0].href, 'https://example.com/docs?a=1');
  assert.equal(links[1].kind, 'file');
  assert.equal(links[1].path, 'src/lib.rs');
  assert.equal(links[1].line, 42);
  assert.equal(links[1].col, 10);
  assert.equal(links[2].path, './web/app.ts');
  assert.equal(links[2].line, 9);

  // 超长行直接跳过，防止卡顿
  assert.deepEqual(parseTerminalLineLinks('a'.repeat(5000) + ' https://example.com'), []);
  assert.equal(resolveTerminalLinkPath('/Users/demo/repo', './src/../src/lib.rs'), '/Users/demo/repo/src/lib.rs');
  assert.equal(resolveTerminalLinkPath('/Users/demo/repo', '/abs/a.js'), '/abs/a.js');
});

test('findBufferMatches 支持大小写切换、循环步进和计数显示', () => {
  const lines = ['Hello World', 'hello again hello', 'bye'];
  const insensitive = findBufferMatches(lines, 'hello', { caseSensitive: false });
  assert.equal(insensitive.length, 3);
  assert.deepEqual(insensitive[0], { row: 0, col: 0, length: 5 });
  assert.deepEqual(insensitive[2], { row: 1, col: 12, length: 5 });

  const sensitive = findBufferMatches(lines, 'Hello', { caseSensitive: true });
  assert.equal(sensitive.length, 1);

  assert.equal(stepFindMatchIndex(0, 3, -1), 2);
  assert.equal(stepFindMatchIndex(2, 3, 1), 0);
  assert.equal(stepFindMatchIndex(-1, 3, 1), 0);
  assert.equal(stepFindMatchIndex(0, 0, 1), -1);
  assert.equal(formatFindCounter(1, 3, 'hello'), '2/3');
  assert.equal(formatFindCounter(-1, 0, 'hello'), '0/0');
  assert.equal(formatFindCounter(-1, 0, ''), '');
});

test('createTerminalOutputBatcher 对可见终端按帧合并写入、对后台终端节流并在切回时即时刷出', () => {
  const written = [];
  const frames = [];
  const timers = [];
  let visibleId = 'a';
  const batcher = createTerminalOutputBatcher({
    write: (id, bytes) => written.push({ id, text: Buffer.from(bytes).toString('utf8') }),
    isVisible: id => id === visibleId,
    requestFrame: cb => frames.push(cb),
    setTimer: cb => { timers.push(cb); return timers.length; },
    clearTimer: () => {},
    backgroundIntervalMs: 80,
  });

  batcher.push('a', Buffer.from('foo'));
  batcher.push('a', Buffer.from('bar'));
  assert.equal(written.length, 0);
  assert.equal(frames.length, 1, '同帧多块输出合并为一次 rAF');
  frames.shift()();
  assert.deepEqual(written, [{ id: 'a', text: 'foobar' }]);

  batcher.push('bg', Buffer.from('1'));
  batcher.push('bg', Buffer.from('2'));
  assert.equal(written.length, 1, '后台终端不抢占当前动画帧');
  assert.equal(batcher.pendingCount('bg'), 2);
  // 切到 bg 时立即 flush
  batcher.flush('bg');
  assert.deepEqual(written.at(-1), { id: 'bg', text: '12' });
  assert.equal(batcher.pendingCount('bg'), 0);
});

test('标签页置顶排序、关闭其他保护置顶与 ⌘⇧T 撤销栈上限', () => {
  let stack = [];
  for (let i = 1; i <= 12; i += 1) {
    stack = pushClosedTab(stack, { cwd: `/p/${i}`, name: `T${i}`, autoCmd: 'claude', closedAt: i });
  }
  assert.equal(stack.length, 10);
  const { entry, rest } = popClosedTab(stack);
  assert.equal(entry.name, 'T12');
  assert.equal(rest.length, 9);

  const pins = new Set(['t3', 't1']);
  assert.deepEqual(orderTabsWithPins(['t1', 't2', 't3', 't4'], pins), ['t1', 't3', 't2', 't4']);
  assert.deepEqual(filterClosableOtherTabs(['t1', 't2', 't3', 't4'], 't2', pins), ['t4']);
});
