import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Newspaper,
  Crosshair,
  ExternalLink,
  TrendingUp,
  TrendingDown,
  Minus,
  Info,
  Package,
  Radio,
  RefreshCw,
} from 'lucide-react';
import ttkData from '../../presets/weapon_ttk.json';
import rawMeta from '../../presets/weapon_meta.json';
import rawNews from '../../presets/news.json';
import { buildChannelEndpoints } from '../config/endpoints';
import { AppSettings, bridge, isValidNewsData, isValidWeaponMeta, loadCachedHotJson } from '../lib/tauriBridge';

function articleLabel(url: string) {
  const { hostname, pathname } = new URL(url);
  const path = pathname.replace(/\/+$/, '');
  const landing = !path || /\/(news|index(?:\.html?)?|@[^/]+)$/i.test(path)
    || (/(^|\.)(x|twitter)\.com$/.test(hostname) && /^\/[^/]+$/.test(path))
    || /^\/(r|channel|user)\/[^/]+$/.test(path);
  return landing ? '来源主页' : '原文';
}

const weaponSlugs: Record<string, string> = {
  '莫桑比克': 'mozambique',
  '克莱伯': 'kraber',
  '30-30': '30-30',
  'R-301': 'r-301',
  '平行步枪': 'flatline',
  'C.A.R.': 'car',
  '复仇女神': 'nemesis',
  'R-99': 'r-99',
  '猎兽': 'prowler',
  '电能': 'volt',
  '赫姆洛克': 'hemlok',
  '和平捍卫者': 'peacekeeper',
  '敖犬': 'mastiff',
  '小帮手': 'wingman',
  '转换者': 'alternator',
  'P2020': 'p2020',
  'EVA-8': 'eva-8',
  'G7': 'g7',
  '三重击': 'triple-take',
  '长弓': 'longbow',
  'M600': 'spitfire',
  '喷火': 'spitfire',
  'L-STAR': 'l-star',
  '专注': 'devotion',
  '哈沃克': 'havoc',
  '充能步枪': 'charge-rifle',
};

function WeaponSilhouette({ name, compact = false }: { name: string; compact?: boolean }) {
  const slugs = name.split('/').flatMap(part => {
    const key = Object.keys(weaponSlugs).find(alias => part.includes(alias));
    return key ? [weaponSlugs[key]] : [];
  });
  if (!slugs.length) return null;

  return (
    <span aria-hidden="true" className="inline-flex shrink-0 items-center gap-1">
      {slugs.map(slug => {
        const mask = `url("${import.meta.env.BASE_URL}weapons/${slug}.svg") center / contain no-repeat`;
        return (
          <span
            key={slug}
            className={compact ? 'h-5 w-12' : 'h-6 w-14'}
            style={{ backgroundColor: 'currentColor', WebkitMask: mask, mask }}
          />
        );
      })}
    </span>
  );
}

function bodyDamage(body: number | string) {
  if (typeof body === 'number') return body;
  const [damage, pellets] = body.split('×').map(Number);
  return damage * pellets;
}

