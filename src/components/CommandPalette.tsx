import { useEffect, useMemo, useRef, useState } from 'react';
import { Command, defaultFilter } from 'cmdk';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Radio,
  Volume2,
  Calculator,
  Crosshair,
  Gauge,
  Gift,
  Grid3X3,
  History,
  Megaphone,
  MessageSquareWarning,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Smartphone,
  Sun,
  MousePointerClick,
  Music,
  Pin,
  PinOff,
  Zap,
} from 'lucide-react';
import { NAV_GROUPS, type NavTab } from './Sidebar';
import type { MysteryToolTab } from '../pages/MysteryToolsPage';
import type { GraphicsSection } from '../pages/GraphicsHubPage';
import { getBuiltinAvatarUrl, type PlayerPresetProfile } from '../data/playerPresets';
import { PlayerAvatar } from './PlayerAvatar';

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigate: (tab: NavTab | 'nvidia') => void;
  onNavigateGraphics: (section: GraphicsSection) => void;
  onNavigateTool: (tool: MysteryToolTab) => void;
  onCheckUpdate: () => void;
  onToggleTheme: () => void;
  resolvedTheme: 'light' | 'dark';
  onToggleGameMode: () => void;
  manualGameMode: boolean;
  onOpenSettings: () => void;
  onOpenChangelog: () => void;
  onOpenFeedback: () => void;
  playerPresets: PlayerPresetProfile[];
  onSelectPlayer: (id: string) => void;
}

const TOOL_ITEMS: { id: MysteryToolTab; label: string; keywords: string; icon: typeof Gift }[] = [
  { id: 'crosshair', label: '神秘小工具 · 外置准星', keywords: '准星 十字 桌面 overlay crosshair kovaak', icon: Crosshair },
  { id: 'heirloom', label: '神秘小工具 · 传家宝 500 箱保底', keywords: '开箱 出金 出红 保底 pack heirloom', icon: Gift },
  { id: 'metals', label: '神秘小工具 · 金属与活动计算器', keywords: '充钱 制造金属 金币 里程碑 metals', icon: Calculator },
  { id: 'autoduck', label: '神秘小工具 · 倒地降音', keywords: '音量 击倒 autoduck', icon: Volume2 },
  { id: 'stream', label: '神秘小工具 · 直播工坊', keywords: 'OBS PNGTuber 皮套 手柄', icon: Radio },
  { id: 'death', label: '神秘小工具 · 死后自动刷抖音', keywords: '淘汰 抖音 摸鱼 douyin', icon: Smartphone },
  { id: 'soundboard', label: '神秘小工具 · 事件触发放歌 / 音效', keywords: '音效 放歌 bgm 击杀 阵亡 出红 出金 sound', icon: Music },
  { id: 'bolin', label: '神秘小工具 · bolin之声炸麦', keywords: '炸麦 麦克风 变声 失真 vb-cable', icon: Megaphone },
  { id: 'decibel', label: '神秘小工具 · 音量分贝检测', keywords: '分贝 噪音 底噪 峰值 dbfs spl', icon: Gauge },
  { id: 'mouse', label: '神秘小工具 · 鼠标断触 / 丢帧测试', keywords: '鼠标 断触 断点 丢帧 回报率 hz 双击 mouse', icon: MousePointerClick },
  { id: 'sensitivity', label: '神秘小工具 · 灵敏度换算', keywords: 'dpi sens edpi cm360', icon: Crosshair },
  { id: 'schulte', label: '神秘小工具 · 舒尔特方格热身', keywords: '热身 反应 注意力 schulte', icon: Grid3X3 },
];

const NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items);
const QUICK_FILTERS = ['画质', '选手', '工具', '系统'] as const;
const PIN_KEY = 'apex-studio-palette-pins-v1';

function loadPins(): NavTab[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PIN_KEY) ?? '[]');
    if (Array.isArray(saved)) {
      return NAV_ITEMS.filter((item) => saved.includes(item.id)).map((item) => item.id);
    }
  } catch {
    // Storage may be unavailable in a restricted WebView.
  }
  return [];
}

function presetValue(p: PlayerPresetProfile) {
  return `选手 预设 ${p.name} ${p.tag} ${p.id}`;
}

const groupCls =
  'mt-1 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-[var(--text-muted)]';

const itemCls =
  'flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-xs text-[var(--text-secondary)] transition-colors aria-selected:bg-[var(--accent-soft)] aria-selected:text-[var(--accent-text)]';

