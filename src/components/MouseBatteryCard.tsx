import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  ChevronDown,
  ExternalLink,
  Info,
  Keyboard,
  Radio,
  RefreshCw,
  Signal,
  Sparkles,
  Usb,
  Zap,
} from 'lucide-react';
import {
  MOUSE_BATTERY_PROFILES,
  POLLING_RATES,
  estimateMouseBattery,
  formatHoursHuman,
  voltageToPercent,
  type BatteryFeatureFlags,
  type PollingRateHz,
} from '../data/mouseBattery';
import { SlidingNumber } from './ui/SlidingNumber';
import { bridge, isTauri, type PeripheralTelemetryResponse } from '../lib/tauriBridge';

const LS_KEY = 'apex-studio-mouse-battery-v1';

interface SavedBatteryState {
  profileId: string;
  customBaseHours: number;
  percent: number;
  voltageMv: string;
  pollingHz: PollingRateHz;
  healthPercent: number;
  dailyHours: number;
  features: BatteryFeatureFlags;
}

const DEFAULT_STATE: SavedBatteryState = {
  profileId: 'finalmouse_ulx',
  customBaseHours: 80,
  percent: 62,
  voltageMv: '3890',
  pollingHz: 4000,
  healthPercent: 96,
  dailyHours: 3,
  features: {
    motionSync: false,
    rgbOn: false,
    continuousPlay: true,
    weakSignal: false,
  },
};

function loadState(): SavedBatteryState {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw) as Partial<SavedBatteryState>;
    return {
      ...DEFAULT_STATE,
      ...parsed,
      features: { ...DEFAULT_STATE.features, ...(parsed.features ?? {}) },
    };
  } catch {
    return DEFAULT_STATE;
  }
}

function nearestPollingRate(hz?: number | null): PollingRateHz | null {
  if (!hz || !Number.isFinite(hz)) return null;
  if (hz >= 6000) return 8000;
  if (hz >= 3000) return 4000;
  if (hz >= 1500) return 2000;
  if (hz >= 750) return 1000;
  return 500;
}

function formatRssiBars(rssi?: number | null): string {
  if (rssi === null || rssi === undefined) return '';
  const abs = Math.abs(rssi);
  if (abs < 40) return '极佳 (4/4)';
  if (abs < 50) return '良好 (3/4)';
  if (abs < 65) return '一般 (2/4)';
  return '较弱 (1/4)';
}

