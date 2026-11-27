export const MAX_QUEUED_FOLLOW_UPS = 5;

export function createQueuedFollowUp({
  id = '',
  text = '',
  attachments = [],
  reviewNotes = [],
  createdAt = Date.now(),
} = {}) {
  const trimmed = String(text || '').trim();
  const safeAttachments = Array.isArray(attachments) ? attachments.slice() : [];
  const safeNotes = Array.isArray(reviewNotes) ? reviewNotes.slice() : [];
  if (!trimmed && !safeAttachments.length && !safeNotes.length) return null;
  return {
    id: String(id || `q-${createdAt}-${Math.random().toString(36).slice(2, 8)}`),
    text: trimmed,
    attachments: safeAttachments,
    reviewNotes: safeNotes,
    createdAt: Number(createdAt) || Date.now(),
  };
}

export function enqueueProjectFollowUp(
  queueByProject,
  projectId,
  candidate,
  maxPerProject = MAX_QUEUED_FOLLOW_UPS,
) {
  const key = String(projectId || '').trim();
  if (!key) return { ok: false, reason: 'missing_project', item: null };
  const item = createQueuedFollowUp(candidate);
  if (!item) return { ok: false, reason: 'empty', item: null };
  const current = Array.isArray(queueByProject.get(key)) ? queueByProject.get(key) : [];
  if (current.length >= maxPerProject) {
    return { ok: false, reason: 'limit', item: null };
  }
  queueByProject.set(key, [...current, item]);
  return { ok: true, item };
}

export function shiftProjectFollowUp(queueByProject, projectId) {
  const key = String(projectId || '').trim();
  const current = Array.isArray(queueByProject.get(key)) ? queueByProject.get(key) : [];
  if (!current.length) return null;
  const [first, ...rest] = current;
  if (rest.length) queueByProject.set(key, rest);
  else queueByProject.delete(key);
  return first;
}

export function removeProjectFollowUp(queueByProject, projectId, itemId) {
  const key = String(projectId || '').trim();
  const current = Array.isArray(queueByProject.get(key)) ? queueByProject.get(key) : [];
  const index = current.findIndex(entry => entry.id === itemId);
  if (index === -1) return null;
  const [removed] = current.splice(index, 1);
  if (current.length) queueByProject.set(key, [...current]);
  else queueByProject.delete(key);
  return removed;
}

export function projectFollowUps(queueByProject, projectId) {
  const key = String(projectId || '').trim();
  return key && Array.isArray(queueByProject.get(key)) ? queueByProject.get(key) : [];
}

/**
 * 只有上一轮正常完成（无报错、无取消、无挂起审批）才自动发出排队的下一条，
 * 避免上一轮报错或被用户手动停止后仍盲目连发后续消息。
 */
export function shouldAutoDispatchFollowUp(envelopeKind, finalState) {
  return Boolean(
    envelopeKind === 'completed'
    && finalState?.status === 'completed'
    && !finalState?.error
    && !finalState?.approval,
  );
}
