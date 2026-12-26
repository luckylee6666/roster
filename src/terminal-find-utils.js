/**
 * Scan terminal buffer text lines for all occurrences of query.
 */
export function findBufferMatches(lines, query, { caseSensitive = false, maxMatches = 500 } = {}) {
  const needleRaw = String(query || '');
  if (!needleRaw) return [];
  const needle = caseSensitive ? needleRaw : needleRaw.toLocaleLowerCase();
  const len = needleRaw.length;
  const matches = [];
  const list = Array.isArray(lines) ? lines : [];

  for (let row = 0; row < list.length; row += 1) {
    const source = String(list[row] || '');
    if (!source) continue;
    const hay = caseSensitive ? source : source.toLocaleLowerCase();
    let idx = 0;
    while ((idx = hay.indexOf(needle, idx)) !== -1) {
      matches.push({ row, col: idx, length: len });
      if (matches.length >= maxMatches) return matches;
      idx += Math.max(1, len);
    }
  }
  return matches;
}

export function stepFindMatchIndex(current, total, delta) {
  if (!Number.isFinite(total) || total <= 0) return -1;
  if (!Number.isFinite(current) || current < 0 || current >= total) {
    return delta < 0 ? total - 1 : 0;
  }
  return (current + delta + total) % total;
}

export function formatFindCounter(current, total, query) {
  if (!String(query || '')) return '';
  if (!total) return '0/0';
  const idx = current >= 0 && current < total ? current + 1 : 1;
  return `${idx}/${total}`;
}
