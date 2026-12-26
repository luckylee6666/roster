function concatByteChunks(chunks) {
  if (chunks.length === 1) return chunks[0];
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return merged;
}

/**
 * Coalesce PTY output chunks per session:
 * - Visible sessions flush on the next animation frame (1 write per frame).
 * - Hidden background sessions flush on a throttled timer (default 80ms) or immediately when shown.
 */
export function createTerminalOutputBatcher({
  write,
  isVisible = () => true,
  requestFrame = cb => setTimeout(cb, 16),
  setTimer = (cb, ms) => setTimeout(cb, ms),
  clearTimer = id => clearTimeout(id),
  backgroundIntervalMs = 80,
} = {}) {
  const queues = new Map();
  let frameScheduled = false;
  let bgTimer = null;

  function flushSession(id) {
    const chunks = queues.get(id);
    if (!chunks || !chunks.length) return false;
    queues.delete(id);
    const payload = concatByteChunks(chunks);
    write(id, payload);
    return true;
  }

  function flushVisible() {
    frameScheduled = false;
    let hasHidden = false;
    for (const id of [...queues.keys()]) {
      if (isVisible(id)) flushSession(id);
      else hasHidden = true;
    }
    if (hasHidden && bgTimer === null) {
      bgTimer = setTimer(flushAll, backgroundIntervalMs);
    }
  }

  function flushAll() {
    if (bgTimer !== null) {
      clearTimer(bgTimer);
      bgTimer = null;
    }
    for (const id of [...queues.keys()]) {
      flushSession(id);
    }
  }

  function push(id, bytes) {
    if (!id || !bytes || !bytes.byteLength) return;
    let list = queues.get(id);
    if (!list) {
      list = [];
      queues.set(id, list);
    }
    list.push(bytes);

    if (isVisible(id)) {
      if (!frameScheduled) {
        frameScheduled = true;
        requestFrame(flushVisible);
      }
    } else if (bgTimer === null) {
      bgTimer = setTimer(flushAll, backgroundIntervalMs);
    }
  }

  function drop(id) {
    queues.delete(id);
  }

  function pendingCount(id) {
    return queues.get(id)?.length || 0;
  }

  return Object.freeze({ push, flush: flushSession, flushAll, drop, pendingCount });
}
