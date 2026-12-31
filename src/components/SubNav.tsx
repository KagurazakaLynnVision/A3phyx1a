import { Suspense, lazy } from 'react';
import type { HistoryKey, RouteTab } from '../config/navigation';
import { tabIndexForKey } from './fx/tabs';
import { CLEAR_TOOLBAR_OPTICS } from './liquid-glass/clearOptics';
import { useGlassDisabled } from './liquid-glass/glass-surface';
import './SubNav.css';

const LazyGlassLayer = lazy(() =>
  import('./liquid-glass/glass-layer').then((m) => ({ default: m.GlassLayer })),
);

interface Props {
  label: string;
  items: { key: HistoryKey; label: string; tab: RouteTab }[];
  current: HistoryKey;
  onSelect: (key: HistoryKey) => void;
  onPreload?: (tab: RouteTab) => void;
}

/** Second level of the sidebar. Reuses shared Clear 2.0 WebGL2 toolbar optics with localized contrast plates. */
export function SubNav({ label, items, current, onSelect, onPreload }: Props) {
  const glassDisabled = useGlassDisabled();
  const useWebGLGlass = !glassDisabled;

  return (
    <nav
      className="subnav"
      aria-label={`${label}子页面`}
      data-glass-host={useWebGLGlass ? '' : undefined}
      data-state={current}
    >
      {useWebGLGlass && (
        <Suspense fallback={null}>
          <LazyGlassLayer
            material="clear"
            surface="liquid"
            backdrop=".gemini-ambient"
            except="aside, nav[aria-label='液态玻璃快捷导航'], [data-glass-skip], [role='dialog']"
            live={false}
            swell={false}
            pull={false}
            blur={0}
            tint={0}
            optics={CLEAR_TOOLBAR_OPTICS}
          />
        </Suspense>
      )}
      {items.map((item, idx) => (
        <button
          key={item.key}
          type="button"
          aria-current={item.key === current ? 'page' : undefined}
          onClick={() => onSelect(item.key)}
          onPointerEnter={() => onPreload?.(item.tab)}
          onFocus={() => onPreload?.(item.tab)}
          onKeyDown={(event) => {
            if (event.altKey || event.metaKey || event.ctrlKey || event.defaultPrevented) return;
            const next = tabIndexForKey(event.key, idx, items.length);
            if (next === null) return;
            event.preventDefault();
            event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
            onSelect(items[next].key);
          }}
        >
          {item.label}
        </button>
      ))}
    </nav>
  );
}
