import { startTransition, useMemo, useRef, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { Drawer } from 'vaul';
import data from '../../presets/algs_directory.json?raw';
import { PlayerAvatar } from './PlayerAvatar';

type Entry = [event: number, region: string, teams: string[], points: number | null];
type Player = [id: string, names: string[], country: string, photo: string, entries: Entry[]];
type Event = { year: number; title: string; url: string };
const { players, events } = JSON.parse(data) as { players: Player[]; events: Event[] };
export const officialCount = players.filter(p => p[0]).length;
const categories = events.map(e => e.url.includes('/leaderboards') ? 'cc' : e.url.includes('championship-points') ? 'points' : 'event');
function buildIndex(unknown: boolean) {
  return players.filter(p => !p[0] === unknown).map(player => ({
    player, first: player[4][0], personal: [player[0], ...player[1], player[2]].join('\n').toLowerCase(),
    clubs: player[4].map(r => r[2].join('\n').toLowerCase()),
  }));
}
const indexes = new Map<boolean, ReturnType<typeof buildIndex>>();
function getIndex(unknown: boolean) {
  let list = indexes.get(unknown);
  if (!list) { list = buildIndex(unknown); indexes.set(unknown, list); }
  return list;
}
const regions: Record<string, string> = {
  'APAC-S': '亚太南', 'APAC-N': '亚太北', AMER: '美洲', EMEA: '欧洲、中东及非洲', NA: '北美', SA: '南美', CN: '中国', ALL: '未标注赛区',
};
const input = 'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-xs';
const limit = 30;
type Props = { query: string; setQuery: (s: string) => void; onWiki: (s: string) => void };

export function AlgsDirectory({ query, setQuery, onWiki }: Props) {
  const search = useRef<HTMLInputElement>(null);
  const [year, setYear] = useState('');
  const [region, setRegion] = useState('');
  const [group, setGroup] = useState('');
  const [unknown, setUnknown] = useState(false);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Player>();
  const rows = useMemo(() => {
    const text = query.trim().toLowerCase();
    const list = getIndex(unknown);
    if (!text && !year && !region && !group) return list;
    const result: { player: Player; first: Entry }[] = [];
    for (const row of list) {
      const personal = !text || row.personal.includes(text);
      const entries = row.player[4];
      for (let j = 0; j < entries.length; j++) {
        const entry = entries[j];
        if (year && events[entry[0]].year !== Number(year)) continue;
        if (region && entry[1] !== region) continue;
        if (group && categories[entry[0]] !== group) continue;
        if (!personal && !row.clubs[j].includes(text)) continue;
        result.push({ player: row.player, first: entry });
        break;
      }
    }
    return result;
  }, [query, year, region, group, unknown]);
  const last = Math.max(0, Math.ceil(rows.length / limit) - 1);
  const current = Math.min(page, last);
  function reset() { setPage(0); setSelected(undefined); }

  return (
    <section className="gemini-surface space-y-4 rounded-3xl p-5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <input type="search" className={input + ' min-w-48 flex-1'} placeholder="选手名、曾用名、官方 ID 或战队" ref={search} defaultValue={query}
          onChange={e => {
            const value = e.currentTarget.value;
            startTransition(() => { reset(); setQuery(value); });
          }} />
        <select aria-label="名单类别" value={String(unknown)} className={input} onChange={e => { reset(); setUnknown(e.target.value === 'true'); setYear(''); setGroup(''); }}>
          <option value="false">官方 ID · {officialCount.toLocaleString()}</option>
          <option value="true">待核对名称 · {(players.length - officialCount).toLocaleString()}</option>
        </select>
        {!unknown && <select aria-label="赛季" className={input} value={year} onChange={e => { reset(); setYear(e.target.value); }}>
          <option value="">全部赛季</option>{[6, 5, 4].map(y => <option key={y} value={y}>Year {y}</option>)}
        </select>}
        <select aria-label="赛区" className={input} value={region} onChange={e => { reset(); setRegion(e.target.value); }}>
          <option value="">全部赛区</option>{Object.entries(regions).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {!unknown && <select aria-label="赛事" value={group} className={input} onChange={e => { reset(); setGroup(e.target.value); }}>
          <option value="">全部来源</option><option value="event">赛事阵容</option><option value="points">冠军积分榜</option><option value="cc">挑战赛与预选赛</option>
        </select>}
      </div>
      <p className="leading-relaxed text-[var(--text-muted)]">
        {unknown ? 'Year 4 的部分公开记录缺少选手 ID。此处按名称原文分组，同名记录可能来自不同选手，不计入官方 ID 总数。'
          : '2026-12-23 快照 · Year 4–6 公开阵容、积分榜和挑战者巡回赛。按 ALGS ID 汇总，点击任一选手可从底部滑出完整履历抽屉。'}
        {' '}<a href="https://algs.ea.com/en/leaderboards?tab=players" target="_blank" rel="noreferrer" className="text-[var(--accent-text)]">查看官方榜单 ↗</a>
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <strong className="mr-auto">{rows.length.toLocaleString()} {unknown ? '个名称' : '个选手 ID'}</strong>
        <button className="cursor-pointer disabled:opacity-40" disabled={!current} onClick={() => { setPage(current - 1); setSelected(undefined); }}>上一页</button>
        <span>{current + 1} / {last + 1}</span>
        <button className="cursor-pointer disabled:opacity-40" disabled={current >= last} onClick={() => { setPage(current + 1); setSelected(undefined); }}>下一页</button>
      </div>
      {!rows.length && <p>未找到匹配记录。<button className="cursor-pointer text-[var(--accent-text)]" onClick={() => { reset(); if (search.current) search.current.value = ''; setQuery(''); setRegion(''); setGroup(''); setYear(''); }}>清除筛选</button></p>}
      {rows.slice(current * limit, (current + 1) * limit).map(({ player, first }) => {
        const [id, names, , photo, all] = player;
        const [index, r, teams] = first;
        return (
          <article key={id || '?' + names[0]} className="border-t border-[var(--border-subtle)] pt-3">
            <button type="button" className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-1 py-1 text-left transition-colors hover:bg-[var(--bg-hover)]" onClick={() => setSelected(player)}>
              <PlayerAvatar name={names[0]} avatarUrl={photo ? 'https://content.algstools.com/' + photo : undefined} size="md" />
              <span className="min-w-0 flex-1"><strong className="block truncate text-sm">{names[0]}</strong>
                <span className="text-[var(--text-muted)]">{regions[r] || r} · Y{events[index].year} {events[index].title}</span>
              </span>
              <span className="max-w-[30%] truncate text-[var(--text-secondary)]">{teams.join(' / ')}</span>
              <span className="shrink-0 font-medium text-[var(--accent-text)]">履历 · {all.length}</span>
            </button>
          </article>
        );
      })}

      {/* Gesture-dismissible bottom drawer (Vaul) */}
      <Drawer.Root open={Boolean(selected)} onOpenChange={(open) => { if (!open) setSelected(undefined); }}>
        <Drawer.Portal>
          <Drawer.Overlay data-glass-skip="" className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm" />
          <Drawer.Content
            className="liquid-glass fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[82vh] max-w-2xl flex-col rounded-t-[28px] border border-[var(--border-strong)] bg-[var(--bg-card)] text-xs text-[var(--text-primary)] shadow-2xl outline-none"
          >
            <div className="mx-auto mt-3 h-1.5 w-12 shrink-0 rounded-full bg-[var(--border-strong)]" />
            {selected && (() => {
              const [id, names, country, photo, all] = selected;
              return (
                <div className="overflow-y-auto p-5 pt-4">
                  <div className="flex items-start gap-3">
                    <PlayerAvatar name={names[0]} avatarUrl={photo ? 'https://content.algstools.com/' + photo : undefined} size="lg" />
                    <div className="min-w-0 flex-1">
                      <Drawer.Title className="text-lg font-semibold">{names[0]}</Drawer.Title>
                      <Drawer.Description className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-[var(--text-muted)]">
                        {id && <span className="break-all font-mono">ALGS ID · {id}</span>}
                        {country && <span>国家/地区 · {country}</span>}
                        <span>共 {all.length} 条赛事记录</span>
                      </Drawer.Description>
                      {names.length > 1 && (
                        <p className="mt-1 text-[11px] text-[var(--text-secondary)]">其他参赛名：{names.slice(1).join('、')}</p>
                      )}
                    </div>
                    <Drawer.Close asChild>
                      <button type="button" aria-label="关闭履历抽屉" className="cursor-pointer rounded-full p-2 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]">
                        <X className="h-4 w-4" />
                      </button>
                    </Drawer.Close>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => { setSelected(undefined); onWiki(names[0]); }}
                      className="cursor-pointer rounded-xl px-3.5 py-1.5 font-semibold transition-opacity hover:opacity-90"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      在百科搜索同名选手 →
                    </button>
                  </div>

                  <div className="mt-4 divide-y divide-[var(--border-subtle)] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-4">
                    {all.map(([i, reg, clubs, points]) => (
                      <div key={i + reg} className="flex flex-wrap items-center gap-2 py-2.5">
                        <a href={events[i].url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-[var(--accent-text)] hover:underline">
                          Y{events[i].year} · {events[i].title} <ExternalLink className="h-3 w-3" />
                        </a>
                        <span className="text-[var(--text-muted)]">{regions[reg] || reg}</span>
                        <span className="text-[var(--text-secondary)]">{clubs.join(' / ')}</span>
                        {points != null && <strong className="ml-auto font-mono tabular-nums">{points} 分</strong>}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
    </section>
  );
}
