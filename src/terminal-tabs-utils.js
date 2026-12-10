export function visibleTerminalTabIds(tabs, activeId, availableWidth) {
  const ranked = [...tabs].sort((a, b) =>
    Number(b.id === activeId) - Number(a.id === activeId) || b.lastUsed - a.lastUsed);
  const visible = new Set();
  let remaining = availableWidth;
  for (const tab of ranked) {
    if (tab.width > remaining && (activeId !== tab.id || visible.size)) continue;
    visible.add(tab.id);
    remaining -= tab.width;
  }
  return visible;
}

export function terminalTabsOverflowState({ scrollLeft = 0, clientWidth = 0, scrollWidth = 0 } = {}) {
  const width = Math.max(0, Number(clientWidth) || 0);
  const total = Math.max(0, Number(scrollWidth) || 0);
  const maxScroll = Math.max(0, total - width);
  if (maxScroll <= 2) return 'none';
  const offset = Math.max(0, Math.min(maxScroll, Number(scrollLeft) || 0));
  const left = offset > 2;
  const right = offset < maxScroll - 2;
  if (left && right) return 'both';
  if (left) return 'left';
  if (right) return 'right';
  return 'none';
}

export function scrollOffsetForActiveTab({
  containerScrollLeft = 0,
  containerClientWidth = 0,
  containerScrollWidth = 0,
  tabOffsetLeft = 0,
  tabOffsetWidth = 0,
  padding = 10,
} = {}) {
  const clientWidth = Math.max(0, Number(containerClientWidth) || 0);
  const scrollWidth = Math.max(0, Number(containerScrollWidth) || 0);
  const tabWidth = Math.max(0, Number(tabOffsetWidth) || 0);
  const current = Math.max(0, Number(containerScrollLeft) || 0);
  if (clientWidth <= 0 || tabWidth <= 0) return current;
  const maxScroll = Math.max(0, scrollWidth - clientWidth);
  if (maxScroll === 0) return 0;
  const tabLeft = Math.max(0, Number(tabOffsetLeft) || 0);
  const pad = Math.max(0, Number(padding) || 0);
  if (tabWidth + pad * 2 >= clientWidth) {
    return Math.min(maxScroll, Math.max(0, tabLeft - 4));
  }
  const leftEdge = Math.max(0, tabLeft - pad);
  const rightEdge = Math.min(scrollWidth, tabLeft + tabWidth + pad);
  if (leftEdge < current) return leftEdge;
  if (rightEdge > current + clientWidth) {
    return Math.min(maxScroll, rightEdge - clientWidth);
  }
  return Math.min(maxScroll, current);
}
