import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Download, Search, Users } from 'lucide-react';
import {
  PERIPHERAL_CATALOG,
  PERIPHERAL_CATEGORY_LABELS,
  PeripheralCatalogItem,
  PeripheralCategory,
  getPeripheralImageUrl,
} from '../data/peripheralCatalog';
import { PlayerPresetProfile } from '../data/playerPresets';
import { LiquipediaPlayerEntry } from '../data/liquipediaPlayers';
import { MOTION_SPRINGS } from '../lib/motion';
import { PlayerAvatar } from './PlayerAvatar';

function GearThumb({ item }: { item: PeripheralCatalogItem }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <PlayerAvatar name={`${item.brand} ${item.name}`} size="xl" rounded="2xl" />;
  }
  return (
    <img
      src={getPeripheralImageUrl(item)}
      alt={item.name}
      loading="lazy"
      draggable={false}
      onError={() => setFailed(true)}
      className="h-full w-full object-contain drop-shadow-[0_10px_14px_rgba(0,0,0,0.24)] transition-transform duration-200 group-hover:scale-105"
    />
  );
}

interface GearCatalogPanelProps {
  query: string;
  setQuery: (q: string) => void;
  curatedPlayers: PlayerPresetProfile[];
  wikiPlayers: LiquipediaPlayerEntry[];
  onSelectGear: (item: PeripheralCatalogItem) => void;
}

const CATEGORIES: Array<'all' | PeripheralCategory> = [
  'all',
  'mouse',
  'keyboard',
  'monitor',
  'mousepad',
  'headset',
  'controller',
];

export function GearCatalogPanel({
  query,
  setQuery,
  curatedPlayers,
  wikiPlayers,
  onSelectGear,
}: GearCatalogPanelProps) {
  const [cat, setCat] = useState<'all' | PeripheralCategory>('all');

  const counts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of PERIPHERAL_CATALOG) {
      const seen = new Set<string>();
      for (const p of curatedPlayers) {
        const val = p.peripherals?.[item.category] || '';
        if (val && item.matchers.some((re) => re.test(val))) seen.add(p.id.toLowerCase());
      }
      for (const p of wikiPlayers) {
        const val = p.peripherals?.[item.category] || '';
        if (val && item.matchers.some((re) => re.test(val))) seen.add(p.id.toLowerCase());
      }
      map[item.id] = seen.size;
    }
    return map;
  }, [curatedPlayers, wikiPlayers]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return PERIPHERAL_CATALOG.filter((item) => {
      if (cat !== 'all' && item.category !== cat) return false;
      if (!q) return true;
      const hay = [
        item.name,
        item.brand,
        PERIPHERAL_CATEGORY_LABELS[item.category],
        item.summary,
        item.driver.name,
        ...item.specs.map((s) => `${s.label} ${s.value}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    }).sort((a, b) => (counts[b.id] || 0) - (counts[a.id] || 0));
  }, [cat, query, counts]);

  return (
    <div className="space-y-4">
      <div className="gemini-surface flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORIES.map((c) => {
            const active = cat === c;
            const label = c === 'all' ? `全部 (${PERIPHERAL_CATALOG.length})` : PERIPHERAL_CATEGORY_LABELS[c];
            return (
              <button
                key={c}
                type="button"
                onClick={() => setCat(c)}
                className="relative cursor-pointer rounded-full px-3 py-1.5 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: active ? 'var(--accent)' : 'var(--bg-card-subtle)',
                  color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜鼠标 / 磁轴 / 480Hz / 驱动…"
            className="w-full rounded-full border py-1.5 pr-3 pl-8 text-xs outline-none focus:border-[var(--accent)]"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {filtered.map((item) => {
          const used = counts[item.id] || 0;
          return (
            <motion.button
              key={item.id}
              type="button"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.98 }}
              transition={MOTION_SPRINGS.press}
              onClick={() => onSelectGear(item)}
              className="gemini-surface group flex cursor-pointer flex-col overflow-hidden rounded-3xl border p-3.5 text-left transition-colors hover:border-[var(--accent)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div
                className="relative flex h-32 w-full items-center justify-center rounded-2xl p-3"
                style={{
                  background:
                    'radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--accent) 8%, transparent) 0%, var(--bg-card-subtle) 75%)',
                }}
              >
                <GearThumb item={item} />
                <span
                  className="absolute top-2 left-2 rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}
                >
                  {PERIPHERAL_CATEGORY_LABELS[item.category]}
                </span>
              </div>

              <div className="mt-2.5 flex-1">
                <div className="text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                  {item.brand}
                </div>
                <div className="mt-0.5 line-clamp-2 text-xs font-semibold leading-snug" style={{ color: 'var(--text-primary)' }}>
                  {item.name}
                </div>
              </div>

              <div className="mt-2.5 flex items-center justify-between gap-1 text-[10.5px]">
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono font-medium"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                >
                  <Users className="h-2.5 w-2.5" /> {used} 人
                </span>
                <span className="inline-flex min-w-0 items-center gap-0.5 truncate" style={{ color: 'var(--text-muted)' }}>
                  <Download className="h-2.5 w-2.5 shrink-0" />
                  <span className="truncate">{item.driver.url ? item.driver.name : '免驱'}</span>
                </span>
              </div>
            </motion.button>
          );
        })}
      </div>

      {filtered.length === 0 && (
        <div className="gemini-surface rounded-3xl py-12 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
          没有找到匹配的外设，换个关键词试试。
        </div>
      )}
    </div>
  );
}
