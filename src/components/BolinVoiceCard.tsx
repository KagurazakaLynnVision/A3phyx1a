import { GlassRange } from './liquid-glass/glass-slider';
import { useEffect, useRef, useState } from 'react';
import {
  Download,
  Megaphone,
  Mic,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sliders,
  Square,
  Volume2,
} from 'lucide-react';
import { bridge, isTauri } from '../lib/tauriBridge';
import { GlassTooltip } from './ui/GlassTooltip';
import { featureDisabledMessage, isFeatureEnabled } from '../config/featureFlags';
import { isBackgroundThrottled, subscribeThrottleState } from '../lib/gameModeRuntime';
import {
  BOLIN_PRESETS,
  applyBolinPreset,
  bolinPreflight,
  clearBolinApo,
  isPhysicalInput,
  setBolinBoost,
  getBolinAnalyser,
  getBolinSessionState,
  playBolinTestTone,
  recordBolin3s,
  refreshBolinDevices,
  redetectBolinDevices,
  refreshBolinMicStatus,
  setBolinBypassed,
  startBolinEngine,
  stopBolinEngine,
  subscribeBolinSession,
  updateBolinConfig,
  type BolinSessionState,
} from '../lib/bolinSession';

export function BolinVoiceCard({
  onToast,
}: {
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}) {
  const micGainEnabled = isFeatureEnabled('micGainAndApo');
  const [session, setSession] = useState<BolinSessionState>(() => getBolinSessionState());
  const [peakPct, setPeakPct] = useState(0);
  const [peakDb, setPeakDb] = useState(-60);
  const [sysBusy, setSysBusy] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number>(0);
  const lastPeakPushRef = useRef<number>(0);

  const {
    config,
    active,
    bypassed,
    gateOpen,
    recording,
    testingTone,
    inputDevices,
    busy,
    gameInput,
    detectionError,
    restorePending,
    restoreStalled,
    sendingToVirtual,
    resolvedRoute,
    micStatus,
    lastRouteError,
  } = session;

  const isWinDesktop = isTauri() && micStatus?.supported;
  const locked = active || !!busy || restorePending || restoreStalled;
  const preflight = !locked ? bolinPreflight() : null;
  const preview = config.outputMode === 'local';
  const apo = resolvedRoute === 'apo';

  useEffect(() => {
    const unsub = subscribeBolinSession(setSession);
    void refreshBolinMicStatus();
    void refreshBolinDevices();
    return () => {
      unsub();
    };
  }, []);

  // Attach/detach oscilloscope canvas while session runs (never kills the audio engine on unmount).
  useEffect(() => {
    if (!active || apo) {
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      setPeakPct(0);
      setPeakDb(-60);
      return;
    }

    const drawLoop = () => {
      if (isBackgroundThrottled()) {
        rafRef.current = 0;
        return;
      }
      const canvas = canvasRef.current;
      const analyser = getBolinAnalyser();
      if (!canvas || !analyser) {
        rafRef.current = window.requestAnimationFrame(drawLoop);
        return;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(300, Math.round(rect.width * dpr));
      const targetH = Math.max(80, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const buf = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteTimeDomainData(buf);

      let maxDev = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = Math.abs(buf[i] - 128) / 128;
        if (v > maxDev) maxDev = v;
      }

      const now = performance.now();
      if (now - lastPeakPushRef.current >= 66) {
        lastPeakPushRef.current = now;
        setPeakPct(Math.min(100, Math.round(maxDev * 100)));
        const db = maxDev > 0.001 ? Math.max(-60, Math.min(0, Math.round(20 * Math.log10(maxDev) * 10) / 10)) : -60;
        setPeakDb(db);
      }

      const w = canvas.width;
      const h = canvas.height;
      const dark = document.documentElement.classList.contains('dark');
      ctx.clearRect(0, 0, w, h);

      ctx.strokeStyle = dark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.12)';
      ctx.lineWidth = Math.max(1, dpr * 0.75);
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();

      ctx.save();
      ctx.setLineDash([4 * dpr, 4 * dpr]);
      ctx.strokeStyle = 'rgba(239,68,68,0.28)';
      const upperClipY = h * (0.5 - 0.86 * 0.5);
      const lowerClipY = h * (0.5 + 0.86 * 0.5);
      ctx.beginPath();
      ctx.moveTo(0, upperClipY);
      ctx.lineTo(w, upperClipY);
      ctx.moveTo(0, lowerClipY);
      ctx.lineTo(w, lowerClipY);
      ctx.stroke();
      ctx.restore();

      const clipping = maxDev >= 0.86;
      ctx.strokeStyle = clipping ? '#ef4444' : dark ? '#f5f5f7' : '#1d1d1f';
      ctx.lineWidth = (clipping ? 2.6 : 1.9) * dpr;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      const slice = w / (buf.length - 1);
      for (let i = 0; i < buf.length; i++) {
        const y = (buf[i] / 255) * h;
        const x = i * slice;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      rafRef.current = window.requestAnimationFrame(drawLoop);
    };

    if (!isBackgroundThrottled()) {
      rafRef.current = window.requestAnimationFrame(drawLoop);
    }
    const unsubThrottle = subscribeThrottleState((throttled) => {
      if (!throttled && !rafRef.current) {
        rafRef.current = window.requestAnimationFrame(drawLoop);
      }
    });
    return () => {
      unsubThrottle();
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [active, apo]);

  const handleStart = async () => {
    try {
      await startBolinEngine();
    } catch (e) {
      onToast?.(String(e), 'warning');
    }
  };

  const handleToggleSysBoost = async (enable: boolean) => {
    if (enable && !micGainEnabled) {
      onToast?.(featureDisabledMessage('micGainAndApo'), 'warning');
      return;
    }
    setSysBusy(true);
    try {
      await setBolinBoost(enable);
      await refreshBolinMicStatus();
      onToast?.(
        enable
          ? '已将默认与通信麦克风拉满 100% 并取消静音（关闭/退出各自恢复原音量）'
          : '已分别恢复默认与通信麦克风的原始音量与静音状态',
        'success',
      );
    } catch (e) {
      onToast?.(String(e), 'warning');
    } finally {
      setSysBusy(false);
    }
  };

  const handleClearApo = async () => {
    setSysBusy(true);
    try {
      await clearBolinApo();
      await refreshBolinMicStatus();
      onToast?.('已清除 Equalizer APO 增益配置', 'success');
    } catch (e) {
      onToast?.(String(e), 'warning');
    } finally {
      setSysBusy(false);
    }
  };

  const handleTestTone = async () => {
    try {
      await playBolinTestTone();
      onToast?.('测试音已发送到 CABLE Input，请检查录制端电平。', 'info');
    } catch (e) {
      onToast?.(`测试音发送失败：${String(e)}`, 'warning');
    }
  };

  const handleRefreshAll = () => {
    void redetectBolinDevices();
  };

  return (
    <div className="space-y-4">
      <div className="gemini-surface rounded-[28px] p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
              style={{
                backgroundColor: active || micStatus?.boosted ? 'rgba(239,68,68,0.16)' : 'var(--accent-soft)',
                color: active || micStatus?.boosted ? '#ef4444' : 'var(--accent-text)',
              }}
            >
              <Megaphone className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                  bolin之声
                </h2>
                <span role="status" className="rounded-full bg-[var(--bg-card-subtle)] px-2.5 py-1 text-xs">
                  {restoreStalled ? '还原未完成 · 等待原生操作结束' : restorePending ? '还原未完成' : busy === 'starting' ? '正在检测并启动…'
                    : busy === 'stopping' ? '正在停止并还原…' : busy === 'switching' ? '切换中…'
                    : !active ? '已关闭' : bypassed ? '原声旁路中'
                    : apo ? 'APO 配置已写入' : sendingToVirtual ? '正在发送到 CABLE Input' : '仅本机预览'}
                </span>
                {active && !apo && config.gateEnabled && !bypassed && (
                  <span
                    className="rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold"
                    style={{
                      backgroundColor: gateOpen ? 'var(--success-soft)' : 'var(--bg-card-subtle)',
                      color: gateOpen ? 'var(--success)' : 'var(--text-muted)',
                    }}
                  >
                    {gateOpen ? '门限已开' : '静音待触发'}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {active && (
              <button
                type="button"
                disabled={!!busy}
                aria-pressed={bypassed}
                onClick={() => setBolinBypassed(!bypassed)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2.5 text-xs font-semibold transition-colors"
                style={{
                  borderColor: bypassed ? 'var(--warning)' : 'var(--border-subtle)',
                  backgroundColor: bypassed ? 'var(--warning-soft)' : 'var(--bg-card)',
                  color: bypassed ? 'var(--warning)' : 'var(--text-primary)',
                }}
                title="旁路时还原系统设置，VB-Cable 继续传送原声"
              >
                <Radio className="h-3.5 w-3.5" />
                {bypassed ? '切回炸麦' : '切回原声'}
              </button>
            )}
            <button
              type="button"
              aria-describedby="bolin-guidance"
              disabled={(busy === 'stopping' && !restorePending) || restoreStalled || sysBusy}
              onClick={() => locked ? stopBolinEngine() : handleStart()}
              className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-semibold shadow-sm hover:opacity-90 disabled:opacity-60"
              style={{ backgroundColor: locked ? '#be123c' : 'var(--accent)', color: locked ? '#fff' : 'var(--accent-fg)' }}
            >
              {locked ? <Square className="h-4 w-4" /> : <Megaphone className="h-4 w-4" />}
              {restoreStalled ? '等待原生操作结束…' : restorePending ? '重试还原' : busy === 'stopping' ? '正在还原…'
                : busy === 'starting' ? '取消启动' : active ? '停止并还原' : '开启 bolin之声'}
            </button>
            {!locked && micStatus?.apoInstalled && (
              <button type="button" disabled={sysBusy || !isWinDesktop} onClick={() => void handleClearApo()}
                className="rounded-xl border border-[var(--border-subtle)] px-3 py-2 text-xs">
                清除 APO 增益
              </button>
            )}
          </div>
        </div>

        <div id="bolin-guidance" className="mt-4 space-y-2 rounded-2xl bg-[var(--bg-card-subtle)] p-3.5 text-xs leading-relaxed">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="bolin-mode">输出方式</label>
            <select id="bolin-mode" disabled={locked} value={config.outputMode}
              onChange={e => updateBolinConfig({ outputMode: e.target.value as typeof config.outputMode })}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-1.5">
              <option value="auto">自动选择游戏通道</option>
              <option value="cable">VB-Cable</option>
              <option value="apo" disabled={!micGainEnabled}>Equalizer APO{!micGainEnabled && '（此版本未开放写入）'}</option>
              <option value="local">仅本机预览</option>
            </select>
            <button type="button" onClick={handleRefreshAll} disabled={!!busy}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[var(--accent-text)] hover:underline">
              <RefreshCw className="h-3.5 w-3.5" />重新检测
            </button>
          </div>
          {!apo && <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="bolin-input">输入麦克风</label>
            <select id="bolin-input" disabled={locked} value={config.inputId}
              onChange={e => updateBolinConfig({ inputId: e.target.value })}
              className="min-w-0 max-w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1.5">
              <option value="">启动时的默认麦克风{!active && micStatus?.defaultMicName ? `（${micStatus.defaultMicName}）` : ''}</option>
              {config.inputId && !inputDevices.some(d => d.deviceId === config.inputId) &&
                <option value={config.inputId} disabled>上次的麦克风不可用，请重新选择</option>}
              {inputDevices.map(d => (
                <option key={d.deviceId} value={d.deviceId} disabled={!isPhysicalInput(d.label)}>
                  {d.label || '授权后显示设备名称'}
                </option>
              ))}
            </select>
          </div>}
          {locked && <p>停止后可更换输入和输出方式。</p>}
          {preview ? <p>只在本机显示波形、录制或低音量试听，不发送到 Apex。</p>
            : apo ? <p>APO 仅处理 Windows 默认物理麦克风。请确认 APO 已挂载到「{gameInput || micStatus?.defaultMicName || '默认麦克风'}」，在 Apex 语音聊天输入设备中选择同一支麦。写入配置无法确认游戏收音。</p>
            : <>
              <p>选择物理麦克风，允许桌面应用访问麦克风。开启后声音送到播放端 CABLE Input。</p>
              <p><strong>Apex → 设置 → 音频 → 语音聊天输入设备</strong> 选「<strong>{gameInput || micStatus?.virtualMicName || 'CABLE Output (VB-Audio Virtual Cable)'}</strong>」。检查语音聊天和按键说话设置。游戏已在运行时请重新选择输入设备。</p>
              <p>在 Windows「录制」检查 CABLE Output 电平。停止后，游戏中手动指定的输入需选回物理麦克风。</p>
              {!micGainEnabled && <p>此版本不写入 APO、不自动切换 Windows 默认设备。需已有 VB-Cable 才能发送到游戏。</p>}
              {config.gateEnabled && <p>提示：切入全屏游戏后若后台定时器受限，噪声门会自动临时放开以避免开口前半句吞音。</p>}
            </>}
          {detectionError && !preview && <p role="alert" className="break-words">Windows 设备检测失败：{detectionError}</p>}
          {(lastRouteError || preflight) && (
            <p role="alert" className="break-words rounded-xl bg-amber-500/10 px-3 py-2 font-medium">
              {lastRouteError || preflight}
            </p>
          )}
          <p className="flex items-center gap-1.5 text-[var(--text-secondary)]">
            <ShieldAlert className="h-4 w-4 shrink-0" />开启前请征得队友同意，调低耳机音量。应用内按 Esc 急停。
          </p>
        </div>

        {/* Preset tiers */}
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {BOLIN_PRESETS.map((p) => {
            const selected = config.presetId === p.id;
            return (
              <GlassTooltip key={p.id} delay={320} content={p.desc}>
                <button
                  aria-pressed={selected}
                  type="button"
                  onClick={() => applyBolinPreset(p)}
                  className="cursor-pointer rounded-2xl border p-3 text-left transition-[color,background-color,border-color,transform] active:scale-[0.98]"
                  style={{
                    borderColor: selected ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-sm font-semibold" style={{ color: selected ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                      {p.label}
                    </span>
                    <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      +{p.gainDb}dB
                    </span>
                  </div>
                </button>
              </GlassTooltip>
            );
          })}
        </div>

        {/* Live oscilloscope */}
        {!apo && <div className="mt-4 overflow-hidden rounded-2xl border p-3" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}>
          <div className="mb-1.5 flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span className="inline-flex items-center gap-1.5">
              <Volume2 className="h-3.5 w-3.5" />
              实时削波波形示波器
            </span>
            <span className={`font-mono font-semibold ${peakPct >= 86 ? 'text-rose-500' : ''}`}>
              {peakPct >= 86 ? `CLIPPING! ${peakPct}% · ${peakDb.toFixed(1)} dBFS` : `PEAK ${peakPct}% · ${peakDb <= -60 ? '-∞' : peakDb.toFixed(1)} dBFS`}
            </span>
          </div>
          <canvas ref={canvasRef} width={760} height={110} className="h-[96px] w-full rounded-xl" />
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--bg-card)' }}>
            <div
              className="h-full origin-left rounded-full transition-transform duration-75 will-change-transform"
              style={{
                transform: `scaleX(${Math.max(0, Math.min(1, peakPct / 100))})`,
                backgroundColor: peakPct >= 86 ? '#ef4444' : 'var(--accent)',
              }}
            />
          </div>
        </div>}

        {/* Sliders */}
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[
            { label: '前置增益 (Gain)', val: config.gainDb, set: (v: number) => updateBolinConfig({ gainDb: v }), min: 6, max: 48, unit: 'dB' },
            { label: '硬削波失真 (Fuzz)', val: config.drive, set: (v: number) => updateBolinConfig({ drive: v }), min: 0, max: 100, unit: '%' },
            { label: '低音轰炸 (120Hz)', val: config.bassDb, set: (v: number) => updateBolinConfig({ bassDb: v }), min: 0, max: 24, unit: 'dB' },
            { label: '高频尖啸 (2.8kHz)', val: config.screamDb, set: (v: number) => updateBolinConfig({ screamDb: v }), min: 0, max: 18, unit: 'dB' },
            { label: '干湿混合 (Wet)', val: config.wetMix, set: (v: number) => updateBolinConfig({ wetMix: v }), min: 0, max: 100, unit: '%' },
            { label: '噪声门阈值 (开口才炸)', val: config.gateThresholdDb, set: (v: number) => updateBolinConfig({ gateThresholdDb: v }), min: -60, max: -10, unit: 'dBFS' },
          ].map((s) => (
            <label key={s.label} className="rounded-2xl p-3 text-xs" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
              <div className="mb-1.5 flex items-center justify-between">
                <span style={{ color: 'var(--text-secondary)' }}>{s.label}</span>
                <span className="font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {s.unit === 'dB' ? `+${s.val}` : s.val}{s.unit}
                </span>
              </div>
              <GlassRange
                min={s.min}
                max={s.max}
                value={s.val}
                onChange={(e) => s.set(Number(e.target.value))}
                className="w-full"
              />
            </label>
          ))}
        </div>

        {/* Mode toggles & actions */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={recording || !active || apo}
            onClick={() => recordBolin3s((msg, tone) => onToast?.(msg, tone))}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-55"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
          >
            <Download className="h-3.5 w-3.5" />
            {recording ? '正在录制 3 秒…' : '录制 3 秒试音 (.webm)'}
          </button>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-2 text-xs" style={{ borderColor: config.russianMode ? 'var(--accent)' : 'var(--border-subtle)', backgroundColor: config.russianMode ? 'var(--accent-soft)' : 'var(--bg-card)', color: config.russianMode ? 'var(--accent-text)' : 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={config.russianMode}
              onChange={(e) => updateBolinConfig({ russianMode: e.target.checked })}
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            经典俄罗斯炸麦（窄带糊麦 + 量化削波）
          </label>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-2 text-xs" style={{ borderColor: config.gateEnabled ? 'var(--success)' : 'var(--border-subtle)', backgroundColor: config.gateEnabled ? 'var(--success-soft)' : 'var(--bg-card)', color: config.gateEnabled ? 'var(--success)' : 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={config.gateEnabled}
              onChange={(e) => updateBolinConfig({ gateEnabled: e.target.checked })}
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            启用噪声门（防平时底噪）
          </label>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-2 text-xs" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              disabled={!preview || !!busy}
              checked={config.monitorOut}
              onChange={(e) => updateBolinConfig({ monitorOut: e.target.checked })}
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            本机试听（仅预览模式，小心啸叫）
          </label>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-2 text-xs" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={config.safeLimiter}
              disabled
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            试听护耳限幅（常开）
          </label>
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {active ? '按 Esc 键可一键急停并还原' : '试听前请调低耳机音量'}
          </span>
        </div>
      </div>

      {/* System Mic Boost + Routing */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="gemini-surface space-y-3 rounded-[28px] p-5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              <Mic className="h-4 w-4 text-[var(--accent)]" />
              Windows 麦克风音量
            </h3>
            <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {isWinDesktop && micStatus?.volumePercent != null
                ? `当前 ${micStatus.volumePercent}%${micStatus.muted ? '（已静音）' : ''}`
                : detectionError ? '无法读取' : isWinDesktop ? '读取中…' : '预览模式'}
            </span>
          </div>
          <p className="leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            {micGainEnabled ? '手动拉满会取消默认和通信麦克风的静音，停止或退出时还原。' : '启动不会调整系统音量或取消静音。'}
          </p>
          <div className="flex flex-wrap gap-2">
            {micGainEnabled && (
              <button
                type="button"
                disabled={sysBusy || !isWinDesktop || locked}
                onClick={() => void handleToggleSysBoost(true)}
                className="cursor-pointer rounded-xl px-3.5 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-55"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                一键拉满 100%
              </button>
            )}
            <button
              type="button"
              disabled={!isWinDesktop}
              onClick={() => {
                bridge.openMicSettings()
                  .then(() => onToast?.('双击麦克风，在「级别」中调节增益', 'info'))
                  .catch((e) => onToast?.(String(e), 'warning'));
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-2 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-55"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
            >
              <Sliders className="h-3.5 w-3.5" />
              打开麦克风设置
            </button>
            <button
              type="button"
              disabled={sysBusy || !isWinDesktop || locked}
              onClick={() => void handleToggleSysBoost(false)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-2 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-55"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              恢复原始音量{micStatus?.originalPercent != null ? ` (${micStatus.originalPercent}%)` : ''}
            </button>
          </div>
          {!isWinDesktop && (
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              系统音量和默认设备仅可在 Windows 客户端调整。
            </p>
          )}
        </div>

        <div className="gemini-surface space-y-3 rounded-[28px] p-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              VB-Cable 通道测试
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={testingTone || !sendingToVirtual || !!busy}
                onClick={() => void handleTestTone()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--bg-hover)] disabled:opacity-55"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--accent-text)' }}
              >
                <Volume2 className="h-3 w-3" />
                {testingTone ? '发声中…' : '发 0.5s 测试音'}
              </button>
              <button
                type="button"
                disabled={!!busy}
                onClick={handleRefreshAll}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
              >
                <RefreshCw className="h-3 w-3" />
                刷新检测
              </button>
            </div>
          </div>

          {micGainEnabled && !preview && !apo && (
            <label className="flex items-center justify-between gap-2">
              同时切换 Windows 默认和通信麦克风，旁路或停止时还原
              <input type="checkbox" disabled={locked} checked={config.autoSwitchDefaultMic}
                onChange={e => updateBolinConfig({ autoSwitchDefaultMic: e.target.checked })} />
            </label>
          )}
          <p className="leading-relaxed text-[var(--text-secondary)]">
            测试音只会发送到已连接的 CABLE Input。请先关闭游戏语音发送，再查看 Windows 录制端的电平。
          </p>
        </div>
      </div>
    </div>
  );
}
