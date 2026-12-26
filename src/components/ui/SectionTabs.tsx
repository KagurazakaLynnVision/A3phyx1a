import type { LucideIcon } from 'lucide-react';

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
}

export function SectionTabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel = '切换分区',
  className = '',
}: SectionTabsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-1 ${className}`}
    >
      {items.map((item) => {
        const Icon = item.icon;
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={`inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium transition-colors ${
              active
                ? 'border border-[var(--border-strong)] bg-[var(--bg-card)] font-semibold text-[var(--text-primary)] shadow-sm'
                : 'border border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            {Icon && <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={active ? 2.1 : 1.8} />}
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}
