import { BatteryLevel } from './MetricVisuals';
import { BatteryReminder } from './BatteryReminder';
import { GlassRange } from './liquid-glass/glass-slider';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  batterySaverHint,
  nearestPollingRate,
  resolveBatteryReminderMode,
  resolveLiveMouseBatteryPercent,
  sanitizeBatteryPercent,
  sanitizeRssiDbm,
  sanitizeVoltageMv,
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
  pollingHz: PollingRateHz;
  healthPercent: number;
  dailyHours: number;
  features: BatteryFeatureFlags;
}

const DEFAULT_STATE: SavedBatteryState = {
  profileId: 'finalmouse_ulx',
  customBaseHours: 80,
  percent: 62,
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
    const within = (value: unknown, min: number, max: number, fallback: number) =>
      typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
    const features = { ...DEFAULT_STATE.features };
    for (const key of Object.keys(features) as (keyof BatteryFeatureFlags)[]) {
      const value = parsed.features?.[key];
      if (typeof value === 'boolean') features[key] = value;
    }
    return {
      profileId: MOUSE_BATTERY_PROFILES.find((p) => p.id === parsed.profileId)?.id ?? DEFAULT_STATE.profileId,
      customBaseHours: within(parsed.customBaseHours, 10, 300, DEFAULT_STATE.customBaseHours),
      healthPercent: within(parsed.healthPercent, 60, 100, DEFAULT_STATE.healthPercent),
      dailyHours: within(parsed.dailyHours, 1, 12, DEFAULT_STATE.dailyHours),
      pollingHz: parsed.pollingHz && POLLING_RATES.includes(parsed.pollingHz)
        ? parsed.pollingHz : DEFAULT_STATE.pollingHz,
      percent: Math.round(within(parsed.percent, 0, 100, DEFAULT_STATE.percent)),
      features,
    };
  } catch {
    return DEFAULT_STATE;
  }
}

function formatRssiBars(rssi?: number | null): string {
  const validRssi = sanitizeRssiDbm(rssi);
  if (validRssi === null) return '';
  const abs = Math.abs(validRssi);
  if (abs < 40) return '极佳 (4/4)';
  if (abs < 50) return '良好 (3/4)';
  if (abs < 65) return '一般 (2/4)';
  return '较弱 (1/4)';
}

