import { motion } from 'framer-motion';
import { Fragment } from 'react';
import { Sun, Moon, Settings } from 'lucide-react';
import { NAV_GROUPS, type NavTab } from './Sidebar';
import { MOTION_SPRINGS } from '../lib/motion';

interface LiquidGlassDockProps {
  active: NavTab;
  onSelect: (tab: NavTab) => void;
  onPreload?: (tab: NavTab) => void;
  resolvedTheme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  hasUpdate: boolean;
}

export function LiquidGlassDock({
  active,
  onSelect,
  onPreload,
  resolvedTheme,
  onToggleTheme,
  onOpenSettings,
  hasUpdate,
}: LiquidGlassDockProps) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-4 lg:pl-74">
      <nav
        aria-label="液态玻璃快捷导航"
        className="liquid-glass-pill pointer-events-auto flex w-full max-w-full sm:w-auto items-center gap-0 rounded-full px-2 sm:gap-1.5 md:gap-2 py-1.5"
      >
        {NAV_GROUPS.map(({ title, items }, index) => (
          <Fragment key={title}>
            {index > 0 && (
              <div aria-hidden="true" className="h-5 w-px shrink-0 bg-[var(--border-subtle)] sm:mx-1" />
            )}
            {items.map((item) => {
              const Icon = item.icon;
              const isActive = active === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onPointerEnter={() => onPreload?.(item.id)}
                  onFocus={() => onPreload?.(item.id)}
                  onClick={() => onSelect(item.id)}
                  title={item.label}
                  className="group relative flex h-10 min-w-0 flex-1 sm:flex-none cursor-pointer items-center justify-center rounded-full px-0.5 transition-colors sm:px-2 md:px-3"
                  style={{
                    color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  {isActive && (
                    <motion.div
                      layoutId="liquid-dock-lens"
                      transition={{
                        ...MOTION_SPRINGS.slide,
                        scaleX: MOTION_SPRINGS.liquidHoverX,
                        scaleY: MOTION_SPRINGS.liquidHoverY,
                      }}
                      whileHover={{ scaleX: 1.045, scaleY: 1.035 }}
                      whileTap={{ scale: 0.96, transition: MOTION_SPRINGS.press }}
                      className="liquid-glass-lens absolute inset-0 rounded-full"
                    />
                  )}
                  <Icon
                    className="relative z-10 h-[18px] w-[18px] transition-transform duration-150 group-hover:scale-110"
                    strokeWidth={isActive ? 2.2 : 1.85}
                    style={{ color: isActive ? 'var(--accent-text)' : undefined }}
                  />
                  {isActive && (
                    <span
                      className="relative z-10 ml-1.5 hidden whitespace-nowrap text-[11.5px] font-semibold tracking-tight sm:inline"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {item.label}
                    </span>
                  )}
                </button>
              );
            })}
          </Fragment>
        ))}

        <div
          className="mx-1 h-5 w-px shrink-0"
          style={{ backgroundColor: 'var(--border-strong)' }}
        />

        <button
          type="button"
          onClick={onToggleTheme}
          title={resolvedTheme === 'light' ? '切换黑夜模式' : '切换白天模式'}
          className="flex h-10 w-6 sm:w-10 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-secondary)' }}
        >
          {resolvedTheme === 'light' ? <Moon className="h-[17px] w-[17px]" /> : <Sun className="h-[17px] w-[17px]" />}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title="设置与更新端口"
          className="relative flex h-10 w-6 sm:w-10 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-[var(--bg-hover)]"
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
