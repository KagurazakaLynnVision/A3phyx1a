import { useEffect, useRef } from 'react';
import * as echarts from '../lib/lineCharts';
import type { MatchRecord } from '../lib/tauriBridge';

export default function RankingChart({history, resolvedTheme, accent}: {
  history: MatchRecord[]; resolvedTheme: 'light'|'dark'; accent?: string;
}) {
  const chartRef = useRef<HTMLDivElement>(null);
  const chartInstance = useRef<echarts.ECharts | null>(null);
  useEffect(() => {
    return () => {
      chartInstance.current?.dispose();
      chartInstance.current = null;
    };
  }, []);

  // Render ECharts RP trend chart
  useEffect(() => {
    if (!chartRef.current || history.length === 0) {
      chartInstance.current?.dispose();
      chartInstance.current = null;
      return;
    }
    if (!chartInstance.current) {
      chartInstance.current = echarts.init(chartRef.current);
    }

    // Read CSS after the parent theme effects update the root element.
    const frame = requestAnimationFrame(() => {
      const isDark = resolvedTheme === 'dark';
      const textColor = isDark ? '#c4c7c5' : '#444746';
      const splitLineColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.07)';
      const lineColor = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()
        || (isDark ? '#04ec90' : '#00b86b');

      chartInstance.current?.setOption({
        animation: echarts.chartMotion(), animationDuration: 220, animationDurationUpdate: 150,
        backgroundColor: 'transparent',
        grid: { top: 24, left: 52, right: 20, bottom: 32 },
        tooltip: {
          trigger: 'axis',
          backgroundColor: isDark ? '#28292a' : '#ffffff',
          borderColor: isDark ? '#3f4247' : '#e3e8ee',
          textStyle: { color: isDark ? '#e3e3e3' : '#1f1f1f', fontSize: 12 },
          formatter: (params: unknown) => {
            const arr = params as { dataIndex: number }[];
            const m = history[arr[0]?.dataIndex ?? 0];
            if (!m) return '';
            const sign = m.rpDelta >= 0 ? `+${m.rpDelta}` : `${m.rpDelta}`;
            const color = m.rpDelta >= 0 ? '#34a853' : '#ea4335';
            return `<div style="line-height:1.6">
              <strong>${m.timestamp} · ${m.mapName}</strong><br/>
              传奇：${m.legend}<br/>
              分数：<strong>${m.rpAfter}</strong> (<span style="color:${color};font-weight:600">${sign} RP</span>)<br/>
              击杀/伤害：${m.killsDelta ?? '--'} / ${m.damageDelta ?? '--'}
            </div>`;
          },
        },
        xAxis: {
          type: 'category',
          data: history.map((m) => m.timestamp.replace(/^\d{4}-/, '')),
          axisLabel: { color: textColor, fontSize: 11 },
          axisLine: { lineStyle: { color: splitLineColor } },
        },
        yAxis: {
          type: 'value',
          scale: true,
          axisLabel: { color: textColor, fontSize: 11 },
          splitLine: { lineStyle: { color: splitLineColor, type: 'dashed' } },
        },
        series: [
          {
            name: '排位 RP',
            type: 'line',
            smooth: 0.35,
            symbol: 'circle',
            symbolSize: 8,
            data: history.map((m) => m.rpAfter),
            lineStyle: { color: lineColor, width: 3 },
            itemStyle: {
              color: (p: { dataIndex: number }) => (history[p.dataIndex]?.rpDelta >= 0 ? '#34a853' : '#ea4335'),
              borderWidth: 2,
              borderColor: isDark ? '#1e1f20' : '#ffffff',
            },
            areaStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: echarts.color.modifyAlpha(lineColor, isDark ? 0.28 : 0.22) },
                { offset: 1, color: echarts.color.modifyAlpha(lineColor, 0.01) },
              ]),
            },
          },
        ],
      });
    });

    const unwatch = echarts.watchChartSize(chartRef.current, () => chartInstance.current?.resize());
    return () => {
      cancelAnimationFrame(frame);
      unwatch();
    };
  }, [history, resolvedTheme, accent]);

  return <div ref={chartRef} className="h-64 w-full" />;
}
