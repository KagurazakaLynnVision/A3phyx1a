import { ResultGrid } from './MetricVisuals';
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

    // Read CSS tokens after parent theme effects update the root element.
    const frame = requestAnimationFrame(() => {
      const isDark = resolvedTheme === 'dark';
      const t = echarts.readChartTokens();
      const lineColor = t.accent;

      chartInstance.current?.setOption({
        animation: echarts.chartMotion(), animationDuration: 220, animationDurationUpdate: 150,
        backgroundColor: 'transparent',
        grid: { top: 20, left: 52, right: 20, bottom: 28 },
        tooltip: {
          trigger: 'axis',
          confine: true,
          backgroundColor: t.bgCard,
          borderColor: t.borderSubtle,
          borderWidth: 1,
          axisPointer: { lineStyle: { color: t.borderSubtle, type: 'dashed' } },
          textStyle: { color: t.textPrimary, fontSize: 12 },
          formatter: (params: unknown) => {
            const arr = params as { dataIndex: number }[];
            const m = history[arr[0]?.dataIndex ?? 0];
            if (!m) return '';
            const sign = m.rpDelta >= 0 ? `+${m.rpDelta}` : `${m.rpDelta}`;
            const deltaColor = m.rpDelta >= 0 ? t.success : t.danger;
            return `<div style="line-height:1.6">
              <strong>${m.timestamp} · ${m.mapName}</strong><br/>
              传奇：${m.legend}<br/>
              分数：<strong style="font-variant-numeric:tabular-nums">${m.rpAfter}</strong> (<span style="color:${deltaColor};font-weight:600;font-variant-numeric:tabular-nums">${sign} RP</span>)<br/>
              击杀/伤害：<span style="font-variant-numeric:tabular-nums">${m.killsDelta ?? '--'} / ${m.damageDelta ?? '--'}</span>
            </div>`;
          },
        },
        xAxis: {
          type: 'category',
          boundaryGap: false,
          data: history.map((m) => m.timestamp.replace(/^\d{4}-/, '')),
          axisLabel: { color: t.textMuted, fontSize: 11, hideOverlap: true },
          axisLine: { lineStyle: { color: t.borderSubtle } },
          axisTick: { show: false },
        },
        yAxis: {
          type: 'value',
          scale: true,
          axisLabel: { color: t.textMuted, fontSize: 11, fontFamily: t.fontMono },
          splitLine: { lineStyle: { color: t.borderSubtle, type: 'dashed' } },
        },
        series: [
          {
            name: '排位 RP',
            type: 'line',
            smooth: 0.3,
            symbol: 'circle',
            showSymbol: history.length <= 24,
            symbolSize: 7,
            data: history.map((m) => m.rpAfter),
            lineStyle: { color: lineColor, width: 2.5 },
            itemStyle: {
              color: (p: { dataIndex: number }) => (history[p.dataIndex]?.rpDelta >= 0 ? t.success : t.danger),
              borderWidth: 2,
              borderColor: t.bgCanvas,
            },
            areaStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: echarts.color.modifyAlpha(lineColor, isDark ? 0.24 : 0.18) },
                { offset: 1, color: echarts.color.modifyAlpha(lineColor, 0.01) },
              ]),
            },
          },
        ],
      });
    });

    const unwatchSize = echarts.watchChartSize(chartRef.current, () => chartInstance.current?.resize());
    const unwatchMotion = echarts.watchChartMotion((enabled) => {
      chartInstance.current?.setOption({ animation: enabled });
    });
    return () => {
      cancelAnimationFrame(frame);
      unwatchSize();
      unwatchMotion();
    };
  }, [history, resolvedTheme, accent]);

  const deltas = history.filter(row => row.mapName !== '初始基准点').slice(-36).map(row => row.rpDelta);
  return (
    <div className="grid items-center gap-4 lg:grid-cols-[minmax(0,1fr)_180px]">
      <div ref={chartRef} className="h-64 w-full min-w-0" />
      {!!deltas.length && <div className="mx-auto w-full max-w-56">
        <p className="mb-2 text-center text-xs text-[var(--text-muted)]">最近 {deltas.length} 条记录</p>
        <ResultGrid deltas={deltas} />
      </div>}
    </div>
  );
}
