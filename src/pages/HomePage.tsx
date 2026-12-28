import {
  SlidersHorizontal,
  Monitor,
  Users,
  Trophy,
  TrendingUp,
  Wrench,
} from 'lucide-react';
import { HoverGlowCard } from '../components/fx/HoverGlowCard';
import { StaggerIn } from '../components/fx/StaggerIn';
import { TextEffect } from '../components/fx/TextEffect';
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
    desc: '换算灵敏度、检测鼠标断触',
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
      <h1 id="home-features-heading" className="home-features-title type-display">
        <TextEffect page="home">核心功能</TextEffect>
      </h1>
      <div className="home-feat-grid">
        {HOME_FEATURES.map((item, index) => {
          const Icon = item.icon;
          return (
            <StaggerIn key={item.tab} index={index}>
              <HoverGlowCard
                className="home-feat-card"
                aria-label={item.title}
                aria-describedby={`home-detail-${item.tab}`}
                onClick={() => onNavigate(item.tab)}
                onPointerEnter={() => onPreload?.(item.tab)}
                onFocus={() => onPreload?.(item.tab)}
              >
                <span className="home-feat-head">
                  <span className="home-feat-icon" aria-hidden="true">
                    <Icon className="h-[18px] w-[18px]" strokeWidth={1.7} />
                  </span>
                  <span className="home-feat-title type-title">{item.title}</span>
                </span>
                <span className="home-feat-detail" id={`home-detail-${item.tab}`}>
                  <span className="home-feat-desc type-caption">{item.desc}</span>
                </span>
              </HoverGlowCard>
            </StaggerIn>
          );
        })}
      </div>
    </section>
  );
}
