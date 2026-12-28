import { useEffect, useState } from 'react';
import { bridge, isTauri, type MatchRecord, type PlayerSnapshot } from '../lib/tauriBridge';
import {
  encounters,
  matchCodePattern,
  summarize,
  type CaptureSource,
  type Card,
  type SummaryRecord,
} from '../lib/summary';
import {
  getSummarySessionState,
  loadSummaryRecords,
  saveSummaryRecords,
  startSummarySession,
  stopSummarySession,
  subscribeSummarySession,
  type SummarySessionState,
} from '../lib/summarySession';
import { AudioElimTriggerCard } from './AudioElimTriggerCard';
import { MatchSuccessCard } from './MatchSuccessCard';

const field = 'min-h-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-1.5';
const action = field + ' text-[var(--accent-text)] disabled:opacity-50 hover:bg-[var(--bg-hover)]';

const aliasKey = 'apex-studio-teammate-aliases-v1';
type Directory = Record<string, { label: string; primaryUid?: string }>;
const validUid = (id: unknown): id is string => typeof id === 'string' && /^\d{15,22}$/.test(id);

function sourceLabel(src?: CaptureSource, manual?: boolean): string {
  if (manual || src === 'manual-f9') return 'F9 手动';
  if (src === 'audio-anchor') return '音效锚点';
  if (src === 'death-burst') return '阵亡高频窗';
  if (src === 'death-ocr') return '阵亡侦测';
  return '自动检测';
}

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

type RecordFilter = 'all' | 'summary' | 'death' | 'pending';

