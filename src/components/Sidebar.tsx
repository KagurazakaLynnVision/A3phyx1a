import { cloneElement, useMemo, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { motion } from 'framer-motion';
import { useMotionDisabled } from '../hooks/useMotionDisabled';
import { MOTION_SPRINGS } from '../lib/motion';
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
  Droplets,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronRight,
  Check,
  Home,
  Layers,
} from 'lucide-react';
import { ThemeMode } from '../hooks/useTheme';
import { getBuiltinAvatarUrl, getPlayerSwitchPlan, PlayerPresetProfile } from '../data/playerPresets';
import { APP_VERSION } from '../config/endpoints';
import { BrandIcon } from './BrandIcon';
import { GlassTooltip } from './ui/GlassTooltip';

export type NavTab = 'home' | 'video' | 'launch' | 'keybinds' | 'prodb' | 'matches' | 'news' | 'maps' | 'stats' | 'system' | 'r5' | 'tools' | 'warmup';

const LS_CLEAR_GLASS = 'apex-studio-sidebar-clear-glass';
const LS_FOCUS_MODE = 'apex-studio-sidebar-focus-mode';
const LS_FLOATING = 'apex-studio-sidebar-floating';

function readBoolPref(key: string, fallback = false): boolean {
  try {
    const val = localStorage.getItem(key);
    if (val === null) return fallback;
    return val === '1';
  } catch {
    return fallback;
  }
}

function writeBoolPref(key: string, value: boolean) {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // Ignore storage quota errors in restricted webviews.
  }
}

interface SidebarProps {
  active: NavTab;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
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
    title: '概览',
    items: [
      { id: 'home', label: '主页', desc: '核心功能总览', icon: Home },
    ],
  },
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

function PresetMiniAvatar({ player }: { player?: PlayerPresetProfile }) {
  const [failed, setFailed] = useState(false);
  const url = player ? getBuiltinAvatarUrl(player.id) : undefined;
  if (url && !failed) {
    return (
      <img
        src={import.meta.env.BASE_URL + url}
        alt=""
        onError={() => setFailed(true)}
        className="h-5 w-5 shrink-0 rounded-full object-cover object-top ring-1 ring-[var(--border-subtle)]"
      />
    );
  }
  return <Users className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />;
}

