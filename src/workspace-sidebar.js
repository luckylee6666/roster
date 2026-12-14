export const SIDEBAR_OPEN_KEY = 'term-sidebar-open-v1';
export const SIDEBAR_WIDTH_KEY = 'term-sidebar-width-v1';
export const COLLAPSED_GROUPS_KEY = 'workspace-collapsed-groups-v1';

export const SIDEBAR_DEFAULT_WIDTH = 248;
export const SIDEBAR_MIN_WIDTH = 196;
export const SIDEBAR_MAX_WIDTH = 360;

export function clampSidebarWidth(value) {
  const num = Number.parseInt(value, 10);
  if (!Number.isFinite(num)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, num));
}

export function readSidebarOpen(storage) {
  try {
    return storage?.getItem?.(SIDEBAR_OPEN_KEY) !== '0';
  } catch (_) {
    return true;
  }
}

export function writeSidebarOpen(storage, open) {
  try {
    storage?.setItem?.(SIDEBAR_OPEN_KEY, open ? '1' : '0');
  } catch (_) {}
}

export function readCollapsedGroups(storage) {
  try {
    const raw = JSON.parse(storage?.getItem?.(COLLAPSED_GROUPS_KEY) || '[]');
    if (Array.isArray(raw)) {
      return new Set(raw.filter(item => typeof item === 'string' && item));
    }
  } catch (_) {}
  return new Set();
}

export function writeCollapsedGroups(storage, groups) {
  try {
    storage?.setItem?.(COLLAPSED_GROUPS_KEY, JSON.stringify([...groups]));
  } catch (_) {}
}

export function projectMatchesQuery(project, rawQuery) {
  const query = String(rawQuery || '').trim().toLowerCase();
  if (!query) return true;
  const fields = [
    project?.name,
    project?.localPath,
    project?.group || '未分组',
    project?.description,
    project?.remoteUrl,
  ];
  return fields.some(field => String(field || '').toLowerCase().includes(query));
}

export function groupProjectsForSidebar(projects, { query = '', collapsedGroups = new Set() } = {}) {
  const list = Array.isArray(projects) ? projects : [];
  const trimmed = String(query || '').trim();
  const buckets = new Map();
  for (const project of list) {
    if (!project || !projectMatchesQuery(project, trimmed)) continue;
    const name = String(project.group || '').trim() || '未分组';
    if (!buckets.has(name)) buckets.set(name, []);
    buckets.get(name).push(project);
  }
  const names = [...buckets.keys()].sort((a, b) => (
    a === '未分组' ? 1 : b === '未分组' ? -1 : a.localeCompare(b, 'zh-CN')
  ));
  return names.map(name => {
    const items = buckets.get(name);
    return {
      name,
      count: items.length,
      projects: items,
      collapsed: trimmed ? false : collapsedGroups.has(name),
    };
  });
}

export function recentProjectsForEmptyStage(projects, activityMap = {}, limit = 4) {
  const list = Array.isArray(projects) ? projects.filter(Boolean) : [];
  const cap = Number.isFinite(limit) && limit > 0 ? limit : 4;
  return list
    .map((project, index) => ({
      project,
      index,
      at: Number(activityMap?.[project.id]?.at || 0),
    }))
    .sort((a, b) => (b.at - a.at) || (a.index - b.index))
    .slice(0, cap)
    .map(entry => entry.project);
}

export function sidebarGitSummary(gitInfo) {
  if (!gitInfo || !gitInfo.isRepo || !gitInfo.branch) {
    return { kind: 'none', branch: '', title: '' };
  }
  const dirty = Number(gitInfo.dirty || 0);
  const ahead = Number(gitInfo.ahead || 0);
  const behind = Number(gitInfo.behind || 0);
  const parts = [gitInfo.branch];
  if (dirty > 0) parts.push(`${dirty} 处未提交改动`);
  else parts.push('工作区干净');
  if (ahead > 0) parts.push(`领先 ${ahead}`);
  if (behind > 0) parts.push(`落后 ${behind}`);
  return {
    kind: dirty > 0 ? 'dirty' : 'clean',
    branch: gitInfo.branch,
    title: parts.join(' · '),
  };
}
