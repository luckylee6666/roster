export const SIDEBAR_OPEN_KEY = 'term-sidebar-open-v1';
export const SIDEBAR_WIDTH_KEY = 'term-sidebar-width-v1';
export const EXPANDED_GROUPS_KEY = 'workspace-expanded-groups-v1';

export const SIDEBAR_DEFAULT_WIDTH = 236;
export const SIDEBAR_MIN_WIDTH = 192;
export const SIDEBAR_MAX_WIDTH = 340;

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

/** 左侧分组树默认折叠，只记住用户手动展开的分组，避免 30+ 项目一进门刷满窄栏。 */
export function readExpandedGroups(storage) {
  try {
    const raw = JSON.parse(storage?.getItem?.(EXPANDED_GROUPS_KEY) || '[]');
    if (Array.isArray(raw)) {
      return new Set(raw.filter(item => typeof item === 'string' && item));
    }
  } catch (_) {}
  return new Set();
}

export function writeExpandedGroups(storage, groups) {
  try {
    storage?.setItem?.(EXPANDED_GROUPS_KEY, JSON.stringify([...groups]));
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

export function groupProjectsForSidebar(projects, { query = '', expandedGroups = new Set() } = {}) {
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
      collapsed: trimmed ? false : !expandedGroups.has(name),
    };
  });
}

export function filterProjectsForHub(projects, { group = 'all', query = '', activityMap = {} } = {}) {
  const list = Array.isArray(projects) ? projects.filter(Boolean) : [];
  const filtered = list.filter(project => {
    if (group && group !== 'all') {
      const name = String(project.group || '').trim() || '未分组';
      if (name !== group) return false;
    }
    return projectMatchesQuery(project, query);
  });
  return filtered
    .map((project, index) => ({
      project,
      index,
      at: Number(activityMap?.[project.id]?.at || 0),
    }))
    .sort((a, b) => (b.at - a.at) || (a.index - b.index))
    .map(entry => entry.project);
}

/** 项目列表行的主启动按钮默认选该项目上次用的 CLI，未记录或未安装时落在本机首个已装 CLI。 */
export function defaultCliForProject(projectId, activityMap = {}, installedIds = []) {
  const installed = Array.isArray(installedIds) ? installedIds.filter(Boolean) : [];
  if (!installed.length) return '';
  const last = String(activityMap?.[projectId]?.cli || '').trim().split(/\s+/)[0] || '';
  if (last && installed.includes(last)) return last;
  return installed[0];
}

export function sidebarGitSummary(gitInfo) {
  if (!gitInfo || !gitInfo.isRepo || !gitInfo.branch) {
    return { kind: 'none', branch: '', dirty: 0, ahead: 0, behind: 0, title: '' };
  }
  const changed = Number(gitInfo.changed || 0);
  const untracked = Number(gitInfo.untracked || 0);
  const dirty = (changed + untracked)
    || (typeof gitInfo.dirty === 'number' ? gitInfo.dirty : (gitInfo.dirty ? 1 : 0));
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
    dirty,
    ahead,
    behind,
    title: parts.join(' · '),
  };
}
