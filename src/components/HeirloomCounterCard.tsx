import { useEffect, useState } from 'react';
import { Camera, ChevronDown, Gift, Plus, Radio, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { parsePackOpening, type PackRarity } from '../lib/packParser';
import { bridge } from '../lib/tauriBridge';

type PackSource = 'level' | 'battlePass' | 'event' | 'purchased';

interface HeirloomHit {
  date: string;
  packs: number;
}

interface PackLogEntry {
  id: string;
  timestamp: string;
  source: PackSource;
  rarity: PackRarity;
  items: string[];
  auto: boolean;
  screenshotPath?: string;
}

interface HeirloomState {
  count: number;
  breakdown: Record<PackSource, number>;
  hits: HeirloomHit[];
  logs: PackLogEntry[];
}

const SOURCE_OPTIONS: { id: PackSource; label: string }[] = [
  { id: 'level', label: '等级' },
  { id: 'battlePass', label: '通行证' },
  { id: 'event', label: '活动' },
  { id: 'purchased', label: '商店' },
];

const RARITY_META: Record<PackRarity, { label: string; color: string; bg: string }> = {
  common: { label: '白 · 普通', color: '#64748b', bg: 'rgba(100,116,139,0.14)' },
  rare: { label: '蓝 · 稀有', color: '#2563eb', bg: 'rgba(37,99,235,0.14)' },
  epic: { label: '紫 · 史诗', color: '#9333ea', bg: 'rgba(147,51,234,0.14)' },
  legendary: { label: '金 · 传说', color: '#d97706', bg: 'rgba(217,119,6,0.16)' },
  heirloom: { label: '红 · 传家宝', color: '#dc2626', bg: 'rgba(220,38,38,0.16)' },
};

const EMPTY_STATE: HeirloomState = {
  count: 0,
  breakdown: { level: 0, battlePass: 0, event: 0, purchased: 0 },
  hits: [],
  logs: [],
};

function formatTime(ms = Date.now()) {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function storageKey(account?: string) {
  return `apex-studio-heirloom-v1:${account || 'default'}`;
}

function loadState(account?: string): HeirloomState {
  try {
    const raw = localStorage.getItem(storageKey(account));
    if (!raw) return EMPTY_STATE;
    const parsed = JSON.parse(raw) as Partial<HeirloomState>;
    const count = Math.max(0, Math.min(500, Number(parsed.count) || 0));
    const b = parsed.breakdown ?? ({} as Partial<Record<PackSource, number>>);
    const hits = Array.isArray(parsed.hits)
      ? parsed.hits.filter(
          (h): h is HeirloomHit =>
            Boolean(h) && typeof h.date === 'string' && typeof h.packs === 'number'
        )
      : [];
    const logs = Array.isArray(parsed.logs)
      ? parsed.logs.filter(
          (l): l is PackLogEntry =>
            Boolean(l) && typeof l.id === 'string' && typeof l.timestamp === 'string'
        )
      : [];
    return {
      count,
      breakdown: {
        level: Math.max(0, Number(b.level) || 0),
        battlePass: Math.max(0, Number(b.battlePass) || 0),
        event: Math.max(0, Number(b.event) || 0),
        purchased: Math.max(0, Number(b.purchased) || 0),
      },
      hits,
      logs,
    };
  } catch {
    return EMPTY_STATE;
  }
}

export function HeirloomCounterCard({ account }: { account?: string }) {
  const [expanded, setExpanded] = useState(true);
  const [source, setSource] = useState<PackSource>('level');
  const [confirmReset, setConfirmReset] = useState(false);
  const [data, setData] = useState<HeirloomState>(() => loadState(account));
  const [manualRarity, setManualRarity] = useState<PackRarity>('rare');
  const [manualNote, setManualNote] = useState('');
  const [lastAutoNotice, setLastAutoNotice] = useState('');
  const [previewShot, setPreviewShot] = useState<{ id: string; url: string } | null>(null);

  useEffect(() => {
    setData(loadState(account));
    setConfirmReset(false);
  }, [account]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey(account), JSON.stringify(data));
    } catch {
      // Ignore storage quota errors
    }
  }, [account, data]);

  // Listen for zero-injection WinRT OCR pack detection events from SummaryMonitor
  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ lines: string[]; path?: string; manual?: boolean; time?: number }>).detail;
      if (!detail) return;
      const parsed = parsePackOpening(detail.lines ?? []);
      const ts = formatTime(detail.time ?? Date.now());
      const entry: PackLogEntry = {
        id: `auto-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: ts,
        source,
        rarity: parsed.rarity,
        items: parsed.items.length > 0 ? parsed.items : ['已检测到开箱结果'],
        auto: true,
        screenshotPath: detail.path,
      };
      setData((prev) => {
        const nextCount = Math.min(500, prev.count + 1);
        const actualDelta = nextCount - prev.count;
        return {
          ...prev,
          count: nextCount,
          breakdown: { ...prev.breakdown, [source]: prev.breakdown[source] + actualDelta },
          logs: [entry, ...prev.logs].slice(0, 120),
        };
      });
      setLastAutoNotice(
        parsed.rarity === 'heirloom'
          ? `🎉 ${ts} 自动检测到出红（传家宝碎片）！可点右侧「已出红 / 重置保底」清零。`
          : `已自动记入 1 箱（${RARITY_META[parsed.rarity].label} · ${ts}）`
      );
    };
    window.addEventListener('apex-pack-opened', handler);
    return () => window.removeEventListener('apex-pack-opened', handler);
  }, [source]);

  const remaining = Math.max(0, 500 - data.count);
  const pct = Math.min(100, Math.round((data.count / 500) * 1000) / 10);
  const breakdownSum =
    data.breakdown.level + data.breakdown.battlePass + data.breakdown.event + data.breakdown.purchased;
  const untrackedCount = Math.max(0, data.count - breakdownSum);
  const goldCount = data.logs.filter(l => l.rarity === 'legendary').length;
  const epicCount = data.logs.filter(l => l.rarity === 'epic').length;
  const redCount = data.logs.filter(l => l.rarity === 'heirloom').length;

  function adjust(delta: number) {
    setConfirmReset(false);
    setData((prev) => {
      const nextCount = Math.max(0, Math.min(500, prev.count + delta));
      const actualDelta = nextCount - prev.count;
      return {
        ...prev,
        count: nextCount,
        breakdown: {
          ...prev.breakdown,
          [source]: Math.max(0, prev.breakdown[source] + actualDelta),
        },
      };
    });
  }

  function addManualLog() {
    setConfirmReset(false);
    const items = manualNote
      .split(/[，,、/]+/)
      .map(s => s.trim())
      .filter(Boolean);
    const entry: PackLogEntry = {
      id: `man-${Date.now()}`,
      timestamp: formatTime(),
      source,
      rarity: manualRarity,
      items: items.length > 0 ? items : [RARITY_META[manualRarity].label],
      auto: false,
    };
    setData((prev) => {
      const nextCount = Math.min(500, prev.count + 1);
      const actualDelta = nextCount - prev.count;
      return {
        ...prev,
        count: nextCount,
        breakdown: { ...prev.breakdown, [source]: prev.breakdown[source] + actualDelta },
        logs: [entry, ...prev.logs].slice(0, 120),
      };
    });
    setManualNote('');
  }

  function deleteLog(id: string) {
    setData((prev) => ({
      ...prev,
      logs: prev.logs.filter(l => l.id !== id),
    }));
  }

  function setDirectCount(raw: number) {
    setConfirmReset(false);
    const clamped = Math.max(0, Math.min(500, Math.round(raw) || 0));
    setData((prev) => {
      // Keep sum(breakdown) <= count so totals never contradict source sub-counts
      let b = { ...prev.breakdown };
      let excess = b.level + b.battlePass + b.event + b.purchased - clamped;
      const order: PackSource[] = ['level', 'battlePass', 'event', 'purchased'];
      for (const k of order) {
        if (excess <= 0) break;
        const trim = Math.min(b[k], excess);
        b[k] -= trim;
        excess -= trim;
      }
      return { ...prev, count: clamped, breakdown: b };
    });
  }

  function handleResetHit() {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    setData((prev) => ({
      ...prev,
      count: 0,
      breakdown: { level: 0, battlePass: 0, event: 0, purchased: 0 },
      hits: prev.count > 0 ? [{ date: today, packs: prev.count }, ...prev.hits].slice(0, 12) : prev.hits,
    }));
    setConfirmReset(false);
  }

  return (
    <section className="gemini-surface rounded-3xl p-5 text-[var(--text-primary)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="flex flex-1 cursor-pointer items-center gap-2 text-left"
        >
          <Gift className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <h2 className="text-sm font-semibold">传家宝 500 箱保底计数器</h2>
          <span
            className="rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
          >
            已开 {data.count} / 500 · 还差 {remaining} 箱
          </span>
          <span className="hidden items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent-text)] sm:inline-flex">
            <Radio className="h-3 w-3" /> 支持大厅自动识别开箱
          </span>
          <ChevronDown
            className={`ml-auto h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform ${
              expanded ? 'rotate-180' : ''
            }`}
          />
        </button>
      </div>

      {expanded && (
        <div className="mt-4 space-y-3.5">
          {lastAutoNotice && (
            <div className="rounded-2xl bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-medium text-[var(--accent-text)]">
              {lastAutoNotice}
            </div>
          )}

          {/* Progress bar */}
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
              <span>
                来源：等级 {data.breakdown.level} · 通行证 {data.breakdown.battlePass} · 活动{' '}
                {data.breakdown.event} · 商店 {data.breakdown.purchased}
                {untrackedCount > 0 ? ` · 未分类 ${untrackedCount}` : ''}
              </span>
              <span className="font-mono font-semibold text-[var(--accent-text)]">{pct}%</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-card-subtle)]">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${pct}%`,
                  backgroundColor: data.count >= 400 ? 'var(--warning)' : 'var(--accent)',
                }}
              />
            </div>
          </div>

          {/* Quick count controls */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="flex rounded-2xl bg-[var(--bg-card-subtle)] p-1">
              {SOURCE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={source === opt.id}
                  onClick={() => setSource(opt.id)}
                  className="cursor-pointer rounded-xl px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent-text)]"
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {([-1, 1, 5, 10] as const).map((delta) => (
                <button
                  key={delta}
                  type="button"
                  onClick={() => adjust(delta)}
                  className="cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-2.5 py-1.5 font-mono text-xs font-semibold transition-colors hover:border-[var(--accent)] hover:text-[var(--accent-text)]"
                >
                  {delta > 0 ? `+${delta}` : delta}
                </button>
              ))}
              <input
                type="number"
                min={0}
                max={500}
                aria-label="已开箱数"
                value={data.count}
                onChange={(e) => setDirectCount(Number(e.target.value))}
                className="w-20 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-center font-mono text-xs font-semibold outline-none focus:border-[var(--accent)]"
              />
            </div>

            <button
              type="button"
              onClick={handleResetHit}
              onBlur={() => setConfirmReset(false)}
              className="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-medium transition-colors"
              style={{
                borderColor: confirmReset ? 'var(--warning)' : 'var(--border-subtle)',
                backgroundColor: confirmReset ? 'var(--warning-soft)' : 'var(--bg-card-subtle)',
                color: confirmReset ? 'var(--warning)' : 'var(--text-secondary)',
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {confirmReset ? '再次点击确认清零并记录出货' : '已出红 / 重置保底'}
            </button>
          </div>

          {/* Record drop result with timestamp */}
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/75 p-2.5 text-xs">
            <span className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)]">
              <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
              记一箱出货：
            </span>
            <div className="flex flex-wrap gap-1">
              {(['common', 'rare', 'epic', 'legendary', 'heirloom'] as PackRarity[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setManualRarity(r)}
                  className="cursor-pointer rounded-full px-2 py-0.5 text-[11px] font-medium transition-all"
                  style={{
                    backgroundColor: manualRarity === r ? RARITY_META[r].bg : 'transparent',
                    color: manualRarity === r ? RARITY_META[r].color : 'var(--text-muted)',
                    border: `1px solid ${manualRarity === r ? RARITY_META[r].color : 'var(--border-subtle)'}`,
                  }}
                >
                  {RARITY_META[r].label.split(' · ')[0]}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={manualNote}
              onChange={(e) => setManualNote(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') addManualLog(); }}
              placeholder="出货内容（可选，如：金色 R-99 皮肤、制造金属）"
              className="liquid-glass-input min-w-[200px] flex-1 rounded-xl px-2.5 py-1 text-xs outline-none"
            />
            <button
              type="button"
              onClick={addManualLog}
              className="liquid-glass-btn-primary inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> +1 并记时间
            </button>
          </div>

          {/* Pack Opening History Logs */}
          {data.logs.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                <span className="font-semibold text-[var(--text-secondary)]">
                  开箱出货记录（最近 {data.logs.length} 次）
                </span>
                <span className="font-mono">
                  出金 {goldCount} · 出紫 {epicCount} · 出红 {redCount}
                </span>
              </div>
              <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
                {data.logs.slice(0, 30).map((log) => {
                  const meta = RARITY_META[log.rarity];
                  const sourceLabel = SOURCE_OPTIONS.find(s => s.id === log.source)?.label ?? log.source;
                  return (
                    <div
                      key={log.id}
                      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-3 py-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                            style={{ backgroundColor: meta.bg, color: meta.color }}
                          >
                            {meta.label}
                          </span>
                          <span className="font-medium text-[var(--text-primary)]">
                            {log.items.join(' · ')}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-[10.5px] text-[var(--text-muted)]">
                          <span>{log.auto ? '自动识别' : sourceLabel}</span>
                          <span>{log.timestamp}</span>
                          {log.screenshotPath && (
                            <button
                              type="button"
                              onClick={async () => {
                                if (previewShot?.id === log.id) return setPreviewShot(null);
                                try {
                                  const url = await bridge.getMatchScreenshot(log.screenshotPath!);
                                  setPreviewShot({ id: log.id, url });
                                } catch { /* ignore */ }
                              }}
                              className="inline-flex cursor-pointer items-center gap-0.5 text-[var(--accent-text)] hover:underline"
                            >
                              <Camera className="h-3 w-3" /> 截图
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => deleteLog(log.id)}
                            className="cursor-pointer opacity-60 hover:opacity-100"
                            title="删除该条记录"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                      {previewShot?.id === log.id && (
                        <img src={previewShot.url} alt="开箱出货截图" className="mt-2 max-h-56 w-full rounded-xl object-contain bg-black" />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {data.hits.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <span>历史出红：</span>
              {data.hits.map((h, i) => (
                <span
                  key={`${h.date}-${i}`}
                  className="rounded-full bg-[var(--bg-card-subtle)] px-2.5 py-0.5 font-mono text-[var(--text-secondary)]"
                >
                  {h.date} ({h.packs} 箱)
                </span>
              ))}
            </div>
          )}

          <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
            自动原理（无需 OBS、零注入）：开启页面上方「自动识别」后，Windows 原生截屏 + WinRT OCR 会在大厅自动检测「打开下一个组合包 / 全部装备 / 传家宝碎片」等开箱结果页（带状态防重，不会连加），自动 +1 并记下出货内容、精确时间与截图；也可在开箱画面按 <code className="font-mono">F9</code> 手动抓拍。
          </p>
        </div>
      )}
    </section>
  );
}
