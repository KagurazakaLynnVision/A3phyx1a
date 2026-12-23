import { useEffect, useRef, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import { bridge, isTauri, type MatchRecord } from '../lib/tauriBridge';
import { encounters, parseSummary, type SummaryRecord } from '../lib/summary';

type Event = { ready?: boolean; hotkey?: boolean; ended?: boolean; error?: string; path?: string; lines?: string[]; manual?: boolean };
const stop = () => invoke('stop_summary').catch(() => {});
const field = 'rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-1.5';
const action = field + ' text-[var(--accent-text)] disabled:opacity-50 hover:bg-[var(--bg-hover)]';

export function SummaryMonitor({account, history, attach}: {
  account: string; history: MatchRecord[]; attach: (row: MatchRecord, file: File) => Promise<void>;
}) {
  const key = 'apex-summary:v1:' + account;
  const [records, setRecords] = useState<SummaryRecord[]>(() => {
    try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; }
  });
  const [active, setActive] = useState(false);
  const [automatic, setAutomatic] = useState(true);
  const [status, setStatus] = useState('');
  const [preview, setPreview] = useState<{path:string; url:string}>();
  const generation = useRef(0);
  const running = useRef(false);
  useEffect(() => () => {
    generation.current++;
    if (running.current) void stop();
  }, []);
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(records)); }
    catch { setStatus('本机存储已满，无法保存识别记录'); }
  }, [key, records]);

  async function toggle() {
    const id = ++generation.current;
    if (running.current) {
      await stop();
      running.current = false;
      setActive(false);
      setStatus('已停止');
      return;
    }
    running.current = true;
    setActive(true);
    setStatus('正在启动 Windows OCR…');
    const events = new Channel<Event>();
    events.onmessage = e => {
      if (generation.current !== id) return;
      if (e.ended) {
        running.current = false;
        setActive(false);
        setStatus(old => '识别已结束 · ' + old);
      } else if (e.error) setStatus(e.error);
      else if (e.ready) setStatus(e.hotkey ? '已启用 · F9 抓拍' : '自动识别中 · F9 已被占用');
      else if (e.path) {
        const rec = { ...parseSummary(e.lines ?? []), path:e.path, time:Date.now(), manual:!!e.manual, confirmed:false };
        setRecords(old => [rec, ...old].slice(0, 500));
        setStatus('已保存结算图，请检查编号和名次');
      }
    };
    try { await invoke('start_summary', {automatic, events}); }
    catch (err) { running.current = false; setActive(false); setStatus(String(err)); }
  }
  function update(r:SummaryRecord, patch:Partial<SummaryRecord>) {
    setRecords(old => old.map(v => v.path === r.path ? {...v, ...patch} : v));
  }
  const counts = encounters(records);
  return <section className="gemini-surface space-y-3 rounded-3xl p-4 text-xs">
    <div className="flex flex-wrap items-center gap-3">
      <strong className="text-sm">结算页识别</strong>
      <label className="flex items-center gap-2"><input type="checkbox" checked={automatic} disabled={active}
        onChange={e => setAutomatic(e.target.checked)}/>自动检测</label>
      <button className={action} disabled={!account || !isTauri() || !navigator.userAgent.includes('Windows')} onClick={toggle}>
        {active ? '停止识别' : automatic ? '开启识别与 F9' : '仅启用 F9'}
      </button>
      <span role="status">{status}</span>
    </div>
    <p className="leading-relaxed text-[var(--text-muted)]">Windows 桌面版 · {account || '请先选择账号'} · 保持战绩页打开，切换账号或离开页面即停止。仅在 Apex 前台读取游戏窗口区域（含叠加层），自动模式约每 2 秒检测一次。F9 直接保存当前画面。截图本机共保留最近 100 张，每个账号保留 500 条记录。</p>
    {records.length > 0 && <p className="text-[var(--text-muted)]">队友卡片下的长编号用于统计相遇次数。对局编号完整时，同一局的同一队友只计一次。对局编号被截断时请留空，并移除重复截图记录。</p>}
    {counts.length > 0 && <details><summary className="cursor-pointer">已核对的队友编号 · {counts.length} 个</summary>
      <div className="mt-2 flex flex-wrap gap-3">{counts.map(([id,n]) => <span key={id} className="font-mono">{id} × {n}</span>)}</div>
    </details>}
    {records.length > 0 && <div className="max-h-96 space-y-3 overflow-auto">
      {records.map(r => <article key={r.path} className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
        <div className="flex flex-wrap items-center gap-3">
          <span>{new Date(r.time).toLocaleString()} · {r.manual ? 'F9' : '自动'} · {r.confirmed ? '已核对' : '待核对'}</span>
          {r.stats.length > 0 && <span>击杀 / 助攻 / 击倒　{r.stats.join(' · ')}</span>}
          <button className={action} onClick={async () => {
            if (preview?.path === r.path) return setPreview(undefined);
            try { setPreview({path:r.path,url:await bridge.getMatchScreenshot(r.path)}); }
            catch (err) { setStatus(String(err)); }
          }}>{preview?.path === r.path ? '收起' : '核对截图'}</button>
          <button onClick={() => setRecords(old => old.filter(v => v.path !== r.path))}>移除记录（保留截图）</button>
        </div>
        {preview?.path === r.path && <div className="space-y-2">
          <img src={preview.url} alt="本机结算图" className="w-full rounded-xl"/>
          <select className={field} value="" onChange={async e => {
            const row = history.find(v => String(v.id) === e.target.value);
            if (!row || row.screenshotPath) return;
            const blob = await (await fetch(preview.url)).blob();
            await attach(row, new File([blob], 'summary.jpg', {type:blob.type}));
          }}><option value="">关联到无截图的对局…</option>{history.filter(v => !v.screenshotPath).map(v =>
            <option key={v.id} value={v.id}>{v.timestamp} · {v.rpAfter} RP</option>)}</select>
        </div>}
        <form className="flex flex-wrap items-center gap-2" onSubmit={e => {
          e.preventDefault();
          if (r.confirmed) return update(r,{confirmed:false});
          const ids = r.ids.filter(Boolean);
          if (new Set(ids).size !== ids.length) return setStatus('两个队友编号重复，请核对');
          update(r,{confirmed:true, ids});
        }}>
          <label>排名 <input className={field+' w-16'} type="number" min="1" max="20" readOnly={r.confirmed} value={r.rank} onChange={e => update(r,{rank:e.target.value})}/></label>
          <input aria-label="可选对局编号" placeholder="完整对局编号（可选）" className={field+' w-60 font-mono'}
            value={r.matchCode ?? ''} readOnly={r.confirmed} pattern="[a-fA-F0-9]{8}:[0-9]+:[0-9]+:[0-9]+"
            onChange={e=>update(r,{matchCode:e.target.value.trim()})}/>
          {[0,1].map(i => <input key={i} aria-label={'队友 ID '+(i+1)} placeholder={'队友 ID '+(i+1)} className={field+' w-48 font-mono'}
            readOnly={r.confirmed} pattern="[0-9]{15,22}" inputMode="numeric" value={r.ids[i] ?? ''} onChange={e => {
              const ids = [...r.ids]; ids[i] = e.target.value.trim(); update(r,{ids});
            }}/>)}
          <button className={action}>{r.confirmed ? '重新核对' : '确认并按编号归并'}</button>
        </form>
      </article>)}
    </div>}
  </section>;
}
