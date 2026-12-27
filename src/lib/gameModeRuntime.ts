/**
 * 游戏模式 / 后台挂起状态检测工具。
 * 进游戏（html.game-mode）或窗口不可见（document.hidden）时，
 * 暂停非必要的动画重绘、倒计时和网络/进程轮询，把后台占用压到最低。
 */

export function isGameModeActive(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.classList.contains('game-mode');
}

export function isBackgroundThrottled(): boolean {
  if (typeof document === 'undefined') return false;
  return document.hidden || document.documentElement.classList.contains('game-mode');
}

/**
 * 监听窗口可见性变化和 html.game-mode 切换，并在变化时回调。
 */
export function subscribeThrottleState(onChange: (throttled: boolean) => void): () => void {
  if (typeof document === 'undefined') return () => {};
  let last = isBackgroundThrottled();
  const notify = () => {
    const next = isBackgroundThrottled();
    if (next !== last) {
      last = next;
      onChange(next);
    }
  };
  document.addEventListener('visibilitychange', notify);
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class'],
  });
  return () => {
    document.removeEventListener('visibilitychange', notify);
    observer.disconnect();
  };
}
