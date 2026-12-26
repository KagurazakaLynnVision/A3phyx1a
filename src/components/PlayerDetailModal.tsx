import { DisplayColorStudio } from "./DisplayColorStudio";
import { getTeamLogoPath, isMonoDarkTeamLogo } from "../data/teamLogos";
import { buildPlayerTimeline } from '../data/teamHistoryData';
import { CareerGanttTimeline } from './CareerGanttTimeline';
import { InGameSettingsTabsCard } from './InGameSettingsTabsCard';
import { normalizeRegion } from '../data/regionCompliance';
import { RegionBadge } from '../components/RegionBadge';
import { QqDisplayTip } from '../components/QqDisplayTip';
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Trophy,
  Award,
  X,
  ExternalLink,
  Calendar,
  Eye,
  Mouse,
  Keyboard,
  Monitor,
  Headphones,
  Gamepad2,
  Copy,
  Check,
  Calculator,
  Sparkles,
  Terminal,
  SlidersHorizontal,
  RefreshCw,
  History,
  BookOpen,
  Quote,
  List,
  MessageSquarePlus,
  ImageDown,
  Scale,
  AlertTriangle,
  Search,
  Flame,
} from 'lucide-react';
import { DEFAULT_GITHUB_REPO } from '../config/endpoints';
import { copyTextSafe } from '../lib/clipboard';
import { exportPlayerCardPng } from '../lib/playerCardExport';
import { getPredatorMeta } from '../data/predatorLeaders';
import { LOOK_SENS_LABELS, PER_OPTIC_ROWS, RESPONSE_CURVE_LABELS } from '../data/controllerLayouts';
import { PlayerAvatar } from './PlayerAvatar';
import {
  PeripheralCatalogItem,
  PeripheralCategory,
  getPeripheralImageUrl,
  matchPeripheralCatalog,
} from '../data/peripheralCatalog';
import { getBuiltinAvatarUrl, getM10sDisplayTip, PlayerPresetProfile, hasM10sMonitor } from '../data/playerPresets';
import { LiquipediaPlayerEntry, REGION_LABELS } from '../data/liquipediaPlayers';
import { resolveUnifiedPlayer } from '../data/unifiedPlayer';
import { CalcSourcePlayer, calcCm360 } from './SensitivityCalculator';

function TeamLogo({ team }: { team: string }) {
  const src = getTeamLogoPath(team);
  const [failed, setFailed] = useState(false);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        className={`h-5 w-5 shrink-0 bg-transparent object-contain ${isMonoDarkTeamLogo(src) ? 'team-logo-mono-dark' : ''}`}
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <span aria-hidden="true" className="h-5 w-5 shrink-0 inline-flex items-center justify-center rounded-md bg-[var(--accent-soft)] text-[10.5px] font-bold text-[var(--accent-text)]">
      {team.match(/[a-zA-Z0-9\p{Script=Han}]/gu)?.slice(0, 2).join('').toUpperCase()}
    </span>
  );
}

const infoCard = 'rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3';
const infoHeading = 'inline-flex rounded-full bg-[var(--accent-soft)] px-2.5 py-1 font-bold text-[var(--accent-text)]';

export type PlayerDetailTarget =
  | { kind: 'dynamic'; profile: PlayerPresetProfile }
  | { kind: 'wiki'; entry: LiquipediaPlayerEntry };

interface PlayerDetailModalProps {
  target: PlayerDetailTarget | null;
  allPresets?: PlayerPresetProfile[];
  wikiPlayers?: LiquipediaPlayerEntry[];
  onClose: () => void;
  myDpi: number;
  visitCount: number;
  isSelected: boolean;
  onSetAsReference: (target: PlayerDetailTarget) => void;
  onLoadCalculator: (source: CalcSourcePlayer) => void;
  onRefreshSingle?: (target: PlayerDetailTarget) => Promise<void>;
  refreshing?: boolean;
  onOpenTeam?: (teamName: string) => void;
  onFilterByGear?: (gearQuery: string) => void;
  onOpenPeripheral?: (item: PeripheralCatalogItem) => void;
  isInCompare?: boolean;
  onToggleCompare?: (target: PlayerDetailTarget) => void;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

const VIDEO_PRESET_LABELS: Record<string, string> = {
  noname: '无名同款',
  ultra_low_clay: '极低 · 橡皮泥',
  ultra_low_skin: '极低 · 清晰皮肤',
  no_lighting: '无光影',
};

type CiteFormat = 'wikipedia' | 'harvard' | 'markdown';

interface RefItem {
  num: number;
  title: string;
  publisher: string;
  date: string;
  url: string;
}

function formatAccessDateEn(): string {
  return new Date().toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function buildCitation(
  format: CiteFormat,
  playerName: string,
  primaryRef: RefItem | undefined,
  fallbackUrl: string,
  fallbackPublisher: string,
  updatedAt: string,
): string {
  const url = primaryRef?.url || fallbackUrl || 'https://liquipedia.net/apexlegends/';
  const title = primaryRef?.title || `${playerName} - Apex Legends Profile`;
  const publisher = primaryRef?.publisher || fallbackPublisher || 'Liquipedia';
  const year = (updatedAt || new Date().toISOString().slice(0, 4)).slice(0, 4);
  const accessEn = formatAccessDateEn();
  const accessIso = new Date().toISOString().slice(0, 10);

  if (format === 'wikipedia') {
    return `{{cite web |title=${title} |url=${url} |website=${publisher} |date=${updatedAt || accessIso} |access-date=${accessIso}}}`;
  }
  if (format === 'harvard') {
    return `${publisher} (${year}) *${title}*. Available at: ${url} (Accessed: ${accessEn}).`;
  }
  return `[${title}](${url}) — ${publisher} (${updatedAt || accessIso})`;
}

function getStalenessBadge(dateStr: string): { label: string; color: string; bg: string } | null {
  const m = (dateStr || '').match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
  if (!m) return null;
  const ts = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3] || '1'));
  const days = Math.floor((Date.now() - ts) / 86_400_000);
  if (!Number.isFinite(days) || days < 0) return null;
  if (days >= 365) {
    return {
      label: `约 ${Math.floor(days / 365)} 年前记录`,
      color: 'var(--danger)',
      bg: 'var(--danger-soft)',
    };
  }
  if (days >= 180) {
    return {
      label: `约 ${Math.floor(days / 30)} 个月前更新`,
      color: 'var(--warning)',
      bg: 'var(--warning-soft)',
    };
  }
  return {
    label: '近期更新',
    color: 'var(--success)',
    bg: 'var(--success-soft)',
  };
}

