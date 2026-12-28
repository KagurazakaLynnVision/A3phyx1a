import { useEffect, useId, useRef, useState, type PointerEvent, type CSSProperties, type ComponentPropsWithoutRef } from 'react';
import { useMotionDisabled } from '../../hooks/useMotionDisabled';
import { useGlassDisabled } from './glass-surface';
import { sliderPercent } from './sliderMath';

// The capsule geometry is fixed. Encode its normal field once instead of capturing
// and redrawing an entire page behind a moving thumb on every pointer event.
let lensMap: string | undefined;
function getLensMap() {
  if (lensMap) return lensMap;
  const canvas = document.createElement('canvas');
  const w = canvas.width = 60;
  const h = canvas.height = 38;
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  const pixels = context.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cx = Math.max(h / 2, Math.min(w - h / 2, x + 0.5));
      const dx = (x + 0.5 - cx) / (h / 2);
      const dy = (y + 0.5 - h / 2) / (h / 2);
      const depth = Math.min(1, dx * dx + dy * dy);
      const bend = 38 + 82 * depth * depth;
      const i = (y * w + x) * 4;
      pixels.data[i] = 128 - bend * dx;
      pixels.data[i + 1] = 128 - bend * dy;
      pixels.data[i + 3] = 255;
    }
  }
  context.putImageData(pixels, 0, 0);
  lensMap = canvas.toDataURL();
  return lensMap;
}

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
export function GlassRange({
  value, min = 0, max = 100, warningFrom, className = '', disabled, ...props
}: GlassRangeProps) {
  const filterId = useId();
  const [held, setHeld] = useState(false);
  const glassDisabled = useGlassDisabled();
  const motionDisabled = useMotionDisabled();
  const showGlass = held && !disabled && !glassDisabled && !motionDisabled;
  const displacement = showGlass ? getLensMap() : undefined;
  const pct = sliderPercent(value, Number(min), Number(max));
  const track = useRef<HTMLSpanElement>(null);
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
        {displacement && (
          <svg width="0" height="0" className="absolute" focusable="false">
            <defs>
              <filter id={filterId} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
                <feImage href={displacement} width="100%" height="100%" preserveAspectRatio="none" result="lens" />
                <feDisplacementMap in="SourceGraphic" in2="lens" scale="9" xChannelSelector="R" yChannelSelector="G" />
              </filter>
            </defs>
          </svg>
        )}
        <span className="range-thumb" style={{
          backdropFilter: displacement ? `url(#${filterId}) blur(0.45px)` : undefined,
        }} />
      </span>
    </span>
  );
}

export function GlassSlider({ onChange, ariaLabel = '滑动条', ...props }: GlassSliderProps) {
  return <GlassRange {...props} aria-label={ariaLabel} onChange={(event) => onChange(event.target.valueAsNumber)} />;
}

export default GlassSlider;