function WeaponTtkTable() {
  const [sort, setSort] = useState<'ttk' | 'dps' | 'body'>('ttk');
  const rows = [...ttkData.weapons].sort((a, b) => {
    if (sort === 'body') return bodyDamage(b.body) - bodyDamage(a.body);
    const left = a[sort];
    const right = b[sort];
    if (left === null || right === null) return Number(left === null) - Number(right === null);
    return sort === 'ttk' ? left - right : right - left;
  });

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold" style={{ color: 'var(--text-primary)' }}>ApexLens TTK / DPS 对照表</h4>
        <div className="flex gap-1" role="group" aria-label="武器排序">
          {([['ttk', 'TTK ↑'], ['dps', 'DPS ↓'], ['body', '单发伤害 ↓']] as const).map(([key, label]) => (
            <button key={key} type="button" aria-pressed={sort === key} onClick={() => setSort(key)}
              className="rounded-lg px-2 py-1 hover:underline"
              style={sort === key ? { color: 'var(--accent)', backgroundColor: 'var(--bg-card-subtle)' } : undefined}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <p>S30 · 紫甲 {ttkData.healthBaseline} HP · 身体全中 · 从首枪命中到击倒。单发伤害按全部弹丸命中排序。— 表示源站暂无数据。</p>
      <p>表内数值及弹药沿用 S30 数据，S31 变化仅作提示，未重新计算。</p>
      <div className="overflow-x-auto">
        <table aria-label="ApexLens TTK / DPS 对照表" className="w-full min-w-[620px] text-right tabular-nums">
          <thead>
            <tr>
              {['武器', '类别 / 弹药', '身体伤害', '击倒枪数', 'RPM', 'DPS', 'TTK (秒)'].map(label => (
                <th key={label} scope="col" className="whitespace-nowrap px-2 py-2 font-medium first:text-left">{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(w => (
              <tr key={w.name} className="border-t border-current/10 [&>td]:px-2">
                <th scope="row" className="px-2 py-2 text-left font-normal">
                  <div className="flex items-center gap-2 font-medium" style={{ color: 'var(--text-primary)' }}>
                    <WeaponSilhouette name={w.name} compact />{w.name}
                  </div>
                  {w.s31Note && (
                    <div className="mt-1 max-w-xs text-[11px]">
                      <span className="mr-1 inline-block rounded bg-amber-500/10 px-1 text-amber-500">
                        {w.s31Note.startsWith('S31') ? 'S31 变化' : '数据提示'}
                      </span>
                      {w.s31Note}
                    </div>
                  )}
                </th>
                <td><span className="whitespace-nowrap rounded-full px-2 py-1" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>{w.category} · {w.ammo}</span></td>
                <td>{w.body}</td>
                <td>{w.shots}</td>
                <td>{w.rpm ?? '—'}</td>
                <td>{w.dps ?? '—'}</td>
                <td className="font-semibold" style={{ color: 'var(--accent)' }}>{w.ttk?.toFixed(2) ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

interface WeaponEntry {
  name: string;
  category: string;
  pickRate: string;
  trend: 'up' | 'down' | 'steady';
  summary: string;
}

interface WeaponTier {
  tier: string;
  label: string;
  weapons: WeaponEntry[];
}

interface WeaponMetaData {
  season: string;
  updatedAt: string;
  dataNote: string;
  carePackage: { name: string; category?: string; note: string }[];
  tiers: WeaponTier[];
}

interface NewsItem {
  id: string;
  title: string;
  source: string;
  tag: string;
  date: string;
  summary: string;
  url: string;
}

interface NewsData {
  updatedAt: string;
  note: string;
  sources: { name: string; role: string; url: string }[];
  items: NewsItem[];
}

const DEFAULT_WEAPON_META = rawMeta as WeaponMetaData;
const DEFAULT_NEWS_DATA = rawNews as NewsData;

interface NewsMetaPageProps {
  settings: AppSettings;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

const TIER_STYLES: Record<string, { bg: string; color: string; border: string }> = {
  S: { bg: 'rgba(239, 68, 68, 0.14)', color: '#ef4444', border: 'rgba(239, 68, 68, 0.32)' },
  A: { bg: 'rgba(245, 158, 11, 0.14)', color: '#d97706', border: 'rgba(245, 158, 11, 0.32)' },
  B: { bg: 'var(--accent-soft)', color: 'var(--accent-text)', border: 'var(--border-subtle)' },
  C: { bg: 'var(--bg-card-subtle)', color: 'var(--text-muted)', border: 'var(--border-subtle)' },
};

export function NewsMetaPage({ settings, onToast }: NewsMetaPageProps) {
  const [tab, setTab] = useState<'weapons' | 'news'>('weapons');
  const [catFilter, setCatFilter] = useState<string>('全部');
  const [weaponMeta, setWeaponMeta] = useState<WeaponMetaData>(() =>
    loadCachedHotJson<WeaponMetaData>('weaponMeta', DEFAULT_WEAPON_META, isValidWeaponMeta),
  );
  const [newsData, setNewsData] = useState<NewsData>(() =>
    loadCachedHotJson<NewsData>('news', DEFAULT_NEWS_DATA, isValidNewsData),
  );
  const [newsTag, setNewsTag] = useState('全部');
  const newsTags = Array.from(new Set(['全部', ...newsData.items.map((item) => item.tag)]));
  const visibleNews = newsTag === '全部' ? newsData.items : newsData.items.filter((item) => item.tag === newsTag);
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = useCallback(
    async (silent = false) => {
      setRefreshing(true);
      try {
        const endpoints = buildChannelEndpoints(settings.updateChannel, settings.workerUrl);
        const [meta, news] = await Promise.all([
          bridge.fetchHotJson(endpoints.weaponMetaUrl, 'weaponMeta', isValidWeaponMeta, weaponMeta).then(result => {
            if (result.data) setWeaponMeta(result.data);
            return result.status;
          }),
          bridge.fetchHotJson(endpoints.newsUrl, 'news', isValidNewsData, newsData).then(result => {
            const next = result.data;
            if (next) {
              setNewsData(next);
              setNewsTag(tag => next.items.some(item => item.tag === tag) ? tag : '全部');
            }
            return result.status;
          }),
        ]);
        if (!silent) {
          const labels = { updated: '已更新', unchanged: '无变化', failed: '同步失败' };
          const tone = [meta, news].includes('failed') ? 'warning' : [meta, news].includes('updated') ? 'success' : 'info';
          onToast(`武器榜${labels[meta]}，资讯${labels[news]}`, tone);
        }
      } finally {
        setRefreshing(false);
      }
    },
    [settings.updateChannel, settings.workerUrl, onToast, weaponMeta, newsData],
  );

  useEffect(() => {
    if (!document.documentElement.classList.contains('game-mode')) {
      void handleRefresh(true);
    }
  }, [settings.updateChannel, settings.workerUrl]);

  const categories = useMemo(() => {
    const set = new Set<string>(['全部']);
    for (const tier of weaponMeta.tiers) {
      for (const w of tier.weapons) set.add(w.category);
    }
    return Array.from(set);
  }, [weaponMeta.tiers]);

  useEffect(() => {
    if (!categories.includes(catFilter)) setCatFilter('全部');
  }, [categories, catFilter]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            版本武器榜与海外资讯
          </h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            整理当前版本（<strong>{weaponMeta.season}</strong>）强势武器分级，并聚合 HYPERMYST / 官方公告更新（免翻墙直看摘要）。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleRefresh(false)}
            disabled={refreshing}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-60"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? '同步中…' : '刷新远程数据'}
          </button>
          <div className="flex rounded-2xl border p-1" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}>
          {(
            [
              { id: 'weapons', label: '强势武器排行', icon: Crosshair },
              { id: 'news', label: 'X 爆料 / 官方新闻', icon: Newspaper },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                  color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                }}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
          </div>
        </div>
      </div>

      {tab === 'weapons' && (
        <div className="space-y-4">
          {/* Honest API disclaimer */}
          <div
            className="flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-xs leading-relaxed"
            style={{
              backgroundColor: 'var(--bg-card-subtle)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
            <div>
              {weaponMeta.dataNote}（更新日期：<span className="font-mono">{weaponMeta.updatedAt}</span>）
            </div>
          </div>

          {/* Care Package strip */}
          <div className="gemini-surface rounded-3xl p-4">
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              <Package className="h-4 w-4" style={{ color: '#ef4444' }} />
              当前空投武器
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {weaponMeta.carePackage.map((cp) => (
                <div
                  key={cp.name}
                  className="rounded-2xl border px-3.5 py-2.5 text-xs"
                  style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--text-primary)' }}>
                    <WeaponSilhouette name={cp.name} />
                    {cp.name}
                  </div>
                  <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>{cp.note}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Category pills */}
          <div className="flex flex-wrap gap-1.5">
            {categories.map((cat) => {
              const active = catFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCatFilter(cat)}
                  className="cursor-pointer rounded-full border px-3 py-1 text-[11px] font-medium transition-colors"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                    color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                  }}
                >
                  {cat}
                </button>
              );
            })}
          </div>

          {/* Tier rows */}
          <div className="space-y-3">
            {weaponMeta.tiers.map((tier) => {
              const items = tier.weapons.filter((w) => catFilter === '全部' || w.category === catFilter);
              if (items.length === 0) return null;
              const style = TIER_STYLES[tier.tier] ?? TIER_STYLES.C;
              return (
                <div key={tier.tier} className="gemini-surface rounded-3xl p-4">
                  <div className="mb-3 flex items-center gap-2.5">
                    <span
                      className="inline-flex h-7 w-7 items-center justify-center rounded-xl border font-mono text-sm font-bold"
                      style={{ backgroundColor: style.bg, color: style.color, borderColor: style.border }}
                    >
                      {tier.tier}
                    </span>
                    <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {tier.label}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                    {items.map((w) => (
                      <div
                        key={w.name}
                        className="rounded-2xl border p-3.5 text-xs"
                        style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                              <WeaponSilhouette name={w.name} />
                              {w.name}
                            </span>
                            <span className="rounded-md px-1.5 py-0.5 text-[10px]" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}>
                              {w.category}
                            </span>
                          </div>
                          <span
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10.5px] font-medium"
                            style={{
                              backgroundColor:
                                w.trend === 'up'
                                  ? 'var(--success-soft)'
                                  : w.trend === 'down'
                                    ? 'var(--danger-soft)'
                                    : 'var(--bg-card)',
                              color:
                                w.trend === 'up'
                                  ? 'var(--success)'
                                  : w.trend === 'down'
                                    ? 'var(--danger)'
                                    : 'var(--text-muted)',
                            }}
                          >
                            {w.trend === 'up' ? (
                              <TrendingUp className="h-3 w-3" />
                            ) : w.trend === 'down' ? (
                              <TrendingDown className="h-3 w-3" />
                            ) : (
                              <Minus className="h-3 w-3" />
                            )}
                            选取率 {w.pickRate}
                          </span>
                        </div>
                        <p className="mt-1.5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          {w.summary}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          <section className="gemini-surface space-y-2 rounded-3xl p-4 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>TTK 排行参考与数据引用</h3>
            <WeaponTtkTable />
            <div className="space-y-1.5 rounded-2xl p-3" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
              <h4 className="font-semibold" style={{ color: 'var(--text-primary)' }}>来源致谢与标准引用</h4>
              <a href={ttkData.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline" style={{ color: 'var(--accent)' }}>
                ApexLens · Practice Mode Labs LLC · S30 Marked Midseason / {ttkData.sourceUpdatedAt}
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>查找资料（尚未作为排名依据）</span>
                {[
                  ['B 站 · S31 TTK', 'https://search.bilibili.com/all?keyword=Apex%20S31%20TTK'],
                  ['r/apexuniversity', 'https://www.reddit.com/r/apexuniversity/search/?q=S31%20TTK&restrict_sr=1'],
                  ['Apex Legends Status', 'https://apexlegendsstatus.com/'],
                ].map(([label, url]) => (
                  <a key={url} href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline" style={{ color: 'var(--accent)' }}>
                    {label} <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                ))}
              </div>
              <p>武器侧边轮廓图标来源：Apex Legends Wiki (https://apexlegends.wiki.gg/)，仅供非商业开源参考，版权归 Electronic Arts / Respawn Entertainment 所有。</p>
              <p>若你在 B 站看到准确的 S31 TTK 统计表或视频，欢迎提交至 GitHub Issue 或反馈链接；录入后将逐条核验并在本页明确署名致谢 UP 主、标注版本日期与标准引用。</p>
            </div>
          </section>
        </div>
      )}

      {tab === 'news' && (
        <div className="space-y-4">
          <div
            className="flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-xs leading-relaxed"
            style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            <Radio className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
            <div>{newsData.note}</div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {newsTags.map((tag) => {
                const active = newsTag === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setNewsTag(tag)}
                    className="cursor-pointer rounded-full border px-3 py-1 text-[11px] font-medium transition-colors"
                    style={{
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                      color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                    }}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
            <span
              aria-live="polite"
              className="ml-auto min-w-36 whitespace-nowrap text-right text-xs tabular-nums"
              style={{ color: 'var(--text-secondary)' }}
            >
              近 3 个月 · 共 {visibleNews.length} 条资讯
            </span>
          </div>

          <div className="space-y-3">
            {visibleNews.map((item) => (
              <div key={item.id} className="gemini-surface rounded-3xl p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                        style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                      >
                        {item.tag}
                      </span>
                      <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {item.date}
                      </span>
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        来源：{item.source}
                      </span>
                    </div>
                    <h2 className="mt-2 text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {item.title}
                    </h2>
                    <p className="mt-1.5 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                      {item.summary}
                    </p>
                  </div>
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    {articleLabel(item.url)} <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>
            ))}
          </div>

          {/* Curated external news / leaker sources */}
          <div className="gemini-surface rounded-3xl p-5">
            <h3 className="mb-3 text-xs font-semibold tracking-wide" style={{ color: 'var(--text-muted)' }}>
              常用海外爆料与官方出处
            </h3>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {newsData.sources.map((s) => (
                <a
                  key={s.url}
                  href={s.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-start justify-between gap-2 rounded-2xl border p-3 text-xs transition-colors hover:bg-[var(--bg-hover)]"
                  style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                >
                  <div>
                    <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>{s.name}</div>
                    <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>{s.role}</div>
                  </div>
                  <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-60" style={{ color: 'var(--accent)' }} />
                </a>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
