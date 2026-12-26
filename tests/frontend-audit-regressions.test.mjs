import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { NATIVE_ESC_OVERLAY_SELECTORS, isNativeEscOverlayOpen } from '../src/native-esc-utils.js';

const mainJs = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const stylesCss = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const switcherCss = readFileSync(new URL('../src/terminal-switcher.css', import.meta.url), 'utf8');

test('WebGL 上下文丢失恢复依赖 session.id 与同实例校验，避免恢复路径失效', () => {
  assert.match(mainJs, /const session = \{\s*id,\s*term,/);
  assert.match(mainJs, /sessions\.get\(session\.id\) !== session/);
});

test('未保存文件编辑守卫覆盖项目总览切换、分屏切换、套件布局、移至废纸篓与延迟关闭预览', () => {
  assert.match(mainJs, /function canSwitchToProjectsView\(\)[\s\S]{0,600}isFileEditorDirty\(\)/);
  assert.match(mainJs, /function setCenterView\(view\)[\s\S]{0,300}!canSwitchToProjectsView\(\)/);
  assert.match(mainJs, /function setCenterView\(view\)[\s\S]{0,800}closePreview\(true\)/);
  assert.match(mainJs, /function applyProjectKitLayout\(sessionIds, force = false\)[\s\S]{0,600}isFileEditorDirty\(\)/);
  assert.match(mainJs, /function setTerminalPaneLayout\(layout, force = false\)[\s\S]{0,600}isFileEditorDirty\(\)/);
  assert.match(mainJs, /action === 'trash'[\s\S]{0,900}isFileEditorDirty\(\)/);
  // closeSession 不能在 backend 关闭确认之前过早抹掉未保存编辑
  const closeFn = mainJs.match(/async function closeSession\(id\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(closeFn.length > 0);
  assert.doesNotMatch(closeFn, /closePreview\(true\)/);
});

test('确认弹窗在执行异步回调前即收起，避免阻塞界面或误关链式二次确认', () => {
  const fn = mainJs.match(/async function doDelete\(\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(fn.length > 0);
  const hideIdx = fn.indexOf("el.confirm.classList.remove('active')");
  const awaitIdx = fn.indexOf('await fn()');
  assert.ok(hideIdx > 0 && awaitIdx > hideIdx, '应先隐藏确认框再 await 回调');
  assert.doesNotMatch(fn, /finally\s*\{[\s\S]*closeDel\(\)/);
});

test('Escape 按最顶层浮层逐层关闭，覆盖文件树右键菜单、扫描/片段/远程/DIY，且项目总览视图不吞原生 Esc', () => {
  assert.ok(NATIVE_ESC_OVERLAY_SELECTORS.includes('#tree-context-menu.active'));
  assert.equal(
    isNativeEscOverlayOpen({ querySelector: selector => (selector === '#tree-context-menu.active' ? {} : null) }),
    true,
  );
  // native-esc 在检测浮层前不因 projects 视图提前 return
  const escBlock = mainJs.match(/await listen\('native-esc',[\s\S]*?queueTerminalInput\(activeSession, '\\x1b'\);/)?.[0] || '';
  assert.ok(escBlock.length > 0);
  assert.ok(
    escBlock.indexOf('isNativeEscOverlayOpen(document)') < escBlock.indexOf('if (!developerTerminalVisible()) return;'),
    '原生 Esc 应先处理重命名和浮层，再按终端可见性决定是否透传 \\x1b',
  );
  // document.onkeydown 逐层 return 且覆盖全部模态层
  const onkeydown = mainJs.match(/document\.onkeydown = e => \{[\s\S]*?\n  \};/)?.[0] || '';
  for (const token of ['closeDel(); return;', 'closeTreeCtx(); return;', 'diyCancel(); return;', 'closeScanModal(); return;', 'closeSnippetModal(); return;', 'hideRemotePanel(); return;']) {
    assert.ok(onkeydown.includes(token), `Escape 处理器应逐层关闭并包含 ${token}`);
  }
});

test('macOS 下 Ctrl+K 与 Ctrl+- 不被全局快捷键劫持，且模态框开启时不触发侧栏快搜', () => {
  assert.match(mainJs, /const primaryMod = isMacPlatform[\s\S]{0,140}e\.metaKey && !e\.ctrlKey/);
  assert.match(mainJs, /if \(primaryMod && !e\.shiftKey && \(e\.key === 'k' \|\| e\.key === 'K'\)\)[\s\S]{0,160}\.modal-mask\.active/);
  assert.match(mainJs, /if \(!developerTerminalVisible\(\) \|\| !primaryMod\) return;/);
});

test('项目总览隐藏分屏分隔条与文件预览，文件预览层级高于快捷片段悬浮面板', () => {
  assert.match(switcherCss, /\.terminal-dock\[data-center-view="projects"\] #file-preview/);
  assert.match(switcherCss, /\.terminal-dock\[data-center-view="projects"\] \.terminal-pane-splitter/);
  assert.match(stylesCss, /\.file-preview\s*\{[\s\S]{0,120}z-index:\s*9;/);
});

test('树右键与 CLI 启动档菜单接入浮动层通知、边界夹取及分屏拖拽同步 dock 状态类', () => {
  assert.match(mainJs, /setFloatingUiOpen\('tree-ctx-menu', true\)/);
  assert.match(mainJs, /setFloatingUiOpen\('tree-ctx-menu', false\)/);
  assert.match(mainJs, /setFloatingUiOpen\('cli-launch-menu', true\)/);
  assert.match(mainJs, /setFloatingUiOpen\('cli-launch-menu', false\)/);
  assert.match(mainJs, /setFloatingUiOpen\('projects-hub', true\)/);
  assert.match(mainJs, /termEl\.dock\.classList\.add\('is-pane-resizing'\)/);
  assert.match(mainJs, /termEl\.dock\.classList\.remove\('is-pane-resizing'\)/);
  assert.match(mainJs, /Math\.max\(8, Math\.min\(e\.clientX/);
});

test('主题、手机远程与批量扫描均具备异步防竞态/防重入守卫', () => {
  assert.match(mainJs, /let themeApplyRevision = 0;/);
  assert.match(mainJs, /let remoteOpenRevision = 0;/);
  assert.match(mainJs, /let scanBusy = false;/);
  assert.match(mainJs, /let scanImporting = false;/);
  assert.match(mainJs, /if \(!row\.isConnected\) return;/);
});

test('浅色主题（素笺暖白）覆盖 Markdown、CSV、代码编辑器、字号读数、DIY 选中态与编排芯片', () => {
  for (const selector of [
    '.terminal-dock[data-theme-tone="light"] .file-editor-input',
    '.terminal-dock[data-theme-tone="light"] .markdown-body h1',
    '.terminal-dock[data-theme-tone="light"] .markdown-body pre',
    '.terminal-dock[data-theme-tone="light"] .csv-table th',
    '.terminal-dock[data-theme-tone="light"] #term-font-value',
    '.terminal-dock[data-theme-tone="light"] .term-diy-chip.on',
    '.terminal-dock[data-theme-tone="light"] .orchestra-chip',
  ]) {
    assert.ok(stylesCss.includes(selector), `浅色主题应包含 ${selector}`);
  }
});
