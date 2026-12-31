import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Server, MapPin, Clock, Radio, ExternalLink } from 'lucide-react';
import {
  AppSettings,
  AlsCacheState,
  AlsSourceMode,
  MapRotationEntry,
  ServerStatusEntry,
  ServerLatencyResult,
  bridge,
  isTauri,
} from '../lib/tauriBridge';
import { MAX_AUTO_RETRY_AFTER_SEC, normalizeIsoTimestamp } from '../lib/alsSharedClient';
import { ALS_ATTRIBUTION_TEXT, ALS_ATTRIBUTION_URL } from '../config/endpoints';
import { SlidingNumber, formatCountdown } from '../components/ui/SlidingNumber';
import { isBackgroundThrottled, subscribeThrottleState } from '../lib/gameModeRuntime';

interface MapServerPageProps {
  settings: AppSettings;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

const MODE_ACCENTS = [
  'linear-gradient(135deg, rgba(66,133,244,0.16), rgba(108,127,242,0.08))',
  'linear-gradient(135deg, rgba(155,114,203,0.18), rgba(66,133,244,0.08))',
  'linear-gradient(135deg, rgba(52,168,83,0.16), rgba(66,133,244,0.06))',
  'linear-gradient(135deg, rgba(251,188,4,0.16), rgba(234,67,53,0.06))',
];

const SOURCE_MODE_BADGE: Record<AlsSourceMode, string> = {
  'custom-proxy': '自定义代理',
  'personal-key': '实时 API',
  'shared-proxy': '共享代理',
  demo: '演示预览',
};

const monotonicMs = () =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();

export function MapServerPage({ settings, onToast }: MapServerPageProps) {
  const [maps, setMaps] = useState<MapRotationEntry[]>([]);
  const [servers, setServers] = useState<ServerStatusEntry[]>([]);
  const [isLive, setIsLive] = useState(false);
  const [sourceMode, setSourceMode] = useState<AlsSourceMode>('demo');
  const [cacheState, setCacheState] = useState<AlsCacheState>('unavailable');
  const [lastFetchedAt, setLastFetchedAt] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);

  const [error, setError] = useState('');
  const retries = useRef(new Map<string, number>());
  const nextRetry = useRef(0);
  const lastTick = useRef(monotonicMs());
  const requestId = useRef(0);

  const loadData = async (manual = false) => {
    const request = ++requestId.current;
    setLoading(true);
    try {
      const res = await bridge.getMapAndServers(settings);
      if (request !== requestId.current) return;
      setSourceMode(res.sourceMode);
      setCacheState(res.cacheState);
      setLastFetchedAt(normalizeIsoTimestamp(res.lastFetchedAt));
      setError(res.error ?? '');
      if (res.autoRetryPaused) {
        nextRetry.current = Number.POSITIVE_INFINITY;
      } else if (res.retryAfterSec && Number.isFinite(res.retryAfterSec) && res.retryAfterSec > 0) {
        if (res.retryAfterSec > MAX_AUTO_RETRY_AFTER_SEC) {
          nextRetry.current = Number.POSITIVE_INFINITY;
        } else {
          nextRetry.current = Math.max(nextRetry.current, monotonicMs() + res.retryAfterSec * 1000);
        }
      }
      if (res.error) {
        setIsLive(false);
        if (manual) onToast(res.error, 'warning');
        return;
      }
      nextRetry.current = 0;
      for (const map of res.maps) {
        if (map.remainingSeconds > 0) retries.current.delete(map.mode);
      }
      lastTick.current = monotonicMs();
      setMaps(res.maps);
      setServers(res.servers);
      setIsLive(res.live);
      if (manual) {
        const liveMsg =
          res.sourceMode === 'shared-proxy'
            ? '已从共享 ALS 只读代理刷新实时数据'
            : res.sourceMode === 'custom-proxy'
              ? '已从自定义代理刷新实时数据'
              : '已从 ALS 接口刷新实时数据';
        onToast(
          res.live
            ? liveMsg
            : '未配置 ALS Key 或代理，当前为演示预览（可在「设置」配置个人 Key 或代理）',
          res.live ? 'success' : 'info',
        );
      }
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  };

  useEffect(() => {
    retries.current.clear();
    nextRetry.current = 0;
    setMaps([]);
    setServers([]);
    setIsLive(false);
    void loadData(false);
  }, [settings.alsApiKey, settings.workerUrl, settings.sharedAlsProxyUrl]);

  useEffect(() => {
    if (!isLive || loading || monotonicMs() < nextRetry.current) return;
    const expired = maps.filter(m => m.remainingSeconds === 0 && (retries.current.get(m.mode) ?? 0) < 3);
    if (!expired.length) return;
    for (const { mode } of expired) {
      retries.current.set(mode, (retries.current.get(mode) ?? 0) + 1);
    }
    nextRetry.current = monotonicMs() + 30_000;
    void loadData();
  }, [maps, loading, isLive]);

  // Pause countdown in Game Mode / hidden tab, and catch up once on return.
  useEffect(() => {
    function tick() {
      if (isBackgroundThrottled()) return;
      const elapsed = Math.floor((monotonicMs() - lastTick.current) / 1000);
      if (elapsed <= 0) return;
      lastTick.current += elapsed * 1000;
      setMaps(prev => prev.some(m => m.remainingSeconds > 0) ? prev.map(m => ({
        ...m, remainingSeconds: Math.max(0, m.remainingSeconds - elapsed),
      })) : prev);
    }
    const timer = window.setInterval(tick, 1000);
    const unsub = subscribeThrottleState((throttled) => {
      if (!throttled) tick();
    });
    return () => {
      window.clearInterval(timer);
      unsub();
    };
  }, []);

  const badgeText = error
    ? (cacheState === 'expired' ? '缓存已过期' : '暂不可用')
    : isLive
      ? SOURCE_MODE_BADGE[sourceMode]
      : '演示预览';

  return (
    <div className="space-y-6">
      {error && (
        <p role="status" className="text-xs" style={{ color: 'var(--accent-text)' }}>
          {error}
          {cacheState === 'expired' && lastFetchedAt ? `（上次拉取：${lastFetchedAt}）` : ''}
        </p>
      )}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              地图轮换与服务器状态
            </h1>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
              style={{
                backgroundColor: isLive ? 'var(--success-soft)' : 'var(--accent-soft)',
                color: isLive ? 'var(--success)' : 'var(--text-primary)',
              }}
            >
              <Radio className="h-3 w-3" />
              {badgeText}
            </span>
          </div>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            <button
              type="button"
              onClick={() => bridge.openExternalUrl(ALS_ATTRIBUTION_URL)}
              className="inline-flex cursor-pointer items-center gap-1 hover:underline"
              style={{ color: 'var(--text-muted)' }}
            >
              {ALS_ATTRIBUTION_TEXT}
              <ExternalLink className="h-3 w-3 opacity-70" />
            </button>
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadData(true)}
          disabled={loading}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-card)' }}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          立即刷新
        </button>
      </div>

