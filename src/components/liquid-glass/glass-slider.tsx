import { useId, useState, type ComponentPropsWithoutRef } from 'react';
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
  const release = () => setHeld(false);

  return (
    <span className={`clear-range ${className}`} data-held={held && !disabled} data-disabled={!!disabled}>
      <input {...props} type="range" min={min} max={max} value={value} disabled={disabled}
        onPointerDown={(event) => {
          if (event.isPrimary && event.button === 0) {
            event.currentTarget.setPointerCapture(event.pointerId);
            setHeld(true);
          }
        }}
        onPointerUp={release} onLostPointerCapture={release} onPointerCancel={release} onBlur={release}
      />
      <span aria-hidden="true" className="range-track">
        <span className="range-level" style={{ width: `${pct}%` }} />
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
          left: `${pct}%`,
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
