export const MAX_CLOSED_TABS = 10;

export function pushClosedTab(stack, entry, max = MAX_CLOSED_TABS) {
  if (!entry) return Array.isArray(stack) ? [...stack] : [];
  const next = Array.isArray(stack) ? [...stack] : [];
  next.push({
    cwd: String(entry.cwd || ''),
    name: String(entry.name || ''),
    autoCmd: String(entry.autoCmd || ''),
    closedAt: Number(entry.closedAt) || Date.now(),
  });
  while (next.length > max) next.shift();
  return next;
}

export function popClosedTab(stack) {
  if (!Array.isArray(stack) || !stack.length) return { entry: null, rest: [] };
  const rest = [...stack];
  const entry = rest.pop();
  return { entry, rest };
}

export function orderTabsWithPins(ids, pinnedSet) {
  const list = Array.isArray(ids) ? ids : [];
  const pins = pinnedSet instanceof Set ? pinnedSet : new Set(pinnedSet || []);
  const pinned = [];
  const normal = [];
  for (const id of list) {
    if (pins.has(id)) pinned.push(id);
    else normal.push(id);
  }
  return [...pinned, ...normal];
}

export function filterClosableOtherTabs(allIds, keepId, pinnedSet) {
  const pins = pinnedSet instanceof Set ? pinnedSet : new Set(pinnedSet || []);
  return (Array.isArray(allIds) ? allIds : []).filter(id => id !== keepId && !pins.has(id));
}
