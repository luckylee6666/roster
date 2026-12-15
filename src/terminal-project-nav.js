import { normalizeCliToolName } from './session-restore-utils.js';
import { switcherGroups } from './terminal-switcher.js';

export function preferredProjectTerminal(rows) {
  return rows.find(row => row.active) || rows.reduce((recent, row) =>
    !recent || row.lastUsed > recent.lastUsed ? row : recent, null);
}

/** 选出同项目适合并排分屏的最多 4 个会话 ID：优先仍在跑的，且把指定/当前会话排第一位。 */
export function sessionsForProjectSplit(group, preferredId = '') {
  const source = Array.isArray(group?.allRows)
    ? group.allRows
    : (Array.isArray(group?.rows) ? group.rows : []);
  const live = source.filter(row => {
    const status = String(row?.status || '').toLowerCase();
    return Boolean(row?.id) && status !== 'exited' && status !== 'failed';
  });
  const pool = live.length >= 2 ? live : source.filter(row => Boolean(row?.id));
  const lead = (preferredId && pool.find(row => row.id === preferredId))
    || pool.find(row => row.active)
    || null;
  const ids = [];
  if (lead?.id) ids.push(lead.id);
  for (const row of pool) {
    if (!row?.id || ids.includes(row.id)) continue;
    ids.push(row.id);
    if (ids.length >= 4) break;
  }
  return ids;
}

/** 返回下一个冒黄点（等待用户回复）的运行中会话 ID；没有时返回空串。 */
export function nextAttentionSessionId(rows, currentActiveId = '') {
  const waiting = (Array.isArray(rows) ? rows : []).filter(row => (
    row?.id && row.attention === true && String(row.status || '').toLowerCase() === 'running'
  ));
  if (!waiting.length) return '';
  const idx = waiting.findIndex(row => row.id === currentActiveId);
  return idx >= 0 ? waiting[(idx + 1) % waiting.length].id : waiting[0].id;
}

/** 在有序会话 ID 列表里按方向（-1 / +1）循环切相邻会话。 */
export function adjacentSessionId(ids, currentActiveId = '', delta = 1) {
  const list = (Array.isArray(ids) ? ids : []).filter(Boolean);
  if (!list.length) return '';
  const step = Number(delta) < 0 ? -1 : 1;
  const idx = list.indexOf(currentActiveId);
  if (idx < 0) return step > 0 ? list[0] : list[list.length - 1];
  return list[(idx + step + list.length) % list.length];
}

/** 侧栏筛选框 ↑/↓ 选中索引步进。 */
export function stepSidebarSearchIndex(current, count, delta) {
  const total = Math.max(0, Number(count) || 0);
  if (!total) return -1;
  const step = Number(delta) < 0 ? -1 : 1;
  if (current < 0 || current >= total) return step > 0 ? 0 : total - 1;
  return (current + step + total) % total;
}

/** 统计当前项目行里各家 CLI 仍在运行的会话数，用于右键快选菜单区分「新开第二个」与「首次拉起」。 */
export function runningGroupToolCounts(rows) {
  const counts = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const status = String(row?.status || '').toLowerCase();
    if (status === 'exited' || status === 'failed') continue;
    const tool = normalizeCliToolName(row?.tool);
    if (!tool || tool === 'shell') continue;
    counts.set(tool, (counts.get(tool) || 0) + 1);
  }
  return counts;
}

/** 构造运行中会话行右键菜单所需的项目/目录目标；未登记目录也能在原 cwd 追加 CLI。 */
export function runningGroupContextTarget(group, registeredProject = null) {
  const cwd = String(registeredProject?.localPath || group?.cwd || '').trim();
  const label = String(group?.label || '').trim();
  const registered = Boolean(registeredProject && registeredProject.id);
  const name = registered
    ? String(registeredProject.name || label).trim()
    : (cwd ? label : '');
  const heading = registered
    ? String(registeredProject.name || label || cwd).trim()
    : (label || cwd || '独立终端');
  return {
    id: registered ? String(registeredProject.id) : '',
    name,
    heading,
    localPath: cwd,
    registered,
    group: group || null,
    runningToolCounts: runningGroupToolCounts(group?.allRows || group?.rows),
  };
}

