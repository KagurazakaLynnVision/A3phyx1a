import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { AlertTriangle, ChevronDown, Clock, Info, Loader2, Monitor, Play, Send, X, Zap } from 'lucide-react';
import {
  canConfirmAcceleration, canLaunchDirectly, createApexLauncher, type LauncherPhase,
} from '../lib/apexLauncher';
import './ApexLauncher.css';

const copy: Record<Exclude<LauncherPhase, 'idle'>, [typeof Play, string, string]> = {
  preparing: [Loader2, '正在检查 VK 加速', '确认 Apex 已加速后，将自动向 Steam 发送启动请求。'],
  reserving: [Loader2, '正在检查启动任务', '请稍候。'],
  sending: [Loader2, '正在处理启动请求', '关闭会尝试取消。已发给 Steam 的请求无法撤回。'],
  options: [Play, '仅用 Steam 启动 Apex？', '跳过 VK 加速检查，直接向 Steam 发送请求。'],
  manual: [Zap, '请确认 Apex 已加速', '请在 VK 中为 Apex 英雄开启加速，成功后再确认。'],
  timeout: [Clock, '等待 VK 超时', '请在 VK 中确认 Apex 已加速。尚未请求 Steam 启动。'],
  vkRecent: [Clock, '刚刚已请求 VK 加速', '不会自动启动。请先在 VK 中确认 Apex 已加速。'],
  expired: [Clock, '启动请求已过期', '请关闭后重新发起。'],
  missing: [AlertTriangle, '未找到可信的 VK 安装', '请检查 VeryKuai 安装，或跳过加速检查。'],
  unsupported: [Monitor, '启动 Apex', '仅 Windows 桌面版支持以下启动方式。'],
  running: [Monitor, 'Apex 已在运行', '请切换到游戏窗口。'],
  busy: [Clock, '已有启动任务', '请等待当前任务结束。'],
  recent: [Clock, '刚刚已请求 Steam 启动', '45 秒内不会重复发送。请查看 Steam 或游戏窗口。'],
  sent: [Send, '已向 Steam 发送启动请求', '请在 Steam 中查看进度，尚未确认游戏已启动。'],
  uncertain: [AlertTriangle, '无法确认请求是否发出', '请先查看 Steam 和游戏窗口，避免重复启动。'],
  failed: [AlertTriangle, '无法完成启动请求', '请检查 VK 和 Steam 是否能正常打开。'],
};

export function ApexLauncher({ preview = false }: { preview?: boolean }) {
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
      opener.current?.focus({ preventScroll: true });
      opener.current = null;
    } else if (!node.open) {
      node.showModal();
      close.current?.focus();
    } else if (phase === 'sending' || !node.contains(document.activeElement)) {
      close.current?.focus();
    }
  }, [phase]);

  function open(event: MouseEvent<HTMLButtonElement>, options = false) {
    opener.current = event.currentTarget;
    if (preview) launcher.preview();
    else launcher.open(options);
  }

  const preparing = phase === 'preparing' || phase === 'reserving';
  const pending = preparing || phase === 'sending';
  const confirmable = canConfirmAcceleration(phase);
  const direct = canLaunchDirectly(phase);
  const [Icon, title, description] = phase === 'idle' ? [Info, '', ''] as const : copy[phase];

  return (
    <div
      className="apex-launcher"
      onMouseDown={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
      onClickCapture={e => { if (e.detail > 1) e.stopPropagation(); }}
      onKeyDownCapture={e => {
        if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
      }}
    >
      <button
        type="button" aria-haspopup="dialog"
        title={preview ? '查看 Windows 版启动方式' : '使用 VK 加速并通过 Steam 启动 Apex'}
        onClick={e => open(e)}
      >
        <Play size={13} fill="currentColor" aria-hidden="true" />
        <span>启动 Apex</span>
        <span className="apex-launcher-route">{preview ? '预览' : 'VK + Steam'}</span>
      </button>
      {!preview && (
        <button
          type="button" aria-haspopup="dialog" aria-label="更多启动选项" title="仅用 Steam 启动"
          onClick={e => open(e, true)}
        >
          <ChevronDown size={15} aria-hidden="true" />
        </button>
      )}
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
          aria-label={preparing || direct ? '取消启动' : '关闭'} onClick={launcher.close}
        >
          <X size={16} aria-hidden="true" />
        </button>
        <div className="apex-launcher-status" role="status" aria-atomic="true">
          <span className="apex-launcher-icon" data-alert={Icon === AlertTriangle} aria-hidden="true">
            <Icon size={19} className={pending ? 'apex-launcher-spinner' : undefined} />
          </span>
          <h2 id="apex-launch-title">{title}</h2>
          <p id="apex-launch-description">{description}</p>
        </div>
        {phase === 'unsupported' && (
          <dl className="apex-launcher-methods">
            <dt>VK + Steam <span>默认</span></dt><dd>确认加速后请求启动</dd>
            <dt>仅用 Steam</dt><dd>跳过 VK 加速检查</dd>
          </dl>
        )}
        <footer>
          <button type="button" onClick={launcher.close}>{preparing || direct ? '取消' : '关闭'}</button>
          {direct && (
            <button type="button" className={confirmable ? '' : 'apex-launcher-primary'} onClick={() => launcher.launch('direct')}>
              仅用 Steam 启动
            </button>
          )}
          {confirmable && (
            <button type="button" className="apex-launcher-primary" onClick={() => launcher.launch('confirmed')}>
              已确认加速，启动 Apex
            </button>
          )}
        </footer>
      </dialog>
    </div>
  );
}
