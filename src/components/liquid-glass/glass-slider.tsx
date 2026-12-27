import { Suspense, lazy, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { motion } from 'framer-motion';
import { useMotionDisabled } from '../../hooks/useMotionDisabled';
import { MOTION_SPRINGS } from '../../lib/motion';
import type { GlassOptics } from './glass-layer';
import { useGlassDisabled } from './glass-surface';
import { clampSliderValue, sliderPercent } from './sliderMath';

const LazyGlassLayer = lazy(() =>
  import('./glass-layer').then((m) => ({ default: m.GlassLayer })),
);

const THUMB_OPTICS: GlassOptics = {
  bendMode: 'bezel',
  bendDepth: 0.42,
  refraction: 1.6,
  dispersion: 0.05,
  zoom: 1.08,
  rimShine: 0.42,
  saturation: 1.12,
  light: 0.24,
  mirror: 0.16,
  borderAlpha: 0,
  outlineAlpha: 0,
  dark: { tintColor: '#161926', tint: 0.2 },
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

/**
 * Range slider whose glass pill opens into a wide refracting WebGL2 lens while held/dragged.
 * Falls back cleanly in `game-mode`, `css`/`off` glass mode, or reduced motion.
 */
export function GlassSlider({
  value,
  min = 0,
  max = 100,
  step = 1,
  onChange,
  disabled = false,
  ariaLabel = '滑动条',
  className = '',
}: GlassSliderProps) {
  const glassDisabled = useGlassDisabled();
  const motionDisabled = useMotionDisabled();
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const clamped = clampSliderValue(value, min, max, step);
  const pct = sliderPercent(clamped, min, max);
  const showGlass = !glassDisabled && !disabled && (dragging || hovered);

  function updateFromClientX(clientX: number) {
    const track = trackRef.current;
    if (!track || disabled) return;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = (clientX - rect.left) / rect.width;
    const next = clampSliderValue(min + ratio * (max - min), min, max, step);
    if (next !== clamped) onChange(next);
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (disabled || !e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    updateFromClientX(e.clientX);
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    updateFromClientX(e.clientX);
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = clamped + step;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = clamped - step;
    else if (e.key === 'Home') next = min;
    else if (e.key === 'End') next = max;
    if (next === null) return;
    e.preventDefault();
    onChange(clampSliderValue(next, min, max, step));
  }

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={clamped}
      aria-disabled={disabled}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      className={`relative flex h-8 w-full touch-none select-none items-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-full ${
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
      } ${className}`}
    >
      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-input)]">
        <div
          className="h-full rounded-full bg-[var(--accent)]"
          style={{ width: `${pct}%` }}
        />
      </div>
      <motion.span
        aria-hidden="true"
        data-glass-host={showGlass ? '' : undefined}
        animate={
          motionDisabled
            ? { scaleX: 1, scaleY: 1 }
            : dragging
              ? { scaleX: 1.32, scaleY: 1.18 }
              : hovered
                ? { scaleX: 1.08, scaleY: 1.04 }
                : { scaleX: 1, scaleY: 1 }
        }
        transition={motionDisabled ? { duration: 0 } : MOTION_SPRINGS.press}
        className="pointer-events-none absolute top-1/2 h-5 w-7 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)] shadow-sm will-change-transform"
        style={{ left: `${pct}%` }}
      >
        {showGlass && (
          <Suspense fallback={null}>
            <LazyGlassLayer
              material="clear"
              surface="liquid"
              live={dragging}
              swell={false}
              pull={false}
              blur={0.6}
              tint={0.12}
              optics={THUMB_OPTICS}
            />
          </Suspense>
        )}
      </motion.span>
    </div>
  );
}

export default GlassSlider;
