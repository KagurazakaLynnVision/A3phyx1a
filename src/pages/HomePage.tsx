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
  num: string;
  tab: NavTab;
  title: string;
  hint: string;
  descLine1: string;
  descLine2: string;
  tags: string[];
  icon: typeof SlidersHorizontal;
}

const HOME_FEATURES: HomeFeatureCard[] = [
  {
    num: '01',
    tab: 'video',
    title: '画质预设与画面调色',
    hint: '职业画质 · 鲜艳度与锐化 →',
    descLine1: '一键备份并套用职业哥同款画质，',
    descLine2: '直接调节屏幕鲜艳度与清晰锐化。',
    tags: ['一键备份', '残月滤镜', '画面锐化'],
    icon: SlidersHorizontal,
  },
  {
    num: '02',
    tab: 'launch',
    title: '启动项、拉伸与灵敏度',
    hint: '自动检测 · 拉伸与换算 →',
    descLine1: '按显示器推荐 4:3 / 16:10 拉伸方案，',
    descLine2: '安全写入启动参数并算好全倍镜一致手感。',
    tags: ['自定义拉伸', '全倍镜统一手感', '自动备份'],
    icon: Monitor,
  },
  {
    num: '03',
    tab: 'prodb',
    title: '选手百科 & 同款外设',
    hint: '职业档案 · 69 款高清外设图 →',
    descLine1: '聚合职业选手与主播的参数及生涯荣誉，',
    descLine2: '随时查同款鼠标、键盘、显示器与灵敏度。',
    tags: ['选手与主播', '冠军荣誉', '同款外设'],
    icon: Users,
  },
  {
    num: '04',
    tab: 'matches',
    title: 'ALGS 赛事与版本热榜',
    hint: '官方赛程 · 武器与英雄排行 →',
    descLine1: '自动同步官方赛程、转会与战队首发名单，',
    descLine2: '查看职业赛场热门武器、英雄与历年赛果。',
    tags: ['官方赛程', '每 6 小时同步', '武器排行'],
    icon: Trophy,
  },
  {
    num: '05',
    tab: 'stats',
    title: '战绩追分与开黑分析',
    hint: '自动记分 · 排位曲线与队友榜 →',
    descLine1: '打完自动识别结算界面记录每局数据，',
    descLine2: '自动统计开黑队友胜率与历史排位走势。',
    tags: ['自动记分', '开黑队友榜', '本地存档'],
    icon: TrendingUp,
  },
  {
    num: '06',
    tab: 'tools',
    title: '神秘小工具合集',
    hint: '保底计算 · 变声与外设测试 →',
    descLine1: '内置传家宝 500 箱保底与制造金属计算，',
    descLine2: '提供 bolin之声变声与鼠标断触检测工具。',
    tags: ['500 箱保底', 'bolin之声', '断触检测'],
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
            <StaggerIn key={item.num} index={index}>
              <HoverGlowCard
                className="home-feat-card"
                aria-label={item.title}
                aria-describedby={`home-detail-${item.num}`}
                onClick={() => onNavigate(item.tab)}
                onPointerEnter={() => onPreload?.(item.tab)}
                onFocus={() => onPreload?.(item.tab)}
              >
                <span className="home-feat-num type-label font-mono" aria-hidden="true">
                  {item.num}
                </span>
                <span className="home-feat-head">
                  <span className="home-feat-icon" aria-hidden="true">
                    <Icon className="h-[18px] w-[18px]" strokeWidth={1.7} />
                  </span>
                  <span className="home-feat-title type-title">{item.title}</span>
                </span>
                <span className="home-feat-hint">{item.hint}</span>
                <span className="home-feat-detail" id={`home-detail-${item.num}`}>
                  <span className="home-feat-desc type-caption">
                    {item.descLine1}
                    <br />
                    {item.descLine2}
                  </span>
                  <span className="home-feat-tags">
                    {item.tags.map((tag) => (
                      <span key={tag} className="home-feat-tag">
                        {tag}
                      </span>
                    ))}
                  </span>
                </span>
              </HoverGlowCard>
            </StaggerIn>
          );
        })}
      </div>
      <p className="home-features-footnote type-caption">
        全部能力均在游戏外完成，支持退出自动还原
      </p>
    </section>
  );
}