      {/* Map rotation cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {maps.map((entry, idx) => (
          <div
            key={entry.mode}
            className="gemini-surface gemini-surface-interactive overflow-hidden rounded-3xl p-5"
            style={{ backgroundImage: MODE_ACCENTS[idx % MODE_ACCENTS.length] }}
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--accent-text)' }}>
                <MapPin className="h-3.5 w-3.5" />
                {entry.mode}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}>
                <Clock className="h-3 w-3" />
                <SlidingNumber value={formatCountdown(entry.remainingSeconds)} className="font-mono font-semibold" />
              </span>
            </div>

            <div className="mb-3">
              <div className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                {entry.currentMap}
              </div>
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {entry.currentMapEn}
              </div>
            </div>

            <div
              className="flex items-center justify-between rounded-2xl px-3.5 py-2 text-xs"
              style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
            >
              <span>下一张地图</span>
              <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                {entry.nextMap}
              </span>
            </div>
          </div>
        ))}
      </div>

      <LatencyPanel servers={servers} />
    </div>
  );
}

const latencyColors = {
  good: 'text-emerald-500',
  fair: 'text-amber-500',
  poor: 'text-rose-500',
  timeout: 'text-[var(--text-muted)]',
};

const alsLabels = { UP: '正常', SLOW: '波动', DOWN: '故障' } as const;
const alsDots = { UP: 'bg-emerald-500', SLOW: 'bg-amber-500', DOWN: 'bg-rose-500' };

function worstAlsStatus(entries: ServerStatusEntry[]): ServerStatusEntry['status'] {
  if (entries.some(srv => srv.status === 'DOWN')) return 'DOWN';
  return entries.some(srv => srv.status === 'SLOW') ? 'SLOW' : 'UP';
}

function resolveAlsStatus(row: ServerLatencyResult, servers: ServerStatusEntry[]) {
  const matches = servers.filter(({ group, region }) => {
    switch (row.id) {
      case 'ea-stryder':
        return /跨平台|crossplay/i.test(group);
      case 'ea-accounts':
      case 'ea-signin':
      case 'ea-gateway':
        return /EA|Origin|登录/i.test(group);
      case 'tokyo':
      case 'seoul':
      case 'hongkong':
      case 'singapore':
      case 'sydney':
        return /asia/i.test(region);
      case 'oregon':
        return /us-west/i.test(region);
      case 'virginia':
        return /us-east|us-central/i.test(region);
      case 'frankfurt':
      case 'london':
        return /eu-west|eu-east/i.test(region);
      case 'saopaulo':
        return /southamerica|south america/i.test(region);
      default:
        return false;
    }
  });
  if (!matches.length) return null;
  const status = worstAlsStatus(matches);
  const detail = matches.map(srv => `${srv.group} · ${srv.region}: ${srv.status}`).join('\n');
  return { status, label: alsLabels[status], detail };
}

const LatencyPanel = memo(function LatencyPanel({ servers }: { servers: ServerStatusEntry[] }) {
  const [showAllAls, setShowAllAls] = useState(false);
  const alsGroups = new Map<string, ServerStatusEntry[]>();
  for (const srv of servers) {
    const entries = alsGroups.get(srv.group);
    if (entries) entries.push(srv);
    else alsGroups.set(srv.group, [srv]);
  }
  const [monitor, setMonitor] = useState(false);
  const [byRegion, setByRegion] = useState(false);
  const [probing, setProbing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [run, setRun] = useState<{
    rows: ServerLatencyResult[];
    previous: ServerLatencyResult[];
    time: string;
  }>({ rows: [], previous: [], time: '' });
  const busy = useRef(false);
  const requestId = useRef(0);

  const probe = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const id = ++requestId.current;
    setProbing(true);
    setFailed(false);
    try {
      const rows = await bridge.probeServerLatency();
      if (requestId.current !== id) return;
      if (!rows.length) {
        setFailed(true);
        return;
      }
      const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      setRun(last => ({ rows, previous: last.rows, time }));
    } catch {
      if (requestId.current === id) setFailed(true);
    } finally {
      if (requestId.current === id) {
        busy.current = false;
        setProbing(false);
      }
    }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(probe, 0);
    return () => {
      window.clearTimeout(initial);
      requestId.current++;
      busy.current = false;
    };
  }, [probe]);

  useEffect(() => {
    if (!monitor) return;
    const timer = window.setInterval(() => {
      if (!isBackgroundThrottled()) void probe();
    }, 5000);
    const unsub = subscribeThrottleState((throttled) => {
      if (!throttled) void probe();
    });
    return () => {
      window.clearInterval(timer);
      unsub();
    };
  }, [monitor, probe]);

  const eaRows = run.rows.filter(r => r.category === 'ea');
  const regionRows = run.rows.filter(r => r.category !== 'ea')
    .sort((a, b) => (a.avgMs ?? Infinity) - (b.avgMs ?? Infinity));
  const bestId = regionRows.find(row => row.avgMs != null)?.id;
  if (byRegion) regionRows.sort((a, b) => a.regionGroup.localeCompare(b.regionGroup));

  function renderCard(row: ServerLatencyResult, isBest: boolean) {
    const als = resolveAlsStatus(row, servers);
    const before = run.previous.find(item => item.id === row.id)?.avgMs;
    const delta = before != null && row.avgMs != null ? row.avgMs - before : 0;
    return (
      <div key={row.id} title={row.host}
        className="space-y-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <strong>{row.name}</strong>
          <div className="flex items-center gap-1.5 text-[11px]">
            <span className="glass-readable-label rounded-md bg-slate-400/10 px-1.5 py-0.5">{row.regionGroup}</span>
            {als && (
              <span title={als.detail} className="inline-flex items-center gap-1 whitespace-nowrap">
                <span className={`h-1.5 w-1.5 rounded-full ${alsDots[als.status]}`} />
                {als.label}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
          <span className={`text-xl font-semibold ${latencyColors[row.status]}`}>
            {row.avgMs === null ? '超时' : `${row.avgMs} ms`}
          </span>
          {Math.abs(delta) >= 5 && (
            <span title="与上次测速相比" className={`rounded-full px-2 py-0.5 text-[11px] ${delta < 0
              ? 'bg-emerald-500/10 text-emerald-500' : 'bg-rose-500/10 text-rose-500'}`}>
              {delta > 0 ? '+' : ''}{delta} ms
            </span>
          )}
          {isBest && <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-500">当前最优</span>}
        </div>
        <div className="flex flex-wrap justify-between gap-1 text-[11px] text-[var(--text-muted)]">
          <span>抖动 {row.jitterMs === null ? '—' : `±${row.jitterMs} ms`}</span>
          <span>丢包率 {row.lossPct}%</span>
        </div>
      </div>
    );
  }

  const native = run.rows.length ? run.rows[0].probeMethod === 'tcp' : isTauri();

  return (
    <section className="gemini-surface space-y-4 rounded-3xl p-5 text-xs text-[var(--text-primary)]">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Radio className="h-4 w-4 text-[var(--accent)]" />
          本地服务器延迟测速（真实网络探测）
        </h2>
        <span className="rounded-full bg-[var(--bg-card-subtle)] px-2 py-1 text-[11px]">
          {native ? '桌面原生 TCP 握手测速' : '浏览器 HTTP 实测'}
        </span>
        <span className="text-[var(--text-muted)]" aria-live="polite">
          {run.time && `上次测速 ${run.time}`}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <button type="button" disabled={probing} onClick={probe}
          className="flex items-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2 font-medium text-[var(--accent-fg)] disabled:opacity-70">
          <RefreshCw className={`h-3.5 w-3.5 ${probing ? 'animate-spin' : ''}`} />
          {probing ? '测速中…' : '立即测速'}
        </button>
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={monitor} onChange={e => setMonitor(e.target.checked)}
            className="accent-[var(--accent)]" />
          每 5 秒持续监测
        </label>
      </div>
      {servers.length > 0 && (
        <div className="space-y-2 rounded-2xl bg-[var(--bg-card-subtle)] p-3 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex items-center gap-1.5 font-medium">
              <Server className="h-3.5 w-3.5 text-[var(--accent)]" />
              ALS 全球服务状态
            </h3>
            {Array.from(alsGroups, ([group, entries]) => {
              const status = worstAlsStatus(entries);
              return (
                <span key={group} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-slate-400/10 px-2 py-1">
                  <span className={`h-1.5 w-1.5 rounded-full ${alsDots[status]}`} />
                  {group} {alsLabels[status]}
                </span>
              );
            })}
            <button type="button" aria-expanded={showAllAls} onClick={() => setShowAllAls(open => !open)}
              className="ml-auto text-[var(--text-muted)] hover:text-[var(--accent)]">
              {showAllAls ? '收起' : `展开详情 (${servers.length})`}
            </button>
          </div>
          {showAllAls && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {servers.map(srv => (
                <div key={`${srv.group}-${srv.region}`} className="rounded-xl border border-[var(--border-subtle)] p-2">
                  <div className="flex flex-wrap justify-between gap-1">
                    <strong>{srv.region}</strong>
                    <span className="font-mono">{srv.responseTimeMs > 0 ? `${srv.responseTimeMs}ms` : '--'}</span>
                  </div>
                  <span className="text-[var(--text-muted)]">{srv.group} · {srv.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {failed && <p role="alert" className="text-rose-500">本次测速失败，请重试。</p>}
      <div className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold">EA / Respawn 官方大厅与登录网关</h3>
          <p className="mt-1 text-[var(--text-muted)]">检测是否容易出现「进不去大厅 / 无限转圈」（海外认证节点正常参考 150–300 ms）</p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {eaRows.map(row => renderCard(row, false))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-sm font-semibold">全球对局区服延迟（AWS GameLift / 机房探测）</h3>
        <div className="flex rounded-full bg-[var(--bg-card-subtle)] p-1">
          {['按延迟排序', '按赛区排序'].map((label, index) => (
            <button key={label} type="button" aria-pressed={byRegion === (index === 1)}
              onClick={() => setByRegion(index === 1)}
              className="rounded-full px-3 py-1.5 aria-pressed:bg-[var(--accent)] aria-pressed:text-[var(--accent-fg)]">
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {regionRows.map(row => renderCard(row, row.id === bestId))}
      </div>
      <details className="space-y-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
        <summary className="cursor-pointer font-semibold text-[var(--text-primary)]">测速原理与加速器设置</summary>
        <p>Tauri 桌面版使用原生 TCP 连接耗时估算 <strong>TCP SYN-ACK RTT</strong>，与商业加速器的 TCP 直测原理相同，不计入 HTTP 请求和 TLS 握手耗时。</p>
        <p>浏览器预览通过 HTTP <code>fetch</code> 测速，包含浏览器处理开销，新建连接时还包含 TLS 握手，读数通常高于游戏内延迟。</p>
        <p>开启<strong>路由模式 / 虚拟网卡 (TUN) / 全局代理</strong>后，若加速器接管测速流量，持续监测会跟踪路由切换后的延迟变化。与上次测速相差至少 5 ms 时显示差值。</p>
        <p>若加速器为<strong>仅加速 <code>r5apex.exe</code> 的进程模式</strong>，不会接管本软件测速流量。如需对比加速效果，请切换路由模式，或以游戏内大厅延迟为准。</p>
        <p>AWS GameLift 未提供香港控制面域名，香港改测同区域（ap-east-1）的 DynamoDB 端点，无法保证与对局服务器位于同一可用区。区服结果仅供估算游戏延迟。丢包率按计时探测失败比例计算。</p>
      </details>
    </section>
  );
});
