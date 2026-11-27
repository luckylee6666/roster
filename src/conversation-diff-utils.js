const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@(.*)$/;

export const MAX_REVIEW_NOTES_PER_PROJECT = 20;

export function parseUnifiedDiff(patch) {
  const raw = String(patch || '');
  if (!raw.trim()) {
    return { hunks: [], additions: 0, deletions: 0 };
  }
  const lines = raw.split(/\r\n|\r|\n/);
  const hunks = [];
  let current = null;
  let oldLine = 0;
  let newLine = 0;
  let additions = 0;
  let deletions = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (
      line.startsWith('diff --git ')
      || line.startsWith('index ')
      || line.startsWith('new file mode ')
      || line.startsWith('deleted file mode ')
      || line.startsWith('similarity index ')
      || line.startsWith('rename from ')
      || line.startsWith('rename to ')
      || line.startsWith('--- ')
      || line.startsWith('+++ ')
    ) {
      continue;
    }
    const match = line.match(HUNK_HEADER_RE);
    if (match) {
      oldLine = Number.parseInt(match[1], 10) || 0;
      newLine = Number.parseInt(match[3], 10) || 0;
      current = {
        header: line,
        context: String(match[5] || '').trim(),
        oldStart: oldLine,
        newStart: newLine,
        lines: [],
      };
      hunks.push(current);
      continue;
    }
    if (!current) continue;
    if (line === '\\ No newline at end of file') continue;
    if (line === '' && i === lines.length - 1) continue;

    const prefix = line[0];
    const text = line.slice(1);
    if (prefix === '+') {
      additions += 1;
      current.lines.push({
        kind: 'add',
        oldLine: null,
        newLine,
        text,
      });
      newLine += 1;
    } else if (prefix === '-') {
      deletions += 1;
      current.lines.push({
        kind: 'del',
        oldLine,
        newLine: null,
        text,
      });
      oldLine += 1;
    } else {
      current.lines.push({
        kind: 'context',
        oldLine,
        newLine,
        text: prefix === ' ' ? text : line,
      });
      oldLine += 1;
      newLine += 1;
    }
  }

  return { hunks, additions, deletions };
}

export function normalizeReviewNote(input = {}) {
  const path = String(input.path || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  const side = input.side === 'old' ? 'old' : 'new';
  const line = Number.parseInt(String(input.line ?? ''), 10);
  const comment = String(input.comment || '').trim().slice(0, 1000);
  const code = String(input.code || '').trim().slice(0, 240);
  if (!path || !Number.isFinite(line) || line <= 0 || !comment) return null;
  return {
    id: `${path}:${side}:${line}`,
    path,
    side,
    line,
    code,
    comment,
  };
}

export function upsertReviewNote(notes, candidate, maxCount = MAX_REVIEW_NOTES_PER_PROJECT) {
  const normalized = normalizeReviewNote(candidate);
  const list = Array.isArray(notes) ? notes.slice() : [];
  if (!normalized) return { ok: false, reason: 'invalid', notes: list };
  const existingIndex = list.findIndex(item => item.id === normalized.id);
  if (existingIndex >= 0) {
    list[existingIndex] = normalized;
    return { ok: true, updated: true, notes: list };
  }
  if (list.length >= maxCount) {
    return { ok: false, reason: 'limit', notes: list };
  }
  list.push(normalized);
  return { ok: true, updated: false, notes: list };
}

export function removeReviewNote(notes, id) {
  return (Array.isArray(notes) ? notes : []).filter(item => item.id !== id);
}

export function composePromptWithReviewNotes(promptText, notes) {
  const base = String(promptText || '').trim();
  const validNotes = (Array.isArray(notes) ? notes : [])
    .map(normalizeReviewNote)
    .filter(Boolean);
  if (!validNotes.length) return base;

  const lines = validNotes.map((note, index) => {
    const location = note.side === 'old'
      ? `\`${note.path}\` 原第 ${note.line} 行（已删除行）`
      : `\`${note.path}\` 第 ${note.line} 行`;
    const snippet = note.code
      ? `（\`${note.code.replace(/`/g, "'")}\`）`
      : '';
    return `${index + 1}. ${location}${snippet}：${note.comment}`;
  });

  const lead = base || '请按以下逐行代码审阅意见修改对应文件：';
  return `${lead}\n\n代码审阅批注：\n${lines.join('\n')}`;
}
