import { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts';
import { ChevronDown, ExternalLink, TrendingUp } from 'lucide-react';
import { TRAFFIC_CURVE_DATES, TRAFFIC_CURVE_SERIES } from '../data/streamerTraffic';
import { bridge } from '../lib/tauriBridge';

const ranges = [[7, '近 7 天'], [14, '近 14 天'], [TRAFFIC_CURVE_DATES.length, '12 月']] as const;

function formatPeak(value: number) {
  if (value >= 10000) return `${Number((value / 10000).toFixed(1))}w`;
  return value >= 1000 ? `${value / 1000}k` : String(value);
}

function TrafficChart({ days, hidden }: { days: number; hidden: string[] }) {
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
    const resize = new ResizeObserver(() => instance.resize());
    resize.observe(element);
    return () => {
      resize.disconnect();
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

export function StreamerTrafficPanel({ onOpenProfile }: { onOpenProfile?: (playerId: string) => void }) {
  void onOpenProfile;
  const [expanded, setExpanded] = useState(true);
  const [days, setDays] = useState(14);
  const [hidden, setHidden] = useState<string[]>([]);

  function toggleCurve(id: string) {
    setHidden(ids => ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]);
  }

  return (
    <section className="gemini-surface rounded-3xl p-4 sm:p-5 text-[var(--text-primary)]">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold sm:text-base">
          <TrendingUp size={18} className="text-[var(--accent-text)]" />
          主播流量级曲线（每日峰值趋势）
        </h2>
        <div className="ml-auto flex items-center gap-2">
          <div className="flex rounded-full bg-[var(--bg-card-subtle)] p-0.5">
            {ranges.map(([count, label]) => (
              <button key={count} type="button" aria-pressed={days === count}
                onClick={() => setDays(count)}
                className="rounded-full px-2.5 py-1 text-xs text-[var(--text-secondary)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent-text)]">
                {label}
              </button>
            ))}
          </div>
          <button type="button" aria-expanded={expanded} aria-label={expanded ? '收起曲线' : '展开曲线'}
            onClick={() => setExpanded(!expanded)} className="p-1">
            <ChevronDown size={16} className={expanded ? 'rotate-180' : ''} />
          </button>
        </div>
      </header>
      {expanded && (
        <>
          <div className="mt-3 mb-1 flex flex-wrap gap-1.5">
            {TRAFFIC_CURVE_SERIES.map(({ id, name, color, values }) => (
              <button key={id} type="button" aria-pressed={!hidden.includes(id)}
                onClick={() => toggleCurve(id)}
                className="flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] px-2.5 py-1 text-xs transition-opacity aria-[pressed=false]:opacity-40">
                <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
                {name}
                <span className="tabular-nums text-[var(--text-secondary)]">
                  {values[values.length - 1].toLocaleString('en-US')}
                </span>
              </button>
            ))}
          </div>
          <TrafficChart days={days} hidden={hidden} />
          <footer className="mt-1 flex items-center gap-3 overflow-x-auto whitespace-nowrap text-[11px] text-[var(--text-muted)]">
            <button type="button" className="inline-flex items-center gap-1 hover:text-[var(--accent-text)]"
              onClick={() => void bridge.openExternalUrl('https://tieba.baidu.com/p/10674999322')}>
              贴吧「天才美少女卡莎吧」iispig《流量级 正式连载！》<ExternalLink size={12} />
            </button>
            0 = 当日未开播或未录得有效峰值
          </footer>
        </>
      )}
    </section>
  );
}
