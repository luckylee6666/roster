function valueText(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function span(documentRef, className, text) {
  const node = documentRef.createElement('span');
  node.className = className;
  node.textContent = text;
  return node;
}

function normaliseTool(value) {
  return valueText(value) || 'shell';
}

/**
 * Group rows by their exact cwd and filter only the user-facing fields that
 * belong in the switcher search. Tool indexes are assigned before filtering so
 * duplicate CLI rows keep their identity while the query changes.
 */
export function switcherGroups(rows, query) {
  const words = valueText(query).toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || row.id === null || row.id === undefined) continue;
    const label = valueText(row.project) || '独立终端';
    const cwd = valueText(row.cwd);
    const tool = normaliseTool(row.tool);
    const group = groups.get(cwd) || { label, cwd, rows: [], counts: new Map() };
    groups.set(cwd, group);
    const index = (group.counts.get(tool) || 0) + 1;
    group.counts.set(tool, index);
    const searchable = `${label} ${valueText(row.name)} ${tool}`.toLocaleLowerCase();
    if (words.every(word => searchable.includes(word))) {
      group.rows.push({
        id: valueText(row.id),
        project: valueText(row.project),
        cwd,
        name: valueText(row.name),
        tool,
        attention: row.attention === true,
        status: valueText(row.status).toLowerCase(),
        active: row.active === true,
        fullAccess: row.fullAccess === true,
        pane: row.pane === null || row.pane === undefined || row.pane === '' ? null : row.pane,
        lastUsed: Number(row.lastUsed) || 0,
        index,
      });
    }
  }
  return [...groups.values()].filter(group => group.rows.length);
}

function domId(id) {
  const safe = valueText(id).replace(/[^a-zA-Z0-9_-]+/g, '-');
  return `switcher-option-${safe || 'terminal'}`;
}

function makeOption(documentRef, row, group) {
  const option = documentRef.createElement('div');
  option.className = 'switcher-option';
  option.id = domId(row.id);
  option.dataset.id = row.id;
  option.dataset.status = valueText(row.status).toLowerCase();
  option.dataset.active = String(row.active === true);
  option.dataset.attention = String(row.attention === true);
  option.setAttribute('role', 'option');
  option.tabIndex = -1;

  const badge = span(documentRef, `term-tab-tool switcher-tool tool-${row.tool.toLowerCase().replace(/[^a-z0-9_-]+/g, '-')}`, row.tool);
  if (row.fullAccess) {
    badge.classList.add('is-full-access');
    badge.title = '完全访问';
  }
  option.append(badge);
  if (group.counts.get(row.tool) > 1) option.append(span(documentRef, 'switcher-index', `#${row.index}`));

  const name = valueText(row.name);
  if (name && name !== group.label && name !== row.tool) option.append(span(documentRef, 'switcher-name', name));

  const state = [];
  if (row.active === true) state.push('当前');
  else if (row.pane !== null && row.pane !== undefined && valueText(row.pane) !== '') state.push(`窗格 ${valueText(row.pane)}`);
  else state.push('后台');
  if (row.attention === true) state.push('待处理');
  if (row.status === 'running' && !row.attention) state.push('运行中');
  if (row.status === 'failed') state.push('启动失败');
  if (row.status === 'exited') state.push('已结束');
  option.append(span(documentRef, 'switcher-state', state.join(' · ')));

  if (row.fullAccess) option.append(span(documentRef, 'switcher-access', '完全访问'));
  return option;
}

