import { useEffect, useRef } from 'react';
import * as echarts from '../lib/lineCharts';
import { TRAFFIC_CURVE_DATES, TRAFFIC_CURVE_SERIES } from '../data/streamerTraffic';

function formatPeak(value: number) {
  if (value >= 10000) return `${Number((value / 10000).toFixed(1))}w`;
  return value >= 1000 ? `${value / 1000}k` : String(value);
}

export default function TrafficChart({ days, hidden }: { days: number; hidden: string[] }) {
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const element = container.current!;
    const instance = echarts.init(element);
    chart.current = instance;

    function applyTheme() {
      const styles = getComputedStyle(document.documentElement);
      const color = (key: string) => styles.getPropertyValue(key).trim();
      const muted = color('--text-muted');
      const border = color('--border-subtle');
      instance.setOption<echarts.EChartsOption>({
        animation: echarts.chartMotion(), animationDuration: 220, animationDurationUpdate: 150,
        grid: { left: 40, right: 20, top: 16, bottom: 28 },
        tooltip: {
          trigger: 'axis', order: 'valueDesc', confine: true,
          backgroundColor: color('--bg-card'), borderColor: border,
          textStyle: { color: color('--text-primary'), fontSize: 12 },
        },
        xAxis: {
          type: 'category', boundaryGap: false,
          axisLabel: { color: muted, fontSize: 11, hideOverlap: true },
          axisLine: { lineStyle: { color: border } },
          axisTick: { show: false },
        },
        yAxis: {
          type: 'value', min: 0,
          axisLabel: { color: muted, fontSize: 11, formatter: formatPeak },
          splitLine: { lineStyle: { color: border, type: 'dashed' } },
        },
      });
    }

    applyTheme();
    const theme = new MutationObserver(applyTheme);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
    const unwatch = echarts.watchChartSize(element, () => instance.resize());
    return () => {
      unwatch();
      theme.disconnect();
      instance.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    chart.current?.setOption<echarts.EChartsOption>({
      xAxis: { data: TRAFFIC_CURVE_DATES.slice(-days) },
      series: TRAFFIC_CURVE_SERIES.filter(({ id }) => !hidden.includes(id))
        .map(({ id, name, color, values }) => ({
          id, name, color, data: values.slice(-days),
          type: 'line' as const, smooth: 0.25, symbol: 'circle', symbolSize: 5,
          showSymbol: false, lineStyle: { width: 2 },
        })),
    }, { replaceMerge: ['series'] });
  }, [days, hidden]);

  return <div ref={container} className="h-[260px] w-full" />;
}
