import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  computeExpectedScrollbarState,
  installTerminalScrollbarSync,
  isScrollbarDrifted,
} from '../src/terminal-scrollbar-sync.js';

function createFakeXtermViewport({ cellHeight = 17, rows = 40 } = {}) {
  let state = { height: 0, scrollHeight: 0, scrollTop: 0 };
  const clamp = (h, sh, st) => {
    const height = Math.max(0, h);
    const scrollHeight = Math.max(0, sh);
    let scrollTop = st;
    if (scrollTop + height > scrollHeight) scrollTop = scrollHeight - height;
    if (scrollTop < 0) scrollTop = 0;
    return { height, scrollHeight, scrollTop };
  };

  const renderListeners = [];
  const dimListeners = [];
  const refreshCallbacks = [];
  let setPosCalls = 0;
  let smoothAnim = false;

  const scrollableElement = {
    _isDragging: false,
    _scrollable: { hasPendingScrollAnimation: () => smoothAnim },
    getScrollDimensions: () => ({ height: state.height, scrollHeight: state.scrollHeight }),
    getScrollPosition: () => ({ scrollTop: state.scrollTop }),
    setScrollDimensions: ({ height, scrollHeight }) => {
      state = clamp(
        height !== undefined ? height : state.height,
        scrollHeight !== undefined ? scrollHeight : state.scrollHeight,
        state.scrollTop,
      );
    },
    setScrollPosition: ({ scrollTop }) => {
      setPosCalls += 1;
      state = clamp(state.height, state.scrollHeight, scrollTop);
    },
  };

  const bufferService = {
    buffer: { ybase: 0, ydisp: 0, lines: { length: rows } },
  };
  const renderService = {
    dimensions: { css: { cell: { height: cellHeight }, canvas: { height: cellHeight * rows } } },
    addRefreshCallback: cb => {
      refreshCallbacks.push(cb);
      return refreshCallbacks.length;
    },
    onDimensionsChange: cb => {
      dimListeners.push(cb);
      return { dispose() {} };
    },
  };
  const coreService = {
    decPrivateModes: { synchronizedOutput: false },
  };

  const vp = {
    _scrollableElement: scrollableElement,
    _bufferService: bufferService,
    _renderService: renderService,
    _coreService: coreService,
    _isSyncing: false,
    _isHandlingScroll: false,
    _suppressOnScrollHandler: false,
    _needsSyncOnRender: false,
    _latestYDisp: undefined,
    _queuedAnimationFrame: undefined,
    _sync(ydisp = bufferService.buffer.ydisp) {
      if (coreService.decPrivateModes.synchronizedOutput) {
        this._needsSyncOnRender = true;
        return;
      }
      this._isSyncing = true;
      this._suppressOnScrollHandler = true;
      scrollableElement.setScrollDimensions({
        height: renderService.dimensions.css.canvas.height,
        scrollHeight: renderService.dimensions.css.cell.height * bufferService.buffer.lines.length,
      });
      this._suppressOnScrollHandler = false;
      if (ydisp !== this._latestYDisp) {
        scrollableElement.setScrollPosition({ scrollTop: ydisp * renderService.dimensions.css.cell.height });
      }
      this._isSyncing = false;
    },
    queueSync(ydisp) {
      if (ydisp !== undefined) this._latestYDisp = ydisp;
      if (this._queuedAnimationFrame !== undefined) return;
      this._queuedAnimationFrame = renderService.addRefreshCallback(() => {
        this._queuedAnimationFrame = undefined;
        this._sync(this._latestYDisp);
      });
    },
    scrollToLine(line, disableSmoothScroll) {
      if (disableSmoothScroll) this._latestYDisp = line;
      scrollableElement.setScrollPosition({
        reuseAnimation: !disableSmoothScroll,
        scrollTop: line * renderService.dimensions.css.cell.height,
      });
    },
  };

  const term = {
    _core: { _viewport: vp },
    onRender: cb => {
      renderListeners.push(cb);
      return { dispose() {} };
    },
  };

  return {
    term,
    vp,
    bufferService,
    renderService,
    coreService,
    scrollableElement,
    getState: () => ({ ...state }),
    getSetPosCalls: () => setPosCalls,
    setSmoothAnim: value => { smoothAnim = value; },
    flushRefresh: () => {
      while (refreshCallbacks.length) refreshCallbacks.shift()();
    },
    emitRender: () => {
      for (const cb of renderListeners) cb();
    },
    emitDimensionsChange: () => {
      for (const cb of dimListeners) cb();
    },
  };
}

test('computeExpectedScrollbarState 与 isScrollbarDrifted 区分亚行平滑滚动和真实偏移', () => {
  const expected = computeExpectedScrollbarState({
    cellHeight: 17,
    canvasHeight: 680,
    linesLength: 240,
    ydisp: 200,
  });
  assert.equal(expected.scrollHeight, 4080);
  assert.equal(expected.scrollTop, 3400);
  // 亚行微移（<= 0.5 行）不算漂移，避免打断触控板逐像素滚动
  assert.equal(isScrollbarDrifted({ height: 680, scrollHeight: 4080, scrollTop: 3392 }, expected), false);
  // 滑块卡在顶部（scrollTop=0）立刻识别为漂移
  assert.equal(isScrollbarDrifted({ height: 680, scrollHeight: 4080, scrollTop: 0 }, expected), true);
  assert.equal(computeExpectedScrollbarState({ cellHeight: 0, canvasHeight: 680, linesLength: 240, ydisp: 200 }), null);
});

