import { useMotionDisabled } from '../../hooks/useMotionDisabled';
import NumberFlow from '@number-flow/react';

interface SlidingNumberProps {
  value: string | number;
  className?: string;
  fractionDigits?: number;
}

export function SlidingNumber({ value, className = '', fractionDigits }: SlidingNumberProps) {
  const animated = !useMotionDisabled();

  if (typeof value === 'number' && Number.isFinite(value)) {
    return (
      <NumberFlow
        value={value}
        animated={animated}
        format={{ useGrouping: false, minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits }}
        className={`inline-flex items-baseline tabular-nums ${className}`}
      />
    );
  }

  const raw = String(value).trim();
  // Smooth HH:MM:SS or MM:SS rolling clock segments via NumberFlow.
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(raw)) {
    const parts = raw.split(':').map((p) => Number(p));
    return (
      <span className={`inline-flex items-baseline tabular-nums ${className}`}>
        {parts.map((num, idx) => (
          <span key={idx} className="inline-flex items-baseline">
            {idx > 0 && <span className="opacity-70">:</span>}
            <NumberFlow
              value={num}
              animated={animated}
              format={{ minimumIntegerDigits: 2, useGrouping: false }}
            />
          </span>
        ))}
      </span>
    );
  }

  if (/^-?\d+(\.\d+)?$/.test(raw)) {
    return (
      <NumberFlow
        value={Number(raw)}
        animated={animated}
        format={{ useGrouping: false }}
        className={`inline-flex items-baseline tabular-nums ${className}`}
      />
    );
  }

  return <span className={`inline-flex items-baseline tabular-nums ${className}`}>{raw}</span>;
}

export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h, m, sec].map((n) => String(n).padStart(2, '0')).join(':');
}
