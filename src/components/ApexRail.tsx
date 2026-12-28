import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Moon, Sun, PanelLeft, PanelsTopLeft, Search, Settings, type LucideIcon } from 'lucide-react';
import type { NavTab } from './Sidebar';
import './ApexRail.css';

interface RailProps {
  items: { id: NavTab; label: string; icon: LucideIcon }[];
  active: NavTab;
  compact: boolean;
  onToggle: () => void;
  onSelect: (id: NavTab) => void;
  onPreload?: (id: NavTab) => void;
  onSearch?: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  hasUpdate: boolean;
  onSettings: () => void;
  onClassic: () => void;
}

function Waterline() {
  const id = useId();
  return (
    <div className="aq-water" aria-hidden="true">
      <svg
        viewBox="0 0 632 124"
        width="632"
        height="124"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id={id} x2="0" y2="1">
            <stop stopColor="#cadce7" />
            <stop offset=".48" stopColor="#9fb9cc" />
            <stop offset="1" stopColor="#7f9caf" />
          </linearGradient>
        </defs>
        <path
          d="M0 15 C52 18 65 9 116 14 S195 25 249 18 Q292 13 316 15 C368 18 381 9 432 14 S511 25 565 18 Q608 13 632 15V130H0Z"
          fill={`url(#${id})`}
          stroke="#ffffffcc"
          strokeWidth="1.2"
        />
      </svg>
    </div>
  );
}

export function ApexRail({
  items, active, compact, onToggle, onSelect, onPreload, onSearch, onSettings, onClassic,
  theme, onToggleTheme, hasUpdate,
}: RailProps) {
  const rail = useRef<HTMLElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const themeLabel = theme === 'light' ? '切换黑夜模式' : '切换白天模式';
  const ThemeIcon = theme === 'light' ? Moon : Sun;
  useLayoutEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const [tip, setTip] = useState({ label: '', y: 0 });
  const index = items.findIndex((item) => item.id === active);

  function clear() {
    setTip((prev) => prev.label ? { ...prev, label: '' } : prev);
  }

  function hint(label: string, id?: NavTab) {
    function show({ currentTarget }: { currentTarget: HTMLButtonElement }) {
      if (id) onPreload?.(id);
      if (!compact || !rail.current) return;
      const rect = currentTarget.getBoundingClientRect();
      const top = rail.current.getBoundingClientRect().top;
      setTip({ label, y: rect.top - top + rect.height / 2 });
    }
    return { 'aria-label': label, onMouseEnter: show, onMouseLeave: clear, onFocus: show, onBlur: clear };
  }

  return (
    <aside ref={rail} className="aq-rail" data-compact={compact}
      onKeyDown={(event) => { if (event.key === 'Escape') clear(); }}>
      <div className="aq-lens"><Waterline /></div>
      <div className="aq-head">
        <button type="button" {...hint(compact ? '展开侧栏' : '收起侧栏')}
          aria-expanded={!compact} onClick={() => { clear(); onToggle(); }}>
          <PanelLeft size={17} />
          <span>小水怪实验室</span>
        </button>
      </div>
      {onSearch && (
        <button type="button" {...hint('搜索功能')} onClick={() => { clear(); onSearch(); }}>
          <Search size={16} />
          <span>搜索功能</span>
        </button>
      )}
      <nav aria-label="主导航" onScroll={clear}>
        {index >= 0 && (
          <div className="aq-marker" aria-hidden="true" style={{ '--aq-index': index } as CSSProperties} />
        )}
        {items.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" {...hint(label, id)}
            ref={active === id ? selected : undefined}
            aria-current={active === id ? 'page' : undefined} onClick={() => onSelect(id)}>
            <Icon size={16} strokeWidth={1.65} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <button type="button" {...hint(themeLabel)} onClick={() => { clear(); onToggleTheme(); }}>
        <ThemeIcon size={16} />
        <span>{themeLabel}</span>
      </button>
      <button type="button" {...hint('完整侧栏')} onClick={onClassic}>
        <PanelsTopLeft size={16} />
        <span>完整侧栏</span>
      </button>
      <button type="button" className="aq-gear" {...hint(hasUpdate ? '设置（有更新）' : '设置')} onClick={() => { clear(); onSettings(); }}>
        <Settings size={16} />
        {hasUpdate && <i className="absolute left-7 top-1 size-2 rounded-full bg-[var(--accent)]" />}
        <span>设置</span>
      </button>
      <div className="aq-tip" aria-hidden="true" data-show={compact && !!tip.label} style={{ top: tip.y }}>
        <span key={tip.label}>{tip.label}</span>
      </div>
    </aside>
  );
}