interface MouseBatteryCardProps {
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

export function MouseBatteryCard({ onToast }: MouseBatteryCardProps) {
  const [state, setState] = useState<SavedBatteryState>(loadState);
  const [live, setLive] = useState<PeripheralTelemetryResponse | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');
  const [showManual, setShowManual] = useState(() => !isTauri());

  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
    } catch {
      /* ignore storage errors */
    }
  }, [state]);

  const syncHardware = useCallback(async (silent = true) => {
    if (!isTauri()) return;
    setRefreshing(true);
    try {
      const data = await bridge.getPeripheralTelemetry();
      setLive(data);
      const m = data.mouse;
      if (m.connected) {
        setShowManual(false);
        setState((prev) => {
          const nextHz = nearestPollingRate(m.pollingRateHz) ?? prev.pollingHz;
          const nextPct =
            typeof m.batteryPercent === 'number'
              ? m.batteryPercent
              : typeof m.batteryVoltageMv === 'number'
                ? voltageToPercent(m.batteryVoltageMv, 'finalmouse_ulx')
                : prev.percent;
          const weakRf = typeof m.rssiDbm === 'number' ? Math.abs(m.rssiDbm) >= 65 : prev.features.weakSignal;
          return {
            ...prev,
            profileId: 'finalmouse_ulx',
            percent: nextPct,
            voltageMv: typeof m.batteryVoltageMv === 'number' ? String(m.batteryVoltageMv) : prev.voltageMv,
            pollingHz: nextHz,
            features: {
              ...prev.features,
              motionSync: typeof m.motionSync === 'boolean' ? m.motionSync : prev.features.motionSync,
              weakSignal: weakRf,
            },
          };
        });
        setLastSyncedAt(
          new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        );
        if (!silent) {
          onToast?.(`已自动同步 ${m.model}：${m.batteryPercent ?? '--'}% · ${m.pollingRateHz ?? '--'}Hz · ${m.dpi ?? '--'} DPI`, 'success');
        }
      } else if (!silent) {
        onToast?.('未检测到 Finalmouse ULX（请确认接收器已插入并唤醒鼠标）', 'info');
      }
    } catch (e) {
      if (!silent) onToast?.(`读取失败：${String(e)}`, 'warning');
    } finally {
      setRefreshing(false);
    }
  }, [onToast]);

  // Automatic initial read + gentle 30s background refresh (paused during Apex gameplay)
  useEffect(() => {
    void syncHardware(true);
    if (!isTauri()) return;
    const timer = window.setInterval(() => {
      if (!document.documentElement.classList.contains('game-mode')) {
        void syncHardware(true);
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [syncHardware]);

  const profile = useMemo(
    () => MOUSE_BATTERY_PROFILES.find((p) => p.id === state.profileId) ?? MOUSE_BATTERY_PROFILES[0],
    [state.profileId],
  );

  useEffect(() => {
    if (state.pollingHz > profile.maxPollingHz) {
      setState((prev) => ({ ...prev, pollingHz: profile.maxPollingHz }));
    }
  }, [profile.maxPollingHz, state.pollingHz]);

  const result = useMemo(
    () =>
      estimateMouseBattery({
        profile,
        customBaseHours: state.customBaseHours,
        percent: state.percent,
        pollingHz: state.pollingHz,
        healthPercent: state.healthPercent,
        dailyHours: state.dailyHours,
        features: state.features,
      }),
    [profile, state],
  );

  const saverHint = useMemo(() => {
    if (state.pollingHz <= 1000) return null;
    const lowerHz: PollingRateHz = state.pollingHz >= 4000 ? 2000 : 1000;
    const targetRow = result.table.find((r) => r.hz === lowerHz);
    if (!targetRow || targetRow.deltaVsCurrentHours <= 0.5) return null;
    return {
      lowerHz,
      gain: targetRow.deltaVsCurrentHours,
      targetRemaining: targetRow.remainingHours,
    };
  }, [state.pollingHz, result.table]);

  const liveMouse = live?.mouse.connected ? live.mouse : null;
  const liveKeyboard = live?.keyboard.connected ? live.keyboard : null;

  const BatteryIcon =
    result.urgency === 'critical'
      ? BatteryLow
      : result.urgency === 'warn'
        ? BatteryMedium
        : BatteryFull;

  const urgencyColor =
    result.urgency === 'critical'
      ? 'var(--danger)'
      : result.urgency === 'warn'
        ? 'var(--warning)'
        : 'var(--success)';

  const toggleFeature = (key: keyof BatteryFeatureFlags) => {
    setState((prev) => ({
      ...prev,
      features: { ...prev.features, [key]: !prev.features[key] },
    }));
  };

  return (
    <div className="space-y-4">
      {/* Main hero readout */}
      <div className="gemini-surface rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              {liveMouse ? (
                <span
                  className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                  style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-current" />
                  自动直读中 · {liveMouse.connectionMode === 'wired' ? '有线连接' : '2.4G 无线'}
                  {lastSyncedAt ? ` (${lastSyncedAt})` : ''}
                </span>
              ) : (
                <span
                  className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                  style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}
                >
                  <BatteryIcon className="h-3.5 w-3.5" style={{ color: urgencyColor }} />
                  {isTauri() ? '未检测到 ULX · 当前为估算模式' : '网页预览 · 桌面端自动直读真实电量'}
                </span>
              )}
              {liveKeyboard && (
                <span
                  className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                >
                  <Keyboard className="h-3 w-3" />
                  {liveKeyboard.model}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-baseline gap-2.5 pt-1">
              <span className="font-mono text-4xl font-semibold tracking-tight tabular-nums sm:text-5xl">
                <SlidingNumber value={result.remainingHours} />
              </span>
              <span className="text-base font-medium text-[var(--text-secondary)]">
                小时剩余续航
              </span>
              <span
                className="rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums"
                style={{ backgroundColor: 'var(--bg-card-subtle)', color: urgencyColor }}
              >
                {state.percent}%
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              约 <strong className="font-mono text-[var(--text-secondary)]">{formatHoursHuman(result.remainingHours)}</strong>
              {' · '}按每天 {state.dailyHours}h 算还能打{' '}
              <strong className="font-mono text-[var(--text-secondary)]">{result.daysLeft} 天</strong>
              {' · '}约{' '}
              <strong className="font-mono text-[var(--text-secondary)]">{result.approxMatches} 把</strong>排位
              {' · '}功耗 <span className="font-mono tabular-nums">{result.totalDrainMultiplier.toFixed(2)}×</span>
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {isTauri() && (
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void syncHardware(false)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-60"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                立即刷新
              </button>
            )}
            <button
              type="button"
              onClick={() => void bridge.openExternalUrl('https://xpanel.finalmouse.com')}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              XPANEL 调参
              <ExternalLink className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => void bridge.openExternalUrl('https://wootility.io')}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
            >
              Wootility
              <ExternalLink className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Auto-read live hardware specs strip */}
        {liveMouse && (
          <div
            className="mt-4 grid grid-cols-2 gap-2 rounded-2xl border p-3 text-xs sm:grid-cols-3 lg:grid-cols-6"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}
          >
            <div>
              <div className="text-[10.5px] text-[var(--text-muted)]">回报率</div>
              <div className="font-mono font-semibold tabular-nums">{liveMouse.pollingRateHz ?? '--'}Hz</div>
            </div>
            <div>
              <div className="text-[10.5px] text-[var(--text-muted)]">DPI</div>
              <div className="font-mono font-semibold tabular-nums">{liveMouse.dpi ?? '--'}</div>
            </div>
            <div>
              <div className="text-[10.5px] text-[var(--text-muted)]">Motion Sync</div>
              <div className="font-semibold">
                {liveMouse.motionSync === null || liveMouse.motionSync === undefined
                  ? '--'
                  : liveMouse.motionSync
                    ? '已开启 (+12%)'
                    : '已关闭'}
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-[var(--text-muted)]">LOD 静默高度</div>
              <div className="font-mono font-semibold tabular-nums">
                {liveMouse.liftOffDistanceMm ? `${liveMouse.liftOffDistanceMm} mm` : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-[var(--text-muted)] inline-flex items-center gap-1">
                <Signal className="h-3 w-3" />
                无线信号
              </div>
              <div className="font-mono font-semibold tabular-nums">
                {typeof liveMouse.rssiDbm === 'number'
                  ? `${liveMouse.rssiDbm} dBm`
                  : '--'}
              </div>
              {typeof liveMouse.rssiDbm === 'number' && (
                <div className="text-[10.5px] text-[var(--text-muted)]">{formatRssiBars(liveMouse.rssiDbm)}</div>
              )}
            </div>
            <div>
              <div className="text-[10.5px] text-[var(--text-muted)]">固件 / 供电</div>
              <div className="truncate font-mono text-[11px] font-medium">
                {liveMouse.mouseFirmware ?? '--'}
              </div>
              <div className="text-[10.5px] text-[var(--text-muted)]">
                {liveMouse.charging ? '充电中' : liveMouse.connectionMode === 'wired' ? '有线插电（电量读数偏高）' : '电池供电'}
              </div>
            </div>
          </div>
        )}

        {/* Battery visual bar */}
        <div className="mt-4 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>
              {profile.name} · 满电当前档约{' '}
              <span className="font-mono tabular-nums">{result.effectiveFullHours}h</span>
            </span>
            <span className="font-mono font-semibold tabular-nums text-[var(--text-primary)]">
              {state.percent}%
              {liveMouse?.batteryVoltageMv ? ` · ${(liveMouse.batteryVoltageMv / 1000).toFixed(2)}V` : ''}
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
            <div
              className="h-full origin-left rounded-full transition-transform duration-200 will-change-transform"
              style={{
                transform: `scaleX(${Math.max(0.02, Math.min(1, state.percent / 100))})`,
                backgroundColor: urgencyColor,
              }}
            />
          </div>
        </div>

        {saverHint && (
          <div
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2 text-xs"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}
          >
            <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              若降到 <strong className="font-mono">{saverHint.lowerHz}Hz</strong>，当前电量能从{' '}
              <strong className="font-mono">{result.remainingHours}h</strong> 延长到{' '}
              <strong className="font-mono text-[var(--text-primary)]">{saverHint.targetRemaining}h</strong>
              （多撑 <strong className="font-mono">+{saverHint.gain.toFixed(1)}h</strong>）
            </span>
            <button
              type="button"
              onClick={() => setState((prev) => ({ ...prev, pollingHz: saverHint.lowerHz }))}
              className="cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
            >
              模拟 {saverHint.lowerHz}Hz
            </button>
          </div>
        )}
      </div>

      {/* Polling comparison table + breakdown (always visible!) */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="gemini-surface rounded-3xl p-5 lg:col-span-7">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">各回报率还能用多久（点击行模拟切换）</h2>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              当前 {state.pollingHz}Hz
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-[11px] text-[var(--text-muted)]" style={{ borderColor: 'var(--border-subtle)' }}>
                  <th className="py-1.5 text-left font-medium">回报率</th>
                  <th className="py-1.5 text-right font-medium">功耗倍率</th>
                  <th className="py-1.5 text-right font-medium">满电总续航</th>
                  <th className="py-1.5 text-right font-medium">当前电量剩余</th>
                </tr>
              </thead>
              <tbody>
                {result.table.map((row) => {
                  const active = row.hz === state.pollingHz;
                  return (
                    <tr
                      key={row.hz}
                      onClick={() => row.supported && setState((prev) => ({ ...prev, pollingHz: row.hz }))}
                      className={`border-b last:border-b-0 ${row.supported ? 'cursor-pointer hover:bg-[var(--bg-hover)]' : 'opacity-40'}`}
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: active ? 'var(--accent-soft)' : undefined,
                        color: active ? 'var(--accent-text)' : 'var(--text-primary)',
                      }}
                    >
                      <td className="py-2 font-mono font-semibold tabular-nums">
                        {row.hz}Hz{active ? ' · 当前' : ''}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-[var(--text-muted)]">
                        {row.multiplier.toFixed(2)}×
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                        {row.fullHours}h
                      </td>
                      <td className="py-2 text-right font-mono font-semibold tabular-nums">
                        {row.remainingHours}h
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="gemini-surface rounded-3xl p-5 lg:col-span-5">
          <h2 className="mb-3 text-sm font-semibold">耗电构成</h2>
          <div className="space-y-2.5">
            {result.breakdown.map((item) => (
              <div key={item.id} className="space-y-1">
                <div className="flex justify-between text-[11.5px]">
                  <span className="text-[var(--text-secondary)]">{item.label}</span>
                  <span className="font-mono tabular-nums text-[var(--text-primary)]">{item.sharePct}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                  <div
                    className="h-full origin-left rounded-full transition-transform duration-200 will-change-transform"
                    style={{
                      transform: `scaleX(${Math.max(0.03, Math.min(1, item.sharePct / 100))})`,
                      backgroundColor: item.id === 'polling' ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
          <p className="mt-3.5 flex items-start gap-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            桌面端自动每 30 秒只读刷新（游戏中自动暂停），不写入任何板载配置。拔掉充电线 1 分钟后读数最准。
          </p>
        </div>
      </div>

      {/* Collapsible manual overrides (auto-collapsed when ULX is live) */}
      <div className="gemini-surface rounded-3xl p-4 sm:p-5">
        <button
          type="button"
          onClick={() => setShowManual((v) => !v)}
          className="flex w-full cursor-pointer items-center justify-between text-left text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <span className="inline-flex items-center gap-1.5">
            <Usb className="h-3.5 w-3.5" />
            手动模拟 / 更换其他鼠标型号（{showManual ? '点击收起' : '无需手动填，仅未连接时用'}）
          </span>
          <ChevronDown className={`h-4 w-4 transition-transform ${showManual ? 'rotate-180' : ''}`} />
        </button>

        {showManual && (
          <div className="mt-4 space-y-4 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <span className="font-medium text-[var(--text-secondary)]">鼠标型号</span>
                <select
                  value={state.profileId}
                  onChange={(e) => setState((prev) => ({ ...prev, profileId: e.target.value }))}
                  className="liquid-glass-input h-10 w-full rounded-xl px-3 text-xs outline-none"
                >
                  {MOUSE_BATTERY_PROFILES.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}（1K 约 {p.baseHoursAt1000Hz}h）
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="font-medium text-[var(--text-secondary)]">模拟电量</span>
                  <span className="font-mono font-semibold tabular-nums">{state.percent}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={state.percent}
                  onChange={(e) => setState((prev) => ({ ...prev, percent: Number(e.target.value) }))}
                  className="gemini-slider mt-2 w-full"
                />
              </label>
            </div>

            {profile.id === 'custom' && (
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-[var(--text-secondary)]">标称 1000Hz 满电续航（小时）</span>
                <input
                  type="number"
                  min={10}
                  max={300}
                  value={state.customBaseHours}
                  onChange={(e) =>
                    setState((prev) => ({
                      ...prev,
                      customBaseHours: Math.max(10, Math.min(300, Number(e.target.value) || 70)),
                    }))
                  }
                  className="liquid-glass-input h-9 w-40 rounded-xl px-3 font-mono text-xs tabular-nums outline-none"
                />
              </label>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                <Radio className="h-3.5 w-3.5" />
                模拟回报率
              </div>
              <div className="flex flex-wrap gap-1.5">
                {POLLING_RATES.map((hz) => {
                  const supported = hz <= profile.maxPollingHz;
                  const active = state.pollingHz === hz;
                  return (
                    <button
                      key={hz}
                      type="button"
                      disabled={!supported}
                      onClick={() => setState((prev) => ({ ...prev, pollingHz: hz }))}
                      className="cursor-pointer rounded-xl border px-3 py-1.5 font-mono text-xs font-medium tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-40"
                      style={{
                        borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                        backgroundColor: active ? 'var(--accent)' : 'var(--bg-card)',
                        color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                      }}
                    >
                      {hz}Hz
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                <Zap className="h-3.5 w-3.5" />
                功能与使用强度
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  { key: 'motionSync' as const, label: 'Motion Sync', impact: '+12%', disabled: false },
                  { key: 'continuousPlay' as const, label: '连续激战无休眠', impact: '+15%', disabled: false },
                  { key: 'weakSignal' as const, label: '弱信号重传', impact: '+10%', disabled: false },
                  {
                    key: 'rgbOn' as const,
                    label: profile.hasRgb ? 'RGB 灯效' : '无 RGB',
                    impact: profile.hasRgb ? '+18%' : '0%',
                    disabled: !profile.hasRgb,
                  },
                ].map((item) => {
                  const on = state.features[item.key] && !item.disabled;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      disabled={item.disabled}
                      aria-pressed={on}
                      onClick={() => toggleFeature(item.key)}
                      className="flex cursor-pointer items-center justify-between rounded-2xl border px-3 py-2 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                      style={{
                        borderColor: on ? 'var(--accent)' : 'var(--border-subtle)',
                        backgroundColor: on ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                        color: on ? 'var(--accent-text)' : 'var(--text-secondary)',
                      }}
                    >
                      <span className="truncate font-medium">{item.label}</span>
                      <span className="ml-1.5 shrink-0 font-mono text-[11px] tabular-nums opacity-80">
                        {item.impact}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">电池健康度</span>
                  <span className="font-mono tabular-nums">{state.healthPercent}%</span>
                </div>
                <input
                  type="range"
                  min={60}
                  max={100}
                  value={state.healthPercent}
                  onChange={(e) => setState((prev) => ({ ...prev, healthPercent: Number(e.target.value) }))}
                  className="gemini-slider w-full"
                />
              </label>
              <label className="space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">每天游戏时长</span>
                  <span className="font-mono tabular-nums">{state.dailyHours}h / 天</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={12}
                  step={0.5}
                  value={state.dailyHours}
                  onChange={(e) => setState((prev) => ({ ...prev, dailyHours: Number(e.target.value) }))}
                  className="gemini-slider w-full"
                />
              </label>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
