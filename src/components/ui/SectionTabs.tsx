import type { LucideIcon } from 'lucide-react';
import { tabIndexForKey } from '../fx/tabs';
import { AnimatedBackground } from '../fx/AnimatedBackground';

import { GlassTabs } from '../liquid-glass/glass-tabs';

export interface SectionTabItem<T extends string = string> {
  id: T;
  label: string;
  icon?: LucideIcon;
}

interface SectionTabsProps<T extends string> {
  items: readonly SectionTabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
  className?: string;
  glass?: boolean;
}

export function SectionTabs<T extends string>({
  items, value, onChange, ariaLabel = '切换分区', className = '', glass = false,
}: SectionTabsProps<T>) {
  if (glass) {
    return (
      <GlassTabs
        items={items}
        value={value}
        onChange={onChange}
        ariaLabel={ariaLabel}
        className={className}
      />
    );
  }
  const surface = 'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]';
  const indicator = 'border border-[var(--border-strong)] bg-[var(--bg-card)] shadow-sm';
  return (
    <AnimatedBackground
      value={value}
      role="tablist"
      aria-label={ariaLabel}
      className={`fx-tabs inline-flex max-w-full flex-wrap items-center gap-1 p-1 ${surface} ${className}`}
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
            onKeyDown={event => {
              if (event.altKey || event.metaKey || event.ctrlKey || event.defaultPrevented) return;
              const next = tabIndexForKey(event.key, index, items.length);
              if (next === null) return;
              event.preventDefault();
              event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
              onChange(items[next].id);
            }}
            className={`relative inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs font-medium
              ${glass ? 'rounded-xl px-3.5 py-2' : 'h-8 rounded-lg px-3'}
              ${active ? 'font-semibold text-[var(--accent-text)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'}`}
          >
            {active && (
              <span
                aria-hidden="true"
                data-indicator=""
                className={`pointer-events-none absolute inset-0 origin-left rounded-[inherit] ${indicator}`}
              />
            )}
            {Icon && <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" strokeWidth={active ? 2.1 : 1.8} />}
            <span className="relative z-10">{label}</span>
          </button>
        );
      })}
    </AnimatedBackground>
  );
}
