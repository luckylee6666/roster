import test from 'node:test';
import assert from 'node:assert/strict';

import {
  composePromptWithReviewNotes,
  parseUnifiedDiff,
  removeReviewNote,
  upsertReviewNote,
} from '../src/conversation-diff-utils.js';
import {
  enqueueProjectFollowUp,
  projectFollowUps,
  removeProjectFollowUp,
  shiftProjectFollowUp,
  shouldAutoDispatchFollowUp,
} from '../src/conversation-queue-utils.js';

test('parseUnifiedDiff 解析新旧行号并统计增删行数', () => {
  const patch = [
    'diff --git a/src/app.js b/src/app.js',
    'index 1111111..2222222 100644',
    '--- a/src/app.js',
    '+++ b/src/app.js',
    '@@ -10,3 +10,4 @@ function demo() {',
    ' const keep = true;',
    '-const oldVal = 1;',
    '+const newVal = 2;',
    '+const extra = 3;',
    ' return keep;',
  ].join('\n');

  const parsed = parseUnifiedDiff(patch);
  assert.equal(parsed.additions, 2);
  assert.equal(parsed.deletions, 1);
  assert.equal(parsed.hunks.length, 1);
  assert.deepEqual(
    parsed.hunks[0].lines.map(line => [line.kind, line.oldLine, line.newLine, line.text]),
    [
      ['context', 10, 10, 'const keep = true;'],
      ['del', 11, null, 'const oldVal = 1;'],
      ['add', null, 11, 'const newVal = 2;'],
      ['add', null, 12, 'const extra = 3;'],
      ['context', 12, 13, 'return keep;'],
    ],
  );
});

test('行级审阅批注支持同位置覆盖更新、删除与合并成单轮修订提示', () => {
  let state = upsertReviewNote([], {
    path: 'src/app.js',
    side: 'new',
    line: 11,
    code: 'const newVal = 2;',
    comment: '这里请改成常量配置',
  });
  assert.equal(state.ok, true);
  state = upsertReviewNote(state.notes, {
    path: 'src/app.js',
    side: 'new',
    line: 11,
    code: 'const newVal = 2;',
    comment: '改成从入参读取并补空值兜底',
  });
  assert.equal(state.updated, true);
  assert.equal(state.notes.length, 1);

  state = upsertReviewNote(state.notes, {
    path: 'src/app.js',
    side: 'old',
    line: 11,
    code: 'const oldVal = 1;',
    comment: '确认旧调用点都已迁移',
  });
  assert.equal(state.notes.length, 2);

  const prompt = composePromptWithReviewNotes('顺便跑一下测试', state.notes);
  assert.match(prompt, /^顺便跑一下测试\n\n代码审阅批注：/);
  assert.match(prompt, /1\. `src\/app\.js` 第 11 行（`const newVal = 2;`）：改成从入参读取并补空值兜底/);
  assert.match(prompt, /2\. `src\/app\.js` 原第 11 行（已删除行）（`const oldVal = 1;`）：确认旧调用点都已迁移/);

  const remaining = removeReviewNote(state.notes, 'src/app.js:new:11');
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].side, 'old');
});

test('待发消息队列按项目隔离，且仅在上一轮正常完成时自动接力发送', () => {
  const queues = new Map();
  assert.equal(enqueueProjectFollowUp(queues, 'proj-a', { text: '   ' }).ok, false);

  const first = enqueueProjectFollowUp(queues, 'proj-a', { id: 'q1', text: '第一条补充' });
  const second = enqueueProjectFollowUp(queues, 'proj-a', { id: 'q2', text: '第二条补充' });
  enqueueProjectFollowUp(queues, 'proj-b', { id: 'qb', text: 'B 项目的消息' });

  assert.equal(first.ok && second.ok, true);
  assert.equal(projectFollowUps(queues, 'proj-a').length, 2);
  assert.equal(projectFollowUps(queues, 'proj-b').length, 1);

  const removed = removeProjectFollowUp(queues, 'proj-a', 'q1');
  assert.equal(removed?.text, '第一条补充');
  const next = shiftProjectFollowUp(queues, 'proj-a');
  assert.equal(next?.id, 'q2');
  assert.equal(projectFollowUps(queues, 'proj-a').length, 0);
  assert.equal(projectFollowUps(queues, 'proj-b').length, 1, '不能影响其他项目的排队消息');

  assert.equal(shouldAutoDispatchFollowUp('completed', { status: 'completed', error: '', approval: null }), true);
  assert.equal(shouldAutoDispatchFollowUp('error', { status: 'failed', error: 'boom', approval: null }), false);
  assert.equal(shouldAutoDispatchFollowUp('cancelled', { status: 'cancelled', error: '', approval: null }), false);
  assert.equal(shouldAutoDispatchFollowUp('completed', { status: 'completed', error: '', approval: { id: 'a1' } }), false);
});
