import assert from 'node:assert/strict';
import test from 'node:test';
import { preferredProjectTerminal } from '../src/terminal-project-nav.js';
import { switcherGroups } from '../src/terminal-switcher.js';

const rows = [
  { id: 'a', project: '直播', cwd: '/studio/live', name: '排版', tool: 'agy' },
  { id: 'b', project: '直播', cwd: '/tools/live', name: '构建', tool: 'claude' },
  { id: 'c', project: '直播', cwd: '/studio/live', name: '字幕', tool: 'agy' },
  { id: 'd', project: '', cwd: '', name: '终端 4', tool: '' },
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
