import { useEffect, useRef } from 'react';
import * as echarts from '../lib/lineCharts';
import type { TrafficCurveSeries } from '../data/streamerTraffic';
import {
  buildTrafficChartBaseOption,
  buildTrafficChartDataOption,
  TRAFFIC_CHART_UPDATE_OPTIONS,
} from './trafficChartHelpers';

export default function TrafficChart({ hidden, rows, dates }: { hidden: string[]; rows: TrafficCurveSeries[]; dates: string[] }) {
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
      instance.setOption<echarts.EChartsOption>(buildTrafficChartBaseOption(t, motion));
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
    chart.current?.setOption<echarts.EChartsOption>(
      buildTrafficChartDataOption({ hidden, rows, dates }),
      { replaceMerge: [...TRAFFIC_CHART_UPDATE_OPTIONS.replaceMerge] },
    );
  }, [hidden, rows, dates]);

  return <div ref={container} className="w-full" style={{ height: Math.max(260, 54 + rows.length * 23) }} />;
}
