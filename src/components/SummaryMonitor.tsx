import { useEffect, useRef, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import { bridge, isTauri, type MatchRecord } from '../lib/tauriBridge';
import { encounters, matchCodePattern, parseSummary, recognizeCards, summarize, type Card, type TextBox, type SummaryRecord } from '../lib/summary';
import { appendPackToHeirloomStorage, isPackScreenLines } from '../lib/packParser';
import { applyCurrencySnapshot } from '../lib/currencySync';
import { AudioElimTriggerCard } from './AudioElimTriggerCard';

type Event = { boxes?:TextBox[]; retry?:TextBox[]; summary?:boolean; pack?:boolean; dead?:boolean; currency?:boolean; metals?:number; tokens?:number; coins?:number; exotics?:number|null; source?:'lobby'|'pack'; keyword?:string; ready?: boolean; hotkey?: boolean; ended?: boolean; error?: string; path?: string; lines?: string[]; manual?: boolean };
const stop = () => invoke('stop_summary');
const field = 'min-h-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-1.5';
const action = field + ' text-[var(--accent-text)] disabled:opacity-50 hover:bg-[var(--bg-hover)]';

const aliasKey = 'apex-studio-teammate-aliases-v1';
type Directory = Record<string, { label: string; primaryUid?: string }>;
const validUid = (id: unknown): id is string => typeof id === 'string' && /^\d{15,22}$/.test(id);

function loadDirectory(): Directory {
  try {
    const saved = JSON.parse(localStorage.getItem(aliasKey) || '{}');
    const directory: Directory = {};
    for (const [uid, entry] of Object.entries(saved)) {
      if (!validUid(uid) || !entry || typeof entry !== 'object' ||
          !('label' in entry) || typeof entry.label !== 'string') continue;
      const primaryUid = 'primaryUid' in entry ? entry.primaryUid : undefined;
      directory[uid] = { label: entry.label, primaryUid: validUid(primaryUid) ? primaryUid : undefined };
    }
    return directory;
  } catch { return {}; }
}

function TeammateDirectory({ records, directory, onSave }: {
  records: SummaryRecord[];
  directory: Directory;
  onSave: (next: Directory) => void;
}) {
  const [editing, setEditing] = useState('');
  const primary = (uid: string) => directory[uid]?.primaryUid ?? uid;
  const counts = new Map(encounters(records, primary));
  const groups = new Map([...counts.keys()].map(uid => [uid, [uid]]));
  for (const uid of Object.keys(directory)) {
    const root = primary(uid);
    if (!groups.has(root)) groups.set(root, [root]);
    if (uid !== root) groups.get(root)!.push(uid);
  }

  function save(next: Directory) {
    onSave(next);
    setEditing('');
  }

  function rename(uid: string, label: string) {
    const root = primary(uid);
    save({ ...directory, [root]: { label: label.trim() } });
  }

  function merge(root: string, target: string) {
    // Keep every secondary UID one hop from its primary, even after repeated merges.
    const next = { ...directory, [target]: { label: directory[target]?.label ?? '' } };
    for (const uid of groups.get(root) ?? []) {
      next[uid] = { label: directory[uid]?.label ?? '', primaryUid: target };
    }
    save(next);
  }

  return <details className="text-xs">
    <summary className="cursor-pointer text-sm">已核对的队友编号 · {counts.size} 人 / 固定队友管理</summary>
    <form className="my-2 flex flex-wrap items-center gap-2" onSubmit={e => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      rename(String(data.get('uid')), String(data.get('label')));
      e.currentTarget.reset();
    }}>
      <input className={field+' w-28'} name="label" aria-label="备注名" placeholder="备注名" required pattern=".*\S.*" maxLength={32}/>
      <input className={field+' w-48 font-mono'} name="uid" aria-label="固定队友编号" placeholder="15–22 位数字编号"
        required pattern="[0-9]{15,22}" inputMode="numeric"/>
      <button className={action}>添加 / 更新固定队友</button>
    </form>
    <div className="max-h-64 overflow-y-auto divide-y divide-[var(--border-subtle)]">
      {[...groups].map(([root, ids]) => <div key={root} className="flex flex-wrap items-center gap-2 py-2">
        <strong className="break-all text-[var(--accent-text)]">{directory[root]?.label || '未备注'}</strong>
        {ids.map(uid => <span key={uid} className="rounded-full bg-[var(--bg-card-subtle)] px-2 py-1 font-mono">
          UID {uid}
          {uid !== root && <button type="button" className="ml-2 text-[var(--accent-text)]" onClick={() =>
            save({ ...directory, [uid]: { label: directory[uid].label } })}>解绑</button>}
        </span>)}
        <span>相遇 {counts.get(root) ?? 0} 次</span>
        <button type="button" className="text-[var(--accent-text)]" onClick={() => setEditing(editing === root ? '' : root)}>
          {editing === root ? '取消' : '编辑 / 合并'}
        </button>
        {editing === root && <form className="flex w-full flex-wrap items-center gap-2" onSubmit={e => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const target = data.get('target');
          if (validUid(target)) merge(root, target);
          else rename(root, String(data.get('label')));
        }}>
          <input className={field+' w-28'} name="label" aria-label="编辑备注名" placeholder="备注名" maxLength={32} defaultValue={directory[root]?.label}/>
          {groups.size > 1 && <select className={field+' max-w-full'} name="target" aria-label="合并到已有队友">
            <option value="">合并到已有队友（可选）</option>
            {[...groups.keys()].filter(uid => uid !== root).map(uid =>
              <option key={uid} value={uid}>{directory[uid]?.label || '未备注'} · {uid}</option>)}
          </select>}
          <button className={action}>保存</button>
        </form>}
      </div>)}
    </div>
  </details>;
}

