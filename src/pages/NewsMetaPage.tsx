import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  Users,
  X,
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
import { WeaponRankBarChart } from '../components/WeaponRankBarChart';
import { weaponDetails } from '../data/weaponDetails';
import { LegendPickRates } from './LegendPickRates';
import rawTtkData from '../../presets/weapon_ttk.json';
import rawMeta from '../../presets/weapon_meta.json';
import rawNews from '../../presets/news.json';
import { buildChannelEndpoints } from '../config/endpoints';
import {
  ammoToZh,
  classToZh,
  computeWeaponMetrics,
  isValidWeaponTtk,
  parseBodyDamage,
  type WeaponTtkData,
} from '../lib/weaponStats';
import { AppSettings, bridge, isValidNewsData, isValidWeaponMeta, loadCachedHotJson } from '../lib/tauriBridge';
import { sanitizeApexZh } from '../lib/apexGlossary';

const DEFAULT_WEAPON_TTK = rawTtkData as unknown as WeaponTtkData;

function articleLabel(url: string) {
  const { hostname, pathname } = new URL(url);
  const path = pathname.replace(/\/+$/, '');
  const landing = !path || /\/(news|index(?:\.html?)?|@[^/]+)$/i.test(path)
    || (/(^|\.)(x|twitter)\.com$/.test(hostname) && /^\/[^/]+$/.test(path))
    || /^\/(r|channel|user)\/[^/]+$/.test(path);
  return landing ? '查看来源' : '原文';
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

function weaponSlug(name: string) {
  const alias = Object.keys(weaponSlugs).find(key => name.includes(key));
  return alias ? weaponSlugs[alias] : Object.values(weaponSlugs).find(slug => name.toLowerCase() === slug);
}

function WeaponSilhouette({ name, compact, large }: { name: string; compact?: boolean; large?: boolean }) {
  const slug = weaponSlug(name);
  if (!slug) return null;
  const mask = `url("${import.meta.env.BASE_URL}weapons/${slug}.svg") center / contain no-repeat`;
  return (
    <span aria-hidden="true" className={`inline-block shrink-0 ${large ? 'h-16 w-40' : compact ? 'h-5 w-12' : 'h-6 w-14'}`}
      style={{ backgroundColor: 'currentColor', WebkitMask: mask, mask }} />
  );
}

function WeaponTtkTable({
  ttkData,
  healthBaseline,
  open,
}: {
  ttkData: WeaponTtkData;
  healthBaseline: number;
  open: (name: string) => void;
}) {
  const [sort, setSort] = useState<'ttk' | 'dps' | 'body'>('ttk');
  const rows = ttkData.weapons
    .map((w) => computeWeaponMetrics(w, healthBaseline))
    .sort((a, b) => {
      if (sort === 'body') return parseBodyDamage(b.body) - parseBodyDamage(a.body);
      const left = a[sort];
      const right = b[sort];
      if (left === null || right === null) return Number(left === null) - Number(right === null);
      return sort === 'ttk' ? left - right : right - left;
    });

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold" style={{ color: 'var(--text-primary)' }}>
          TTK / DPS 对照表（{healthBaseline} HP 实时重算）
        </h4>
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
      <p>{ttkData.patchCovered} · {healthBaseline} HP 身体全中 · 从首枪命中到击倒。单发伤害按全部弹丸命中排序。— 表示暂无完整射速数据。</p>
      <p>所有 DPS / 击倒枪数 / TTK 均由基础伤害与射速按公式实时计算，支持热补丁免重装同步。</p>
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
              <tr key={w.name} onClick={() => open(w.name)} className="cursor-pointer hover:bg-current/5 focus-within:bg-current/5 border-t border-current/10 [&>td]:px-2">
                <th scope="row" className="px-2 py-2 text-left font-normal">
                  <button type="button" aria-haspopup="dialog" className="flex cursor-pointer items-center gap-2 font-medium" style={{ color: 'var(--text-primary)' }}>
                    <WeaponSilhouette name={w.name} compact />{w.name}
                  </button>
                  {w.s31Note && (
                    <div className="mt-1 max-w-xs text-[11px]">
                      <span className="mr-1 inline-block rounded bg-amber-500/10 px-1 text-amber-500">
                        {w.s31Note.startsWith('S31') ? 'S31 变化' : '数据提示'}
                      </span>
                      {w.s31Note}
                    </div>
                  )}
                </th>
                <td><span className="whitespace-nowrap rounded-full px-2 py-1" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>{w.category} · {ammoToZh(w.ammo)}</span></td>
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
  authorName?: string;
  authorHandle?: string;
  authorAvatar?: string;
  platform?: string;
  verified?: boolean;
  originalText?: string;
  detailTranslation?: string;
  images?: string[];
  image?: string;
  tag: string;
  date: string;
  summary: string;
  url: string;
}

function safeAvatar(p?: string) {
  return p && /^avatars\/[a-zA-Z0-9_-]+\.(webp|png|jpg|jpeg)$/.test(p)
    ? `${import.meta.env.BASE_URL}${p}` : undefined;
}

function safeNewsImage(p?: string) {
  return p && /^news\/[a-zA-Z0-9_-]+\.(webp|png|jpg|jpeg)$/.test(p)
    ? `${import.meta.env.BASE_URL}${p}` : undefined;
}

function PlatformMark({ platform }: { platform?: string }) {
  if (platform === 'x') {
    return (
      <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="currentColor" role="img" aria-label="X">
        <path d="M18.9 2H22l-7.3 8.35L23.3 22h-6.74l-5.28-7.14L5.03 22H1.9l7.93-9.06L1.58 2h6.9l4.77 6.32L18.9 2Zm-1.25 18h1.86L7.47 3.88h-2L17.65 20Z" />
      </svg>
    );
  }
  if (platform !== 'youtube' && platform !== 'ea') return null;
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${platform === 'youtube' ? 'bg-red-600 text-white' : 'bg-[var(--bg-card-subtle)]'}`}>
      {platform === 'youtube' ? 'YT' : 'EA'}
    </span>
  );
}

function NewsCard({ item }: { item: NewsItem }) {
  const [expanded, setExpanded] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const author = item.authorName || item.source;
  const avatar = safeAvatar(item.authorAvatar);
  const [detailMode, setDetailMode] = useState<"zh" | "en" | "both">("zh");
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const gallery: string[] = [...new Set([item.image, ...(item.images ?? [])]
    .map(safeNewsImage).filter((src): src is string => !!src))];
  const title = sanitizeApexZh(item.title);
  const summary = sanitizeApexZh(item.summary);
  const detailTranslation = item.detailTranslation ? sanitizeApexZh(item.detailTranslation) : undefined;
  const bilingual = !!(detailTranslation && item.originalText);
  const parallel = bilingual && detailMode === 'both';
  const detailClass = 'whitespace-pre-line text-sm leading-relaxed text-[var(--text-secondary)]';

  useEffect(() => {
    if (lightboxIdx !== null && !dialog.current?.open) dialog.current?.showModal();
  }, [lightboxIdx]);

  function stepImage(delta: number) {
    setLightboxIdx(index => index === null ? null : (index + delta + gallery.length) % gallery.length);
  }

  return (
    <article className="gemini-surface rounded-3xl p-5 text-[var(--text-primary)]">
      <header className="flex items-center gap-3">
        {avatar ? (
          <img src={avatar} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" />
        ) : (
          <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-sm font-bold text-[var(--accent-text)]">
            {item.platform === 'ea' ? 'EA' : author.slice(0, 1).toUpperCase()}
          </span>
        )}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 break-words">
          <strong className="inline-flex min-w-0 items-center gap-1 text-sm">
            <span className="min-w-0">{author}</span>
            {item.verified && <BadgeCheck aria-label="已认证" role="img" className="h-5 w-5 shrink-0 fill-sky-500 text-white" />}
          </strong>
          <span className="text-xs text-[var(--text-muted)]">
            {item.authorHandle && `${item.authorHandle} · `}<time dateTime={item.date}>{item.date}</time>
          </span>
        </div>
        <PlatformMark platform={item.platform} />
      </header>
      <h2 className="mt-4 text-base font-bold">{title}</h2>
      <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[var(--text-secondary)]">{summary}</p>
      {(detailTranslation || item.originalText) && (
        <div className="mt-3">
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}
            className="text-xs font-medium text-[var(--accent-text)] hover:underline">
            {detailTranslation
              ? expanded ? '收起详情' : bilingual ? '展开详细译文与英文原文' : '展开详细译文'
              : expanded ? '收起英文原文' : '展开英文原文'}
          </button>
          {expanded && (
            <div className="mt-2 break-words rounded-2xl bg-[var(--bg-card-subtle)] p-4">
              {bilingual && (
                <div role="group" aria-label="详情语言" className="mb-3 inline-flex flex-wrap rounded-xl border border-[var(--border-subtle)] p-1">
                  {([['zh', '中文译文'], ['en', '英文原文'], ['both', '双语对照']] as const).map(([mode, label]) => (
                    <button key={mode} type="button" aria-pressed={detailMode === mode} onClick={() => setDetailMode(mode)}
                      className="rounded-lg px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent-text)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent-text)]">
                      {label}
                    </button>
                  ))}
                </div>
              )}
              <div className={parallel ? 'grid grid-cols-1 gap-4 md:grid-cols-2' : undefined}>
                {detailTranslation && (!bilingual || detailMode !== 'en') && (
                  <div className="min-w-0">
                    {parallel && <h3 className="mb-1 text-xs font-semibold text-[var(--accent-text)]">中文译文</h3>}
                    <p className={detailClass}>{detailTranslation}</p>
                  </div>
                )}
                {item.originalText && (!bilingual || detailMode !== 'zh') && (
                  <div className="min-w-0">
                    {parallel && <h3 lang="en" className="mb-1 text-xs font-semibold text-[var(--accent-text)]">English Original</h3>}
                    <p lang="en" className={detailClass}>{item.originalText}</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
      {gallery.length > 0 && (
        <>
          <button type="button" aria-label="放大查看配图" aria-haspopup="dialog"
            onClick={() => setLightboxIdx(0)} className="mt-4 block w-full rounded-2xl">
            <img src={gallery[0]} alt={item.title} className="max-h-[420px] w-full cursor-zoom-in rounded-2xl border border-[var(--border-subtle)] object-cover" />
          </button>
          {gallery.length > 1 && (
            <div className="mt-2 grid grid-cols-3 gap-2">
              {gallery.slice(1).map((src, idx) => (
                <button key={src} type="button" aria-label={`放大查看配图 ${idx + 2}`} aria-haspopup="dialog"
                  onClick={() => setLightboxIdx(idx + 1)}>
                  <img src={src} alt="" className="h-24 w-full cursor-zoom-in rounded-xl border border-[var(--border-subtle)] object-cover" />
                </button>
              ))}
            </div>
          )}
          <dialog ref={dialog} aria-label={item.title} onClose={() => setLightboxIdx(null)}
            className="fixed inset-0 m-auto max-h-[90vh] max-w-[94vw] bg-transparent p-0 backdrop:bg-black/90"
            onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
            <button type="button" aria-label="关闭预览" onClick={() => dialog.current?.close()}
              className="fixed right-4 top-4 rounded-full bg-black/70 p-2 text-white hover:bg-black">
              <X className="h-5 w-5" />
            </button>
            <img src={gallery[lightboxIdx ?? 0]} alt={`${item.title}（${(lightboxIdx ?? 0) + 1}/${gallery.length}）`}
              className="max-h-[90vh] max-w-[94vw] rounded-xl object-contain" />
            {gallery.length > 1 && (
              <>
                <button type="button" aria-label="上一张" onClick={() => stepImage(-1)}
                  className="fixed left-4 top-1/2 -translate-y-1/2 rounded-full bg-black/70 p-2 text-white hover:bg-black">
                  <ChevronLeft />
                </button>
                <button type="button" aria-label="下一张" onClick={() => stepImage(1)}
                  className="fixed right-4 top-1/2 -translate-y-1/2 rounded-full bg-black/70 p-2 text-white hover:bg-black">
                  <ChevronRight />
                </button>
              </>
            )}
          </dialog>
        </>
      )}
      <footer className="mt-4 flex items-center justify-between">
        <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-text)]">{item.tag}</span>
        <a href={item.url} target="_blank" rel="noopener noreferrer" title={item.source}
          className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]">
          {articleLabel(item.url)} <ExternalLink className="h-3 w-3" />
        </a>
      </footer>
    </article>
  );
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

function WeaponDialog({
  name,
  meta,
  ttkData,
  healthBaseline,
  dismiss,
}: {
  name: string;
  meta: WeaponMetaData;
  ttkData: WeaponTtkData;
  healthBaseline: number;
  dismiss: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);

  const slug = weaponSlug(name);
  const matches = (item: { name: string }) =>
    item.name.split(' / ').some(part => part === name || (slug && weaponSlug(part) === slug));
  const care = meta.carePackage.find(matches);
  const tier = meta.tiers.find(group => group.weapons.some(matches));
  const entry = tier?.weapons.find(matches);
  const rawStats = ttkData.weapons.find(matches);
  const stats = rawStats ? computeWeaponMetrics(rawStats, healthBaseline) : undefined;
  const patch = slug && weaponDetails[slug];
  const fields = [
    ['身体伤害', stats?.body],
    ['击杀弹数', stats?.shots],
    ['射速 (RPM)', stats?.rpm],
    ['DPS 秒伤', stats?.dps],
    ['TTK (秒)', stats?.ttk?.toFixed(2)],
    ['类别', stats ? classToZh(stats.class) : undefined],
    ['弹药', stats ? ammoToZh(stats.ammo) : undefined],
  ];

  return (
    <dialog ref={ref} role="dialog" aria-modal="true" aria-labelledby="weapon-title"
      onCancel={dismiss} onClick={event => { if (event.target === event.currentTarget) dismiss(); }}
      className="m-auto max-h-[90dvh] w-[min(92vw,32rem)] overflow-y-auto rounded-3xl border p-0 shadow-2xl backdrop-blur-2xl backdrop:bg-black/45 backdrop:backdrop-blur-sm"
      style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}>
      <div className="relative space-y-4 p-6 text-xs leading-relaxed">
        <button type="button" aria-label="关闭详情" onClick={dismiss}
          className="absolute right-4 top-4 cursor-pointer rounded-full bg-current/10 p-2"><X size={16} /></button>
        <div className="flex justify-center" style={{ color: 'var(--accent)' }}>
          <WeaponSilhouette name={name} large />
        </div>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="weapon-title" className="text-lg font-semibold">{care?.name ?? name}</h2>
            <strong className="rounded-lg px-2 py-1" style={{ background: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
              {care ? '空投' : tier?.tier ?? '未分级'}
            </strong>
            {entry && <span className="rounded-full bg-current/5 px-2 py-1">
              {entry.name.includes(' / ') && '同组'}选取率参考 {entry.pickRate} · {{ up: '上升', down: '下降', steady: '稳定' }[entry.trend]}
            </span>}
          </div>
          <p className="mt-1">{care?.note ?? entry?.summary}</p>
        </div>
        <section>
          <h3 className="mb-2 font-medium">
            {healthBaseline} HP 身体命中基准 · {ttkData.sourceUpdatedAt}
          </h3>
          {stats && stats.name !== name && <p className="mb-2">基准武器：{stats.name}</p>}
          <dl className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {fields.map(([label, value]) => (
              <div key={label} className="rounded-xl bg-current/5 p-2">
                <dt style={{ color: 'var(--text-muted)' }}>{label}</dt>
                <dd className="font-semibold tabular-nums">{value ?? '—'}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="rounded-2xl border p-4" style={{ borderColor: 'var(--border-subtle)' }}>
          <h3 className="mb-1 text-sm font-semibold">最近平衡改动</h3>
          {patch ? (
            <>
              <div className="flex flex-wrap justify-between gap-1">
                <strong style={{ color: { nerf: 'var(--danger)', buff: 'var(--success)', rework: 'var(--accent-text)' }[patch.type] }}>
                  {patch.title}
                </strong>
                <time>{patch.date}</time>
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-4">
                {patch.changes.map(change => <li key={change}>{change}</li>)}
              </ul>
            </>
          ) : '近期暂无已收录的重大数值改动，请关注后续平衡补丁。'}
        </section>
      </div>
    </dialog>
  );
}

export function NewsMetaPage({ settings, onToast }: NewsMetaPageProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<'weapons' | 'legends' | 'news'>('weapons');
  const [catFilter, setCatFilter] = useState<string>('全部');
  const [healthBaseline, setHealthBaseline] = useState<number>(200);
  const [weaponMeta, setWeaponMeta] = useState<WeaponMetaData>(() =>
    loadCachedHotJson<WeaponMetaData>('weaponMeta', DEFAULT_WEAPON_META, isValidWeaponMeta),
  );
  const [weaponTtk, setWeaponTtk] = useState<WeaponTtkData>(() =>
    loadCachedHotJson<WeaponTtkData>('weaponTtk', DEFAULT_WEAPON_TTK, isValidWeaponTtk),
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
        const [meta, ttk, news] = await Promise.all([
          bridge.fetchHotJson(endpoints.weaponMetaUrl, 'weaponMeta', isValidWeaponMeta, weaponMeta).then(result => {
            if (result.data) setWeaponMeta(result.data);
            return result.status;
          }),
          bridge.fetchHotJson(endpoints.weaponTtkUrl, 'weaponTtk', isValidWeaponTtk, weaponTtk).then(result => {
            if (result.data) setWeaponTtk(result.data);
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
          const list = [meta, ttk, news];
          const tone = list.includes('failed') ? 'warning' : list.includes('updated') ? 'success' : 'info';
          onToast(`武器榜${labels[meta]}，DPS/TTK${labels[ttk]}，资讯${labels[news]}`, tone);
        }
      } finally {
        setRefreshing(false);
      }
    },
    [settings.updateChannel, settings.workerUrl, onToast, weaponMeta, weaponTtk, newsData],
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
      {selected && (
        <WeaponDialog
          name={selected}
          meta={weaponMeta}
          ttkData={weaponTtk}
          healthBaseline={healthBaseline}
          dismiss={() => setSelected(null)}
        />
      )}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            武器榜、传奇与海外资讯
          </h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            整理当前版本（<strong>{weaponMeta.season}</strong>）强势武器分级与传奇选取率，并聚合 HYPERMYST / 官方公告更新（国内直看中文摘要）。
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
          <div className="flex flex-wrap rounded-2xl border p-1" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}>
          {(
            [
              { id: 'weapons', label: '强势武器排行', icon: Crosshair },
              { id: 'legends', label: '角色选取率', icon: Users },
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

      {tab === 'legends' && <LegendPickRates />}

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
                <button type="button" aria-haspopup="dialog" onClick={() => setSelected(cp.name)}
                  key={cp.name}
                  className="cursor-pointer rounded-2xl text-left transition-shadow hover:shadow-md border px-3.5 py-2.5 text-xs"
                  style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                >
                  <span className="flex items-center gap-2 font-semibold" style={{ color: 'var(--text-primary)' }}>
                    <WeaponSilhouette name={cp.name} />
                    {cp.name}
                  </span>
                  <span className="block mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>{cp.note}</span>
                </button>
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

          <WeaponRankBarChart
            ttkData={weaponTtk}
            healthBaseline={healthBaseline}
            onChangeHealth={setHealthBaseline}
            catFilter={catFilter}
            renderWeaponIcon={name => <WeaponSilhouette name={name} compact />}
            onSelectWeapon={setSelected}
          />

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
                    {items.flatMap(w => w.name.split(' / ').map(name => ({ ...w, name, grouped: name !== w.name }))).map((w) => (
                      <button type="button" aria-haspopup="dialog" onClick={() => setSelected(w.name)}
                        key={w.name}
                        className="cursor-pointer rounded-2xl text-left transition-shadow hover:shadow-md border p-3.5 text-xs"
                        style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                      >
                        <span className="flex flex-wrap items-center justify-between gap-2">
                          <span className="flex items-center gap-2">
                            <span className="flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                              <WeaponSilhouette name={w.name} />
                              {w.name}
                            </span>
                            <span className="rounded-md px-1.5 py-0.5 text-[11px]" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}>
                              {w.category}
                            </span>
                          </span>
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
                            {w.grouped && '同组'}选取率 {w.pickRate}
                          </span>
                        </span>
                        <span className="block mt-1.5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          {w.summary}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          <section className="gemini-surface space-y-2 rounded-3xl p-4 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              TTK 排行参考与数据引用
              <a href="#weapon-ref-1" className="ml-1 font-mono text-[11px] align-super opacity-75 hover:opacity-100 hover:underline" style={{ color: 'var(--accent-text)' }} title="查看 ApexLens 数据来源">[1]</a>
              <a href="#weapon-ref-2" className="ml-0.5 font-mono text-[11px] align-super opacity-75 hover:opacity-100 hover:underline" style={{ color: 'var(--accent-text)' }} title="查看武器轮廓来源">[2]</a>
            </h3>
            <WeaponTtkTable ttkData={weaponTtk} healthBaseline={healthBaseline} open={setSelected} />
            <div className="space-y-1.5 rounded-2xl p-3" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
              <h4 className="font-semibold" style={{ color: 'var(--text-primary)' }}>参考资料与致谢</h4>
              <ol className="space-y-1 text-[11px]">
                <li id="weapon-ref-1">
                  <span className="mr-1.5 font-mono text-[11px]">[1]</span>
                  <a href={weaponTtk.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline" style={{ color: 'var(--accent-text)' }}>
                    {weaponTtk.sourceName} · {weaponTtk.patchCovered} ({weaponTtk.sourceUpdatedAt})
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </li>
                <li id="weapon-ref-2">
                  <span className="mr-1.5 font-mono text-[11px]">[2]</span>
                  <a href="https://apexlegends.wiki.gg/" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline" style={{ color: 'var(--accent-text)' }}>
                    Apex Legends Wiki (`wiki.gg`) — 武器侧边轮廓图标
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                  （版权归 Electronic Arts / Respawn Entertainment 所有）
                </li>
                <li id="weapon-ref-3">
                  <span className="mr-1.5 font-mono text-[11px]">[3]</span>
                  <a href="https://www.ea.com/games/apex-legends/news" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline" style={{ color: 'var(--accent-text)' }}>
                    EA Official Apex Legends News — S30 / S31 平衡补丁与轮换记录
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </li>
                <li id="weapon-ref-4">
                  <span className="mr-1.5 font-mono text-[11px]">[4]</span>
                  <a href="https://space.bilibili.com/34220881" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline" style={{ color: 'var(--accent-text)' }}>
                    B 站 @毕生温柔_ — CN Apex 赛事资讯、冠名与转会动态参考
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </li>
              </ol>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
                <span>扩展检索（暂未计入榜单）：</span>
                {[
                  ['B 站 · S31 TTK', 'https://search.bilibili.com/all?keyword=Apex%20S31%20TTK'],
                  ['r/apexuniversity', 'https://www.reddit.com/r/apexuniversity/search/?q=S31%20TTK&restrict_sr=1'],
                  ['Apex Legends Status', 'https://apexlegendsstatus.com/'],
                ].map(([label, url]) => (
                  <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline" style={{ color: 'var(--accent)' }}>
                    {label} <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                ))}
              </div>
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
            {visibleNews.map(item => <NewsCard key={item.id} item={item} />)}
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
