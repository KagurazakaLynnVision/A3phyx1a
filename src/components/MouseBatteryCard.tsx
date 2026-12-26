import { useEffect, useMemo, useState } from 'react';
import {
  BatteryLow,
  BatteryMedium,
  BatteryFull,
  ExternalLink,
  Info,
  Radio,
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
import { bridge } from '../lib/tauriBridge';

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
    motionSync: true,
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

interface WebHidLike {
  requestDevice(opts: { filters: Array<{ vendorId: number }> }): Promise<Array<{ productName?: string; vendorId?: number; productId?: number }>>;
}

interface MouseBatteryCardProps {
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

export function MouseBatteryCard({ onToast }: MouseBatteryCardProps) {
  const [state, setState] = useState<SavedBatteryState>(loadState);
  const [detectedLabel, setDetectedLabel] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
    } catch {
      /* ignore storage errors */
    }
  }, [state]);

  const profile = useMemo(
    () => MOUSE_BATTERY_PROFILES.find((p) => p.id === state.profileId) ?? MOUSE_BATTERY_PROFILES[0],
    [state.profileId],
  );

  // Clamp polling rate when switching to a mouse that doesn't support 4K/8K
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

  const handleDetectHid = async () => {
    const nav = navigator as Navigator & { hid?: WebHidLike };
    if (!nav.hid?.requestDevice) {
      onToast?.('当前运行环境暂不支持弹窗选择 WebHID，请直接使用下方 XPANEL / Wootility 查精确电量', 'info');
      return;
    }
    try {
      const devices = await nav.hid.requestDevice({
        filters: [
          { vendorId: 0x361d }, // Finalmouse ULX
          { vendorId: 0x31e3 }, // Wooting
          { vendorId: 0x046d }, // Logitech G
          { vendorId: 0x1532 }, // Razer
        ],
      });
      if (!devices.length) return;
      const dev = devices[0];
      const name = dev.productName || `USB 设备 (${(dev.vendorId ?? 0).toString(16)}:${(dev.productId ?? 0).toString(16)})`;
      setDetectedLabel(name);
      if (dev.vendorId === 0x361d) {
        setState((prev) => ({ ...prev, profileId: 'finalmouse_ulx' }));
      } else if (dev.vendorId === 0x046d) {
        setState((prev) => ({ ...prev, profileId: 'gpx_superlight_2' }));
      } else if (dev.vendorId === 0x1532) {
        setState((prev) => ({ ...prev, profileId: 'razer_viper_v3_pro' }));
      }
      onToast?.(`已识别设备：${name}`, 'success');
    } catch {
      onToast?.('已取消设备识别（不写入任何板载配置）', 'info');
    }
  };

  const applyVoltage = (raw: string) => {
    setState((prev) => {
      const mv = Number(raw);
      if (raw.trim() && Number.isFinite(mv) && mv >= 3200 && mv <= 4300) {
        return { ...prev, voltageMv: raw, percent: voltageToPercent(mv) };
      }
      return { ...prev, voltageMv: raw };
    });
  };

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
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--bg-card-subtle)',
                  color: urgencyColor,
                }}
              >
                <BatteryIcon className="h-3.5 w-3.5" />
                {result.urgency === 'critical'
                  ? '电量偏低 · 建议赛前充电'
                  : result.urgency === 'warn'
                    ? '注意补电'
                    : '续航充足'}
              </span>
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                功耗倍率 {result.totalDrainMultiplier.toFixed(2)}×（基准 1000Hz）
              </span>
            </div>

            <div className="flex flex-wrap items-baseline gap-2.5 pt-1">
              <span className="font-mono text-4xl font-semibold tracking-tight tabular-nums sm:text-5xl">
                <SlidingNumber value={result.remainingHours.toFixed(1)} />
              </span>
              <span className="text-base font-medium text-[var(--text-secondary)]">
                小时剩余续航
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              约 <strong className="font-mono text-[var(--text-secondary)]">{formatHoursHuman(result.remainingHours)}</strong>
              {' · '}按每天 {state.dailyHours}h 算还能用{' '}
              <strong className="font-mono text-[var(--text-secondary)]">{result.daysLeft} 天</strong>
              {' · '}约{' '}
              <strong className="font-mono text-[var(--text-secondary)]">{result.approxMatches} 把</strong>排位（按 18min/局）
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleDetectHid()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
            >
              <Usb className="h-3.5 w-3.5" />
              识别外设
            </button>
            {profile.driverUrl && (
              <button
                type="button"
                onClick={() => void bridge.openExternalUrl(profile.driverUrl!)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <BatteryFull className="h-3.5 w-3.5" />
                打开 {profile.driverName} 查精确电量
                <ExternalLink className="h-3 w-3" />
              </button>
            )}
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

        {/* Battery level visual bar */}
        <div className="mt-4 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>
              {detectedLabel ? `已识别：${detectedLabel}` : profile.name} · 满电当前档约{' '}
              <span className="font-mono tabular-nums">{result.effectiveFullHours}h</span>
            </span>
            <span className="font-mono font-semibold tabular-nums text-[var(--text-primary)]">
              {state.percent}%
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
              若临时从 <strong className="font-mono">{state.pollingHz}Hz</strong> 降到{' '}
              <strong className="font-mono">{saverHint.lowerHz}Hz</strong>，当前电量可延长到{' '}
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

      {/* Controls grid */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Left: mouse & current battery */}
        <div className="gemini-surface space-y-4 rounded-3xl p-5 lg:col-span-7">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-[var(--text-secondary)]">鼠标型号（默认 Finalmouse ULX）</span>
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
              <span className="font-medium text-[var(--text-secondary)]">
                直接填 XPANEL 电压（mV，自动折算 %）
              </span>
              <input
                type="number"
                min={3300}
                max={4200}
                step={10}
                value={state.voltageMv}
                onChange={(e) => applyVoltage(e.target.value)}
                placeholder="如 3890"
                className="liquid-glass-input h-10 w-full rounded-xl px-3 font-mono text-xs tabular-nums outline-none"
              />
            </label>
          </div>

          {profile.id === 'custom' && (
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[var(--text-secondary)]">
                标称 1000Hz 满电续航（小时）
              </span>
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

          {/* Battery slider */}
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs">
              <span className="font-medium text-[var(--text-secondary)]">当前剩余电量</span>
              <span className="font-mono font-semibold tabular-nums">{state.percent}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={state.percent}
              onChange={(e) => setState((prev) => ({ ...prev, percent: Number(e.target.value) }))}
              className="gemini-slider w-full"
            />
          </div>

          {/* Polling rate selector */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
                <Radio className="h-3.5 w-3.5" />
                当前回报率 (Polling Rate)
              </span>
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                最高支持 {profile.maxPollingHz}Hz
              </span>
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

          {/* Feature toggles */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
              <Zap className="h-3.5 w-3.5" />
              开启的功能与使用场景
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {[
                { key: 'motionSync' as const, label: 'Motion Sync / 竞技追踪', impact: '+12%', disabled: false },
                { key: 'continuousPlay' as const, label: '连续激战无休眠', impact: '+15%', disabled: false },
                { key: 'weakSignal' as const, label: '接收器较远 / 弱信号重传', impact: '+10%', disabled: false },
                {
                  key: 'rgbOn' as const,
                  label: profile.hasRgb ? 'RGB 灯效常亮' : 'RGB 灯效（当前型号无）',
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
                    <span className="ml-2 shrink-0 font-mono text-[11px] tabular-nums opacity-80">
                      {item.impact}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Health & daily hours */}
          <div className="grid gap-3 pt-1 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">电池健康度（老化折损）</span>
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
                <span className="text-[var(--text-secondary)]">每天玩游戏时长</span>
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

        {/* Right: comparison table + breakdown */}
        <div className="space-y-4 lg:col-span-5">
          <div className="gemini-surface rounded-3xl p-5">
            <h2 className="mb-3 text-sm font-semibold">各回报率续航对照（点行切换）</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b text-[11px] text-[var(--text-muted)]" style={{ borderColor: 'var(--border-subtle)' }}>
                    <th className="py-1.5 text-left font-medium">回报率</th>
                    <th className="py-1.5 text-right font-medium">倍率</th>
                    <th className="py-1.5 text-right font-medium">满电</th>
                    <th className="py-1.5 text-right font-medium">当前剩余</th>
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

          <div className="gemini-surface rounded-3xl p-5">
            <h2 className="mb-3 text-sm font-semibold">耗电构成估算</h2>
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
              {profile.note} 当前为纯前端零风险估算（不向鼠标闪存写入任何指令）；后续真机抓包核对 ULX 固件报文后再接入免网页直读电量。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
