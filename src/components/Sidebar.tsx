import { ApexRail } from './ApexRail';
import {
  Suspense,
  cloneElement,
  lazy,
  useCallback,
  useMemo,
  useState,
  type PointerEvent,
} from 'react';
import * as Popover from '@radix-ui/react-popover';
import { motion } from 'framer-motion';
import { useMotionDisabled } from '../hooks/useMotionDisabled';
import { MOTION_SPRINGS } from '../lib/motion';
import { useGlassDisabled } from './liquid-glass/glass-surface';
import type { GlassOptics } from './liquid-glass/glass-layer';
import { BorderBeam } from './fx/BorderBeam';
import { Spotlight } from './fx/Spotlight';
import { AnimatedShinyText } from './fx/AnimatedShinyText';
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
  Database,
  Trophy,
  Newspaper,
  Server,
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
  X,
} from 'lucide-react';
import { ThemeMode } from '../hooks/useTheme';
import { getBuiltinAvatarUrl, getPlayerSwitchPlan, PlayerPresetProfile } from '../data/playerPresets';
import { APP_VERSION } from '../config/endpoints';
import { BrandIcon } from './BrandIcon';
import { PlayerAvatar } from './PlayerAvatar';
import { GlassTooltip } from './ui/GlassTooltip';

const LazyGlassLayer = lazy(() =>
  import('./liquid-glass/glass-layer').then((m) => ({ default: m.GlassLayer })),
);

const SIDEBAR_OPTICS: GlassOptics = {
  bendMode: 'bezel',
  bendDepth: 0.34,
  refraction: 1.5,
  dispersion: 0.12,
  zoom: 1.02,
  rimShine: 0.42,
  saturation: 1.15,
  light: 0.24,
  mirror: 0.24,
  borderAlpha: 0,
  outlineAlpha: 0,
  shadow: 0.78,
  dark: { tintColor: '#12151f', tint: 0.28 },
};

export type NavTab = 'home' | 'video' | 'launch' | 'keybinds' | 'prodb' | 'matches' | 'news' | 'maps' | 'stats' | 'system' | 'r5' | 'tools' | 'warmup';

const LS_CLEAR_GLASS = 'apex-studio-sidebar-clear-glass';
const LS_FOCUS_MODE = 'apex-studio-sidebar-focus-mode';
const LS_QUAY = 'apex-studio-quay';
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
      { id: 'home', label: '主页', desc: '常用功能一眼直达', icon: Home },
    ],
  },
  {
    title: '优化与设置',
    items: [
      { id: 'video', label: '画质与调色', desc: '高帧画质 · 画面色彩增强', icon: SlidersHorizontal },
      { id: 'launch', label: '启动项设置', desc: '分辨率 / 视野 / 跳过片头', icon: Terminal },
      { id: 'keybinds', label: '键位备份', desc: '键鼠、手柄键位一键备份', icon: Keyboard },
      { id: 'system', label: '系统减负', desc: '防掉帧 · 清理拖慢项', icon: Zap },
    ],
  },
  {
    title: '数据与社区',
    items: [
      { id: 'stats', label: '战绩与追分', desc: '排位掉分/上分自动记录', icon: TrendingUp },
      { id: 'maps', label: '地图与延迟', desc: '当前地图轮换与各服测速', icon: MapIcon },
      { id: 'r5', label: 'R5 练枪服', desc: '社区练枪服与官服键位同步', icon: Server },
      { id: 'tools', label: '实用小工具', desc: '保底 · 灵敏度 · 准星 · 娱乐', icon: Sparkles },
      { id: 'prodb', label: '职业选手库', desc: '选手参数、外设与直播间', icon: Database },
      { id: 'matches', label: '赛事积分榜', desc: '职业赛赛程与积分', icon: Trophy },
      { id: 'news', label: '版本与武器榜', desc: '武器强度、传奇胜率与更新', icon: Newspaper },
    ],
  },
];

const RAIL_ITEMS = NAV_GROUPS.flatMap((group) => group.items);

function PresetMiniAvatar({ player, size = 'sm' }: { player?: PlayerPresetProfile; size?: 'sm' | 'md' }) {
  const builtin = player ? getBuiltinAvatarUrl(player.id) : undefined;
  const avatarUrl = player?.photoUrl || (builtin ? import.meta.env.BASE_URL + builtin : undefined);
  const dim = size === 'md' ? 'h-7 w-7' : 'h-5 w-5';
  return (
    <PlayerAvatar
      name={player?.name || '选手'}
      avatarUrl={avatarUrl}
      size={size === 'md' ? 'sm' : 'xs'}
      rounded="full"
      className={`${dim} ring-1 ring-[var(--border-subtle)]`}
    />
  );
}

