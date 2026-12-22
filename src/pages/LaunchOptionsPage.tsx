import { useEffect, useMemo, useState } from 'react';
import { Copy, RotateCw, Sparkles, Check, AlertCircle, Crosshair } from 'lucide-react';
import {
  BLACK_CROSSHAIR_LAUNCH,
  CrosshairMode,
  LAUNCH_OPTIONS_CATALOG,
  LaunchBuilderState,
  RESOLUTION_PRESETS,
  buildLaunchOptionsString,
  createNonameLaunchState,
  fovToScale,
} from '../data/launchOptions';
import { SteamAccount, bridge } from '../lib/tauriBridge';
import { Switch } from '../components/ui/Switch';

interface LaunchOptionsPageProps {
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

const CATEGORIES = ['性能与帧率', '画面与视野', '调试与显示', '语音与杂项'] as const;

export function LaunchOptionsPage({ onToast }: LaunchOptionsPageProps) {
  const [accounts, setAccounts] = useState<SteamAccount[]>([]);
  const [steamRunning, setSteamRunning] = useState(false);
  const [selectedSteamId, setSelectedSteamId] = useState('');
  const [state, setState] = useState<LaunchBuilderState>(() => createNonameLaunchState());
  const [copied, setCopied] = useState(false);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    (async () => {
      const res = await bridge.listSteamAccounts();
      setAccounts(res.accounts);
      setSteamRunning(res.steamRunning);
      if (res.accounts.length > 0) setSelectedSteamId(res.accounts[0].steamId3);
    })();
  }, []);

  const commandString = useMemo(() => buildLaunchOptionsString(state), [state]);
  const selectedRes = useMemo(
    () => RESOLUTION_PRESETS.find((r) => r.id === state.resolutionId),
    [state.resolutionId]
  );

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
    try {
      await navigator.clipboard.writeText(commandString);
      setCopied(true);
      onToast('启动项已复制到剪贴板', 'success');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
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

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            Steam 启动项与视野联动
          </h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            自动定位 <code className="rounded px-1.5 py-0.5 font-mono text-xs" style={{ backgroundColor: 'var(--bg-hover)' }}>localconfig.vdf</code>
            （AppID <span className="font-mono">1172470</span>），自由开关参数、分辨率与 110–120 精确 FOV。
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
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold text-white shadow-sm transition-opacity hover:opacity-92 disabled:opacity-60"
            style={{ backgroundColor: 'var(--accent)' }}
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
          className="rounded-2xl border p-3.5 font-mono text-xs leading-relaxed break-all select-all"
          style={{
            backgroundColor: 'var(--bg-card-subtle)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--accent-text)',
          }}
        >
          {commandString || '（未启用任何启动项）'}
        </div>
      </div>

      {/* Resolution + FOV + Crosshair grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Resolution */}
        <div className="gemini-surface rounded-3xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              分辨率预设
            </h2>
            <label className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              写入 -w/-h
              <Switch
                checked={state.includeResolutionFlags}
                onChange={(v) => setState((prev) => ({ ...prev, includeResolutionFlags: v }))}
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {RESOLUTION_PRESETS.map((res) => {
              const active = state.resolutionId === res.id;
              return (
                <button
                  key={res.id}
                  type="button"
                  onClick={() => handleSelectResolution(res.id)}
                  className="cursor-pointer rounded-2xl border px-3 py-2 text-left transition-all"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                  }}
                >
                  <div className="text-xs font-semibold" style={{ color: active ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                    {res.label}
                  </div>
                  <div className="mt-0.5 flex items-center justify-between text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    <span>{res.aspect}</span>
                    {res.badge && <span>{res.badge}</span>}
                  </div>
                </button>
              );
            })}
          </div>
          {selectedRes?.stretched && (
            <p className="mt-2.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              选择拉伸分辨率时会自动勾选 <code className="font-mono">+mat_letterbox_aspect_min 1.0</code> 去黑边。
            </p>
          )}
        </div>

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
              value={state.fov}
              disabled={!state.enableFov}
              onChange={(e) => setState((prev) => ({ ...prev, fov: Number(e.target.value) }))}
              className="gemini-slider w-full disabled:opacity-40"
            />
            <div className="mt-1.5 flex justify-between font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
              <span>110</span>
              <span>116 (无名)</span>
              <span>120</span>
            </div>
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
                <div className="mt-0.5 truncate font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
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

            {state.crosshairMode === 'custom' && (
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
            )}
          </div>
          <p className="mt-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            默认关闭（避免覆盖游戏内准心）；支持无名青蓝、溢出纯黑准星与自定义 RGB（0–255）。
          </p>
        </div>
      </div>

      {/* Categorized launch options */}
      <div className="space-y-4">
        {CATEGORIES.map((category) => {
          const items = LAUNCH_OPTIONS_CATALOG.filter((i) => i.category === category);
          return (
            <div key={category} className="gemini-surface rounded-3xl p-5">
              <h3 className="mb-3 text-xs font-semibold tracking-wide" style={{ color: 'var(--accent-text)' }}>
                {category}
              </h3>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {items.map((item) => {
                  const enabled = Boolean(state.enabledIds[item.id]);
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
                              className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                              style={{ backgroundColor: 'var(--bg-card)', color: 'var(--accent-text)' }}
                            >
                              无名
                            </span>
                          )}
                          {item.statusTag && (
                            <span
                              className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                              style={{
                                backgroundColor:
                                  item.statusTag === '实测有效'
                                    ? 'var(--success-soft)'
                                    : item.statusTag === '按需谨慎'
                                    ? 'var(--warning-soft)'
                                    : 'var(--bg-card)',
                                color:
                                  item.statusTag === '实测有效'
                                    ? 'var(--success)'
                                    : item.statusTag === '按需谨慎'
                                    ? 'var(--warning)'
                                    : 'var(--text-muted)',
                              }}
                            >
                              {item.statusTag}
                            </span>
                          )}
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
                        onChange={(checked) =>
                          setState((prev) => ({
                            ...prev,
                            enabledIds: { ...prev.enabledIds, [item.id]: checked },
                          }))
                        }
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
    </div>
  );
}
