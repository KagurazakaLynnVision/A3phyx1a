import { useEffect, useId, useState } from 'react';
import { bridge } from '../lib/tauriBridge';
import { isBackgroundThrottled, isGameModeActive, subscribeThrottleState } from '../lib/gameModeRuntime';
import {
  formatUtilizationValue,
  getGaugeAriaLabel,
  getGaugeLabelText,
  getUtilizationStatusText,
  normalizePercent,
  startUtilizationMonitor,
  type UtilizationState,
} from '../lib/utilizationMonitor';
import './SystemUtilizationGauges.css';

type Kind = 'cpu' | 'ram' | 'gpu';
const TICKS = 24;
const RADIUS = 30;
const LENGTH = 2 * Math.PI * RADIUS;

function Ring({ kind, label, value, state }: { kind: Kind; label: string; value: number | null; state: UtilizationState }) {
  const gradient = useId();
  const normalized = normalizePercent(value);
  const known = normalized !== null;
  const shown = formatUtilizationValue(normalized);
  const lit = known ? Math.ceil((normalized / 100) * TICKS) : 0;

  return (
    <div className={`util-gauge util-${kind}`}>
      <svg viewBox="0 0 76 76" role="img" aria-label={getGaugeAriaLabel(label, normalized, state)}>
        {kind === 'cpu' ? (
          Array.from({ length: TICKS }, (_, i) => (
            <line key={i} x1="38" y1="4" x2="38" y2="12"
              transform={`rotate(${(i * 360) / TICKS} 38 38)`}
              className={i < lit ? 'util-tick util-tick-on' : 'util-tick'}
              style={i < lit ? { stroke: `hsl(${(i / (TICKS - 1)) * 30} 85% var(--util-warm-light))` } : undefined} />
          ))
        ) : (
          <>
            <defs>
              <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" style={{ stopColor: 'var(--util-from)' }} />
                <stop offset="1" style={{ stopColor: 'var(--util-to)' }} />
              </linearGradient>
            </defs>
            <circle cx="38" cy="38" r={RADIUS} className={known ? 'util-track' : 'util-track util-track-unknown'} />
            {known && normalized > 0 && (
              <circle cx="38" cy="38" r={RADIUS} className="util-arc" stroke={`url(#${gradient})`}
                strokeDasharray={`${(normalized / 100) * LENGTH} ${LENGTH}`} transform="rotate(-90 38 38)" />
            )}
          </>
        )}
        <text x="38" y="39" className="util-value">
          {known ? <>{shown}<tspan className="util-unit">%</tspan></> : '—'}
        </text>
      </svg>
      {known && <span aria-hidden="true" className="util-inline-value">{shown}%</span>}
      <span className="util-label">{getGaugeLabelText(label, normalized, state)}</span>
    </div>
  );
}

function statusText(state: UtilizationState) {
  return getUtilizationStatusText(state, isGameModeActive() ? '游戏模式' : '应用在后台');
}

export function SystemUtilizationGauges() {
  const [state, setState] = useState<UtilizationState>({ status: 'loading', reading: null });

  useEffect(() => startUtilizationMonitor({
    read: bridge.getSystemUtilization,
    isThrottled: isBackgroundThrottled,
    subscribe: subscribeThrottleState,
    onState: setState,
  }), []);

  const { status, reading } = state;
  return (
    <div className="util" data-status={status}>
      <div className="util-head">
        <span className="util-title">占用率</span>
        {reading?.simulated && <span className="util-preview">网页预览 · 模拟数据，非本机占用</span>}
        <span className="util-status" role="status">{statusText(state)}</span>
      </div>
      <div className="util-row">
        <Ring kind="cpu" label="CPU" value={reading?.cpuPercent ?? null} state={state} />
        <Ring kind="ram" label="内存" value={reading?.ramPercent ?? null} state={state} />
        <Ring kind="gpu" label="GPU" value={reading?.gpuPercent ?? null} state={state} />
      </div>
    </div>
  );
}
