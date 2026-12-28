import { useEffect, useRef } from 'react';
import * as echarts from '../lib/lineCharts';
import { TRAFFIC_CURVE_DATES, type TrafficCurveSeries } from '../data/streamerTraffic';

function formatPeak(value: number) {
  if (value >= 10000) return `${Number((value / 10000).toFixed(1))}w`;
  return value >= 1000 ? `${value / 1000}k` : String(value);
}

export default function TrafficChart({ days, hidden, rows, end }: { days: number; hidden: string[]; rows: TrafficCurveSeries[]; end: number }) {
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const element = container.current!;
    const instance = echarts.init(element);
    chart.current = instance;

    let lastThemeSig = '';
    let lastMotion = echarts.chartMotion();

    function applyTheme(force = false) {
      const t = echarts.readChartTokens();
      const motion = echarts.chartMotion();
      const sig = `${t.bgCard}|${t.borderSubtle}|${t.textPrimary}|${t.textMuted}|${t.fontMono}`;
      if (!force && sig === lastThemeSig) {
        if (motion !== lastMotion) {
          lastMotion = motion;
          instance.setOption({ animation: motion });
        }
        return;
      }
      lastThemeSig = sig;
      lastMotion = motion;
      instance.setOption<echarts.EChartsOption>({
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
      });
    }

    applyTheme(true);
    const theme = new MutationObserver(() => applyTheme(false));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-accent'] });
    const unwatchSize = echarts.watchChartSize(element, () => instance.resize());
    const unwatchMotion = echarts.watchChartMotion((enabled) => {
      if (enabled === lastMotion) return;
      lastMotion = enabled;
      instance.setOption({ animation: enabled });
    });
    return () => {
      unwatchSize();
      unwatchMotion();
      theme.disconnect();
      instance.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    const combined = rows.some(row => row.login) && rows.some(row => !row.login);
    chart.current?.setOption<echarts.EChartsOption>({
      xAxis: { data: TRAFFIC_CURVE_DATES.slice(end - days, end) },
      series: rows.filter(({ id }) => !hidden.includes(id))
        .map(({ id, name, color, values, login }) => ({
          id, name, color, data: values.slice(end - days, end),
          type: 'line' as const, smooth: false, symbol: combined && login ? 'diamond' : 'circle', symbolSize: 5,
          showSymbol: true, connectNulls: false, lineStyle: { width: 2, type: combined && login ? 'dashed' as const : 'solid' as const },
        })),
    }, { replaceMerge: ['series'] });
  }, [days, hidden, rows, end]);

  return <div ref={container} className="w-full" style={{ height: Math.max(260, 54 + rows.length * 23) }} />;
}
