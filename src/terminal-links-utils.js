const MAX_LINK_LINE_LENGTH = 4096;

const URL_RE = /\bhttps?:\/\/[^\s<>"'`\])]+/gi;
const FILE_LINE_RE = /(?:-->\s*)?((?:\/|\.\.?\/|~\/|[A-Za-z]:[\\/]|[A-Za-z0-9_.-]+[\\/])[A-Za-z0-9_./\\@+-]+\.[A-Za-z0-9]{1,12}):(\d{1,7})(?::(\d{1,6}))?\b/g;

function trimTrailingUrlPunctuation(raw) {
  let out = raw;
  while (out.length > 0 && /[.,;:!?]$/.test(out)) {
    out = out.slice(0, -1);
  }
  while (out.endsWith(')')) {
    const opens = (out.match(/\(/g) || []).length;
    const closes = (out.match(/\)/g) || []).length;
    if (closes > opens) out = out.slice(0, -1);
    else break;
  }
  return out;
}

/**
 * Extract clickable URLs and file:line[:col] links from a single terminal line.
 * Returns 1-based inclusive start/end columns matching xterm.js ILinkProvider.
 */
export function parseTerminalLineLinks(lineText) {
  const text = String(lineText || '');
  if (!text || text.length > MAX_LINK_LINE_LENGTH) return [];

  const found = [];
  const occupied = [];
  const overlaps = (s, e) => occupied.some(([os, oe]) => s < oe && e > os);

  URL_RE.lastIndex = 0;
  let match;
  while ((match = URL_RE.exec(text)) !== null) {
    const href = trimTrailingUrlPunctuation(match[0]);
    if (!href) continue;
    const start0 = match.index;
    const end0 = start0 + href.length;
    if (overlaps(start0, end0)) continue;
    occupied.push([start0, end0]);
    found.push({
      kind: 'url',
      raw: href,
      href,
      start: start0 + 1,
      end: end0,
    });
  }

  FILE_LINE_RE.lastIndex = 0;
  while ((match = FILE_LINE_RE.exec(text)) !== null) {
    const pathPart = match[1];
    const lineNum = Number(match[2]);
    const colNum = match[3] ? Number(match[3]) : 1;
    if (!pathPart || !Number.isFinite(lineNum) || lineNum <= 0) continue;
    const prefixOffset = match[0].indexOf(pathPart);
    const start0 = match.index + Math.max(0, prefixOffset);
    const raw = match[0].slice(Math.max(0, prefixOffset));
    const end0 = start0 + raw.length;
    if (overlaps(start0, end0)) continue;
    occupied.push([start0, end0]);
    found.push({
      kind: 'file',
      raw,
      path: pathPart,
      line: lineNum,
      col: Number.isFinite(colNum) && colNum > 0 ? colNum : 1,
      start: start0 + 1,
      end: end0,
    });
  }

  found.sort((a, b) => a.start - b.start);
  return found;
}

/**
 * Resolve a relative terminal link path against the session's working directory.
 */
export function resolveTerminalLinkPath(cwd, rawPath) {
  const p = String(rawPath || '').trim();
  if (!p) return '';
  if (p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p)) return p;
  const base = String(cwd || '').replace(/[/\\]+$/, '');
  if (!base) return p;
  const sep = base.includes('\\') && !base.includes('/') ? '\\' : '/';
  const cleaned = p.replace(/^\.[\\/]/, '').replace(/[/\\]/g, sep);
  const parts = base.split(sep);
  for (const seg of cleaned.split(sep)) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length > 1) parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join(sep) || sep;
}
