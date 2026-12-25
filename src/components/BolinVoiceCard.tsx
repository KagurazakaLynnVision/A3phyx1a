import { useEffect, useRef, useState } from 'react';
import {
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
import { type MicStatus, bridge, isTauri } from '../lib/tauriBridge';
import {
  BOLIN_PRESETS,
  VB_CABLE_URL,
  VIRTUAL_CABLE_RE,
  applyBolinPreset,
  getBolinAnalyser,
  getBolinSessionState,
  playBolinTestTone,
  recordBolin3s,
  refreshBolinDevices,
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
  const [session, setSession] = useState<BolinSessionState>(() => getBolinSessionState());
  const [peakPct, setPeakPct] = useState(0);
  const [peakDb, setPeakDb] = useState(-60);
  const [micStatus, setMicStatus] = useState<MicStatus | null>(null);
  const [sysBusy, setSysBusy] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number>(0);
  const lastPeakPushRef = useRef<number>(0);

  const { config, active, bypassed, gateOpen, recording, testingTone, inputDevices, outputDevices, sendingToVirtual } = session;
  const virtualCable = outputDevices.find((d) => VIRTUAL_CABLE_RE.test(d.label));

  useEffect(() => {
    const unsub = subscribeBolinSession(setSession);
    bridge.getMicStatus().then(setMicStatus).catch(() => {});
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
      onToast?.('已按 Esc 急停 bolin之声', 'info');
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

    rafRef.current = window.requestAnimationFrame(drawLoop);
    return () => {
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [active]);

  const handleStart = async () => {
    try {
      await startBolinEngine();
      onToast?.('bolin之声 已启动（切页不中断），注意耳膜与队友情绪', 'success');
    } catch (e) {
      onToast?.(`无法访问麦克风：${String(e)}`, 'warning');
    }
  };

  const handleToggleSysBoost = async (enable: boolean) => {
    setSysBusy(true);
    try {
      const next = await bridge.setMicBoost(enable);
      setMicStatus(next);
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

  const handleTestTone = async () => {
    try {
      await playBolinTestTone();
      onToast?.(
        sendingToVirtual
          ? '已向虚拟声卡发送 0.5 秒测试音，请看 OOPZ / Apex 输入条是否有波动'
          : '已向当前输出设备发送 0.5 秒测试音',
        'info',
      );
    } catch (e) {
      onToast?.(`测试音发送失败：${String(e)}`, 'warning');
    }
  };

  const isWinDesktop = isTauri() && navigator.userAgent.includes('Windows');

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
                  className="rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold"
                  style={{
                    backgroundColor: active
                      ? bypassed
                        ? 'var(--warning-soft)'
                        : 'rgba(239,68,68,0.16)'
                      : 'var(--bg-card-subtle)',
                    color: active
                      ? bypassed
                        ? 'var(--warning)'
                        : '#ef4444'
                      : 'var(--text-muted)',
                  }}
                >
                  {active
                    ? bypassed
                      ? '原声旁路中（未炸麦）'
                      : `${config.russianMode ? '俄罗斯炸麦中' : '削波轰炸中'} · 峰值 ${peakPct}%`
                    : '待机'}
                </span>
                {active && config.gateEnabled && !bypassed && (
                  <span
                    className="rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold"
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
                全局单例 Web Audio 引擎（切页不中断），支持经典俄罗斯炸麦、噪声门、干湿比与零延迟原声旁路；参数自动记住。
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
                title="不销毁音频流，0 延迟在正常人声和炸麦效果间切换"
              >
                <Radio className="h-3.5 w-3.5" />
                {bypassed ? '切回炸麦' : '切回原声'}
              </button>
            )}
            <button
              type="button"
              onClick={() => (active ? void stopBolinEngine() : void handleStart())}
              className="inline-flex cursor-pointer items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90"
              style={{
                backgroundColor: active ? '#dc2626' : 'var(--accent)',
                color: active ? '#fff' : 'var(--accent-fg)',
              }}
            >
              {active ? <Square className="h-3.5 w-3.5" /> : <Megaphone className="h-3.5 w-3.5" />}
              {active ? '停止炸麦' : '开启 bolin之声'}
            </button>
          </div>
        </div>

        {/* Preset tiers */}
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {BOLIN_PRESETS.map((p) => {
            const selected = config.presetId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => applyBolinPreset(p)}
                className="cursor-pointer rounded-2xl border p-3 text-left transition-colors"
                style={{
                  borderColor: selected ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-semibold" style={{ color: selected ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                    {p.label}
                  </span>
                  <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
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
              <input
                type="range"
                min={s.min}
                max={s.max}
                value={s.val}
                onChange={(e) => s.set(Number(e.target.value))}
                className="w-full accent-[var(--accent)]"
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
            {active ? '按 Esc 键可一键急停' : '默认关闭本机回放防啸叫'}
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
            同时拉满 <strong>默认设备 + 默认通信设备</strong> 到 <strong>100%</strong> 并解除静音（退出自动各自恢复原音量）。无需任何驱动，队友立刻能听到。
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={sysBusy || !isWinDesktop}
              onClick={() => void handleToggleSysBoost(true)}
              className="cursor-pointer rounded-xl px-3.5 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-55"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              一键拉满 100%
            </button>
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
              系统级 CoreAudio 音量拉满仅在 Windows 客户端内可用；浏览器预览仍可完整体验上方 Web Audio 实时炸麦与录音。
            </p>
          )}
        </div>

        <div className="gemini-surface space-y-3 rounded-[28px] p-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              进游戏 / OOPZ 路由（让队友听到 DSP 效果）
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
                onClick={() => {
                  void refreshBolinDevices().then(() => onToast?.('已刷新音频设备列表', 'info'));
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
              >
                <RefreshCw className="h-3 w-3" />
                刷新设备
              </button>
            </div>
          </div>

          {virtualCable ? (
            <div
              className="rounded-xl border px-3 py-2 text-[11px] leading-relaxed"
              style={{
                borderColor: 'rgba(48,209,88,0.35)',
                backgroundColor: 'var(--success-soft)',
                color: 'var(--success)',
              }}
            >
              <strong>已检测到虚拟声卡：{virtualCable.label}</strong>
              {sendingToVirtual
                ? ' · 已全功率输出（100% 不受试听开关影响）。点击上方「发 0.5s 测试音」确认 OOPZ / Apex 输入条有波动即可！'
                : ' · 请在下方「输出设备」中选中它，即可全功率直灌 OOPZ / Apex。'}
            </div>
          ) : (
            <div
              className="space-y-1.5 rounded-xl border px-3 py-2.5 text-[11px] leading-relaxed"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-card-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <div>
                <strong style={{ color: 'var(--text-primary)' }}>未检测到 VB-Cable 等虚拟声卡</strong>
                ：DSP 失真效果默认不会进入 OOPZ / Apex。按以下 3 步连接即可：
              </div>
              <ol className="list-decimal space-y-0.5 pl-4 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                <li>下载并安装免费 VB-Cable（已支持热插拔自动识别）。</li>
                <li>在下方「输出设备」选中 <span className="font-mono">CABLE Input</span>，点「发 0.5s 测试音」验证。</li>
                <li>打开 OOPZ / Apex 语音设置，把麦克风输入改成 <span className="font-mono">CABLE Output</span>。</li>
              </ol>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => void bridge.openExternalUrl(VB_CABLE_URL)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[10.5px] font-medium hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--accent-text)' }}
                >
                  下载 VB-Cable 官网
                  <ExternalLink className="h-3 w-3" />
                </button>
              </div>
            </div>
          )}

          <div className="grid gap-2">
            <label className="space-y-1">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>输入麦克风</span>
              <select
                value={config.inputId}
                onChange={(e) => updateBolinConfig({ inputId: e.target.value })}
                className="w-full rounded-xl border px-2.5 py-1.5 outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              >
                <option value="">系统默认麦克风</option>
                {inputDevices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>{d.label || `麦克风 ${d.deviceId.slice(0, 6)}`}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>输出设备（选 CABLE Input 直灌游戏/OOPZ）</span>
              <select
                value={config.outputId}
                onChange={(e) => updateBolinConfig({ outputId: e.target.value })}
                className="w-full rounded-xl border px-2.5 py-1.5 outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              >
                <option value="">系统默认播放设备</option>
                {outputDevices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>{d.label || `输出设备 ${d.deviceId.slice(0, 6)}`}</option>
                ))}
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