interface MouseBatteryCardProps {
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

// Reuse an in-flight native read across StrictMode and quick tab switches.
let pendingRead: Promise<PeripheralTelemetryResponse> | null = null;

export function MouseBatteryCard({ onToast }: MouseBatteryCardProps) {
  const [filter, setFilter] = useState('');
  const [manual, setManual] = useState<SavedBatteryState>(loadState);
  const [live, setLive] = useState<PeripheralTelemetryResponse | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState('');
  const [showManual, setShowManual] = useState(() => !isTauri());
  const request = useRef(0);

  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(manual));
    } catch {
      /* ignore storage errors */
    }
  }, [manual]);

  const syncHardware = useCallback(async (silent = true) => {
    if (!isTauri() || showManual) return;
    const id = ++request.current;
    setRefreshing(true);
    try {
      pendingRead ??= bridge.getPeripheralTelemetry().finally(() => { pendingRead = null; });
      const data = await pendingRead;
      if (id !== request.current) return;
      if (data.error) throw new Error(data.error);
      const m = data.mouse;
      const valid = m.connected && (sanitizeBatteryPercent(m.batteryPercent) !== null || sanitizeVoltageMv(m.batteryVoltageMv) !== null);
      setLive(data);
      setLastSyncedAt(valid ? new Date().toLocaleTimeString('zh-CN') : '');
      if (!silent) {
        if (valid) {
          onToast?.(`已同步 ${m.model} · ${m.pollingRateHz ?? '--'}Hz · ${m.dpi ?? '--'} DPI`, 'success');
        } else {
          onToast?.('未读到 ULX 电量，请检查接收器并唤醒鼠标', 'info');
        }
      }
    } catch (e) {
      if (id !== request.current) return;
      setLive(null);
      setLastSyncedAt('');
      if (!silent) onToast?.(`读取失败：${String(e)}`, 'warning');
    } finally {
      if (id === request.current) setRefreshing(false);
    }
  }, [onToast, showManual]);

  useEffect(() => {
    if (!isTauri() || showManual) return;
    const poll = () => {
      if (!document.documentElement.classList.contains('game-mode') && !document.hidden) {
        void syncHardware();
      }
    };
    poll();
    const timer = window.setInterval(() => {
      if (!pendingRead) poll();
    }, 30_000);
    return () => {
      request.current++;
      window.clearInterval(timer);
    };
  }, [syncHardware, showManual]);

  const liveMouseCandidate = !showManual && lastSyncedAt && live?.mouse.connected ? live.mouse : null;
  const livePercent = liveMouseCandidate
    ? resolveLiveMouseBatteryPercent(liveMouseCandidate.batteryPercent, liveMouseCandidate.batteryVoltageMv, 'finalmouse_ulx')
    : null;
  const liveMouse = liveMouseCandidate && livePercent !== null ? liveMouseCandidate : null;
  const liveKeyboard = !showManual && live?.keyboard.connected ? live.keyboard : null;
  const livePollingHz = nearestPollingRate(liveMouse?.pollingRateHz);
  const liveVoltageMv = sanitizeVoltageMv(liveMouse?.batteryVoltageMv);
  const liveRssiDbm = sanitizeRssiDbm(liveMouse?.rssiDbm);
  const state: SavedBatteryState = liveMouse && livePercent !== null ? {
    ...manual,
    profileId: 'finalmouse_ulx',
    percent: livePercent,
    pollingHz: livePollingHz ?? DEFAULT_STATE.pollingHz,
    features: {
      ...manual.features,
      motionSync: liveMouse.motionSync ?? false,
      weakSignal: liveMouse.connectionMode === 'wireless' && liveRssiDbm !== null && liveRssiDbm <= -65,
    },
  } : manual;
  const displayPercent = sanitizeBatteryPercent(state.percent);

  const simulate = (pollingHz?: PollingRateHz) => {
    request.current++;
    setRefreshing(false);
    setLive(null);
    setLastSyncedAt('');
    if (pollingHz) setManual({ ...state, pollingHz });
    setShowManual(true);
  };

  const profile = useMemo(
    () => MOUSE_BATTERY_PROFILES.find((p) => p.id === state.profileId) ?? MOUSE_BATTERY_PROFILES[0],
    [state.profileId],
  );

  useEffect(() => {
    if (state.pollingHz > profile.maxPollingHz) {
      setManual((prev) => ({ ...prev, pollingHz: profile.maxPollingHz }));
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

  const query = filter.trim().toLowerCase().replace('罗技', 'logitech').replace('雷蛇', 'razer')
    .replace('卓威', 'zowie').replace(/[^a-z0-9一-龥+]/g, '');
  const matches = MOUSE_BATTERY_PROFILES.filter(p =>
    p.name.toLowerCase().replace(/[^a-z0-9一-龥+]/g, '').includes(query)
  );
  const saverHint = batterySaverHint(result, state.pollingHz);
  const reminderMode = resolveBatteryReminderMode({
    liveConnected: Boolean(liveMouse),
    batteryPercent: liveMouse?.batteryPercent,
    batteryVoltageMv: liveMouse?.batteryVoltageMv,
    fullSeconds: result.fullSeconds,
    remainingSeconds: result.remainingSeconds,
  });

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
    setManual((prev) => ({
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
                  {reminderMode.voltageOnly ? ' · 仅电压换算' : ''}
                  {lastSyncedAt ? ` (${lastSyncedAt})` : ''}
                </span>
              ) : (
                <span
                  className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                  style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}
                >
                  <BatteryIcon className="h-3.5 w-3.5" style={{ color: urgencyColor }} />
                  {!isTauri() ? '网页预览 · 手动模拟' : showManual ? '手动模拟' : refreshing ? '正在读取 ULX…' : '未读到 ULX 电量 · 当前为估算模式'}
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
              <span className="metric-value font-mono text-4xl font-semibold tracking-tight tabular-nums sm:text-5xl">
                {state.percent > 0 && result.remainingHours === 0
                  ? '<0.1'
                  : <SlidingNumber value={result.remainingHours} fractionDigits={1} />}
              </span>
              <span className="text-base font-medium text-[var(--text-secondary)]">
                小时可用
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              每天 {state.dailyHours} 小时，约可用 {result.remainingMinutes > 0 && !result.daysLeft ? '<0.1' : result.daysLeft} 天
              {' · '}约 {result.approxMatches} 把排位
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {isTauri() && (
              <button
                type="button"
                disabled={refreshing}
                onClick={() => showManual ? setShowManual(false) : void syncHardware(false)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-60"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                {showManual ? '恢复自动直读' : '立即刷新'}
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

        <BatteryReminder model={profile.name} automatic={reminderMode.automatic}
          seconds={reminderMode.seconds} voltageOnly={reminderMode.voltageOnly}/>
        {/* Auto-read live hardware specs strip */}
        {liveMouse && (
          <div
            className="mt-4 grid grid-cols-2 gap-2 rounded-2xl border p-3 text-xs sm:grid-cols-3 lg:grid-cols-6"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}
          >
            <div>
              <div className="text-[10.5px] text-[var(--text-muted)]">回报率</div>
              <div className="font-mono font-semibold tabular-nums">
                {livePollingHz ? `${liveMouse.pollingRateHz}Hz` : `${state.pollingHz}Hz（估算）`}
              </div>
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
                {liveMouse.liftOffDistanceMm != null ? `${liveMouse.liftOffDistanceMm} mm` : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10.5px] text-[var(--text-muted)] inline-flex items-center gap-1">
                <Signal className="h-3 w-3" />
                无线信号
              </div>
              <div className="font-mono font-semibold tabular-nums">
                {liveRssiDbm !== null ? `${liveRssiDbm} dBm` : '--'}
              </div>
              {liveRssiDbm !== null && (
                <div className="text-[10.5px] text-[var(--text-muted)]">{formatRssiBars(liveRssiDbm)}</div>
              )}
            </div>
            <div>
              <div className="text-[10.5px] text-[var(--text-muted)]">固件 / 供电</div>
              <div className="truncate font-mono text-[11px] font-medium">
                {liveMouse.mouseFirmware ?? '--'}
              </div>
              <div className="text-[10.5px] text-[var(--text-muted)]">
                {liveMouse.charging ? '充电中' : liveMouse.connectionMode === 'wired' ? '有线插电（电量读数偏高）' : liveMouse.charging === false ? '电池供电' : '充电状态未知'}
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
              {displayPercent !== null ? `${displayPercent}%` : '未知'}
              {liveVoltageMv !== null ? ` · ${(liveVoltageMv / 1000).toFixed(2)}V` : ''}
            </span>
          </div>
          <BatteryLevel percent={displayPercent} color={result.urgency === 'warn' || result.urgency === 'critical' ? urgencyColor : undefined} />
        </div>

        {saverHint && (
          <div
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2 text-xs"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}
          >
            <span className="inline-flex flex-wrap items-center gap-1.5 text-[var(--text-secondary)]">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              降至 {saverHint.lowerHz} Hz，预计多用 {saverHint.gain.toFixed(1)} 小时
            </span>
            <button
              type="button"
              onClick={() => simulate(saverHint.lowerHz)}
              className="cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
            >
              模拟 {saverHint.lowerHz}Hz
            </button>
          </div>
        )}
      </div>

      <details className="gemini-surface rounded-3xl p-5">
        <summary className="cursor-pointer text-sm font-semibold">回报率与耗电对比</summary>
        <div className="mt-4 grid gap-4 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-7">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">点击回报率模拟续航</h2>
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
                  {result.table.filter(row => row.supported).map((row) => {
                    const active = row.hz === state.pollingHz;
                    return (
                      <tr
                        key={row.hz}
                        onClick={() => row.supported && simulate(row.hz)}
                        className={`border-b last:border-b-0 ${row.supported ? 'cursor-pointer hover:bg-[var(--bg-hover)]' : 'opacity-40'}`}
                        style={{
                          borderColor: 'var(--border-subtle)',
                          backgroundColor: active ? 'var(--accent-soft)' : undefined,
                          color: active ? 'var(--accent-text)' : 'var(--text-primary)',
                        }}
                      >
                        <td className="py-2 font-mono font-semibold tabular-nums">
                          <button
                            type="button"
                            disabled={!row.supported}
                            aria-pressed={active}
                            onClick={(event) => { event.stopPropagation(); simulate(row.hz); }}
                          >
                            {row.hz}Hz{active ? ' · 当前' : ''}
                          </button>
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

          <div className="min-w-0 lg:col-span-5">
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
              仅 ULX 支持电量直读，其他型号按手动输入估算。游戏中暂停页面刷新，已开启的提醒继续运行。
            </p>
          </div>
        </div>
      </details>

      {/* Collapsible manual overrides (auto-collapsed when ULX is live) */}
      <div className="gemini-surface rounded-3xl p-4 sm:p-5">
        <button
          type="button"
          aria-expanded={showManual}
          onClick={() => showManual ? setShowManual(false) : simulate()}
          className="flex w-full cursor-pointer items-center justify-between text-left text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <span className="inline-flex items-center gap-1.5">
            <Usb className="h-3.5 w-3.5" />
            {showManual && isTauri() ? '收起并恢复 ULX 直读' : '选择鼠标与模拟电量'} · {MOUSE_BATTERY_PROFILES.length - 1} 个预设
          </span>
          <ChevronDown className={`h-4 w-4 transition-transform ${showManual ? 'rotate-180' : ''}`} />
        </button>

        {showManual && (
          <div className="mt-4 space-y-4 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <span className="font-medium text-[var(--text-secondary)]">鼠标型号</span>
                <input type="search" aria-label="搜索鼠标型号" value={filter} placeholder="输入品牌或型号，如 VXE、GPX、雷蛇"
                  onChange={e => setFilter(e.target.value)} className="liquid-glass-input h-9 w-full rounded-xl px-3"/>
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-medium text-[var(--text-secondary)]">选择预设</span>
                <select
                  disabled={!matches.length}
                  value={matches.includes(profile) ? profile.id : ''}
                  onChange={e => {
                    const profileId = e.target.value;
                    setManual(prev => ({ ...prev, profileId }));
                    setFilter('');
                  }}
                  className="liquid-glass-input h-10 w-full rounded-xl px-3 text-xs outline-none"
                >
                  {!matches.includes(profile) && <option disabled value="">{matches.length ? '选择型号' : '未找到型号'}</option>}
                  {matches.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}（1K 约 {p.id === 'custom' ? state.customBaseHours : p.baseHoursAt1000Hz}h）
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs sm:col-span-2">
                <div className="flex justify-between">
                  <span className="font-medium text-[var(--text-secondary)]">模拟电量</span>
                  <span className="font-mono font-semibold tabular-nums">{state.percent}%</span>
                </div>
                <GlassRange aria-label="模拟电量"
                  min={0}
                  max={100}
                  value={state.percent}
                  onChange={(e) => setManual((prev) => ({ ...prev, percent: Number(e.target.value) }))}
                  className="mt-2 w-full"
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
                  defaultValue={state.customBaseHours}
                  onChange={(e) => {
                    const hours = e.target.valueAsNumber;
                    if (hours >= 10 && hours <= 300) setManual((prev) => ({ ...prev, customBaseHours: hours }));
                  }}
                  onBlur={(e) => { e.target.value = String(state.customBaseHours); }}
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
                      onClick={() => setManual((prev) => ({ ...prev, pollingHz: hz }))}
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
                <GlassRange aria-label="电池健康度"
                  min={60}
                  max={100}
                  value={state.healthPercent}
                  onChange={(e) => setManual((prev) => ({ ...prev, healthPercent: Number(e.target.value) }))}
                  className="w-full"
                />
              </label>
              <label className="space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">每天游戏时长</span>
                  <span className="font-mono tabular-nums">{state.dailyHours}h / 天</span>
                </div>
                <GlassRange aria-label="每天游戏时长"
                  min={1}
                  max={12}
                  step={0.5}
                  value={state.dailyHours}
                  onChange={(e) => setManual((prev) => ({ ...prev, dailyHours: Number(e.target.value) }))}
                  className="w-full"
                />
              </label>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
