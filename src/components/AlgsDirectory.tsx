import { startTransition, useMemo, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import data from '../../presets/algs_directory.json?raw';
import { PlayerAvatar } from './PlayerAvatar';

type Entry = [event: number, region: string, teams: string[], points: number | null];
type Player = [id: string, names: string[], country: string, photo: string, entries: Entry[]];
type Event = { year: number; title: string; url: string };
const { players, events } = JSON.parse(data) as {players: Player[]; events: Event[]};
export const officialCount = players.filter(p => p[0]).length;
// One lower-case index per data set. Search only the selected ID group.
const categories = events.map(e=>e.url.includes('/leaderboards') ? 'cc' : e.url.includes('championship-points') ? 'points' : 'event');
function buildIndex(unknown: boolean) {
  return players.filter(p => !p[0] === unknown).map(player => ({
    player, first: player[4][0], personal: [player[0],...player[1],player[2]].join('\n').toLowerCase(),
    clubs: player[4].map(r => r[2].join('\n').toLowerCase()),
  }));
}
const indexes = new Map<boolean, ReturnType<typeof buildIndex>>();
function getIndex(unknown:boolean) {
  let list = indexes.get(unknown);
  if (!list) { list = buildIndex(unknown); indexes.set(unknown, list); }
  return list;
}
const regions: Record<string,string> = {
  'APAC-S':'亚太南', 'APAC-N':'亚太北', AMER:'美洲', EMEA:'欧洲、中东及非洲', NA:'北美', SA:'南美', CN:'中国', ALL:'未标注赛区'
};
const input = 'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-xs';
const limit = 30;
type Props = {query:string; setQuery:(s:string)=>void; onWiki:(s:string)=>void};

export function AlgsDirectory({query,setQuery,onWiki}: Props) {
  const search = useRef<HTMLInputElement>(null);
  const [year, setYear] = useState('');
  const [region, setRegion] = useState('');
  const [group, setGroup] = useState('');
  const [unknown, setUnknown] = useState(false);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Player>();
  const rows = useMemo(() => {
    const text=query.trim().toLowerCase();
    const list=getIndex(unknown);
    if (!text && !year && !region && !group) return list;
    const result: {player:Player; first:Entry}[]=[];
    for (const row of list) {
      const personal=!text || row.personal.includes(text);
      const entries=row.player[4];
      for (let j=0;j<entries.length;j++) {
        const entry=entries[j];
        if (year && events[entry[0]].year!==Number(year)) continue;
        if (region && entry[1]!==region) continue;
        if (group && categories[entry[0]]!==group) continue;
        if (!personal && !row.clubs[j].includes(text)) continue;
        result.push({player:row.player,first:entry});
        break;
      }
    }
    return result;
  },[query,year,region,group,unknown]);
  const last=Math.max(0,Math.ceil(rows.length/limit)-1);
  const current=Math.min(page,last);
  function reset() { setPage(0); setSelected(undefined); }
  return <section className="gemini-surface space-y-4 rounded-3xl p-5 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <input type="search" className={input+' min-w-48 flex-1'} placeholder="选手名、曾用名、官方 ID 或战队" ref={search} defaultValue={query}
        onChange={e=>{
          const value=e.currentTarget.value;
          startTransition(()=>{reset();setQuery(value);});
        }}/>
      <select aria-label="名单类别" value={String(unknown)} className={input} onChange={e=>{reset();setUnknown(e.target.value==='true');setYear('');setGroup('');}}>
        <option value="false">官方 ID · {officialCount.toLocaleString()}</option>
        <option value="true">待核对名称 · {(players.length-officialCount).toLocaleString()}</option>
      </select>
      {!unknown && <select aria-label="赛季" className={input} value={year} onChange={e=>{reset();setYear(e.target.value);}}>
        <option value="">全部赛季</option>{[6,5,4].map(y=><option key={y} value={y}>Year {y}</option>)}
      </select>}
      <select aria-label="赛区" className={input} value={region} onChange={e=>{reset();setRegion(e.target.value);}}>
        <option value="">全部赛区</option>{Object.entries(regions).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select>
      {!unknown && <select aria-label="赛事" value={group} className={input} onChange={e=>{reset();setGroup(e.target.value);}}>
        <option value="">全部来源</option><option value="event">赛事阵容</option><option value="points">冠军积分榜</option><option value="cc">挑战赛与预选赛</option>
      </select>}
    </div>
    <p className="leading-relaxed text-[var(--text-muted)]">
      {unknown ? 'Year 4 的部分公开记录缺少选手 ID。此处按名称原文分组，同名记录可能来自不同选手，不计入官方 ID 总数。'
        : '2026-12-23 快照 · Year 4–6 公开阵容、积分榜和挑战者巡回赛。按 ALGS ID 汇总，战队与赛区仅代表对应赛事。'}
      {' '}<a href="https://algs.ea.com/en/leaderboards?tab=players" target="_blank" rel="noreferrer" className="text-[var(--accent-text)]">查看官方榜单 ↗</a>
    </p>
    <div className="flex flex-wrap items-center gap-3">
      <strong className="mr-auto">{rows.length.toLocaleString()} {unknown?'个名称':'个选手 ID'}</strong>
      <button className="disabled:opacity-40" disabled={!current} onClick={()=>{setPage(current-1);setSelected(undefined);}}>上一页</button>
      <span>{current+1} / {last+1}</span>
      <button className="disabled:opacity-40" disabled={current>=last} onClick={()=>{setPage(current+1);setSelected(undefined);}}>下一页</button>
    </div>
    {!rows.length && <p>未找到匹配记录。<button className="text-[var(--accent-text)]" onClick={()=>{reset();if(search.current) search.current.value='';setQuery('');setRegion('');setGroup('');setYear('');}}>清除筛选</button></p>}
    {rows.slice(current*limit,(current+1)*limit).map(({player,first})=>{
      const [id,names,country,photo,all]=player;
      const [index,r,teams]=first;
      const open=selected===player;
      return <article key={id||'?'+names[0]} className="border-t border-[var(--border-subtle)] pt-3">
        <button className="flex w-full items-center gap-3 text-left" aria-expanded={open} onClick={()=>setSelected(open?undefined:player)}>
          <PlayerAvatar name={names[0]} avatarUrl={photo?'https://content.algstools.com/'+photo:undefined} size="md"/>
          <span className="min-w-0 flex-1"><strong className="block truncate text-sm">{names[0]}</strong>
            <span className="text-[var(--text-muted)]">{regions[r] || r} · Y{events[index].year} {events[index].title}</span>
          </span>
          <span className="max-w-[30%] truncate">{teams.join(' / ')}</span>
          <span className="text-[var(--accent-text)]">{open?'收起':'履历 · '+all.length}</span>
        </button>
        {open && <div className="mt-3 space-y-2 rounded-xl bg-[var(--bg-card-subtle)] p-4">
          <div className="flex flex-wrap gap-3">
            {id && <span className="break-all font-mono">ALGS ID · {id}</span>}
            {country && <span>国家 / 地区 · {country}</span>}
            <button onClick={()=>onWiki(names[0])} className="ml-auto text-[var(--accent-text)]">在百科搜索同名选手 →</button>
          </div>
          {names.length>1 && <p>其他参赛名 · {names.slice(1).join('、')}</p>}
          {all.map(([i,reg,clubs,points])=><div key={i+reg} className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] py-2">
            <a href={events[i].url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[var(--accent-text)]">
              Y{events[i].year} · {events[i].title} <ExternalLink size={11}/>
            </a>
            <span>{regions[reg] || reg}</span><span>{clubs.join(' / ')}</span>
            {points != null && <strong className="ml-auto">{points} 分</strong>}
          </div>)}
        </div>}
      </article>;
    })}
  </section>;
}
