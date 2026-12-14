import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const html = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const page = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
const rust = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

test('右栏会话区列出各家历史会话并支持续接指定 ID', () => {
  assert.match(page, /id="session-rail"/);
  assert.match(page, /id="session-rail-filter"/);
  assert.match(html, /list_project_sessions/);
  assert.match(html, /resumeCliCommand\(session\.tool, session\.id\)/);
  assert.match(html, /createSession\(\{ cwd: project\.localPath, name: project\.name, autoCmd \}\)/);
  assert.match(html, /function openHistorySession/);
  assert.match(rust, /list_project_sessions/);
  assert.match(styles, /\.session-rail-row:hover/);
});

test('历史会话支持搜索、预览、删除，并与运行中标签对齐', () => {
  assert.match(html, /filterHistoryGroups/);
  assert.match(html, /preview_project_session/);
  assert.match(html, /delete_project_session/);
  assert.match(html, /运行中/);
  assert.match(html, /session\.runningId && sessions\.has\(session\.runningId\)/);
  assert.match(page, /id="session-preview-overlay"/);
  assert.match(rust, /preview_project_session/);
  assert.match(rust, /delete_project_session/);
  assert.match(styles, /\.session-rail-action-btn/);
});

test('移除写死三家的开一套与重复的恢复现场按钮，保留灵活的开协作', () => {
  assert.doesNotMatch(html, /class="action-btn kit-btn"/);
  assert.doesNotMatch(html, /class="action-btn context-btn"/);
  assert.match(html, /class="ws-cli-orchestra"/);
  assert.match(page, /data-action="orchestra"/);
  assert.match(html, /PROJECT_KIT_LAYOUT/);
});

test('打开任一 CLI 先聚焦运行中标签，否则续接最近会话，没有历史才新开', () => {
  assert.match(html, /function fetchProjectSessions/);
  assert.match(html, /launchCommandForProjectTool/);
  assert.match(html, /isRailCliTool\(tool\)/);
  assert.match(html, /findRunningProjectTool\(listLiveTerminals\(\), p\.localPath, tool\)/);
  assert.match(html, /name: p\.name/);
  assert.match(html, /name: project\.name/);
});
