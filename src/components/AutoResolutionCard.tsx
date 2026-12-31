import { useEffect, useState } from 'react';
import { Monitor, RotateCcw, Sparkles, ArrowRightLeft } from 'lucide-react';
import { isBackgroundThrottled, subscribeThrottleState } from '../lib/gameModeRuntime';
import {
  type AutoResConfig,
  type DisplayResStatus,
  bridge,
  isTauri,
} from '../lib/tauriBridge';
import { Switch } from './ui/Switch';
import { featureDisabledMessage, isFeatureEnabled } from '../config/featureFlags';

const STORAGE_KEY = 'apex-studio-auto-res-v1';

const QUICK_RESOLUTIONS = [
  { label: '1920×1440', w: 1920, h: 1440, tag: '4:3 高清' },
  { label: '1440×1080', w: 1440, h: 1080, tag: '4:3 经典' },
  { label: '1728×1080', w: 1728, h: 1080, tag: '16:10' },
  { label: '1280×960', w: 1280, h: 960, tag: '4:3 流畅' },
];

function loadSavedConfig(): AutoResConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { width: 1920, height: 1440, restoreOnAltTab: true };
    const p = JSON.parse(raw) as Partial<AutoResConfig>;
    return {
      width: Math.min(7680, Math.max(640, Number(p.width) || 1920)),
      height: Math.min(4320, Math.max(480, Number(p.height) || 1440)),
      restoreOnAltTab: p.restoreOnAltTab !== false,
    };
  } catch {
    return { width: 1920, height: 1440, restoreOnAltTab: true };
  }
}

