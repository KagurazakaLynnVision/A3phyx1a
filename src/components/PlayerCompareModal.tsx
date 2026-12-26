import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Scale, X, Trash2 } from 'lucide-react';
import { calcCm360 } from './SensitivityCalculator';
import type { PlayerDetailTarget } from './PlayerDetailModal';
import { REGION_LABELS } from '../data/liquipediaPlayers';
import { PlayerAvatar } from './PlayerAvatar';

interface PlayerCompareModalProps {
  open: boolean;
  items: PlayerDetailTarget[];
  onClose: () => void;
  onRemove: (key: string) => void;
  onClear: () => void;
}

export function getCompareKey(t: PlayerDetailTarget): string {
  return t.kind === 'dynamic' ? `d:${t.profile.id}` : `w:${t.entry.id}`;
}

interface CompareSnapshot {
  key: string;
  name: string;
  avatarUrl?: string;
  region: string;
  team: string;
  status: string;
  input: string;
  updatedAt: string;
  dpi: string;
  sens: string;
  edpi: string;
  cm360: string;
  pollingRate: string;
  resolution: string;
  mouse: string;
  mousepad: string;
  keyboard: string;
  monitor: string;
  headset: string;
  controller: string;
}

function toSnapshot(t: PlayerDetailTarget): CompareSnapshot {
  if (t.kind === 'dynamic') {
    const p = t.profile;
    const dpi = Number(p.sensitivityMeta?.dpi ?? 0);
    const sens = Number(p.sensitivityMeta?.sens ?? 0);
    const edpi = p.sensitivityMeta?.edpi ? String(p.sensitivityMeta.edpi) : dpi > 0 && sens > 0 ? String(Math.round(dpi * sens)) : '';
    return {
      key: getCompareKey(t),
      name: p.name,
      avatarUrl: p.avatarUrl,
      region: p.region || '—',
      team: p.bio?.team || '—',
      status: p.bio?.status || '—',
      input: p.bio?.input || (p.peripherals?.controller ? 'Controller' : '—'),
      updatedAt: p.verifiedDate || '—',
      dpi: dpi > 0 ? String(dpi) : '—',
      sens: sens > 0 ? String(sens) : '—',
      edpi: edpi || '—',
      cm360: dpi > 0 && sens > 0 ? `${calcCm360(dpi, sens).toFixed(1)} cm` : '—',
      pollingRate: p.sensitivityMeta?.pollingRate || '—',
      resolution: p.autoApply.resolutionLabel || p.peripherals?.resolution || '—',
      mouse: p.peripherals?.mouse || '—',
      mousepad: p.peripherals?.mousepad || '—',
      keyboard: p.peripherals?.keyboard || '—',
      monitor: p.peripherals?.monitor || '—',
      headset: p.peripherals?.headset || '—',
      controller: p.peripherals?.controller || '—',
    };
  }
  const e = t.entry;
  const dpi = Number(e.dpi || 0);
  const sens = Number(e.sensitivity || 0);
  const edpi = e.edpi || (dpi > 0 && sens > 0 ? String(Math.round(dpi * sens)) : '');
  return {
    key: getCompareKey(t),
    name: e.name,
    avatarUrl: e.photoUrl,
    region: REGION_LABELS[e.region] || e.region || '—',
    team: e.team || e.bio?.team || '—',
    status: e.bio?.status || '—',
    input: e.bio?.input || (e.peripherals.controller ? 'Controller' : '—'),
    updatedAt: e.hardwareUpdated || e.lastUpdated || '—',
    dpi: dpi > 0 ? String(dpi) : '—',
    sens: sens > 0 ? String(sens) : '—',
    edpi: edpi || '—',
    cm360: dpi > 0 && sens > 0 ? `${calcCm360(dpi, sens).toFixed(1)} cm` : '—',
    pollingRate: e.pollingRate || '—',
    resolution: e.peripherals.resolution || '—',
    mouse: e.peripherals.mouse || '—',
    mousepad: e.peripherals.mousepad || '—',
    keyboard: e.peripherals.keyboard || '—',
    monitor: e.peripherals.monitor || '—',
    headset: e.peripherals.headset || '—',
    controller: e.peripherals.controller || '—',
  };
}

