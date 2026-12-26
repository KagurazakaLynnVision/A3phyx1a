import { useEffect, useMemo, useState } from 'react';
import Select from 'react-select';
import type { LegacyColumnDef } from '@tanstack/react-table/legacy';
import { Ban, Crosshair, ExternalLink, LayoutGrid, Shield, Sparkles, Table2, Trophy, Users } from 'lucide-react';
import bundledMetaRaw from '../../presets/algs_meta.json';
import alsMetaRaw from '../../presets/als_competitive_meta.json';
import legendMeta from '../../presets/legend_meta.json';
import { buildChannelEndpoints } from '../config/endpoints';
import { buildGlassSelectStyles, type SelectOption } from './ui/glassSelectStyles';
import { MetaSortableTable } from './ui/MetaSortableTable';

interface AlgsWeaponStat {
  weapon: string;
  ammoType: string;
  gunType: string;
  kills: number;
  image: string;
}

interface AlgsLegendStat {
  name: string;
  kills: number;
  damage: number;
  killSharePct?: number;
  image: string;
}

interface AlgsMetaEvent {
  id: string;
  slug: string;
  label: string;
  tournament: string;
  region: string;
  startDate: string;
  weapons: AlgsWeaponStat[];
  legends: AlgsLegendStat[];
}

interface AlgsMetaPayload {
  source: string;
  sourceUrl: string;
  season: string;
  fetchedAt: string;
  seasonWeapons: AlgsWeaponStat[];
  events: AlgsMetaEvent[];
}

interface AlsLegendRow {
  name: string;
  pickCount: number;
  pickRatePct: number;
  avgPlacement: number;
  winRatePct: number;
  top5Pct: number;
  fwrPct: number;
  kills: number;
  damage: number;
}

interface AlsSquadRow {
  comp: string;
  pickCount: number;
  pickRatePct: number;
  avgPlacement: number;
  winRatePct: number;
  top5Pct: number;
  fwrPct: number;
  kills: number;
}

interface AlsUpgradeRow {
  legend: string;
  upgrade: string;
  level: number;
  count: number;
  pickRatePct: number;
}

interface AlsWeaponRow {
  weapon: string;
  kills: number;
  damage: number;
  knockdowns: number;
  playtime: string;
  accuracyPct: number;
  downSharePct: number;
  dps: number;
}

interface AlsCompetitiveMetaPayload {
  source: string;
  sourceUrl: string;
  build: string;
  fetchedAt: string;
  note: string;
  legends: AlsLegendRow[];
  squads: AlsSquadRow[];
  upgrades: AlsUpgradeRow[];
  upgradesByLegend: Record<string, AlsUpgradeRow[]>;
  amps: { name: string; count: number; pickRatePct: number }[];
  bans: { legend: string; banCount: number; seriesBannedIn: number; avgBanGame: number; earliestBan: number; latestBan: number }[];
  weapons: AlsWeaponRow[];
}

const BUNDLED_META = bundledMetaRaw as unknown as AlgsMetaPayload;
const ALS_META = alsMetaRaw as unknown as AlsCompetitiveMetaPayload;

const LEGEND_BY_EN = new Map(
  legendMeta.legends.map((l) => [l.nameEn.trim().toLowerCase(), l]),
);

const GUN_TYPE_ZH: Record<string, string> = {
  'Submachine Gun': '冲锋枪',
  'Assault Rifle': '突击步枪',
  'Shotgun': '霰弹枪',
  'Marksman': '射手武器',
  'Sniper Rifle': '狙击枪',
  'Light Machine Gun': '轻机枪',
  'Pistol': '手枪',
};

const AMMO_COLOR: Record<string, string> = {
  heavy: '#22c55e',
  light: '#f59e0b',
  energy: '#84cc16',
  shotgun: '#ef4444',
  sniper: '#8b5cf6',
  'mythic-light': '#ec4899',
  'mythic-heavy': '#ec4899',
  'mythic-energy': '#ec4899',
  'mythic-shotgun': '#ec4899',
  'mythic-sniper': '#ec4899',
};