interface AutoResolutionCardProps {
  selectedWidth?: number;
  selectedHeight?: number;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

export function AutoResolutionCard({
  selectedWidth,
  selectedHeight,
  onToast,
}: AutoResolutionCardProps) {
  const resSwitchEnabled = isFeatureEnabled('displayResolutionSwitch');
  const [config, setConfig] = useState<AutoResConfig>(loadSavedConfig);
  const [status, setStatus] = useState<DisplayResStatus | null>(null);
  const [busy, setBusy] = useState(false);

  const persist = (next: AutoResConfig) => {
    setConfig(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    let active = true;
    const refresh = () => {
      bridge.getDisplayResStatus().then((st) => {
        if (active) setStatus(st);
      }).catch(() => {});
    };
    refresh();
    const timer = window.setInterval(() => {
      if (!isBackgroundThrottled()) refresh();
    }, 3000);
    const unsubscribe = subscribeThrottleState((throttled) => {
      if (!throttled) refresh();
    });
    return () => {
      active = false;
      window.clearInterval(timer);
      unsubscribe();
    };
  }, []);

  const syncConfig = async (next: AutoResConfig, keepAuto?: boolean) => {
    persist(next);
    const shouldAuto = keepAuto ?? Boolean(status?.autoEnabled);
    if (!shouldAuto || !resSwitchEnabled) return;
    try {
      const st = await bridge.setDisplayResAuto(true, next);
      setStatus(st);
    } catch (e) {
      onToast(`更新自动分辨率配置失败：${String(e)}`, 'warning');
    }
  };

  const handleToggleAuto = async (enabled: boolean) => {
    if (enabled && !resSwitchEnabled) {
      onToast(featureDisabledMessage('displayResolutionSwitch'), 'warning');
      return;
    }
    setBusy(true);
    try {
      const st = await bridge.setDisplayResAuto(enabled, config);
      setStatus(st);
      onToast(
        enabled
          ? `已开启：打开 Apex 时桌面自动切换为 ${config.width}×${config.height}，退出自动恢复`
          : '已关闭自动切换桌面分辨率（并已恢复原生模式）',
        'success',
      );
    } catch (e) {
      onToast(String(e), 'warning');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleAltTab = async (restoreOnAltTab: boolean) => {
    const next = { ...config, restoreOnAltTab };
    persist(next);
    if (status?.autoEnabled && resSwitchEnabled) {
      try {
        const st = await bridge.setDisplayResAuto(true, next);
        setStatus(st);
      } catch (e) {
        onToast(String(e), 'warning');
      }
    }
    onToast(
      restoreOnAltTab
        ? '已设为「切屏自动恢复桌面分辨率」（Alt+Tab 回到高清桌面）'
        : '已设为「切屏保持游戏分辨率」（Alt+Tab 秒切不黑屏闪烁）',
      'info',
    );
  };

  const handleApplyNow = async () => {
    if (!resSwitchEnabled) {
      onToast(featureDisabledMessage('displayResolutionSwitch'), 'warning');
      return;
    }
    setBusy(true);
    try {
      const st = await bridge.applyDisplayResNow(config);
      setStatus(st);
      onToast(`已临时切换桌面为 ${config.width}×${config.height}（重启或点恢复即还原）`, 'success');
    } catch (e) {
      onToast(String(e), 'warning');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreNow = async () => {
    setBusy(true);
    try {
      const st = await bridge.restoreDisplayResNow();
      setStatus(st);
      onToast('已恢复原生桌面分辨率', 'success');
    } catch (e) {
      onToast(String(e), 'warning');
    } finally {
      setBusy(false);
    }
  };

  const isWinDesktop = isTauri() && navigator.userAgent.includes('Windows');

  return (
    <div className="gemini-surface space-y-4 rounded-3xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
          >
            <Monitor className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                打开游戏自动切换桌面分辨率
              </h2>
              <span
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                style={{
                  backgroundColor: status?.applied
                    ? 'var(--success-soft)'
                    : status?.autoEnabled
                      ? 'var(--accent-soft)'
                      : 'var(--bg-card-subtle)',
                  color: status?.applied
                    ? 'var(--success)'
                    : status?.autoEnabled
                      ? 'var(--accent-text)'
                      : 'var(--text-muted)',
                }}
              >
                {status?.applied
                  ? `已切换 ${status.targetWidth}×${status.targetHeight}`
                  : status?.autoEnabled
                    ? '监听 Apex 中'
                    : '未开启'}
              </span>
            </div>
            <p className="mt-0.5 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
              启动 Apex 自动切到目标分辨率（画面更清晰、鼠标更跟手），<strong>关游戏自动还原原生</strong>。使用临时模式切换，不改写系统默认注册表。
            </p>
          </div>
        </div>

        <label className="flex shrink-0 items-center gap-2 text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
          自动切换
          <Switch
            label="自动切换分辨率"
            checked={Boolean(status?.autoEnabled)}
            onChange={(v) => void handleToggleAuto(v)}
            disabled={busy || (!status?.autoEnabled && !resSwitchEnabled)}
          />
        </label>
      </div>

      {!resSwitchEnabled && (
        <p className="rounded-xl bg-amber-500/12 px-3 py-2 text-[11px] text-[var(--warning)]">
          {featureDisabledMessage('displayResolutionSwitch')}
        </p>
      )}

      {/* Alt+Tab switch + current monitor status */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div
          className="flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-xs"
          style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-start gap-2">
            <ArrowRightLeft className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-secondary)' }} />
            <div>
              <div className="font-medium" style={{ color: 'var(--text-primary)' }}>
                切屏时自动恢复桌面分辨率
              </div>
              <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                {config.restoreOnAltTab
                  ? '开启：Alt+Tab 回桌面还原原生，切回游戏再切换'
                  : '关闭：游戏运行期间始终保持目标分辨率，秒切不黑屏'}
              </div>
            </div>
          </div>
          <Switch
            label="切屏时自动恢复桌面分辨率"
            checked={config.restoreOnAltTab}
            onChange={(v) => void handleToggleAltTab(v)}
            disabled={busy || !resSwitchEnabled}
          />
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs"
          style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
        >
          <div>
            <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>当前桌面 / 刷新率</div>
            <div className="font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
              {status && status.currentWidth > 0
                ? `${status.currentWidth}×${status.currentHeight} @ ${status.currentHz}Hz`
                : isWinDesktop ? '读取中…' : '预览模式（仅 Windows 生效）'}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {resSwitchEnabled && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleApplyNow()}
                className="cursor-pointer rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-60"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                立即测试
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRestoreNow()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)] disabled:opacity-60"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
            >
              <RotateCcw className="h-3 w-3" />
              恢复原生
            </button>
          </div>
        </div>
      </div>

      {/* Target resolution picker */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>目标桌面分辨率：</span>
        {QUICK_RESOLUTIONS.map((item) => {
          const active = config.width === item.w && config.height === item.h;
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => void syncConfig({ ...config, width: item.w, height: item.h })}
              className="cursor-pointer rounded-xl border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors"
              style={{
                borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
              }}
            >
              {item.label}
            </button>
          );
        })}
        {selectedWidth && selectedHeight && (selectedWidth !== config.width || selectedHeight !== config.height) && (
          <button
            type="button"
            onClick={() => void syncConfig({ ...config, width: selectedWidth, height: selectedHeight })}
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-medium"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
          >
            <Sparkles className="h-3 w-3" />
            跟随上方预设 ({selectedWidth}×{selectedHeight})
          </button>
        )}
        <div className="ml-auto flex items-center gap-1.5 font-mono text-[11px]">
          <input
            type="number"
            min={640}
            max={7680}
            value={config.width}
            onChange={(e) => persist({ ...config, width: Math.max(640, Math.min(7680, Number(e.target.value) || 640)) })}
            aria-label="目标宽度"
            className="w-20 rounded-xl border px-2 py-1 text-center outline-none focus:border-[var(--accent)]"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          />
          <span style={{ color: 'var(--text-muted)' }}>×</span>
          <input
            type="number"
            min={480}
            max={4320}
            value={config.height}
            onChange={(e) => persist({ ...config, height: Math.max(480, Math.min(4320, Number(e.target.value) || 480)) })}
            aria-label="目标高度"
            className="w-20 rounded-xl border px-2 py-1 text-center outline-none focus:border-[var(--accent)]"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          />
        </div>
      </div>

      {status?.lastError && (
        <div
          className="rounded-xl border px-3 py-2 text-[11px]"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-primary)' }}
        >
          提示：{status.lastError}
        </div>
      )}
    </div>
  );
}
