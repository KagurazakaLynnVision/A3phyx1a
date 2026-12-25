import { useEffect, useRef, useState } from 'react';
import {
  Download,
  ExternalLink,
  Megaphone,
  Mic,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sliders,
  Square,
  Volume2,
} from 'lucide-react';
import { type MicStatus, bridge, isTauri } from '../lib/tauriBridge';

const VIRTUAL_CABLE_RE = /cable input|vb-audio|voicemeeter|blackhole|virtual audio|soundflower/i;
const VB_CABLE_URL = 'https://vb-audio.com/Cable/';

interface BolinPreset {
  id: 'mild' | 'bolin' | 'nuke';
  label: string;
  desc: string;
  gainDb: number;
  drive: number;
  bassDb: number;
  screamDb: number;
}

const BOLIN_PRESETS: BolinPreset[] = [
  { id: 'mild', label: '轻度破音', desc: '微炸 · 还能听清报点', gainDb: 18, drive: 40, bassDb: 8, screamDb: 4 },
  { id: 'bolin', label: '标准 bolin', desc: '经典炸麦 · 压迫感拉满', gainDb: 30, drive: 78, bassDb: 16, screamDb: 10 },
  { id: 'nuke', label: '核爆警告', desc: '方波硬削波 · 慎开试听', gainDb: 44, drive: 100, bassDb: 24, screamDb: 16 },
];

function makeDistortionCurve(amount: number) {
  const samples = 4096;
  const curve = new Float32Array(samples);
  const k = Math.max(1, amount * 2.5);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    // Steep tanh hard-clipping curve for authentic ear-splitting fuzz.
    const raw = ((3 + k) * x * 12 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
    curve[i] = Math.max(-0.98, Math.min(0.98, raw * (1 + amount / 45)));
  }
  return curve;
}

function dbToGain(db: number) {
  return Math.pow(10, db / 20);
}

