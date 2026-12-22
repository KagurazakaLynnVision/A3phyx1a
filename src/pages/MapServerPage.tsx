import { useEffect, useRef, useState } from 'react';
import { RefreshCw, Server, MapPin, Clock, Radio } from 'lucide-react';
import { AppSettings, MapRotationEntry, ServerStatusEntry, bridge } from '../lib/tauriBridge';
import { SlidingNumber, formatCountdown } from '../components/ui/SlidingNumber';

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

export function MapServerPage({ settings, onToast }: MapServerPageProps) {
  const [maps, setMaps] = useState<MapRotationEntry[]>([]);
  const [servers, setServers] = useState<ServerStatusEntry[]>([]);
  const [isLive, setIsLive] = useState(false);
  const [loading, setLoading] = useState(false);

  const [error, setError] = useState('');
  const retries = useRef(new Map<string, number>());
  const nextRetry = useRef(0);
  const requestId = useRef(0);

  const loadData = async (manual = false) => {
    const request = ++requestId.current;
    setLoading(true);
    try {
      const res = await bridge.getMapAndServers(settings);
      if (request !== requestId.current) return;
      setError(res.error ?? '');
      if (res.error) {
        if (manual) onToast(res.error, 'warning');
        return;
      }
      for (const map of res.maps) {
        if (map.remainingSeconds > 0) retries.current.delete(map.mode);
      }
      setMaps(res.maps);
      setServers(res.servers);
      setIsLive(res.live);
      if (manual) {
        onToast(res.live ? '已从 ALS 接口刷新实时数据' : '未配置 ALS Key/代理，当前展示演示数据', res.live ? 'success' : 'info');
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
  }, [settings.alsApiKey, settings.workerUrl]);

  useEffect(() => {
    if (!isLive || loading || Date.now() < nextRetry.current) return;
    const expired = maps.filter(m => m.remainingSeconds === 0 && (retries.current.get(m.mode) ?? 0) < 3);
    if (!expired.length) return;
    for (const { mode } of expired) {
      retries.current.set(mode, (retries.current.get(mode) ?? 0) + 1);
    }
    nextRetry.current = Date.now() + 30_000;
    void loadData();
  }, [maps, loading, isLive]);

  // Smooth local 1s countdown without hammering API
  useEffect(() => {
    const timer = window.setInterval(() => {
      setMaps((prev) =>
        prev.map((m) => ({
          ...m,
          remainingSeconds: Math.max(0, m.remainingSeconds - 1),
        }))
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="space-y-6">
      {error && <p role="status" className="text-xs" style={{ color: 'var(--accent-text)' }}>{error}</p>}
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
                color: isLive ? 'var(--success)' : 'var(--accent-text)',
              }}
            >
              <Radio className="h-3 w-3" />
              {error ? '刷新失败' : isLive ? '实时 API' : '演示预览'}
            </span>
          </div>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            数据源：apexlegendsstatus.com（本地每秒平滑倒计时，不重复消耗接口配额）。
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

      {/* Server status grid */}
      <div className="gemini-surface rounded-3xl p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            <Server className="h-4 w-4" style={{ color: 'var(--accent)' }} />
            Apex Legends Server Status
          </h2>
          <div className="flex items-center gap-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-emerald-500" /> 正常</span>
            <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-amber-500" /> 较慢</span>
            <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-rose-500" /> 异常</span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {servers.map((srv) => {
            const dotClass =
              srv.status === 'UP' ? 'bg-emerald-500' : srv.status === 'SLOW' ? 'bg-amber-500' : 'bg-rose-500';
            const statusText = srv.status === 'UP' ? '正常' : srv.status === 'SLOW' ? '波动' : '故障';
            return (
              <div
                key={`${srv.group}-${srv.region}`}
                className="flex flex-col justify-between rounded-2xl border p-3.5"
                style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {srv.region}
                  </span>
                  <span className="relative flex h-2.5 w-2.5 shrink-0">
                    {srv.status === 'UP' && (
                      <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-40 ${dotClass}`} />
                    )}
                    <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${dotClass}`} />
                  </span>
                </div>
                <div className="mt-2.5 flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  <span>{srv.group} · {statusText}</span>
                  <span className="font-mono">{srv.responseTimeMs > 0 ? `${srv.responseTimeMs}ms` : '--'}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