type PanelTab = 'legends' | 'weapons' | 'als_legends' | 'als_upgrades' | 'als_weapons' | 'als_squads';

export function AlgsCompetitiveMetaPanel({
  onSelectLegend,
}: {
  onSelectLegend?: (legendId: string) => void;
}) {
  const [meta, setMeta] = useState<AlgsMetaPayload>(BUNDLED_META);
  const [selectedEventId, setSelectedEventId] = useState<string>(
    BUNDLED_META.events[0]?.id ?? 'season',
  );
  const [mode, setMode] = useState<PanelTab>('als_legends');
  const [viewLayout, setViewLayout] = useState<'grid' | 'table'>('grid');
  const [upgradeFilter, setUpgradeFilter] = useState('');

  useEffect(() => {
    let cancelled = false;
    const url = buildChannelEndpoints('jsdelivr', '').algsMetaUrl;
    fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((remote: AlgsMetaPayload | null) => {
        if (!cancelled && remote && Array.isArray(remote.events) && remote.events.length > 0) {
          setMeta(remote);
        }
      })
      .catch(() => {
        // Keep bundled dataset silently when offline.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const activeEvent = useMemo(
    () => meta.events.find((e) => e.id === selectedEventId) ?? meta.events[0],
    [meta.events, selectedEventId],
  );

  const weapons = selectedEventId === 'season' ? meta.seasonWeapons : activeEvent?.weapons ?? [];
  const legends = activeEvent?.legends ?? [];
  const maxWeaponKills = Math.max(1, ...weapons.map((w) => w.kills));
  const maxLegendKills = Math.max(1, ...legends.map((l) => l.kills));
  const maxAlsLegendPick = Math.max(1, ...ALS_META.legends.map((l) => l.pickRatePct));
  const maxAlsWeaponKills = Math.max(1, ...ALS_META.weapons.map((w) => w.kills));

  const groupedUpgrades = useMemo(() => {
    const q = upgradeFilter.trim().toLowerCase();
    const groups = new Map<string, { legend: string; l1: AlsUpgradeRow[]; l2: AlsUpgradeRow[]; totalPick: number }>();
    for (const u of ALS_META.upgrades) {
      const local = LEGEND_BY_EN.get(u.legend.toLowerCase());
      if (q && !`${u.legend} ${local?.nameZh ?? ''} ${u.upgrade}`.toLowerCase().includes(q)) continue;
      let g = groups.get(u.legend);
      if (!g) {
        const legRow = ALS_META.legends.find((l) => l.name.toLowerCase() === u.legend.toLowerCase());
        g = { legend: u.legend, l1: [], l2: [], totalPick: legRow?.pickCount ?? 0 };
        groups.set(u.legend, g);
      }
      if (u.level === 1) g.l1.push(u);
      else g.l2.push(u);
    }
    return Array.from(groups.values())
      .map((g) => ({
        ...g,
        l1: [...g.l1].sort((a, b) => b.pickRatePct - a.pickRatePct),
        l2: [...g.l2].sort((a, b) => b.pickRatePct - a.pickRatePct),
      }))
      .sort((a, b) => b.totalPick - a.totalPick);
  }, [upgradeFilter]);

  const isEaMode = mode === 'legends' || mode === 'weapons';
  const eventSelectStyles = useMemo(() => buildGlassSelectStyles<false>(240), []);
  const eventOptions = useMemo<SelectOption[]>(() => {
    const list: SelectOption[] = meta.events.map((ev) => ({
      value: ev.id,
      label: `${ev.label} (${ev.startDate})`,
    }));
    if (mode === 'weapons') {
      list.unshift({ value: 'season', label: 'Year 6 全赛季汇总' });
    }
    return list;
  }, [meta.events, mode]);

  const legendColumns = useMemo<LegacyColumnDef<AlsLegendRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: '传奇',
        cell: (info) => {
          const en = String(info.getValue());
          const local = LEGEND_BY_EN.get(en.toLowerCase());
          return (
            <span className="inline-flex items-center gap-2 font-semibold text-[var(--text-primary)]">
              {local && <img src={import.meta.env.BASE_URL + local.avatar} alt="" className="h-6 w-6 rounded-md object-cover object-top" />}
              {local?.nameZh || en}
            </span>
          );
        },
      },
      { accessorKey: 'pickRatePct', header: '选取率', cell: (i) => <span className="font-mono font-semibold text-[var(--text-primary)]">{Number(i.getValue()).toFixed(1)}%</span> },
      { accessorKey: 'winRatePct', header: '吃鸡率', cell: (i) => <span className="font-mono">{Number(i.getValue()).toFixed(1)}%</span> },
      { accessorKey: 'fwrPct', header: 'FWR', cell: (i) => <span className="font-mono">{Number(i.getValue()).toFixed(1)}%</span> },
      { accessorKey: 'avgPlacement', header: '均名', cell: (i) => <span className="font-mono">{Number(i.getValue()).toFixed(1)}</span> },
      { accessorKey: 'kills', header: '击杀', cell: (i) => <span className="font-mono">{Number(i.getValue()).toLocaleString()}</span> },
      { accessorKey: 'damage', header: '伤害', cell: (i) => <span className="font-mono">{(Number(i.getValue()) / 10000).toFixed(1)} 万</span> },
    ],
    [],
  );

  const weaponColumns = useMemo<LegacyColumnDef<AlsWeaponRow, unknown>[]>(
    () => [
      { accessorKey: 'weapon', header: '武器', cell: (i) => <span className="font-semibold text-[var(--text-primary)]">{String(i.getValue())}</span> },
      { accessorKey: 'kills', header: '击杀', cell: (i) => <span className="font-mono font-semibold text-[var(--text-primary)]">{Number(i.getValue()).toLocaleString()}</span> },
      { accessorKey: 'downSharePct', header: '倒地占比', cell: (i) => <span className="font-mono">{Number(i.getValue()).toFixed(1)}%</span> },
      { accessorKey: 'accuracyPct', header: '命中率', cell: (i) => <span className="font-mono">{Number(i.getValue()).toFixed(1)}%</span> },
      { accessorKey: 'damage', header: '伤害', cell: (i) => <span className="font-mono">{(Number(i.getValue()) / 10000).toFixed(1)} 万</span> },
      { accessorKey: 'dps', header: 'DPS', cell: (i) => <span className="font-mono">{Number(i.getValue()).toFixed(1)}</span> },
    ],
    [],
  );

  return (
    <section className="gemini-surface space-y-4 rounded-3xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Trophy className="h-4 w-4" style={{ color: 'var(--accent)' }} />
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              ALGS 比赛实战环境（选取率 / 天赋选择率 / 武器 / 阵容）
            </h2>
            <span
              className="rounded-full px-2 py-0.5 font-mono text-[10.5px] font-medium"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
            >
              {isEaMode ? `${meta.season} · EA 官方` : ALS_META.build}
            </span>
          </div>
          <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {isEaMode
              ? `EA ALGS 官方统计接口（更新于 ${meta.fetchedAt.slice(0, 10)}）。`
              : `${ALS_META.note}`}
          </p>
        </div>
        <a
          href={isEaMode ? meta.sourceUrl : ALS_META.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-text)' }}
        >
          {isEaMode ? 'algs.ea.com' : 'ALS Competitive Meta'} <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      {/* Mode tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            ['als_legends', '选取率/吃鸡率', Shield],
            ['als_upgrades', '天赋选择率', Sparkles],
            ['als_weapons', '武器命中/倒地占比', Crosshair],
            ['als_squads', '阵容 & Ban / 增幅', Users],
            ['legends', 'EA 赛事传奇击杀', Trophy],
            ['weapons', 'EA 赛事武器击杀', Crosshair],
          ] as const
        ).map(([id, label, Icon]) => {
          const active = mode === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setMode(id);
                if (id === 'legends' && selectedEventId === 'season' && meta.events[0]) {
                  setSelectedEventId(meta.events[0].id);
                }
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-medium transition-colors"
              style={{
                borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                backgroundColor: active ? 'var(--accent)' : 'var(--bg-card)',
                color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
              }}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          );
        })}

        {(mode === 'als_legends' || mode === 'als_weapons') && (
          <div className="ml-auto inline-flex rounded-full border p-0.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}>
            {([
              ['grid', '卡片', LayoutGrid],
              ['table', '表格', Table2],
            ] as const).map(([v, label, Icon]) => (
              <button
                key={v}
                type="button"
                onClick={() => setViewLayout(v)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors"
                style={{
                  backgroundColor: viewLayout === v ? 'var(--accent)' : 'transparent',
                  color: viewLayout === v ? 'var(--accent-fg)' : 'var(--text-secondary)',
                }}
              >
                <Icon className="h-3 w-3" /> {label}
              </button>
            ))}
          </div>
        )}

        {isEaMode && (
          <div className="ml-auto">
            <Select<SelectOption, false>
              inputId="algs-meta-event"
              aria-label="选择 ALGS 赛事"
              value={eventOptions.find((o) => o.value === selectedEventId) ?? eventOptions[0]}
              options={eventOptions}
              isSearchable
              noOptionsMessage={() => '未找到匹配赛事'}
              menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
              styles={eventSelectStyles}
              onChange={(opt) => {
                if (opt) setSelectedEventId(opt.value);
              }}
            />
          </div>
        )}
      </div>

      {/* ALS Legends Pick Rate / Win Rate / FWR */}
      {mode === 'als_legends' && viewLayout === 'table' && (
        <MetaSortableTable
          data={ALS_META.legends}
          columns={legendColumns}
          initialSort={[{ id: 'pickRatePct', desc: true }]}
          hints={{
            fwrPct: 'Fight Win Rate：遭遇战/团战胜率（越高代表该传奇正面对枪贡献越大）',
            avgPlacement: '平均名次（数值越低代表稳定性越强）',
            pickRatePct: 'ALGS 职业赛场对局选取率',
          }}
          onRowClick={(row) => {
            const local = LEGEND_BY_EN.get(row.name.toLowerCase());
            if (local && onSelectLegend) onSelectLegend(local.id);
          }}
        />
      )}
      {mode === 'als_legends' && viewLayout === 'grid' && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {ALS_META.legends.map((l, idx) => {
            const local = LEGEND_BY_EN.get(l.name.toLowerCase());
            const pct = Math.max(2, (l.pickRatePct / maxAlsLegendPick) * 100);
            return (
              <button
                key={l.name}
                type="button"
                disabled={!local || !onSelectLegend}
                onClick={() => local && onSelectLegend?.(local.id)}
                className="flex cursor-pointer items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-colors hover:border-[var(--accent)] disabled:cursor-default"
                style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <span className="w-5 shrink-0 text-center font-mono text-[11px] font-bold text-[var(--text-muted)]">
                  #{idx + 1}
                </span>
                {local && (
                  <img
                    src={import.meta.env.BASE_URL + local.avatar}
                    alt=""
                    loading="lazy"
                    className="h-9 w-9 shrink-0 rounded-xl bg-current/5 object-cover object-top"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {local?.nameZh || l.name}
                    </span>
                    <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-[var(--text-primary)]">
                      {l.pickRatePct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-black/15">
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: 'var(--accent)' }} />
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-2 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                    <span>胜率 {l.winRatePct.toFixed(1)}%</span>
                    <span>团战 {l.fwrPct.toFixed(1)}%</span>
                    <span>均名 {l.avgPlacement.toFixed(1)}</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* ALS Upgrade / Perk Order */}
      {mode === 'als_upgrades' && (
        <div className="space-y-3">
          <input
            type="text"
            value={upgradeFilter}
            onChange={(e) => setUpgradeFilter(e.target.value)}
            placeholder="筛选传奇名或天赋名…"
            className="w-full max-w-xs rounded-xl border px-3 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {groupedUpgrades.map((g) => {
              const local = LEGEND_BY_EN.get(g.legend.toLowerCase());
              return (
                <div
                  key={g.legend}
                  className="space-y-2 rounded-2xl border p-3.5"
                  style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={!local || !onSelectLegend}
                      onClick={() => local && onSelectLegend?.(local.id)}
                      className="inline-flex cursor-pointer items-center gap-2 text-left hover:text-[var(--accent-text)] disabled:cursor-default"
                    >
                      {local && (
                        <img
                          src={import.meta.env.BASE_URL + local.avatar}
                          alt=""
                          loading="lazy"
                          className="h-7 w-7 rounded-lg bg-current/5 object-cover object-top"
                        />
                      )}
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        {local?.nameZh || g.legend}
                      </span>
                    </button>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      样本 {g.totalPick} 局次
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {[
                      { label: '蓝甲 (L1)', color: '#38bdf8', rows: g.l1 },
                      { label: '紫甲 (L2)', color: '#c084fc', rows: g.l2 },
                    ].map((tier) => (
                      <div key={tier.label} className="space-y-1 rounded-xl bg-[var(--bg-card)] p-2">
                        <div className="text-[11px] font-semibold" style={{ color: tier.color }}>
                          {tier.label}
                        </div>
                        {tier.rows.length ? (
                          tier.rows.map((u) => (
                            <div key={`${u.level}-${u.upgrade}`} className="flex items-center justify-between gap-1.5 text-[10.5px]">
                              <span className="truncate text-[var(--text-primary)]" title={u.upgrade}>
                                {u.upgrade}
                              </span>
                              <span className="shrink-0 font-mono font-semibold tabular-nums text-[var(--text-secondary)]">
                                {u.pickRatePct.toFixed(1)}%
                              </span>
                            </div>
                          ))
                        ) : (
                          <div className="text-[11px] text-[var(--text-muted)]">暂无样本</div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ALS Weapons (Kills / Damage / Accuracy / Down Share) */}
      {mode === 'als_weapons' && viewLayout === 'table' && (
        <MetaSortableTable
          data={ALS_META.weapons}
          columns={weaponColumns}
          initialSort={[{ id: 'kills', desc: true }]}
          hints={{
            downSharePct: '倒地占比：该武器造成的击倒占全部击倒的比例',
            accuracyPct: '职业选手使用该武器的平均命中率',
          }}
        />
      )}
      {mode === 'als_weapons' && viewLayout === 'grid' && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {ALS_META.weapons.map((w, idx) => {
            const pct = Math.max(2, (w.kills / maxAlsWeaponKills) * 100);
            return (
              <div
                key={w.weapon}
                className="space-y-1 rounded-2xl border px-3 py-2.5"
                style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                    <span className="mr-1.5 font-mono text-[10.5px] text-[var(--text-muted)]">#{idx + 1}</span>
                    {w.weapon}
                  </span>
                  <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-[var(--text-primary)]">
                    {w.kills} 杀
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-black/15">
                  <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: 'var(--accent)' }} />
                </div>
                <div className="flex flex-wrap justify-between gap-x-2 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                  <span>倒地占比 {w.downSharePct.toFixed(1)}%</span>
                  <span>命中 {w.accuracyPct.toFixed(1)}%</span>
                  <span>伤 {(w.damage / 10000).toFixed(1)} 万</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ALS Squad Comps + Bans + Amps */}
      {mode === 'als_squads' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {ALS_META.squads.slice(0, 12).map((s, idx) => (
              <div
                key={s.comp}
                className="flex items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs"
                style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold text-[var(--text-primary)]">
                    <span className="mr-1.5 font-mono text-[10.5px] text-[var(--text-muted)]">#{idx + 1}</span>
                    {s.comp}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                    胜率 {s.winRatePct.toFixed(1)}% · Top5 {s.top5Pct.toFixed(1)}% · 团战 {s.fwrPct.toFixed(1)}% · 均名 {s.avgPlacement.toFixed(1)}
                  </div>
                </div>
                <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-[var(--text-primary)]">
                  {s.pickRatePct.toFixed(2)}%
                </span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-2xl border p-3.5" style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}>
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                <Ban className="h-3.5 w-3.5 text-[var(--warning)]" /> 传奇 Ban 榜（平均第几局被 Ban）
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ALS_META.bans.slice(0, 10).map((b) => {
                  const local = LEGEND_BY_EN.get(b.legend.toLowerCase());
                  return (
                    <span
                      key={b.legend}
                      className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 text-[11px] text-[var(--text-primary)]"
                    >
                      {local?.nameZh || b.legend}{' '}
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        {b.banCount}次 · 均#{b.avgBanGame.toFixed(1)}局
                      </span>
                    </span>
                  );
                })}
              </div>
            </div>

            <div className="rounded-2xl border p-3.5" style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}>
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" /> 紫甲增幅 (Amp) 选用率
              </div>
              <div className="space-y-1.5">
                {ALS_META.amps.map((a) => (
                  <div key={a.name} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="truncate text-[var(--text-primary)]">{a.name.replace(' (Level 3)', '')}</span>
                    <span className="shrink-0 font-mono font-semibold tabular-nums text-[var(--text-secondary)]">
                      {a.pickRatePct.toFixed(1)}% ({a.count})
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* EA Official Legends */}
      {mode === 'legends' && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {legends.map((l, idx) => {
            const local = LEGEND_BY_EN.get(l.name.toLowerCase());
            const pct = Math.max(2, (l.kills / maxLegendKills) * 100);
            return (
              <button
                key={l.name}
                type="button"
                disabled={!local || !onSelectLegend}
                onClick={() => local && onSelectLegend?.(local.id)}
                className="flex cursor-pointer items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-colors hover:border-[var(--accent)] disabled:cursor-default"
                style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <span className="w-5 shrink-0 text-center font-mono text-[11px] font-bold text-[var(--text-muted)]">
                  #{idx + 1}
                </span>
                <img
                  src={local ? import.meta.env.BASE_URL + local.avatar : l.image}
                  alt=""
                  loading="lazy"
                  className="h-9 w-9 shrink-0 rounded-xl bg-current/5 object-cover object-top"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {local?.nameZh || l.name}
                    </span>
                    <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-[var(--text-primary)]">
                      {l.kills.toLocaleString()} 杀
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-black/15">
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: 'var(--accent)' }} />
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                    <span>伤害 {(l.damage / 10000).toFixed(1)} 万</span>
                    {l.killSharePct !== undefined && <span>击杀占比 {l.killSharePct}%</span>}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* EA Official Weapons */}
      {mode === 'weapons' && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {weapons.map((w, idx) => {
            const pct = Math.max(2, (w.kills / maxWeaponKills) * 100);
            const dotColor = AMMO_COLOR[w.ammoType.toLowerCase()] ?? 'var(--text-muted)';
            return (
              <div
                key={w.weapon}
                className="flex items-center gap-3 rounded-2xl border px-3 py-2.5"
                style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <span className="w-5 shrink-0 text-center font-mono text-[11px] font-bold text-[var(--text-muted)]">
                  #{idx + 1}
                </span>
                {w.image && (
                  <img src={w.image} alt="" loading="lazy" className="h-8 w-14 shrink-0 object-contain" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {w.weapon}
                    </span>
                    <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-[var(--text-primary)]">
                      {w.kills.toLocaleString()} 杀
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-black/15">
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: dotColor }} />
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: dotColor }} />
                    <span>{GUN_TYPE_ZH[w.gunType] || w.gunType}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
