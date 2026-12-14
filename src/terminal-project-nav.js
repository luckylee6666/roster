import { switcherGroups } from './terminal-switcher.js';

export function preferredProjectTerminal(rows) {
  return rows.find(row => row.active) || rows.reduce((recent, row) =>
    !recent || row.lastUsed > recent.lastUsed ? row : recent, null);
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
  const target = preferredProjectTerminal(group.rows);
  line.classList.toggle('is-current', Boolean(target.active));
  const project = document.createElement('button');
  project.type = 'button';
  project.className = 'term-project-name';
  project.dataset.id = target.id;
  const label = document.createElement('span');
  label.textContent = !group.cwd && group.rows.length === 1 ? target.name : group.label;
  project.title = [label.textContent, group.cwd].filter(Boolean).join('\n');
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

export function createTerminalProjectNav({ nav, section = null, list, input, count, getRows, activate, onFilterChange = null }) {
  let rendered = '';
  const unified = Boolean(section);
  function refresh(visible) {
    if (!unified) {
      nav.hidden = !visible;
      if (!visible) { input.value = ''; rendered = ''; return; }
    }
    const rows = getRows();
    if (unified) {
      section.hidden = !rows.length;
      if (!rows.length) {
        rendered = '';
        list.replaceChildren();
        count.textContent = '';
        count.classList.remove('is-waiting');
        return;
      }
    } else {
      input.parentElement.hidden = rows.length < 7;
      if (input.parentElement.hidden) input.value = '';
    }
    const key = JSON.stringify([input.value, rows]);
    if (key === rendered) return;
    rendered = key;
    const groups = switcherGroups(rows, input.value);
    const pending = rows.filter(row => row.attention && row.status === 'running').length;
    count.textContent = pending ? `${pending} 待处理` : String(rows.length);
    count.classList.toggle('is-waiting', pending > 0);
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
  }
  list.addEventListener('click', event => {
    const button = event.target.closest('button[data-id]');
    if (button) activate(button.dataset.id);
  });
  input.addEventListener('input', () => {
    refresh(true);
    onFilterChange?.(input.value);
  });
  input.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter') {
      const firstRunning = list.querySelector('button[data-id]');
      if (firstRunning) firstRunning.click();
    }
    if (event.key === 'Escape') {
      input.value = '';
      refresh(true);
      onFilterChange?.('');
    }
  });
  return { refresh };
}
