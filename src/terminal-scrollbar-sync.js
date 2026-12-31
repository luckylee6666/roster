/**
 * Fix @xterm/xterm 6.1.0-beta Viewport / SmoothScrollableElement scrollbar desync.
 *
 * Root cause in xterm 6.1.0-beta.304 (most visible with CLIs like `agy` that use
 * normal-buffer scrollback + DEC 2026 synchronized output + CSI 3J redraws):
 * 1. `Viewport._sync(ydisp)` skips `setScrollPosition` whenever `ydisp === _latestYDisp`,
 *    even if `setScrollDimensions` clamped `scrollTop` to 0 (e.g. after CSI 3J,
 *    synchronizedOutput deferral, hidden tab 0px height, or scrollback cap).
 * 2. `Viewport.queueSync()` passes stale `this._latestYDisp` to `_sync(...)` instead of
 *    reading the live `bufferService.buffer.ydisp`.
 * 3. `Viewport.scrollToLine(line, true)` (called on user input via `scrollToBottom(true)`)
 *    stamps `_latestYDisp = line` before `scrollHeight` has grown (e.g. during DEC 2026),
 *    so `setScrollPosition` clamps to 0 and subsequent `_sync()` skips updating `scrollTop`.
 * 4. `Viewport` does not resync on `renderService.onDimensionsChange` (hidden-tab reveal,
 *    font size change, or WebGL <-> DOM renderer swap).
 */

export function computeExpectedScrollbarState({
  cellHeight = 0,
  canvasHeight = 0,
  linesLength = 0,
  ydisp = 0,
} = {}) {
  if (!(cellHeight > 0) || !(canvasHeight > 0)) return null;
  const safeLines = Math.max(0, Number(linesLength) || 0);
  const safeYDisp = Math.max(0, Number(ydisp) || 0);
  const scrollHeight = cellHeight * safeLines;
  const maxScrollTop = Math.max(0, scrollHeight - canvasHeight);
  const scrollTop = Math.min(maxScrollTop, safeYDisp * cellHeight);
  return {
    height: canvasHeight,
    scrollHeight,
    scrollTop,
    ydisp: safeYDisp,
    driftThreshold: Math.max(1, cellHeight * 0.75),
  };
}

export function isScrollbarDrifted(current, expected) {
  if (!expected) return false;
  const curHeight = Number(current?.height) || 0;
  const curScrollHeight = Number(current?.scrollHeight) || 0;
  const curScrollTop = Number(current?.scrollTop) || 0;
  return (
    Math.abs(curHeight - expected.height) >= 1
    || Math.abs(curScrollHeight - expected.scrollHeight) >= 1
    || Math.abs(curScrollTop - expected.scrollTop) >= expected.driftThreshold
  );
}

