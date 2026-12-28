import {
  SlidersHorizontal,
  Monitor,
  Users,
  Trophy,
  TrendingUp,
  Wrench,
  ChevronRight,
} from 'lucide-react';
import { GlassTooltip } from '../components/ui/GlassTooltip';
import { HoverGlowCard } from '../components/fx/HoverGlowCard';
import { StaggerIn } from '../components/fx/StaggerIn';
import { TextEffect } from '../components/fx/TextEffect';
import { ApexLauncher } from '../components/ApexLauncher';
import { isTauri } from '../lib/tauriBridge';
import type { NavTab } from '../components/Sidebar';

interface HomeFeatureCard {
  tab: NavTab;
  title: string;
  desc: string;
  icon: typeof SlidersHorizontal;
}

const HOME_FEATURES: HomeFeatureCard[] = [
  {
    tab: 'video',
    title: '画质与调色',
    desc: '套用画质预设，调整鲜艳度和锐化',
    icon: SlidersHorizontal,
  },
  {
    tab: 'launch',
    title: '启动项设置',
    desc: '设置帧率上限、分辨率和视野',
    icon: Monitor,
  },
  {
    tab: 'prodb',
    title: '职业选手库',
    desc: '查选手参数、外设和直播间',
    icon: Users,
  },
  {
    tab: 'matches',
    title: '赛事积分榜',
    desc: '查看 ALGS 赛程和战队积分',
    icon: Trophy,
  },
  {
    tab: 'stats',
    title: '战绩与追分',
    desc: '查看 RP 走势和同排记录',
    icon: TrendingUp,
  },
  {
    tab: 'tools',
    title: '实用小工具',
    desc: '直播工坊、鼠标续航、灵敏度换算',
    icon: Wrench,
  },
];

interface HomePageProps {
  onNavigate: (tab: NavTab) => void;
  onPreload?: (tab: NavTab) => void;
}

export function HomePage({ onNavigate, onPreload }: HomePageProps) {
  return (
    <section className="home-features" aria-labelledby="home-features-heading">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h1 id="home-features-heading" className="home-features-title type-display">
          <TextEffect page="home">主页</TextEffect>
        </h1>
        {!isTauri() && <ApexLauncher preview />}
      </div>
      <div className="home-feat-grid">
        {HOME_FEATURES.map((item, index) => {
          const Icon = item.icon;
          return (
            <StaggerIn key={item.tab} index={index}>
              <GlassTooltip content={<span className="text-xs">{item.desc}</span>} delay={320}>
                <HoverGlowCard
                  className="home-feat-card"
                  aria-label={item.title}
                  onClick={() => onNavigate(item.tab)}
                  onPointerEnter={() => onPreload?.(item.tab)}
                  onFocus={() => onPreload?.(item.tab)}
                >
                  <span className="home-feat-icon" aria-hidden="true">
                    <Icon size={22} strokeWidth={1.8} />
                  </span>
                  <span className="home-feat-title">{item.title}</span>
                  <ChevronRight aria-hidden="true" className="ml-auto shrink-0 text-[var(--text-muted)]" size={16}/>
                </HoverGlowCard>
              </GlassTooltip>
            </StaggerIn>
          );
        })}
      </div>
    </section>
  );
}
