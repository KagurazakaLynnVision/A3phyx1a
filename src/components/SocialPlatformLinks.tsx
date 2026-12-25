import type { ReactNode } from 'react';
import { BookOpen, Radio, Trophy } from 'lucide-react';
import type { PlayerProfileLinks } from '../data/playerPresets';

interface SocialPlatformLinksProps {
  links?: PlayerProfileLinks;
  isLive?: boolean;
  onVisit?: () => void;
  variant?: 'default' | 'champion';
}

function BilibiliIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 3.5 10.5 6M16 3.5 13.5 6" />
      <rect x="3" y="6" width="18" height="13" rx="3.5" />
      <path d="M9 11.5v2M15 11.5v2" />
    </svg>
  );
}

function XIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="currentColor" aria-hidden="true">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

function TwitchIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="currentColor" aria-hidden="true">
      <path d="M4.3 2 2 5.7v14.6h5V23l3-2.7h4.2L22 12.6V2H4.3zm15.7 9.8-3.3 3.3h-5l-2.7 2.5v-2.5H5.8V4h14.2v7.8z" />
      <path d="M15.5 7.2h1.8v5h-1.8zm-4.8 0h1.8v5h-1.8z" />
    </svg>
  );
}

function YouTubeIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="currentColor" aria-hidden="true">
      <path d="M21.6 7.2a2.7 2.7 0 0 0-1.9-1.9C18 4.8 12 4.8 12 4.8s-6 0-7.7.5a2.7 2.7 0 0 0-1.9 1.9C2 8.9 2 12 2 12s0 3.1.4 4.8a2.7 2.7 0 0 0 1.9 1.9c1.7.5 7.7.5 7.7.5s6 0 7.7-.5a2.7 2.7 0 0 0 1.9-1.9c.4-1.7.4-4.8.4-4.8s0-3.1-.4-4.8zM10 15.2V8.8l5.3 3.2-5.3 3.2z" />
    </svg>
  );
}

function HuyaIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="currentColor" aria-hidden="true">
      <path d="M4 5.5 7.5 4l2 2.4h5L16.5 4 20 5.5l-.8 4.2A7.5 7.5 0 0 1 12 20a7.5 7.5 0 0 1-7.2-10.3L4 5.5zm5 6.8a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8zm6 0a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8z" />
    </svg>
  );
}

function DouyuIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="currentColor" aria-hidden="true">
      <path d="M20.8 12c-1.8 4.5-6.2 7-10.7 6.3-2-.3-3.8-1.3-5.2-2.7L2.5 17l1-3.3A7.5 7.5 0 0 1 3.5 10l-1-3.3 2.4 1.4C6.3 6.7 8.1 5.7 10.1 5.4c4.5-.7 8.9 1.8 10.7 6.6zM15.5 10.4a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z" />
    </svg>
  );
}

interface LinkEntry {
  key: string;
  href: string;
  label: string;
  title: string;
  color: string;
  icon: ReactNode;
  highlightLive?: boolean;
}

export function SocialPlatformLinks({ links, isLive, onVisit, variant = 'default' }: SocialPlatformLinksProps) {
  if (!links) return null;

  const items: LinkEntry[] = [];
  if (links.bilibili) {
    items.push({
      key: 'bilibili',
      href: links.bilibili,
      label: 'B站',
      title: `B站：${links.bilibiliLabel || '主页'}`,
      color: '#fb7299',
      icon: <BilibiliIcon />,
    });
  }
  if (links.liveRoomUrl) {
    items.push({
      key: 'live',
      href: links.liveRoomUrl,
      label: isLive ? 'B站直播中' : 'B站直播',
      title: 'B站直播间',
      color: isLive ? '#10b981' : '#00aeec',
      icon: <Radio className={`h-3.5 w-3.5 shrink-0 ${isLive ? 'animate-pulse' : ''}`} />,
      highlightLive: isLive,
    });
  }
  if (links.huya) {
    items.push({
      key: 'huya',
      href: links.huya,
      label: '虎牙',
      title: '虎牙直播间',
      color: '#ff9600',
      icon: <HuyaIcon />,
    });
  }
  if (links.douyu) {
    items.push({
      key: 'douyu',
      href: links.douyu,
      label: '斗鱼',
      title: '斗鱼直播间',
      color: '#ff5d23',
      icon: <DouyuIcon />,
    });
  }
  if (links.twitch) {
    items.push({
      key: 'twitch',
      href: links.twitch,
      label: 'Twitch',
      title: 'Twitch 直播间',
      color: '#9146ff',
      icon: <TwitchIcon />,
    });
  }
  if (links.twitter) {
    items.push({
      key: 'twitter',
      href: links.twitter,
      label: 'X',
      title: 'X / Twitter',
      color: variant === 'champion' ? '#e2e8f0' : 'var(--text-primary)',
      icon: <XIcon />,
    });
  }
  if (links.youtube) {
    items.push({
      key: 'youtube',
      href: links.youtube,
      label: 'YouTube',
      title: 'YouTube 频道',
      color: '#ff3b30',
      icon: <YouTubeIcon />,
    });
  }
  if (links.liquipedia) {
    items.push({
      key: 'liquipedia',
      href: links.liquipedia,
      label: '百科',
      title: 'Liquipedia 百科',
      color: variant === 'champion' ? '#93c5fd' : '#3b82f6',
      icon: <BookOpen className="h-3.5 w-3.5 shrink-0" />,
    });
  }
  if (links.algs) {
    items.push({
      key: 'algs',
      href: links.algs,
      label: 'ALGS',
      title: 'ALGS 官方赛事统计',
      color: '#10b981',
      icon: <Trophy className="h-3.5 w-3.5 shrink-0" />,
    });
  }

  if (items.length === 0) return null;

  const isChamp = variant === 'champion';

  return (
    <div
      className={`mt-3 flex flex-wrap items-center gap-1.5 border-t pt-3 text-[11px] ${
        isChamp ? 'border-amber-300/20' : ''
      }`}
      style={isChamp ? undefined : { borderColor: 'var(--border-subtle)' }}
    >
      {items.map((item) => (
        <a
          key={item.key}
          href={item.href}
          target="_blank"
          rel="noreferrer"
          title={item.title}
          onClick={(e) => {
            e.stopPropagation();
            onVisit?.();
          }}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium transition-[color,background-color,border-color,transform] hover:-translate-y-0.5 ${
            isChamp
              ? 'border-white/15 bg-black/40 text-white/95 backdrop-blur-md hover:border-amber-300/50 hover:bg-black/60'
              : 'hover:bg-[var(--bg-hover)]'
          }`}
          style={
            isChamp
              ? item.highlightLive
                ? { borderColor: 'rgba(16,185,129,0.7)', backgroundColor: 'rgba(16,185,129,0.22)' }
                : undefined
              : {
                  borderColor: item.highlightLive ? 'var(--success)' : 'var(--border-subtle)',
                  backgroundColor: item.highlightLive ? 'var(--success-soft)' : 'var(--bg-card)',
                  color: 'var(--text-primary)',
                }
          }
        >
          <span style={{ color: item.color }}>{item.icon}</span>
          <span>{item.label}</span>
        </a>
      ))}
    </div>
  );
}