const canHover = typeof window !== 'undefined' ? window.matchMedia('(hover: hover)') : null;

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
  const noMotion = useMotionDisabled();
  const glassDisabled = useGlassDisabled();
  const Pill = noMotion ? 'div' : motion.div;

  const [query, setQuery] = useState('');
  const [presetQuery, setPresetQuery] = useState('');
  const [flyoutOpen, setFlyoutOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [hoveredTab, setHoveredTab] = useState<NavTab | null>(null);
  const [clearGlass, setClearGlass] = useState(() => readBoolPref(LS_CLEAR_GLASS, true));
  const [floating, setFloating] = useState(() => readBoolPref(LS_FLOATING, true));
  const [quayMode, setQuayMode] = useState(() => readBoolPref(LS_QUAY, clearGlass && floating));
  const [focusMode, setFocusMode] = useState(() => readBoolPref(LS_FOCUS_MODE, quayMode));

  const switchQuay = (enabled: boolean) => {
    setAppearanceOpen(false);
    setFlyoutOpen(false);
    setQuayMode(enabled);
    writeBoolPref(LS_QUAY, enabled);
    // Make the full preset controls available immediately when switching back.
    setFocusMode(enabled);
    writeBoolPref(LS_FOCUS_MODE, enabled);
  };

  const useWebGLGlass = !glassDisabled && clearGlass && floating;

  const trackSpot = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (noMotion || event.pointerType === 'touch' || !canHover?.matches) return;
      const el = event.currentTarget;
      const bounds = el.getBoundingClientRect();
      el.style.setProperty('--spot-x', `${event.clientX - bounds.left}px`);
      el.style.setProperty('--spot-y', `${event.clientY - bounds.top}px`);
    },
    [noMotion],
  );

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
    setFocusMode(!focusMode);
    writeBoolPref(LS_FOCUS_MODE, !focusMode);
  };

  const term = query.toLowerCase().replace(/\s/g, '');
  const groups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) =>
      [item.label, item.desc, item.id, group.title].some((value) =>
        value.toLowerCase().replace(/\s/g, '').includes(term),
      ),
    ),
  })).filter((group) => group.items.length);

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
    ? plan.freshnessWarning.startsWith('记录于')
      ? '记录较久'
      : '日期待确认'
    : '';

  const applySummary = dateHint
    ? `${!available.length ? '未收录画面' : missing.length ? '部分缺失' : '画质+启动项'} · ${dateHint}`
    : !available.length
      ? '暂未收录画面配置'
      : missing.length
        ? '部分缺失 · 点击查看'
        : '画质 + 启动项 + 显卡优化';

  const themeModeText = themeMode === 'auto' ? '自动' : themeMode === 'system' ? '跟随系统' : '手动';
  const themeTooltip = `${resolvedTheme === 'light' ? '切换黑夜模式' : '切换白天模式'}（当前：${themeModeText}）`;

  const wrapTip = (label: string, el: React.ReactElement, alwaysShow = false) =>
    alwaysShow || focusMode ? (
      <GlassTooltip content={label} placement={focusMode ? 'right' : 'top'} delay={120}>
        {cloneElement(el as React.ReactElement<React.AriaAttributes>, { 'aria-label': label })}
      </GlassTooltip>
    ) : (
      el
    );

  if (quayMode) {
    return (
      <ApexRail
        items={RAIL_ITEMS}
        active={active}
        compact={focusMode}
        onToggle={toggleFocusMode}
        onSelect={navigate}
        onPreload={onPreload}
        onSettings={onOpenSettings}
        onSearch={onOpenCommandPalette}
        theme={resolvedTheme}
        onToggleTheme={onToggleTheme}
        hasUpdate={hasPresetUpdate}
        onClassic={() => switchQuay(false)}
      />
    );
  }

  return (
    <aside
      data-glass-host={useWebGLGlass ? '' : undefined}
      data-state={`${active}-${focusMode ? 'rail' : 'full'}-${floating ? 'float' : 'dock'}-${resolvedTheme}`}
      data-clear-glass={clearGlass ? 'true' : 'false'}
      data-floating={floating ? 'true' : 'false'}
      data-focus-mode={focusMode ? 'true' : 'false'}
      className={`liquid-glass-sidebar sidebar-floating hidden shrink-0 flex-col px-2.5 py-2.5 lg:flex ${
        floating ? 'm-2.5 mt-0 rounded-[22px]' : 'liquid-glass-sidebar-docked'
      } ${clearGlass ? 'liquid-glass-sidebar-clear' : ''} ${
        focusMode ? 'liquid-glass-sidebar-focus items-center px-2' : ''
      }`}
    >
      {/* Real bilalgursen/liquid-glass WebGL2 bezel refraction layer (zero-idle, disabled in game-mode) */}
      {useWebGLGlass && (
        <Suspense fallback={null}>
          <LazyGlassLayer
            material="clear"
            surface="liquid"
            backdrop=".gemini-ambient"
            except="main, nav[aria-label='液态玻璃快捷导航'], [data-glass-skip], [role='dialog']"
            live={false}
            swell={false}
            pull={false}
            blur={1.8}
            tint={0.18}
            optics={SIDEBAR_OPTICS}
          />
        </Suspense>
      )}
      {useWebGLGlass && (
        <div aria-hidden="true" className="sidebar-mist pointer-events-none absolute rounded-[16px]" />
      )}

      {/* 1. Brand Header + Inline Collapse Toggle */}
      <div
        className={`relative z-10 mb-2 flex items-center ${
          focusMode ? 'w-full flex-col gap-1.5' : 'justify-between gap-1.5 px-1'
        }`}
      >
        <button
          type="button"
          onClick={() => onSelect('home')}
          title="返回主页"
          className={`flex min-w-0 cursor-pointer items-center rounded-xl text-left transition-colors hover:bg-[var(--bg-hover)] ${
            focusMode ? 'h-9 w-9 justify-center p-0' : 'flex-1 gap-2 px-1 py-1'
          }`}
        >
          <BrandIcon className="h-7 w-7 shrink-0 drop-shadow-sm" />
          {!focusMode && (
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span
                  className="truncate text-[14.5px] font-semibold tracking-tight"
                  style={{ color: 'var(--text-primary)' }}
                >
                  小水怪实验室
                </span>
                <AnimatedShinyText
                  className="px-1.5 py-0.5 font-mono text-[9.5px] font-semibold"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                >
                  v{APP_VERSION}
                </AnimatedShinyText>
              </div>
              <p className="truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                安全外置 · 不碰游戏内存
              </p>
            </div>
          )}
        </button>

        {wrapTip(
          focusMode ? '展开侧边栏' : '收起为图标栏 (专注模式)',
          <button
            type="button"
            aria-pressed={focusMode}
            onClick={toggleFocusMode}
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {focusMode ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>,
          true,
        )}
      </div>

      {/* 2. Unified Pro Preset + One-Click Apply Glass Card (Motion Primitives Spotlight + Magic UI BorderBeam) */}
      <div className={`relative z-10 mb-2 flex flex-col gap-1.5 ${focusMode ? 'w-full items-center' : ''}`}>
        <Popover.Root
          open={flyoutOpen}
          onOpenChange={(next) => {
            setFlyoutOpen(next);
            if (!next) setPresetQuery('');
          }}
        >
          {focusMode ? (
            <div className="flex flex-col items-center gap-1.5">
              <GlassTooltip
                content={!flyoutOpen ? `职业预设：${activePlayer ? `${activePlayer.name} (${activePlayer.tag})` : '请选择选手'}` : ''}
                placement="right"
                delay={120}
              >
                <Popover.Trigger asChild>
                  <button
                    type="button"
                    aria-label="打开职业选手预设浮层"
                    className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] transition-colors hover:bg-[var(--bg-hover)]"
                  >
                    <PresetMiniAvatar player={activePlayer} size="sm" />
                  </button>
                </Popover.Trigger>
              </GlassTooltip>

              {wrapTip(
                applyingVisuals ? '正在切换画面设置…' : `一键切换${shortName}画面设置`,
                <button
                  type="button"
                  onClick={onApplyVisuals}
                  disabled={applyingVisuals}
                  className="gemini-pill-gradient relative flex h-9 w-9 cursor-pointer items-center justify-center overflow-hidden rounded-xl text-[var(--accent-fg)] shadow-sm transition-[opacity,scale] hover:opacity-95 disabled:opacity-65"
                >
                  <BorderBeam />
                  <Sparkles className={`h-4 w-4 shrink-0 ${applyingVisuals ? 'animate-spin' : ''}`} />
                </button>,
                true,
              )}
            </div>
          ) : (
            <div
              onPointerMove={trackSpot}
              className="fx-card sidebar-preset-card relative overflow-hidden rounded-2xl border p-1.5"
            >
              {!noMotion && (
                <>
                  <Spotlight />
                  <Spotlight edge />
                </>
              )}
              <Popover.Trigger asChild>
                <button
                  type="button"
                  aria-label="打开职业选手预设浮层"
                  className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
                >
                  <PresetMiniAvatar player={activePlayer} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="truncate text-xs font-semibold leading-tight"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {activePlayer ? activePlayer.name : '请选择选手'}
                      </span>
                    </div>
                    <div className="truncate text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      {activePlayer?.tag ?? '点击切换参考预设'}
                    </div>
                  </div>
                  <ChevronRight
                    className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${
                      flyoutOpen ? 'rotate-90 text-[var(--accent-text)]' : ''
                    }`}
                  />
                </button>
              </Popover.Trigger>

              <button
                type="button"
                onClick={onApplyVisuals}
                disabled={applyingVisuals}
                className="gemini-pill-gradient relative mt-1 flex w-full cursor-pointer items-center gap-2 overflow-hidden rounded-xl px-2.5 py-1.5 text-left text-[var(--accent-fg)] shadow-sm transition-[opacity,box-shadow,scale] hover:opacity-95 disabled:opacity-65"
              >
                <BorderBeam />
                <Sparkles className={`h-3.5 w-3.5 shrink-0 ${applyingVisuals ? 'animate-spin' : ''}`} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[11.5px] font-semibold leading-tight">
                    {applyingVisuals ? '正在切换画面设置…' : `一键切换 ${shortName}`}
                  </div>
                  <div className="truncate text-[9.5px] opacity-85">{applySummary}</div>
                </div>
              </button>
            </div>
          )}

          <Popover.Portal>
            <Popover.Content
              side="right"
              align="start"
              sideOffset={14}
              collisionPadding={16}
              className={`liquid-glass z-[115] w-72 overflow-hidden rounded-[22px] border p-2.5 text-xs shadow-2xl outline-none ${
                clearGlass ? 'liquid-glass-sidebar-clear' : ''
              }`}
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

        {/* 3. Compact Recessed Search / Command Palette Bar */}
        {focusMode ? (
          onOpenCommandPalette &&
          wrapTip(
            '全局搜索与命令 (⌘K)',
            <button
              type="button"
              onClick={onOpenCommandPalette}
              aria-label="打开全局命令面板"
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Search className="h-4 w-4" />
            </button>,
            true,
          )
        ) : (
          <label className="sidebar-search flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs transition-colors focus-within:border-[var(--accent)]">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <input
              type="search"
              aria-label="搜索功能"
              placeholder="搜索功能…"
              className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-[var(--text-muted)]"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Escape') setQuery('');
                if (e.key === 'Enter' && term && groups.length) navigate(groups[0].items[0].id);
              }}
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="清除搜索"
                className="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3 w-3" />
              </button>
            ) : (
              onOpenCommandPalette && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    onOpenCommandPalette();
                  }}
                  title="打开全局命令面板（Ctrl+K / ⌘K）"
                  className="shrink-0 cursor-pointer rounded-md border px-1.5 py-0.5 font-mono text-[9.5px] leading-none hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                >
                  ⌘K
                </button>
              )
            )}
          </label>
        )}
      </div>

      {/* 4. Navigation List with Gliding Hover Pill + Refractive Active Pill */}
      <nav
        aria-label="主导航"
        onPointerLeave={() => setHoveredTab(null)}
        className={`sidebar-nav-scroll relative z-10 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto pr-0.5 pb-1 ${
          focusMode ? 'w-full items-center pr-0' : ''
        }`}
      >
        {!groups.length && !focusMode && (
          <p role="status" className="px-3 py-4 text-center text-xs text-[var(--text-muted)]">
            未找到功能，请换个关键词。
          </p>
        )}
        {groups.map(({ title, items }, groupIdx) => (
          <section
            key={title}
            className={`flex flex-col gap-0.5 ${
              focusMode
                ? `w-full items-center ${groupIdx > 0 ? 'mt-1.5 border-t border-[var(--border-subtle)] pt-1.5' : ''}`
                : groupIdx > 0
                  ? 'mt-2.5'
                  : ''
            }`}
          >
            {!focusMode && title !== NAV_GROUPS[0].title && (
              <h2 className="px-2.5 pb-0.5 text-[11px] font-medium text-[var(--text-muted)] opacity-85">
                {title}
              </h2>
            )}
            {items.map((item) => {
              const Icon = item.icon;
              const isActive = active === item.id;
              const isHovered = hoveredTab === item.id && !isActive;
              return (
                <div key={item.id} className={focusMode ? 'flex justify-center' : 'w-full'}>
                  {wrapTip(
                    `${item.label} · ${item.desc}`,
                    <button
                      type="button"
                      title={focusMode ? undefined : `${item.label} · ${item.desc}`}
                      aria-current={isActive ? 'page' : undefined}
                      onPointerEnter={() => {
                        setHoveredTab(item.id);
                        onPreload?.(item.id);
                      }}
                      onFocus={() => onPreload?.(item.id)}
                      onClick={() => navigate(item.id)}
                      className={`group relative flex cursor-pointer items-center transition-colors ${
                        isActive ? 'sidebar-nav-active' : ''
                      } ${
                        focusMode
                          ? 'h-9 w-9 justify-center rounded-xl'
                          : 'w-full gap-2.5 rounded-xl px-2.5 py-[7px] text-left'
                      }`}
                      style={{
                        color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                      }}
                    >
                      {isHovered && (
                        <Pill
                          {...(!noMotion && {
                            layoutId: 'sidebar-hover-pill',
                            transition: MOTION_SPRINGS.slide,
                          })}
                          aria-hidden="true"
                          className="sidebar-hover-pill pointer-events-none absolute inset-0 rounded-xl"
                        />
                      )}
                      {isActive && (
                        <Pill
                          {...(!noMotion && {
                            layoutId: 'sidebar-active-pill',
                            transition: MOTION_SPRINGS.slide,
                          })}
                          aria-hidden="true"
                          className={`pointer-events-none absolute inset-0 rounded-xl ${
                            clearGlass ? 'sidebar-active-pill' : 'liquid-glass-lens'
                          }`}
                        />
                      )}
                      <Icon
                        className="sidebar-muted-icon relative z-10 h-[16px] w-[16px] shrink-0"
                        strokeWidth={isActive ? 2.15 : 1.8}
                      />
                      {!focusMode && (
                        <div className="relative z-10 min-w-0 flex-1">
                          <div className="truncate text-[13px] font-medium leading-tight">{item.label}</div>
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

      {/* 5. Compact Bottom Utility Dock (Reclaims ~160px for navigation) */}
      <div
        className={`relative z-10 mt-1.5 flex flex-col gap-1.5 border-t pt-2 ${
          focusMode ? 'w-full items-center' : 'w-full'
        }`}
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        {/* Highlighted update banner pill only when a new version is available */}
        {!focusMode && onCheckAndDownloadUpdate && latestAvailableVersion && (
          <button
            type="button"
            disabled={checkingAppUpdate}
            onClick={onCheckAndDownloadUpdate}
            className="relative flex w-full cursor-pointer items-center justify-between overflow-hidden rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors hover:opacity-95 disabled:opacity-65"
            style={{
              borderColor: 'var(--accent)',
              backgroundColor: 'var(--accent-soft)',
              color: 'var(--accent-text)',
            }}
          >
            <BorderBeam />
            <span className="flex min-w-0 items-center gap-2">
              <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${checkingAppUpdate ? 'animate-spin' : ''}`} />
              <span className="truncate">
                {checkingAppUpdate ? '正在更新中…' : `一键更新 v${latestAvailableVersion}`}
              </span>
            </span>
            {!checkingAppUpdate && (
              <span
                className="shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[9px] font-semibold"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                NEW
              </span>
            )}
          </button>
        )}

        {/* Single-row Glass Utility Toolbar (expanded) or compact stack (focus mode) */}
        <div
          className={`sidebar-utility-dock flex items-center ${
            focusMode
              ? 'flex-col gap-1'
              : 'justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-1'
          }`}
        >
          {wrapTip(
            themeTooltip,
            <button
              type="button"
              onClick={onToggleTheme}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {resolvedTheme === 'light' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>,
            true,
          )}

          {onOpenGuide &&
            wrapTip(
              '新手引导',
              <button
                type="button"
                onClick={onOpenGuide}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <HelpCircle className="h-4 w-4" />
              </button>,
              true,
            )}

          {onOpenFeedback &&
            wrapTip(
              'Bug / 建议反馈',
              <button
                type="button"
                onClick={onOpenFeedback}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <MessageSquareWarning className="h-4 w-4" />
              </button>,
              true,
            )}

          {onCheckAndDownloadUpdate &&
            wrapTip(
              latestAvailableVersion ? `一键更新 v${latestAvailableVersion}` : '检测并自动更新',
              <button
                type="button"
                disabled={checkingAppUpdate}
                onClick={onCheckAndDownloadUpdate}
                className="relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-60"
                style={latestAvailableVersion ? { color: 'var(--accent-text)' } : undefined}
              >
                <RefreshCw className={`h-4 w-4 ${checkingAppUpdate ? 'animate-spin' : ''}`} />
                {latestAvailableVersion && !checkingAppUpdate && (
                  <span
                    className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: 'var(--accent)' }}
                  />
                )}
              </button>,
              true,
            )}

          {wrapTip(
            '设置与动态同步',
            <button
              type="button"
              onClick={onOpenSettings}
              className="relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Settings className="h-4 w-4" />
              {hasPresetUpdate && (
                <span
                  className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: 'var(--accent)' }}
                />
              )}
            </button>,
            true,
          )}
        </div>

        {/* Version + Compact Glass Appearance Popover */}
        {!focusMode && (
          <div
            className="flex items-center justify-between gap-1 px-1.5 text-[10px]"
            style={{ color: 'var(--text-muted)' }}
          >
            <div className="min-w-0 truncate">
              <button
                type="button"
                onClick={onOpenChangelog}
                className="cursor-pointer font-mono underline decoration-dotted hover:text-[var(--accent-text)]"
                title="点击查看版本更新日志"
              >
                v{APP_VERSION}
              </button>
              <span
                className="mx-1 opacity-50"
                aria-hidden="true"
              >
                ·
              </span>
              <span title="无名参数致谢：B 站 iHateTheWorld · MIT 开源">
                致谢 iHateTheWorld
              </span>
            </div>

            <Popover.Root open={appearanceOpen} onOpenChange={setAppearanceOpen}>
              <GlassTooltip content="侧边栏外观（通透玻璃 / 悬浮）" placement="top" delay={140}>
                <Popover.Trigger asChild>
                  <button
                    type="button"
                    aria-label="侧边栏外观设置"
                    className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Droplets className="h-3.5 w-3.5" />
                  </button>
                </Popover.Trigger>
              </GlassTooltip>
              <Popover.Portal>
                <Popover.Content
                  side="top"
                  align="end"
                  sideOffset={10}
                  collisionPadding={12}
                  className={`liquid-glass z-[115] w-52 rounded-2xl border p-2 text-xs shadow-xl outline-none ${
                    clearGlass ? 'liquid-glass-sidebar-clear' : ''
                  }`}
                  style={{
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <div className="mb-1.5 px-2 text-[10.5px] font-semibold text-[var(--text-muted)]">
                    侧边栏材质与布局
                  </div>
                  <div className="flex flex-col gap-1">
                    <button
                      type="button"
                      onClick={() => switchQuay(true)}
                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                    >
                      <PanelLeftClose className="h-3.5 w-3.5" />
                      切换至轻量玻璃侧栏
                    </button>
                    <button
                      type="button"
                      aria-pressed={clearGlass}
                      onClick={toggleClearGlass}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
                    >
                      <span className="flex items-center gap-2">
                        <Droplets className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                        <span>液态通透玻璃</span>
                      </span>
                      <span
                        className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          backgroundColor: clearGlass ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                          color: clearGlass ? 'var(--accent-text)' : 'var(--text-muted)',
                        }}
                      >
                        {clearGlass ? '开' : '关'}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={floating}
                      onClick={toggleFloating}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
                    >
                      <span className="flex items-center gap-2">
                        <Layers className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                        <span>悬浮玻璃栏</span>
                      </span>
                      <span
                        className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          backgroundColor: floating ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                          color: floating ? 'var(--accent-text)' : 'var(--text-muted)',
                        }}
                      >
                        {floating ? '开' : '关'}
                      </span>
                    </button>
                  </div>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          </div>
        )}
      </div>
    </aside>
  );
}
