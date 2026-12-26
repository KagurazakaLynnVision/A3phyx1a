import { motion } from 'framer-motion';
import { ArrowDownToLine, ExternalLink, Loader2, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { type AppUpdateInfo, type UpdateProgressEvent, bridge } from '../lib/tauriBridge';
import { MOTION_SPRINGS } from '../lib/motion';
import { GlassMarkdown } from './ui/GlassMarkdown';
import { StepProgress, type StepItem } from './ui/StepProgress';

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
    case 'done':
      return 3;
    default:
      return 0;
  }
}

function fmtMb(bytes?: number) {
  if (!bytes || bytes <= 0) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function isDirectInstallerUrl(url: string) {
  return /^https:\/\/.+\.(exe|msi)(\?.*)?$/i.test(url.trim());
}

/**
 * Given a primary installer URL and optional Cloudflare Worker URL, build an ordered
 * list of unique HTTPS installer candidates (Worker proxy mirror + manifest fallbacks).
 */
export function buildInstallerCandidates(
  primaryUrl: string,
  workerUrl: string,
  manifestFallbacks: string[] = [],
): { primary: string; fallbacks: string[] } {
  const candidates: string[] = [];
  const cleanPrimary = primaryUrl.trim();
  const cleanWorker = workerUrl.trim().replace(/\/$/, '');

  const pushUnique = (u: string) => {
    const trimmed = u.trim();
    if (isDirectInstallerUrl(trimmed) && !candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };

  if (cleanWorker && /^https:\/\//i.test(cleanWorker)) {
    const match = cleanPrimary.match(/^https:\/\/github\.com\/[^/]+\/[^/]+(\/releases\/download\/.+)$/i);
    if (match) {
      pushUnique(`${cleanWorker}${match[1]}`);
    }
  }
  pushUnique(cleanPrimary);
  for (const extra of manifestFallbacks) {
    pushUnique(extra);
  }

  if (candidates.length === 0) {
    return { primary: cleanPrimary, fallbacks: [] };
  }
  return {
    primary: candidates[0],
    fallbacks: candidates.slice(1),
  };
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
  const direct = isDirectInstallerUrl(update.downloadUrl);

  const phaseText =
    progress?.phase === 'connecting'
      ? progress.message ?? '正在连接下载源…'
      : progress?.phase === 'downloading'
        ? `正在下载更新… ${progress.percent ?? 0}%${progress.total ? ` (${fmtMb(progress.downloaded)} / ${fmtMb(progress.total)})` : ''}`
        : progress?.phase === 'verifying'
          ? progress.message ?? '正在校验安装包完整性…'
          : progress?.phase === 'installing'
            ? progress.message ?? '正在静默安装并自动重启，完成后立即可用…'
            : '';

  return (
    <motion.div
      initial={{ opacity: 0, y: -6, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={MOTION_SPRINGS.slide}
      className="gemini-surface rounded-2xl border px-4 py-3 text-xs"
      style={{ borderColor: error ? 'var(--warning)' : 'var(--accent)', color: 'var(--text-primary)' }}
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
          {update.notes && !busy && !error && (
            <div className="line-clamp-2 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
              <GlassMarkdown inline>{update.notes}</GlassMarkdown>
            </div>
          )}
          {busy && phaseText && (
            <p className="text-[11.5px] font-medium" style={{ color: 'var(--accent-text)' }}>
              {phaseText}
            </p>
          )}
          {!busy && error && (
            <p className="text-[11.5px] font-medium" style={{ color: 'var(--warning)' }}>
              {error}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => onStartUpdate(update)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90 disabled:opacity-65"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : error ? (
              <RefreshCw className="h-3.5 w-3.5" />
            ) : (
              <ArrowDownToLine className="h-3.5 w-3.5" />
            )}
            {busy
              ? progress?.phase === 'installing'
                ? '正在重启…'
                : '自动更新中…'
              : error
                ? '重试更新'
                : direct
                  ? '一键更新并重启'
                  : '前往下载'}
          </button>
          {update.downloadUrl && direct && !busy && error && (
            <button
              type="button"
              onClick={() => void bridge.openExternalUrl(update.downloadUrl)}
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

      {(busy || error) && (
        <div className="mt-2.5 space-y-2">
          <StepProgress
            steps={UPDATE_STEPS}
            activeIndex={error ? 1 : getStepIndex(progress?.phase)}
            failed={Boolean(error)}
          />
          {busy && progress && (
            <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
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
      )}
    </motion.div>
  );
}