export function BolinVoiceCard({
  onToast,
}: {
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}) {
  const [presetId, setPresetId] = useState<BolinPreset['id']>('bolin');
  const [gainDb, setGainDb] = useState(30);
  const [drive, setDrive] = useState(78);
  const [bassDb, setBassDb] = useState(16);
  const [screamDb, setScreamDb] = useState(10);
  const [monitorOut, setMonitorOut] = useState(false);
  const [safeLimiter, setSafeLimiter] = useState(true);
  const [active, setActive] = useState(false);
  const [recording, setRecording] = useState(false);
  const [peakPct, setPeakPct] = useState(0);
  const [peakDb, setPeakDb] = useState(-60);
  const [micStatus, setMicStatus] = useState<MicStatus | null>(null);
  const [sysBusy, setSysBusy] = useState(false);
  const [inputDevices, setInputDevices] = useState<MediaDeviceInfo[]>([]);
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [inputId, setInputId] = useState('');
  const [outputId, setOutputId] = useState('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const preGainRef = useRef<GainNode | null>(null);
  const shaperRef = useRef<WaveShaperNode | null>(null);
  const bassRef = useRef<BiquadFilterNode | null>(null);
  const screamRef = useRef<BiquadFilterNode | null>(null);
  const monitorGainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number>(0);
  const lastPeakPushRef = useRef<number>(0);
  const recordTimerRef = useRef<number>(0);
  const recorderRef = useRef<MediaRecorder | null>(null);

  const virtualCable = outputDevices.find((d) => VIRTUAL_CABLE_RE.test(d.label));
  const selectedOutput = outputDevices.find((d) => d.deviceId === outputId);
  const sendingToVirtual = Boolean(outputId && selectedOutput && VIRTUAL_CABLE_RE.test(selectedOutput.label));

  const refreshDevices = async () => {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const outs = list.filter((d) => d.kind === 'audiooutput');
      setInputDevices(list.filter((d) => d.kind === 'audioinput'));
      setOutputDevices(outs);
      // Auto-select virtual cable if present and user hasn't picked a device yet.
      if (!outputId) {
        const found = outs.find((d) => VIRTUAL_CABLE_RE.test(d.label));
        if (found) setOutputId(found.deviceId);
      }
    } catch {
      // ignore permission errors before start
    }
  };

  useEffect(() => {
    bridge.getMicStatus().then(setMicStatus).catch(() => {});
    void refreshDevices();
    return () => {
      void stopEngine();
    };
  }, []);

  // Update live DSP parameters immediately without restarting audio stream.
  // Crucial fix: when routing to a virtual cable (VB-Cable/VoiceMeeter), ALWAYS output full-strength
  // clipped audio (1.0) even when headphone monitorOut is unchecked — otherwise teammates hear silence!
  useEffect(() => {
    if (preGainRef.current) preGainRef.current.gain.value = dbToGain(gainDb);
    if (shaperRef.current) shaperRef.current.curve = makeDistortionCurve(drive);
    if (bassRef.current) bassRef.current.gain.value = bassDb;
    if (screamRef.current) screamRef.current.gain.value = screamDb;
    if (monitorGainRef.current) {
      monitorGainRef.current.gain.value = sendingToVirtual
        ? 1.0
        : monitorOut
          ? (safeLimiter ? 0.32 : 0.88)
          : 0;
    }
  }, [gainDb, drive, bassDb, screamDb, monitorOut, safeLimiter, sendingToVirtual]);

  // Allow hot-switching output device (e.g. VB-Cable) while running.
  useEffect(() => {
    const ctx = ctxRef.current;
    if (!active || !ctx || !outputId || !('setSinkId' in ctx)) return;
    (ctx as AudioContext & { setSinkId: (id: string) => Promise<void> })
      .setSinkId(outputId)
      .catch(() => {
        onToast?.('当前环境无法热切换输出设备，停止后重开试试', 'info');
      });
  }, [active, outputId]);

  // Panic-stop shortcut: press Esc to cut mic processing immediately.
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.repeat) return;
      if (document.querySelector('[role="dialog"]')) return;
      void stopEngine();
      onToast?.('已按 Esc 急停 bolin之声', 'info');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active]);

  const drawLoop = () => {
    const canvas = canvasRef.current;
    const analyser = analyserRef.current;
    if (!canvas || !analyser) return;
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

    // Throttle React state updates to ~15fps while keeping canvas at 60fps.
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

    // Subtle baseline & clipping guide lines (±86%)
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

    // Waveform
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

  const stopEngine = async () => {
    if (recordTimerRef.current) {
      window.clearTimeout(recordTimerRef.current);
      recordTimerRef.current = 0;
    }
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore stop errors
      }
    }
    recorderRef.current = null;
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (ctxRef.current) {
      try {
        await ctxRef.current.close();
      } catch {
        // ignore close errors
      }
      ctxRef.current = null;
    }
    preGainRef.current = null;
    shaperRef.current = null;
    bassRef.current = null;
    screamRef.current = null;
    monitorGainRef.current = null;
    analyserRef.current = null;
    setActive(false);
    setRecording(false);
    setPeakPct(0);
    setPeakDb(-60);
  };

  const startEngine = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: inputId ? { exact: inputId } : undefined,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      if (outputId && 'setSinkId' in audioCtx) {
        try {
          await (audioCtx as AudioContext & { setSinkId: (id: string) => Promise<void> }).setSinkId(outputId);
        } catch {
          onToast?.('当前环境无法切换输出设备，将使用系统默认输出', 'info');
        }
      }

      const source = audioCtx.createMediaStreamSource(stream);
      const preGain = audioCtx.createGain();
      preGain.gain.value = dbToGain(gainDb);

      const bass = audioCtx.createBiquadFilter();
      bass.type = 'lowshelf';
      bass.frequency.value = 120;
      bass.gain.value = bassDb;

      const scream = audioCtx.createBiquadFilter();
      scream.type = 'peaking';
      scream.frequency.value = 2800;
      scream.Q.value = 1.4;
      scream.gain.value = screamDb;

      const shaper = audioCtx.createWaveShaper();
      shaper.curve = makeDistortionCurve(drive);
      shaper.oversample = '4x';

      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;

      const monitorGain = audioCtx.createGain();
      const targetIsVirtual = Boolean(
        outputId && outputDevices.some((d) => d.deviceId === outputId && VIRTUAL_CABLE_RE.test(d.label)),
      );
      monitorGain.gain.value = targetIsVirtual
        ? 1.0
        : monitorOut
          ? (safeLimiter ? 0.32 : 0.88)
          : 0;

      source.connect(preGain);
      preGain.connect(bass);
      bass.connect(scream);
      scream.connect(shaper);
      shaper.connect(analyser);
      analyser.connect(monitorGain);
      monitorGain.connect(audioCtx.destination);

      streamRef.current = stream;
      ctxRef.current = audioCtx;
      preGainRef.current = preGain;
      bassRef.current = bass;
      screamRef.current = scream;
      shaperRef.current = shaper;
      analyserRef.current = analyser;
      monitorGainRef.current = monitorGain;

      setActive(true);
      await refreshDevices();
      rafRef.current = window.requestAnimationFrame(drawLoop);
      onToast?.('bolin之声 已启动！注意耳膜与队友情绪', 'success');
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
          ? '已将系统默认麦克风拉满 100% 并取消静音（关闭/退出自动恢复）'
          : '已恢复系统麦克风原始音量与静音状态',
        'success',
      );
    } catch (e) {
      onToast?.(String(e), 'warning');
    } finally {
      setSysBusy(false);
    }
  };

  const handleRecord3s = async () => {
    if (!active || !analyserRef.current || !ctxRef.current) {
      onToast?.('请先点「开启 bolin之声」后再录制试音', 'warning');
      return;
    }
    try {
      const dest = ctxRef.current.createMediaStreamDestination();
      analyserRef.current.connect(dest);
      const recorder = new MediaRecorder(dest.stream);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        analyserRef.current?.disconnect(dest);
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `bolin之声_${presetId}_${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.webm`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setRecording(false);
        onToast?.('已下载 3 秒炸麦试音文件（小声播放保重耳膜）', 'success');
      };
      setRecording(true);
      recorderRef.current = recorder;
      recorder.start();
      recordTimerRef.current = window.setTimeout(() => {
        recordTimerRef.current = 0;
        if (recorder.state === 'recording') recorder.stop();
      }, 3000);
    } catch (e) {
      setRecording(false);
      onToast?.(`录制失败：${String(e)}`, 'warning');
    }
  };

  const applyPreset = (p: BolinPreset) => {
    setPresetId(p.id);
    setGainDb(p.gainDb);
    setDrive(p.drive);
    setBassDb(p.bassDb);
    setScreamDb(p.screamDb);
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
                    backgroundColor: active ? 'rgba(239,68,68,0.16)' : 'var(--bg-card-subtle)',
                    color: active ? '#ef4444' : 'var(--text-muted)',
                  }}
                >
                  {active ? `削波轰炸中 · 峰值 ${peakPct}%` : '待机'}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                零驱动 Web Audio 实时硬削波失真 + 低音轰炸 + 一键拉满系统麦克风音量。关闭或退出软件自动还原原始音量。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => (active ? void stopEngine() : void startEngine())}
              className="inline-flex cursor-pointer items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90"
              style={{
                backgroundColor: active ? 'var(--danger)' : 'var(--accent)',
                color: active ? '#fff' : 'var(--accent-fg)',
              }}
            >
              {active ? <Square className="h-3.5 w-3.5" /> : <Megaphone className="h-3.5 w-3.5" />}
              {active ? '停止炸麦' : '开启 bolin之声'}
            </button>
          </div>
        </div>

        {/* Preset tiers */}
        <div className="mt-4 grid gap-2 sm:grid-cols-3">
          {BOLIN_PRESETS.map((p) => {
            const selected = presetId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p)}
                className="cursor-pointer rounded-2xl border p-3 text-left transition-colors"
                style={{
                  borderColor: selected ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                }}
              >
                <div className="flex items-center justify-between">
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
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {[
            { label: '前置增益 (Gain)', val: gainDb, set: setGainDb, min: 6, max: 48, unit: 'dB' },
            { label: '硬削波失真 (Fuzz)', val: drive, set: setDrive, min: 0, max: 100, unit: '%' },
            { label: '低音轰炸 (120Hz)', val: bassDb, set: setBassDb, min: 0, max: 24, unit: 'dB' },
            { label: '高频尖啸 (2.8kHz)', val: screamDb, set: setScreamDb, min: 0, max: 18, unit: 'dB' },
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

        {/* Actions */}
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={recording || !active}
            onClick={() => void handleRecord3s()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-55"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
          >
            <Download className="h-3.5 w-3.5" />
            {recording ? '正在录制 3 秒…' : '录制 3 秒试音 (.webm)'}
          </button>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-2 text-xs" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={monitorOut}
              onChange={(e) => setMonitorOut(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            本机试听（小心啸叫）
          </label>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-2 text-xs" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={safeLimiter}
              onChange={(e) => setSafeLimiter(e.target.checked)}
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
            同时拉满 <strong>默认设备 + 默认通信设备</strong> 到 <strong>100%</strong> 并解除静音（OOPZ / Discord / Apex 语音全部生效；退出自动还原）。无需安装任何驱动，队友立刻能听到！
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
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              进游戏 / OOPZ 路由（让队友听到 DSP 核爆）
            </h3>
            <button
              type="button"
              onClick={() => {
                void refreshDevices().then(() => onToast?.('已刷新音频设备列表', 'info'));
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
            >
              <RefreshCw className="h-3 w-3" />
              刷新设备
            </button>
          </div>

          {/* Honest routing banner so users immediately know why teammates can/cannot hear DSP */}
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
                ? ' · 已全功率输出（100% 不受试听开关影响）。现在只需把 OOPZ / Apex 的麦克风输入改为「CABLE Output」，队友立刻听到核爆炸麦！'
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
                ：上方 DSP 失真效果默认不会进入 OOPZ / Apex，所以队友现在听不到失真。
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <span style={{ color: 'var(--text-muted)' }}>想用 DSP 核爆？装完免费虚拟声卡后点「刷新设备」：</span>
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
                value={inputId}
                onChange={(e) => setInputId(e.target.value)}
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
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>输出设备（选 VB-Cable 可直灌游戏/OOPZ）</span>
              <select
                value={outputId}
                onChange={(e) => setOutputId(e.target.value)}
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
