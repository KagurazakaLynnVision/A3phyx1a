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
    title: '画质 CFG 与 N 卡调色',
    hint: '职业画质 · 色彩与锐化 →',
    descLine1: '一键备份切换选手画质与 Gamma 曲线，',
    descLine2: '驱动级调节数字振动与画面锐化。',
    tags: ['nvapi64.dll', '残月滤镜', 'NIS 2.0'],
    icon: SlidersHorizontal,
  },
  {
    num: '02',
    tab: 'launch',
    title: 'Steam 启动项与分辨率',
    hint: '自动检测 · 拉伸与超分 →',
    descLine1: '按显示器推荐 4:3 / 16:10 拉伸方案，',
    descLine2: '安全写入启动项与分倍镜手感一致系数。',
    tags: ['cl_fovScale', 'MDH 100%', '自动备份'],
    icon: Monitor,
  },
  {
    num: '03',
    tab: 'prodb',
    title: '统一选手百科 & 外设库',
    hint: 'Liquipedia · 69 张透明外设 →',
    descLine1: '打通精编档案与百科生涯轨迹，',
    descLine2: '汇总全平台粉丝、几冠几 MVP 与外设参数。',
    tags: ['74 奥运国旗', 'PRO / CC', '透明抠图'],
    icon: Users,
  },
  {
    num: '04',
    tab: 'matches',
    title: 'ALGS 赛事与竞技 Meta',
    hint: '官方直连 · 击杀与武器数据 →',
    descLine1: '自动同步官方转会与更名记录，',
    descLine2: '严格核对 3 名首发名单与历年大赛赛果。',
    tags: ['algs.ea.com', '每 6h 同步', '武器榜'],
    icon: Trophy,
  },
  {
    num: '05',
    tab: 'stats',
    title: '战绩追分与队友分析',
    hint: 'EA UID · RP 曲线与同排统计 →',
    descLine1: '追分联动结算页 OCR 哨兵防误抓，',
    descLine2: '自动归并队友战绩与历史 RP 走势曲线。',
    tags: ['DPI v2 OCR', '稳帧抓拍', 'SQLite'],
    icon: TrendingUp,
  },
  {
    num: '06',
    tab: 'tools',
    title: '神秘小工具合集',
    hint: '保底计算 · 音效与外设测试 →',
    descLine1: '内置传家宝 500 箱保底与金属计算，',
    descLine2: '提供 bolin之声双通道与断触测试工具。',
    tags: ['500 箱保底', 'bolin之声', '断触测试'],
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
