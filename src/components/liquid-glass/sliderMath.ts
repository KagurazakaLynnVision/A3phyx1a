export function clampSliderValue(value: number, min: number, max: number, step = 1): number {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return 0;
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  if (!Number.isFinite(value)) return lo;
  const bounded = Math.min(hi, Math.max(lo, value));
  if (!Number.isFinite(step) || step <= 0) return bounded;
  const steps = Math.round((bounded - lo) / step);
  const snapped = lo + steps * step;
  const decimals = (String(step).split('.')[1] ?? '').length;
  const rounded = decimals > 0 ? Number(snapped.toFixed(decimals)) : snapped;
  return Math.min(hi, Math.max(lo, rounded));
}

export function sliderPercent(value: number, min: number, max: number): number {
  const span = max - min;
  if (!Number.isFinite(span) || span <= 0) return 0;
  return Math.min(100, Math.max(0, ((value - min) / span) * 100));
}
