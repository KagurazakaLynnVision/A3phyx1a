import type { EChartsOption } from '../lib/lineCharts.ts';
import { alignByDate, TRAFFIC_CURVE_SERIES, TWITCH_CURVES, type TrafficCurveSeries } from '../data/streamerTraffic.ts';

export const TRAFFIC_SOURCES = {
  '国内': TRAFFIC_CURVE_SERIES,
  Twitch: TWITCH_CURVES,
  '海内外': [...TRAFFIC_CURVE_SERIES, ...TWITCH_CURVES],
} as const;

export type TrafficSourceKey = keyof typeof TRAFFIC_SOURCES;

export interface TrafficChartThemeTokens {
  bgCard: string;
  borderSubtle: string;
  textPrimary: string;
  textMuted: string;
  fontMono: string;
}

export const TRAFFIC_CHART_UPDATE_OPTIONS = { replaceMerge: ['series'] } as const;

export function formatPeak(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (value >= 10000) return `${Number((value / 10000).toFixed(1))}w`;
  return value >= 1000 ? `${Number((value / 1000).toFixed(1))}k` : String(value);
}

export function selectTrafficWindowFromRows(rows: readonly TrafficCurveSeries[], days: number) {
  const aligned = alignByDate([...rows]);
  const start = days > 0 ? Math.max(0, aligned.dates.length - days) : 0;
  return {
    dates: aligned.dates.slice(start),
    rows: aligned.rows.map(row => ({
      ...row,
      dates: row.dates.slice(start),
      values: row.values.slice(start),
    })),
  };
}

export function selectTrafficWindow(source: TrafficSourceKey, days: number) {
  return selectTrafficWindowFromRows(TRAFFIC_SOURCES[source], days);
}

export function formatWindowPeakLabel(values: (number | null | undefined)[]): string {
  let max = 0;
  for (const n of values) {
    if (typeof n === 'number' && Number.isFinite(n) && n > max) max = n;
  }
  return max > 0 ? max.toLocaleString('en-US') : '—';
}

export function formatTrafficDateRange(dates: readonly string[]): string {
  if (dates.length === 0) return '暂无数据 · 区间峰值';
  const first = dates[0];
  const last = dates[dates.length - 1];
  const firstYear = first.slice(0, 4);
  const lastYear = last.slice(0, 4);
  if (first === last) {
    return `${firstYear} 年 ${first.slice(5)} · 区间峰值`;
  }
  if (firstYear === lastYear) {
    return `${firstYear} 年 ${first.slice(5)} 至 ${last.slice(5)} · 区间峰值`;
  }
  return `${first} 至 ${last} · 区间峰值`;
}

export function buildTrafficChartBaseOption(t: TrafficChartThemeTokens, motion: boolean): EChartsOption {
  return {
    animation: motion, animationDuration: 220, animationDurationUpdate: 150,
    grid: { left: 44, right: 20, top: 16, bottom: 28 },
    tooltip: {
      trigger: 'axis', order: 'valueDesc', confine: true,
      backgroundColor: t.bgCard, borderColor: t.borderSubtle, borderWidth: 1,
      axisPointer: { lineStyle: { color: t.borderSubtle, type: 'dashed' } },
      textStyle: { color: t.textPrimary, fontSize: 12 },
    },
    xAxis: {
      type: 'category', boundaryGap: false,
      axisLabel: { color: t.textMuted, fontSize: 11, hideOverlap: true },
      axisLine: { lineStyle: { color: t.borderSubtle } },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value', min: 0,
      axisLabel: { color: t.textMuted, fontSize: 11, fontFamily: t.fontMono, formatter: formatPeak },
      splitLine: { lineStyle: { color: t.borderSubtle, type: 'dashed' } },
    },
  };
}

export function buildTrafficChartDataOption(
  { hidden, rows, dates }: { hidden: string[]; rows: TrafficCurveSeries[]; dates: string[] },
): EChartsOption {
  const combined = rows.some(row => row.login) && rows.some(row => !row.login);
  const crossYear = new Set(dates.map(date => date.slice(0, 4))).size > 1;
  const axisDates = crossYear ? [...dates] : dates.map(date => date.slice(5));
  return {
    xAxis: { data: axisDates },
    series: rows.filter(({ id }) => !hidden.includes(id))
      .map(({ id, name, color, dates: rowDates, values, login }) => {
        const alreadyAligned =
          rowDates.length === dates.length &&
          values.length === dates.length &&
          rowDates.every((d, i) => d === dates[i]);
        let data: (number | null)[];
        if (alreadyAligned) {
          data = values.map(v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null));
        } else {
          const byDate = new Map<string, number | null>();
          for (let i = 0; i < rowDates.length; i++) {
            const date = rowDates[i];
            const v = values[i];
            const next = typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
            const prev = byDate.get(date) ?? null;
            byDate.set(date, prev === null ? next : next === null ? prev : Math.max(prev, next));
          }
          data = dates.map(date => byDate.get(date) ?? null);
        }
        return {
          id, name, color, data,
          type: 'line' as const, smooth: false, symbol: combined && login ? 'diamond' : 'circle', symbolSize: 5,
          showSymbol: true, connectNulls: false, lineStyle: { width: 2, type: combined && login ? 'dashed' as const : 'solid' as const },
        };
      }),
  };
}