const COMPARE_ROWS: Array<{ key: keyof CompareSnapshot; label: string; mono?: boolean }> = [
  { key: 'team', label: '当前战队' },
  { key: 'status', label: '状态' },
  { key: 'input', label: '输入设备' },
  { key: 'updatedAt', label: '更新日期', mono: true },
  { key: 'dpi', label: 'DPI', mono: true },
  { key: 'sens', label: '灵敏度', mono: true },
  { key: 'edpi', label: 'eDPI', mono: true },
  { key: 'cm360', label: 'cm/360°', mono: true },
  { key: 'pollingRate', label: '回报率', mono: true },
  { key: 'resolution', label: '分辨率', mono: true },
  { key: 'mouse', label: '鼠标' },
  { key: 'mousepad', label: '鼠标垫' },
  { key: 'keyboard', label: '键盘' },
  { key: 'monitor', label: '显示器' },
  { key: 'headset', label: '耳机' },
  { key: 'controller', label: '手柄' },
];

export function PlayerCompareModal({ open, items, onClose, onRemove, onClear }: PlayerCompareModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const snaps = items.map(toSnapshot);

  return (
    <AnimatePresence>
      {open && (
        <div data-glass-skip="" className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/45 backdrop-blur-md"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 10 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="liquid-glass relative z-10 max-h-[88vh] w-full max-w-4xl overflow-auto rounded-[28px] p-5 sm:p-6"
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Scale className="h-5 w-5" style={{ color: 'var(--accent-text)' }} />
                <div>
                  <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                    选手外设与参数横评对比（{snaps.length} / 3）
                  </h2>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    高亮行表示两位及以上选手之间存在差异
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {snaps.length > 0 && (
                  <button
                    type="button"
                    onClick={onClear}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> 清空
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="关闭对比弹窗"
                  className="cursor-pointer rounded-full p-2 hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {snaps.length === 0 ? (
              <div className="rounded-2xl border p-8 text-center text-xs" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
                还没有加入对比的选手，请在选手列表或详情弹窗中点击「加入对比」（最多 3 位）。
              </div>
            ) : (
              <div className="overflow-x-auto rounded-2xl border" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}>
                <table className="w-full min-w-[540px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                      <th className="w-28 px-4 py-3 text-left font-semibold" style={{ color: 'var(--text-muted)' }}>
                        项目
                      </th>
                      {snaps.map((s) => (
                        <th key={s.key} className="px-4 py-3 text-left">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <PlayerAvatar name={s.name} avatarUrl={s.avatarUrl} size="sm" rounded="xl" />
                              <div className="min-w-0">
                                <div className="truncate font-bold" style={{ color: 'var(--text-primary)' }}>
                                  {s.name}
                                </div>
                                <div className="truncate text-[10.5px] font-normal" style={{ color: 'var(--text-muted)' }}>
                                  {s.region}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => onRemove(s.key)}
                              aria-label={`移除 ${s.name}`}
                              className="cursor-pointer rounded-full p-1 hover:bg-[var(--bg-hover)]"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                    {COMPARE_ROWS.map((row) => {
                      const vals = snaps.map((s) => String(s[row.key] || '—'));
                      const distinctNonEmpty = new Set(vals.filter((v) => v !== '—'));
                      const isDiff = snaps.length >= 2 && distinctNonEmpty.size > 1;
                      return (
                        <tr
                          key={row.key}
                          style={{ backgroundColor: isDiff ? 'var(--accent-soft)' : 'transparent' }}
                        >
                          <td className="px-4 py-2.5 font-medium" style={{ color: isDiff ? 'var(--accent-text)' : 'var(--text-muted)' }}>
                            {row.label}
                          </td>
                          {snaps.map((s) => (
                            <td
                              key={s.key}
                              className={`px-4 py-2.5 ${row.mono ? 'font-mono tabular-nums' : ''}`}
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {s[row.key]}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
