import { useEffect, useMemo, useRef, useState } from 'react';
import type { MatchRecord } from '../lib/tauriBridge';

function dateKey(date: Date) {
  return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')].join('-');
}

export function parseMatchDateKey(timestamp: string, referenceDate: Date = new Date()): string | null {
  const match = /^(?:(\d{4})-)?(\d{2})-(\d{2})(?:[ T](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(timestamp.trim());
  if (!match) return null;
  const [, explicitYear, mm, dd] = match;
  let year = explicitYear ? Number(explicitYear) : referenceDate.getFullYear();
  const month = Number(mm) - 1;
  const day = Number(dd);
  if (!explicitYear && (month > referenceDate.getMonth() ||
    (month === referenceDate.getMonth() && day > referenceDate.getDate()))) year--;

  const date = new Date(0);
  date.setFullYear(year, month, day);
  return date.getMonth() === month && date.getDate() === day ? dateKey(date) : null;
}

const weekdays = '日一二三四五六';
const palettes = {
  light: {
    green: ['#ebedf0', '#9be9a8', '#40c463', '#30a14e', '#216e39'],
    red: ['#ffb3ac', '#f85149', '#b62324'],
  },
  dark: {
    green: ['#161b22', '#0e4429', '#006d32', '#26a641', '#39d353'],
    red: ['#702328', '#b62324', '#ff7b72'],
  },
};

function emptyDay() {
  return { count: 0, rp: 0, kills: null as number | null, damage: null as number | null, shots: 0 };
}

function buildCalendar(history: MatchRecord[], weeks: number, today: string) {
  const end = new Date(today + 'T12:00:00');
  const totals = new Map<string, ReturnType<typeof emptyDay>>();
  for (const m of history) {
    const key = parseMatchDateKey(m.timestamp, end);
    if (!key || key > today) continue;
    const day = totals.get(key) ?? emptyDay();
    day.count++;
    day.rp += m.rpDelta;
    if (m.killsDelta != null) day.kills = (day.kills ?? 0) + m.killsDelta;
    if (m.damageDelta != null) day.damage = (day.damage ?? 0) + m.damageDelta;
    if (m.screenshotPath) day.shots++;
    totals.set(key, day);
  }

  let matches = 0, active = 0, streak = 0, longest = 0, best = 0;
  const cursor = new Date(end);
  cursor.setDate(end.getDate() - end.getDay() - (weeks - 1) * 7);
  const days = Array.from({ length: weeks * 7 }, () => {
    const key = dateKey(cursor);
    const day = totals.get(key) ?? emptyDay();
    matches += day.count;
    if (day.count) active++;
    streak = day.count ? streak + 1 : 0;
    longest = Math.max(streak, longest);
    best = Math.max(best, day.rp);
    const weekday = weekdays[cursor.getDay()];
    const label = [
      key, '周' + weekday, day.count + ' 场', (day.rp > 0 ? '+' : '') + day.rp + ' RP',
      day.kills != null && day.kills + ' 击杀', day.damage != null && day.damage + ' 伤害', day.shots + ' 张截图',
    ].filter(Boolean).join(' · ');
    const month = cursor.getDate() === 1 ? cursor.getMonth() + 1 : null;
    cursor.setDate(cursor.getDate() + 1);
    return { ...day, key, month, label };
  });
  return { days, matches, active, longest, best };
}

interface Props {
  history: MatchRecord[];
  resolvedTheme: 'light' | 'dark';
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
}

export default function MatchActivityHeatmap({ history, resolvedTheme, selectedDate, onSelectDate }: Props) {
  const [weeks, setWeeks] = useState(26);
  const [showRp, setShowRp] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const today = dateKey(new Date());
  const { days, matches, active, longest, best } = useMemo(
    () => buildCalendar(history, weeks, today), [history, weeks, today],
  );
  useEffect(() => {
    if (scroll.current) scroll.current.scrollLeft = scroll.current.scrollWidth;
  }, [weeks]);

  const { green, red } = palettes[resolvedTheme];
  function color(count: number, rp: number) {
    if (!showRp) return green[count >= 7 ? 4 : count >= 4 ? 3 : count >= 2 ? 2 : count];
    if (!count || !rp) return green[0];
    const level = Math.abs(rp) >= 300 ? 2 : Math.abs(rp) >= 100 ? 1 : 0;
    return rp > 0 ? green[level + 2] : red[level];
  }

  const stats = [
    ['统计期对局数', matches + ' 场'], ['活跃天数', active + ' 天'],
    ['最长连打', longest + ' 天'], ['单日最高上分', best ? '+' + best + ' RP' : '--'],
  ];
  const detail = days.find(day => day.key === (hover ?? selectedDate));
  const toggle = (selected: boolean) => 'rounded-full px-3 py-1.5 ' + (selected
    ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-card-subtle)]');
  const swatches = (colors: string[]) => colors.map(backgroundColor => (
    <span key={backgroundColor} className="h-3 w-3 rounded-sm" style={{ backgroundColor }} />
  ));

  return (
    <section className="gemini-surface min-w-0 rounded-3xl p-5 text-xs text-[var(--text-primary)]">
      <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
        <div>
          {['对局活跃度', '每日净 RP'].map((name, i) => (
            <button type="button" key={name} aria-pressed={showRp === Boolean(i)}
              className={toggle(showRp === Boolean(i))} onClick={() => setShowRp(Boolean(i))}>{name}</button>
          ))}
        </div>
        <div>
          {[12, 26, 52].map(n => (
            <button type="button" key={n} aria-pressed={weeks === n}
              className={toggle(weeks === n)} onClick={() => setWeeks(n)}>{n} 周</button>
          ))}
        </div>
      </div>
      <div className="my-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stats.map(([name, value]) => (
          <div key={name} className="rounded-xl bg-[var(--bg-card-subtle)] px-3 py-2">
            <div className="text-[var(--text-secondary)]">{name}</div>
            <strong className="text-sm tabular-nums">{value}</strong>
          </div>
        ))}
      </div>
      <div ref={scroll} className="overflow-x-auto text-[var(--text-muted)]">
        <div className="mx-auto grid w-max gap-1 p-1 pr-5"
          style={{ gridTemplateColumns: `18px repeat(${weeks}, 16px)`, gridTemplateRows: 'repeat(8, 16px)' }}>
          {[1, 3, 5].map(i => (
            <span key={i} style={{ gridColumn: 1, gridRow: i + 2 }}>{weekdays[i]}</span>
          ))}
          {days.map(({ key, month }, i) => month && key <= today && (
            <span key={key} className="whitespace-nowrap" style={{ gridColumn: Math.floor(i / 7) + 2, gridRow: 1 }}>
              {month}月
            </span>
          ))}
          {days.map(({ key, count, rp, label }, i) => (
            <button key={key} type="button" disabled={key > today} aria-label={label} aria-pressed={selectedDate === key}
              className={`rounded-[3px] ring-[var(--accent)] disabled:opacity-20 enabled:hover:ring-1 ${selectedDate === key ? 'ring-2' : ''}`}
              style={{ gridColumn: Math.floor(i / 7) + 2, gridRow: i % 7 + 2, backgroundColor: color(count, rp) }}
              onMouseEnter={() => setHover(key)} onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(key)} onBlur={() => setHover(null)}
              onClick={() => onSelectDate(selectedDate === key ? null : key)} />
          ))}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3 text-[var(--text-secondary)]">
        <span>{detail?.label ?? '悬停查看每日统计，点击日期筛选对局'}</span>
        <div className="ml-auto flex items-center gap-1">
          {showRp ? <>
            <span className="text-[var(--danger)]">掉分</span>{swatches([...red].reverse())}
            持平{swatches([green[0]])}{swatches(green.slice(2))}<span className="text-[var(--success)]">上分</span>
          </> : <>少{swatches(green)}多</>}
        </div>
      </div>
      {!history.length && <p className="mt-2 text-[var(--text-muted)]">本地暂无对局记录。</p>}
    </section>
  );
}