function terminalChip(row, group) {
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.dataset.id = row.id;
  chip.className = 'term-tab-tool term-project-chip';
  if (/^[\w-]+$/.test(row.tool)) chip.classList.add(`tool-${row.tool}`);
  const waiting = Boolean(row.attention && row.status === 'running');
  chip.classList.toggle('is-full-access', Boolean(row.fullAccess));
  chip.classList.toggle('is-waiting', waiting);
  chip.dataset.status = row.status;
  chip.setAttribute('aria-pressed', String(row.active));
  const suffix = group.counts.get(row.tool) > 1 ? ` ${row.index}` : '';
  chip.textContent = `${row.tool}${suffix}`;
  const status = { exited: '已结束', failed: '启动失败', running: waiting ? '待处理' : '运行中' };
  chip.title = [row.name, chip.textContent, status[row.status], row.fullAccess ? '完全访问' : ''].filter(Boolean).join(' · ');
  chip.setAttribute('aria-label', chip.title);
  return chip;
}

function projectLine(group) {
  const line = document.createElement('div');
  line.className = 'term-project-line';
  line.dataset.cwd = group.cwd;
  const target = preferredProjectTerminal(group.rows);
  line.classList.toggle('is-current', Boolean(target.active));
  const project = document.createElement('button');
  project.type = 'button';
  project.className = 'term-project-name';
  project.dataset.id = target.id;
  const label = document.createElement('span');
  label.textContent = !group.cwd && group.rows.length === 1 ? target.name : group.label;
  project.title = [label.textContent, group.cwd, '右键新增 CLI 会话'].filter(Boolean).join('\n');
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 16 16');
  icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(icon.namespaceURI, 'path');
  path.setAttribute('d', target.active || !group.cwd
    ? 'm3 4.5 3.5 3.5L3 11.5M8.5 11.5H13'
    : 'M2 4.3c0-.7.5-1.2 1.2-1.2h3.1l1.5 1.8h5c.7 0 1.2.5 1.2 1.2v5.6c0 .7-.5 1.2-1.2 1.2H3.2c-.7 0-1.2-.5-1.2-1.2z');
  icon.append(path);
  project.append(icon, label);
  const tools = document.createElement('div');
  tools.className = 'term-project-tools';
  tools.append(...group.rows.map(row => terminalChip(row, group)));
  line.append(project, tools);
  return line;
}

