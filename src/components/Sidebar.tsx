import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  SlidersHorizontal,
  Terminal,
  Map as MapIcon,
  TrendingUp,
  Cpu,
  Zap,
  Settings,
  Sun,
  Moon,
  Sparkles,
  Search,
  Keyboard,
  Users,
  Database,
  Trophy,
  Newspaper,
  Server,
  Grid3X3,
  HelpCircle,
  MessageSquareWarning,
  RefreshCw,
} from 'lucide-react';
import { ThemeMode } from '../hooks/useTheme';
import { getPlayerSwitchPlan, PlayerPresetProfile } from '../data/playerPresets';
import { APP_VERSION } from '../config/endpoints';
import { BrandIcon } from './BrandIcon';

export type NavTab = 'video' | 'launch' | 'keybinds' | 'prodb' | 'matches' | 'news' | 'maps' | 'stats' | 'system' | 'r5' | 'tools' | 'warmup';

interface SidebarProps {
  active: NavTab;
  onSelect: (tab: NavTab) => void;
  onPreload?: (tab: NavTab) => void;
  onOpenSettings: () => void;
  onOpenChangelog: () => void;
  onOpenGuide?: () => void;
  onOpenFeedback?: () => void;
  onOpenCommandPalette?: () => void;
  onCheckAndDownloadUpdate?: () => void;
  checkingAppUpdate?: boolean;
  latestAvailableVersion?: string | null;
  playerPresets: PlayerPresetProfile[];
  activePlayerId: string;
  plan: ReturnType<typeof getPlayerSwitchPlan>;
  onSelectPlayer: (id: string) => void;
  onApplyVisuals: () => void;
  applyingVisuals: boolean;
  resolvedTheme: 'light' | 'dark';
  themeMode: ThemeMode;
  onToggleTheme: () => void;
  hasPresetUpdate: boolean;
}

export const NAV_GROUPS: { title: string; items: { id: NavTab; label: string; desc: string; icon: typeof Cpu }[] }[] = [
  {
    title: '优化与设置',
    items: [
      { id: 'video', label: '画质', desc: 'CFG · 调色 · N 卡', icon: SlidersHorizontal },
      { id: 'launch', label: 'Steam 启动项', desc: '分辨率 / FOV / 准心', icon: Terminal },
      { id: 'keybinds', label: '键位预设', desc: '键鼠、手柄与自动备份', icon: Keyboard },
      { id: 'system', label: '系统与电源优化', desc: '调优证据与风险指南', icon: Zap },
    ],
  },
  {
    title: '数据与社区',
    items: [
      { id: 'stats', label: '战绩与追分', desc: 'RP 曲线与自动记录', icon: TrendingUp },
      { id: 'maps', label: '地图与服务器', desc: '实时轮换与状态', icon: MapIcon },
      { id: 'r5', label: 'R5 社区服', desc: '下载引导与低光影配置', icon: Server },
      { id: 'tools', label: '神秘小工具', desc: '保底 · 金属 · 分贝 · bolin', icon: Sparkles },
      { id: 'prodb', label: '选手数据库', desc: 'ALGS 名单、百科与直播间', icon: Database },
      { id: 'matches', label: '赛场积分表', desc: 'ALGS 官方赛果', icon: Trophy },
      { id: 'news', label: '武器榜与资讯', desc: '武器、传奇与海外更新', icon: Newspaper },
    ],
  },
];

