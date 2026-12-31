import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Moon, Sun, PanelLeft, PanelsTopLeft, Search, Settings, Sparkles, Users, type LucideIcon } from 'lucide-react';
import type { RouteTab } from '../config/navigation';
import { useMotionDisabled } from '../hooks/useMotionDisabled';
import { useGlassDisabled } from './liquid-glass/glass-surface';
import type { GlassOptics } from './liquid-glass/glass-layer';
import './ApexRail.css';

const LazyGlassLayer = lazy(() =>
  import('./liquid-glass/glass-layer').then((m) => ({ default: m.GlassLayer })),
);

const RAIL_CLEAR_OPTICS: GlassOptics = {
  cursorLight: false,
  bendMode: 'bezel',
  bendDepth: 0.18,
  refraction: 1.65,
  dispersion: 0.45,
  zoom: 1,
  rimShine: 0.38,
  saturation: 1,
  light: 0.20,
  reflection: 0,
  inner: 0,
  caustic: 0.15,
  fresnel: 1.4,
  mirror: 0.18,
  borderAlpha: 0,
  outlineAlpha: 0,
  shadow: 0.55,
  dark: { tintColor: '#0c101a', tint: 0 },
};

interface RailProps {
  items: { key: string; tab: RouteTab; label: string; icon: LucideIcon; current: boolean; single: boolean }[];
  presetName: string;
  applying: boolean;
  onApplyPreset: () => void;
  onBrowsePresets: (trigger: HTMLButtonElement) => void;
  compact: boolean;
  onToggle: () => void;
  onSelect: (tab: RouteTab) => void;
  onPreload?: (tab: RouteTab) => void;
  onSearch?: (trigger: HTMLButtonElement) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  hasUpdate: boolean;
  onSettings: () => void;
  onClassic: () => void;
}

export function ApexRail({
  items, presetName, applying, onApplyPreset, onBrowsePresets, compact, onToggle, onSelect, onPreload, onSearch, onSettings, onClassic,
  theme, onToggleTheme, hasUpdate,
}: RailProps) {
  const rail = useRef<HTMLElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const glassDisabled = useGlassDisabled();
  const motionDisabled = useMotionDisabled();
  const useWebGLGlass = !glassDisabled;
  const didMount = useRef(false);
  const themeLabel = theme === 'light' ? '切换黑夜模式' : '切换白天模式';
  const ThemeIcon = theme === 'light' ? Moon : Sun;
  const index = items.findIndex((item) => item.current);
  const presetLabel = applying ? `${presetName} 正在切换画面…` : `${presetName} 一键切换画面`;
  useLayoutEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  useEffect(() => {
    if (!didMount.current) {
      didMount.current = true;
      return;
    }
    const host = rail.current;
    if (!useWebGLGlass || motionDisabled || !host) return;
    void import('./liquid-glass/glass-layer').then((m) => {
      if (host.isConnected) m.followGlass(host);
    });
  }, [compact, useWebGLGlass, motionDisabled]);

  const [tip, setTip] = useState({ label: '', y: 0 });

  function clear() {
    setTip((prev) => prev.label ? { ...prev, label: '' } : prev);
  }

  function hint(label: string, id?: RouteTab) {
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
    <aside
      ref={rail}
      aria-label="侧边导航"
      className="aq-rail"
      data-compact={compact}
      data-glass-host={useWebGLGlass ? '' : undefined}
      data-state={`${index}-${compact ? 'compact' : 'full'}-${theme}`}
      onKeyDown={(event) => { if (event.key === 'Escape') clear(); }}
    >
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
            blur={0}
            tint={0}
            optics={RAIL_CLEAR_OPTICS}
          />
        </Suspense>
      )}
      <div className="aq-lens" aria-hidden="true" />
      <div className="aq-top">
        <div className="aq-head">
          <button type="button" {...hint(compact ? '展开侧栏' : '收起侧栏')}
            aria-label={`小水怪实验室，${compact ? '展开侧栏' : '收起侧栏'}`}
            aria-expanded={!compact} onClick={() => { clear(); onToggle(); }}>
            <PanelLeft size={16} />
            <span>小水怪实验室</span>
          </button>
        </div>
        {onSearch && (
          <button
            type="button"
            className="aq-search"
            {...hint('搜索功能 ⌘K')}
            onClick={(e) => { clear(); onSearch(e.currentTarget); }}
          >
            <Search size={15} aria-hidden="true" />
            <span>搜索功能</span>{' '}
            {!compact && <kbd className="aq-kbd">⌘K</kbd>}
          </button>
        )}
      </div>
      {!compact && <div className="aq-group-label" aria-hidden="true">导航</div>}
      <nav aria-label="主导航" onScroll={clear}>
        {index >= 0 && (
          <div className="aq-marker" aria-hidden="true" style={{ '--aq-index': index } as CSSProperties} />
        )}
        {items.map(({ key, tab, label, icon: Icon, current, single }) => (
          <button key={key} type="button" {...hint(label, tab)}
            ref={current ? selected : undefined}
            aria-current={current ? (single ? 'page' : 'true') : undefined} onClick={() => onSelect(tab)}>
            <Icon size={16} strokeWidth={1.65} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <div className="aq-preset" role="group" aria-label="职业预设">
        <button type="button" className="aq-apply" {...hint(presetLabel)} disabled={applying}
          onClick={() => { clear(); onApplyPreset(); }}>
          <Sparkles size={15} aria-hidden="true" />
          <span className="aq-preset-copy">
            <strong>{presetName}</strong>{' '}
            <small>{applying ? '正在切换画面…' : '一键切换画面'}</small>
          </span>
        </button>
        <button type="button" className="aq-browse" {...hint('选择职业预设')}
          onClick={(e) => { clear(); onBrowsePresets(e.currentTarget); }}>
          <Users size={15} />
        </button>
      </div>
      <div className="aq-footer" role="toolbar" aria-label="快捷工具">
        <button type="button" className="aq-util" {...hint(themeLabel)} onClick={() => { clear(); onToggleTheme(); }}>
          <ThemeIcon size={15} />
          <span>{themeLabel}</span>
        </button>
        <button type="button" className="aq-util" {...hint('完整侧栏')} onClick={onClassic}>
          <PanelsTopLeft size={15} />
          <span>完整侧栏</span>
        </button>
        <button type="button" className="aq-util aq-gear" {...hint(hasUpdate ? '设置（有更新）' : '设置')} onClick={() => { clear(); onSettings(); }}>
          <Settings size={15} />
          {hasUpdate && <i className="aq-dot" />}
          <span>设置</span>
        </button>
      </div>
      <div className="aq-tip" aria-hidden="true" data-show={compact && !!tip.label} style={{ top: tip.y }}>
        <span key={tip.label}>{tip.label}</span>
      </div>
    </aside>
  );
}
