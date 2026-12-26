import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ExternalLink, Sparkles, X } from 'lucide-react';
import data from '../../presets/legend_meta.json';
import perksRaw from '../../presets/legend_perks.json';
import alsCompetitiveRaw from '../../presets/als_competitive_meta.json';
import { AlgsCompetitiveMetaPanel } from '../components/AlgsCompetitiveMetaPanel';

const alsUpgradesByLegend: Record<string, { legend: string; upgrade: string; level: number; count: number; pickRatePct: number }[]> =
  (alsCompetitiveRaw as { upgradesByLegend?: Record<string, { legend: string; upgrade: string; level: number; count: number; pickRatePct: number }[]> }).upgradesByLegend ?? {};

type Rank = keyof typeof data.legends[number]['pickRates'];
type ClassFilter = 'ALL' | '突击' | '游击' | '侦察' | '支援' | '控制';

interface PerkOption {
  name: string;
  nameZh?: string;
  pct: number;
  desc: string;
  descZh?: string;
  recommended?: boolean;
}

interface LegendPerkEntry {
  id: string;
  classEn: string;
  classZh: string;
  statsSince?: string;
  sourceUrl: string;
  level2: PerkOption[];
  level3: PerkOption[];
}

interface LegendPerksPayload {
  sourceName: string;
  sourceUrl: string;
  updatedAt: string;
  total: number;
  legends: Record<string, LegendPerkEntry>;
}

const perksData = perksRaw as unknown as LegendPerksPayload;
const medals = ['#d69b21', '#94a3b8', '#c47c45'];
const CLASS_FILTERS: ClassFilter[] = ['ALL', '突击', '游击', '侦察', '支援', '控制'];

