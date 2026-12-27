import { useEffect, useRef, useState } from 'react';
import { AudioLines, CheckCircle2, FolderOpen, Mic, MonitorSpeaker, RotateCcw, Square, Upload } from 'lucide-react';
import {
  FP_BANDS,
  FP_FFT_SIZE,
  FP_HOP_SIZE,
  FP_SAMPLE_RATE,
  computeSpectralFrame,
  extractFingerprint,
  hasBuiltinSquadElimFingerprint,
  isCustomAudioTriggerRef,
  matchFingerprintWindow,
  resampleTo16k,
} from '../lib/audioFingerprint';
import {
  getAudioElimSessionState,
  resetAudioElimReference,
  setAudioElimReference,
  setAudioElimThreshold,
  startAudioElimSession,
  stopAudioElimSession,
  subscribeAudioElimSession,
  type AudioElimSessionState,
} from '../lib/audioElimSession';
import { GlassSlider } from './liquid-glass/glass-slider';

export function AudioElimTriggerCard({
  onToast,
  onTrigger,
}: {
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
  onTrigger?: (score: number, source: string) => void;
}) {
  const [session, setSession] = useState<AudioElimSessionState>(() => getAudioElimSessionState());
  const [testResult, setTestResult] = useState<{ name: string; score: number; hit: boolean } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastSeenHitRef = useRef<number | null>(session.lastHitAt);

  useEffect(() => subscribeAudioElimSession((next) => {
    setSession(next);
    if (next.lastHitAt && next.lastHitAt !== lastSeenHitRef.current && next.lastHitScore !== null) {
      lastSeenHitRef.current = next.lastHitAt;
      const srcLabel = next.listenMode === 'system' ? '系统音频' : '麦克风';
      onTrigger?.(next.lastHitScore, srcLabel);
      onToast?.(`命中全队阵亡音效锚点（相似度 ${next.lastHitScore}%）！已锁定 90s 高频结算抓拍`, 'success');
    }
  }), [onToast, onTrigger]);

  const { refFp, threshold, listening, listenMode, liveScore, triggerCount } = session;
  const isCustom = isCustomAudioTriggerRef();
  const hasBuiltin = hasBuiltinSquadElimFingerprint();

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
      setAudioElimReference(fp);
      setTestResult(null);
      onToast?.(`已提取自定义声纹特征：${fp.durationSec}s · ${fp.frames} 帧（仅存本机）`, 'success');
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
      onToast?.(`测试匹配度 ${pct}%（${hit ? '会触发 90s 高频结算抓图！' : '未达阈值，已过滤'}）`, hit ? 'success' : 'info');
    } catch (err) {
      onToast?.(`测试音频解码失败：${String(err)}`, 'warning');
    }
  };

  const handleStart = async (mode: 'system' | 'mic') => {
    const res = await startAudioElimSession(mode);
    onToast?.(res.message, res.ok ? 'success' : 'warning');
  };

  return (
    <details className="rounded-2xl border p-3.5 text-xs" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}>
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 font-medium" style={{ color: 'var(--text-primary)' }}>
        <span className="inline-flex items-center gap-1.5">
          <AudioLines className="h-4 w-4" style={{ color: 'var(--accent-text)' }} />
          全队阵亡音效锚点（后台常驻 · 切页不中断 · 零内存读取）
        </span>
        <span className="font-mono text-[10.5px]" style={{ color: listening ? 'var(--success)' : 'var(--text-muted)' }}>
          {listening
            ? `监听中 · 相似度 ${liveScore}%`
            : refFp
              ? `${isCustom ? '自定义' : '内置锚点'} · ${refFp.durationSec}s`
              : '待导入样本'}
        </span>
      </summary>

      <div className="mt-3 space-y-3">
        <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
          已内置基于实录提取的 <strong>16 频段全小队灭亡声纹锚点</strong>（纯数值特征、抗音量变化、切页持续监听）。命中后自动锁定 <strong>90 秒 · 250ms 高频结算抓拍窗口</strong>（若未开启 OCR 哨兵也会自动拉起），解决死后秒退或结算页一闪而过导致漏记对局的问题。
        </p>

        {/* Reference clip controls */}
        <div className="flex flex-wrap items-center gap-2">
          <label
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-semibold transition-opacity hover:opacity-90"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <Upload className="h-3.5 w-3.5" />
            导入自定义音效 (.wav/.mp3/.webm)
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

              {isCustom && hasBuiltin && (
                <button
                  type="button"
                  onClick={() => {
                    resetAudioElimReference();
                    setTestResult(null);
                    onToast?.('已恢复内置全小队灭亡音效锚点', 'info');
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}
                >
                  <RotateCcw className="h-3 w-3" />
                  恢复内置锚点
                </button>
              )}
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
          <div className="flex min-w-[200px] flex-1 items-center gap-2.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            <span className="shrink-0">触发阈值</span>
            <GlassSlider
              min={45}
              max={95}
              step={1}
              value={threshold}
              onChange={setAudioElimThreshold}
              ariaLabel="全队阵亡音效触发阈值"
              className="flex-1"
            />
            <span className="w-9 shrink-0 text-right font-mono font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>{threshold}%</span>
          </div>

          {!listening ? (
            <>
              <button
                type="button"
                disabled={!refFp}
                onClick={() => void handleStart('system')}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
              >
                <MonitorSpeaker className="h-3.5 w-3.5" />
                监听系统音频
              </button>
              <button
                type="button"
                disabled={!refFp}
                onClick={() => void handleStart('mic')}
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
              onClick={() => void stopAudioElimSession()}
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
            <div className="flex justify-between font-mono text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
              <span>实时相似度 {liveScore}%</span>
              <span>已触发 {triggerCount} 次 · 冷却 20s</span>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}
