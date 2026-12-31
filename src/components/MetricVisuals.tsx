import { useId } from 'react';
import { resolveBatteryLevelState } from '../data/mouseBattery';
import { rankWindow } from '../lib/rankWindow';
import './MetricVisuals.css';

export function TickRing({ percent, label }: { percent: number; label: string }) {
  const id = useId();
  const valid = Number.isFinite(percent);
  const clamped = valid ? Math.min(100, Math.max(0, percent)) : 0;
  const ticks = clamped >= 100 ? 60 : clamped <= 0 ? 0 : Math.min(59, Math.max(1, Math.round(clamped * 0.6)));
  return (
    <div className="tick-ring">
      <svg viewBox="0 0 120 120" aria-hidden>
        <defs>
          <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="60" x2="60" y1="16" y2="4">
            <stop stopColor="#04bb92"/><stop offset="1" stopColor="#09adc8"/>
          </linearGradient>
        </defs>
        <g strokeWidth="3.4" strokeLinecap="round">
          {Array.from({length: 60}, (_, i) => (
            <line key={i} x1="60" y1="4" x2="60" y2="16" transform={`rotate(${i * 6} 60 60)`}
              className={i < ticks ? "tick-filled" : undefined}
              style={i < ticks ? {animationDelay: i * 5 + 'ms'} : undefined}
              stroke={i < ticks ? `url(#${id})` : 'var(--bg-input)'} />
          ))}
        </g>
      </svg>
      <div><strong>{valid ? <>{clamped}<small>%</small></> : '--'}</strong><span>{label}</span></div>
    </div>
  );
}

export function ResultGrid({ deltas }: { deltas: number[] }) {
  const validDeltas = deltas.filter(Number.isFinite);
  const counts = rankWindow(validDeltas);
  const max = Math.max(1, ...validDeltas.map(Math.abs));
  return (
    <div className="result-grid">
      {validDeltas.length ? (
        <div className="result-cells" aria-hidden>
          {validDeltas.map((delta, index) => (
            <i key={index} title={`第 ${index + 1} 条 · ${delta > 0 ? '+' : ''}${delta} RP`}
              style={{background: delta > 0 ? 'var(--gain)' : delta < 0 ? 'var(--loss)' : 'var(--text-muted)',
                opacity: 0.52 + Math.abs(delta) / max * 0.48}} />
          ))}
        </div>
      ) : (
        <div className="result-empty">暂无有效采样</div>
      )}
      <div className="result-key">
        <span>正分 <b>{counts.positive}</b></span>
        <span>负分 <b>{counts.negative}</b></span>
        {!!counts.even && <span>持平 <b>{counts.even}</b></span>}
      </div>
    </div>
  );
}

export function BatteryLevel({ percent, color }: { percent?: number | null; color?: string }) {
  const meter = resolveBatteryLevelState(percent);
  return (
    <div
      className="battery-level"
      role={meter.known ? 'meter' : 'img'}
      aria-label={meter.known ? '鼠标电量' : '鼠标电量：未知'}
      aria-valuemin={meter.known ? 0 : undefined}
      aria-valuemax={meter.known ? 100 : undefined}
      aria-valuenow={meter.ariaValueNow}
      aria-valuetext={meter.known ? meter.ariaValueText : undefined}
      data-unknown={meter.known ? 'false' : 'true'}
    >
      {meter.known && meter.fill !== null ? (
        <div style={{width: meter.fill + '%', background: color}}>
          {meter.fill > 0 && meter.fill < 100 && !color && <svg key={meter.fill} viewBox="0 0 24 40" preserveAspectRatio="none" aria-hidden>
            <path fill="#249bff" d="M0 0H18C3 16 33 20 16 40H0Z" />
            <path fill="#50d6fc" d="M0 0H8C-3 13 25 19 9 40H0Z" />
          </svg>}
        </div>
      ) : (
        <span className="battery-level-unknown" aria-hidden="true">未知</span>
      )}
    </div>
  );
}
