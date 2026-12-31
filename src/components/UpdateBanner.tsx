import { AnimatedShinyText } from './fx/AnimatedShinyText';
import { BorderBeam } from './fx/BorderBeam';
import { PressableButton } from './fx/PressableButton';
import { canAutoInstall, getManualDownloadTarget } from '../lib/appUpdate';
import { ArrowDownToLine, ExternalLink, Loader2, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { type AppUpdateInfo, type UpdateProgressEvent, bridge } from '../lib/tauriBridge';
import { showToast } from './ui/Toast';
import { GlassMarkdown } from './ui/GlassMarkdown';
import { StepProgress, type StepItem } from './ui/StepProgress';
import { CrossfadeLabel } from './ui/CrossfadeLabel';

const UPDATE_STEPS: StepItem[] = [
  { id: 'connecting', label: '连接源' },
  { id: 'downloading', label: '下载包' },
  { id: 'verifying', label: 'SHA-256 校验' },
  { id: 'installing', label: '静默重启' },
];

function getStepIndex(phase?: UpdateProgressEvent['phase']): number {
  switch (phase) {
    case 'connecting':
      return 0;
    case 'downloading':
      return 1;
    case 'verifying':
      return 2;
    case 'installing':
      return 3;
    case 'done':
      return UPDATE_STEPS.length;
    default:
      return 0;
  }
}

function fmtMb(bytes?: number) {
  if (!bytes || bytes <= 0) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface UpdateBannerProps {
  update: AppUpdateInfo;
  busy: boolean;
  progress: UpdateProgressEvent | null;
  error: string | null;
  onStartUpdate: (info: AppUpdateInfo) => void;
  onDismiss: () => void;
}

export function UpdateBanner({
  update,
  busy,
  progress,
  error,
  onStartUpdate,
  onDismiss,
}: UpdateBannerProps) {
  const direct = canAutoInstall(update);

  const phaseText =
    progress?.phase === 'connecting'
      ? progress.message ?? '正在连接下载源…'
      : progress?.phase === 'downloading'
        ? progress.total
          ? `正在下载更新… ${progress.percent ?? 0}% (${fmtMb(progress.downloaded)} / ${fmtMb(progress.total)})`
          : `正在下载更新… ${fmtMb(progress.downloaded)}`
        : progress?.phase === 'verifying'
          ? progress.message ?? '正在校验安装包完整性…'
          : progress?.phase === 'installing'
            ? progress.message ?? '正在静默安装并自动重启，完成后立即可用…'
            : '';

  return (
    <div
      className="page-view relative bg-[var(--bg-canvas)] rounded-2xl border px-4 py-3 text-xs"
      style={{ borderColor: error ? 'var(--warning)' : 'var(--accent)', color: 'var(--text-primary)' }}
    >
      {!busy && !error && <BorderBeam />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-auto basis-64 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <AnimatedShinyText
              key={update.latestVersion}
              className="type-label rounded-full px-2 py-0.5 font-mono font-semibold"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              NEW
            </AnimatedShinyText>
            <strong className="text-[13px]">发现新版本 v{update.latestVersion}</strong>
            <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
              当前 v{update.currentVersion}
            </span>
            {direct ? (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]"
                style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
              >
                <ShieldCheck className="h-3 w-3" />
                SHA-256 校验
              </span>
            ) : (
              <span style={{ color: 'var(--text-secondary)' }}>未启用签名验证，暂不支持一键静默更新（请前往官方发布页手动下载）</span>
            )}
          </div>
          {update.notes && !busy && !error && (
            <div className="line-clamp-2 type-caption reading-width" style={{ color: 'var(--text-secondary)' }}>
              <GlassMarkdown inline>{update.notes}</GlassMarkdown>
            </div>
          )}
          {direct && busy && phaseText && (
            <p className="text-[11.5px] font-medium" style={{ color: 'var(--accent-text)' }}>
              {phaseText}
            </p>
          )}
          {!busy && error && (
            <p role="alert" className="break-words text-[11.5px] font-medium" style={{ color: 'var(--warning)' }}>
              {error}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <PressableButton
            disabled={busy}
            onClick={() => onStartUpdate(update)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold shadow-sm transition-opacity hover:opacity-95 disabled:opacity-80"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : !direct ? (
              <ExternalLink className="h-3.5 w-3.5" />
            ) : error ? (
              <RefreshCw className="h-3.5 w-3.5" />
            ) : (
              <ArrowDownToLine className="h-3.5 w-3.5" />
            )}
            <CrossfadeLabel
              value={
                busy
                  ? !direct
                    ? '正在打开官方发布页…'
                    : progress?.phase === 'installing'
                      ? '正在重启…'
                      : '自动更新中…'
                  : error
                    ? direct
                      ? '重试更新'
                      : '重新打开官方发布页'
                    : direct
                      ? '一键更新并重启'
                      : '前往官方发布页'
              }
            />
          </PressableButton>
          {update.downloadUrl && direct && !busy && error && (
            <button
              type="button"
              onClick={() => {
                const target = getManualDownloadTarget(update);
                void bridge
                  .openExternalUrl(target.url)
                  .then(() => {
                    if (target.blockedUntrustedBinary) showToast(target.reason, 'warning');
                  })
                  .catch((e) => showToast(String(e), 'warning'));
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
            >
              改用网页下载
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

      {direct && (busy || error) && (
        <div className="mt-2.5 space-y-2">
          <StepProgress
            steps={UPDATE_STEPS}
            activeIndex={getStepIndex(progress?.phase)}
            failed={Boolean(error)}
          />
          {busy && progress && progress.phase !== 'connecting' && (progress.phase !== 'downloading' || !!progress.total) && (
            <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
              <div
                className="h-full origin-left rounded-full transition-transform duration-150 will-change-transform"
                style={{
                  transform: `scaleX(${Math.max(0, Math.min(1, (progress.percent ?? 15) / 100))})`,
                  backgroundColor: 'var(--accent)',
                }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
