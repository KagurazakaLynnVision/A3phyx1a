export interface SystemUtilization {
  cpuPercent: number | null;
  ramPercent: number | null;
  gpuPercent: number | null;
  sampledAtMs: number;
}

/** `simulated` is added on the frontend; the native command does not return it. */
export type UtilizationReading = SystemUtilization & { simulated: boolean };

export type UtilizationStatus = 'loading' | 'live' | 'stale' | 'error' | 'paused';
export interface UtilizationState {
  status: UtilizationStatus;
  reading: UtilizationReading | null;
}

export const POLL_MS = 2500;
export const STALE_MS = 8000;

/** 0 is a real value. Anything that is not a number from 0 to 100 is unknown. */
export function normalizePercent(value: unknown): number | null {
  return typeof value === 'number' && value >= 0 && value <= 100 ? (value === 0 ? 0 : value) : null;
}

export function hasUtilizationSample(reading: UtilizationReading | null): boolean {
  return reading !== null && (
    normalizePercent(reading.cpuPercent) !== null ||
    normalizePercent(reading.ramPercent) !== null ||
    normalizePercent(reading.gpuPercent) !== null
  );
}

export function formatUtilizationValue(value: number | null | undefined): string | null {
  const normalized = normalizePercent(value);
  if (normalized === null) return null;
  // Never show 0% or 100% for a value that is only close to it.
  if (normalized > 0 && normalized < 1) return '<1';
  if (normalized > 99 && normalized < 100) return '99';
  return String(Math.round(normalized));
}

export function getUtilizationStatusText(state: UtilizationState, pausedReason = '应用在后台'): string {
  const { status, reading } = state;
  const hasSample = hasUtilizationSample(reading);
  if (status === 'paused') {
    return `${pausedReason}，已暂停采样${hasSample ? '（下方为暂停前数值）' : ''}`;
  }
  if (status === 'loading') return hasSample ? '正在刷新…' : '等待首次采样…';
  if (status === 'error') return hasSample ? '读取失败，下方数值已过期' : '读取失败，稍后重试';
  if (status === 'stale') {
    if (hasSample) return '数据已过期';
    return reading ? '采样无效，暂无样本' : '读取超时，暂无样本';
  }
  return reading?.simulated ? '模拟数值' : '实时采样，约每 2.5 秒';
}

export function getGaugeAriaLabel(label: string, value: number | null | undefined, state: UtilizationState): string {
  const { status, reading } = state;
  const hasSample = hasUtilizationSample(reading);
  const shown = formatUtilizationValue(value);
  const valueText = shown !== null ? `${shown}%` : hasSample ? '未知' : '暂无样本';

  if (status === 'stale') {
    if (hasSample) return `${label}占用率 ${valueText}（数据已过期）`;
    return `${label}占用率 ${valueText}（${reading ? '采样无效' : '读取超时'}）`;
  }
  if (status === 'error') {
    return hasSample
      ? `${label}占用率 ${valueText}（读取失败，数据已过期）`
      : `${label}占用率 ${valueText}（读取失败）`;
  }
  if (status === 'paused') {
    return hasSample
      ? `${label}占用率 ${valueText}（已暂停，数据已过期）`
      : `${label}占用率 ${valueText}（已暂停）`;
  }
  if (status === 'loading') {
    return hasSample
      ? `${label}占用率 ${valueText}（正在刷新）`
      : `${label}占用率 ${valueText}（等待首次采样）`;
  }
  return `${label}占用率 ${valueText}`;
}

export function getGaugeLabelText(label: string, value: number | null | undefined, state: UtilizationState): string {
  if (normalizePercent(value) !== null) return label;
  return hasUtilizationSample(state.reading) ? `${label} · 未知` : `${label} · 暂无样本`;
}

// Shared across mounts, so leaving and reopening the page cannot stack requests.
const pending = new WeakMap<() => Promise<UtilizationReading>, Promise<UtilizationReading>>();

function readOnce(read: () => Promise<UtilizationReading>) {
  let request = pending.get(read);
  if (!request) {
    request = Promise.resolve().then(read).finally(() => pending.delete(read));
    pending.set(read, request);
  }
  return request;
}

export function startUtilizationMonitor(options: {
  read: () => Promise<UtilizationReading>;
  isThrottled: () => boolean;
  subscribe: (onChange: (throttled: boolean) => void) => () => void;
  onState: (state: UtilizationState) => void;
}): () => void {
  const { read, isThrottled, subscribe, onState } = options;
  let state: UtilizationState = { status: 'loading', reading: null };
  let next: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let epoch = 0;
  let busy = false;
  let stopped = false;

  function emit(status: UtilizationStatus, reading = state.reading) {
    state = { status, reading };
    onState(state);
  }
  function clearTimers() {
    clearTimeout(next);
    clearTimeout(watchdog);
  }
  async function poll() {
    if (stopped || busy || isThrottled()) return;
    busy = true;
    const mine = epoch;
    // A hung command cannot be cancelled: flag the old value and keep waiting.
    watchdog = setTimeout(() => emit('stale'), STALE_MS);
    let result: UtilizationReading | null = null;
    try {
      result = await readOnce(read);
    } catch {
      result = null;
    }
    busy = false;
    if (stopped) return;
    clearTimeout(watchdog);
    // Paused and resumed while waiting: drop the old answer and sample again.
    if (mine !== epoch) return void poll();
    if (!result || typeof result !== 'object') {
      emit('error');
    } else {
      const normalized: UtilizationReading = {
        cpuPercent: normalizePercent(result.cpuPercent),
        ramPercent: normalizePercent(result.ramPercent),
        gpuPercent: normalizePercent(result.gpuPercent),
        sampledAtMs: result.sampledAtMs,
        simulated: Boolean(result.simulated),
      };
      const validTs = typeof normalized.sampledAtMs === 'number'
        && Number.isFinite(normalized.sampledAtMs)
        && normalized.sampledAtMs > 0;
      const ageMs = validTs ? Date.now() - normalized.sampledAtMs : Number.POSITIVE_INFINITY;
      const futureTs = validTs && ageMs < -STALE_MS;
      const fresh = validTs && !futureTs && ageMs <= STALE_MS;
      const hasMetrics = hasUtilizationSample(normalized);
      const prevHasMetrics = hasUtilizationSample(state.reading);

      if (!validTs || futureTs || !hasMetrics) {
        if (prevHasMetrics) {
          emit('stale');
        } else {
          emit('stale', {
            cpuPercent: null,
            ramPercent: null,
            gpuPercent: null,
            sampledAtMs: normalized.sampledAtMs,
            simulated: normalized.simulated,
          });
        }
      } else if (fresh) {
        emit('live', normalized);
      } else {
        const prevTs = state.reading?.sampledAtMs;
        if (prevHasMetrics && typeof prevTs === 'number' && Number.isFinite(prevTs) && normalized.sampledAtMs < prevTs) {
          emit('stale');
        } else {
          emit('stale', normalized);
        }
      }
    }
    next = setTimeout(poll, POLL_MS);
  }
  function onThrottle(throttled: boolean) {
    epoch++;
    clearTimers();
    if (throttled) {
      emit('paused');
    } else {
      emit('loading');
      if (busy) {
        watchdog = setTimeout(() => emit('stale'), STALE_MS);
      } else {
        void poll();
      }
    }
  }

  const unsubscribe = subscribe(onThrottle);
  if (isThrottled()) emit('paused');
  else {
    emit('loading');
    void poll();
  }
  return () => {
    stopped = true;
    clearTimers();
    unsubscribe();
  };
}