export function CommandPalette({
  open,
  onOpenChange,
  onNavigate,
  onNavigateGraphics,
  onNavigateTool,
  onCheckUpdate,
  onToggleTheme,
  resolvedTheme,
  onToggleGameMode,
  manualGameMode,
  onOpenSettings,
  onOpenChangelog,
  onOpenFeedback,
  playerPresets,
  onSelectPlayer,
}: CommandPaletteProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [pins, setPins] = useState(loadPins);
  const presetItems = useMemo(() => {
    if (!query) return playerPresets.slice(0, 12);
    // Rank the full library with cmdk's scorer before limiting mounted rows.
    return playerPresets
      .map((preset) => ({ preset, score: defaultFilter(presetValue(preset), query) }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 12)
      .map(({ preset }) => preset);
  }, [playerPresets, query]);

  function togglePin(id: NavTab) {
    const next = pins.includes(id) ? pins.filter((tab) => tab !== id) : [...pins, id];
    setPins(next);
    try {
      localStorage.setItem(PIN_KEY, JSON.stringify(next));
    } catch {
      // Keep the current palette usable even without storage.
    }
    inputRef.current?.focus();
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (open && e.key === 'Escape') {
        e.preventDefault();
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  const run = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  function renderPage(item: (typeof NAV_ITEMS)[number]) {
    const Icon = item.icon;
    const pinned = pins.includes(item.id);
    const PinIcon = pinned ? PinOff : Pin;
    const pinLabel = `${pinned ? '取消置顶' : '置顶'}「${item.label}」`;
    return (
      <Command.Item
        key={item.id}
        value={`${item.label} ${item.desc} ${item.id}`}
        className={itemCls}
        onSelect={() => run(() => onNavigate(item.id))}
      >
        <Icon className="h-4 w-4 shrink-0" />
        <span className="shrink-0 font-medium">{item.label}</span>
        <span className="ml-auto truncate text-[11px] opacity-65">{item.desc}</span>
        <button
          type="button"
          title={pinLabel}
          aria-label={pinLabel}
          aria-pressed={pinned}
          className="shrink-0 cursor-pointer rounded-md p-1 hover:bg-[var(--bg-hover)] aria-pressed:text-[var(--accent-text)]"
          onMouseDown={(e) => e.preventDefault()}
          onKeyDown={(e) => { if (e.key === 'Enter') e.stopPropagation(); }}
          onClick={(e) => {
            e.stopPropagation();
            togglePin(item.id);
          }}
        >
          <PinIcon className="h-3.5 w-3.5" />
        </button>
      </Command.Item>
    );
  }

  return (
    <AnimatePresence>
      {open && (
        <div data-glass-skip="" className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.08 }}
            onClick={() => onOpenChange(false)}
            className="absolute inset-0 bg-black/35 backdrop-blur-[4px]"
          />
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.09, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 bg-[var(--bg-canvas)] w-full max-w-xl overflow-hidden rounded-[24px] border shadow-2xl"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            <Command
              label="全局快速搜索与命令"
              className="flex max-h-[80vh] flex-col"
              loop
            >
              <div
                className="flex items-center gap-2.5 border-b px-4 py-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
                <Command.Input
                  ref={inputRef}
                  autoFocus
                  value={query}
                  onValueChange={setQuery}
                  placeholder="搜索页面、小工具、选手预设或操作…"
                  className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-[var(--text-muted)]"
                  style={{ color: 'var(--text-primary)' }}
                />
                <kbd
                  className="rounded-md border px-1.5 py-0.5 font-mono text-[11px]"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-muted)',
                  }}
                >
                  ESC
                </kbd>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-subtle)] px-4 py-2 text-[11px]">
                {QUICK_FILTERS.map((filter) => (
                  <button
                    key={filter}
                    type="button"
                    aria-pressed={query === filter}
                    className="cursor-pointer rounded-full border border-[var(--border-subtle)] px-2.5 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent-text)]"
                    onKeyDown={(e) => { if (e.key === 'Enter') e.stopPropagation(); }}
                    onClick={() => {
                      setQuery(query === filter ? '' : filter);
                      inputRef.current?.focus();
                    }}
                  >
                    {filter}
                  </button>
                ))}
                <span className="ml-auto text-[var(--text-muted)]">Ctrl+K 开关 · ↑↓ 选择 · Enter 确认</span>
              </div>

              <Command.List className="min-h-0 max-h-[56vh] overflow-y-auto p-2">
                <Command.Empty className="px-3 py-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  没有找到匹配项，换个关键词试试
                </Command.Empty>

                {pins.length > 0 && (
                  <Command.Group heading="已置顶" className={groupCls}>
                    {NAV_ITEMS.filter((item) => pins.includes(item.id)).map(renderPage)}
                  </Command.Group>
                )}

                <Command.Group heading="快捷操作" className={groupCls}>
                  <Command.Item value="检测并自动更新 check update" className={itemCls} onSelect={() => run(onCheckUpdate)}>
                    <RefreshCw className="h-4 w-4 shrink-0" />
                    <span className="font-medium">检测并自动更新</span>
                  </Command.Item>
                  <Command.Item value="切换白天黑夜主题 theme dark light" className={itemCls} onSelect={() => run(onToggleTheme)}>
                    {resolvedTheme === 'light' ? <Moon className="h-4 w-4 shrink-0" /> : <Sun className="h-4 w-4 shrink-0" />}
                    <span className="font-medium">切换到{resolvedTheme === 'light' ? '黑夜模式' : '白天模式'}</span>
                  </Command.Item>
                  <Command.Item value="低占用省帧模式 game mode fps" className={itemCls} onSelect={() => run(onToggleGameMode)}>
                    <Zap className="h-4 w-4 shrink-0" />
                    <span className="font-medium">{manualGameMode ? '关闭手动省帧模式' : '开启低占用省帧模式'}</span>
                  </Command.Item>
                  <Command.Item value="打开设置 settings api key" className={itemCls} onSelect={() => run(onOpenSettings)}>
                    <Settings className="h-4 w-4 shrink-0" />
                    <span>打开设置与动态同步</span>
                  </Command.Item>
                  <Command.Item value="版本更新日志 changelog" className={itemCls} onSelect={() => run(onOpenChangelog)}>
                    <History className="h-4 w-4 shrink-0" />
                    <span>查看版本更新日志</span>
                  </Command.Item>
                  <Command.Item value="bug 建议反馈 feedback" className={itemCls} onSelect={() => run(onOpenFeedback)}>
                    <MessageSquareWarning className="h-4 w-4 shrink-0" />
                    <span>Bug / 建议反馈</span>
                  </Command.Item>
                </Command.Group>

                <Command.Group heading="页面导航" className={groupCls}>
                  {NAV_ITEMS.filter((item) => !pins.includes(item.id)).map(renderPage)}
                  <Command.Item
                    value="画质 N卡 3D 优化 驱动 锐化 nvidia nip nis"
                    className={itemCls}
                    onSelect={() => run(() => onNavigateGraphics('nvidia'))}
                  >
                    <Zap className="h-4 w-4 shrink-0" />
                    <span className="font-medium">画质 · N 卡 3D 优化 / NIS 锐化</span>
                  </Command.Item>
                </Command.Group>

                <Command.Group heading="神秘小工具直达" className={groupCls}>
                  {TOOL_ITEMS.map(({ id, label, keywords, icon: Icon }) => (
                    <Command.Item
                      key={id}
                      value={`${label} ${keywords}`}
                      className={itemCls}
                      onSelect={() => run(() => onNavigateTool(id))}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{label}</span>
                    </Command.Item>
                  ))}
                </Command.Group>

                {presetItems.length > 0 && (
                  <Command.Group heading="切换主播 / 职业选手参考预设" className={groupCls}>
                    {presetItems.map((p) => {
                      const builtin = getBuiltinAvatarUrl(p.id);
                      const avatarUrl = p.photoUrl || (builtin ? import.meta.env.BASE_URL + builtin : undefined);
                      return (
                        <Command.Item
                          key={p.id}
                          value={presetValue(p)}
                          className={itemCls}
                          onSelect={() => run(() => onSelectPlayer(p.id))}
                        >
                          <PlayerAvatar name={p.name} avatarUrl={avatarUrl} size="xs" rounded="full" className="h-5 w-5" />
                          <span className="font-medium">{p.name}</span>
                          <span className="ml-auto text-[11px] opacity-65">{p.tag}</span>
                        </Command.Item>
                      );
                    })}
                  </Command.Group>
                )}
              </Command.List>
            </Command>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
