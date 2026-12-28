import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, Play, X } from 'lucide-react';
import { createApexLauncher, type LauncherPhase } from '../lib/apexLauncher';
import './ApexLauncher.css';

const copy: Record<Exclude<LauncherPhase, 'idle'>, [string, string]> = {
  preparing: ['正在检查 VK 加速', '正在打开 VeryKuai 并检查 Apex 英雄。确认加速成功后将自动通过 Steam 启动游戏。'],
  reserving: ['正在检查启动任务', '请稍候。'],
  sending: ['正在检查并启动 Apex', '关闭将尝试取消，已发给 Steam 的请求无法撤回。'],
  options: ['直接启动 Apex', '跳过 VK 加速检查，通过 Steam 启动 Apex 英雄。'],
  manual: ['请确认 Apex 加速状态', '未能确认加速。请在 VK 中选择 Apex 英雄并手动加速，看到加速成功后再确认。'],
  timeout: ['等待 VK 超时', '未自动启动游戏。请在 VK 中检查 Apex 英雄是否已加速。'],
  expired: ['启动请求已过期', '请关闭此窗口，重新发起启动请求。'],
  missing: ['未找到可信的 VK 安装', '请检查 Program Files (x86) 下的 VeryKuai 安装，或直接通过 Steam 启动。'],
  unsupported: ['当前环境不支持启动', '请在 Windows 桌面版中使用此功能。'],
  running: ['Apex 已在运行', '无需重复启动，请切换到游戏窗口。'],
  busy: ['已有启动任务', '请等待当前任务结束后再试。'],
  recent: ['刚刚已请求启动', '请检查 Steam 或游戏窗口，45 秒内不会重复发送。'],
  sent: ['已发送启动请求', '请在 Steam 中查看 Apex 英雄的启动进度。'],
  uncertain: ['未收到 Steam 响应', '请求可能已发出。请先检查 Steam 和游戏窗口，避免重复启动。'],
  failed: ['无法完成启动请求', '请检查 VeryKuai 和 Steam 是否正常安装并可打开。'],
};

export function ApexLauncher() {
  const [phase, setPhase] = useState<LauncherPhase>('idle');
  const [launcher] = useState(() => createApexLauncher(setPhase));
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);

  useLayoutEffect(() => () => launcher.close(), [launcher]);
  useLayoutEffect(() => {
    const node = dialog.current!;
    if (phase === 'idle') {
      if (node.open) node.close();
      opener.current?.focus();
      opener.current = null;
    } else if (!node.open) {
      node.showModal();
      close.current?.focus();
    } else if (phase === 'sending' || !node.contains(document.activeElement)) {
      close.current?.focus();
    }
  }, [phase]);

  const preparing = phase === 'preparing' || phase === 'reserving';
  const confirmable = phase === 'manual' || phase === 'timeout';
  const direct = confirmable || phase === 'missing' || phase === 'options';
  const [title, description] = phase === 'idle' ? ['', ''] : copy[phase];

  return (
    <div className="apex-launcher" onMouseDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
      <button
        type="button" aria-haspopup="dialog" title="使用 VK 加速并通过 Steam 启动 Apex"
        onClick={e => { opener.current = e.currentTarget; launcher.open(); }}
      >
        <Play size={12} fill="currentColor" aria-hidden="true" />
        <span>启动 Apex</span>
        <span className="apex-launcher-route">VK + Steam</span>
      </button>
      <button
        type="button" aria-haspopup="dialog" aria-label="更多启动选项" title="跳过 VK，直接使用 Steam"
        onClick={e => { opener.current = e.currentTarget; launcher.open(true); }}
      >
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="apex-launch-title" aria-describedby="apex-launch-description"
        onKeyDown={e => {
          e.stopPropagation();
          if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            launcher.close();
          }
        }}
        onCancel={e => { e.preventDefault(); launcher.close(); }}
        onClose={e => { if (!e.currentTarget.open && phase !== 'idle') launcher.close(); }}
      >
        <button
          ref={close} type="button" className="apex-launcher-close"
          aria-label={preparing ? '取消启动' : '关闭'} onClick={launcher.close}
        >
          <X size={17} aria-hidden="true" />
        </button>
        <div role="status" aria-atomic="true">
          <h2 id="apex-launch-title">{title}</h2>
          <p id="apex-launch-description">{description}</p>
        </div>
        {(preparing || phase === 'sending') && <progress aria-label={title} />}
        <footer>
          {direct && (
            <button type="button" className={confirmable ? '' : 'apex-launcher-primary'} onClick={() => launcher.launch('direct')}>
              仅用 Steam 启动
            </button>
          )}
          {confirmable && (
            <button type="button" className="apex-launcher-primary" onClick={() => launcher.launch('confirmed')}>
              已确认 Apex 加速，启动游戏
            </button>
          )}
          <button type="button" onClick={launcher.close}>{preparing || direct ? '取消' : '关闭'}</button>
        </footer>
      </dialog>
    </div>
  );
}
