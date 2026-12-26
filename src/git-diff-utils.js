/**
 * Parse a unified git diff into displayable rows with accurate old/new line numbers.
 */
export function parseUnifiedDiff(rawDiff) {
  const text = String(rawDiff || '');
  if (!text) return [];
  const rows = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  for (const line of text.split(/\r?\n/)) {
    if (
      line.startsWith('diff --git ')
      || line.startsWith('index ')
      || line.startsWith('new file mode ')
      || line.startsWith('deleted file mode ')
      || line.startsWith('old mode ')
      || line.startsWith('new mode ')
      || line.startsWith('rename from ')
      || line.startsWith('rename to ')
      || line.startsWith('--- ')
      || line.startsWith('+++ ')
    ) {
      rows.push({
        type: 'meta',
        oldLine: null,
        newLine: null,
        text: line,
        annotatable: false,
        anchorLine: null,
      });
      continue;
    }

    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      rows.push({
        type: 'hunk',
        oldLine: null,
        newLine: null,
        text: line,
        annotatable: false,
        anchorLine: null,
      });
      continue;
    }

    if (!inHunk) {
      if (line.length > 0) {
        rows.push({
          type: 'meta',
          oldLine: null,
          newLine: null,
          text: line,
          annotatable: false,
          anchorLine: null,
        });
      }
      continue;
    }

    if (line.startsWith('+')) {
      const current = newLine++;
      rows.push({
        type: 'add',
        oldLine: null,
        newLine: current,
        text: line.slice(1),
        annotatable: true,
        anchorLine: current,
      });
    } else if (line.startsWith('-')) {
      const current = oldLine++;
      rows.push({
        type: 'del',
        oldLine: current,
        newLine: null,
        text: line.slice(1),
        annotatable: true,
        anchorLine: current,
      });
    } else if (line.startsWith('\\')) {
      rows.push({
        type: 'meta',
        oldLine: null,
        newLine: null,
        text: line,
        annotatable: false,
        anchorLine: null,
      });
    } else {
      const o = oldLine++;
      const n = newLine++;
      rows.push({
        type: 'context',
        oldLine: o,
        newLine: n,
        text: line.startsWith(' ') ? line.slice(1) : line,
        annotatable: true,
        anchorLine: n,
      });
    }
  }
  return rows;
}

/**
 * Format diff line review notes into a concise prompt block for the active CLI terminal.
 */
export function formatDiffAnnotationsPrompt(annotations) {
  const valid = (Array.isArray(annotations) ? annotations : [])
    .filter(item => item && String(item.path || '').trim() && String(item.comment || '').trim());
  if (!valid.length) return '';
  const lines = ['请按以下改动批注修改代码：'];
  for (const item of valid) {
    const loc = item.line ? `${item.path}:L${item.line}` : item.path;
    const snippet = String(item.snippet || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    const note = String(item.comment).trim().replace(/\r?\n/g, ' ');
    lines.push(snippet ? `- ${loc} (\`${snippet}\`): ${note}` : `- ${loc}: ${note}`);
  }
  return lines.join('\n');
}

export function joinRepoPath(cwd, relPath) {
  const base = String(cwd || '').replace(/[/\\]+$/, '');
  const rel = String(relPath || '').replace(/^[/\\]+/, '');
  if (!base) return rel;
  if (!rel) return base;
  const sep = base.includes('\\') && !base.includes('/') ? '\\' : '/';
  return `${base}${sep}${rel.replace(/[/\\]/g, sep)}`;
}