export function Sidebar({
  active,
  focusMode: controlledFocusMode,
  onToggleFocusMode,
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
  const noMotion = useMotionDisabled();
  const Pill = noMotion ? 'div' : motion.div;
  const [query, setQuery] = useState('');
  const [presetQuery, setPresetQuery] = useState('');
  const [flyoutOpen, setFlyoutOpen] = useState(false);
  const [clearGlass, setClearGlass] = useState(() => readBoolPref(LS_CLEAR_GLASS, true));
  const [floating, setFloating] = useState(() => readBoolPref(LS_FLOATING, true));
  const [internalFocusMode, setInternalFocusMode] = useState(() => readBoolPref(LS_FOCUS_MODE, false));
  const focusMode = controlledFocusMode ?? internalFocusMode;

  const toggleClearGlass = () => {
    setClearGlass((prev) => {
      const next = !prev;
      writeBoolPref(LS_CLEAR_GLASS, next);
      return next;
    });
  };

  const toggleFloating = () => {
    setFloating((prev) => {
      const next = !prev;
      writeBoolPref(LS_FLOATING, next);
      return next;
    });
  };

  const toggleFocusMode = () => {
    if (!focusMode) setQuery('');
    if (onToggleFocusMode) {
      onToggleFocusMode();
      return;
    }
    setInternalFocusMode((prev) => {
      const next = !prev;
      writeBoolPref(LS_FOCUS_MODE, next);
      return next;
    });
  };

  const term = query.toLowerCase().replace(/\s/g, '');
  const groups = NAV_GROUPS.map(group => ({
    ...group,
    items: group.items.filter(item =>
      [item.label, item.desc, item.id, group.title].some(value => value.toLowerCase().replace(/\s/g, '').includes(term))),
  })).filter(group => group.items.length);

  const activePlayer = playerPresets.find((p) => p.id === activePlayerId);
  const filteredPresets = useMemo(() => {
    const q = presetQuery.trim().toLowerCase();
    if (!q) return playerPresets;
    return playerPresets.filter((p) =>
      `${p.name} ${p.tag} ${p.id}`.toLowerCase().includes(q),
    );
  }, [playerPresets, presetQuery]);

  function navigate(tab: NavTab) {
    setQuery('');
    onSelect(tab);
  }

  const dateHint = plan.freshnessWarning
    ? plan.freshnessWarning.startsWith('记录于') ? '记录较久' : '日期待确认'
    : '';

  const wrapTip = (label: string, el: React.ReactElement) =>
    focusMode ? <GlassTooltip content={label} placement="right" delay={120}>
      {cloneElement(el as React.ReactElement<React.AriaAttributes>, { 'aria-label': label })}
    </GlassTooltip> : el;

  return (
    <aside
      data-clear-glass={clearGlass ? 'true' : 'false'}
      data-floating={floating ? 'true' : 'false'}
      data-focus-mode={focusMode ? 'true' : 'false'}
      className={`liquid-glass-sidebar sidebar-floating hidden shrink-0 flex-col pt-2.5 pb-3.5 lg:flex ${
        floating ? 'm-2.5 mt-0 rounded-[18px]' : 'liquid-glass-sidebar-docked'
      } ${
        clearGlass ? 'liquid-glass-sidebar-clear' : ''
      } ${
        focusMode ? 'liquid-glass-sidebar-focus items-center px-2' : 'px-3.5'
      }`}
    >
      {/* Brand header */}
      <button
        type="button"
        onClick={() => onSelect('home')}
        title="返回主页"
        className={`mb-2 flex cursor-pointer items-center rounded-xl text-left transition-colors hover:bg-[var(--bg-hover)] ${focusMode ? 'justify-center px-0 py-0.5' : 'gap-2 px-1.5 py-0.5'}`}
      >
        <BrandIcon className="h-8 w-8 shrink-0 drop-shadow-sm" />
        {!focusMode && (
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[15px] font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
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
        )}
      </button>

      {/* Player preset Glass Flyout + quick actions */}
      <div className={`mb-1.5 flex flex-col gap-1 ${focusMode ? 'w-full items-center' : ''}`}>
        <Popover.Root open={flyoutOpen} onOpenChange={(next) => { setFlyoutOpen(next); if (!next) setPresetQuery(''); }}>
          <GlassTooltip
            content={focusMode && !flyoutOpen ? `职业预设：${activePlayer ? `${activePlayer.name} (${activePlayer.tag})` : '请选择选手'}` : ''}
            placement="right"
            delay={120}
          >
            <Popover.Trigger asChild>
              <button
                type="button"
                aria-label="打开职业选手预设浮层"
                className={`sidebar-clear-ctrl flex cursor-pointer items-center border transition-[color,background-color,border-color,transform] hover:border-[var(--accent)] ${
                  focusMode
                    ? 'h-8 w-8 justify-center rounded-2xl p-0'
                    : 'w-full gap-2 rounded-2xl px-2.5 py-1.5 text-left'
                }`}
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}
              >
                <PresetMiniAvatar player={activePlayer} />
                {!focusMode && (
                  <>
                    <span className="min-w-0 flex-1 truncate text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                      {activePlayer ? activePlayer.name : '请选择选手'}
                    </span>
                    <ChevronRight
                      className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${flyoutOpen ? 'rotate-90 text-[var(--accent-text)]' : ''}`}
                    />
                  </>
                )}
              </button>
            </Popover.Trigger>
          </GlassTooltip>
          <Popover.Portal>
            <Popover.Content
              side="right"
              align="start"
              sideOffset={14}
              collisionPadding={16}
              className={`liquid-glass z-[115] w-72 overflow-hidden rounded-[22px] border p-2.5 text-xs shadow-2xl outline-none ${clearGlass ? 'liquid-glass-sidebar-clear' : ''}`}
              style={{
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <div className="mb-2 flex items-center justify-between px-1.5">
                <span className="text-[11px] font-semibold tracking-wide text-[var(--text-muted)]">
                  职业选手预设 · {playerPresets.length}
                </span>
                <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent-text)]">
                  快速切换
                </span>
              </div>
              <label className="mb-2 flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 focus-within:border-[var(--accent)]">
                <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                <input
                  type="search"
                  autoFocus
                  value={presetQuery}
                  onChange={(e) => setPresetQuery(e.target.value)}
                  placeholder="搜索选手名或标签…"
                  className="min-w-0 flex-1 bg-transparent text-xs outline-none"
                />
              </label>
              <div className="max-h-72 space-y-0.5 overflow-y-auto pr-0.5">
                {filteredPresets.length === 0 && (
                  <p className="px-2 py-4 text-center text-[11px] text-[var(--text-muted)]">没有匹配的选手预设</p>
                )}
                {filteredPresets.map((p) => {
                  const selected = p.id === activePlayerId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onSelectPlayer(p.id);
                        setFlyoutOpen(false);
                        setPresetQuery('');
                      }}
                      className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors ${
                        selected ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <PresetMiniAvatar player={p} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-[var(--text-primary)]">{p.name}</span>
                        <span className="block truncate text-[10px] text-[var(--text-muted)]">{p.tag}</span>
                      </span>
                      {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />}
                    </button>
                  );
                })}
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>

        {wrapTip(
          applyingVisuals ? '正在切换画面设置…' : `一键切换${shortName}画面设置`,
          <button
            type="button"
            onClick={onApplyVisuals}
            disabled={applyingVisuals}
            className={`gemini-pill-gradient flex cursor-pointer items-center text-[var(--accent-fg)] shadow-sm transition-[opacity,box-shadow,scale] hover:opacity-95 disabled:opacity-65 ${
              focusMode ? 'h-8 w-8 justify-center rounded-2xl p-0' : 'w-full gap-2 rounded-2xl px-3 py-1.5 text-left'
            }`}
          >
            <Sparkles className={`h-4 w-4 shrink-0 ${applyingVisuals ? 'animate-spin' : ''}`} />
            {!focusMode && (
              <div className="min-w-0">
                <div className="break-all text-xs font-semibold leading-tight">
                  {applyingVisuals ? '正在切换画面设置…' : `一键切换${shortName}画面设置`}
                </div>
                <div className="truncate text-[10px]">
                  {dateHint ? `${!available.length ? '未收录画面' : missing.length ? '部分缺失' : '画面设置'} · ${dateHint}`
                    : !available.length ? '暂未收录画面配置' : missing.length ? '部分缺失（点击查看）' : '画质 CFG + 启动项 + N 卡'}
                </div>
              </div>
            )}
          </button>,
        )}

        {focusMode ? (
          onOpenCommandPalette && wrapTip(
            '全局搜索与命令 (⌘K)',
            <button
              type="button"
              onClick={onOpenCommandPalette}
              aria-label="打开全局命令面板"
              className="sidebar-clear-ctrl flex h-8 w-8 cursor-pointer items-center justify-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--accent)] transition-[color,background-color,border-color,transform] hover:border-[var(--accent)]"
            >
              <Search className="h-4 w-4" />
            </button>,
          )
        ) : (
          <label className="sidebar-clear-ctrl flex items-center gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs focus-within:border-[var(--accent)]">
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
        )}
      </div>

      {/* Navigation list with gliding active pill */}
      <nav
        className={`flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto pb-1 ${focusMode ? 'w-full items-center' : ''}`}
      >
        {!groups.length && !focusMode && <p role="status" className="px-3 py-2 text-xs text-[var(--text-muted)]">未找到功能，请换个关键词。</p>}
        {groups.map(({ title, items }, groupIdx) => (
          <section
            key={title}
            className={`flex flex-col gap-0.5 ${focusMode ? `w-full items-center ${groupIdx > 0 ? 'mt-1.5 border-t border-[var(--border-subtle)] pt-1.5' : ''}` : groupIdx > 0 ? 'mt-1.5' : ''}`}
          >
            {!focusMode && (
              <h2 className={`px-3 pb-0.5 text-[10px] font-semibold uppercase tracking-widest text-[var(--text-muted)] ${title === NAV_GROUPS[0].title ? 'sidebar-overview' : ''}`}>
                {title}
              </h2>
            )}
            {items.map((item) => {
              const Icon = item.icon;
              const isActive = active === item.id;
              return (
                <div key={item.id} className={focusMode ? 'flex justify-center' : 'w-full'}>
                  {wrapTip(
                    `${item.label} · ${item.desc}`,
                    <button
                      type="button"
                      title={focusMode ? undefined : `${item.label} · ${item.desc}`}
                      aria-current={isActive ? 'page' : undefined}
                      onPointerEnter={() => onPreload?.(item.id)}
                      onFocus={() => onPreload?.(item.id)}
                      onClick={() => navigate(item.id)}
                      className={`group relative flex cursor-pointer items-center transition-colors ${
                        isActive
                          ? 'sidebar-nav-active'
                          : 'hover:bg-black/[0.045] dark:hover:bg-white/[0.08]'
                      } ${
                        focusMode
                          ? 'h-9 w-9 justify-center rounded-2xl'
                          : 'w-full gap-2.5 rounded-xl px-2.5 py-1 text-left [@media(min-height:1040px)]:py-1.5'
                      }`}
                      style={{
                        color: isActive ? 'var(--accent-text)' : 'var(--text-secondary)',
                      }}
                    >
                      {isActive && (
                        <Pill
                          {...(!noMotion && { layoutId: 'sidebar-active-pill', transition: MOTION_SPRINGS.slide })}
                          className={`absolute inset-0 rounded-xl ${clearGlass ? 'sidebar-active-pill' : 'liquid-glass-lens'}`}
                        />
                      )}
                      <Icon className="sidebar-muted-icon relative z-10 h-[17px] w-[17px] shrink-0" />
                      {!focusMode && (
                        <div className="relative z-10 min-w-0">
                          <div className="truncate text-[13px] font-medium leading-tight">{item.label}</div>
                          <div className={`hidden truncate text-[10.5px] [@media(min-height:1040px)]:block ${isActive ? '' : 'text-[var(--text-muted)]'}`}>{item.desc}</div>
                        </div>
                      )}
                    </button>,
                  )}
                </div>
              );
            })}
          </section>
        ))}
      </nav>

      {/* Studio toggles: Clear glass, Floating & Focus mode */}
      <div className={`sidebar-actions mt-1.5 flex gap-1 border-t pt-2 ${focusMode ? 'w-full flex-col items-center' : 'w-full'}`} style={{ borderColor: 'var(--border-subtle)' }}>
        {wrapTip(
          clearGlass ? '切回磨砂玻璃' : '切换通透玻璃 (Clear glass)',
          <button
            type="button"
            aria-pressed={clearGlass}
            onClick={toggleClearGlass}
            className={`flex cursor-pointer items-center justify-center gap-1 rounded-xl border text-[11px] font-medium transition-colors ${
              focusMode ? 'h-8 w-8 p-0' : 'flex-1 px-1.5 py-1'
            }`}
            style={{
              borderColor: clearGlass ? 'var(--accent)' : 'var(--border-subtle)',
              backgroundColor: clearGlass ? 'var(--accent-soft)' : 'transparent',
              color: clearGlass ? 'var(--accent-text)' : 'var(--text-secondary)',
            }}
          >
            <Droplets className="h-3.5 w-3.5 shrink-0" />
            {!focusMode && <span>玻璃</span>}
          </button>,
        )}
        {wrapTip(
          floating ? '切回贴边栏 (Docked)' : '切换悬浮玻璃栏 (Floating)',
          <button
            type="button"
            aria-pressed={floating}
            onClick={toggleFloating}
            className={`flex cursor-pointer items-center justify-center gap-1 rounded-xl border text-[11px] font-medium transition-colors ${
              focusMode ? 'h-8 w-8 p-0' : 'flex-1 px-1.5 py-1'
            }`}
            style={{
              borderColor: floating ? 'var(--accent)' : 'var(--border-subtle)',
              backgroundColor: floating ? 'var(--accent-soft)' : 'transparent',
              color: floating ? 'var(--accent-text)' : 'var(--text-secondary)',
            }}
          >
            <Layers className="h-3.5 w-3.5 shrink-0" />
            {!focusMode && <span>悬浮</span>}
          </button>,
        )}
        {wrapTip(
          focusMode ? '展开侧边栏' : '专注模式 (收起为玻璃图标栏)',
          <button
            type="button"
            aria-pressed={focusMode}
            onClick={toggleFocusMode}
            className={`flex cursor-pointer items-center justify-center gap-1 rounded-xl border text-[11px] font-medium transition-colors ${
              focusMode ? 'h-8 w-8 p-0' : 'flex-1 px-1.5 py-1'
            }`}
            style={{
              borderColor: focusMode ? 'var(--accent)' : 'var(--border-subtle)',
              backgroundColor: focusMode ? 'var(--accent-soft)' : 'transparent',
              color: focusMode ? 'var(--accent-text)' : 'var(--text-secondary)',
            }}
          >
            {focusMode ? <PanelLeftOpen className="h-3.5 w-3.5 shrink-0" /> : <PanelLeftClose className="h-3.5 w-3.5 shrink-0" />}
            {!focusMode && <span>收起</span>}
          </button>,
        )}
      </div>

      {/* Bottom controls */}
      <div className={`sidebar-actions mt-1.5 flex flex-col gap-0 border-t pt-1 ${focusMode ? 'w-full items-center' : ''}`} style={{ borderColor: 'var(--border-subtle)' }}>
        {wrapTip(
          resolvedTheme === 'light' ? '切换黑夜模式' : '切换白天模式',
          <button
            type="button"
            onClick={onToggleTheme}
            className={`flex cursor-pointer items-center rounded-2xl text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] ${
              focusMode ? 'h-8 w-8 justify-center p-0' : 'w-full justify-between px-3 py-1'
            }`}
            style={{ color: 'var(--text-secondary)' }}
          >
            <span className="flex items-center gap-2.5">
              {resolvedTheme === 'light' ? <Sun className="h-4 w-4 shrink-0" /> : <Moon className="h-4 w-4 shrink-0" />}
              {!focusMode && (resolvedTheme === 'light' ? '白天模式' : '黑夜模式')}
            </span>
            {!focusMode && (
              <span className="rounded-full px-2 py-0.5 text-[10px]" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}>
                {themeMode === 'auto' ? '自动' : themeMode === 'system' ? '跟随系统' : '手动'}
              </span>
            )}
          </button>,
        )}

        {onOpenGuide && wrapTip(
          '新手引导',
          <button
            type="button"
            onClick={onOpenGuide}
            className={`flex cursor-pointer items-center rounded-2xl text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] ${
              focusMode ? 'h-8 w-8 justify-center p-0' : 'w-full justify-between px-3 py-1'
            }`}
            style={{ color: 'var(--text-secondary)' }}
          >
            <span className="flex items-center gap-2.5">
              <HelpCircle className="h-4 w-4 shrink-0" />
              {!focusMode && '新手引导'}
            </span>
          </button>,
        )}

        {onOpenFeedback && wrapTip(
          'Bug / 建议反馈',
          <button
            type="button"
            onClick={onOpenFeedback}
            className={`flex cursor-pointer items-center rounded-2xl text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] ${
              focusMode ? 'h-8 w-8 justify-center p-0' : 'w-full justify-between px-3 py-1'
            }`}
            style={{ color: 'var(--text-secondary)' }}
          >
            <span className="flex items-center gap-2.5">
              <MessageSquareWarning className="h-4 w-4 shrink-0" />
              {!focusMode && 'Bug / 建议反馈'}
            </span>
          </button>,
        )}

        {onCheckAndDownloadUpdate && wrapTip(
          latestAvailableVersion ? `一键更新 v${latestAvailableVersion}` : '检测并自动更新',
          <button
            type="button"
            disabled={checkingAppUpdate}
            onClick={onCheckAndDownloadUpdate}
            className={`flex cursor-pointer items-center rounded-2xl text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-65 ${
              focusMode ? 'h-8 w-8 justify-center p-0' : 'w-full justify-between px-3 py-1'
            }`}
            style={{
              color: latestAvailableVersion ? 'var(--accent-text)' : 'var(--text-secondary)',
              backgroundColor: latestAvailableVersion ? 'var(--accent-soft)' : 'transparent',
            }}
          >
            <span className="flex items-center gap-2.5">
              <RefreshCw className={`h-4 w-4 shrink-0 ${checkingAppUpdate ? 'animate-spin' : ''}`} />
              {!focusMode && (checkingAppUpdate
                ? '正在更新中…'
                : latestAvailableVersion
                  ? `一键更新 v${latestAvailableVersion}`
                  : '检测并自动更新')}
            </span>
            {!focusMode && latestAvailableVersion && !checkingAppUpdate && (
              <span
                className="rounded-full px-1.5 py-0.5 font-mono text-[9.5px] font-semibold"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                NEW
              </span>
            )}
          </button>,
        )}

        {wrapTip(
          '设置与动态同步',
          <button
            type="button"
            onClick={onOpenSettings}
            className={`relative flex cursor-pointer items-center rounded-2xl text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] ${
              focusMode ? 'h-8 w-8 justify-center p-0' : 'w-full justify-between px-3 py-1'
            }`}
            style={{ color: 'var(--text-secondary)' }}
          >
            <span className="flex items-center gap-2.5">
              <Settings className="h-4 w-4 shrink-0" />
              {!focusMode && '设置与动态同步'}
            </span>
            {hasPresetUpdate && (
              <span className={`h-2 w-2 rounded-full ${focusMode ? 'absolute right-1.5 top-1.5' : ''}`} style={{ backgroundColor: 'var(--accent)' }} />
            )}
          </button>,
        )}

        {!focusMode && (
          <div className="px-3 pt-0.5 pb-1 text-[10px] leading-tight" style={{ color: 'var(--text-muted)' }}>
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
        )}
      </div>
    </aside>
  );
}
