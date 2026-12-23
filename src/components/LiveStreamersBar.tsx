import { useEffect, useState } from 'react';
import { Radio, RefreshCw, UserRound } from 'lucide-react';
import { FEATURED_LIVE_CHANNELS } from '../data/streamerTraffic';
import { bridge, type BiliLiveInfo } from '../lib/tauriBridge';

interface Props {
  liveMap: Record<string, BiliLiveInfo>;
  refreshingBili?: boolean;
  onRefreshBili?: () => void;
  onOpenProfile?: (playerId: string) => void;
}

const labels = { live: 'LIVE', replay: '轮播', offline: '未开播', unknown: '状态未知' };
type Status = keyof typeof labels;
const order = { live: 0, replay: 1, offline: 2, unknown: 3 };
type TwitchInfo = { status: Exclude<Status, 'replay'>; detail?: string };

async function checkTwitch(login: string, controller: AbortController): Promise<TwitchInfo> {
  const timer = window.setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch('https://decapi.me/twitch/uptime/' + login, {
      signal: controller.signal, cache: 'no-store',
    });
    if (!response.ok) return { status: 'unknown' };
    const text = (await response.text()).trim();
    if (/offline/i.test(text)) return { status: 'offline' };
    if (text && text.length < 64 && !/error|not found/i.test(text)) {
      return { status: 'live', detail: text };
    }
  } catch {
    // A timeout or blocked request tells us nothing about the channel.
  } finally {
    window.clearTimeout(timer);
  }
  return { status: 'unknown' };
}

export function LiveStreamersBar({ liveMap, refreshingBili, onRefreshBili, onOpenProfile }: Props) {
  const [onlyLive, setOnlyLive] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [twitch, setTwitch] = useState<Record<string, TwitchInfo>>({});
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let active = true;
    const controllers: AbortController[] = [];
    setChecking(true);
    const requests = FEATURED_LIVE_CHANNELS.map(async channel => {
      if (channel.platform !== 'Twitch') return;
      const controller = new AbortController();
      controllers.push(controller);
      const info = await checkTwitch(channel.twitchLogin, controller);
      if (active) setTwitch(prev => ({ ...prev, [channel.id]: info }));
    });
    void Promise.all(requests).then(() => {
      if (active) setChecking(false);
    });
    return () => {
      active = false;
      controllers.forEach(controller => controller.abort());
    };
  }, [refresh]);

  const cards = FEATURED_LIVE_CHANNELS.map(channel => {
    if (channel.platform === 'Twitch') {
      const info = twitch[channel.id];
      return { channel, status: info?.status ?? 'unknown', detail: info?.detail };
    }
    const info = liveMap[channel.bilibiliUid];
    const status: Status = info?.liveStatus === 1 ? 'live' : info?.liveStatus === 2 ? 'replay'
      : info?.liveStatus === 0 ? 'offline' : 'unknown';
    return { channel, status, detail: status === 'live' ? info.title : undefined };
  }).sort((a, b) => order[a.status] - order[b.status]);
  const live = cards.filter(card => card.status === 'live');
  const replayCount = cards.filter(card => card.status === 'replay').length;
  const busy = refreshingBili || checking;

  return (
    <section className="gemini-surface rounded-3xl p-5 text-[var(--text-primary)]">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 font-semibold">
          <Radio size={18} className="text-[var(--accent-text)]" />谁开播了 · 直播间直达栏
        </h2>
        <span className="text-xs text-[var(--text-secondary)]">{live.length} 人正在直播 · {replayCount} 人轮播中</span>
        <div className="ml-auto flex items-center gap-1 text-xs">
          {([true, false] as const).map(value => (
            <button key={String(value)} type="button" aria-pressed={onlyLive === value} onClick={() => setOnlyLive(value)}
              className="cursor-pointer rounded-xl px-3 py-2 text-[var(--text-secondary)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent-text)]">
              {value ? '仅看开播' : '显示全部'}
            </button>
          ))}
          <button type="button" disabled={busy} onClick={() => { setRefresh(n => n + 1); onRefreshBili?.(); }}
            className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] px-3 py-2 disabled:opacity-60">
            <RefreshCw size={13} className={busy ? 'animate-spin' : ''} />刷新状态
          </button>
        </div>
      </div>
      <div className="mt-4 flex gap-2 overflow-x-auto pb-2">
        {(onlyLive ? live : cards).map(({ channel, status, detail }) => {
          const color = status === 'live' ? 'var(--danger)' : status === 'replay' ? 'var(--warning)' : 'var(--text-muted)';
          return (
            <div key={channel.id} className="relative w-48 shrink-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] hover:border-[var(--accent)]">
              <button type="button" onClick={() => void bridge.openExternalUrl(channel.url)}
                className="flex h-full w-full flex-col items-stretch p-3 text-left" title={detail || channel.name}>
                <span className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                  <span className="flex items-center gap-1 rounded-full px-1.5 py-0.5 font-bold"
                    style={{ color, backgroundColor: status === 'live' ? 'color-mix(in srgb, var(--danger) 12%, transparent)' : undefined }}>
                    <span className={`h-2 w-2 rounded-full bg-current ${status === 'live' ? 'motion-safe:animate-pulse' : ''}`} />
                    {labels[status]}
                  </span>
                  {channel.platform}
                </span>
                <span className="mt-2 block truncate text-sm font-semibold">{channel.name}</span>
                {detail && <span className="mt-1 block truncate text-xs text-[var(--text-secondary)]">{detail}</span>}
              </button>
              {onOpenProfile && channel.playerId && (
                <button type="button" aria-label={channel.name + ' 选手资料'} onClick={() => onOpenProfile(channel.playerId)}
                  className="absolute right-1 top-1 rounded-lg p-2 text-[var(--text-muted)] hover:text-[var(--accent-text)]">
                  <UserRound size={14} />
                </button>
              )}
            </div>
          );
        })}
        {onlyLive && !live.length && (
          <p className="py-1 text-xs text-[var(--text-muted)]">
            {busy ? '正在检测开播状态…' : '当前暂无已关注主播开播（未开播默认隐藏，可点右上角「显示全部」查看）'}
          </p>
        )}
      </div>
      <p className="mt-1 text-[10.5px] text-[var(--text-muted)]">
        仅提供各平台外链直达，不内置转播或代理海外直播画面。
      </p>
    </section>
  );
}
