import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { NATIVE_ESC_OVERLAY_SELECTORS } from '../src/native-esc-utils.js';

const mainJs = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
const mobileJs = readFileSync(new URL('../src-tauri/mobile/main.js', import.meta.url), 'utf8');
const mobileHtml = readFileSync(new URL('../src-tauri/mobile/index.html', import.meta.url), 'utf8');
const mobileTerm = readFileSync(new URL('../src-tauri/mobile/terminal.js', import.meta.url), 'utf8');

test('右侧 Git 改动与 Diff 批注回灌功能已完整接入 HTML 与 main.js', () => {
  assert.match(html, /id="tree-tab-changes"/);
  assert.match(html, /id="tree-changes-body"/);
  assert.match(html, /id="file-preview-diff"/);
  assert.match(html, /id="diff-review-send"/);
  assert.match(mainJs, /invoke\('git_file_diff'/);
  assert.match(mainJs, /formatDiffAnnotationsPrompt\(/);
  assert.match(mainJs, /function sendDiffReviewNotesToTerminal\(\)/);
});

test('终端智能链接、⌘F 终端内查找与剪贴板截图粘贴已完整接入', () => {
  assert.ok(NATIVE_ESC_OVERLAY_SELECTORS.includes('#term-find-bar:not([hidden])'));
  assert.match(html, /id="term-find-bar"/);
  assert.match(mainJs, /term\.registerLinkProvider\(/);
  assert.match(mainJs, /parseTerminalLineLinks\(/);
  assert.match(mainJs, /openPreviewAtLine\(/);
  assert.match(mainJs, /invoke\('save_clipboard_image'/);
  assert.match(mainJs, /function openTerminalFind\(\)/);
});

test('标签页安全网（⌘⇧T 重开、置顶、自定义重命名弹窗、重启与 Worktree）未用浏览器原生弹窗', () => {
  assert.doesNotMatch(mainJs, /\bwindow\.(alert|confirm|prompt)\s*\(/);
  assert.match(html, /id="tab-rename-overlay"/);
  assert.match(html, /id="worktree-overlay"/);
  assert.match(mainJs, /function reopenLastClosedTab\(\)/);
  assert.match(mainJs, /function togglePinSession\(/);
  assert.match(mainJs, /function openTabRenameModal\(/);
  assert.match(mainJs, /async function restartSession\(/);
  assert.match(mainJs, /invoke\('git_worktree_list'/);
  assert.match(mainJs, /invoke\('git_worktree_create'/);
  assert.match(mainJs, /invoke\('git_worktree_remove'/);
});

test('高吞吐终端输出批处理、快速首字就绪与手机端待处理排序与快捷键对齐', () => {
  assert.match(mainJs, /createTerminalOutputBatcher\(/);
  assert.match(mainJs, /terminalOutputBatcher\.push\(/);
  assert.match(mainJs, /terminalOutputBatcher\.flush\(id\)/);
  assert.match(mainJs, /terminalOutputBatcher\.drop\(id\)/);
  assert.match(mainJs, /session\.readyPromise \|\| new Promise/);
  assert.match(mobileJs, /Number\(Boolean\(b\.attention\)\) - Number\(Boolean\(a\.attention\)\)/);
  assert.match(mobileHtml, /data-k="shifttab"/);
  assert.match(mobileHtml, /data-k="ctrld"/);
  assert.match(mobileTerm, /shifttab:/);
  assert.match(mobileTerm, /ctrld:/);
});
