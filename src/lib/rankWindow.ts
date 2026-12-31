export function rankWindow(deltas: readonly number[]) {
  const positive = deltas.filter(value => value > 0).length;
  const negative = deltas.filter(value => value < 0).length;
  return {
    positive, negative, even: deltas.length - positive - negative,
    rate: deltas.length ? Math.round(positive * 100 / deltas.length) : null,
    peak: deltas.length ? Math.max(...deltas) : null,
  };
}

// Give constant series headroom too. Use the reported RP, never reconstruct it from deltas.
export function rankPath(values: readonly number[]) {
  if (!values.length) return { ticks: [], points: [], line: '' };
  const min = Math.min(...values);
  const max = Math.max(...values);
  const step = Math.max(1, Math.ceil((max - min) / 4));
  const top = Math.ceil((max + min) / 2) + step * 2;
  const ticks = Array.from({ length: 5 }, (_, i) => top - i * step);
  const points = values.map((value, i) => ({
    x: values.length === 1 ? 50 : i * 100 / (values.length - 1),
    y: (top - value) * 25 / step,
  }));
  return { ticks, points, line: points.map(p => p.x + ',' + p.y).join(' ') };
}

// The tape has no timezone or year. Keep source wall time and only change its notation.
export function rankTime(raw: string) {
  const match = /^(\w{3}) (\d{1,2}) (\d{1,2}):(\d{2}) (am|pm)$/i.exec(raw);
  if (!match) return raw;
  const month = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(match[1].toLowerCase()) + 1;
  if (!month || +match[3] < 1 || +match[3] > 12 || +match[4] > 59) return raw;
  const hour = +match[3] % 12 + (match[5].toLowerCase() === 'pm' ? 12 : 0);
  return `${month}月${+match[2]}日 ${String(hour).padStart(2, '0')}:${match[4]}`;
}

export interface RankDeltaBucket {
  id: 'burst' | 'steady' | 'minorLoss' | 'earlyDrop';
  label: string;
  rangeLabel: string;
  count: number;
  tone: 'gain' | 'neutral' | 'loss';
}

/**
 * Classifies real per-match RP deltas into four compact score-distribution buckets
 * without fabricating entries on empty windows.
 */
export function rankBuckets(deltas: readonly number[]): RankDeltaBucket[] {
  let burst = 0;
  let steady = 0;
  let minorLoss = 0;
  let earlyDrop = 0;
  for (const d of deltas) {
    if (d >= 150) burst += 1;
    else if (d > 0) steady += 1;
    else if (d >= -59) minorLoss += 1;
    else earlyDrop += 1;
  }
  return [
    { id: 'burst', label: '高分爆发', rangeLabel: '+150↑', count: burst, tone: 'gain' },
    { id: 'steady', label: '稳健正分', rangeLabel: '+1~149', count: steady, tone: 'neutral' },
    { id: 'minorLoss', label: '小负止损', rangeLabel: '0~-59', count: minorLoss, tone: 'neutral' },
    { id: 'earlyDrop', label: '前期掉分', rangeLabel: '-60↓', count: earlyDrop, tone: 'loss' },
  ];
}

export type PredatorFilterId = 'all' | 'gain24h' | 'highPos' | 'hasTape';

export function matchesPredatorFilter(
  entry: { delta24h?: number; posRate7d?: number; recentTape?: readonly unknown[] },
  filter: PredatorFilterId,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'gain24h') return typeof entry.delta24h === 'number' && entry.delta24h > 0;
  if (filter === 'highPos') return typeof entry.posRate7d === 'number' && entry.posRate7d >= 65;
  if (filter === 'hasTape') return Array.isArray(entry.recentTape) && entry.recentTape.length > 0;
  return true;
}
