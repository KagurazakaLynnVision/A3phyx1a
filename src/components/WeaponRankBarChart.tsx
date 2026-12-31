import { useState, type ReactNode } from 'react';
import { ARMOR_BASELINES, computeWeaponMetrics, type WeaponTtkData } from '../lib/weaponStats';
import './WeaponRankBarChart.css';

const metrics = [
  ['dps', 'DPS 秒伤排行（由高到低）'],
  ['ttk', 'TTK 击杀时间（由快到慢）'],
] as const;

interface Props {
  ttkData: WeaponTtkData;
  healthBaseline: number;
  onChangeHealth: (hp: number) => void;
  catFilter: string;
  renderWeaponIcon: (name: string) => ReactNode;
  onSelectWeapon: (name: string) => void;
}

export function WeaponRankBarChart({
  ttkData,
  healthBaseline,
  onChangeHealth,
  catFilter,
  renderWeaponIcon,
  onSelectWeapon,
}: Props) {
  const [metric, setMetric] = useState<'dps' | 'ttk'>('dps');
  const rows = ttkData.weapons
    .filter((w) => {
      if (catFilter === '全部') return true;
      if (catFilter === '能量武器') return w.ammo?.toLowerCase().includes('energy');
      if (catFilter === '狙击 / 射手') {
        return /狙击|射手/.test(w.category) || ['SR', 'Marksman', 'Sniper'].includes(w.class);
      }
      return w.category === catFilter;
    })
    .map((w) => computeWeaponMetrics(w, healthBaseline))
    .sort((a, b) => {
      const left = a[metric];
      const right = b[metric];
      if (left === null || right === null) return Number(left === null) - Number(right === null);
      return metric === 'dps' ? right - left : left - right;
    });
  const best = rows[0]?.[metric];

  return (
    <section
      className="gemini-surface weapon-rank-chart rounded-3xl p-4 sm:p-5"
      aria-label="武器排行条形统计图"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="weapon-rank-chart-title text-sm font-semibold">武器排行条形统计图</h2>
          <div className="flex flex-wrap gap-1" role="group" aria-label="护甲基准">
            {ARMOR_BASELINES.map((armor) => (
              <button
                key={armor.hp}
                type="button"
                aria-pressed={healthBaseline === armor.hp}
                onClick={() => onChangeHealth(armor.hp)}
                className="weapon-rank-chart-pill cursor-pointer rounded-full px-2 py-0.5 font-mono text-[11px] font-medium transition-colors"
              >
                {armor.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="排行指标">
          {metrics.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={metric === key}
              onClick={() => setMetric(key)}
              className="weapon-rank-chart-pill cursor-pointer rounded-full px-3 py-1.5 text-xs font-medium transition-colors"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {rows.length === 0 ? (
        <p role="status" className="weapon-rank-chart-muted py-5 text-center text-xs">
          该分类暂无实测条目
        </p>
      ) : (
        <>
          {metric === 'ttk' && (
            <p className="weapon-rank-chart-muted mb-2 text-right text-xs">
              击杀时间越短越快，条形越长
            </p>
          )}
          {rows.map((w, index) => {
            const value = w[metric];
            const top = index < 3 && value !== null;
            const ratio = best && value ? (metric === 'dps' ? value / best : best / value) : 0;
            return (
              <button
                key={w.name}
                type="button"
                onClick={() => onSelectWeapon(w.name)}
                className="weapon-rank-chart-row grid w-full cursor-pointer grid-cols-[1.5rem_1fr_auto] items-center gap-x-2 gap-y-1 rounded-xl px-2 py-2 text-left text-xs transition-colors lg:grid-cols-[1.5rem_18rem_1fr_5rem]"
              >
                <span
                  data-top={top ? 'true' : 'false'}
                  className="weapon-rank-chart-rank text-center font-semibold tabular-nums"
                >
                  {value === null ? '—' : index + 1}
                </span>
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  {renderWeaponIcon(w.name)}
                  {w.name}
                  {w.s31Note && (
                    <span
                      title={w.s31Note}
                      className="weapon-rank-chart-badge rounded-md px-1.5 py-0.5 text-[11px] font-medium"
                    >
                      S31 改动
                    </span>
                  )}
                </span>
                <span
                  aria-hidden="true"
                  className="weapon-rank-chart-track col-span-2 col-start-2 row-start-2 h-2 overflow-hidden rounded-full lg:col-auto lg:row-auto"
                >
                  <span
                    data-top={top ? 'true' : 'false'}
                    className="weapon-rank-chart-fill block h-full origin-left rounded-full transition-transform duration-200 motion-reduce:transition-none"
                    style={{
                      transform: `scaleX(${Math.max(0, Math.min(1, ratio))})`,
                    }}
                  />
                </span>
                <span className="text-right font-semibold tabular-nums">
                  {value === null ? '—' : metric === 'dps' ? `${value} DPS` : `${value.toFixed(2)}s`}
                </span>
              </button>
            );
          })}
        </>
      )}
      <footer className="weapon-rank-chart-footer mt-3 border-t pt-3 text-[11px]">
        {ttkData.patchCovered} · {healthBaseline} HP 身体命中实时重算（基准更新 {ttkData.sourceUpdatedAt}）{' '}
        <a
          href={ttkData.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="weapon-rank-chart-link hover:underline"
        >
          [1]
        </a>
        {' · 支持热更新 · — 表示暂无射速数据'}
      </footer>
    </section>
  );
}
