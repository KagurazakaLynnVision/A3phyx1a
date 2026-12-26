import { useEffect, useMemo, useState } from 'react';
import { copyTextSafe } from '../lib/clipboard';
import { Copy, RotateCw, Sparkles, Check, AlertCircle, Crosshair, Gauge, AlertTriangle, Gamepad2 } from 'lucide-react';
import {
  BLACK_CROSSHAIR_LAUNCH,
  CrosshairMode,
  FPS_MAX_STOPS,
  LAUNCH_OPTIONS_CATALOG,
  LaunchBuilderState,
  LaunchCategory,
  LaunchReliability,
  RESOLUTION_PRESETS,
  buildLaunchOptionTokens,
  createNonameLaunchState,
  fovToScale,
} from '../data/launchOptions';
import type { HardwareInfo } from '../data/videoPresets';
import { SteamAccount, bridge, isTauri } from '../lib/tauriBridge';
import { Switch } from '../components/ui/Switch';
import { AutoResolutionCard } from '../components/AutoResolutionCard';

interface LaunchOptionsPageProps {
  syncVersion?: number;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

const CATEGORIES: LaunchCategory[] = ['性能与帧率', '画面与视野', '调试与显示', '语音与杂项', '已失效/避坑'];
type FilterMode = 'all' | LaunchReliability;

export function LaunchOptionsPage({ syncVersion = 0, onToast }: LaunchOptionsPageProps) {
  const [accounts, setAccounts] = useState<SteamAccount[]>([]);
  const [steamRunning, setSteamRunning] = useState(false);
  const [selectedSteamId, setSelectedSteamId] = useState('');
  const [state, setState] = useState<LaunchBuilderState>(() => createNonameLaunchState());
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [copied, setCopied] = useState(false);
  const [applying, setApplying] = useState(false);
  const [hardware, setHardware] = useState<HardwareInfo | null>(null);

  useEffect(() => {
    let active = true;
    bridge.getHardwareInfo().then(info => { if (active) setHardware(info); }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    (async () => {
      const res = await bridge.listSteamAccounts();
      setAccounts(res.accounts);
      setSteamRunning(res.steamRunning);
      if (res.accounts.length > 0) setSelectedSteamId(res.accounts[0].steamId3);
    })();
  }, []);

  useEffect(() => {
    if (syncVersion > 0) {
      setState(createNonameLaunchState());
    }
  }, [syncVersion]);

  const commandTokens = useMemo(() => buildLaunchOptionTokens(state), [state]);
  const commandString = useMemo(() => commandTokens.map((t) => t.flag).join(" "), [commandTokens]);
  const selectedRes = useMemo(
    () => RESOLUTION_PRESETS.find((r) => r.id === state.resolutionId),
    [state.resolutionId]
  );

  const counts = useMemo(() => {
    const map: Record<FilterMode, number> = {
      all: LAUNCH_OPTIONS_CATALOG.length,
      实测有效: 0,
      按需谨慎: 0,
      '已失效/安慰剂': 0,
    };
    for (const item of LAUNCH_OPTIONS_CATALOG) {
      map[item.reliability] += 1;
    }
    return map;
  }, []);

  const handleApplyNoname = () => {
    setState(createNonameLaunchState());
    onToast('已套用无名（iHateTheWorld）置顶动态启动项预设', 'info');
  };

  const handleSelectResolution = (id: string) => {
    const res = RESOLUTION_PRESETS.find((r) => r.id === id);
    if (!res) return;
    setState((prev) => ({
      ...prev,
      resolutionId: id,
      enabledIds: {
        ...prev.enabledIds,
        letterbox: res.stretched ? true : prev.enabledIds.letterbox,
      },
      values: {
        ...prev.values,
        letterbox: res.stretched ? '1.0' : prev.values.letterbox,
      },
    }));
    if (res.stretched) {
      onToast(`已联动开启 +mat_letterbox_aspect_min 1.0（${res.aspect} 去黑边）`, 'info');
    }
  };

  const handleCopy = async () => {
    const ok = await copyTextSafe(commandString);
    if (ok) {
      setCopied(true);
      onToast('启动项已复制到剪贴板', 'success');
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      onToast('复制失败，请手动选中复制', 'warning');
    }
  };

  const handleWriteSteam = async (restartSteam: boolean) => {
    if (!selectedSteamId) {
      onToast('未检测到 Steam 账号，请先点击复制启动项', 'warning');
      return;
    }
    setApplying(true);
    try {
      const msg = await bridge.applySteamLaunchOptions(selectedSteamId, commandString, restartSteam);
      onToast(msg, 'success');
    } catch (e) {
      onToast(`写入失败：${String(e)}`, 'warning');
    } finally {
      setApplying(false);
    }
  };

  const isBlackCrosshair = state.crosshairMode === 'black';
  const rgbHex = isBlackCrosshair
    ? '#000000'
    : state.crosshairMode === 'noname'
    ? '#1ceaff'
    : state.crosshairMode === 'neon_green'
    ? '#00ff00'
    : state.crosshairMode === 'magenta'
    ? '#ff00ff'
    : `#${[state.crosshair.r, state.crosshair.g, state.crosshair.b]
        .map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0'))
        .join('')}`;

  const setCrosshairMode = (mode: CrosshairMode) => {
    setState((prev) => ({
      ...prev,
      enableCrosshair: true,
      crosshairMode: mode,
      crosshair:
        mode === 'noname'
          ? { r: 28, g: 234, b: 255 }
          : mode === 'neon_green'
          ? { r: 0, g: 255, b: 0 }
          : mode === 'magenta'
          ? { r: 255, g: 0, b: 255 }
          : prev.crosshair,
    }));
  };

  const monitorW = hardware && hardware.monitorWidth > 0 ? hardware.monitorWidth : null;
  const monitorH = hardware && hardware.monitorHeight > 0 ? hardware.monitorHeight : null;
  const monitorTier =
    monitorH === null ? null : monitorH >= 2160 ? '4K' : monitorH >= 1440 ? '2K' : monitorH >= 1080 ? '1K' : `${monitorH}p`;
  const yMatchedStretched = useMemo(() => {
    if (!monitorW || !monitorH) return [];
    return RESOLUTION_PRESETS.filter((r) => r.stretched && r.height === monitorH && r.width <= monitorW);
  }, [monitorW, monitorH]);
  const monitorCurrentHz = hardware && hardware.refreshRate > 0 ? hardware.refreshRate : null;
  const monitorMaxHz = hardware?.maxRefreshRate && hardware.maxRefreshRate > 0 ? hardware.maxRefreshRate : monitorCurrentHz;
  const showMonitorMarker = monitorMaxHz !== null && monitorMaxHz > 0 && monitorMaxHz <= 300;
  const monitorUnderclocked = monitorMaxHz !== null && monitorCurrentHz !== null && monitorMaxHz > monitorCurrentHz;
  const pct = showMonitorMarker ? (monitorMaxHz / 300) * 100 : 0;
  const inBhopWarningZone = state.enableFpsMax && state.fpsMax >= 279;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              Steam 启动项与视野联动
            </h1>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
              style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
            >
              ✓ 改的了 · 支持一键写入 Steam
            </span>
          </div>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            自动定位 <code className="rounded px-1.5 py-0.5 font-mono text-xs" style={{ backgroundColor: 'var(--bg-hover)' }}>localconfig.vdf</code>
            （AppID <span className="font-mono">1172470</span>），已收录全部常见启动项并逐项标注可信度与使用程度。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleApplyNoname}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl px-3.5 py-2 text-xs font-medium transition-colors"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
          >
            <Sparkles className="h-3.5 w-3.5" />
            套用无名预设
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-card)' }}
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? '已复制' : '复制启动项'}
          </button>
          <button
            type="button"
            onClick={() => handleWriteSteam(true)}
            disabled={applying}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold shadow-sm transition-opacity hover:opacity-92 disabled:opacity-60"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <RotateCw className={`h-3.5 w-3.5 ${applying ? 'animate-spin' : ''}`} />
            安全重启 Steam 并写入
          </button>
        </div>
      </div>

      {/* Live command preview + account selector */}
      <div className="gemini-surface rounded-3xl p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
            <span>当前生成的启动项命令</span>
            {steamRunning && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
              >
                <AlertCircle className="h-3 w-3" /> Steam 运行中，建议用「安全重启并写入」
              </span>
            )}
          </div>
          {accounts.length > 0 && (
            <select
              value={selectedSteamId}
              onChange={(e) => setSelectedSteamId(e.target.value)}
              className="rounded-xl border px-3 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {accounts.map((a) => (
                <option key={a.steamId3} value={a.steamId3}>
                  {a.personaName} ({a.steamId3})
                </option>
              ))}
            </select>
          )}
        </div>
        <div
          className="min-h-[76px] rounded-2xl border px-3.5 py-2.5 text-xs"
          style={{
            backgroundColor: 'var(--bg-card-subtle)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--accent-text)',
          }}
        >
          {commandTokens.length === 0 ? (
            '（未启用任何启动项）'
          ) : (
            <div className="flex flex-wrap items-start gap-x-3.5 gap-y-3">
              {commandTokens.map((token, index) => (
                <div key={index} className="inline-flex max-w-full flex-col">
                  <code
                    className="break-all border-b-2 pb-1 font-mono text-[13px] font-medium"
                    style={{ borderColor: "color-mix(in srgb, var(--accent) 55%, transparent)", color: "var(--accent-text)" }}
                  >
                    {token.flag}
                  </code>
                  <span className="mt-1 text-center text-[10.5px] leading-tight" style={{ color: "var(--text-muted)" }}>
                    {token.note}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Dedicated +fps_max Slider Card */}
      <div className="gemini-surface rounded-3xl p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4" style={{ color: 'var(--accent)' }} />
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              帧率上限 (+fps_max)
            </h2>
            <span
              className="rounded-full px-2 py-0.5 text-[11px] font-medium"
              style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
            >
              实测有效 · 必选推荐
            </span>
          </div>

          <div className="flex items-center gap-3">
            <input
              type="number"
              min={0}
              max={300}
              value={state.fpsMax}
              disabled={!state.enableFpsMax}
              onChange={(e) =>
                setState((prev) => ({
                  ...prev,
                  fpsMax: Math.max(0, Math.min(300, Number(e.target.value) || 0)),
                }))
              }
              className="w-20 rounded-xl border px-2.5 py-1 text-center font-mono text-xs font-semibold outline-none focus:border-[var(--accent)] disabled:opacity-40"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
            <span className="rounded-full px-2.5 py-1 font-mono text-xs font-medium" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
              {state.fpsMax === 0 ? '0 (无上限)' : `${state.fpsMax} FPS`}
            </span>
            <Switch
              checked={state.enableFpsMax}
              onChange={(v) => setState((prev) => ({ ...prev, enableFpsMax: v }))}
              label="启用 fps_max"
            />
          </div>
        </div>

        <div className={showMonitorMarker ? "relative pt-6 pb-1" : "relative"}>
          {showMonitorMarker && (
            <div
              className="absolute top-0"
              style={{ left: `calc(${pct}% + ${9 - (monitorMaxHz / 300) * 18}px)`, color: 'var(--accent)' }}
            >
              <button
                type="button"
                className="absolute whitespace-nowrap rounded-full px-2 text-[11px] font-semibold leading-5"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  transform: monitorMaxHz >= 270 ? 'translateX(-100%)' : monitorMaxHz <= 30 ? 'none' : 'translateX(-50%)',
                }}
                onClick={() => setState(prev => ({ ...prev, enableFpsMax: true, fpsMax: monitorMaxHz }))}
              >
                显示器 {monitorMaxHz}Hz
              </button>
              <span aria-hidden="true" className="pointer-events-none absolute top-5 h-3 w-px -translate-x-1/2 bg-current" />
            </div>
          )}
          <input
            type="range"
            aria-label="帧率上限 (+fps_max)"
            aria-describedby="fps-danger-range"
            style={{
              // The 18px thumb center travels from 9px to width − 9px.
              ['--warning-zone' as string]: 'linear-gradient(to right, transparent calc(93% - 7.74px), #ef4444 0)',
              backgroundImage: 'var(--warning-zone), linear-gradient(var(--accent), var(--accent))',
              backgroundSize: `100% 100%, ${state.fpsMax / 3}% 100%`,
            }}
            min={0}
            max={300}
            step={1}
            value={state.fpsMax}
            disabled={!state.enableFpsMax}
            onChange={(e) => setState((prev) => ({ ...prev, fpsMax: Number(e.target.value) }))}
            className="gemini-slider block my-2 w-full focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-40"
          />
        </div>

        {/* Clickable preset stops */}
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {FPS_MAX_STOPS.map((stop) => {
            const active = state.enableFpsMax && state.fpsMax === stop;
            const isDangerStop = stop >= 279;
            return (
              <button
                key={stop}
                type="button"
                onClick={() => setState((prev) => ({ ...prev, enableFpsMax: true, fpsMax: stop }))}
                className="cursor-pointer rounded-xl border px-3 py-1 font-mono text-xs font-medium transition-[color,background-color,border-color,box-shadow]"
                style={{
                  borderColor: isDangerStop
                    ? active ? '#b91c1c' : '#ef444466'
                    : active ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: active
                    ? isDangerStop ? '#b91c1c' : 'var(--accent-soft)'
                    : 'var(--bg-card-subtle)',
                  color: isDangerStop
                    ? active ? '#fff' : 'color-mix(in srgb, #ef4444 75%, var(--text-primary))'
                    : active ? 'var(--accent-text)' : 'var(--text-secondary)',
                }}
              >
                {stop === 0 ? '0 (不限)' : stop}
              </button>
            );
          })}
          <span id="fps-danger-range" className="ml-auto whitespace-nowrap text-[11px] font-medium text-[#ef4444]">
            279–300 慎用
          </span>
        </div>

        {monitorUnderclocked && (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed"
            style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>显示器最高刷新率未开启：</strong>检测到主显示器最高支持 {monitorMaxHz} Hz，当前 Windows 仅运行在 {monitorCurrentHz} Hz。建议在 Windows「设置 → 系统 → 屏幕 → 高级显示器」中切换至 {monitorMaxHz} Hz。
              {isTauri() && (
                <button
                  type="button"
                  className="mt-2 block rounded-lg border border-current px-2 py-1 text-[11px] font-medium"
                  onClick={() => {
                    void bridge.openWindowsSetting("ms-settings:display-advanced")
                      .catch(error => onToast(`无法打开高级显示设置：${String(error)}`, 'warning'));
                  }}
                >
                  打开高级显示设置
                </button>
              )}
            </div>
          </div>
        )}

        {/* 279–300 FPS jitter warning */}
        <div
          className="mt-3 flex items-start gap-2 rounded-2xl border px-3.5 py-2.5 text-xs leading-relaxed"
          style={{
            backgroundColor: inBhopWarningZone || state.fpsMax === 0 ? 'var(--warning-soft)' : 'var(--bg-card-subtle)',
            borderColor: inBhopWarningZone ? 'var(--warning)' : 'var(--border-subtle)',
            color: inBhopWarningZone || state.fpsMax === 0 ? 'var(--warning)' : 'var(--text-muted)',
          }}
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {state.fpsMax === 0 ? (
              <>
                <strong>帧率提示：</strong>高于 279 FPS 时可能出现兔子跳抖屏（画面地震）。当前为不限帧，高配电脑若长期跑满 279+，建议按需锁在 279 或 240。
              </>
            ) : inBhopWarningZone ? (
              <>
                <strong>帧率提示：</strong>超过 279 FPS 可能出现兔子跳抖屏（画面地震），请按实际手感自行取舍。
              </>
            ) : (
              <>
                <strong>帧率提示：</strong>超过 279 FPS 时可能出现兔子跳抖屏（画面地震），当前档位通常较为稳定。
              </>
            )}
          </span>
        </div>
      </div>

      {/* Resolution presets by aspect ratio */}
      <div className="gemini-surface rounded-3xl p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              分辨率预设（按比例分类）
            </h2>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {selectedRes?.stretched
                ? `当前 ${selectedRes.aspect} 拉伸比例，已自动联动 +mat_letterbox_aspect_min 1.0 去黑边。`
                : '当前为原生 16:9 比例，无需拉伸去黑边参数。'}
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
            写入 -w/-h 启动项
            <Switch
              checked={state.includeResolutionFlags}
              onChange={(v) => setState((prev) => ({ ...prev, includeResolutionFlags: v }))}
            />
          </label>
        </div>

        {monitorW && monitorH && (
          <div
            className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border px-3.5 py-2.5 text-[11.5px]"
            style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
          >
            <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
              {isTauri() ? '已检测主显示器' : '预览模拟显示器'}{' '}
              <code className="font-mono font-semibold">{monitorW}×{monitorH}</code>
              {monitorTier ? `（${monitorTier}）` : ''}：
            </span>
            {yMatchedStretched.length > 0 ? (
              <>
                <span style={{ color: 'var(--text-muted)' }}>
                  推荐竖向点对点（Y={monitorH}，免超分）：
                </span>
                {yMatchedStretched.map((rec) => {
                  const active = state.resolutionId === rec.id;
                  return (
                    <button
                      key={rec.id}
                      type="button"
                      onClick={() => handleSelectResolution(rec.id)}
                      className="cursor-pointer rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium transition-colors"
                      style={{
                        borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                        backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                        color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                      }}
                    >
                      {rec.width}×{rec.height} · {rec.aspect}
                    </button>
                  );
                })}
              </>
            ) : monitorH > 1440 ? (
              <span style={{ color: 'var(--text-muted)' }}>
                当前全部预设均低于原生尺寸，可直接使用，无需超分。
              </span>
            ) : (
              <span style={{ color: 'var(--text-muted)' }}>
                当前显示器低于 1080p，建议优先选择原生分辨率或 1280×960。
              </span>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {(['16:9', '16:10', '16:11', '4:3'] as const).map((aspect) => {
            const items = RESOLUTION_PRESETS.filter((r) => r.aspect === aspect);
            return (
              <div
                key={aspect}
                className="rounded-2xl border p-3"
                style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="mb-2 flex items-center justify-between px-0.5">
                  <span className="font-mono text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {aspect}
                  </span>
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    {aspect === '16:9' ? '原生宽屏' : aspect === '16:10' ? '轻度拉伸' : aspect === '16:11' ? '小众变态分辨率' : '经典拉伸'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {items.map((res) => {
                    const active = state.resolutionId === res.id;
                    const isNative = Boolean(monitorW && monitorH && res.width === monitorW && res.height === monitorH);
                    const isRecommended = Boolean(monitorW && monitorH && res.stretched && res.height === monitorH && res.width <= monitorW);
                    const needsSuperRes = Boolean(monitorW && monitorH && (res.height > monitorH || res.width > monitorW));
                    const statusPill = isNative
                      ? { label: '原生', bg: 'var(--success-soft)', fg: 'var(--success)' }
                      : isRecommended
                        ? { label: '推荐', bg: 'var(--success-soft)', fg: 'var(--success)' }
                        : needsSuperRes
                          ? { label: '需超分', bg: 'var(--warning-soft)', fg: 'var(--warning)' }
                          : null;
                    return (
                      <button
                        key={res.id}
                        type="button"
                        onClick={() => handleSelectResolution(res.id)}
                        className="cursor-pointer rounded-xl border px-2.5 py-2 text-left transition-[color,background-color,border-color,box-shadow]"
                        style={{
                          borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                          backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-mono text-[11.5px] font-semibold" style={{ color: active ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                            {res.label}
                          </span>
                          {statusPill && (
                            <span
                              className="shrink-0 rounded-full px-1.5 py-px text-[10.5px] font-semibold leading-tight"
                              style={{ backgroundColor: statusPill.bg, color: statusPill.fg }}
                            >
                              {statusPill.label}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 min-h-3.5 text-[11px] leading-tight" style={{ color: active ? 'var(--accent-text)' : 'var(--text-muted)' }}>
                          {res.badge ?? (res.stretched ? '拉伸去黑边' : '原生比例')}
                        </div>
                      </button>
                    );
                  })}
                </div>
                {aspect === '16:10' && (
                  <p
                    className="mt-2.5 rounded-xl border px-2.5 py-2 text-[10.5px] leading-relaxed"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}
                  >
                    按屏幕竖向（Y 轴）选择更清晰：<code>1728×1080</code> 给 1K 屏用，<code>2304×1440</code> 给 2K 屏用；<code>1920×1200</code>（1K 需超分）与 <code>2560×1600</code>（1K/2K 需超分）超出对应原生高度。
                  </p>
                )}
                {aspect === '16:11' && (
                  <aside
                    className="mt-3 space-y-1.5 rounded-xl border p-3 text-[11px] leading-relaxed [overflow-wrap:anywhere]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                  >
                    <p>
                      16:11 介于 16:10 与 4:3（16:12）之间，常搭配 120 FOV，兼顾模型大小、模型移动速度、信息收集与压枪难度。
                    </p>
                    <p>
                      <strong style={{ color: 'var(--text-primary)' }}>2026-11-04 简介更新预警</strong>
                      <br />
                      Apex 更新后，原去黑边启动项 <code>+building_cubemaps 1</code> 已失效，请勿再使用。
                      请改用 <code>+mat_letterbox_aspect_min 1.0</code>，并将显卡驱动的缩放模式设为「全屏」。
                    </p>
                    <p>
                      游戏内「视频」下拉框可能仍显示「4:3 和 5:4」/「1152×864」，实际生效仍为 16:11。传奇界面最底排按钮的点击热区可能略有偏移。
                    </p>
                    <p>
                      B 站 UP 主 <strong>浮子沫</strong> · BV1A5dBBXE28{' '}
                      <a
                        href="https://www.bilibili.com/video/BV1A5dBBXE28"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline underline-offset-2"
                        style={{ color: 'var(--accent-text)' }}
                        aria-label="查看浮子沫的 16:11 分辨率视频"
                      >
                        [1]
                      </a>
                    </p>
                  </aside>
                )}
                {aspect === '4:3' && (
                  <aside
                    className="mt-3 space-y-1.5 rounded-xl border p-3 text-[11px] leading-relaxed [overflow-wrap:anywhere]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                  >
                    <p>
                      <strong style={{ color: 'var(--text-primary)' }}>超分与显示器匹配提示</strong>
                      <br />
                      <code>1440×1080</code> 为 1K（1080p）显示器原生高度 4:3，无需超分。
                    </p>
                    <p>
                      <code>1920×1440</code> 为 2K（1440p）显示器原生高度 4:3；若使用 1K 显示器，需先在显卡驱动开启 <strong>DSR / DLDSR 超分</strong>（AMD 为 VSR）或创建自定义分辨率后再选择。
                    </p>
                    <p>
                      <code>2560×1920</code> 高度超过 2K（1440p），1K / 2K 显示器均需开启超分或自定义分辨率后才会出现在列表中（4K 显示器原生可用）。
                    </p>
                  </aside>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Auto desktop resolution switcher (syncs with selected preset) */}
      <AutoResolutionCard
        selectedWidth={selectedRes?.width}
        selectedHeight={selectedRes?.height}
        onToast={onToast}
      />

      {/* FOV + Crosshair grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">

        {/* FOV slider */}
        <div className="gemini-surface flex flex-col justify-between rounded-3xl p-5">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                精确 FOV (110–120)
              </h2>
              <Switch
                checked={state.enableFov}
                onChange={(v) => setState((prev) => ({ ...prev, enableFov: v }))}
              />
            </div>
            <div className="my-4 flex items-baseline justify-between">
              <span className="text-4xl font-semibold tracking-tight tabular-nums" style={{ color: 'var(--text-primary)' }}>
                {state.fov}
              </span>
              <span className="rounded-full px-3 py-1 font-mono text-xs font-medium" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
                +cl_fovScale &quot;{fovToScale(state.fov)}&quot;
              </span>
            </div>
            <input
              type="range"
              min={110}
              max={120}
              step={1}
              style={{ backgroundSize: `${(state.fov - 110) * 10}% 100%` }}
              value={state.fov}
              disabled={!state.enableFov}
              onChange={(e) => setState((prev) => ({ ...prev, fov: Number(e.target.value) }))}
              className="gemini-slider w-full disabled:opacity-40"
            />
            <div className="mt-1.5 flex justify-between font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <span>110</span>
              <span>116 (无名)</span>
              <span>120</span>
            </div>
            {state.enableFov && state.fov > 116 && (
              <p className="mt-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--accent-soft)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--accent-text)]">
                视野提示：实测腰射实际视野约在 FOV 116.23 达到上限（参考职业选手 Lible_Ace 测试），继续调高主要影响开镜视野与开镜手感。
              </p>
            )}
          </div>
          <p className="mt-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            按精确线性换算表生成：<code className="font-mono">1.55 + (FOV-110)×0.01375</code>
          </p>
        </div>

        {/* Crosshair RGB */}
        <div className="gemini-surface flex flex-col justify-between rounded-3xl p-5">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                <Crosshair className="h-4 w-4" /> 准心 RGB 快捷配置
              </h2>
              <Switch
                checked={state.enableCrosshair}
                onChange={(v) => setState((prev) => ({ ...prev, enableCrosshair: v }))}
              />
            </div>

            <div className="mb-3 flex items-center gap-3 rounded-2xl p-3" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
              <div
                className={`relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border ${
                  isBlackCrosshair ? 'border-slate-300 bg-slate-200' : 'border-transparent bg-slate-900'
                }`}
              >
                <div
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: rgbHex,
                    boxShadow: isBlackCrosshair ? '0 0 0 1px rgba(255,255,255,0.55)' : `0 0 8px ${rgbHex}`,
                  }}
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {state.crosshairMode === 'black'
                    ? '纯黑准星 (溢出值)'
                    : state.crosshairMode === 'noname'
                    ? '无名青蓝 (28 234 255)'
                    : state.crosshairMode === 'neon_green'
                    ? '霓虹绿 (0 255 0)'
                    : state.crosshairMode === 'magenta'
                    ? '高亮品红 (255 0 255)'
                    : `${state.crosshair.r} ${state.crosshair.g} ${state.crosshair.b}`}
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {state.crosshairMode === 'black'
                    ? BLACK_CROSSHAIR_LAUNCH
                    : state.crosshairMode === 'noname'
                    ? '+reticle_color "28 234 255"'
                    : state.crosshairMode === 'neon_green'
                    ? '+reticle_color "0 255 0"'
                    : state.crosshairMode === 'magenta'
                    ? '+reticle_color "255 0 255"'
                    : `+reticle_color "${state.crosshair.r} ${state.crosshair.g} ${state.crosshair.b}"`}
                </div>
              </div>
            </div>

            <div className="mb-3 flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'noname', label: '无名青蓝' },
                  { id: 'black', label: '纯黑准星' },
                  { id: 'neon_green', label: '霓虹绿' },
                  { id: 'magenta', label: '高亮品红' },
                  { id: 'custom', label: '自定义' },
                ] as const
              ).map((preset) => {
                const active = state.crosshairMode === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setCrosshairMode(preset.id)}
                    className="cursor-pointer rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition-colors"
                    style={{
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                      color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                    }}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div className="min-h-[54px]">
              {state.crosshairMode === 'black' ? (
                <div
                  className="flex items-start gap-2 rounded-xl border px-3 py-2 text-[11px] leading-relaxed"
                  style={{
                    backgroundColor: 'var(--warning-soft)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--warning)',
                  }}
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    某些武器的机瞄可能无法正常显示，1–2x 全息/圆镜会变为一个黑点，请按需使用。
                  </span>
                </div>
              ) : state.crosshairMode === 'custom' ? (
                <div className="grid grid-cols-3 gap-2">
                  {(['r', 'g', 'b'] as const).map((ch) => (
                    <label key={ch} className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      <span className="mb-1 block uppercase">{ch}</span>
                      <input
                        type="number"
                        min={0}
                        max={255}
                        value={state.crosshair[ch]}
                        onChange={(e) =>
                          setState((prev) => ({
                            ...prev,
                            crosshairMode: 'custom',
                            crosshair: { ...prev.crosshair, [ch]: Math.max(0, Math.min(255, Number(e.target.value) || 0)) },
                          }))
                        }
                        className="w-full rounded-xl border px-2 py-1 font-mono text-xs outline-none focus:border-[var(--accent)]"
                        style={{
                          backgroundColor: 'var(--bg-card)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                      />
                    </label>
                  ))}
                </div>
              ) : (
                <p className="pt-1 text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  默认关闭（避免覆盖游戏内准心）；支持无名青蓝、溢出纯黑准星与自定义 RGB（0–255）。
                </p>
              )}
            </div>
          </div>
          <p className="mt-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            默认关闭（避免覆盖游戏内准心）；支持无名青蓝、溢出纯黑准星与自定义 RGB（0–255）。
          </p>
        </div>
      </div>

      {/* Filter pills */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'all', label: '全部启动项' },
            { id: '实测有效', label: '实测有效' },
            { id: '按需谨慎', label: '按需谨慎' },
            { id: '已失效/安慰剂', label: '已失效 / 安慰剂' },
          ] as { id: FilterMode; label: string }[]
        ).map((pill) => {
          const active = filterMode === pill.id;
          return (
            <button
              key={pill.id}
              type="button"
              onClick={() => setFilterMode(pill.id)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-[color,background-color,border-color,box-shadow]"
              style={{
                borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
              }}
            >
              <span>{pill.label}</span>
              <span className="font-mono text-[10.5px] opacity-75">{counts[pill.id]}</span>
            </button>
          );
        })}
      </div>

      {/* Categorized audited launch options */}
      <div className="space-y-4">
        {CATEGORIES.map((category) => {
          const items = LAUNCH_OPTIONS_CATALOG.filter(
            (i) => i.category === category && (filterMode === 'all' || i.reliability === filterMode)
          );
          if (items.length === 0) return null;
          return (
            <div key={category} className="gemini-surface rounded-3xl p-5">
              <h3 className="mb-3 text-xs font-semibold tracking-wide" style={{ color: category === '已失效/避坑' ? 'var(--danger)' : 'var(--accent-text)' }}>
                {category}
              </h3>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {items.map((item) => {
                  const enabled = Boolean(state.enabledIds[item.id]);
                  const relColor =
                    item.reliability === '实测有效'
                      ? { bg: 'var(--success-soft)', fg: 'var(--success)' }
                      : item.reliability === '按需谨慎'
                      ? { bg: 'var(--warning-soft)', fg: 'var(--warning)' }
                      : { bg: 'var(--danger-soft)', fg: 'var(--danger)' };
                  const usageColor =
                    item.usageLevel === '必选推荐' || item.usageLevel === '竞技常用'
                      ? { bg: 'var(--accent-soft)', fg: 'var(--accent-text)' }
                      : { bg: 'var(--bg-card)', fg: 'var(--text-muted)' };
                  return (
                    <div
                      key={item.id}
                      className="flex items-start justify-between gap-3 rounded-2xl border p-3.5 transition-colors"
                      style={{
                        backgroundColor: enabled ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                        borderColor: enabled ? 'var(--accent)' : 'var(--border-subtle)',
                      }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {item.label}
                          </span>
                          {item.inNoname && (
                            <span
                              className="rounded-full px-1.5 py-0.5 text-[11px] font-medium"
                              style={{ backgroundColor: 'var(--bg-card)', color: 'var(--accent-text)' }}
                            >
                              无名
                            </span>
                          )}
                          <span
                            className="rounded-full px-1.5 py-0.5 text-[11px] font-medium"
                            style={{ backgroundColor: relColor.bg, color: relColor.fg }}
                          >
                            {item.reliability}
                          </span>
                          <span
                            className="rounded-full px-1.5 py-0.5 text-[11px] font-medium"
                            style={{ backgroundColor: usageColor.bg, color: usageColor.fg }}
                          >
                            {item.usageLevel}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] leading-snug" style={{ color: 'var(--text-muted)' }}>
                          {item.description}
                        </p>
                        {item.hasValue && enabled && (
                          <input
                            type="text"
                            value={state.values[item.id] ?? item.defaultValue ?? ''}
                            placeholder={item.valuePlaceholder}
                            onChange={(e) =>
                              setState((prev) => ({
                                ...prev,
                                values: { ...prev.values, [item.id]: e.target.value },
                              }))
                            }
                            className="mt-2 w-32 rounded-xl border px-2.5 py-1 font-mono text-xs outline-none focus:border-[var(--accent)]"
                            style={{
                              backgroundColor: 'var(--bg-card)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-primary)',
                            }}
                          />
                        )}
                      </div>
                      <Switch
                        checked={enabled}
                        onChange={(checked) => {
                          if (checked && item.reliability === '已失效/安慰剂') {
                            onToast(`提示：${item.flag} 在当前 Apex 版本中多为已失效/安慰剂参数`, 'warning');
                          }
                          setState((prev) => ({
                            ...prev,
                            enabledIds: { ...prev.enabledIds, [item.id]: checked },
                          }));
                        }}
                        label={item.label}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Controller (Gamepad) Optimization & Reference Section */}
      <div className="gemini-surface space-y-4 rounded-3xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Gamepad2 className="h-4.5 w-4.5" style={{ color: 'var(--accent)' }} />
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              手柄（手把）玩家专属适配与参数参考
            </h2>
            <span
              className="rounded-full px-2 py-0.5 text-[11px] font-medium"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
            >
              零注入 · 纯参数指南
            </span>
          </div>
          {state.enabledIds.nojoy && (
            <button
              type="button"
              onClick={() =>
                setState((prev) => ({
                  ...prev,
                  enabledIds: { ...prev.enabledIds, nojoy: false },
                }))
              }
              className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] font-semibold"
              style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
            >
              <AlertTriangle className="h-3 w-3" />
              检测到已开 -nojoy（手柄会失效，点此关闭）
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div
            className="rounded-2xl border p-4 text-xs leading-relaxed"
            style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="mb-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
              Steam Input 避坑（防输入延迟与双层死区）
            </div>
            <ul className="space-y-1.5 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
              <li>• <strong>原生 Xbox / DualSense 手柄</strong>：Steam 库右键 Apex → 属性 → 控制器 → 建议<strong>禁用 Steam Input</strong>，直通游戏原生识别延迟最低。</li>
              <li>• <strong>需映射背键时</strong>：进入控制器布局 → 右摇杆齿轮 → 死区选 <strong>Custom → 内死区 0%</strong>，响应曲线保持 <strong>Linear</strong>，避免叠加二次指数曲线导致手感发肉。</li>
              <li>• <strong>启动项检查</strong>：手柄玩家<strong>千万不要勾选 <code className="font-mono">-nojoy</code></strong>。</li>
            </ul>
          </div>

          <div
            className="rounded-2xl border p-4 text-xs leading-relaxed"
            style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="mb-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
              回报率与 EAC 反作弊安全提示
            </div>
            <ul className="space-y-1.5 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
              <li>• <strong>有线连接优先</strong>：高回报手柄（1000Hz+ / DualSense）建议走有线并保持官方驱动更新，减少无线抖动。</li>
              <li>• <strong>Per-Optic 微调技巧</strong>：先设默认 4-3 线性，再进 ALC 仅调整分倍镜（1x 常设 2.6–3.0）后关回 ALC，可兼顾原版手感与开镜速度。</li>
              <li>• <strong>合规底线</strong>：严禁使用任何宏/自动压枪/连点脚本；小水怪实验室绝不注入或改写手柄信号。</li>
            </ul>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-3">
          {[
            {
              title: '标准 4-3 线性（ALC 关）',
              users: 'ImperialHal / Verhulst / 蛋蛋鼠等常用',
              items: 'Look 4 · ADS 3 · Response Curve: Linear · 死区: None 或 Small · 震动关',
            },
            {
              title: '4-3 线性等效 ALC 参考',
              users: '社区 VPK 解包对照（仅作参考）',
              items: '死区 0% · 外阈值 1% · 曲线 0 · Yaw 240 / Pitch 200 / ExtraYaw 220 · ADS 110 / 75 / Extra 30 / Ramp 25%',
            },
            {
              title: 'Genburten 高速 ALC 线性',
              users: '高速跟枪代表方案',
              items: '死区 0% · 外阈值 1% · 曲线 0 · Yaw/Pitch 400/400 · ADS 130/130（额外速度全 0）',
            },
          ].map((preset) => (
            <div
              key={preset.title}
              className="flex flex-col justify-between rounded-2xl border p-3.5 text-xs"
              style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <div>
                <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>{preset.title}</div>
                <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{preset.users}</div>
                <div className="mt-2 font-mono text-[11px] leading-relaxed" style={{ color: 'var(--accent-text)' }}>
                  {preset.items}
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyTextSafe(`${preset.title}：${preset.items}`);
                  onToast(
                    ok ? `已复制「${preset.title}」参数参考` : '复制失败，请手动选中复制',
                    ok ? 'success' : 'warning',
                  );
                }}
                className="mt-3 inline-flex w-fit cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1 text-[10.5px] font-medium hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
              >
                <Copy className="h-3 w-3" /> 复制参数
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
