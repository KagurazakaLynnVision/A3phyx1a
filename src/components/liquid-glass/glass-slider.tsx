import { Suspense, lazy, useEffect, useRef, useState, type PointerEvent, type CSSProperties, type ComponentPropsWithoutRef } from 'react';
import { useMotionDisabled } from '../../hooks/useMotionDisabled';
import { CLEAR_CONTROL_OPTICS } from './clearOptics';
import type { GlassOptics } from './glass-layer';
import { useGlassDisabled } from './glass-surface';
import { sliderPercent } from './sliderMath';

const LazyGlassLayer = lazy(() =>
  import('./glass-layer').then((m) => ({ default: m.GlassLayer })),
);

const SLIDER_THUMB_OPTICS: GlassOptics = {
  ...CLEAR_CONTROL_OPTICS,
  bendDepth: 0.42,
  zoom: 1.08,
};

export interface GlassSliderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

type GlassRangeProps = Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'value'> & {
  value: number;
  warningFrom?: number;
};

// Keep native keyboard, pointer capture, label association and step handling.
// Both the track and native thumb use the same 9px inset at each end.
// While held, the thumb reuses the shared Clear 2.0 WebGL2 engine (working across
// Chromium/WebView2, Safari/WKWebView and Firefox without SVG backdrop-filter)
// and unmounts immediately on release for zero idle RAF.
export function GlassRange({
  value, min = 0, max = 100, warningFrom, className = '', disabled, ...props
}: GlassRangeProps) {
  const [held, setHeld] = useState(false);
  const glassDisabled = useGlassDisabled();
  const motionDisabled = useMotionDisabled();
  const showGlass = held && !disabled && !glassDisabled && !motionDisabled;
  const pct = sliderPercent(value, Number(min), Number(max));
  const track = useRef<HTMLSpanElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const drag = useRef<{ id: number; left: number; width: number; x: number; time: number } | null>(null);
  const settle = useRef<number | undefined>(undefined);

  function release() {
    drag.current = null;
    window.clearTimeout(settle.current);
    track.current?.style.removeProperty('--drag-position');
    track.current?.style.removeProperty('--pull');
    setHeld(false);
  }

  useEffect(() => () => window.clearTimeout(settle.current), []);
  useEffect(() => { if (disabled) release(); }, [disabled]);

  // Paint the pointer between native steps, even when the input value hasn't changed.
  // Only the shape eases. Neither position nor fill waits for a spring or a React render.
  function follow(event: PointerEvent<HTMLInputElement>) {
    const d = drag.current;
    const rail = track.current;
    if (!d || !rail || d.id !== event.pointerId) return;
    const x = Math.max(0, Math.min(event.clientX - d.left, d.width));
    rail.style.setProperty('--drag-position', x + 'px');
    if (showGlass && x !== d.x) {
      const speed = (x - d.x) / Math.max(8, event.timeStamp - d.time);
      rail.style.setProperty('--pull', String(Math.max(-1, Math.min(1, speed / 1.6))));
      thumb.current?.dispatchEvent(new Event('glass-measure'));
      window.clearTimeout(settle.current);
      settle.current = window.setTimeout(() => rail.style.removeProperty('--pull'), 65);
    }
    d.x = x;
    d.time = event.timeStamp;
  }

  return (
    <span className={`clear-range ${className}`} data-held={held && !disabled} data-disabled={!!disabled}>
      <input {...props} type="range" min={min} max={max} value={value} disabled={disabled}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0 || !track.current) return;
          const { left, width } = track.current.getBoundingClientRect();
          if (!width) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, left, width, x: event.clientX - left, time: event.timeStamp };
          follow(event);
          setHeld(true);
        }}
        onPointerMove={follow}
        onPointerUp={release} onLostPointerCapture={release} onPointerCancel={release} onBlur={release}
      />
      <span ref={track} aria-hidden="true" className="range-track"
        style={{ '--range-position': `${pct}%` } as CSSProperties}>
        <span className="range-level" />
        {warningFrom != null && (
          <span className="range-warning" style={{ left: `${sliderPercent(warningFrom, Number(min), Number(max))}%` }} />
        )}
        <span ref={thumb} className="range-thumb" data-glass-host={showGlass ? '' : undefined}>
          {showGlass && (
            <Suspense fallback={null}>
              <LazyGlassLayer
                material="clear"
                surface="liquid"
                backdrop=".gemini-ambient"
                except="aside, [data-glass-skip], [role='dialog']"
                live={false}
                swell={false}
                pull={false}
                blur={0}
                tint={0}
                optics={SLIDER_THUMB_OPTICS}
              />
            </Suspense>
          )}
        </span>
      </span>
    </span>
  );
}

export function GlassSlider({ onChange, ariaLabel = '滑动条', ...props }: GlassSliderProps) {
  return <GlassRange {...props} aria-label={ariaLabel} onChange={(event) => onChange(event.target.valueAsNumber)} />;
}

export default GlassSlider;