export function installTerminalScrollbarSync(term) {
  const vp = term?._core?._viewport;
  const scrollableElement = vp?._scrollableElement;
  const bufferService = vp?._bufferService;
  const renderService = vp?._renderService;
  const coreService = vp?._coreService;
  if (!vp || !scrollableElement || !bufferService || !renderService) {
    return Object.freeze({ sync() {}, dispose() {} });
  }

  const origSync = typeof vp._sync === 'function' ? vp._sync : null;
  const origQueueSync = typeof vp.queueSync === 'function' ? vp.queueSync : null;
  const origScrollToLine = typeof vp.scrollToLine === 'function' ? vp.scrollToLine : null;
  let pendingExplicitYDisp;
  let disposed = false;

  const isUserInteracting = () => Boolean(
    vp._isHandlingScroll
    || scrollableElement._isDragging
    || scrollableElement._scrollable?.hasPendingScrollAnimation?.(),
  );

  const readExpected = (explicitYDisp) => computeExpectedScrollbarState({
    cellHeight: renderService.dimensions?.css?.cell?.height || 0,
    canvasHeight: renderService.dimensions?.css?.canvas?.height || 0,
    linesLength: bufferService.buffer?.lines?.length || 0,
    ydisp: explicitYDisp !== undefined ? explicitYDisp : (bufferService.buffer?.ydisp || 0),
  });

  const sync = (explicitYDisp) => {
    if (disposed || !vp._renderService || vp._isSyncing) return false;
    if (coreService?.decPrivateModes?.synchronizedOutput) {
      vp._needsSyncOnRender = true;
      return false;
    }
    const expected = readExpected(explicitYDisp);
    if (!expected) return false;

    vp._isSyncing = true;
    vp._suppressOnScrollHandler = true;
    try {
      scrollableElement.setScrollDimensions({
        height: expected.height,
        scrollHeight: expected.scrollHeight,
      });
      const currentPos = scrollableElement.getScrollPosition?.();
      const curScrollTop = Number(currentPos?.scrollTop) || 0;
      const posDrifted = Math.abs(curScrollTop - expected.scrollTop) >= expected.driftThreshold;
      if (!isUserInteracting() && (expected.ydisp !== vp._latestYDisp || posDrifted)) {
        scrollableElement.setScrollPosition({ scrollTop: expected.scrollTop });
        vp._latestYDisp = expected.ydisp;
      } else if (!posDrifted) {
        vp._latestYDisp = expected.ydisp;
      }
    } finally {
      vp._suppressOnScrollHandler = false;
      vp._isSyncing = false;
    }
    return true;
  };

  vp._sync = function patchedSync(ydisp) {
    sync(ydisp);
  };

  vp.queueSync = function patchedQueueSync(ydisp) {
    if (ydisp !== undefined) {
      pendingExplicitYDisp = ydisp;
    }
    if (vp._queuedAnimationFrame !== undefined) return;
    vp._queuedAnimationFrame = renderService.addRefreshCallback(() => {
      vp._queuedAnimationFrame = undefined;
      const target = pendingExplicitYDisp;
      pendingExplicitYDisp = undefined;
      sync(target);
    });
  };

  vp.scrollToLine = function patchedScrollToLine(line, disableSmoothScroll) {
    if (coreService?.decPrivateModes?.synchronizedOutput) {
      vp._needsSyncOnRender = true;
      if (origScrollToLine) origScrollToLine.call(vp, line, disableSmoothScroll);
      vp._latestYDisp = undefined;
      return;
    }
    const expected = readExpected(line);
    if (expected) {
      const dims = scrollableElement.getScrollDimensions?.();
      if (
        Math.abs((Number(dims?.height) || 0) - expected.height) >= 1
        || Math.abs((Number(dims?.scrollHeight) || 0) - expected.scrollHeight) >= 1
      ) {
        vp._suppressOnScrollHandler = true;
        try {
          scrollableElement.setScrollDimensions({
            height: expected.height,
            scrollHeight: expected.scrollHeight,
          });
        } finally {
          vp._suppressOnScrollHandler = false;
        }
      }
    }
    if (origScrollToLine) origScrollToLine.call(vp, line, disableSmoothScroll);
  };

  const disposables = [];
  if (typeof renderService.onDimensionsChange === 'function') {
    disposables.push(renderService.onDimensionsChange(() => {
      if (!disposed) vp.queueSync();
    }));
  }
  if (typeof term.onRender === 'function') {
    disposables.push(term.onRender(() => {
      if (disposed || vp._isSyncing || isUserInteracting()) return;
      if (coreService?.decPrivateModes?.synchronizedOutput) return;
      const expected = readExpected();
      if (!expected) return;
      const dims = scrollableElement.getScrollDimensions?.() || {};
      const pos = scrollableElement.getScrollPosition?.() || {};
      if (isScrollbarDrifted({
        height: dims.height,
        scrollHeight: dims.scrollHeight,
        scrollTop: pos.scrollTop,
      }, expected)) {
        sync();
      }
    }));
  }

  return Object.freeze({
    sync: () => sync(),
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const d of disposables) {
        try { d?.dispose?.(); } catch (_) {}
      }
      if (origSync) vp._sync = origSync;
      if (origQueueSync) vp.queueSync = origQueueSync;
      if (origScrollToLine) vp.scrollToLine = origScrollToLine;
    },
  });
}