function PerkTierBlock({
  title,
  badgeColor,
  badgeBg,
  perks,
}: {
  title: string;
  badgeColor: string;
  badgeBg: string;
  perks: PerkOption[];
}) {
  if (!perks.length) {
    return (
      <div className="rounded-2xl border p-3.5 text-xs" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
        {title}：暂未收录
      </div>
    );
  }
  const ordered = [...perks].sort((a, b) => b.pct - a.pct);
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span
          className="rounded-full px-2.5 py-0.5 text-[10.5px] font-bold"
          style={{ backgroundColor: badgeBg, color: badgeColor }}
        >
          {title}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {ordered.map((perk) => {
          const isTop = Boolean(perk.recommended);
          return (
            <div
              key={perk.name}
              className="rounded-2xl border p-3.5"
              style={{
                borderColor: isTop ? badgeColor : 'var(--border-subtle)',
                backgroundColor: isTop ? badgeBg : 'var(--bg-card-subtle)',
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                      {perk.nameZh || perk.name}
                    </span>
                    {isTop && (
                      <span
                        className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10.5px] font-bold"
                        style={{ backgroundColor: badgeColor, color: '#0f172a' }}
                      >
                        <Sparkles className="h-2.5 w-2.5" /> 推荐
                      </span>
                    )}
                  </div>
                  {perk.nameZh && perk.nameZh !== perk.name && (
                    <div className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {perk.name}
                    </div>
                  )}
                </div>
                <strong className="shrink-0 font-mono text-sm tabular-nums" style={{ color: isTop ? badgeColor : 'var(--text-secondary)' }}>
                  {perk.pct}%
                </strong>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/15">
                <div
                  className="h-full origin-left rounded-full transition-transform duration-200"
                  style={{
                    backgroundColor: isTop ? badgeColor : 'var(--text-muted)',
                    transform: `scaleX(${Math.max(0.02, Math.min(1, perk.pct / 100))})`,
                  }}
                />
              </div>
              <p className="mt-2 text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {perk.descZh || perk.desc}
              </p>
              {perk.descZh && perk.desc && perk.descZh !== perk.desc && (
                <p className="mt-1 font-mono text-[11px] leading-snug" style={{ color: 'var(--text-muted)' }}>
                  {perk.desc}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function LegendPickRates() {
  const [rank, setRank] = useState<Rank>('overall');
  const [classFilter, setClassFilter] = useState<ClassFilter>('ALL');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId]);

  const sorted = [...data.legends].sort((a, b) => b.pickRates[rank] - a.pickRates[rank]);
  const max = sorted[0]?.pickRates[rank] || 1;
  const q = query.trim().toLowerCase();

  const matches = sorted
    .map((legend, index) => ({ legend, index, perk: perksData.legends?.[legend.id] }))
    .filter(({ legend, perk }) => {
      if (classFilter !== 'ALL' && perk?.classZh !== classFilter) return false;
      if (!q) return true;
      const perkText = perk
        ? [...perk.level2, ...perk.level3].map((p) => `${p.name} ${p.nameZh || ''} ${p.descZh || ''}`).join(' ')
        : '';
      return `${legend.nameZh} ${legend.nameEn} ${perk?.classZh || ''} ${perkText}`.toLowerCase().includes(q);
    });

  const activeLegend = selectedId ? data.legends.find((l) => l.id === selectedId) : null;
  const activePerk = selectedId ? perksData.legends?.[selectedId] : null;

  return (
    <section className="space-y-4 text-xs" style={{ color: 'var(--text-primary)' }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {data.ranks.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={id === rank}
              onClick={() => setRank(id as Rank)}
              className="cursor-pointer rounded-full px-3 py-1.5 font-medium transition-colors"
              style={{
                background: id === rank ? 'var(--accent-soft)' : 'var(--bg-card)',
                color: id === rank ? 'var(--accent-text)' : 'var(--text-secondary)',
              }}
            >
              {label}
            </button>
          ))}
          <a
            href="#legend-ref-1"
            className="ml-1 font-mono text-[11px] align-super opacity-75 hover:opacity-100 hover:underline"
            style={{ color: 'var(--accent-text)' }}
            title="查看数据来源"
          >
            [1][2]
          </a>
        </div>
        <input
          type="search"
          aria-label="搜索传奇或天赋"
          placeholder="搜索传奇名或天赋关键词"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="rounded-xl border px-3 py-1.5 outline-none focus:border-[var(--accent)]"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        />
      </div>

      {/* Class filter strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>职业：</span>
        {CLASS_FILTERS.map((cls) => {
          const active = classFilter === cls;
          return (
            <button
              key={cls}
              type="button"
              onClick={() => setClassFilter(cls)}
              className="cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors"
              style={{
                borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
              }}
            >
              {cls === 'ALL' ? '全部' : cls}
            </button>
          );
        })}
        <span className="ml-auto text-[11px]" style={{ color: 'var(--text-muted)' }}>
          点击任意传奇卡片查看完整蓝/紫甲天赋投票与效果
        </span>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,290px),1fr))] gap-3">
        {matches.map(({ legend, index, perk }) => {
          const rate = legend.pickRates[rank];
          const delta = Math.round((rate - legend.pickRates.overall) * 10) / 10;
          const l2Top = perk?.level2.find((p) => p.recommended) ?? perk?.level2[0];
          const l3Top = perk?.level3.find((p) => p.recommended) ?? perk?.level3[0];
          return (
            <article
              key={legend.id}
              onClick={() => setSelectedId(legend.id)}
              className="gemini-surface gemini-surface-interactive flex cursor-pointer flex-col gap-2.5 rounded-3xl p-3"
              title={`点击查看 ${legend.nameZh} 蓝/紫甲天赋选择建议`}
            >
              <div className="flex items-center gap-3">
                <div className="relative shrink-0">
                  <img
                    src={import.meta.env.BASE_URL + legend.avatar}
                    alt=""
                    className="h-16 w-16 rounded-2xl bg-current/5 object-cover object-top"
                  />
                  <span
                    className="absolute -left-1 -top-1 rounded-lg bg-black/70 px-1.5 py-0.5 font-bold text-white"
                    style={{ backgroundColor: medals[index], color: index < 3 ? '#171717' : undefined }}
                  >
                    #{index + 1}
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <h3 className="truncate text-sm font-semibold">{legend.nameZh}</h3>
                      {perk?.classZh && (
                        <span
                          className="shrink-0 rounded-full px-1.5 py-0.5 text-[10.5px] font-medium"
                          style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}
                        >
                          {perk.classZh}
                        </span>
                      )}
                    </div>
                    <strong className="text-base tabular-nums">{rate.toFixed(1)}%</strong>
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{legend.nameEn}</div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-current/10">
                    <div
                      className="h-full origin-left rounded-full transition-transform duration-200"
                      style={{ background: 'var(--accent)', transform: `scaleX(${Math.max(0, Math.min(1, rate / max))})` }}
                    />
                  </div>
                  {rank !== 'overall' && (
                    <div className="mt-1 text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
                      较全段位 {delta > 0 ? '+' : ''}{delta.toFixed(1)} 个百分点
                    </div>
                  )}
                </div>
              </div>

              {(l2Top || l3Top) && (
                <div
                  className="grid grid-cols-1 gap-1 border-t pt-2 text-[10.5px]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {l2Top && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
                        <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-sky-400 align-middle" />
                        蓝甲：{l2Top.nameZh || l2Top.name}
                      </span>
                      <span className="shrink-0 font-mono font-semibold text-sky-700 tabular-nums dark:text-sky-300">
                        {l2Top.pct}%
                      </span>
                    </div>
                  )}
                  {l3Top && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
                        <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-purple-600 align-middle dark:bg-purple-400" />
                        紫甲：{l3Top.nameZh || l3Top.name}
                      </span>
                      <span className="shrink-0 font-mono font-semibold text-purple-700 tabular-nums dark:text-purple-300">
                        {l3Top.pct}%
                      </span>
                    </div>
                  )}
                </div>
              )}
            </article>
          );
        })}
        {!matches.length && <p role="status">未找到匹配的传奇</p>}
      </div>

      <AlgsCompetitiveMetaPanel onSelectLegend={setSelectedId} />

      <footer
        id="legend-ref-1"
        className="space-y-1 rounded-2xl border px-4 py-3 text-[11px] leading-relaxed"
        style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
      >
        <div className="font-semibold" style={{ color: 'var(--text-secondary)' }}>参考资料</div>
        <div>
          <span className="mr-1.5 font-mono text-[11px]">[1]</span>
          <a href={data.sourceUrl} target="_blank" rel="noopener noreferrer" className="hover:underline" style={{ color: 'var(--accent-text)' }}>
            Apex Legends Status — Legends Pick Rates
          </a>
          {' · '}更新于 {data.updatedAt}
        </div>
        <div>
          <span className="mr-1.5 font-mono text-[11px]">[2]</span>
          <a href={perksData.sourceUrl} target="_blank" rel="noopener noreferrer" className="hover:underline" style={{ color: 'var(--accent-text)' }}>
            Apex Perks — Legend Upgrades & Community Votes
          </a>
          {' · '}共收录 {perksData.total} 位传奇（社区投票占比仅供参考，实际请结合阵容与打法选择）· 立绘版权归 EA / Respawn 所有
        </div>
      </footer>

      {/* Legend Perk Detail Modal */}
      <AnimatePresence>
        {activeLegend && (
          <div data-glass-skip="" className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSelectedId(null)}
              className="absolute inset-0 bg-black/45 backdrop-blur-md"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="liquid-glass relative z-10 max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-[28px] p-5 sm:p-6"
            >
              <div className="mb-4 flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <img
                    src={import.meta.env.BASE_URL + activeLegend.avatar}
                    alt=""
                    className="h-14 w-14 rounded-2xl bg-current/5 object-cover object-top"
                  />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                        {activeLegend.nameZh} · 天赋选择建议
                      </h2>
                      {activePerk?.classZh && (
                        <span
                          className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                        >
                          {activePerk.classZh}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {activeLegend.nameEn} · 当前段位选取率 {activeLegend.pickRates[rank].toFixed(1)}%
                      {activePerk?.statsSince ? ` · 统计自 ${activePerk.statsSince}` : ''}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  aria-label="关闭天赋详情"
                  className="cursor-pointer rounded-full p-2 hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {activePerk ? (
                <div className="space-y-4">
                  {(() => {
                    const proUpgrades = alsUpgradesByLegend[activeLegend.nameEn.trim().toLowerCase()] ?? [];
                    if (!proUpgrades.length) return null;
                    const l1 = proUpgrades.filter((u) => u.level === 1);
                    const l2 = proUpgrades.filter((u) => u.level === 2);
                    return (
                      <div
                        className="space-y-2 rounded-2xl border p-3.5"
                        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                          <span>ALGS 职业赛场实际选择率</span>
                          <a
                            href="https://apexlegendsstatus.com/algs/competitive-meta"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[10.5px] font-normal hover:underline"
                            style={{ color: 'var(--accent-text)' }}
                          >
                            ALS 数据源 [来源]
                          </a>
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {[
                            { title: '蓝甲 (L1)', color: '#38bdf8', rows: l1 },
                            { title: '紫甲 (L2)', color: '#c084fc', rows: l2 },
                          ].map((tier) => (
                            <div key={tier.title} className="space-y-1 rounded-xl bg-[var(--bg-card)] p-2.5 text-[11px]">
                              <div className="text-[11px] font-bold" style={{ color: tier.color }}>{tier.title}</div>
                              {tier.rows.length ? tier.rows.map((u) => (
                                <div key={`${u.level}-${u.upgrade}`} className="flex items-center justify-between gap-2">
                                  <span className="truncate text-[var(--text-primary)]">{u.upgrade}</span>
                                  <span className="shrink-0 font-mono font-semibold tabular-nums text-[var(--text-secondary)]">
                                    {u.pickRatePct.toFixed(1)}% ({u.count})
                                  </span>
                                </div>
                              )) : (
                                <div className="text-[11px] text-[var(--text-muted)]">暂无样本</div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                  <PerkTierBlock
                    title="蓝甲天赋 (Level 2 Upgrades)"
                    badgeColor="#38bdf8"
                    badgeBg="rgba(56, 189, 248, 0.14)"
                    perks={activePerk.level2}
                  />
                  <PerkTierBlock
                    title="紫甲天赋 (Level 3 Upgrades)"
                    badgeColor="#c084fc"
                    badgeBg="rgba(192, 132, 252, 0.14)"
                    perks={activePerk.level3}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-[11px]" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
                    <span>比例来自社区投票，热补丁改动后可能存在滞后，以游戏内实际描述为准。</span>
                    <a
                      href={activePerk.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 hover:underline"
                      style={{ color: 'var(--accent-text)' }}
                    >
                      查看 Apex Perks 原页 <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              ) : (
                <p className="py-6 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  暂未抓取到该传奇的天赋数据，请稍后同步更新。
                </p>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </section>
  );
}
