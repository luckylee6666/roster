export const MAX_WEBGL_CONTEXT_LOSSES = 2;

/**
 * 只有当前真正可见的开发模式纯色终端窗格才应持有 WebGL 上下文：
 * - 图片主题必须走 DOM 渲染器，严禁挂载 WebGL；
 * - 终端抽屉收起或切到对话工作台时全部释放，避免后台占住 WKWebView GPU 上下文；
 * - 连续丢失上下文超过上限的会话留在 DOM 兜底，不再反复抢 GPU。
 */
export function desiredWebglSessionIds({
  visibleSessionIds = [],
  dockActive = false,
  appView = 'developer',
  hasImageTheme = false,
  contextLossCounts = new Map(),
  maxContextLosses = MAX_WEBGL_CONTEXT_LOSSES,
} = {}) {
  if (!dockActive || appView !== 'developer' || hasImageTheme) return new Set();
  const desired = new Set();
  for (const id of visibleSessionIds) {
    if (!id) continue;
    const losses = typeof contextLossCounts?.get === 'function'
      ? Number(contextLossCounts.get(id) || 0)
      : Number(contextLossCounts?.[id] || 0);
    if (losses > maxContextLosses) continue;
    desired.add(id);
  }
  return desired;
}

/**
 * 计算需要卸载与挂载的会话列表。调用方应先执行 detach 释放旧 GPU 上下文，
 * 再执行 attach，保证多标签切换时的峰值 WebGL 上下文数不超过可见窗格数（1–4）。
 */
export function diffWebglSessions({ activeWebglIds = [], desiredWebglIds = new Set() } = {}) {
  const active = activeWebglIds instanceof Set ? activeWebglIds : new Set(activeWebglIds);
  const desired = desiredWebglIds instanceof Set ? desiredWebglIds : new Set(desiredWebglIds);
  const detach = [];
  const attach = [];
  for (const id of active) {
    if (!desired.has(id)) detach.push(id);
  }
  for (const id of desired) {
    if (!active.has(id)) attach.push(id);
  }
  return { detach, attach };
}

/** 仅图片主题需要透明画布透出背景；纯色主题关闭透明合成以降低 WKWebView 图集异常。 */
export function shouldUseTransparentTerminal(themeDef) {
  return Boolean(themeDef && themeDef.bg);
}