export function SummaryMonitor({account, player = null, history, attach}: {
  account: string; player?: PlayerSnapshot | null; history: MatchRecord[]; attach: (row: MatchRecord, file: File) => Promise<void>;
}) {
  const key = 'apex-summary:v1:' + account;
  const [records, setRecords] = useState<SummaryRecord[]>(() => loadSummaryRecords(account));
  const [session, setSession] = useState<SummarySessionState>(() => getSummarySessionState());
  const [removed, setRemoved] = useState<SummaryRecord>();
  const [reviewedOnly, setReviewedOnly] = useState(false);
  const [recordFilter, setRecordFilter] = useState<RecordFilter>('all');
  const [limit, setLimit] = useState(10);
  const [slot, setSlot] = useState(() => {
    const n = localStorage.getItem(key + ':slot');
    return n === '0' ? 0 : n === '2' ? 2 : 1;
  });
  const [automatic, setAutomatic] = useState(() => session.automatic);
  const [localStatus, setLocalStatus] = useState('');
  const [preview, setPreview] = useState<{ path: string; url: string }>();
  const [dismissedSuccessPath, setDismissedSuccessPath] = useState<string | null>(null);

  const active = session.active;
  const stopping = session.stopping;
  const status = localStatus || session.status;
  const setStatus = (msg: string) => setLocalStatus(msg);

  useEffect(() => subscribeSummarySession((next) => {
    setSession(next);
    setLocalStatus('');
  }), []);

  useEffect(() => {
    setRecords(loadSummaryRecords(account));
  }, [account]);

  useEffect(() => {
    const onUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ account?: string; records?: SummaryRecord[] }>).detail;
      if (!detail || detail.account !== account) return;
      setRecords(detail.records ?? loadSummaryRecords(account));
    };
    window.addEventListener('apex-summary-records-updated', onUpdated);
    return () => window.removeEventListener('apex-summary-records-updated', onUpdated);
  }, [account]);

  useEffect(() => {
    if (!saveSummaryRecords(account, records)) {
      setLocalStatus('本机存储已满，无法保存识别记录');
    }
  }, [account, records]);

  async function toggle() {
    if (session.active) {
      await stopSummarySession();
      return;
    }
    await startSummarySession({ account, slot, automatic });
  }
  function update(r:SummaryRecord, patch:Partial<SummaryRecord>) {
    setRecords(old => old.map(v => v.path === r.path ? {...v, ...patch} : v));
  }
  function editCard(r:SummaryRecord, patch:Partial<Card>) {
    const cards=Array.from({length:Math.max(3, r.cards?.length ?? 0)}, (_,i) => r.cards?.[i] ?? {combat:'',damage:'',survival:''});
    const index=r.slot ?? 1;
    cards[index]={...cards[index],...patch};
    update(r,{cards, ...(r.cards?.length && r.stats.length===cards.length ? {stats:cards.map(c=>c.combat)} : {})});
  }
  const [directory, setDirectory] = useState(loadDirectory);
  function saveDirectory(next: Directory) {
    try {
      localStorage.setItem(aliasKey, JSON.stringify(next));
      setDirectory(next);
      window.dispatchEvent(new CustomEvent('apex-teammate-aliases-updated'));
    } catch { setStatus('无法保存队友备注，请检查本机存储'); }
  }
  const summaryRecords = records.filter(r => r.captureKind !== 'death');
  const deathRecords = records.filter(r => r.captureKind === 'death');
  const pending = summaryRecords.filter(r => !r.confirmed);
  const totals = summarize(reviewedOnly ? summaryRecords.filter(r => r.confirmed) : summaryRecords);
  const shown =
    recordFilter === 'summary'
      ? summaryRecords
      : recordFilter === 'death'
        ? deathRecords
        : recordFilter === 'pending'
          ? pending
          : records;
  const latestSuccess = summaryRecords.find(r => r.summary && r.path !== dismissedSuccessPath) ?? null;
  const matchedMatch = latestSuccess
    ? history.find((m) => {
        const mt = Date.parse(m.timestamp.replace(' ', 'T'));
        return Number.isFinite(mt) && Math.abs(mt - latestSuccess.time) <= 20 * 60 * 1000;
      }) ?? null
    : null;
  const latestTeammateLabels = latestSuccess
    ? latestSuccess.ids
        .map((uid) => directory[directory[uid]?.primaryUid ?? uid]?.label)
        .filter((x): x is string => Boolean(x))
    : [];
  const avg=(n:number,d:number)=>d ? (n/d).toFixed(1) : '—';
  const slotOptions=<><option value={0}>左侧</option><option value={1}>中间</option><option value={2}>右侧</option></>;
  return <section className="gemini-surface space-y-3 rounded-3xl p-4 text-sm">
    {latestSuccess && (
      <MatchSuccessCard
        record={latestSuccess}
        player={player}
        matchedMatch={matchedMatch}
        teammateLabels={latestTeammateLabels}
        onDismiss={() => setDismissedSuccessPath(latestSuccess.path)}
        onPreview={async () => {
          try {
            setRecordFilter('all');
            setPreview({ path: latestSuccess.path, url: await bridge.getMatchScreenshot(latestSuccess.path) });
          } catch (err) {
            setStatus(String(err));
          }
        }}
      />
    )}
    <div className="flex flex-wrap items-center gap-3">
      <strong className="text-base">死后自动截图与结算识别</strong>
      <label className="flex items-center gap-2"><input type="checkbox" checked={automatic} disabled={active}
        onChange={e => setAutomatic(e.target.checked)}/>自动检测</label>
      <label>我的卡片 <select disabled={active} className={field} value={slot} onChange={e=>{
        setSlot(Number(e.target.value));localStorage.setItem(key+':slot',e.target.value);
      }}>{slotOptions}</select></label>
      <button className={action} disabled={stopping || !account || !isTauri() || !navigator.userAgent.includes('Windows')} onClick={toggle}>
        {stopping ? '正在停止…' : active ? '停止识别' : automatic ? '开启自动截图与 F9' : '仅启用 F9'}
      </button>
      {active && <strong className="text-[var(--accent-text)]">{automatic ? '自动双抓拍运行中' : '手动抓拍模式'}</strong>}
      <span role="status" aria-live="polite" aria-atomic="true">{status}</span>
    </div>
    <p className="leading-relaxed text-[var(--text-muted)]">Windows 桌面版 · {account || '请先选择账号'} · <strong>开启后切页持续运行</strong>。内置<strong>全语言通用几何引擎</strong>（兼容单/双/三排与中/英/日/韩/俄客户端），阵亡时自动保存<strong>「阵亡 / 击杀回放图」</strong>与<strong>「对局总结页」</strong>两张全分辨率原图（4K 超 4 MB 自适应降质防丢图），结算页自动稳帧优选并在 8 秒内同局择优替换残缺动画帧；同时开启「死后刷抖音」时会自动等结算截完再跳转。本机保留最近 100 张截图与每账号 500 条记录。</p>
    <AudioElimTriggerCard
      onTrigger={(score, source) => setStatus(`命中全队阵亡音效声纹（${source} · 相似度 ${score}%）！已锁定 90s 阵亡与结算双抓拍窗口`)}
    />
    {records.length > 0 && <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <strong>{reviewedOnly ? '已核对战绩' : '自动统计 · 含待核对结算'}</strong>
        <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={reviewedOnly}
          onChange={e=>setReviewedOnly(e.target.checked)}/>只统计已核对记录</label>
      </div>
      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {[
          ['记录局数',totals.games,'阵亡图不重复计局；同编号只算一次'],
          ['胜率',totals.ranked ? avg(totals.wins*100,totals.ranked)+'%' : '—',totals.ranked+' 局中获胜 '+totals.wins+' 局'],
          ['场均击杀',avg(totals.kills,totals.combatSamples),totals.combatSamples+' 局 · 共 '+totals.kills+' 击杀'],
          ['场均伤害',avg(totals.damage,totals.damageSamples),totals.damageSamples+' 局 · 共 '+totals.damage+' 伤害'],
        ].map(([label,value,note])=><div key={label} className="rounded-2xl bg-[var(--bg-card-subtle)] p-3">
          <dt>{label}</dt><dd className="metric-value my-1 text-2xl font-semibold tabular-nums">{value}</dd>
          <dd className="text-xs text-[var(--text-secondary)]">{note}</dd>
        </div>)}
      </dl>
      <p>按抓拍时所选卡片统计（单/双排自动回退有效卡片），缺失数值不计入均值。</p>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {([
          ['all', `全部 (${records.length})`],
          ['summary', `对局总结 (${summaryRecords.length})`],
          ['death', `阵亡 / 击杀回放 (${deathRecords.length})`],
          ['pending', `待核对结算 (${pending.length})`],
        ] as [RecordFilter, string][]).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => { setRecordFilter(id); setLimit(10); }}
            className="cursor-pointer rounded-full border px-3 py-1 font-medium transition-colors"
            style={{
              borderColor: recordFilter === id ? 'var(--accent)' : 'var(--border-subtle)',
              backgroundColor: recordFilter === id ? 'var(--accent-soft)' : 'var(--bg-card)',
              color: recordFilter === id ? 'var(--accent-text)' : 'var(--text-secondary)',
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </>}
    {removed && <div className="flex items-center gap-2" role="status">已移除一条记录，截图仍保留。
      <button className={action} onClick={()=>{
        setRecords(old=>[removed,...old].sort((a,b)=>b.time-a.time).slice(0,500));setRemoved(undefined);
      }}>撤销移除</button></div>}
    {summaryRecords.length > 0 && <p className="text-[var(--text-muted)]">队友卡片下的长编号用于统计相遇次数。对局编号完整时，同一局的同一队友只计一次。</p>}
    <TeammateDirectory records={summaryRecords} directory={directory} onSave={saveDirectory}/>
    {shown.length > 0 && <div className="space-y-3">
      {shown.slice(0,limit).map(r => {
        const isDeath = r.captureKind === 'death';
        const isWin = !isDeath && r.rank === '1';
        return <article key={r.path} className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
              style={{
                backgroundColor: isDeath
                  ? 'rgba(239,68,68,0.14)'
                  : isWin
                    ? 'rgba(251,191,36,0.2)'
                    : 'var(--success-soft)',
                color: isDeath ? '#ef4444' : isWin ? '#f59e0b' : 'var(--success)',
              }}
            >
              {isDeath ? '阵亡 / 击杀回放' : isWin ? '冠军 · 对局总结' : r.rank ? `第 ${r.rank} 名 · 对局总结` : r.manual ? 'F9 手动抓拍' : '对局总结'}
            </span>
            {r.mode && (
              <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                {r.mode}
              </span>
            )}
            <span className="rounded-full bg-[var(--bg-card-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
              {sourceLabel(r.captureSource, r.manual)}
            </span>
            {r.stabilized && (
              <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-text)]">
                稳帧优选
              </span>
            )}
            <span className="text-xs text-[var(--text-muted)]">
              {new Date(r.time).toLocaleString()} {!isDeath && `· ${r.confirmed ? '已核对' : '待核对'}`}
            </span>
            <button className={action} onClick={async () => {
              if (preview?.path === r.path) return setPreview(undefined);
              try { setPreview({path:r.path,url:await bridge.getMatchScreenshot(r.path)}); }
              catch (err) { setStatus(String(err)); }
            }}>{preview?.path === r.path ? '收起' : isDeath ? '查看阵亡图' : '核对截图'}</button>
            <button className={field} onClick={() => {setRemoved(r);setRecords(old => old.filter(v => v.path !== r.path));}}>移除记录</button>
          </div>

          {isDeath ? (
            <div className="rounded-2xl bg-[var(--bg-card-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]">
              <strong className="text-[var(--text-primary)]">{r.deathKeyword || '淘汰 / 击杀回放'}</strong>
              {r.deathSummary ? <span className="ml-2">{r.deathSummary}</span> : null}
            </div>
          ) : (
            r.cards && r.cards.length > 0 && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {r.cards.map((c, idx) => {
                  const isMine = idx === (r.slot ?? 1) || (r.cards!.length === 1 && idx === 0);
                  return (
                    <div
                      key={idx}
                      className="rounded-xl border px-3 py-2 text-xs"
                      style={{
                        borderColor: isMine ? 'var(--accent)' : 'var(--border-subtle)',
                        backgroundColor: isMine ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-semibold text-[var(--text-primary)]">
                          {c.name || `卡片 ${idx + 1}`}{isMine ? '（我）' : ''}
                        </span>
                        <span className="font-mono text-[11px] text-[var(--text-muted)]">{c.survival || '—'}</span>
                      </div>
                      <div className="mt-1 flex items-center justify-between font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                        <span>K/A/K {c.combat || '—'}</span>
                        <span>伤害 {c.damage ? Number(c.damage).toLocaleString() : '—'}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          )}

          {preview?.path === r.path && <div className="space-y-2">
            <img src={preview.url} alt={isDeath ? '阵亡与击杀回放截图' : '本机结算图'} className="w-full rounded-xl"/>
            {!isDeath && (
              <select className={field} value="" onChange={async e => {
                const row = history.find(v => String(v.id) === e.target.value);
                if (!row || row.screenshotPath) return;
                const blob = await (await fetch(preview.url)).blob();
                await attach(row, new File([blob], 'summary.jpg', {type:blob.type}));
              }}><option value="">关联到无截图的对局…</option>{history.filter(v => !v.screenshotPath).map(v =>
                <option key={v.id} value={v.id}>{v.timestamp} · {v.rpAfter} RP</option>)}</select>
            )}
          </div>}

          {!isDeath && (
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
          )}
        </article>;
      })}
      {shown.length>limit && <button className={action} onClick={()=>setLimit(n=>n+10)}>查看更多（剩余 {shown.length-limit} 条）</button>}
    </div>}
  </section>;
}
