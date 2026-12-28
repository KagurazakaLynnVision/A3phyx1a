import { GlassRange } from './liquid-glass/glass-slider';
import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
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
import { featureDisabledMessage, isFeatureEnabled } from '../config/featureFlags';
import { isBackgroundThrottled, subscribeThrottleState } from '../lib/gameModeRuntime';
import {
  BOLIN_PRESETS,
  EQUALIZER_APO_URL,
  NON_LOOPBACK_AUDIO_RE,
  VB_CABLE_URL,
  applyBolinPreset,
  getBolinAnalyser,
  getBolinSessionState,
  isRealVirtualCable,
  isRealVirtualCapture,
  playBolinTestTone,
  recordBolin3s,
  refreshBolinDevices,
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
    outputDevices,
    sendingToVirtual,
    resolvedRoute,
    micStatus,
    lastRouteError,
  } = session;

  const virtualCableOut = outputDevices.find((d) => isRealVirtualCable(d.label));
  const apoInstalled = Boolean(micStatus?.apoInstalled);
  const hasRealCable = Boolean(virtualCableOut) || Boolean(micStatus?.virtualMicFound);
  const isWinDesktop = isTauri() && navigator.userAgent.includes('Windows');

  useEffect(() => {
    const unsub = subscribeBolinSession(setSession);
    void refreshBolinMicStatus();
    void refreshBolinDevices();
    return () => {
      unsub();
    };
  }, []);

  // Panic-stop shortcut: press Esc to cut mic processing immediately.
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.repeat) return;
      if (document.querySelector('[role="dialog"]')) return;
      void stopBolinEngine();
      onToast?.('已按 Esc 急停 bolin之声并还原麦克风', 'info');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, onToast]);

  // Attach/detach oscilloscope canvas while session runs (never kills the audio engine on unmount).
  useEffect(() => {
    if (!active) {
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
  }, [active]);

  const handleStart = async () => {
    if (!micGainEnabled) {
      onToast?.(featureDisabledMessage('micGainAndApo'), 'warning');
      return;
    }
    try {
      await startBolinEngine();
      const next = getBolinSessionState();
      if (next.resolvedRoute === 'apo' && next.micStatus?.apoActive) {
        onToast?.('Equalizer APO 已实时热生效，队友现在直接听得到变化', 'success');
      } else if (next.resolvedRoute === 'cable' && next.sendingToVirtual) {
        onToast?.(
          next.micStatus?.virtualMicSwitched
            ? '已全功率直灌 CABLE Input 并自动切好默认麦（停止自动还原）'
            : '已全功率直灌 CABLE Input（OOPZ/Apex 输入选 CABLE Output 即可）',
          'success',
        );
      } else {
        onToast?.('已开启本机示波/录音（未检测到 Equalizer APO 或真 VB-Cable，队友暂听不到）', 'warning');
      }
    } catch (e) {
      onToast?.(`无法启动麦克风：${String(e)}`, 'warning');
    }
  };

  const handleToggleSysBoost = async (enable: boolean) => {
    if (enable && !micGainEnabled) {
      onToast?.(featureDisabledMessage('micGainAndApo'), 'warning');
      return;
    }
    setSysBusy(true);
    try {
      await bridge.setMicBoost(enable);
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

  const handleSwitchVirtualMic = async (enable: boolean) => {
    if (enable && !micGainEnabled) {
      onToast?.(featureDisabledMessage('micGainAndApo'), 'warning');
      return;
    }
    setSysBusy(true);
    try {
      await bridge.switchDefaultMicToVirtual(enable);
      await refreshBolinMicStatus();
      onToast?.(
        enable ? '已将系统默认麦克风切到 VB-Cable（关闭/退出自动切回）' : '已还原系统默认麦克风',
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
      await bridge.clearApoBolin();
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
      onToast?.(
        sendingToVirtual
          ? '已向真实虚拟声卡发送 0.5 秒测试音，请看 OOPZ / Apex 输入条是否有波动'
          : '已向当前输出设备发送 0.5 秒测试音',
        'info',
      );
    } catch (e) {
      onToast?.(`测试音发送失败：${String(e)}`, 'warning');
    }
  };

  const handleRefreshAll = () => {
    void Promise.all([refreshBolinDevices(), refreshBolinMicStatus()]).then(() => {
      onToast?.('已重新检测 Equalizer APO 与虚拟声卡', 'info');
    });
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
                <span
                  className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                  style={{
                    backgroundColor: active
                      ? bypassed
                        ? 'var(--warning-soft)'
                        : resolvedRoute === 'local'
                          ? 'var(--warning-soft)'
                          : 'rgba(239,68,68,0.16)'
                      : 'var(--bg-card-subtle)',
                    color: active
                      ? bypassed || resolvedRoute === 'local'
                        ? 'var(--warning)'
                        : '#ef4444'
                      : 'var(--text-muted)',
                  }}
                >
                  {active
                    ? bypassed
                      ? '原声旁路中（已还原）'
                      : resolvedRoute === 'apo'
                        ? `APO 实时直出中 · 峰值 ${peakPct}%`
                        : resolvedRoute === 'cable'
                          ? `VB-Cable 全功率直灌中 · 峰值 ${peakPct}%`
                          : `仅本机示波（无直出通道） · 峰值 ${peakPct}%`
                    : '待机'}
                </span>
                {active && config.gateEnabled && !bypassed && (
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
              <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                双通道直出引擎：<strong>Equalizer APO</strong>（免虚拟声卡免改游戏输入）+ <strong>VB-Cable</strong>（完整 Web Audio 失真，可选自动切默认麦）；已排除 ToDesk / NVIDIA / Steam 等非闭环伪声卡。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {active && (
              <button
                type="button"
                aria-pressed={bypassed}
                onClick={() => setBolinBypassed(!bypassed)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2.5 text-xs font-semibold transition-colors"
                style={{
                  borderColor: bypassed ? 'var(--warning)' : 'var(--border-subtle)',
                  backgroundColor: bypassed ? 'var(--warning-soft)' : 'var(--bg-card)',
                  color: bypassed ? 'var(--warning)' : 'var(--text-primary)',
                }}
                title="不销毁音频流，在正常人声和炸麦效果间切换（APO 同步清空/恢复）"
              >
                <Radio className="h-3.5 w-3.5" />
                {bypassed ? '切回炸麦' : '切回原声'}
              </button>
            )}
            {(active || micGainEnabled) && (
              <button
                type="button"
                onClick={() => (active ? void stopBolinEngine() : void handleStart())}
                className="inline-flex cursor-pointer items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-semibold shadow-sm transition-[opacity,transform] active:scale-[0.97] hover:opacity-90"
                style={{
                  backgroundColor: active ? '#dc2626' : 'var(--accent)',
                  color: active ? '#fff' : 'var(--accent-fg)',
                }}
              >
                {active ? <Square className="h-3.5 w-3.5" /> : <Megaphone className="h-3.5 w-3.5" />}
                {active ? '停止并还原' : '开启 bolin之声'}
              </button>
            )}
            {micStatus?.apoInstalled && (
              <button
                type="button"
                disabled={sysBusy || !isWinDesktop}
                onClick={() => void handleClearApo()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2.5 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-55"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                清除 APO 增益
              </button>
            )}
          </div>
        </div>

        {!micGainEnabled && (
          <p className="mt-3 rounded-xl bg-amber-500/12 px-3 py-2 text-xs text-[var(--warning)]">
            {featureDisabledMessage('micGainAndApo')}
          </p>
        )}

        {/* Honest real-time routing status banner */}
        <div className="mt-4 space-y-2">
          {resolvedRoute === 'apo' ? (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs"
              style={{
                borderColor: 'rgba(48,209,88,0.35)',
                backgroundColor: 'var(--success-soft)',
                color: 'var(--success)',
              }}
            >
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  <strong>已就绪：Equalizer APO 实时热更新</strong>
                  {micStatus?.defaultMicName ? `（作用域：${micStatus.defaultMicName}，不会误炸耳机）` : ''}
                  {active && micStatus?.apoActive ? ' · 当前正在生效，所有语音软件同步变声' : ' · 点击「开启」即可让当前麦声音立刻变化'}
                </span>
              </div>
              <button
                type="button"
                onClick={handleRefreshAll}
                className="cursor-pointer rounded-lg px-2 py-1 text-[11px] font-medium hover:underline"
              >
                重新检测
              </button>
            </div>
          ) : resolvedRoute === 'cable' ? (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs"
              style={{
                borderColor: 'rgba(48,209,88,0.35)',
                backgroundColor: 'var(--success-soft)',
                color: 'var(--success)',
              }}
            >
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  <strong>已就绪：真实虚拟声卡 {virtualCableOut?.label || micStatus?.virtualMicName}</strong>
                  {sendingToVirtual ? ' · Web Audio 全功率直灌' : ' · 请在下方输出设备选中它'}
                  {micStatus?.virtualMicSwitched ? ' · 默认麦已切至 CABLE Output（停止自动还原）' : ''}
                </span>
              </div>
              <button
                type="button"
                onClick={handleRefreshAll}
                className="cursor-pointer rounded-lg px-2 py-1 text-[11px] font-medium hover:underline"
              >
                重新检测
              </button>
            </div>
          ) : (
            <div
              className="space-y-2 rounded-2xl border px-3.5 py-3 text-xs"
              style={{
                borderColor: 'rgba(217, 119, 6, 0.35)',
                backgroundColor: 'rgba(245, 158, 11, 0.1)',
                color: 'var(--text-primary)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--warning)' }}>
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  当前未检测到 Equalizer APO 或真 VB-Cable — 按开启暂不会改变队友听到的声音
                </div>
                <button
                  type="button"
                  onClick={handleRefreshAll}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                >
                  <RefreshCw className="h-3 w-3" />
                  重新检测
                </button>
              </div>
              <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                二选一安装一次即可（免费开源 / 零封号风险）：<strong>Equalizer APO</strong> 直接挂到物理麦（免改 OOPZ/Apex 输入，按一下立刻生效）；<strong>VB-Cable</strong> 支持完整 4-bit 俄罗斯颗粒失真（开启时可自动切默认麦）。
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void bridge.openExternalUrl(EQUALIZER_APO_URL)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-semibold"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  下载 Equalizer APO（免改输入）
                  <ExternalLink className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => void bridge.openExternalUrl(VB_CABLE_URL)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
                >
                  下载 VB-Cable（完整失真）
                  <ExternalLink className="h-3 w-3" />
                </button>
              </div>
            </div>
          )}

          {lastRouteError && (
            <div
              role="alert"
              className="rounded-xl px-3 py-2 text-[11px]"
              style={{ backgroundColor: 'rgba(239,68,68,0.12)', color: '#ef4444' }}
            >
              通道提示：{lastRouteError}
            </div>
          )}

          {apoInstalled && hasRealCable && (
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span style={{ color: 'var(--text-muted)' }}>检测到双通道，选择生效方式（避免双重叠加）：</span>
              {(
                [
                  { id: 'cable', label: 'VB-Cable 完整失真' },
                  { id: 'apo', label: 'Equalizer APO 全局直出' },
                ] as const
              ).map((m) => {
                const selected = resolvedRoute === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => updateBolinConfig({ outputMode: m.id })}
                    className="cursor-pointer rounded-xl border px-2.5 py-1 font-medium transition-colors"
                    style={{
                      borderColor: selected ? 'var(--accent)' : 'var(--border-subtle)',
                      backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                      color: selected ? 'var(--accent-text)' : 'var(--text-secondary)',
                    }}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Preset tiers */}
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {BOLIN_PRESETS.map((p) => {
            const selected = config.presetId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => applyBolinPreset(p)}
                className="cursor-pointer rounded-2xl border p-3 text-left transition-[color,background-color,border-color,transform] active:scale-[0.98]"
                style={{
                  borderColor: selected ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-semibold" style={{ color: selected ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                    {p.label}
                  </span>
                  <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    +{p.gainDb}dB
                  </span>
                </div>
                <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {p.desc}
                </div>
              </button>
            );
          })}
        </div>

        {/* Live oscilloscope */}
        <div className="mt-4 overflow-hidden rounded-2xl border p-3" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}>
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
        </div>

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
            disabled={recording || !active}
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
              checked={config.monitorOut}
              onChange={(e) => updateBolinConfig({ monitorOut: e.target.checked })}
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            本机试听（小心啸叫）
          </label>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-2 text-xs" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={config.safeLimiter}
              onChange={(e) => updateBolinConfig({ safeLimiter: e.target.checked })}
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            试听护耳限幅
          </label>
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {active ? '按 Esc 键可一键急停并还原' : '默认关闭本机回放防啸叫'}
          </span>
        </div>
      </div>

      {/* System Mic Boost + Routing */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="gemini-surface space-y-3 rounded-[28px] p-5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              <Mic className="h-4 w-4 text-[var(--accent)]" />
              Windows 系统麦克风一键拉满
            </h3>
            <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {micStatus?.volumePercent != null
                ? `当前 ${micStatus.volumePercent}%${micStatus.muted ? '（已静音）' : ''}`
                : isWinDesktop ? '读取中…' : '预览模式'}
            </span>
          </div>
          <p className="leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            同时拉满 <strong>默认设备 + 默认通信设备</strong> 到 <strong>100%</strong> 并解除静音（退出自动各自恢复原音量）。若你本身已 90%+，需配合上方 <strong>Equalizer APO</strong> 或 <strong>VB-Cable</strong> 才能炸起来。
          </p>
          <div className="flex flex-wrap gap-2">
            {micGainEnabled && (
              <button
                type="button"
                disabled={sysBusy || !isWinDesktop}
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
                  .then(() => onToast?.('已打开声音录制面板：双击你的麦克风 → 级别 → 把「麦克风增强」拉到 +20/+30 dB 即可无驱真炸麦', 'info'))
                  .catch((e) => onToast?.(String(e), 'warning'));
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-2 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-55"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
            >
              <Sliders className="h-3.5 w-3.5" />
              打开麦克风增强 (+20/+30dB)
            </button>
            <button
              type="button"
              disabled={sysBusy || !isWinDesktop}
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
              Equalizer APO 热更新、默认麦自动切换与 CoreAudio 音量拉满仅在 Windows 客户端内可用；网页预览仍可体验示波与录音。
            </p>
          )}
        </div>

        <div className="gemini-surface space-y-3 rounded-[28px] p-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              通道与设备路由（防误选 ToDesk）
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={testingTone}
                onClick={() => void handleTestTone()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--bg-hover)] disabled:opacity-55"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--accent-text)' }}
              >
                <Volume2 className="h-3 w-3" />
                {testingTone ? '发声中…' : '发 0.5s 测试音'}
              </button>
              <button
                type="button"
                onClick={handleRefreshAll}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
              >
                <RefreshCw className="h-3 w-3" />
                刷新检测
              </button>
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[11px]" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}>
            <span>开启 VB-Cable 时自动将系统默认麦切至 CABLE Output（停止/退出自动切回）</span>
            <input
              type="checkbox"
              checked={config.autoSwitchDefaultMic}
              onChange={(e) => updateBolinConfig({ autoSwitchDefaultMic: e.target.checked })}
              className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
            />
          </label>

          {hasRealCable && isWinDesktop && (micGainEnabled || micStatus?.virtualMicSwitched) && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={sysBusy}
                onClick={() => void handleSwitchVirtualMic(!micStatus?.virtualMicSwitched)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)] disabled:opacity-55"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
              >
                <RotateCcw className="h-3 w-3" />
                {micStatus?.virtualMicSwitched ? '立即还原默认麦克风' : '手动切默认麦到 CABLE Output'}
              </button>
            </div>
          )}

          <div className="grid gap-2">
            <label className="space-y-1">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>输入物理麦克风（APO 仅作用于该麦，防炸耳机）</span>
              <select
                value={config.inputId}
                onChange={(e) => updateBolinConfig({ inputId: e.target.value })}
                className="w-full rounded-xl border px-2.5 py-1.5 outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              >
                <option value="">系统默认物理麦克风{micStatus?.defaultMicName ? `（${micStatus.defaultMicName}）` : ''}</option>
                {inputDevices.map((d) => {
                  const isLoop = isRealVirtualCapture(d.label);
                  const isBad = NON_LOOPBACK_AUDIO_RE.test(d.label);
                  const tag = isLoop ? ' [虚拟闭环 · 勿做输入防啸叫]' : isBad ? ' [远程伪麦 · 勿选]' : '';
                  return (
                    <option key={d.deviceId} value={d.deviceId} disabled={isLoop}>
                      {(d.label || `麦克风 ${d.deviceId.slice(0, 6)}`) + tag}
                    </option>
                  );
                })}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>输出设备（仅 VB-Cable 模式需选 CABLE Input）</span>
              <select
                value={config.outputId}
                onChange={(e) => updateBolinConfig({ outputId: e.target.value })}
                className="w-full rounded-xl border px-2.5 py-1.5 outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              >
                <option value="">系统默认播放设备</option>
                {outputDevices.map((d) => {
                  const isGood = isRealVirtualCable(d.label);
                  const isBad = NON_LOOPBACK_AUDIO_RE.test(d.label);
                  const tag = isGood ? ' [推荐 · 真实虚拟声卡]' : isBad ? ' [远程伪声卡 · 勿选]' : '';
                  return (
                    <option key={d.deviceId} value={d.deviceId}>
                      {(d.label || `输出设备 ${d.deviceId.slice(0, 6)}`) + tag}
                    </option>
                  );
                })}
              </select>
            </label>
          </div>
          <p className="flex items-start gap-1.5 text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>娱乐整活工具，请仅在熟人开黑同意的前提下使用；试听前先调小耳机音量防止损伤听力。</span>
          </p>
        </div>
      </div>
    </div>
  );
}