export function Sidebar({
  active,
  onSelect,
  onPreload,
  onOpenSettings,
  onOpenChangelog,
  onOpenGuide,
  onOpenFeedback,
  onOpenCommandPalette,
  onCheckAndDownloadUpdate,
  checkingAppUpdate = false,
  latestAvailableVersion = null,
  playerPresets,
  activePlayerId,
  plan,
  onSelectPlayer,
  onApplyVisuals,
  applyingVisuals,
  resolvedTheme,
  themeMode,
  onToggleTheme,
  hasPresetUpdate,
}: SidebarProps) {
  const { shortName, available, missing } = plan;
  const [query, setQuery] = useState('');
  const term = query.toLowerCase().replace(/\s/g, '');
  const groups = NAV_GROUPS.map(group => ({
    ...group,
    items: group.items.filter(item =>
      [item.label, item.desc, item.id, group.title].some(value => value.toLowerCase().replace(/\s/g, '').includes(term))),
  })).filter(group => group.items.length);
  function navigate(tab: NavTab) {
    setQuery('');
    onSelect(tab);
  }
  const dateHint = plan.freshnessWarning
    ? plan.freshnessWarning.startsWith('记录于') ? '记录较久' : '日期待确认'
    : '';
  return (
    <aside
      className="liquid-glass-sidebar m-2.5 mt-0 hidden w-64 shrink-0 flex-col rounded-[18px] px-3.5 py-5 transition-colors lg:flex"
    >
      {/* Brand header */}
      <div className="mb-4 flex items-center gap-3 px-2.5">
        <BrandIcon className="h-9 w-9 shrink-0 drop-shadow-sm" />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[15px] font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              小水怪实验室
            </span>
            <span
              className="rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold"
              style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
            >
              Beta
            </span>
          </div>
          <p className="truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
            无注入 · 游戏外调优
          </p>
        </div>
      </div>

      {/* Player / Pro Preset selector + visual settings and search */}
      <div className="mb-4 flex flex-col gap-2">
        <div
          className="flex items-center gap-2 rounded-2xl border px-3 py-1.5"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}
        >
          <Users className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
          <select
            value={activePlayerId}
            title={playerPresets.find(p => p.id === activePlayerId)?.name}
            onChange={(e) => onSelectPlayer(e.target.value)}
            aria-label="选择主播预设"
            className="min-w-0 w-full truncate cursor-pointer bg-transparent text-xs font-medium outline-none"
            style={{ color: 'var(--text-primary)' }}
          >
            {!playerPresets.some(p => p.id === activePlayerId) && (
              <option disabled value={activePlayerId}>请选择选手</option>
            )}
            {playerPresets.map((p) => (
              <option key={p.id} value={p.id} style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}>
                {p.name} ({p.tag})
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={onApplyVisuals}
          disabled={applyingVisuals}
          className="gemini-pill-gradient flex w-full cursor-pointer items-center gap-2.5 rounded-2xl px-3.5 py-2.5 text-left text-white shadow-sm transition-[opacity,box-shadow,scale] hover:opacity-95 disabled:opacity-65"
        >
          <Sparkles className={`h-4 w-4 shrink-0 ${applyingVisuals ? 'animate-spin' : ''}`} />
          <div className="min-w-0">
            <div className="break-all text-xs font-semibold leading-tight">
              {applyingVisuals ? '正在切换画面设置…' : `一键切换${shortName}画面设置`}
            </div>
            <div className="truncate text-[10px] opacity-80">
              {dateHint ? `${!available.length ? '未收录画面' : missing.length ? '部分缺失' : '画面设置'} · ${dateHint}`
                : !available.length ? '暂未收录画面配置' : missing.length ? '部分缺失（点击查看）' : '画质 CFG + 启动项 + N 卡'}
            </div>
          </div>
        </button>

        <label className="flex items-center gap-2 rounded-2xl border px-3 py-2.5 text-xs focus-within:border-[var(--accent)] border-[var(--border-subtle)] bg-[var(--bg-card)]">
          <Search className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <input type="search" aria-label="搜索功能" placeholder="搜索功能，如 FOV、键位"
            className="min-w-0 flex-1 bg-transparent outline-none" value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') setQuery('');
              if (e.key === 'Enter' && term && groups.length) navigate(groups[0].items[0].id);
            }} />
          {onOpenCommandPalette && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                onOpenCommandPalette();
              }}
              title="打开全局命令面板（Ctrl+K / ⌘K）"
              className="shrink-0 cursor-pointer rounded-md border px-1.5 py-0.5 font-mono text-[10px] hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
            >
              ⌘K
            </button>
          )}
        </label>
      </div>

      {/* Navigation list */}
      <nav className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
        {!groups.length && <p role="status" className="px-3 py-2 text-xs text-[var(--text-muted)]">未找到功能，请换个关键词。</p>}
        {groups.map(({ title, items }) => (
          <section key={title} className="flex flex-col gap-1 last:mt-2">
            <h2 className="px-3 text-[10px] font-semibold uppercase tracking-widest text-[var(--text-muted)]">
              {title}
            </h2>
            {items.map((item) => {
              const Icon = item.icon;
              const isActive = active === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onPointerEnter={() => onPreload?.(item.id)}
                  onFocus={() => onPreload?.(item.id)}
                  onClick={() => navigate(item.id)}
                  className="group relative flex w-full cursor-pointer items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors"
                  style={{
                    color: isActive ? 'var(--accent-text)' : 'var(--text-secondary)',
                  }}
                >
                  {isActive && (
                    <motion.div
                      layoutId="sidebar-active-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                      className="liquid-glass-lens absolute inset-0 rounded-2xl"
                    />
                  )}
                  <Icon className="relative z-10 h-[18px] w-[18px] shrink-0" />
                  <div className="relative z-10 min-w-0">
                    <div className="truncate text-[13.5px] font-medium leading-tight">{item.label}</div>
                    <div className="truncate text-[11px] text-[var(--text-secondary)]">{item.desc}</div>
                  </div>
                </button>
              );
            })}
          </section>
        ))}
      </nav>

      {/* Bottom controls */}
      <div className="mt-4 flex flex-col gap-1.5 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
        <button
          type="button"
          onClick={onToggleTheme}
          className="flex w-full cursor-pointer items-center justify-between rounded-2xl px-3 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span className="flex items-center gap-2.5">
            {resolvedTheme === 'light' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            {resolvedTheme === 'light' ? '白天模式' : '黑夜模式'}
          </span>
          <span className="rounded-full px-2 py-0.5 text-[10px]" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}>
            {themeMode === 'auto' ? '自动' : themeMode === 'system' ? '跟随系统' : '手动'}
          </span>
        </button>

        {onOpenGuide && (
          <button
            type="button"
            onClick={onOpenGuide}
            className="flex w-full cursor-pointer items-center justify-between rounded-2xl px-3 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <span className="flex items-center gap-2.5">
              <HelpCircle className="h-4 w-4" />
              新手引导
            </span>
          </button>
        )}

        {onOpenFeedback && (
          <button
            type="button"
            onClick={onOpenFeedback}
            className="flex w-full cursor-pointer items-center justify-between rounded-2xl px-3 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <span className="flex items-center gap-2.5">
              <MessageSquareWarning className="h-4 w-4" />
              Bug / 建议反馈
            </span>
          </button>
        )}

        {onCheckAndDownloadUpdate && (
          <button
            type="button"
            disabled={checkingAppUpdate}
            onClick={onCheckAndDownloadUpdate}
            className="flex w-full cursor-pointer items-center justify-between rounded-2xl px-3 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-65"
            style={{
              color: latestAvailableVersion ? 'var(--accent-text)' : 'var(--text-secondary)',
              backgroundColor: latestAvailableVersion ? 'var(--accent-soft)' : 'transparent',
            }}
            title="检测最新正式版并自动下载校验安装包"
          >
            <span className="flex items-center gap-2.5">
              <RefreshCw className={`h-4 w-4 ${checkingAppUpdate ? 'animate-spin' : ''}`} />
              {checkingAppUpdate
                ? '正在检测更新…'
                : latestAvailableVersion
                  ? `下载更新 v${latestAvailableVersion}`
                  : '检测并自动更新'}
            </span>
            {latestAvailableVersion && !checkingAppUpdate && (
              <span
                className="rounded-full px-1.5 py-0.5 font-mono text-[9.5px] font-semibold"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                NEW
              </span>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={onOpenSettings}
          className="flex w-full cursor-pointer items-center justify-between rounded-2xl px-3 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span className="flex items-center gap-2.5">
            <Settings className="h-4 w-4" />
            设置与动态同步
          </span>
          {hasPresetUpdate && (
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: 'var(--accent)' }} />
          )}
        </button>

        <div className="px-3 pt-1 text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
          无名参数致谢：B 站 <span className="font-medium">iHateTheWorld</span>
          <br />
          <button
            type="button"
            onClick={onOpenChangelog}
            className="cursor-pointer font-mono underline decoration-dotted hover:text-[var(--accent-text)]"
            title="点击查看版本更新日志"
          >
            v{APP_VERSION}-beta
          </button>{' '}
          · MIT 开源 · AI 辅助开发
        </div>
      </div>
    </aside>
  );
}
