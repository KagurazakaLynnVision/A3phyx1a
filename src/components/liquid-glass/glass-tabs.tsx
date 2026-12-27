import { Suspense, lazy } from 'react';
import type { LucideIcon } from 'lucide-react';
import { AnimatedBackground } from '../fx/AnimatedBackground';
import { tabIndexForKey } from '../fx/tabs';
import type { GlassOptics } from './glass-layer';
import { useGlassDisabled } from './glass-surface';

const LazyGlassLayer = lazy(() =>
  import('./glass-layer').then((m) => ({ default: m.GlassLayer })),
);

const LENS_OPTICS: GlassOptics = {
  bendMode: 'bezel',
  bendDepth: 0.38,
  refraction: 1.48,
  dispersion: 0.04,
  zoom: 1.03,
  rimShine: 0.34,
  saturation: 1.08,
  light: 0.2,
  mirror: 0.14,
  borderAlpha: 0,
  outlineAlpha: 0,
  dark: { tintColor: '#161926', tint: 0.26 },
};

export interface GlassTabItem<T extends string = string> {
  id: T;
  label: string;
  icon?: LucideIcon;
}

export interface GlassTabsProps<T extends string> {
  items: readonly GlassTabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
  className?: string;
}

/**
 * Segmented control whose active selection travels as a refracting WebGL2 glass lens.
 * Supports full WAI-ARIA tablist keyboard navigation (ArrowLeft/Right/Home/End) and
 * degrades cleanly to `.liquid-glass-lens` CSS under `game-mode` or `css`/`off` glass mode.
 */
export function GlassTabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel = '切换分区',
  className = '',
}: GlassTabsProps<T>) {
  const glassDisabled = useGlassDisabled();

  return (
    <AnimatedBackground
      value={value}
      role="tablist"
      aria-label={ariaLabel}
      className={`fx-tabs liquid-glass-segment inline-flex max-w-full flex-wrap items-center gap-1 rounded-2xl p-1 ${className}`}
    >
      {items.map(({ id, label, icon: Icon }, index) => {
        const active = id === value;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(id)}
            onKeyDown={(event) => {
              if (event.altKey || event.metaKey || event.ctrlKey || event.defaultPrevented) return;
              const next = tabIndexForKey(event.key, index, items.length);
              if (next === null) return;
              event.preventDefault();
              event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
              onChange(items[next].id);
            }}
            className={`relative inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-medium ${
              active
                ? 'font-semibold text-[var(--accent-text)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            {active && (
              <span
                aria-hidden="true"
                data-indicator=""
                data-glass-host={glassDisabled ? undefined : ''}
                data-state={value}
                className="liquid-glass-lens pointer-events-none absolute inset-0 origin-left rounded-[inherit]"
              >
                {!glassDisabled && (
                  <Suspense fallback={null}>
                    <LazyGlassLayer
                      material="clear"
                      surface="liquid"
                      backdrop=".gemini-ambient"
                      except="aside, [data-glass-skip], [role='dialog']"
                      live={false}
                      swell={false}
                      pull={false}
                      blur={1.2}
                      tint={0.14}
                      optics={LENS_OPTICS}
                    />
                  </Suspense>
                )}
              </span>
            )}
            {Icon && <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" strokeWidth={active ? 2.1 : 1.8} />}
            <span className="relative z-10">{label}</span>
          </button>
        );
      })}
    </AnimatedBackground>
  );
}

export default GlassTabs;
