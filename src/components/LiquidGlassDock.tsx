import { motion } from 'framer-motion';
import {
  SlidersHorizontal,
  Terminal,
  Keyboard,
  Database,
  Trophy,
  Newspaper,
  Map as MapIcon,
  TrendingUp,
  Cpu,
  Zap,
  Sun,
  Moon,
  Settings,
} from 'lucide-react';
import { NavTab } from './Sidebar';

interface LiquidGlassDockProps {
  active: NavTab;
  onSelect: (tab: NavTab) => void;
  resolvedTheme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  hasUpdate: boolean;
}

const DOCK_ITEMS: { id: NavTab; label: string; icon: typeof Cpu }[] = [
  { id: 'video', label: '画质 CFG', icon: SlidersHorizontal },
  { id: 'launch', label: '启动项', icon: Terminal },
  { id: 'keybinds', label: '键位预设', icon: Keyboard },
  { id: 'prodb', label: '选手库', icon: Database },
  { id: 'matches', label: '赛场', icon: Trophy },
  { id: 'news', label: '资讯', icon: Newspaper },
  { id: 'maps', label: '地图/服', icon: MapIcon },
  { id: 'stats', label: '战绩追分', icon: TrendingUp },
  { id: 'nvidia', label: 'N 卡', icon: Cpu },
  { id: 'system', label: '系统优化', icon: Zap },
];

export function LiquidGlassDock({
  active,
  onSelect,
  resolvedTheme,
  onToggleTheme,
  onOpenSettings,
  hasUpdate,
}: LiquidGlassDockProps) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-4 lg:pl-68">
      <nav
        aria-label="液态玻璃快捷导航"
        className="liquid-glass-pill pointer-events-auto flex items-center gap-1 rounded-full px-2 py-1.5"
      >
        {DOCK_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              title={item.label}
              className="group relative flex h-10 cursor-pointer items-center justify-center rounded-full px-3 transition-colors"
              style={{
                color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              {isActive && (
                <motion.div
                  layoutId="liquid-dock-lens"
                  transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                  className="liquid-glass-lens absolute inset-0 rounded-full"
                />
              )}
              <Icon
                className="relative z-10 h-[18px] w-[18px] transition-transform duration-150 group-hover:scale-110"
                strokeWidth={isActive ? 2.2 : 1.85}
                style={{ color: isActive ? 'var(--accent)' : undefined }}
              />
              {isActive && (
                <span
                  className="relative z-10 ml-1.5 hidden text-[11.5px] font-semibold tracking-tight sm:inline"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {item.label}
                </span>
              )}
            </button>
          );
        })}

        <div
          className="mx-1 h-5 w-px shrink-0"
          style={{ backgroundColor: 'var(--border-strong)' }}
        />

        <button
          type="button"
          onClick={onToggleTheme}
          title={resolvedTheme === 'light' ? '切换黑夜模式' : '切换白天模式'}
          className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-secondary)' }}
        >
          {resolvedTheme === 'light' ? <Moon className="h-[17px] w-[17px]" /> : <Sun className="h-[17px] w-[17px]" />}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title="设置与更新端口"
          className="relative flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <Settings className="h-[17px] w-[17px]" />
          {hasUpdate && (
            <span
              className="absolute right-2 top-2 h-2 w-2 rounded-full ring-2 ring-[var(--bg-card)]"
              style={{ backgroundColor: 'var(--accent)' }}
            />
          )}
        </button>
      </nav>
    </div>
  );
}