export function createTerminalSwitcher({ button, panel, input, list, getRows, activate, setFloating } = {}) {
  if (!button || !panel || !input || !list) {
    throw new TypeError('createTerminalSwitcher requires button, panel, input and list');
  }
  const documentRef = button.ownerDocument || panel.ownerDocument || globalThis.document;
  const windowRef = documentRef?.defaultView || globalThis.window;
  if (!documentRef) throw new TypeError('createTerminalSwitcher requires a document');

  let revision = 0;
  let rowsRevision = 0;
  let opening = false;
  let selected = null;
  let options = [];
  let composing = false;

  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  if (list.id) input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', '打开的终端');

  function setExpanded(expanded) {
    button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    input.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  }

  function panelIsVisible() {
    return opening || panel.hidden === false;
  }

  async function floating(open) {
    if (typeof setFloating !== 'function') return true;
    try {
      // Only an explicit false rejects an open. Undefined is useful while the
      // workspace controller is still being installed and is not a rejection.
      return (await setFloating(open)) !== false;
    } catch (_) {
      return false;
    }
  }

  function select(id, scroll = false) {
    selected = id || null;
    input.removeAttribute('aria-activedescendant');
    for (const option of options) {
      const match = option.dataset.id === selected;
      option.setAttribute('aria-selected', String(match));
      option.classList.toggle('is-keyboard-selected', match);
      option.tabIndex = match ? 0 : -1;
      if (match) {
        input.setAttribute('aria-activedescendant', option.id);
        if (scroll) {
          try { option.scrollIntoView({ block: 'nearest' }); } catch (_) {}
        }
      }
    }
  }

  function render(rows, reset = false) {
    const groups = switcherGroups(rows, input.value);
    const fragment = documentRef.createDocumentFragment();
    options = [];
    for (const group of groups) {
      const section = documentRef.createElement('div');
      section.className = 'switcher-group';
      section.dataset.cwd = group.cwd;
      section.setAttribute('role', 'group');
      section.setAttribute('aria-label', group.cwd ? `${group.label}：${group.cwd}` : group.label);
      const head = documentRef.createElement('div');
      head.className = 'switcher-group-head';
      head.title = group.cwd;
      head.append(span(documentRef, 'switcher-project', group.label));
      if (group.cwd) head.append(span(documentRef, 'switcher-path', group.cwd));
      section.append(head);
      for (const row of group.rows) {
        const option = makeOption(documentRef, row, group);
        options.push(option);
        section.append(option);
      }
      fragment.append(section);
    }
    if (!options.length) fragment.append(span(documentRef, 'switcher-empty', input.value ? '没有匹配的终端' : '暂无终端会话'));
    list.replaceChildren(fragment);

    const preserve = !reset && options.some(option => option.dataset.id === selected);
    const preferred = preserve
      ? selected
      : options.find(option => option.dataset.active === 'true')?.dataset.id || options[0]?.dataset.id || null;
    select(preferred);
  }

  function applyRows(rows, request, reset) {
    if (request !== rowsRevision) return;
    render(Array.isArray(rows) ? rows : [], reset);
  }

  function refresh(reset = false) {
    const request = ++rowsRevision;
    let rows;
    try {
      rows = typeof getRows === 'function' ? getRows() : [];
    } catch (_) {
      rows = [];
    }
    if (rows && typeof rows.then === 'function') {
      return Promise.resolve(rows)
        .then(value => applyRows(value, request, reset), () => applyRows([], request, reset));
    }
    applyRows(rows, request, reset);
    return undefined;
  }

  function close({ focus = false } = {}) {
    if (!opening && panel.hidden) return;
    ++revision;
    opening = false;
    panel.hidden = true;
    setExpanded(false);
    void floating(false);
    if (focus) {
      try { button.focus({ preventScroll: true }); } catch (_) { button.focus(); }
    }
  }

  async function open() {
    const token = ++revision;
    opening = true;
    const allowed = await floating(true);
    if (revision !== token) {
      if (allowed) void floating(false);
      return false;
    }
    if (!allowed) {
      opening = false;
      setExpanded(false);
      return false;
    }

    input.value = '';
    panel.hidden = false;
    setExpanded(true);
    const bottom = button.closest?.('.terminal-dock')?.getBoundingClientRect?.().bottom
      || windowRef?.innerHeight
      || 600;
    const panelTop = panel.getBoundingClientRect?.().top || 0;
    panel.style.maxHeight = `${Math.max(80, Math.min(420, bottom - panelTop - 10))}px`;
    opening = false;
    const refreshed = refresh(true);
    if (refreshed && typeof refreshed.then === 'function') await refreshed;
    if (revision !== token || panel.hidden) {
      if (revision === token) close();
      return false;
    }
    input.focus();
    return true;
  }

  function choose(id) {
    if (!id) return;
    close();
    if (typeof activate === 'function') {
      try { void activate(id); } catch (_) {}
    }
  }

  function onButtonClick(event) {
    event.preventDefault();
    if (opening || !panel.hidden) close();
    else void open();
  }

  function onInput() {
    if (composing || !panelIsVisible()) return;
    void refresh(true);
  }

  function onCompositionStart() {
    composing = true;
  }

  function onCompositionEnd() {
    composing = false;
    if (panelIsVisible()) void refresh(true);
  }

  function onKeydown(event) {
    if ((!opening && panel.hidden) || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' || event.code === 'Escape') {
      event.preventDefault();
      close({ focus: true });
      return;
    }
    if (event.target !== input) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      choose(selected);
      return;
    }
    if (options.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const current = options.findIndex(option => option.dataset.id === selected);
      const start = current >= 0 ? current : (event.key === 'ArrowDown' ? -1 : options.length);
      const next = (start + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      select(options[next].dataset.id, true);
    }
  }

  function onListKeydown(event) {
    const option = event.target.closest?.('[role="option"]');
    if (!option || event.isComposing || event.keyCode === 229) return;
    const current = options.indexOf(option);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = (current + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      select(options[next].dataset.id, true);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(option.dataset.id);
    }
  }

  function eventInside(event) {
    const path = event.composedPath?.() || [];
    return path.includes(panel) || path.includes(button)
      || panel.contains(event.target) || button.contains(event.target);
  }

  function dismissOutside(event) {
    if (panelIsVisible() && !eventInside(event)) close();
  }

  button.addEventListener('click', onButtonClick);
  input.addEventListener('input', onInput);
  input.addEventListener('compositionstart', onCompositionStart);
  input.addEventListener('compositionend', onCompositionEnd);
  list.addEventListener('click', event => choose(event.target.closest?.('[role="option"]')?.dataset.id));
  list.addEventListener('keydown', onListKeydown);
  documentRef.addEventListener('keydown', onKeydown, true);
  documentRef.addEventListener('pointerdown', dismissOutside, true);
  documentRef.addEventListener('focusin', dismissOutside, true);
  windowRef?.addEventListener?.('resize', () => close());

  panel.hidden = true;
  setExpanded(false);
  return Object.freeze({ close, refresh });
}