export function PlayerDetailModal({
  target,
  allPresets,
  wikiPlayers,
  onClose,
  myDpi,
  visitCount,
  isSelected,
  onSetAsReference,
  onLoadCalculator,
  onRefreshSingle,
  refreshing = false,
  onOpenTeam,
  onFilterByGear,
  onOpenPeripheral,
  isInCompare = false,
  onToggleCompare,
  onToast,
}: PlayerDetailModalProps) {
  const [citeFormat, setCiteFormat] = useState<CiteFormat>('harvard');
  const [highlightedRef, setHighlightedRef] = useState<number | null>(null);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  const handleCopy = async (text: string, label: string) => {
    const ok = await copyTextSafe(text);
    onToast(ok ? `已复制${label}` : '复制失败，请手动选中文本复制', ok ? 'success' : 'warning');
  };

  const scrollToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const jumpToRef = (num: number) => {
    const el = document.getElementById(`wiki-ref-${num}`) ?? document.getElementById('wiki-refs');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedRef(num);
    window.setTimeout(() => setHighlightedRef((cur) => (cur === num ? null : cur)), 2200);
  };

  return (
    <AnimatePresence>
      {target && (
        <div data-glass-skip="" className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/45 backdrop-blur-md"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 12 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="liquid-glass relative z-10 max-h-[90vh] w-full max-w-4xl overflow-x-hidden overflow-y-auto rounded-[28px] p-5 sm:p-6"
          >
            {(() => {
              const resolved = resolveUnifiedPlayer(target, allPresets, wikiPlayers);
              const unified = resolved.unified;
              const isDyn = resolved.hasCuratedSettings;
              const linkedWiki = resolved.wiki;
              const effectiveTarget: PlayerDetailTarget = resolved.preset
                ? { kind: 'dynamic', profile: unified }
                : linkedWiki
                  ? { kind: 'wiki', entry: linkedWiki }
                  : target;
              const name = unified.name;
              const sourceUrl = unified.sourceUrl || linkedWiki?.sourceUrl;
              const updatedAt = unified.verifiedDate || linkedWiki?.lastUpdated || '未标注';
              const sourceLabel = unified.sourceLabel;
              const regionText = isDyn
                ? normalizeRegion(unified.region || 'CN / 国际').displayLabel
                : REGION_LABELS[(unified.region as keyof typeof REGION_LABELS)] || unified.region;
              const bio = unified.bio;
              const region = unified.region;
              const teamText = bio?.team || linkedWiki?.team || '';
              const countryText = bio?.nationality || linkedWiki?.country || '';
              const winningsUrl = unified.links?.liquipedia || sourceUrl;

              const dpiNum = Number(unified.sensitivityMeta?.dpi ?? 0);
              const sensNum = Number(unified.sensitivityMeta?.sens ?? 0);
              const edpiText = unified.sensitivityMeta?.edpi
                ? String(unified.sensitivityMeta.edpi)
                : dpiNum > 0 && sensNum > 0
                  ? String(Math.round(dpiNum * sensNum))
                  : '';
              const adsText = unified.sensitivityMeta?.ads || '';
              const pollingText = unified.sensitivityMeta?.pollingRate || '';
              const rawInputText = resolved.rawInput || '';
              const resolutionText =
                unified.autoApply.resolutionLabel || unified.peripherals?.resolution || '';
              const fovNum = unified.autoApply.fov;

              const periph = unified.peripherals;
              const skatesText = unified.peripherals?.skates;
              const peripheralRows: Array<{ label: string; value: string; icon: typeof Mouse }> = [];
              if (periph?.mouse) peripheralRows.push({ label: '鼠标', value: periph.mouse, icon: Mouse });
              if (skatesText) peripheralRows.push({ label: '脚贴', value: skatesText, icon: Sparkles });
              if (periph?.mousepad) peripheralRows.push({ label: '鼠标垫', value: periph.mousepad, icon: SlidersHorizontal });
              if (periph?.keyboard) peripheralRows.push({ label: '键盘', value: periph.keyboard, icon: Keyboard });
              if (periph?.monitor) peripheralRows.push({ label: '显示器', value: periph.monitor, icon: Monitor });
              if (periph?.headset) peripheralRows.push({ label: '耳机', value: periph.headset, icon: Headphones });
              if (periph?.controller) peripheralRows.push({ label: '手柄', value: periph.controller, icon: Gamepad2 });
              if (periph?.resolution) peripheralRows.push({ label: '分辨率', value: periph.resolution, icon: Monitor });

              const statCells: Array<{ label: string; value: string }> = [];
              if (dpiNum > 0) statCells.push({ label: 'DPI', value: String(dpiNum) });
              if (sensNum > 0) statCells.push({ label: '游戏内灵敏度', value: String(sensNum) });
              if (edpiText) statCells.push({ label: 'eDPI', value: edpiText });
              if (adsText) statCells.push({ label: '开镜灵敏度 (ADS)', value: adsText });
              if (pollingText) statCells.push({ label: '轮询率', value: pollingText });
              if (rawInputText) statCells.push({ label: 'Raw Input', value: rawInputText });
              if (resolutionText) statCells.push({ label: '分辨率', value: resolutionText });
              if (fovNum > 0) {
                statCells.push({
                  label: '视野 (FOV)',
                  value: fovNum > 110 ? `${fovNum} (需 +cl_fovScale)` : String(fovNum),
                });
              }

              const canCalc = dpiNum > 0 && sensNum > 0;
              const convertedSens = canCalc ? (dpiNum * sensNum) / Math.max(1, myDpi) : 0;
              const cm360 = canCalc ? calcCm360(dpiNum, sensNum) : 0;

              // Collect deduplicated Wikipedia-style references
              const refs: RefItem[] = [];
              const seenUrls = new Set<string>();
              const pushRef = (url: string | undefined, title: string, publisher: string, date: string) => {
                const u = (url || '').trim();
                if (!u || seenUrls.has(u)) return;
                seenUrls.add(u);
                refs.push({ num: refs.length + 1, title, publisher, date, url: u });
              };
              pushRef(sourceUrl, `${name} · ${sourceLabel}`, isDyn ? sourceLabel.split('/')[0].trim() : 'Liquipedia Apex Legends Wiki', updatedAt);
              if (unified.links) {
                pushRef(unified.links.liquipedia, `${name} - Liquipedia Apex Legends Wiki`, 'Liquipedia', updatedAt);
                pushRef(unified.links.bilibili, `${unified.links.bilibiliLabel || name} - Bilibili 主页`, 'Bilibili', updatedAt);
                pushRef(unified.links.algs, `ALGS 赛事统计与榜单`, 'Apex Legends Status', updatedAt);
              }
              if (unified.history) {
                for (const h of unified.history) {
                  pushRef(h.sourceUrl, `${name} · ${h.source}`, h.source, h.date);
                }
              }

              const wikiLinks: Array<{ label: string; url: string; highlight?: boolean; color?: string }> = [];
              if (unified.links) {
                if (unified.links.liquipedia) wikiLinks.push({ label: 'Liquipedia 百科', url: unified.links.liquipedia });
                if (unified.links.bilibili) wikiLinks.push({ label: `B站：${unified.links.bilibiliLabel || '主页'}`, url: unified.links.bilibili, color: 'var(--accent-text)' });
                if (unified.links.liveRoomUrl) wikiLinks.push({ label: /douyin/i.test(unified.links.liveRoomUrl) ? '抖音直播间' : 'B站直播间', url: unified.links.liveRoomUrl, highlight: true });
                if (unified.links.twitch) wikiLinks.push({ label: 'Twitch', url: unified.links.twitch, color: '#9146ff' });
                if (unified.links.youtube) wikiLinks.push({ label: 'YouTube', url: unified.links.youtube });
                if (unified.links.douyu) wikiLinks.push({ label: '斗鱼直播', url: unified.links.douyu });
                if (unified.links.huya) wikiLinks.push({ label: '虎牙直播', url: unified.links.huya });
                if (unified.links.twitter) wikiLinks.push({ label: 'X / Twitter', url: unified.links.twitter });
                if (unified.links.algs) wikiLinks.push({ label: 'ALGS 赛事统计', url: unified.links.algs, color: 'var(--success)' });
              }

              const tocItems: Array<{ id: string; num: string; label: string }> = [
                { id: 'wiki-settings', num: '1', label: '游戏设置与灵敏度' },
              ];
              if (isDyn) tocItems.push({ id: 'wiki-launch', num: String(tocItems.length + 1), label: 'Steam 启动项与预设' });
              if (unified.history && unified.history.length > 0) {
                tocItems.push({ id: 'wiki-history', num: String(tocItems.length + 1), label: '历史设置存档' });
              }
              tocItems.push({ id: 'wiki-gear', num: String(tocItems.length + 1), label: '外设与硬件' });
              if (isDyn && (unified.inGameSettingsTabs || unified.manualInGame.length > 0)) {
                tocItems.push({
                  id: 'wiki-manual',
                  num: String(tocItems.length + 1),
                  label: unified.inGameSettingsTabs ? '游戏内设置（5 分页）与手调清单' : '游戏内手调项清单',
                });
              }
              const honors = resolved.honors;
              const { championCount = 0, mvpCount = 0, bestChampionship, bestPlayoffs } = honors ?? {};
              const bestResults = [
                ['冠军赛最高', bestChampionship],
                ['季后赛最高', bestPlayoffs],
              ] as const;
              const playerTimeline = buildPlayerTimeline(bio?.teamHistory);
              if (playerTimeline.rows.length > 0) {
                tocItems.push({ id: 'wiki-careers', num: String(tocItems.length + 1), label: '战队效力时间轴' });
              }
              if (honors) tocItems.push({ id: 'wiki-honors', num: String(tocItems.length + 1), label: '荣誉与大赛战绩' });
              tocItems.push({ id: 'wiki-refs', num: String(tocItems.length + 1), label: '参考资料与引用' });

              const secNum = (id: string) => tocItems.find((i) => i.id === id)?.num ?? '';
              const sourceShort = isDyn ? sourceLabel.split('/')[0].trim() : 'Liquipedia';
              const gearDate = unified.peripherals?.updatedAt || linkedWiki?.hardwareUpdated || '未标注';
              const settingsFresh = getStalenessBadge(updatedAt);
              const gearFresh = getStalenessBadge(gearDate);

              const citationText = buildCitation(
                citeFormat,
                name,
                refs[0],
                sourceUrl || '',
                isDyn ? sourceLabel : 'Liquipedia Apex Legends Wiki',
                updatedAt,
              );

              return (
                <>
                  {/* Top Wiki Breadcrumb + Actions */}
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      <BookOpen className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                      <span>选手百科</span>
                      <span>/</span>
                      <span>{regionText}</span>
                      {teamText && (
                        <>
                          <span>/</span>
                          <span>{teamText}</span>
                        </>
                      )}
                      <span>/</span>
                      <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{name}</span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {onRefreshSingle && (
                        <button
                          type="button"
                          onClick={() => onRefreshSingle(target)}
                          disabled={refreshing}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-60"
                          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                          {refreshing ? '刷新中…' : isDyn ? '刷新预设' : '实时刷新百科'}
                        </button>
                      )}
                      {sourceUrl && (
                        <a
                          href={sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
                          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                        >
                          原页面 <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={onClose}
                        className="cursor-pointer rounded-full p-1.5 transition-colors hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-secondary)' }}
                        aria-label="关闭"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Two-column Wikipedia / Liquipedia layout */}
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_272px]">
                    {/* LEFT: Encyclopedic Article Body */}
                    <div className="min-w-0 space-y-6">
                      {/* Title + Lead paragraph */}
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-2xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                            {name}
                          </h2>
                          {(() => {
                            const pred = getPredatorMeta(
                              unified.id,
                              name,
                              unified.links?.twitch,
                            );
                            if (!pred) return null;
                            return (
                              <a
                                href={pred.sourceUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold hover:opacity-85"
                                style={{
                                  borderColor: 'rgba(239, 68, 68, 0.5)',
                                  backgroundColor: 'rgba(239, 68, 68, 0.14)',
                                  color: '#ef4444',
                                }}
                              >
                                <Flame className="h-3 w-3" />
                                {pred.badgeLabel}
                              </a>
                            );
                          })()}
                          {championCount > 0 && (
                            <button
                              type="button"
                              onClick={() => scrollToSection('wiki-honors')}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[#f59e0b] px-2.5 py-0.5 text-[10.5px] font-bold text-[#1a1200] hover:brightness-105"
                              title="点击查看夺冠赛事明细"
                            >
                              <Trophy className="h-3 w-3" />
                              {championCount} 冠
                            </button>
                          )}
                          {mvpCount > 0 && (
                            <button
                              type="button"
                              onClick={() => scrollToSection('wiki-honors')}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-amber-500/45 bg-amber-500/15 px-2.5 py-0.5 text-[10.5px] font-bold text-[var(--warning)] hover:brightness-105"
                              title="点击查看 MVP 赛事明细"
                            >
                              <Award className="h-3 w-3" />
                              {mvpCount} MVP
                            </button>
                          )}
                          {isDyn ? (
                            <span
                              className="rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold"
                              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                            >
                              {unified.tag}
                            </span>
                          ) : teamText ? (
                            <span
                              className="rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold"
                              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                            >
                              {teamText}
                            </span>
                          ) : null}
                        </div>

                        <p className="mt-2.5 text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          <strong style={{ color: 'var(--text-primary)' }}>{name}</strong>
                          {countryText ? `（${normalizeRegion(countryText).displayLabel}）` : ''} 是一名《Apex 英雄》
                          {isDyn ? '主播 / 职业选手' : resolved.isFormer ? '电竞从业者' : '选手'}，资料库赛区分类{' '}
                          <strong style={{ color: 'var(--text-primary)' }}>{regionText}</strong>
                          {teamText ? (
                            <>
                              ，档案所列战队为 <strong style={{ color: 'var(--text-primary)' }}>{teamText}</strong>
                            </>
                          ) : null}
                          。本页资料来自公开记录（设置更新时间：<span className="font-mono">{updatedAt}</span>）
                          {refs[0] && (
                            <button
                              type="button"
                              onClick={() => jumpToRef(refs[0].num)}
                              className="ml-0.5 cursor-pointer align-super font-mono text-[11px] hover:underline"
                              style={{ color: 'var(--accent-text)' }}
                              title={`跳转到来源 [${refs[0].num}]：${refs[0].title}`}
                            >
                              [{refs[0].num}]
                            </button>
                          )}
                          。
                        </p>

                        {/* Wikipedia-style TOC */}
                        <div
                          className="mt-4 inline-block min-w-[210px] rounded-2xl border p-3.5 text-xs"
                          style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                        >
                          <div className="mb-1.5 flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                            <List className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                            目录
                          </div>
                          <ol className="space-y-1 text-[11.5px]" style={{ color: 'var(--accent-text)' }}>
                            {tocItems.map((item) => (
                              <li key={item.id}>
                                <button
                                  type="button"
                                  onClick={() => scrollToSection(item.id)}
                                  className="cursor-pointer hover:underline"
                                >
                                  <span className="mr-1.5 font-mono" style={{ color: 'var(--text-muted)' }}>
                                    {item.num}.
                                  </span>
                                  {item.label}
                                </button>
                              </li>
                            ))}
                          </ol>
                        </div>
                      </div>

                      {/* 1. Settings & Sensitivity */}
                      <section id="wiki-settings" className="scroll-mt-4">
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
                          <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {secNum('wiki-settings')}. 游戏设置与灵敏度
                            {refs[0] && (
                              <button
                                type="button"
                                onClick={() => scrollToSection('wiki-refs')}
                                className="ml-1 cursor-pointer align-super font-mono text-[11px] hover:underline"
                                style={{ color: 'var(--accent-text)' }}
                              >
                                [{refs[0].num}]
                              </button>
                            )}
                          </h3>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                            <span
                              className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono"
                              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}
                            >
                              <Calendar className="h-3 w-3 opacity-70" />
                              {sourceShort} · {updatedAt}
                            </span>
                            {settingsFresh && (
                              <span
                                className="rounded-full px-2 py-0.5 font-medium"
                                style={{ backgroundColor: settingsFresh.bg, color: settingsFresh.color }}
                              >
                                {settingsFresh.label}
                              </span>
                            )}
                          </div>
                        </div>
                        {statCells.length > 0 ? (
                          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                            {statCells.map((cell) => (
                              <div
                                key={cell.label}
                                className="rounded-2xl border p-3"
                                style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                              >
                                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                  {cell.label}
                                </div>
                                <div
                                  className="mt-1 break-words font-mono text-sm font-semibold"
                                  style={{ color: 'var(--text-primary)' }}
                                >
                                  {cell.value}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div
                            className="rounded-2xl border px-4 py-3 text-xs"
                            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                          >
                            该来源暂未公开 DPI / 灵敏度等数值参数。
                          </div>
                        )}

                        {canCalc && (
                          <div
                            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs"
                            style={{ borderColor: 'var(--accent)', backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                          >
                            <span className="font-mono">
                              按你当前 {myDpi} DPI 换算：填 <strong>{convertedSens.toFixed(3)}</strong> · {cm360.toFixed(1)} cm/360°
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                onLoadCalculator({ name, dpi: dpiNum, sens: sensNum });
                                onClose();
                              }}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-semibold"
                              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                            >
                              <Calculator className="h-3.5 w-3.5" />
                              载入换算器
                            </button>
                          </div>
                        )}
                      </section>

                      {/* 2. Launch options */}
                      {isDyn && (
                        <section id="wiki-launch" className="scroll-mt-4">
                          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
                            <h3 className="flex items-center gap-1.5 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                              <Terminal className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                              {secNum('wiki-launch')}. Steam 启动项与预设信息
                            </h3>
                            <span
                              className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10.5px]"
                              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}
                            >
                              <Calendar className="h-3 w-3 opacity-70" />
                              记录于 {updatedAt}
                            </span>
                          </div>
                          <div className="rounded-2xl border p-4" style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}>
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                仅收录选手公开的启动项
                              </span>
                              {unified.autoApply.launchOptions.trim() && (
                                <button
                                  type="button"
                                  onClick={() => handleCopy(unified.autoApply.launchOptions, '启动项')}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] hover:bg-[var(--bg-hover)]"
                                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                                >
                                  <Copy className="h-3 w-3" /> 复制启动项
                                </button>
                              )}
                            </div>
                            {unified.autoApply.launchOptions.trim() ? (
                              <pre
                                className="overflow-x-auto rounded-xl border p-2.5 font-mono text-[11.5px] whitespace-pre-wrap break-all"
                                style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                              >
                                {unified.autoApply.launchOptions}
                              </pre>
                            ) : (
                              <div
                                className="rounded-xl border px-3 py-2.5 text-xs leading-relaxed"
                                style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                              >
                                该主播未公开 Steam 启动项（为保证数据真实，软件不编造填充）。
                                {unified.autoApply.fov > 110 && (
                                  <span>
                                    {' '}
                                    如需复现其 FOV {unified.autoApply.fov}，可在「Steam 启动项」页单独开启 <code className="font-mono">+cl_fovScale</code>。
                                  </span>
                                )}
                              </div>
                            )}
                            <div className="mt-2.5 flex flex-wrap gap-2 text-[11px]">
                              <span className="rounded-full px-2.5 py-0.5" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}>
                                画质预设：{VIDEO_PRESET_LABELS[unified.autoApply.videoPresetId] ?? unified.autoApply.videoPresetId}
                              </span>
                              <span className="rounded-full px-2.5 py-0.5" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}>
                                专属键位：{unified.autoApply.hasCustomKeybinds ? '已收录' : '未收录'}
                              </span>
                              <span className="rounded-full px-2.5 py-0.5" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}>
                                N 卡 14 项预设：{unified.autoApply.hasNvidiaPreset ? '已收录' : '未收录'}
                              </span>
                            </div>
                          </div>
                        </section>
                      )}

                      {/* 3. Archive History */}
                      {isDyn && unified.history && unified.history.length > 0 && (
                        <section id="wiki-history" className="scroll-mt-4">
                          <h3
                            className="mb-3 flex items-center gap-1.5 border-b pb-1.5 text-sm font-semibold"
                            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                          >
                            <History className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                            {secNum('wiki-history')}. 历史设置存档（按采集时间）
                          </h3>
                          <div className="space-y-2">
                            {unified.history.map((snap, idx) => {
                              const refMatch = snap.sourceUrl ? refs.find((r) => r.url === snap.sourceUrl) : undefined;
                              return (
                                <div
                                  key={`${snap.date}-${idx}`}
                                  className="rounded-2xl border p-3.5 text-xs"
                                  style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span
                                        className="rounded-full px-2 py-0.5 font-mono text-[10.5px] font-semibold"
                                        style={{ backgroundColor: idx === 0 ? 'var(--accent-soft)' : 'var(--bg-card)', color: idx === 0 ? 'var(--accent-text)' : 'var(--text-secondary)' }}
                                      >
                                        {snap.date}
                                      </span>
                                      <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                                        {snap.source}
                                        {refMatch && (
                                          <button
                                            type="button"
                                            onClick={() => scrollToSection('wiki-refs')}
                                            className="ml-1 cursor-pointer align-super font-mono text-[11px] hover:underline"
                                            style={{ color: 'var(--accent-text)' }}
                                          >
                                            [{refMatch.num}]
                                          </button>
                                        )}
                                      </span>
                                    </div>
                                    {snap.sourceUrl && (
                                      <a
                                        href={snap.sourceUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-1 text-[11px] hover:underline"
                                        style={{ color: 'var(--accent-text)' }}
                                      >
                                        出处 <ExternalLink className="h-3 w-3" />
                                      </a>
                                    )}
                                  </div>
                                  <p className="mt-1.5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                                    {snap.summary}
                                  </p>
                                  {snap.note && (
                                    <p className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                      备注：{snap.note}
                                    </p>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </section>
                      )}

                      {/* 4. Peripherals */}
                      <section id="wiki-gear" className="scroll-mt-4">
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
                          <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {secNum('wiki-gear')}. 外设与硬件
                            {refs[0] && (
                              <button
                                type="button"
                                onClick={() => jumpToRef((refs[1] ?? refs[0]).num)}
                                className="ml-1 cursor-pointer align-super font-mono text-[11px] hover:underline"
                                style={{ color: 'var(--accent-text)' }}
                                title={`跳转到来源 [${(refs[1] ?? refs[0]).num}]：${(refs[1] ?? refs[0]).title}`}
                              >
                                [{(refs[1] ?? refs[0]).num}]
                              </button>
                            )}
                          </h3>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                            <span
                              className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono"
                              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}
                            >
                              <Calendar className="h-3 w-3 opacity-70" />
                              {sourceShort} · {gearDate}
                            </span>
                            {gearFresh && (
                              <span
                                className="rounded-full px-2 py-0.5 font-medium"
                                style={{ backgroundColor: gearFresh.bg, color: gearFresh.color }}
                              >
                                {gearFresh.label}
                              </span>
                            )}
                          </div>
                        </div>
                        {peripheralRows.length > 0 ? (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {peripheralRows.map((row) => {
                              const Icon = row.icon;
                              const catMap: Record<string, PeripheralCategory> = {
                                鼠标: 'mouse',
                                鼠标垫: 'mousepad',
                                键盘: 'keyboard',
                                显示器: 'monitor',
                                耳机: 'headset',
                                手柄: 'controller',
                              };
                              const matched = catMap[row.label] ? matchPeripheralCatalog(row.value, catMap[row.label]) : null;
                              const clickable = Boolean(
                                (matched && onOpenPeripheral) ||
                                  (onFilterByGear && row.label !== '分辨率' && row.label !== '脚贴'),
                              );
                              const cardBody = (
                                <>
                                  {matched ? (
                                    <img
                                      src={getPeripheralImageUrl(matched)}
                                      alt={matched.name}
                                      draggable={false}
                                      className="h-11 w-11 shrink-0 object-contain drop-shadow-[0_4px_8px_rgba(0,0,0,0.22)] transition-transform group-hover:scale-105"
                                    />
                                  ) : (
                                    <Icon className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
                                  )}
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center justify-between gap-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                      <span>{row.label}</span>
                                      {clickable && (
                                        <span className="inline-flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100" style={{ color: 'var(--accent-text)' }}>
                                          <Search className="h-2.5 w-2.5" /> {matched && onOpenPeripheral ? '看图/参数/驱动' : '找同款'}
                                        </span>
                                      )}
                                    </div>
                                    <div className="mt-0.5 break-words text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                                      {row.value}
                                    </div>
                                  </div>
                                </>
                              );
                              return clickable ? (
                                <button
                                  key={row.label}
                                  type="button"
                                  onClick={() => {
                                    if (matched && onOpenPeripheral) {
                                      onOpenPeripheral(matched);
                                    } else {
                                      onFilterByGear?.(row.value);
                                      onClose();
                                    }
                                  }}
                                  className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border p-2.5 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]"
                                  style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                                  title={matched && onOpenPeripheral ? `查看「${matched.name}」参数、在用选手与官方驱动` : `筛选使用「${row.value}」的其他职业选手`}
                                >
                                  {cardBody}
                                </button>
                              ) : (
                                <div
                                  key={row.label}
                                  className="flex items-center gap-2.5 rounded-2xl border p-2.5"
                                  style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                                >
                                  {cardBody}
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div
                            className="rounded-2xl border px-4 py-3 text-xs"
                            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                          >
                            百科 / 直播间暂未公开外设型号。
                          </div>
                        )}

                        {isDyn && unified.controllerSens && (() => {
                          const cs = unified.controllerSens;
                          const isBug = Boolean(cs.isBugSens);
                          return (
                            <div className="mt-3 overflow-hidden rounded-2xl border border-white/15 bg-[#1d1e22] p-3.5 text-white">
                              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-bold">手柄灵敏度与视镜设定</span>
                                  <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10.5px] font-semibold">
                                    {cs.lookSens}-{cs.adsSens} {RESPONSE_CURVE_LABELS[cs.curve].split(' ')[0]}
                                  </span>
                                  {isBug && (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-[#f5a623]/55 bg-[#f5a623]/20 px-2 py-0.5 text-[10.5px] font-bold text-[#fbbf24]">
                                      <AlertTriangle className="h-3 w-3" /> Bug 灵敏度
                                    </span>
                                  )}
                                </div>
                                {cs.deadzone && (
                                  <span className="text-[10.5px] text-white/55">死区：{cs.deadzone}</span>
                                )}
                              </div>
                              <div className="mb-2 flex flex-wrap gap-3 text-[11px] text-white/75">
                                <span>视角：{LOOK_SENS_LABELS[cs.lookSens] ?? cs.lookSens}</span>
                                <span>瞄准：{LOOK_SENS_LABELS[cs.adsSens] ?? cs.adsSens}</span>
                                <span>视镜设定：{cs.perOpticEnabled ? '开' : '关'}</span>
                              </div>
                              {cs.perOpticEnabled && cs.perOptic && (
                                <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
                                  {PER_OPTIC_ROWS.map((row) => {
                                    const val = cs.perOptic?.[row.key];
                                    if (typeof val !== 'number') return null;
                                    const pct = Math.max(2, Math.min(100, (val / 10) * 100));
                                    return (
                                      <div key={row.key} className="grid grid-cols-[78px_1fr_30px] items-center gap-2 text-[11px]">
                                        <span className="truncate text-white/75">{row.label.replace('瞄准镜', '')}</span>
                                        <div className="relative h-2.5 overflow-hidden bg-white/10">
                                          <div
                                            className="h-full origin-left bg-[#a1a1aa]"
                                            style={{ transform: `scaleX(${pct / 100})` }}
                                          />
                                          <span
                                            className="absolute top-0 bottom-0 w-[2px] bg-[#f5a623]"
                                            style={{ left: `calc(${pct}% - 1px)` }}
                                          />
                                        </div>
                                        <span className="text-right font-mono font-bold text-[#fbbf24] tabular-nums">
                                          {val.toFixed(1)}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                              {cs.note && (
                                <p className="mt-2.5 border-t border-white/10 pt-2 text-[11px] leading-relaxed text-white/65">
                                  {cs.note}
                                </p>
                              )}
                            </div>
                          );
                        })()}

                        {linkedWiki?.gearHistory && linkedWiki.gearHistory.length > 0 && (
                          <div className="mt-3 rounded-2xl border p-3" style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}>
                            <div className="mb-2 flex items-center gap-1.5 text-[11.5px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                              <History className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                              自动监测 · 外设变更时间线
                            </div>
                            <ul className="space-y-1.5 text-[11px]">
                              {linkedWiki.gearHistory.slice(0, 6).map((gh, idx) => (
                                <li key={`${gh.date}-${gh.field}-${idx}`} className="flex flex-wrap items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
                                  <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{gh.date}</span>
                                  <span className="rounded px-1.5 py-0.5 text-[11px] font-medium" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>{gh.field}</span>
                                  <span className="line-through opacity-65">{gh.from}</span>
                                  <span>→</span>
                                  <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{gh.to}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        <QqDisplayTip playerId={unified.id} />
                        {hasM10sMonitor(periph?.monitor) && (() => {
                          const m10sTip = getM10sDisplayTip(unified.id);
                          return (
                            <div
                              className="mt-3 rounded-2xl border p-3.5 text-xs leading-relaxed"
                              style={{
                                backgroundColor: 'var(--accent-soft)',
                                borderColor: 'color-mix(in srgb, var(--accent) 28%, transparent)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold" style={{ color: 'var(--accent-text)' }}>
                                  {m10sTip.title}
                                </span>
                                <a
                                  href={m10sTip.downloadUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85"
                                  style={{ backgroundColor: 'var(--bg-card)', color: 'var(--accent-text)' }}
                                >
                                  {m10sTip.downloadLabel}
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              </div>
                              {m10sTip.items && m10sTip.items.length > 0 && (
                                <div className="mb-2 flex flex-wrap gap-1.5">
                                  {m10sTip.items.map((item) => (
                                    <span
                                      key={item}
                                      className="rounded-xl px-2.5 py-1 text-[11px] font-medium"
                                      style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
                                    >
                                      {item}
                                    </span>
                                  ))}
                                </div>
                              )}
                              <p className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                                {m10sTip.note}
                              </p>
                            </div>
                          );
                        })()}
                        {unified.id === "noname" && <DisplayColorStudio key="noname" compact initialPresetId="noname_m10s" />}
                        {unified.id === "apex_qq" && <DisplayColorStudio key="qq" compact initialPresetId="qq_zowie" />}
                      </section>

                      {/* 5. Manual Checklist & 5-Tab In-Game Settings */}
                      {isDyn && (unified.inGameSettingsTabs || unified.manualInGame.length > 0) && (
                        <section id="wiki-manual" className="space-y-3 scroll-mt-4">
                          <h3
                            className="border-b pb-1.5 text-sm font-semibold"
                            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                          >
                            {secNum('wiki-manual')}. 游戏内设置（5 分页对照）与手调清单
                          </h3>
                          {unified.inGameSettingsTabs && (
                            <InGameSettingsTabsCard data={unified.inGameSettingsTabs} />
                          )}
                          {unified.manualInGame.length > 0 && (
                          <div className="divide-y rounded-2xl border" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}>
                            {unified.manualInGame.map((item, idx) => (
                              <div key={`${item.label}-${idx}`} className="flex flex-col gap-1 px-3.5 py-2.5 text-xs sm:flex-row sm:items-start sm:justify-between">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span
                                      className="rounded-md px-1.5 py-0.5 text-[11px] font-medium"
                                      style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}
                                    >
                                      {item.category}
                                    </span>
                                    <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                                      {item.label}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                    路径：{item.pathHint}
                                    {item.note ? ` · ${item.note}` : ''}
                                  </div>
                                </div>
                                <div className="shrink-0 font-mono text-xs font-semibold sm:text-right" style={{ color: 'var(--accent-text)' }}>
                                  {item.value}
                                </div>
                              </div>
                            ))}
                          </div>
                          )}
                        </section>
                      )}

                      {playerTimeline.rows.length > 0 && (
                        <section id="wiki-careers" className="scroll-mt-4">
                          <h3
                            className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-1.5 text-sm font-semibold"
                            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <History className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                              {secNum('wiki-careers')}. 战队效力时间轴（共 {playerTimeline.rows.length} 支）
                              {(() => {
                                const wikiRef = refs.find((r) => /liquipedia/i.test(r.publisher) || /liquipedia/i.test(r.url)) ?? refs[0];
                                if (!wikiRef) return null;
                                return (
                                  <button
                                    type="button"
                                    onClick={() => jumpToRef(wikiRef.num)}
                                    className="ml-0.5 cursor-pointer align-super font-mono text-[11px] hover:underline"
                                    style={{ color: 'var(--accent-text)' }}
                                    title={`跳转到来源 [${wikiRef.num}]：${wikiRef.title}`}
                                  >
                                    [{wikiRef.num}]
                                  </button>
                                );
                              })()}
                            </span>
                            {onOpenTeam && (
                              <span className="text-[10.5px] font-normal text-[var(--text-muted)]">
                                点击战队可查看队伍全部选手时间轴
                              </span>
                            )}
                          </h3>
                          <CareerGanttTimeline
                            model={playerTimeline}
                            mode="player"
                            onSelectRow={onOpenTeam ? (team) => onOpenTeam(team) : undefined}
                            compact
                          />
                        </section>
                      )}

                      {honors && (
                        <section id="wiki-honors" className="min-w-0 scroll-mt-4 break-words text-[12px] text-[var(--text-secondary)]">
                          <h3 className="mb-3 flex min-w-0 flex-wrap items-center gap-1.5 border-b border-[var(--border-subtle)] pb-1.5 text-sm font-semibold text-[var(--text-primary)]">
                            <Trophy className="h-3.5 w-3.5 text-[var(--accent)]" />
                            <span className="min-w-0">{secNum('wiki-honors')}. 荣誉与大赛战绩</span>
                            {honors.sourceUrl && (
                              <a href={honors.sourceUrl} target="_blank" rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] text-[var(--accent-text)] hover:underline">
                                Liquipedia <ExternalLink size={11} />
                              </a>
                            )}
                          </h3>
                          <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg bg-[var(--bg-card)] p-3">
                            {championCount > 0 ? (
                              <span className="min-w-0 rounded-full bg-[#f59e0b] px-2 py-1 font-semibold text-[#1a1200]">
                                🏆 世界/大赛冠军 ×{championCount}
                              </span>
                            ) : <span>暂未夺得世界赛/季后赛冠军</span>}
                            {mvpCount > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-1 font-semibold text-[var(--accent-text)]">
                                <Award size={13} /> MVP ×{mvpCount}
                              </span>
                            )}
                            {bestResults.map(([label, value]) => value && (
                              <div key={label} className="min-w-0">
                                <span className="mr-1 text-[var(--text-muted)]">{label}</span>{value}
                              </div>
                            ))}
                          </div>
                          {honors.titles?.map((title, index) => {
                            const pill = title.result.includes('冠军')
                              ? 'bg-[#f59e0b] text-[#1a1200]'
                              : title.isMvp || title.result.includes('MVP')
                                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                                : 'bg-[var(--bg-card)] text-[var(--text-secondary)]';
                            return (
                              <article key={index} className="mt-2 flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-[var(--border-subtle)] p-3">
                                <span className={`min-w-0 rounded-full px-2 py-1 text-[11px] font-semibold ${pill}`}>{title.result}</span>
                                <div className="min-w-0 flex-1 basis-40">
                                  <div className="font-medium text-[var(--text-primary)]">{title.event}</div>
                                  <div className="text-[11px] text-[var(--text-muted)]">{[title.team, title.date].filter(Boolean).join(' · ')}</div>
                                </div>
                                {title.sourceUrl && (
                                  <a href={title.sourceUrl} target="_blank" rel="noopener noreferrer"
                                    aria-label={`${title.event} ${title.result} 来源`}
                                    className="p-1 text-[var(--accent-text)] hover:opacity-75">
                                    <ExternalLink size={14} />
                                  </a>
                                )}
                              </article>
                            );
                          })}
                        </section>
                      )}

                      {/* Wikipedia References & Citation Generator */}
                      <section id="wiki-refs" className="scroll-mt-4">
                        <h3
                          className="mb-3 flex items-center gap-1.5 border-b pb-1.5 text-sm font-semibold"
                          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                        >
                          <Quote className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                          {secNum('wiki-refs')}. 参考资料与引用格式
                        </h3>

                        {refs.length > 0 && (
                          <ol className="mb-4 space-y-1.5 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                            {refs.map((r) => (
                              <li
                                key={r.num}
                                id={`wiki-ref-${r.num}`}
                                className="flex scroll-mt-12 items-start gap-2 rounded-lg px-2 py-1 transition-colors"
                                style={{
                                  backgroundColor:
                                    highlightedRef === r.num ? 'var(--accent-soft)' : 'transparent',
                                }}
                              >
                                <span className="shrink-0 font-mono font-semibold" style={{ color: 'var(--accent-text)' }}>
                                  [{r.num}]
                                </span>
                                <div className="min-w-0 break-all">
                                  <a
                                    href={r.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="font-medium hover:underline"
                                    style={{ color: 'var(--text-primary)' }}
                                  >
                                    {r.title}
                                  </a>
                                  <span style={{ color: 'var(--text-muted)' }}>
                                    {' '}— {r.publisher} ({r.date})
                                  </span>
                                </div>
                              </li>
                            ))}
                          </ol>
                        )}

                        <div className="rounded-2xl border p-3.5" style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}>
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap gap-1">
                              {(
                                [
                                  { id: 'harvard', label: 'NCUK / Harvard' },
                                  { id: 'wikipedia', label: 'Wikipedia {{cite web}}' },
                                  { id: 'markdown', label: 'Markdown' },
                                ] as const
                              ).map((fmt) => {
                                const active = citeFormat === fmt.id;
                                return (
                                  <button
                                    key={fmt.id}
                                    type="button"
                                    onClick={() => setCiteFormat(fmt.id)}
                                    className="cursor-pointer rounded-lg px-2 py-1 text-[10.5px] font-semibold transition-colors"
                                    style={{
                                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                                      color: active ? 'var(--accent-text)' : 'var(--text-muted)',
                                    }}
                                  >
                                    {fmt.label}
                                  </button>
                                );
                              })}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopy(citationText, '引用格式')}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
                              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                            >
                              <Copy className="h-3 w-3" /> 复制引用
                            </button>
                          </div>
                          <pre
                            className="overflow-x-auto rounded-xl border p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all"
                            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                          >
                            {citationText}
                          </pre>
                        </div>
                      </section>
                    </div>

                    <aside className="min-w-0 self-start lg:sticky lg:top-0">
                      <div className="gemini-surface rounded-3xl border border-[var(--border-subtle)] p-3.5 text-xs space-y-3">
                        <div className="rounded-2xl bg-[var(--accent-soft)] px-3.5 py-2 text-center text-sm font-bold text-[var(--accent-text)]">
                          {name}
                        </div>
                        <div className="flex justify-center">
                          {(() => {
                            const rawPhoto = unified.photoUrl;
                            const safePhoto = rawPhoto?.startsWith("https://liquipedia.net/commons/images/") ? rawPhoto : rawPhoto && /^player_photos\/[a-zA-Z0-9_-]+\.webp$/.test(rawPhoto)
                              ? `${import.meta.env.BASE_URL}${rawPhoto}`
                              : undefined;
                            if (safePhoto) {
                              return (
                                <figure className="w-full">
                                  <img
                                    src={safePhoto}
                                    referrerPolicy="no-referrer"
                                    onError={e => { e.currentTarget.closest('figure')?.setAttribute('hidden',''); }}
                                    alt={`${name} 比赛定妆照`}
                                    className="max-h-64 w-full rounded-2xl object-cover object-top"
                                  />
                                  <figcaption className="mt-1.5 text-center text-[11px] text-[var(--text-muted)]">
                                    Liquipedia 赛事图
                                  </figcaption>
                                </figure>
                              );
                            }
                            return (
                              <PlayerAvatar
                                name={name}
                                region={unified.region}
                                avatarUrl={unified.avatarUrl || (linkedWiki ? getBuiltinAvatarUrl(linkedWiki.id) : undefined)}
                                size="xl"
                                rounded="2xl"
                              />
                            );
                          })()}
                        </div>

                        <section className={infoCard}>
                          <h4 className={infoHeading}>选手档案</h4>
                          <dl className="mt-2 space-y-1.5">
                            {([
                              ['本名', bio?.realName],
                              ['英文拼写', bio?.romanizedName],
                              ['国家/地区', <RegionBadge raw={countryText || region} />],
                              ['出生日期', bio?.born],
                              ['状态', bio?.status],
                              ['活跃年份', bio?.yearsActive],
                              ['所属战队', teamText],
                              ['常用 ID', bio?.alternateIds?.join('、')],
                              ['约计总奖金', bio?.approxTotalWinnings ? (
                                <span className="inline-flex items-center justify-end gap-1.5">
                                  <span className="font-mono tabular-nums">{bio.approxTotalWinnings}</span>
                                  {winningsUrl && (
                                    <a
                                      className="text-[10.5px] font-normal text-[var(--accent-text)] hover:underline"
                                      href={winningsUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      title="来源：Liquipedia"
                                    >
                                      [来源]
                                    </a>
                                  )}
                                </span>
                              ) : undefined],
                              ['输入设备', bio?.input || (periph?.controller ? '手柄 (Controller)' : canCalc ? '键鼠 (MnK)' : '')],
                              ['赛区', regionText],
                            ] as const).filter(([, value]) => Boolean(value) && (typeof value !== 'string' || !!value.trim() && value.trim() !== '待补充')).map(([label, value]) => (
                              <div key={label} className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 odd:bg-[var(--bg-card-subtle)]/70">
                                <dt className="shrink-0 text-[var(--text-secondary)]">{label}</dt>
                                <dd className="min-w-0 break-words text-right font-medium text-[var(--text-primary)]">
                                  {label === '所属战队' && teamText ? (
                                    onOpenTeam ? (
                                      <button
                                        type="button"
                                        onClick={() => onOpenTeam(teamText)}
                                        className="inline-flex cursor-pointer items-center justify-end gap-1.5 rounded-lg px-1 py-0.5 transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent-text)]"
                                        title={`查看 ${teamText} 战队档案与队员时间轴`}
                                      >
                                        <TeamLogo key={teamText} team={teamText} />
                                        <span className="min-w-0 underline decoration-dotted underline-offset-2">{teamText}</span>
                                      </button>
                                    ) : (
                                      <span className="flex items-center justify-end gap-1.5">
                                        <TeamLogo key={teamText} team={teamText} />
                                        <span className="min-w-0">{teamText}</span>
                                      </span>
                                    )
                                  ) : value}
                                </dd>
                              </div>
                            ))}
                          </dl>
                          <div className="mt-2 flex flex-wrap justify-between gap-1 text-[11px] tabular-nums text-[var(--text-muted)]">
                            <span className="inline-flex items-center gap-1 rounded-xl bg-[var(--bg-card-subtle)] px-2.5 py-1.5">
                              <Calendar className="h-3 w-3" /> 更新 {updatedAt}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-xl bg-[var(--bg-card-subtle)] px-2.5 py-1.5">
                              <Eye className="h-3 w-3" /> 访问 {visitCount} 次
                            </span>
                          </div>
                        </section>

                        {isDyn && unified.ccHistory && unified.ccHistory.length > 0 && (
                          <section className={infoCard}>
                            <h4 className={infoHeading}>ALGS 挑战者赛 (CC) 核验记录</h4>
                            <ul className="mt-2 space-y-1.5 text-[11px]">
                              {unified.ccHistory.slice(0, 5).map((entry, idx) => (
                                <li
                                  key={`${entry.event}-${entry.team}-${idx}`}
                                  className="flex items-start justify-between gap-2 rounded-xl px-2.5 py-1.5 odd:bg-[var(--bg-card-subtle)]/70"
                                >
                                  <div className="min-w-0">
                                    <div className="font-medium text-[var(--text-primary)]">
                                      {entry.event}{entry.placement ? ` · #${entry.placement}` : ''}
                                    </div>
                                    <div className="text-[10.5px] text-[var(--text-muted)]">
                                      {entry.region} · {entry.team}
                                    </div>
                                  </div>
                                  <a
                                    href={entry.sourceUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="shrink-0 text-[10.5px] text-[var(--accent-text)] hover:underline"
                                  >
                                    [来源]
                                  </a>
                                </li>
                              ))}
                            </ul>
                          </section>
                        )}

                        {honors && (
                          <section className={infoCard}>
                            <h4 className="mb-2">
                              <a href="#wiki-honors" className="flex items-center justify-between text-[var(--accent-text)] hover:underline"
                                onClick={(event) => {
                                  event.preventDefault();
                                  scrollToSection('wiki-honors');
                                }}>
                                <span className={infoHeading}>大赛荣誉摘要</span> <span className="text-[11px]">查看详情 ↓</span>
                              </a>
                            </h4>
                            <dl>
                              {([
                                ['冠军次数', honors.championCount],
                                ['MVP 次数', honors.mvpCount],
                                ...bestResults,
                              ] as const).filter(([, value]) => value !== undefined && value !== null && value !== '').map(([label, value]) => (
                                <div key={label} className="flex min-w-0 justify-between gap-2 break-words px-2.5 py-1.5">
                                  <dt className="shrink-0 text-[var(--text-muted)]">{label}</dt>
                                  <dd className="min-w-0 text-right font-medium text-[var(--text-primary)]">{value}</dd>
                                </div>
                              ))}
                            </dl>
                          </section>
                        )}

                        {bio?.teamHistory && bio.teamHistory.length > 0 && (
                          <section className={infoCard}>
                            <h4 className="mb-2 flex items-center justify-between">
                              <span className={infoHeading}>战队履历</span>
                              <div className="flex items-center gap-1.5">
                                {playerTimeline.rows.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => scrollToSection('wiki-careers')}
                                    className="cursor-pointer rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-text)] hover:underline"
                                  >
                                    时间轴 ↓
                                  </button>
                                )}
                                <span className="rounded-full bg-[var(--bg-card-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
                                  {bio.teamHistory.length} 段
                                </span>
                              </div>
                            </h4>
                            <ul className="max-h-72 space-y-1.5 overflow-y-auto pr-0.5">
                              {bio.teamHistory.map((item, index) => (
                                <li key={item.team + index}>
                                  {onOpenTeam ? (
                                    <button
                                      type="button"
                                      onClick={() => onOpenTeam(item.team)}
                                      className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl bg-[var(--bg-card-subtle)] px-2.5 py-2 text-left transition-colors hover:bg-[var(--accent-soft)]"
                                      title={`查看 ${item.team} 战队沿革与队员时间轴`}
                                    >
                                      <TeamLogo team={item.team} />
                                      <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-1 break-words">
                                          <span className="min-w-0 font-semibold text-[var(--text-primary)]">{item.team}</span>
                                          {item.note && (
                                            <span className="min-w-0 rounded-full bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                                              {item.note}
                                            </span>
                                          )}
                                        </div>
                                        <span className="block overflow-x-auto whitespace-nowrap text-[10.5px] tabular-nums text-[var(--text-muted)]">
                                          {item.period.endsWith('Present') ? (
                                            <>
                                              {item.period.slice(0, -'Present'.length)}
                                              <strong className="font-semibold text-[var(--accent-text)]">Present</strong>
                                            </>
                                          ) : item.period}
                                        </span>
                                      </div>
                                      <span className="shrink-0 text-[11px] font-medium text-[var(--accent-text)]">详情 →</span>
                                    </button>
                                  ) : (
                                    <div className="flex items-center gap-2.5 rounded-xl bg-[var(--bg-card-subtle)] px-2.5 py-2">
                                      <TeamLogo team={item.team} />
                                      <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-1 break-words">
                                          <span className="min-w-0 font-semibold text-[var(--text-primary)]">{item.team}</span>
                                          {item.note && (
                                            <span className="min-w-0 rounded-full bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                                              {item.note}
                                            </span>
                                          )}
                                        </div>
                                        <span className="block overflow-x-auto whitespace-nowrap text-[10.5px] tabular-nums text-[var(--text-muted)]">
                                          {item.period.endsWith('Present') ? (
                                            <>
                                              {item.period.slice(0, -'Present'.length)}
                                              <strong className="font-semibold text-[var(--accent-text)]">Present</strong>
                                            </>
                                          ) : item.period}
                                        </span>
                                      </div>
                                    </div>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </section>
                        )}

                        {(dpiNum > 0 || sensNum > 0 || resolutionText || fovNum > 0) && (
                          <section className={infoCard}>
                            <h4 className={infoHeading}>核心参数速览</h4>
                            {dpiNum > 0 && (
                              <div className="flex justify-between gap-2 px-3 py-1.5">
                                <span style={{ color: 'var(--text-muted)' }}>DPI</span>
                                <span className="font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>{dpiNum}</span>
                              </div>
                            )}
                            {sensNum > 0 && (
                              <div className="flex justify-between gap-2 px-3 py-1.5">
                                <span style={{ color: 'var(--text-muted)' }}>Sens</span>
                                <span className="font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>{sensNum}</span>
                              </div>
                            )}
                            {edpiText && (
                              <div className="flex justify-between gap-2 px-3 py-1.5">
                                <span style={{ color: 'var(--text-muted)' }}>eDPI</span>
                                <span className="font-mono font-semibold" style={{ color: 'var(--accent-text)' }}>{edpiText}</span>
                              </div>
                            )}
                            {fovNum > 0 && (
                              <div className="flex justify-between gap-2 px-3 py-1.5">
                                <span style={{ color: 'var(--text-muted)' }}>FOV</span>
                                <span className="font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>{fovNum}</span>
                              </div>
                            )}
                            {resolutionText && (
                              <div className="flex justify-between gap-2 px-3 py-1.5">
                                <span style={{ color: 'var(--text-muted)' }}>分辨率</span>
                                <span className="max-w-[155px] break-words text-right font-mono text-[11px]" style={{ color: 'var(--text-primary)' }}>
                                  {resolutionText}
                                </span>
                              </div>
                            )}
                          </section>
                        )}

                        {wikiLinks.length > 0 && (
                          <section className={infoCard}>
                            <h4 className={infoHeading}>主页与链接</h4>
                            <div className="flex flex-wrap gap-1.5 mt-2">
                              {wikiLinks.map((lk) => (
                                <a
                                  key={lk.url + lk.label}
                                  href={lk.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium hover:bg-[var(--bg-hover)]"
                                  style={{
                                    borderColor: lk.highlight ? 'var(--success)' : 'var(--border-subtle)',
                                    backgroundColor: lk.highlight ? 'var(--success-soft)' : 'var(--bg-card)',
                                    color: lk.highlight ? 'var(--success)' : lk.color || 'var(--text-secondary)',
                                  }}
                                >
                                  {lk.label} <ExternalLink className="h-2.5 w-2.5" />
                                </a>
                              ))}
                            </div>
                          </section>
                        )}
                      </div>

                      <div className="mt-3 flex flex-col gap-2">
                        <button
                          type="button"
                          disabled={!isDyn && !canCalc && !linkedWiki?.hasFullHardware}
                          onClick={() => onSetAsReference(effectiveTarget)}
                          className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-2xl px-4 py-2.5 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90"
                          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                        >
                          {isSelected && <Check className="h-3.5 w-3.5" />}
                          {!isDyn && !canCalc && !linkedWiki?.hasFullHardware ? '暂无可参考设置' : isSelected ? '当前已是参考' : '设为当前参考'}
                        </button>
                        <div className="grid grid-cols-2 gap-2">
                          {onToggleCompare && (
                            <button
                              type="button"
                              onClick={() => onToggleCompare(effectiveTarget)}
                              className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-2xl border px-2.5 py-2 text-[11.5px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                              style={{
                                borderColor: isInCompare ? 'var(--accent)' : 'var(--border-subtle)',
                                backgroundColor: isInCompare ? 'var(--accent-soft)' : 'transparent',
                                color: isInCompare ? 'var(--accent-text)' : 'var(--text-secondary)',
                              }}
                            >
                              <Scale className="h-3.5 w-3.5" />
                              {isInCompare ? '已加对比' : '加入对比'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              exportPlayerCardPng({
                                name,
                                team: teamText,
                                region: regionText,
                                status: bio?.status,
                                updatedAt,
                                sourceLabel,
                                dpi: dpiNum > 0 ? String(dpiNum) : '',
                                sens: sensNum > 0 ? String(sensNum) : '',
                                edpi: edpiText,
                                cm360: cm360 > 0 ? `${cm360.toFixed(1)}` : '',
                                pollingRate: pollingText,
                                resolution: resolutionText,
                                peripherals: peripheralRows.map((r) => ({ label: r.label, value: r.value })),
                              });
                              onToast(`已导出「${name}」资料卡 PNG`, 'success');
                            }}
                            className={`inline-flex cursor-pointer items-center justify-center gap-1 rounded-2xl border px-2.5 py-2 text-[11.5px] font-medium transition-colors hover:bg-[var(--bg-hover)] ${onToggleCompare ? '' : 'col-span-2'}`}
                            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                          >
                            <ImageDown className="h-3.5 w-3.5" />
                            导出资料卡
                          </button>
                        </div>
                        <a
                          href={`https://github.com/${DEFAULT_GITHUB_REPO}/issues/new?${new URLSearchParams({
                            template: 'player-gear.yml',
                            title: `[Gear] ${name}`,
                            player_id: unified.id,
                            player_name: name,
                            current_source: sourceUrl || '',
                          }).toString()}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-2xl border px-4 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                        >
                          <MessageSquarePlus className="h-3.5 w-3.5" />
                          外设过时？纠错 / 投喂
                        </a>
                        <button
                          type="button"
                          onClick={onClose}
                          className="w-full cursor-pointer rounded-2xl border px-4 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                        >
                          关闭百科页
                        </button>
                      </div>
                    </aside>
                  </div>
                </>
              );
            })()}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
