// Roster 手机远程终端：镜像查看并控制电脑端已打开的终端会话。
import { createTerminalPanel } from '/app/terminal.js';

const $ = id => document.getElementById(id);
const shell = window.RosterApp && typeof window.RosterApp.openConnect === 'function' ? window.RosterApp : null;
const PIN_KEY = 'vibe-remote-pin';
const ICON = {
  terminal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M7.5 9.5l3 2.5-3 2.5M13 15h3.5"/></svg>',
  chev: '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
};

const storage = {
  get(key) { try { return localStorage.getItem(key); } catch (_) { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch (_) {} },
  remove(key) { try { localStorage.removeItem(key); } catch (_) {} },
};

let pin = '';
let view = 'login';
let toastTimer = null;

function showToast(text) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2400);
}

function setConn(state) {
  const conn = $('conn');
  const label = { on: '已连接', connecting: '连接中', off: '已断开' };
  conn.dataset.state = state;
  $('connText').textContent = label[state] || '未连接';
}

function setView(next, { title = 'Roster 远程终端', sub = '', back = false, action = false, conn = false } = {}) {
  view = next;
  ['loginView', 'terminalsView', 'terminalView'].forEach(id => {
    $(id).classList.toggle('active', id === `${next}View`);
  });
  $('barTitle').textContent = title;
  $('barSub').textContent = sub;
  $('backBtn').hidden = !back;
  $('barAction').hidden = !action;
  $('conn').hidden = !conn;
}

const terminalPanel = createTerminalPanel({
  getPin: () => pin,
  setConn,
  onAuthError: () => {
    terminalPanel.close();
    storage.remove(PIN_KEY);
    pin = '';
    $('loginErr').textContent = 'PIN 已失效，请重新输入';
    setView('login');
  },
});

function renderTerminals(items) {
  const body = $('terminalsBody');
  body.replaceChildren();
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.innerHTML = `${ICON.terminal}<div>电脑端还没有打开的终端</div>`;
    body.appendChild(empty);
    return;
  }
  const sorted = [...items].sort((a, b) => Number(Boolean(b.attention)) - Number(Boolean(a.attention)));
  const waitingCount = sorted.filter(item => item.attention).length;
  const heading = document.createElement('div');
  heading.className = 'section-title';
  heading.textContent = waitingCount
    ? `打开的终端 · ${sorted.length}（${waitingCount} 待处理）`
    : `打开的终端 · ${sorted.length}`;
  const group = document.createElement('div');
  group.className = 'group';
  sorted.forEach(item => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = item.attention ? 'row is-waiting' : 'row';
    const icon = document.createElement('span');
    icon.className = 'term-icon';
    icon.innerHTML = ICON.terminal;
    const main = document.createElement('div');
    main.className = 'row-main';
    const title = document.createElement('div');
    title.className = 'row-title';
    title.textContent = item.name || item.id;
    const sub = document.createElement('div');
    sub.className = 'row-sub';
    sub.textContent = item.tool || 'shell';
    main.append(title, sub);
    row.append(icon, main);
    if (item.attention || item.busy) {
      const badge = document.createElement('span');
      badge.className = item.attention ? 'row-badge is-waiting' : 'row-badge is-busy';
      badge.textContent = item.attention ? '待处理' : '运行中';
      row.append(badge);
    }
    const chev = document.createElement('span');
    chev.innerHTML = ICON.chev;
    row.append(chev.firstChild);
    row.addEventListener('click', () => void openTerminal(item));
    group.appendChild(row);
  });
  body.append(heading, group);
}

async function loadTerminals() {
  try {
    const items = await terminalPanel.list();
    setView('terminals', { title: '打开的终端', action: true });
    renderTerminals(items);
  } catch (error) {
    showToast(error?.message || '读取终端列表失败');
  }
}

async function openTerminal(item) {
  setView('terminal', {
    title: item.name || item.id,
    sub: item.tool || 'shell',
    back: true,
    conn: true,
  });
  try {
    await terminalPanel.open(item.id);
  } catch (error) {
    showToast(error?.message || '打开终端失败');
    await loadTerminals();
  }
}

async function login(value) {
  const cleaned = String(value || '').replace(/\D/g, '').slice(0, 6);
  if (cleaned.length !== 6) {
    $('loginErr').textContent = '请输入 6 位数字 PIN';
    return;
  }
  $('pinBtn').disabled = true;
  $('loginErr').textContent = '';
  pin = cleaned;
  try {
    const items = await terminalPanel.list();
    storage.set(PIN_KEY, pin);
    setView('terminals', { title: '打开的终端', action: true });
    renderTerminals(items);
  } catch (error) {
    pin = '';
    $('loginErr').textContent = error?.message || '连接失败';
  } finally {
    $('pinBtn').disabled = false;
  }
}

$('pinBtn').addEventListener('click', () => void login($('pinInput').value));
$('pinInput').addEventListener('keydown', event => {
  if (event.key === 'Enter') void login($('pinInput').value);
});
$('backBtn').addEventListener('click', () => {
  if (view === 'terminal') {
    terminalPanel.close();
    void loadTerminals();
  }
});
$('barAction').addEventListener('click', () => {
  if (view === 'terminals') void loadTerminals();
});
if (shell) {
  $('switchHostBtn').hidden = false;
  $('switchHostBtn').addEventListener('click', () => shell.openConnect());
}

const params = new URLSearchParams(location.search);
const urlPin = params.get('k') || params.get('pin');
if (urlPin) {
  history.replaceState(null, '', location.pathname);
  $('pinInput').value = urlPin;
  void login(urlPin);
} else {
  const saved = storage.get(PIN_KEY);
  if (saved) {
    $('pinInput').value = saved;
    void login(saved);
  }
}
