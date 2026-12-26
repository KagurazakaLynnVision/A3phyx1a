import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ExternalLink, Loader2, ShieldCheck, X } from 'lucide-react';
import { type AppUpdateInfo, type UpdateProgressEvent, bridge } from '../lib/tauriBridge';
import { GlassMarkdown } from './ui/GlassMarkdown';

function fmtMb(bytes?: number) {
  if (!bytes || bytes <= 0) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function isDirectInstallerUrl(url: string) {
  return /^https:\/\/.+\.(exe|msi)(\?.*)?$/i.test(url.trim());
}

interface UpdateBannerProps {
  update: AppUpdateInfo;
  autoStart?: boolean;
  onAutoStartConsumed?: () => void;
  onDismiss: () => void;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

export function UpdateBanner({ update, autoStart = false, onAutoStartConsumed, onDismiss, onToast }: UpdateBannerProps) {
  const [progress, setProgress] = useState<UpdateProgressEvent | null>(null);
  const [busy, setBusy] = useState(false);
  const autoStartedRef = useRef(false);
  const direct = isDirectInstallerUrl(update.downloadUrl);

  const handleInstall = async () => {
    if (!direct) {
      await bridge.openExternalUrl(update.downloadUrl);
      return;
    }
    setBusy(true);
    setProgress({ phase: 'connecting', percent: 0 });
    try {
      const msg = await bridge.installAppUpdate(
        update.downloadUrl,
        update.sha256 ?? '',
        (ev) => setProgress(ev),
      );
      onToast(msg, 'success');
    } catch (e) {
      setProgress(null);
      onToast(`自动更新失败：${String(e)}`, 'warning');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!autoStart) {
      autoStartedRef.current = false;
      return;
    }
    if (autoStartedRef.current || !direct || busy) return;
    autoStartedRef.current = true;
    onAutoStartConsumed?.();
    void handleInstall();
  }, [autoStart, direct, busy]);

  const phaseText =
    progress?.phase === 'connecting'
      ? '正在连接下载源…'
      : progress?.phase === 'downloading'
        ? `正在下载安装包… ${progress.percent ?? 0}%${progress.total ? ` (${fmtMb(progress.downloaded)} / ${fmtMb(progress.total)})` : ''}`
        : progress?.phase === 'verifying'
          ? '正在校验 SHA-256 完整性…'
          : progress?.phase === 'installing'
            ? '校验通过，正在启动安装器并重启…'
            : '';

  return (
    <div
      className="gemini-surface rounded-2xl border px-4 py-3 text-xs"
      style={{ borderColor: 'var(--accent)', color: 'var(--text-primary)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              NEW
            </span>
            <strong className="text-[13px]">发现新版本 v{update.latestVersion}</strong>
            <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
              当前 v{update.currentVersion}
            </span>
            {update.sha256 && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]"
                style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
              >
                <ShieldCheck className="h-3 w-3" />
                SHA-256 校验
              </span>
            )}
          </div>
          {update.notes && !busy && (
            <div className="line-clamp-2 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
              <GlassMarkdown inline>{update.notes}</GlassMarkdown>
            </div>
          )}
          {phaseText && (
            <p className="text-[11.5px] font-medium" style={{ color: 'var(--accent-text)' }}>
              {phaseText}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleInstall()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90 disabled:opacity-65"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowDownToLine className="h-3.5 w-3.5" />}
            {busy ? '更新中…' : direct ? '立即更新' : '前往下载'}
          </button>
          {update.downloadUrl && direct && !busy && (
            <button
              type="button"
              onClick={() => void bridge.openExternalUrl(update.downloadUrl)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
            >
              网页下载
              <ExternalLink className="h-3 w-3" />
            </button>
          )}
          {!busy && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="稍后提醒"
              className="cursor-pointer rounded-full p-1 hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {busy && progress && (
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
          <div
            className="h-full origin-left rounded-full transition-transform duration-150 will-change-transform"
            style={{
              transform: `scaleX(${Math.max(0.06, Math.min(1, (progress.percent ?? 15) / 100))})`,
              backgroundColor: 'var(--accent)',
            }}
          />
        </div>
      )}
    </div>
  );
}
