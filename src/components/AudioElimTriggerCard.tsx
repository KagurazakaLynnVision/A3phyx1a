import { useEffect, useRef, useState } from 'react';
import { AudioLines, CheckCircle2, FolderOpen, Mic, MonitorSpeaker, Square, Trash2, Upload } from 'lucide-react';
import {
  FP_BANDS,
  FP_FFT_SIZE,
  FP_HOP_SIZE,
  FP_SAMPLE_RATE,
  type AudioFingerprint,
  clearAudioTriggerRef,
  computeSpectralFrame,
  extractFingerprint,
  loadAudioTriggerRef,
  matchFingerprintWindow,
  resampleTo16k,
  saveAudioTriggerRef,
} from '../lib/audioFingerprint';
import { triggerSummaryBurst } from '../lib/summarySession';

export function AudioElimTriggerCard({
  onToast,
  onTrigger,
}: {
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
  onTrigger?: (score: number, source: string) => void;
}) {
  const [refFp, setRefFp] = useState<AudioFingerprint | null>(() => loadAudioTriggerRef());
  const [threshold, setThreshold] = useState(80);
  const [listening, setListening] = useState(false);
  const [listenMode, setListenMode] = useState<'system' | 'mic'>('system');
  const [liveScore, setLiveScore] = useState(0);
  const [testResult, setTestResult] = useState<{ name: string; score: number; hit: boolean } | null>(null);
  const [triggerCount, setTriggerCount] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const procRef = useRef<ScriptProcessorNode | null>(null);
  const ringRef = useRef<number[]>([]);
  const sampleBufRef = useRef<number[]>([]);
  const lastHitAtRef = useRef(0);
  const refFpRef = useRef<AudioFingerprint | null>(refFp);
  const thresholdRef = useRef(threshold);

  useEffect(() => { refFpRef.current = refFp; }, [refFp]);
  useEffect(() => { thresholdRef.current = threshold; }, [threshold]);

  // Draw compact spectral fingerprint heatmap preview.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !refFp || !refFp.frames) return;
    const c = canvas.getContext('2d');
    if (!c) return;
    const w = canvas.width;
    const h = canvas.height;
    const dark = document.documentElement.classList.contains('dark');
    c.clearRect(0, 0, w, h);
    const cellW = w / refFp.frames;
    const cellH = h / FP_BANDS;
    for (let t = 0; t < refFp.frames; t++) {
      for (let b = 0; b < FP_BANDS; b++) {
        const v = refFp.data[t * FP_BANDS + b];
        const norm = Math.max(0, Math.min(1, (v + 0.5) / 1.1));
        c.fillStyle = dark
          ? `rgba(245, 245, 247, ${(0.08 + norm * 0.85).toFixed(2)})`
          : `rgba(29, 29, 31, ${(0.06 + norm * 0.82).toFixed(2)})`;
        c.fillRect(t * cellW, (FP_BANDS - 1 - b) * cellH, Math.ceil(cellW + 0.5), Math.ceil(cellH + 0.5));
      }
    }
  }, [refFp]);

  const stopListen = async () => {
    try {
      procRef.current?.disconnect();
    } catch {
      // ignore disconnect errors
    }
    procRef.current = null;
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
    ringRef.current = [];
    sampleBufRef.current = [];
    setListening(false);
    setLiveScore(0);
  };

  useEffect(() => () => { void stopListen(); }, []);

  const decodeAudioFile = async (file: File): Promise<{ pcm: Float32Array; rate: number }> => {
    const arr = await file.arrayBuffer();
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const tmp = new AudioCtx();
    try {
      const buf = await tmp.decodeAudioData(arr);
      const mono = new Float32Array(buf.length);
      for (let ch = 0; ch < buf.numberOfChannels; ch++) {
        const data = buf.getChannelData(ch);
        for (let i = 0; i < buf.length; i++) mono[i] += data[i] / buf.numberOfChannels;
      }
      return { pcm: mono, rate: buf.sampleRate };
    } finally {
      await tmp.close().catch(() => {});
    }
  };

  const handleUploadRef = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { pcm, rate } = await decodeAudioFile(file);
      const fp = extractFingerprint(pcm, rate, file.name.slice(0, 40), 6);
      if (fp.frames < 6) {
        onToast?.('这段音频太短或几乎静音，请截取 1–5 秒清晰的阵亡音效', 'warning');
        return;
      }
      saveAudioTriggerRef(fp);
      setRefFp(fp);
      setTestResult(null);
      onToast?.(`已提取声纹特征：${fp.durationSec}s · ${fp.frames} 帧（仅存本机）`, 'success');
    } catch (err) {
      onToast?.(`音频解码失败：${String(err)}`, 'warning');
    }
  };

  const handleTestClip = async (file: File | undefined) => {
    if (!file || !refFp) return;
    try {
      const { pcm, rate } = await decodeAudioFile(file);
      const s16 = resampleTo16k(pcm, rate);
      const hay: number[] = [];
      let hayFrames = 0;
      for (let off = 0; off + FP_FFT_SIZE <= s16.length; off += FP_HOP_SIZE) {
        const f = computeSpectralFrame(s16, off);
        if (!f) continue;
        hayFrames++;
        for (let b = 0; b < FP_BANDS; b++) hay.push(f[b]);
      }
      const res = matchFingerprintWindow(refFp.data, refFp.frames, hay, hayFrames, FP_BANDS);
      const pct = Math.round(res.score * 100);
      const hit = pct >= threshold;
      setTestResult({ name: file.name, score: pct, hit });
      onToast?.(`测试匹配度 ${pct}%（${hit ? '会触发抓图！' : '未达阈值，已过滤'}）`, hit ? 'success' : 'info');
    } catch (err) {
      onToast?.(`测试音频解码失败：${String(err)}`, 'warning');
    }
  };

  const startListen = async (mode: 'system' | 'mic') => {
    if (!refFp) {
      onToast?.('请先导入一段 1–5 秒的「全队阵亡音效」参考样本', 'warning');
      return;
    }
    try {
      let stream: MediaStream;
      if (mode === 'system') {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          } as MediaTrackConstraints,
        });
        // We only need audio tracks; stop video track immediately to save GPU/RAM.
        stream.getVideoTracks().forEach((t) => t.stop());
        if (stream.getAudioTracks().length === 0) {
          stream.getTracks().forEach((t) => t.stop());
          onToast?.('未勾选「共享系统音频」，请重新点击并勾选音频', 'warning');
          return;
        }
      } else {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        });
      }

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      const src = audioCtx.createMediaStreamSource(stream);
      const proc = audioCtx.createScriptProcessor(4096, 1, 1);
      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;

      const srcRate = audioCtx.sampleRate;
      ringRef.current = [];
      sampleBufRef.current = [];

      proc.onaudioprocess = (ev) => {
        const ref = refFpRef.current;
        if (!ref) return;
        const ch = ev.inputBuffer.getChannelData(0);
        const resampled = resampleTo16k(ch, srcRate);
        const sBuf = sampleBufRef.current;
        for (let i = 0; i < resampled.length; i++) sBuf.push(resampled[i]);

        const ring = ringRef.current;
        let appended = 0;
        while (sBuf.length >= FP_FFT_SIZE) {
          const chunk = new Float32Array(sBuf.slice(0, FP_FFT_SIZE));
          sBuf.splice(0, FP_HOP_SIZE);
          const f = computeSpectralFrame(chunk, 0);
          if (!f) continue;
          for (let b = 0; b < FP_BANDS; b++) ring.push(f[b]);
          appended++;
        }
        if (appended === 0) return;

        // Keep slightly more than reference duration in the sliding ring buffer.
        const maxFrames = ref.frames + 16;
        const maxLen = maxFrames * FP_BANDS;
        if (ring.length > maxLen) {
          ring.splice(0, ring.length - maxLen);
        }
        const hayFrames = Math.floor(ring.length / FP_BANDS);
        if (hayFrames < ref.frames) return;

        const { score } = matchFingerprintWindow(ref.data, ref.frames, ring, hayFrames, FP_BANDS);
        const pct = Math.round(score * 100);
        setLiveScore(pct);

        const now = Date.now();
        if (pct >= thresholdRef.current && now - lastHitAtRef.current >= 20_000) {
          lastHitAtRef.current = now;
          setTriggerCount((c) => c + 1);
          void triggerSummaryBurst();
          window.dispatchEvent(new CustomEvent('apex-audio-elim-trigger', { detail: { score: pct, time: now } }));
          window.dispatchEvent(new CustomEvent('apex-player-dead', {
            detail: { summary: false, keyword: `阵亡音效匹配 ${pct}%`, time: now },
          }));
          onTrigger?.(pct, mode === 'system' ? '系统音频' : '麦克风');
          onToast?.(`命中阵亡音效声纹（相似度 ${pct}%）！已触发定向结算检查`, 'success');
        }
      };

      src.connect(proc);
      proc.connect(silentGain);
      silentGain.connect(audioCtx.destination);

      stream.getAudioTracks()[0]?.addEventListener('ended', () => {
        void stopListen();
      });

      streamRef.current = stream;
      ctxRef.current = audioCtx;
      procRef.current = proc;
      setListenMode(mode);
      setListening(true);
      onToast?.(`已开启音效声纹监听（${mode === 'system' ? '桌面音频' : '麦克风'} · 阈值 ${threshold}%）`, 'success');
    } catch (err) {
      onToast?.(`无法开启音频监听：${String(err)}`, 'warning');
    }
  };

  return (
    <details className="rounded-2xl border p-3.5 text-xs" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}>
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 font-medium" style={{ color: 'var(--text-primary)' }}>
        <span className="inline-flex items-center gap-1.5">
          <AudioLines className="h-4 w-4" style={{ color: 'var(--accent-text)' }} />
          全队阵亡音效声纹触发（实验性 · 零内存读取）
        </span>
        <span className="font-mono text-[10.5px]" style={{ color: listening ? 'var(--success)' : 'var(--text-muted)' }}>
          {listening ? `监听中 · 相似度 ${liveScore}%` : refFp ? `已加载 ${refFp.durationSec}s 样本` : '待导入样本'}
        </span>
      </summary>

      <div className="mt-3 space-y-3">
        <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
          不用音量大小瞎猜，而是提取你自己的 <strong>16 频段频谱声纹</strong>（抗音量变化）。开源仓库不含官方音效素材，请从自己的游戏录像截取 1–5 秒「小队全灭音效」导入，仅保存在本机。
        </p>

        {/* Reference clip controls */}
        <div className="flex flex-wrap items-center gap-2">
          <label
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-semibold transition-opacity hover:opacity-90"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <Upload className="h-3.5 w-3.5" />
            导入参考音效 (.wav/.mp3/.webm)
            <input
              type="file"
              accept="audio/*,video/webm"
              className="hidden"
              onChange={(e) => {
                void handleUploadRef(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>

          {refFp && (
            <>
              <label
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                用测试音频验证
                <input
                  type="file"
                  accept="audio/*,video/webm"
                  className="hidden"
                  onChange={(e) => {
                    void handleTestClip(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>

              <button
                type="button"
                onClick={() => {
                  clearAudioTriggerRef();
                  setRefFp(null);
                  setTestResult(null);
                  void stopListen();
                  onToast?.('已清除参考声纹样本', 'info');
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}
              >
                <Trash2 className="h-3 w-3" />
                清除
              </button>
            </>
          )}
        </div>

        {/* Fingerprint heatmap */}
        {refFp && (
          <div className="rounded-xl border p-2.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}>
            <div className="mb-1 flex items-center justify-between text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              <span className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>{refFp.label}</span>
              <span className="font-mono">{refFp.durationSec}s · {refFp.frames} 帧 × {FP_SAMPLE_RATE / 1000}kHz</span>
            </div>
            <canvas ref={canvasRef} width={520} height={54} className="h-[54px] w-full rounded-lg" />
          </div>
        )}

        {testResult && (
          <div
            className="flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px]"
            style={{
              borderColor: testResult.hit ? 'rgba(48,209,88,0.35)' : 'var(--border-subtle)',
              backgroundColor: testResult.hit ? 'var(--success-soft)' : 'var(--bg-card)',
              color: testResult.hit ? 'var(--success)' : 'var(--text-secondary)',
            }}
          >
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              测试「{testResult.name}」：最高相似度 <strong>{testResult.score}%</strong>（{testResult.hit ? '高于阈值，会触发' : '低于阈值，已过滤'}）
            </span>
          </div>
        )}

        {/* Threshold & Live Listen */}
        <div className="flex flex-wrap items-center gap-2.5">
          <label className="flex min-w-[190px] flex-1 items-center gap-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            <span className="shrink-0">触发阈值</span>
            <input
              type="range"
              min={55}
              max={95}
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              className="w-full accent-[var(--accent)]"
            />
            <span className="w-9 shrink-0 font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>{threshold}%</span>
          </label>

          {!listening ? (
            <>
              <button
                type="button"
                disabled={!refFp}
                onClick={() => void startListen('system')}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
              >
                <MonitorSpeaker className="h-3.5 w-3.5" />
                监听系统音频
              </button>
              <button
                type="button"
                disabled={!refFp}
                onClick={() => void startListen('mic')}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
              >
                <Mic className="h-3.5 w-3.5" />
                监听麦克风
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => void stopListen()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-semibold text-white"
              style={{ backgroundColor: '#dc2626' }}
            >
              <Square className="h-3 w-3" />
              停止监听 ({listenMode === 'system' ? '系统' : '麦'})
            </button>
          )}
        </div>

        {/* Live similarity bar */}
        {listening && (
          <div className="space-y-1">
            <div className="h-2 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--bg-card)' }}>
              <div
                className="h-full origin-left rounded-full transition-transform duration-75 will-change-transform"
                style={{
                  transform: `scaleX(${Math.max(0, Math.min(1, liveScore / 100))})`,
                  backgroundColor: liveScore >= threshold ? 'var(--success)' : 'var(--accent)',
                }}
              />
            </div>
            <div className="flex justify-between font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <span>实时相似度 {liveScore}%</span>
              <span>已触发 {triggerCount} 次 · 冷却 20s</span>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}
