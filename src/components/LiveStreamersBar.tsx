import { useMotionDisabled } from '../hooks/useMotionDisabled';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, Radio, RefreshCw, UserRound } from 'lucide-react';
import { FEATURED_LIVE_CHANNELS } from '../data/streamerTraffic';
import { getBuiltinAvatarUrl } from '../data/playerPresets';
import { isBackgroundThrottled, subscribeThrottleState } from '../lib/gameModeRuntime';
import { bridge, type BiliLiveInfo } from '../lib/tauriBridge';
import { MOTION_SPRINGS } from '../lib/motion';
import { SlidingNumber } from './ui/SlidingNumber';
import { PlayerAvatar } from './PlayerAvatar';

interface Props {
  liveMap: Record<string, BiliLiveInfo>;
  refreshingBili?: boolean;
  onRefreshBili?: () => void;
  onLiveTwitchChange?: (ids: string[]) => void;
  onOpenProfile?: (playerId: string) => void;
}

const labels = { live: 'LIVE', replay: '轮播', offline: '未开播', unknown: '状态未知' };
type Status = keyof typeof labels;
const order = { live: 0, replay: 1, offline: 2, unknown: 3 };
type TwitchInfo = { status: Exclude<Status, 'replay'>; detail?: string };

const TWITCH_CACHE_TTL_MS = 60_000;
const TWITCH_DEFAULT_COOLDOWN_MS = 60_000;
const TWITCH_UPTIME_RE = /\b\d+\s*(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?)\b/i;
let twitchCache: { data: Record<string, TwitchInfo>; online: string[]; fetchedAt: number } | null = null;
let twitchCooldownUntil = 0;

function parseRetryAfterMs(headerValue: string | null, nowMs: number): number {
  if (!headerValue) return TWITCH_DEFAULT_COOLDOWN_MS;
  const trimmed = headerValue.trim();
  if (!trimmed) return TWITCH_DEFAULT_COOLDOWN_MS;
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.ceil(seconds * 1000);
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate) && parsedDate > nowMs) {
    return parsedDate - nowMs;
  }
  return TWITCH_DEFAULT_COOLDOWN_MS;
}

function getFreshTwitchCache() {
  if (twitchCache && Date.now() - twitchCache.fetchedAt < TWITCH_CACHE_TTL_MS) {
    return twitchCache;
  }
  return null;
}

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
  const avatar = playerId ? getBuiltinAvatarUrl(playerId) : undefined;
  const shift = fanned ? index * 4 : -index * 8;
  return (
    <motion.span
      animate={{ x: shift, scale: fanned ? 1.04 : 1 }}
      transition={MOTION_SPRINGS.slide}
      style={{ zIndex: 20 - index }}
      className="relative flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-[var(--bg-card)] shadow-sm"
      title={name}
    >
      <PlayerAvatar
        name={name}
        avatarUrl={avatar ? import.meta.env.BASE_URL + avatar : undefined}
        size="sm"
        rounded="full"
        className="h-full w-full"
      />
    </motion.span>
  );
}

async function checkTwitch(login: string, controller: AbortController): Promise<TwitchInfo> {
  if (Date.now() < twitchCooldownUntil) {
    return { status: 'unknown' };
  }
  const timer = window.setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch('https://decapi.me/twitch/uptime/' + login, {
      signal: controller.signal, cache: 'no-store',
    });
    if (response.status === 429) {
      const nowMs = Date.now();
      const waitMs = parseRetryAfterMs(response.headers?.get('retry-after') ?? null, nowMs);
      twitchCooldownUntil = Math.max(twitchCooldownUntil, nowMs + waitMs);
      return { status: 'unknown' };
    }
    if (!response.ok) return { status: 'unknown' };
    const text = (await response.text()).trim();
    if (/offline/i.test(text)) return { status: 'offline' };
    if (text && text.length < 64 && !/error|not found/i.test(text) && TWITCH_UPTIME_RE.test(text)) {
      return { status: 'live', detail: text };
    }
  } catch {
    // A timeout or blocked request tells us nothing about the channel.
  } finally {
    window.clearTimeout(timer);
  }
  return { status: 'unknown' };
}

export function resetTwitchCacheForTest() {
  twitchCache = null;
  twitchCooldownUntil = 0;
}

export function useTwitchLiveStatus(onLiveTwitchChange?: (ids: string[]) => void) {
  const [refresh, setRefresh] = useState(0);
  const [twitch, setTwitch] = useState<Record<string, TwitchInfo>>(() => getFreshTwitchCache()?.data ?? {});
  const [checking, setChecking] = useState(false);
  const [throttled, setThrottled] = useState<boolean>(() => isBackgroundThrottled());

  const onLiveTwitchChangeRef = useRef(onLiveTwitchChange);
  useEffect(() => {
    onLiveTwitchChangeRef.current = onLiveTwitchChange;
  }, [onLiveTwitchChange]);

  useEffect(() => subscribeThrottleState(setThrottled), []);

  const runIdRef = useRef(0);
  const completedRefreshRef = useRef(0);

  useEffect(() => {
    const hasPendingManualRefresh = refresh > completedRefreshRef.current;

    if (throttled) {
      setChecking(false);
      return;
    }

    if (!hasPendingManualRefresh && twitchCache && Date.now() - twitchCache.fetchedAt < TWITCH_CACHE_TTL_MS) {
      setTwitch(twitchCache.data);
      setChecking(false);
      onLiveTwitchChangeRef.current?.([...twitchCache.online]);
      return;
    }

    let active = true;
    const runId = ++runIdRef.current;
    const targetRefresh = refresh;
    const controllers: AbortController[] = [];
    setChecking(true);
    const online: string[] = [];
    const nextData: Record<string, TwitchInfo> = {};
    const requests = FEATURED_LIVE_CHANNELS.map(async channel => {
      if (channel.platform !== 'Twitch') return;
      const controller = new AbortController();
      controllers.push(controller);
      const info = await checkTwitch(channel.twitchLogin, controller);
      if (!active || runId !== runIdRef.current) return;
      if (info.status === 'live' && !online.includes(channel.playerId)) online.push(channel.playerId);
      nextData[channel.id] = info;
      setTwitch(prev => ({ ...prev, [channel.id]: info }));
    });
    void Promise.all(requests).then(() => {
      if (!active || runId !== runIdRef.current) return;
      completedRefreshRef.current = Math.max(completedRefreshRef.current, targetRefresh);
      twitchCache = { data: { ...nextData }, online: [...online], fetchedAt: Date.now() };
      onLiveTwitchChangeRef.current?.([...online]);
      setChecking(false);
    });
    return () => {
      active = false;
      runIdRef.current += 1;
      controllers.forEach(controller => controller.abort());
    };
  }, [refresh, throttled]);

  const triggerRefresh = () => setRefresh(n => n + 1);

  return { twitch, checking, triggerRefresh };
}

