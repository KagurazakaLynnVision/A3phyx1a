import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, Radio, RefreshCw, UserRound } from 'lucide-react';
import { FEATURED_LIVE_CHANNELS } from '../data/streamerTraffic';
import { getBuiltinAvatarUrl } from '../data/playerPresets';
import { bridge, type BiliLiveInfo } from '../lib/tauriBridge';
import { MOTION_SPRINGS } from '../lib/motion';
import { SlidingNumber } from './ui/SlidingNumber';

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

function StackedAvatar({
  name,
  playerId,
  index,
  fanned,
}: {
  name: string;
  playerId?: string;
  index: number;
  fanned: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const avatar = playerId ? getBuiltinAvatarUrl(playerId) : undefined;
  const shift = fanned ? index * 4 : -index * 8;
  return (
    <motion.span
      animate={{ x: shift, scale: fanned ? 1.04 : 1 }}
      transition={MOTION_SPRINGS.slide}
      style={{ zIndex: 20 - index }}
      className="relative flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-[var(--bg-card)] bg-[var(--bg-card-subtle)] text-[11px] font-semibold text-[var(--text-secondary)] shadow-sm"
      title={name}
    >
      {avatar && !failed ? (
        <img
          src={import.meta.env.BASE_URL + avatar}
          alt={name}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover object-top"
        />
      ) : (
        name.slice(0, 1).toUpperCase()
      )}
    </motion.span>
  );
}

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
  const [showOffline, setShowOffline] = useState(false);
  const [stackHovered, setStackHovered] = useState(false);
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
  const others = cards.filter(card => card.status !== 'live');
  const replayCount = cards.filter(card => card.status === 'replay').length;
  const busy = refreshingBili || checking;
  const previewAvatars = others.slice(0, 7);
  const overflowCount = Math.max(0, others.length - previewAvatars.length);
  const visibleCards = showOffline ? cards : live;

  return (
    <section className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 text-[var(--text-primary)]">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 font-semibold">
          <Radio size={18} className="text-[var(--accent-text)]" />谁开播了 · 直播间直达栏
        </h2>
        {live.length > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--danger-soft)] px-2 py-0.5 text-[11px] font-bold">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--danger)]" />
            LIVE
          </span>
        )}
        <span className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)]">
          <SlidingNumber value={live.length} className="font-semibold text-[var(--text-primary)]" />
          <span>人正在直播 ·</span>
          <SlidingNumber value={replayCount} className="font-semibold text-[var(--text-primary)]" />
          <span>人轮播中</span>
        </span>
        <div className="ml-auto flex items-center gap-1.5 text-xs">
          <button
            type="button"
            disabled={busy}
            onClick={() => { setRefresh(n => n + 1); onRefreshBili?.(); }}
            className="flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] px-3 py-2 transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-60"
          >
            <RefreshCw size={13} className={busy ? 'animate-spin' : ''} />刷新状态
          </button>
        </div>
      </div>

      {/* Live row + interactive fanned Avatar Stack trigger for offline channels */}
      <div className="mt-4 flex flex-wrap items-center gap-2.5">
        {live.length === 0 && !showOffline && (
          <p className="text-xs text-[var(--text-muted)]">
            {busy ? '正在检测开播状态…' : '当前暂无已关注主播开播'}
          </p>
        )}

        {others.length > 0 && (
          <motion.button
            type="button"
            aria-expanded={showOffline}
            onClick={() => setShowOffline(v => !v)}
            onMouseEnter={() => setStackHovered(true)}
            onMouseLeave={() => setStackHovered(false)}
            onFocus={() => setStackHovered(true)}
            onBlur={() => setStackHovered(false)}
            whileTap={{ scale: 0.97 }}
            transition={MOTION_SPRINGS.press}
            className="inline-flex cursor-pointer items-center gap-2.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] py-1.5 pl-2 pr-3 text-xs transition-colors hover:border-[var(--accent)]"
          >
            <span
              className="flex items-center"
              style={{
                width: `${28 + Math.max(0, previewAvatars.length + (overflowCount > 0 ? 1 : 0) - 1) * (stackHovered ? 32 : 20)}px`,
              }}
            >
              {previewAvatars.map((c, idx) => (
                <StackedAvatar
                  key={c.channel.id}
                  name={c.channel.name}
                  playerId={c.channel.playerId}
                  index={idx}
                  fanned={stackHovered}
                />
              ))}
              {overflowCount > 0 && (
                <motion.span
                  animate={{ x: stackHovered ? previewAvatars.length * 4 : -previewAvatars.length * 8 }}
                  transition={MOTION_SPRINGS.slide}
                  className="relative z-0 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-[var(--bg-card)] bg-[var(--accent-soft)] font-mono text-[11px] font-bold text-[var(--accent-text)]"
                >
                  +{overflowCount}
                </motion.span>
              )}
            </span>
            <span className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-[var(--text-secondary)]">
              {showOffline ? '收起未开播' : '未开播 / 其他'}
              <SlidingNumber value={others.length} className="font-mono text-[11px] font-semibold text-[var(--text-primary)]" />
              <motion.span animate={{ rotate: showOffline ? 180 : 0 }} transition={MOTION_SPRINGS.switchFlip} className="inline-flex">
                <ChevronDown size={13} />
              </motion.span>
            </span>
          </motion.button>
        )}
      </div>

      <AnimatePresence initial={false}>
        {visibleCards.length > 0 && (
          <motion.div
            key={showOffline ? 'all' : 'live'}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={MOTION_SPRINGS.press}
            className="mt-3 flex gap-2 overflow-x-auto pb-2"
          >
            {visibleCards.map(({ channel, status, detail }, idx) => {
              const color = status === 'live' ? 'var(--danger)' : status === 'replay' ? 'var(--warning)' : 'var(--text-muted)';
              const avatar = channel.playerId ? getBuiltinAvatarUrl(channel.playerId) : undefined;
              return (
                <motion.div
                  key={channel.id}
                  initial={{ opacity: 0, scale: 0.94, y: 6 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  transition={{ ...MOTION_SPRINGS.press, delay: Math.min(idx * 0.025, 0.18) }}
                  className="relative w-48 shrink-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] transition-colors hover:border-[var(--accent)]"
                >
                  <button
                    type="button"
                    onClick={() => void bridge.openExternalUrl(channel.url)}
                    className="flex h-full w-full cursor-pointer flex-col items-stretch p-3 text-left"
                    title={detail || channel.name}
                  >
                    <span className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                      <span
                        className="flex items-center gap-1 rounded-full px-1.5 py-0.5 font-bold"
                        style={{ color, backgroundColor: status === 'live' ? 'color-mix(in srgb, var(--danger) 12%, transparent)' : undefined }}
                      >
                        <span className={`h-2 w-2 rounded-full bg-current ${status === 'live' ? 'motion-safe:animate-pulse' : ''}`} />
                        {labels[status]}
                      </span>
                      {channel.platform}
                    </span>
                    <span className="mt-2 flex items-center gap-2">
                      {avatar && (
                        <img
                          src={import.meta.env.BASE_URL + avatar}
                          alt=""
                          className="h-6 w-6 shrink-0 rounded-full object-cover object-top"
                        />
                      )}
                      <span className="truncate text-sm font-semibold">{channel.name}</span>
                    </span>
                    {detail && <span className="mt-1 block truncate text-xs text-[var(--text-secondary)]">{detail}</span>}
                  </button>
                  {onOpenProfile && channel.playerId && (
                    <button
                      type="button"
                      aria-label={channel.name + ' 选手资料'}
                      onClick={() => onOpenProfile(channel.playerId)}
                      className="absolute right-1 top-1 cursor-pointer rounded-lg p-2 text-[var(--text-muted)] hover:text-[var(--accent-text)]"
                    >
                      <UserRound size={14} />
                    </button>
                  )}
                </motion.div>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>

      <p className="mt-1 text-[10.5px] text-[var(--text-muted)]">
        仅提供各平台外链直达，不内置转播或代理海外直播画面。
      </p>
    </section>
  );
}
