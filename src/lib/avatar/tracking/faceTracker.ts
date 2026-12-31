import { isBackgroundThrottled, subscribeThrottleState } from '../../gameModeRuntime.ts';
import { FaceFilter, type Detection, type FaceFrame } from './faceFrame.ts';

export type TrackingState = 'off' | 'loading' | 'requesting' | 'running' | 'denied' | 'error';
export interface FaceModel {
  detect(video: HTMLVideoElement, timestampMs: number): Promise<Detection>;
  close(): void;
}

const period = 1000 / 20;
const staleMs = 200;
const maxInferenceMs = 500;

export class FaceTracker {
  private readonly filter = new FaceFilter();
  private session?: AbortController;
  private lastCapture = -1;

  private readonly load: (signal: AbortSignal) => Promise<FaceModel>;
  private readonly onState: (state: TrackingState) => void;
  private readonly onFrame: (frame: FaceFrame) => void;

  constructor(load: FaceTracker['load'], onState: FaceTracker['onState'], onFrame: FaceTracker['onFrame']) {
    this.load = load;
    this.onState = onState;
    this.onFrame = onFrame;
  }

  // Renderers can sample at their own cadence (e.g. 30 fps) without triggering inference.
  get frame() { return this.filter.frame; }

  calibrate() {
    const now = performance.now();
    if (!Number.isFinite(now) || now - this.frame.timestampMs > staleMs || !this.filter.calibrate()) return false;
    this.onFrame(this.frame);
    return true;
  }

  stop = () => this.finish('off');

  private finish(state: TrackingState) {
    if (!this.session) return;
    const session = this.session;
    this.session = undefined;
    session.abort();
    this.onFrame(this.filter.reset(performance.now()));
    this.onState(state);
  }

  // Only call from a user gesture. A new start never adopts a previous permission grant.
  async start() {
    if (this.session) return;
    if (isBackgroundThrottled()) return this.onState('error');
    const session = this.session = new AbortController();
    const { signal } = session;
    const fail = () => { if (!signal.aborted) this.finish('error'); };
    const unsubscribe = subscribeThrottleState(hidden => { if (hidden) this.stop(); });
    window.addEventListener('pagehide', this.stop);
    let raf = 0;
    let videoFrameId = 0;
    let timeout = window.setTimeout(fail, 20000);
    let model: FaceModel | undefined;
    let stream: MediaStream | undefined;
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.addEventListener('error', fail);
    signal.addEventListener('abort', () => {
      unsubscribe();
      window.removeEventListener('pagehide', this.stop);
      window.clearTimeout(timeout);
      cancelAnimationFrame(raf);
      if (videoFrameId && typeof video.cancelVideoFrameCallback === 'function') {
        video.cancelVideoFrameCallback(videoFrameId);
        videoFrameId = 0;
      }
      video.removeEventListener('error', fail);
      stream?.getTracks().forEach(track => {
        track.removeEventListener('ended', fail);
        track.stop();
      });
      video.pause();
      video.srcObject = null;
      model?.close();
    }, { once: true });

    this.onState('loading');
    try {
      const loaded = await this.load(signal);
      if (signal.aborted) return loaded.close();
      model = loaded;
      window.clearTimeout(timeout);
      timeout = window.setTimeout(fail, 60000);
      this.onState('requesting');
      const camera = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 20, max: 24 } },
      });
      if (signal.aborted) return camera.getTracks().forEach(track => track.stop());
      window.clearTimeout(timeout);
      stream = camera;
      const track = camera.getVideoTracks()[0];
      if (!track || track.readyState === 'ended') return fail();
      track.addEventListener('ended', fail);
      const hasVideoFrameCallback = typeof video.requestVideoFrameCallback === 'function';
      let presentedFrames = 0;
      const onVideoFrame = (_now: number, meta?: VideoFrameCallbackMetadata) => {
        videoFrameId = 0;
        if (signal.aborted) return;
        const next = typeof meta?.presentedFrames === 'number' && Number.isFinite(meta.presentedFrames)
          ? meta.presentedFrames
          : presentedFrames + 1;
        presentedFrames = Math.max(presentedFrames + 1, next);
        videoFrameId = video.requestVideoFrameCallback(onVideoFrame);
      };
      video.srcObject = camera;
      if (hasVideoFrameCallback) videoFrameId = video.requestVideoFrameCallback(onVideoFrame);
      timeout = window.setTimeout(fail, 10000);
      await video.play();
      if (signal.aborted) return;
      window.clearTimeout(timeout);
      this.onState('running');

      const readPlaybackFrames = () => {
        if (typeof video.getVideoPlaybackQuality !== 'function') return null;
        const total = video.getVideoPlaybackQuality()?.totalVideoFrames;
        return typeof total === 'number' && Number.isFinite(total) ? total : null;
      };
      let busy = false;
      let lastFrameCount = 0;
      let videoTime = -1;
      let lastResult = performance.now();
      let lastTick = -Infinity;
      const tick = (now: number) => {
        if (signal.aborted) return;
        raf = requestAnimationFrame(tick);
        if (now - lastTick < period - 0.5) return;
        lastTick = now;
        // Muted/stalled video and long inferences must not freeze an expression.
        if (now - lastResult > 2000) return fail();
        const qualityFrames = readPlaybackFrames();
        const useFrameCounter = hasVideoFrameCallback || qualityFrames !== null;
        const frameCount = hasVideoFrameCallback
          ? (qualityFrames !== null ? Math.max(presentedFrames, qualityFrames) : presentedFrames)
          : (qualityFrames ?? 0);
        const hasNewFrame = useFrameCounter
          ? frameCount > lastFrameCount
          : Number.isFinite(video.currentTime) && videoTime !== video.currentTime;
        const canInfer = !busy && !signal.aborted && video.readyState >= 2 && hasNewFrame;
        if (!canInfer && now - lastResult > staleMs) this.onFrame(this.filter.update(null, now));
        if (!canInfer) return;
        busy = true;
        if (useFrameCounter) lastFrameCount = frameCount;
        else videoTime = video.currentTime;
        const stamp = this.lastCapture = Math.max(Math.floor(now), this.lastCapture + 1);
        const startedAt = performance.now();
        loaded.detect(video, stamp).then(result => {
          if (signal.aborted) return;
          busy = false;
          const end = performance.now();
          if (!Number.isFinite(end) || end - startedAt > maxInferenceMs) return;
          lastResult = end;
          this.onFrame(this.filter.update(result, end));
        }).catch(fail);
      };
      raf = requestAnimationFrame(tick);
    } catch (error) {
      if (signal.aborted) return;
      this.finish(!stream && model && error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'denied' : 'error');
    }
  }
}