export function SummaryMonitor({account, history, attach}: {
  account: string; history: MatchRecord[]; attach: (row: MatchRecord, file: File) => Promise<void>;
}) {
  const key = 'apex-summary:v1:' + account;
  const [records, setRecords] = useState<SummaryRecord[]>(() => {
    try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; }
  });
  const [stopping,setStopping] = useState(false);
  const [removed,setRemoved] = useState<SummaryRecord>();
  const [reviewedOnly,setReviewedOnly] = useState(false);
  const [pendingOnly,setPendingOnly] = useState(false);
  const [limit,setLimit] = useState(10);
  const [slot,setSlot] = useState(() => {
    const n=localStorage.getItem(key+':slot');
    return n==='0' ? 0 : n==='2' ? 2 : 1;
  });
  const [active, setActive] = useState(false);
  const [automatic, setAutomatic] = useState(true);
  const [status, setStatus] = useState('');
  const [preview, setPreview] = useState<{path:string; url:string}>();
  const generation = useRef(0);
  const running = useRef(false);
  useEffect(() => () => {
    generation.current++;
    if (running.current) void stop().catch(() => {});
  }, []);
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(records)); }
    catch { setStatus('本机存储已满，无法保存识别记录'); }
  }, [key, records]);

  async function toggle() {
    if (running.current) {
      setStopping(true);
      try {
        await stop();
        generation.current++;
        running.current = false;
        setActive(false);
        setStatus('已停止');
      } catch (err) {
        setStatus('停止失败，请重试或退出软件。' + String(err));
      } finally { setStopping(false); }
      return;
    }
    const id = ++generation.current;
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
      else if (e.ready) setStatus(e.hotkey ? '低内存哨兵已启用（仅复用 960px 缩略缓冲 · 淘汰后自动高频抓结算页）· F9 可手动抓拍；停留本页期间持续监听' : '低内存哨兵识别中（淘汰后自动抓结算页）· F9 已被占用');
      else if (e.currency && typeof e.metals === 'number' && typeof e.tokens === 'number' && typeof e.coins === 'number') {
        applyCurrencySnapshot({
          metals: e.metals,
          tokens: e.tokens,
          coins: e.coins,
          exotics: e.exotics ?? null,
          source: e.source ?? 'lobby',
        }, account || undefined);
      }
      else if (e.dead && !e.path) {
        window.dispatchEvent(new CustomEvent('apex-player-dead', {
          detail: { summary: !!e.summary, keyword: e.keyword || '淘汰画面', time: Date.now() },
        }));
      }
      else if (e.path) {
        if (e.dead || e.summary) {
          window.dispatchEvent(new CustomEvent('apex-player-dead', {
            detail: { summary: !!e.summary, keyword: e.keyword || (e.summary ? '对局总结页' : '淘汰画面'), time: Date.now() },
          }));
        }
        const lines = e.lines ?? [];
        if (e.pack || (!e.summary && isPackScreenLines(lines))) {
          const time = Date.now();
          const { parsed } = appendPackToHeirloomStorage(account || undefined, {
            lines,
            path: e.path,
            manual: !!e.manual,
            time,
          });
          window.dispatchEvent(new CustomEvent('apex-pack-opened', {
            detail: { account: account || undefined, lines, path: e.path, manual: !!e.manual, time, rarity: parsed.rarity },
          }));
          setStatus(`已识别大厅开箱（${e.manual ? 'F9 抓拍' : '自动'}），已记入「神秘小工具 → 传家宝保底」。`);
          return;
        }
        const parsed = parseSummary(lines);
        const cards = recognizeCards(e.boxes ?? [], e.retry ?? []);
        if (cards.length === 3) parsed.stats=cards.map(c=>c.combat);
        const rec = { ...parsed, cards, slot, summary:!!e.summary, path:e.path, time:Date.now(), manual:!!e.manual, confirmed:false };
        setRecords(old => [rec, ...old].slice(0, 500));
        const mine=cards[slot];
        const note=[rec.rank ? `第 ${rec.rank} 名` : '', mine?.combat ? `${mine.combat.split('/')[0]} 击杀` : '',
          mine?.damage ? `${mine.damage} 伤害` : ''].filter(Boolean).join('，');
        setStatus(`已保存截图。${note || '数据待核对'}。可稍后核对。`);
      }
    };
    try { await invoke('start_summary', {automatic, deathOnly: false, events}); }
    catch (err) {
      running.current = false;
      setActive(false);
      const msg = String(err);
      setStatus(msg.includes('OCR_ALREADY_RUNNING') ? '后台 OCR 正由「神秘小工具 → 死后刷抖音」使用；如需启用 F9 截图请先暂停该开关。' : msg);
    }
  }
  function update(r:SummaryRecord, patch:Partial<SummaryRecord>) {
    setRecords(old => old.map(v => v.path === r.path ? {...v, ...patch} : v));
  }
  function editCard(r:SummaryRecord, patch:Partial<Card>) {
    const cards=Array.from({length:3}, (_,i) => r.cards?.[i] ?? {combat:'',damage:'',survival:''});
    const index=r.slot ?? 1;
    cards[index]={...cards[index],...patch};
    update(r,{cards, ...(r.cards?.length && r.stats.length===3 ? {stats:cards.map(c=>c.combat)} : {})});
  }
  const [directory, setDirectory] = useState(loadDirectory);
  function saveDirectory(next: Directory) {
    try {
      localStorage.setItem(aliasKey, JSON.stringify(next));
      setDirectory(next);
    } catch { setStatus('无法保存队友备注，请检查本机存储'); }
  }
  const totals=summarize(reviewedOnly ? records.filter(r=>r.confirmed) : records);
  const pending=records.filter(r=>!r.confirmed);
  const shown=pendingOnly ? pending : records;
  const avg=(n:number,d:number)=>d ? (n/d).toFixed(1) : '—';
  const slotOptions=<><option value={0}>左侧</option><option value={1}>中间</option><option value={2}>右侧</option></>;
  return <section className="gemini-surface space-y-3 rounded-3xl p-4 text-sm">
    <div className="flex flex-wrap items-center gap-3">
      <strong className="text-base">结算页识别</strong>
      <label className="flex items-center gap-2"><input type="checkbox" checked={automatic} disabled={active}
        onChange={e => setAutomatic(e.target.checked)}/>自动检测</label>
      <label>我的卡片 <select disabled={active} className={field} value={slot} onChange={e=>{
        setSlot(Number(e.target.value));localStorage.setItem(key+':slot',e.target.value);
      }}>{slotOptions}</select></label>
      <button className={action} disabled={stopping || !account || !isTauri() || !navigator.userAgent.includes('Windows')} onClick={toggle}>
        {stopping ? '正在停止…' : active ? '停止识别' : automatic ? '开启识别与 F9' : '仅启用 F9'}
      </button>
      {active && <strong className="text-[var(--accent-text)]">{automatic ? '自动检测已开启' : '手动抓拍模式'}</strong>}
      <span role="status" aria-live="polite" aria-atomic="true">{status}</span>
    </div>
    <p className="leading-relaxed text-[var(--text-muted)]">Windows 桌面版 · {account || '请先选择账号'} · 保持战绩页打开，切换账号或离开页面即停止。平时每 3.5 秒用复用的 960px 缩略缓冲做低内存哨兵检查，检测到淘汰后切到 2 秒高频窗口抓全分辨率结算图。F9 可直接保存当前画面；截图本机保留最近 100 张，每账号保留 500 条记录。</p>
    <AudioElimTriggerCard
      onTrigger={(score, source) => setStatus(`命中全队阵亡音效声纹（${source} · 相似度 ${score}%）！已发出定向结算检查信号`)}
    />
    {records.length > 0 && <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <strong>{reviewedOnly ? '已核对战绩' : '自动统计 · 含待核对数据'}</strong>
        <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={reviewedOnly}
          onChange={e=>setReviewedOnly(e.target.checked)}/>只统计已核对记录</label>
      </div>
      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {[
          ['记录局数',totals.games,'相同完整编号只算一次'],
          ['胜率',totals.ranked ? avg(totals.wins*100,totals.ranked)+'%' : '—',totals.ranked+' 局中获胜 '+totals.wins+' 局'],
          ['场均击杀',avg(totals.kills,totals.combatSamples),totals.combatSamples+' 局 · 共 '+totals.kills+' 击杀'],
          ['场均伤害',avg(totals.damage,totals.damageSamples),totals.damageSamples+' 局 · 共 '+totals.damage+' 伤害'],
        ].map(([label,value,note])=><div key={label} className="rounded-2xl bg-[var(--bg-card-subtle)] p-3">
          <dt>{label}</dt><dd className="my-1 text-2xl font-semibold tabular-nums">{value}</dd>
          <dd className="text-xs text-[var(--text-secondary)]">{note}</dd>
        </div>)}
      </dl>
      <p>按抓拍时所选卡片统计，缺失数值不计入均值。未识别为结算页的手动截图需要先核对。</p>
      <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={pendingOnly} onChange={e=>{setPendingOnly(e.target.checked);setLimit(10);}}/>只看待核对记录（{pending.length}）</label>
    </>}
    {removed && <div className="flex items-center gap-2" role="status">已移除一条记录，截图仍保留。
      <button className={action} onClick={()=>{
        setRecords(old=>[removed,...old].sort((a,b)=>b.time-a.time).slice(0,500));setRemoved(undefined);
      }}>撤销移除</button></div>}
    {records.length > 0 && <p className="text-[var(--text-muted)]">队友卡片下的长编号用于统计相遇次数。对局编号完整时，同一局的同一队友只计一次。对局编号被截断时请留空，并移除重复截图记录。</p>}
    <TeammateDirectory records={records} directory={directory} onSave={saveDirectory}/>
    {records.length > 0 && <div className="space-y-3">
      {shown.slice(0,limit).map(r => <article key={r.path} className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
        <div className="flex flex-wrap items-center gap-3">
          <span>{new Date(r.time).toLocaleString()} · {r.manual ? 'F9' : '自动'} · {r.confirmed ? '已核对' : '待核对'}</span>
          {r.stats.length > 0 && <span>击杀 / 助攻 / 击倒（识别到 {r.stats.length} 组）　{r.stats.join(' · ')}</span>}
          <button className={action} onClick={async () => {
            if (preview?.path === r.path) return setPreview(undefined);
            try { setPreview({path:r.path,url:await bridge.getMatchScreenshot(r.path)}); }
            catch (err) { setStatus(String(err)); }
          }}>{preview?.path === r.path ? '收起' : '核对截图'}</button>
          <button className={field} onClick={() => {setRemoved(r);setRecords(old => old.filter(v => v.path !== r.path));}}>移除记录</button>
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
          <fieldset className="flex w-full flex-wrap items-center gap-3">
            <legend className="mb-2 font-semibold">个人战绩</legend>
            <label>卡片 <select className={field} disabled={r.confirmed} value={r.slot ?? 1}
              onChange={e=>update(r,{slot:Number(e.target.value)})}>{slotOptions}</select></label>
            <label>击杀 / 助攻 / 击倒 <input className={field+' w-28'} readOnly={r.confirmed} placeholder="如 4/2/4"
              pattern="[0-9]{1,2}/[0-9]{1,2}/[0-9]{1,2}" value={r.cards?.[r.slot ?? 1]?.combat ?? ''}
              onChange={e=>editCard(r,{combat:e.target.value})}/></label>
            <label>伤害 <input className={field+' w-24'} readOnly={r.confirmed} inputMode="numeric" pattern="[0-9]{1,5}"
              value={r.cards?.[r.slot ?? 1]?.damage ?? ''} onChange={e=>editCard(r,{damage:e.target.value})}/></label>
            <label>存活 <input className={field+' w-24'} readOnly={r.confirmed} placeholder="分:秒" pattern="[0-9]{1,2}:[0-5][0-9]"
              value={r.cards?.[r.slot ?? 1]?.survival ?? ''} onChange={e=>editCard(r,{survival:e.target.value})}/></label>
          </fieldset>
          <label>排名 <input className={field+' w-16'} type="number" min="1" max="20" readOnly={r.confirmed} value={r.rank} onChange={e => update(r,{rank:e.target.value})}/></label>
          <input aria-label="可选对局编号" placeholder="完整对局编号（可选）" className={field+' w-60 font-mono'}
            value={r.matchCode ?? ''} readOnly={r.confirmed} pattern={matchCodePattern}
            onChange={e=>update(r,{matchCode:e.target.value.trim()})}/>
          {[0,1].map(i => {
            const uid = r.ids[i];
            const label = directory[directory[uid]?.primaryUid ?? uid]?.label;
            return <label key={i} className="flex flex-wrap items-center gap-2">
              <input aria-label={'队友 ID '+(i+1)} placeholder={'队友 ID '+(i+1)} className={field+' w-48 font-mono'}
                readOnly={r.confirmed} pattern="[0-9]{15,22}" inputMode="numeric" value={r.ids[i] ?? ''} onChange={e => {
                  const ids = [...r.ids]; ids[i] = e.target.value.trim(); update(r,{ids});
                }}/>
              {label && <span className="text-xs text-[var(--accent-text)]">{label}</span>}
            </label>;
          })}
          <button className={action}>{r.confirmed ? '重新核对' : '确认并按编号归并'}</button>
        </form>
      </article>)}
      {shown.length>limit && <button className={action} onClick={()=>setLimit(n=>n+10)}>查看更多（剩余 {shown.length-limit} 条）</button>}
    </div>}
  </section>;
}
