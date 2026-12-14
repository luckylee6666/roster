import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const page = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
const switcherStyles = readFileSync(new URL('../src/terminal-switcher.css', import.meta.url), 'utf8');

test('主工作台左栏集成项目操作与底部代理/手机远程，顶栏不再有旧白页与抽屉按钮', () => {
  assert.doesNotMatch(page, /id="development-surface"/);
  assert.doesNotMatch(page, /id="conversation-surface"/);
  assert.doesNotMatch(page, /id="terminal-fab"/);
  assert.doesNotMatch(page, /id="terminal-collapse-btn"/);
  assert.doesNotMatch(page, /id="terminal-maximize-btn"/);
  assert.doesNotMatch(page, /id="server-manage-entry"/);
  assert.doesNotMatch(page, /id="export-btn"/);

  assert.match(page, /id="terminal-sidebar-btn"/);
  assert.match(page, /id="terminal-projects-tab"/);
  assert.match(page, /id="add-btn"[\s\S]*?<span>新建项目<\/span>/);
  assert.match(page, /id="scan-btn"[\s\S]*?<span>扫描导入<\/span>/);
  assert.match(page, /id="proxy-settings-entry"[\s\S]*?id="proxy-switch-dot"/);
  assert.match(page, /id="remote-entry"[\s\S]*?id="remote-switch-dot"/);
  assert.match(switcherStyles, /\.ws-sidebar-foot\s*\{/);
  assert.match(switcherStyles, /\.projects-hub\s*\{/);
  assert.match(switcherStyles, /\.ws-cli-split\s*\{/);
});