test('修复 agy 在 CSI 3J + DEC 2026 同步输出后滑块卡在最顶部的问题', () => {
  const f = createFakeXtermViewport({ cellHeight: 17, rows: 40 });
  const guard = installTerminalScrollbarSync(f.term);

  // 1. 初始滚到底部（200 行历史）
  f.bufferService.buffer = { ybase: 200, ydisp: 200, lines: { length: 240 } };
  f.vp._sync();
  assert.equal(f.getState().scrollTop, 3400);

  // 2. 模拟用户滚到底部或键入触发 _latestYDisp = 200，随后 agy 清空滚动历史（CSI 3J）把 scrollTop 夹到 0
  f.vp._latestYDisp = 200;
  f.bufferService.buffer = { ybase: 0, ydisp: 0, lines: { length: 40 } };
  f.vp._sync();
  assert.equal(f.getState().scrollTop, 0);

  // 3. agy 在 DEC 2026 同步输出块内回写 200 行并退出同步输出
  f.coreService.decPrivateModes.synchronizedOutput = true;
  f.bufferService.buffer = { ybase: 200, ydisp: 200, lines: { length: 240 } };
  f.vp._sync();
  assert.equal(f.vp._needsSyncOnRender, true);

  // 在同步输出期间用户按键触发 scrollToLine(200, true)，不应把 _latestYDisp 毒化成 200 导致后续跳过
  f.vp.scrollToLine(200, true);
  assert.equal(f.getState().scrollTop, 0, '同步输出未结束前尺寸尚未更新，位置被夹在 0');

  f.coreService.decPrivateModes.synchronizedOutput = false;
  if (f.vp._needsSyncOnRender) {
    f.vp._needsSyncOnRender = false;
    f.vp._sync();
  }
  assert.equal(f.getState().scrollHeight, 4080);
  assert.equal(f.getState().scrollTop, 3400, '滑块必须精确回到最底部，不能卡在顶部');

  guard.dispose();
});

test('queueSync 不再使用过期 _latestYDisp，且隐藏标签初次测量尺寸变化后会补齐滚动条', () => {
  const f = createFakeXtermViewport({ cellHeight: 0, rows: 40 });
  f.renderService.dimensions.css.canvas.height = 0;
  const guard = installTerminalScrollbarSync(f.term);

  // 后台标签未测量尺寸时收到 150 行输出
  f.vp._latestYDisp = 0;
  f.bufferService.buffer = { ybase: 150, ydisp: 150, lines: { length: 190 } };
  f.vp._sync();
  assert.equal(f.getState().scrollTop, 0);

  // 切到该标签后尺寸就绪（0 -> 17px），触发 onDimensionsChange -> queueSync()
  f.renderService.dimensions.css.cell.height = 17;
  f.renderService.dimensions.css.canvas.height = 680;
  f.emitDimensionsChange();
  f.flushRefresh();
  assert.equal(f.getState().scrollHeight, 190 * 17);
  assert.equal(f.getState().scrollTop, 150 * 17, '无参 queueSync 应以实时 buffer.ydisp 对齐，而非过期 0');

  guard.dispose();
});

test('onRender 兜底修复静默漂移，且用户拖拽滑块或平滑滚动动画期间不抢夺控制权', () => {
  const f = createFakeXtermViewport({ cellHeight: 17, rows: 40 });
  const guard = installTerminalScrollbarSync(f.term);

  f.bufferService.buffer = { ybase: 300, ydisp: 300, lines: { length: 340 } };
  f.scrollableElement.setScrollDimensions({ height: 680, scrollHeight: 340 * 17 });
  f.scrollableElement.setScrollPosition({ scrollTop: 0 });
  f.vp._latestYDisp = 300;

  // 拖拽滑块时不强行拉回底部
  f.scrollableElement._isDragging = true;
  f.emitRender();
  assert.equal(f.getState().scrollTop, 0);
  f.scrollableElement._isDragging = false;

  // 平滑滚动动画进行中时不打断
  f.setSmoothAnim(true);
  f.emitRender();
  assert.equal(f.getState().scrollTop, 0);
  f.setSmoothAnim(false);

  // 空闲渲染帧自动纠正漂移回底部
  f.emitRender();
  assert.equal(f.getState().scrollTop, 300 * 17);

  // 已经对齐后，后续渲染帧不再重复调用 setScrollPosition
  const before = f.getSetPosCalls();
  f.emitRender();
  assert.equal(f.getSetPosCalls(), before);

  guard.dispose();
});

test('main.js 在终端打开、切标签、fit、WebGL 切换与关闭清理路径均接入滚动条同步守卫', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /installTerminalScrollbarSync\(term\)/);
  assert.match(main, /scrollbarSync\?\.sync\(\)/);
  assert.match(main, /scrollbarSync\?\.dispose\(\)/);
});