export function LiveStreamersBar({ liveMap, refreshingBili, onRefreshBili, onLiveTwitchChange, onOpenProfile }: Props) {
  const reduced = useMotionDisabled();
  const [expanded, setExpanded] = useState(false);
  const [showOffline, setShowOffline] = useState(false);
  const [hovered, setStackHovered] = useState(false);
  const stackHovered = hovered && !reduced;
  const { twitch, checking, triggerRefresh } = useTwitchLiveStatus(onLiveTwitchChange);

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
    <section className={expanded ? 'min-w-0 basis-full' : ''}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(open => !open)}
          className="flex items-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium hover:bg-[var(--bg-hover)]">
          <Radio size={15} />直播间
          <span className="tabular-nums text-[var(--text-secondary)]">{busy ? '…' : live.length}</span>
          <ChevronDown size={14} className={expanded ? 'rotate-180' : ''} />
        </button>
        {expanded && replayCount > 0 && <span className="text-xs">{replayCount} 人轮播中</span>}
        {expanded && (
          <div className="ml-auto text-xs">
            <button
              type="button"
              disabled={busy}
              onClick={() => { if (busy) return; triggerRefresh(); onRefreshBili?.(); }}
              className="flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] px-3 py-2 transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-60"
            >
              <RefreshCw size={13} className={busy ? 'animate-spin' : ''} />刷新状态
            </button>
          </div>
        )}
      </div>

      {expanded && <>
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
              whileTap={reduced ? undefined : { scale: 0.97 }}
              transition={reduced ? { duration: 0 } : MOTION_SPRINGS.press}
              className="inline-flex cursor-pointer items-center gap-2.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] py-1.5 pl-2 pr-3 text-xs transition-colors hover:border-[var(--accent)]"
            >
              <span
                className="hidden items-center sm:flex"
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
                    className="relative z-0 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-[var(--bg-card)] bg-[var(--accent-soft)] font-mono text-[11px] font-bold text-[var(--text-primary)]"
                  >
                    +{overflowCount}
                  </motion.span>
                )}
              </span>
              <span className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-[var(--text-secondary)]">
                {showOffline ? '收起未开播' : '未开播 / 其他'}
                <SlidingNumber value={others.length} className="font-mono text-[11px] font-semibold text-[var(--text-primary)]" />
                <motion.span animate={{ rotate: showOffline ? 180 : 0 }} transition={reduced ? { duration: 0 } : MOTION_SPRINGS.switchFlip} className="inline-flex">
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
              initial={reduced ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? undefined : { opacity: 0, y: -4 }}
              transition={reduced ? { duration: 0 } : MOTION_SPRINGS.press}
              className="mt-3 flex gap-2 overflow-x-auto pb-2"
            >
              {visibleCards.map(({ channel, status, detail }, idx) => {
                const color = status === 'live' ? 'var(--danger)' : status === 'replay' ? 'var(--warning)' : 'var(--text-muted)';
                const avatar = channel.playerId ? getBuiltinAvatarUrl(channel.playerId) : undefined;
                return (
                  <motion.div
                    key={channel.id}
                    initial={reduced ? false : { opacity: 0, scale: 0.94, y: 6 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    transition={reduced ? { duration: 0 } : { ...MOTION_SPRINGS.press, delay: Math.min(idx * 0.025, 0.18) }}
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
                          <span className="h-2 w-2 rounded-full bg-current" />
                          {labels[status]}
                        </span>
                        {channel.platform}
                      </span>
                      <span className="mt-2 flex items-center gap-2">
                        <PlayerAvatar
                          decorative
                          name={channel.name}
                          avatarUrl={avatar ? import.meta.env.BASE_URL + avatar : undefined}
                          size="xs"
                          rounded="full"
                          className="h-6 w-6"
                        />
                        <span className="truncate text-sm font-semibold">{channel.name}</span>
                      </span>
                      {detail && <span className="mt-1 block truncate text-xs text-[var(--text-secondary)]">{detail}</span>}
                    </button>
                    {onOpenProfile && channel.playerId && (
                      <button
                        type="button"
                        aria-label={channel.name + ' 选手资料'}
                        onClick={() => onOpenProfile(channel.playerId)}
                        className="absolute right-0 top-0 grid size-11 cursor-pointer place-items-center rounded-lg p-2 text-[var(--text-muted)] hover:text-[var(--accent-text)]"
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


      </>}
    </section>
  );
}
