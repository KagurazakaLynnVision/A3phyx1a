import { useState, useEffect } from 'react';
import { ExternalLink } from 'lucide-react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { DEFAULT_GITHUB_REPO, DEFAULT_GITHUB_BRANCH } from '../config/endpoints';
import snapshot from '../data/apacScrims.json';

const chinaTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});

const INITIAL_VISIBLE_ROWS = 6;

export function ApacScrims() {
  const [team, select] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [{teams,results}, setData] = useState(snapshot);
  const [status,setStatus] = useState('正在检查更新');
  useEffect(() => {
    let active = true;
    const url = `https://raw.githubusercontent.com/${DEFAULT_GITHUB_REPO}/${DEFAULT_GITHUB_BRANCH}/src/data/apacScrims.json`;
    async function refresh() {
      const data: typeof snapshot = isTauri() ? await invoke('fetch_remote_json',{url})
        : await (await fetch(url,{cache:'no-store'})).json();
      if (!active) return;
      if (!data.teams.length || !data.teams.every(t=>typeof t.name==='string' && Number.isFinite(t.avg) && t.games>0)
        || data.results.length < snapshot.results.length || data.results[0].time < snapshot.results[0].time
        || !data.results.every(g=>/^https:\/\/eternalesports\.club\/lobbies\/\d+\/[a-f0-9]+$/.test(g.url)
          && Number.isSafeInteger(g.time) && typeof g.label==='string' && Number.isInteger(g.games)
          && g.scores.every(s=>data.teams.some(t=>t.name===s.name) && Number.isInteger(s.points) && Number.isInteger(s.rank))))
        throw new Error('Invalid EEC data');
      setData(data);
      setStatus('已核对远端数据');
    }
    refresh().catch(()=>{if(active) setStatus('使用内置数据');});
    return ()=>{active=false;};
  },[]);
  const rows = results.flatMap(g => g.scores.filter(s => !team || team === s.name).map(s => ({ ...g, ...s })));
  const visibleRows = expanded ? rows : rows.slice(0, INITIAL_VISIBLE_ROWS);
  return <section className="gemini-surface space-y-3 rounded-3xl p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-sm font-semibold">亚太南队伍 · Year 6 Champs 国际训练赛</h2>
      <a className="inline-flex items-center gap-1 text-xs text-[var(--accent-text)]" href="https://eternalesports.club/pro" target="_blank" rel="noreferrer">EEC Pro Hub <ExternalLink size={13}/></a>
    </div>
    <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
      {teams.map(t => <button key={t.name} aria-pressed={team === t.name} onClick={() => select(team === t.name ? '' : t.name)}
        className="rounded-xl border border-[var(--border-subtle)] p-3 text-left text-xs hover:bg-[var(--bg-hover)] aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--accent-soft)]">
        <strong>{t.name}</strong>
        <div className="mt-1 text-[var(--text-muted)]"><b className="text-base tabular-nums text-[var(--accent-text)]">{t.avg.toFixed(2)}</b> 分 / 组 · {t.games} 局</div>
      </button>)}
    </div>
    <details className="text-xs text-[var(--text-secondary)]">
      <summary className="cursor-pointer">{status} · {results.length} 组 · 统计说明</summary>
      <p className="reading-width mt-1">{chinaTime.format(results.at(-1)!.time*1000)} 至 {chinaTime.format(results[0].time*1000)}（北京时间）。均分和局数取自 EEC 赛季榜，排名与得分取自各场详情。</p>
    </details>
    <div className="flex items-center justify-between text-xs">
      <strong>{team || '全部队伍'} · {rows.length} 条</strong>
      <div className="flex items-center gap-3">
        {rows.length > INITIAL_VISIBLE_ROWS && (
          <button type="button" onClick={() => setExpanded(v => !v)} className="cursor-pointer text-[var(--accent-text)] hover:underline">
            {expanded ? '收起明细' : `展开全部 ${rows.length} 条`}
          </button>
        )}
        {team && <button type="button" onClick={() => select('')}>显示全部</button>}
      </div>
    </div>
    <div className={expanded ? 'max-h-64 overflow-auto' : 'overflow-x-auto'} role="region" aria-label="训练赛明细" tabIndex={0}>
      <table className="w-full whitespace-nowrap text-left text-xs tabular-nums">
        <thead className="sticky top-0 bg-[var(--bg-card)]"><tr>{['开赛时间','场次 ↗','队伍','全场排名','得分'].map(h => <th className="p-2 [&:nth-last-child(-n+2)]:text-right" key={h}>{h}</th>)}</tr></thead>
        <tbody>{visibleRows.map(r => <tr key={r.url+r.name} className="border-t border-[var(--border-subtle)]">
          <td className="p-2">{chinaTime.format(r.time*1000)}</td>
          <td className="px-2"><a className="inline-flex items-center py-2 text-[var(--text-primary)] hover:underline" target="_blank" rel="noreferrer" href={r.url}>{r.label} · {r.games} 局</a></td>
          <td className="p-2">{r.name}</td><td className="p-2 text-right">#{r.rank}</td><td className="p-2 text-right font-bold">{r.points}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}
