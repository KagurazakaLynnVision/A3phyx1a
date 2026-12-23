import { ArrowRight, SlidersHorizontal, TrendingUp, X, Zap } from 'lucide-react';
import type { NavTab } from './Sidebar';

interface OnboardingGuideProps {
  onNavigate: (tab: NavTab) => void;
  onDismiss: () => void;
}

const GUIDE_STEPS: { num: string; tab: NavTab; title: string; desc: string; icon: typeof SlidersHorizontal }[] = [
  {
    num: '01',
    tab: 'video',
    title: '调画质与滤镜',
    desc: '选职业预设或 M10S / 卓威调色，自动备份后再应用。',
    icon: SlidersHorizontal,
  },
  {
    num: '02',
    tab: 'stats',
    title: '绑定账号记战绩',
    desc: '绑定 Apex ID 后开启自动追分、开箱计数与好友红黑榜。',
    icon: TrendingUp,
  },
  {
    num: '03',
    tab: 'system',
    title: '一键防掉帧优化',
    desc: '关录屏开游戏模式、扫描拖帧后台，直达系统关键设置。',
    icon: Zap,
  },
];

export function OnboardingGuide({ onNavigate, onDismiss }: OnboardingGuideProps) {
  return (
    <section
      aria-label="新手快速上手引导"
      className="gemini-surface rounded-3xl px-5 py-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
          >
            快速上手
          </span>
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            3 步用好 ApexStudio（点任意卡片直达）
          </span>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-1 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          title="不再显示（可在左下角「新手引导」随时重开）"
        >
          不再显示
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-3 grid gap-2.5 md:grid-cols-3">
        {GUIDE_STEPS.map(({ num, tab, title, desc, icon: Icon }) => (
          <button
            key={tab}
            type="button"
            onClick={() => onNavigate(tab)}
            className="group flex cursor-pointer items-start gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-3 text-left transition-all hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/60"
          >
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
            >
              <Icon className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1">
                <strong className="text-xs font-semibold text-[var(--text-primary)]">
                  <span className="mr-1 font-mono text-[var(--accent-text)]">{num}</span>
                  {title}
                </strong>
                <ArrowRight className="h-3 w-3 shrink-0 text-[var(--text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--accent-text)]" />
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">{desc}</p>
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}
