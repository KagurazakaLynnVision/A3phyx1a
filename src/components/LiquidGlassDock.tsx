import { motion, useSpring } from 'framer-motion';
import { Fragment, Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { MoreHorizontal, Sun, Moon, Search, Settings, X } from 'lucide-react';
import { NAV_GROUPS, groupOf, groupTarget, type NavTab } from '../config/navigation';
import { GROUP_ICONS } from '../config/navIcons';
import type { GlassOptics } from './liquid-glass/glass-layer';
import './LiquidGlassDock.css';

const LazyGlassLayer = lazy(() =>
  import('./liquid-glass/glass-layer').then((m) => ({ default: m.GlassLayer })),
);
import { useMotionDisabled } from '../hooks/useMotionDisabled';
import { MOTION_SPRINGS } from '../lib/motion';

const optics: GlassOptics = {
  bendMode: 'bezel', bendDepth: 0.46, refraction: 1.65, dispersion: 0.45,
  zoom: 1, rimShine: 0.38, saturation: 1, light: 0.20, reflection: 0, inner: 0,
  caustic: 0.15, fresnel: 1.4, mirror: 0.18,
  borderAlpha: 0, outlineAlpha: 0, shadow: 0.55,
  dark: { tintColor: '#0c101a', tint: 0 },
};

interface LiquidGlassDockProps {
  active: NavTab;
  onSelect: (tab: NavTab) => void;
  onPreload?: (tab: NavTab) => void;
  resolvedTheme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onOpenPalette: (trigger: HTMLButtonElement) => void;
  hasUpdate: boolean;
  disabled: boolean;
  isGameMode: boolean;
}

export function LiquidGlassDock({
  active, onSelect, onPreload, resolvedTheme, onToggleTheme, onOpenSettings,
  onOpenPalette, hasUpdate, disabled, isGameMode,
}: LiquidGlassDockProps) {
  const motionDisabled = useMotionDisabled();
  const instant = motionDisabled || isGameMode;
  const activeGroup = groupOf(active);
  const themeLabel = resolvedTheme === 'light' ? '切换黑夜模式' : '切换白天模式';
  const [visible, setVisible] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const hostRef = useRef<HTMLElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const toolsToggleRef = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ id: number; start: number; left: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const x = useSpring(0, MOTION_SPRINGS.slide);
  const width = useSpring(0, MOTION_SPRINGS.slide);
  const scaleX = useSpring(1, MOTION_SPRINGS.liquidHoverX);

  useEffect(() => {
    setToolsOpen(false);
  }, [active]);

  useEffect(() => {
    if (!toolsOpen) return;
    const onPointerDown = (e: globalThis.PointerEvent) => {
      if (hostRef.current && e.target instanceof Node && !hostRef.current.contains(e.target)) {
        setToolsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setToolsOpen(false);
        toolsToggleRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [toolsOpen]);

  useEffect(() => {
    if (disabled || instant || !visible) return;
    let activeStretch: ((host: Element, sx: number, sy: number, most: number) => void) | null = null;
    let cancelled = false;
    const unsub = scaleX.on('change', (sx) => {
      const host = hostRef.current;
      if (!host || cancelled) return;
      const clamped = Math.max(1, Math.min(1.06, sx));
      const sy = 1 / Math.sqrt(clamped);
      if (activeStretch) {
        activeStretch(host, clamped, sy, 0.06);
      } else if (clamped > 1.001) {
        void import('./liquid-glass/glass-layer').then((m) => {
          activeStretch = m.stretchGlass;
          if (!cancelled && host.isConnected) activeStretch(host, clamped, sy, 0.06);
        });
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [disabled, instant, visible, scaleX]);

  useLayoutEffect(() => {
    const row = track.current;
    const button = selected.current;
    if (!row || !button) return;
    const align = () => {
      setVisible(row.clientWidth > 0);
      if (!row.clientWidth) return;
      row.toggleAttribute('data-overflow', row.scrollWidth > row.clientWidth);
      if (drag.current) return;
      const left = button.offsetLeft;
      const right = left + button.offsetWidth;
      if (instant || !width.get()) {
        x.jump(left);
        width.jump(button.offsetWidth);
      } else {
        x.set(left);
        width.set(button.offsetWidth);
      }
      if (left < row.scrollLeft) row.scrollLeft = left;
      else if (right > row.scrollLeft + row.clientWidth) row.scrollLeft = right - row.clientWidth;
    };
    align();
    const resize = new ResizeObserver(align);
    resize.observe(row);
    resize.observe(button);
    return () => {
      resize.disconnect();
      drag.current = null;
      scaleX.jump(1);
    };
  }, [active, instant, x, width, scaleX]);

  function begin(e: PointerEvent<HTMLButtonElement>) {
    if (!e.isPrimary || e.button !== 0 || drag.current) return;
    suppressClick.current = false;
    const row = track.current;
    if (!row || e.currentTarget !== selected.current) return;
    if (e.pointerType !== 'mouse' && row.scrollWidth > row.clientWidth) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, start: e.clientX, left: e.currentTarget.offsetLeft, moved: false };
  }

  function finish(e: PointerEvent<HTMLButtonElement>, cancel = false) {
    const press = drag.current;
    const row = track.current;
    if (!press || press.id !== e.pointerId || !row) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(press.id)) e.currentTarget.releasePointerCapture(press.id);
    suppressClick.current = cancel || press.moved;
    if (!press.moved) return;
    if (!instant) scaleX.set(1);

    let target = active;
    if (!cancel) {
      const bounds = row.getBoundingClientRect();
      const pointerX = e.clientX <= bounds.left ? 0
        : e.clientX >= bounds.right ? row.scrollWidth
        : e.clientX - bounds.left + row.scrollLeft;
      let nearest = Infinity;
      for (const button of row.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
        if (!button.offsetWidth) continue;
        const distance = Math.abs(button.offsetLeft + button.offsetWidth / 2 - pointerX);
        if (distance < nearest) {
          nearest = distance;
          target = button.dataset.tab as NavTab;
        }
      }
    }
    if (target !== active) onSelect(target);
    else if (instant) x.jump(press.left);
    else x.set(press.left);
  }

  function move(e: PointerEvent<HTMLButtonElement>) {
    const press = drag.current;
    const row = track.current;
    if (!press || press.id !== e.pointerId || !row) return;
    const bounds = row.parentElement!.getBoundingClientRect();
    // Pointer capture keeps delivering moves after the pointer exits the strip.
    if (e.clientY < bounds.top - 48 || e.clientY > bounds.bottom + 48) {
      finish(e, true);
      return;
    }
    const dx = e.clientX - press.start;
    if (!press.moved && Math.abs(dx) <= 6) return;
    press.moved = true;
    if (instant) return;
    x.jump(Math.max(row.scrollLeft, Math.min(row.scrollLeft + row.clientWidth - width.get(), press.left + dx)));
    scaleX.set(1 + Math.min(0.09, Math.abs(dx) / 800));
  }

  return (
    <div className="app-dock pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-4">
      <nav
        ref={hostRef}
        data-glass-host=""
        data-state={active}
        aria-label="液态玻璃快捷导航"
        className="liquid-glass-pill pointer-events-auto flex min-w-0 max-w-full select-none items-center gap-1 rounded-full px-2 py-1.5"
      >
        {visible && !disabled && (
          <Suspense fallback={null}>
            <LazyGlassLayer
              material="clear" surface="liquid" backdrop=".gemini-ambient"
              except="aside, [data-glass-skip], [role='dialog']"
              live={false} swell={false} pull={false}
              blur={0} tint={0} optics={optics}
            />
          </Suspense>
        )}
        <div aria-hidden="true" className="dock-mist pointer-events-none absolute inset-0 rounded-[inherit]" />
        <div ref={track} className="dock-tabs min-w-0 overflow-x-auto overscroll-x-contain">
          {/* Keep spring overshoot out of the scrollable width. */}
          <div className="relative flex w-max items-center gap-1 overflow-clip">
            <motion.div
              aria-hidden="true"
              className="liquid-glass-lens pointer-events-none absolute inset-y-0 left-0 rounded-full"
              style={{ x, width, scaleX }}
            />
            {NAV_GROUPS.map((group) => {
              const Icon = GROUP_ICONS[group.id];
              const tab = groupTarget(group, active);
              const isActive = activeGroup.id === group.id;
              return (
                <Fragment key={group.id}>
                  {(group.id === 'game' || group.id === 'tools') && (
                    <div aria-hidden="true" className="dock-divider h-5 w-px shrink-0 bg-[var(--border-subtle)]" />
                  )}
                    <button

                      ref={isActive ? selected : undefined}
                      data-tab={tab}
                      type="button"
                      aria-current={isActive ? (group.tabs.length > 1 ? 'true' : 'page') : undefined}
                      aria-label={group.label}
                      title={group.label}
                      onPointerEnter={() => onPreload?.(tab)}
                      onFocus={() => onPreload?.(tab)}
                      onPointerDown={begin}
                      onPointerMove={move}
                      onPointerUp={e => finish(e)}
                      onPointerCancel={e => finish(e, true)}
                      onLostPointerCapture={e => finish(e, true)}
                      onClick={e => {
                        const suppressed = suppressClick.current;
                        suppressClick.current = false;
                        if (!e.detail || !suppressed) onSelect(tab);
                      }}
                    >
                      <Icon size={18} strokeWidth={isActive ? 2.2 : 1.85} />
                      {isActive && <span className="ml-1.5 hidden whitespace-nowrap text-xs font-semibold min-[832px]:max-lg:inline min-[1120px]:inline">{group.label}</span>}
                    </button>
                </Fragment>
              );
            })}
          </div>
        </div>
        <div aria-hidden="true" className="dock-divider relative h-5 w-px shrink-0 bg-[var(--border-strong)]" />
        <button
          ref={toolsToggleRef}
          type="button"
          className="dock-mobile-tools-toggle"
          aria-expanded={toolsOpen}
          aria-controls="dock-utilities-tray"
          aria-haspopup="true"
          aria-label={toolsOpen ? '收起快捷工具' : '展开快捷工具（搜索、主题、设置）'}
          title={toolsOpen ? '收起快捷工具' : '快捷工具'}
          onClick={() => setToolsOpen((open) => !open)}
        >
          {toolsOpen ? <X size={17} /> : <MoreHorizontal size={17} />}
          {hasUpdate && !toolsOpen && (
            <span className="absolute right-2 top-2 size-2 rounded-full bg-[var(--accent)] ring-2 ring-[var(--bg-card)]" />
          )}
        </button>
        <div
          id="dock-utilities-tray"
          className="dock-utilities"
          data-open={toolsOpen ? 'true' : 'false'}
          role="group"
          aria-label="快捷工具"
        >
          <button
            type="button"
            onClick={(e) => {
              const toggle = toolsToggleRef.current;
              setToolsOpen(false);
              // A collapsed mobile tray hides its search button. Restore focus to its visible toggle.
              if (toolsOpen && toggle?.getClientRects().length) onOpenPalette(toggle);
              else onOpenPalette(e.currentTarget);
            }}
            title="搜索与命令"
            aria-label="搜索与命令"
          >
            <Search size={17} />
            <span className="dock-utility-label">搜索</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setToolsOpen(false);
              onToggleTheme();
            }}
            title={themeLabel}
            aria-label={themeLabel}
          >
            {resolvedTheme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
            <span className="dock-utility-label">主题</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setToolsOpen(false);
              onOpenSettings();
            }}
            title="设置与更新端口"
            aria-label="设置与更新端口"
          >
            <Settings size={17} />
            <span className="dock-utility-label">设置</span>
            {hasUpdate && <span className="absolute right-2 top-2 size-2 rounded-full bg-[var(--accent)] ring-2 ring-[var(--bg-card)]" />}
          </button>
        </div>
      </nav>
    </div>
  );
}