export function createTerminalProjectNav({
  nav,
  section = null,
  list,
  input,
  count,
  getRows,
  activate,
  onContextMenu = null,
  onMiddleClick = null,
  onJumpAttention = null,
  attentionShortcut = '',
  onFilterChange = null,
  getSearchTargets = null,
}) {
  let rendered = '';
  let renderedGroups = new Map();
  let kbdIndex = -1;
  let highlightedEl = null;
  const unified = Boolean(section);

  function clearSearchHighlight() {
    if (highlightedEl) {
      highlightedEl.classList.remove('is-kbd-selected');
      highlightedEl = null;
    }
    kbdIndex = -1;
  }

  function searchTargets() {
    if (typeof getSearchTargets === 'function') {
      return (getSearchTargets() || []).filter(Boolean);
    }
    const items = [...(list.querySelectorAll?.('button.term-project-name[data-id]') || [])];
    if (items.length) return items;
    const first = list.querySelector?.('button[data-id]');
    return first ? [first] : [];
  }

  function applySearchHighlight(index, { scroll = false } = {}) {
    const targets = searchTargets();
    if (highlightedEl) {
      highlightedEl.classList.remove('is-kbd-selected');
      highlightedEl = null;
    }
    if (!targets.length || index < 0 || index >= targets.length) {
      kbdIndex = -1;
      return null;
    }
    kbdIndex = index;
    const target = targets[kbdIndex];
    const row = target.closest?.('.term-project-line, .ws-project-row') || target;
    row.classList?.add('is-kbd-selected');
    highlightedEl = row;
    if (scroll) {
      try { row.scrollIntoView?.({ block: 'nearest' }); } catch (_) {}
    }
    return target;
  }

  function syncSearchHighlight() {
    const hasQuery = Boolean(String(input.value || '').trim());
    if (!hasQuery) {
      clearSearchHighlight();
      return;
    }
    const targets = searchTargets();
    if (!targets.length) {
      clearSearchHighlight();
      return;
    }
    const nextIdx = kbdIndex >= 0 && kbdIndex < targets.length ? kbdIndex : 0;
    applySearchHighlight(nextIdx);
  }

  function refresh(visible) {
    if (!unified) {
      nav.hidden = !visible;
      if (!visible) { input.value = ''; rendered = ''; renderedGroups = new Map(); clearSearchHighlight(); return; }
    }
    const rows = getRows();
    if (unified) {
      section.hidden = !rows.length;
      if (!rows.length) {
        rendered = '';
        renderedGroups = new Map();
        list.replaceChildren();
        count.textContent = '';
        count.classList.remove('is-waiting');
        if ('disabled' in count) count.disabled = true;
        count.title = '';
        return;
      }
    } else {
      input.parentElement.hidden = rows.length < 7;
      if (input.parentElement.hidden) input.value = '';
    }
    const key = JSON.stringify([input.value, rows]);
    if (key === rendered) return;
    rendered = key;
    const allGroupsByCwd = input.value.trim()
      ? new Map(switcherGroups(rows, '').map(group => [group.cwd, group]))
      : null;
    const groups = switcherGroups(rows, input.value);
    renderedGroups = new Map(groups.map(group => [
      group.cwd,
      allGroupsByCwd
        ? { ...group, allRows: allGroupsByCwd.get(group.cwd)?.rows || group.rows }
        : group,
    ]));
    const pending = rows.filter(row => row.attention && row.status === 'running').length;
    count.textContent = pending ? `${pending} 待处理` : String(rows.length);
    count.classList.toggle('is-waiting', pending > 0);
    if ('disabled' in count) count.disabled = pending <= 0;
    count.title = pending > 0
      ? `跳到下一个待处理终端${attentionShortcut ? `（${attentionShortcut}）` : ''}`
      : '';
    const focused = list.contains(document.activeElement) ? document.activeElement : null;
    list.replaceChildren(...groups.map(projectLine));
    if (!groups.length) {
      const empty = document.createElement('div');
      empty.className = 'switcher-empty';
      empty.textContent = '没有匹配的终端';
      list.append(empty);
    }
    if (focused) {
      const replacement = [...list.querySelectorAll('button')].find(el => el.dataset.id === focused.dataset.id && el.classList[0] === focused.classList[0]);
      replacement?.focus({ preventScroll: true });
    }
    if (document.activeElement === input && String(input.value || '').trim()) {
      syncSearchHighlight();
    }
  }
  count.addEventListener('click', event => {
    if (!count.classList.contains('is-waiting') || typeof onJumpAttention !== 'function') return;
    event.preventDefault();
    event.stopPropagation();
    onJumpAttention();
  });
  list.addEventListener('click', event => {
    const button = event.target.closest('button[data-id]');
    if (button) activate(button.dataset.id, event);
  });
  list.addEventListener('mousedown', event => {
    if (event.button !== 1 || typeof onMiddleClick !== 'function') return;
    const chip = event.target?.closest?.('button.term-project-chip[data-id]');
    if (chip) event.preventDefault();
  });
  list.addEventListener('auxclick', event => {
    if (event.button !== 1 || typeof onMiddleClick !== 'function') return;
    const chip = event.target?.closest?.('button.term-project-chip[data-id]');
    if (!chip) return;
    event.preventDefault();
    event.stopPropagation();
    onMiddleClick(chip.dataset.id, event);
  });
  list.addEventListener('contextmenu', event => {
    if (typeof onContextMenu !== 'function') return;
    const line = event.target?.closest?.('.term-project-line');
    if (!line) return;
    const group = renderedGroups.get(line.dataset.cwd ?? '');
    if (!group) return;
    const chip = event.target?.closest?.('button.term-project-chip[data-id]');
    const row = chip ? group.rows.find(item => item.id === chip.dataset.id) || null : null;
    event.preventDefault();
    event.stopPropagation();
    onContextMenu({ group, row, x: event.clientX, y: event.clientY, line, event });
  });
  input.addEventListener('input', () => {
    refresh(true);
    onFilterChange?.(input.value);
    kbdIndex = -1;
    syncSearchHighlight();
  });
  input.addEventListener('blur', () => {
    clearSearchHighlight();
  });
  input.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const targets = searchTargets();
      if (!targets.length) return;
      event.preventDefault();
      const next = stepSidebarSearchIndex(kbdIndex, targets.length, event.key === 'ArrowDown' ? 1 : -1);
      applySearchHighlight(next, { scroll: true });
      return;
    }
    if (event.key === 'Enter') {
      const targets = searchTargets();
      const chosen = (kbdIndex >= 0 && kbdIndex < targets.length) ? targets[kbdIndex] : targets[0];
      if (!chosen) return;
      event.preventDefault();
      chosen.click();
      if (input.value) {
        input.value = '';
        refresh(true);
        onFilterChange?.('');
      }
      clearSearchHighlight();
      input.blur?.();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      input.value = '';
      clearSearchHighlight();
      refresh(true);
      onFilterChange?.('');
      input.blur?.();
    }
  });
  return { refresh, syncSearchHighlight };
}
