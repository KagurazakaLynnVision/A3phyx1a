import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Calendar,
  Check,
  ExternalLink,
  Eye,
  Flame,
  Gamepad2,
  Headphones,
  Keyboard,
  Monitor,
  Mouse,
  Trophy,
  Users,
} from 'lucide-react';
import { CompetitionBadges } from './CompetitionBadges';
import { PlayerAvatar } from './PlayerAvatar';
import { RegionBadge } from './RegionBadge';
import { CalcSourcePlayer, calcCm360 } from './SensitivityCalculator';
import { getWikiRoleFlags } from '../data/algsEligibility';
import { getFreshnessInfo, LiquipediaPlayerEntry } from '../data/liquipediaPlayers';
import { peripheralModelLabel } from '../data/peripheralCatalog';
import {
  formatFollowerBadgeLabel,
  formatFollowerBreakdown,
  formatTrafficBadgeLabel,
  getPlayerFollowerInfo,
} from '../data/playerFollowers';
import { getBuiltinAvatarUrl, PlayerPresetProfile } from '../data/playerPresets';
import { getPredatorMeta } from '../data/predatorLeaders';
import { findCuratedPresetForWiki, formatPlayerStatusZh, isNonTeamStatus } from '../data/teamHistoryData';
import { collectPlayerAliases, resolveUnifiedHonors } from '../data/unifiedPlayer';
import {
  WIKI_GRID_MD_BREAKPOINT_PX,
  WIKI_VIRTUAL_ROW_GAP_PX,
  WikiGridColumns,
  computeScrollMarginOffset,
  findWikiItemRowIndex,
  getWikiGridColumns,
  getWikiRowCount,
  getWikiRowEstimate,
  getWikiRowKey,
  getWikiRowSlice,
  getWikiVirtualOverscan,
  shouldResetWikiScroll,
} from '../lib/wikiVirtualGrid';

interface WikiPlayerCardProps {
  player: LiquipediaPlayerEntry;
  visitCount: number;
  isSelected: boolean;
  customStreamers: PlayerPresetProfile[];
  myDpi: number;
  onOpenDetail: (player: LiquipediaPlayerEntry, curated: PlayerPresetProfile | undefined) => void;
  onRecordVisit: (visitKey: string) => void;
  onUseWikiEntry: (entry: LiquipediaPlayerEntry) => void;
  onOpenSensitivityCalc?: (source: CalcSourcePlayer) => void;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

const WikiPlayerCard = memo(function WikiPlayerCard({
  player: p,
  visitCount: vc,
  isSelected,
  customStreamers,
  myDpi,
  onOpenDetail,
  onRecordVisit,
  onUseWikiEntry,
  onOpenSensitivityCalc,
  onToast,
}: WikiPlayerCardProps) {
  const visitKey = `lp_${p.id}`;
  const curated = findCuratedPresetForWiki(p, customStreamers);
  const role = getWikiRoleFlags(p.wikiTitle);
  const wikiHonors = resolveUnifiedHonors(
    collectPlayerAliases(curated, p),
    curated?.honors,
    curated?.links?.liquipedia || p.sourceUrl,
  );
  const effDpi = curated?.sensitivityMeta?.dpi ? String(curated.sensitivityMeta.dpi) : p.dpi;
  const effSens = curated?.sensitivityMeta?.sens ? String(curated.sensitivityMeta.sens) : p.sensitivity;
  const effEdpi =
    curated?.sensitivityMeta?.dpi && curated?.sensitivityMeta?.sens
      ? String(Math.round(curated.sensitivityMeta.dpi * curated.sensitivityMeta.sens))
      : curated?.sensitivityMeta?.edpi
        ? String(curated.sensitivityMeta.edpi)
        : p.edpi;
  const effAds = curated?.sensitivityMeta?.ads ? String(curated.sensitivityMeta.ads) : p.ads;
  const effPoll = curated?.sensitivityMeta?.pollingRate || p.pollingRate;
  const effPeripherals = {
    controller: curated?.peripherals?.controller || p.peripherals.controller,
    mouse: curated?.peripherals?.mouse || p.peripherals.mouse,
    mousepad: curated?.peripherals?.mousepad || p.peripherals.mousepad,
    keyboard: curated?.peripherals?.keyboard || p.peripherals.keyboard,
    monitor: curated?.peripherals?.monitor || p.peripherals.monitor,
    resolution: curated?.peripherals?.resolution || p.peripherals.resolution,
    headset: [curated?.peripherals?.headset || p.peripherals.headset, curated?.peripherals?.earphones]
      .filter(Boolean)
      .join(' / '),
  };
  const effUpdated =
    curated?.verifiedDate && (!p.lastUpdated || curated.verifiedDate > p.lastUpdated)
      ? curated.verifiedDate
      : p.lastUpdated;
  const effStatus = role.url ? role.label : formatPlayerStatusZh(p.bio?.status);
  const effAvatar = curated?.photoUrl || curated?.avatarUrl || p.photoUrl || getBuiltinAvatarUrl(p.id);
  const validTeam = p.team && !isNonTeamStatus(p.team) ? p.team : '';
  const pred = getPredatorMeta(p.id, p.name);
  const followerInfo = getPlayerFollowerInfo(p.id, p.name);
  const traffic = followerInfo ? formatTrafficBadgeLabel(followerInfo) : '';
  const fresh = effUpdated ? getFreshnessInfo(effUpdated) : null;

  const openCard = () => {
    onOpenDetail(p, curated);
  };

  return (
    <div
      role="listitem"
      onClick={openCard}
      className="wiki-card gemini-surface gemini-surface-interactive flex min-w-0 cursor-pointer flex-col justify-between rounded-3xl p-4 [content-visibility:visible]"
      style={{ borderColor: isSelected ? 'var(--accent)' : 'var(--border-subtle)' }}
    >
      <div className="min-w-0">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <PlayerAvatar decorative name={p.name} region={p.region} avatarUrl={effAvatar} size="sm" />
              <button
                type="button"
                data-wiki-card-title=""
                data-wiki-player-id={p.id}
                onClick={(e) => {
                  e.stopPropagation();
                  openCard();
                }}
                aria-label={`查看 ${p.name} 详情`}
                className="max-w-full cursor-pointer truncate rounded-md text-left text-sm font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                style={{ color: 'var(--text-primary)' }}
              >
                {p.name}
              </button>
              <span
                className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}
              >
                {p.region}
              </span>
              <CompetitionBadges role={role} />
              {curated && (
                <span
                  className="rounded-full px-1.5 py-0.5 text-[11px] font-semibold"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                  title="已合并精编个人介绍、设置与外设"
                >
                  精编联动
                </span>
              )}
              {(wikiHonors?.championCount ?? 0) > 0 && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-[#f59e0b] px-1.5 py-0.5 text-[11px] font-bold text-[#1a1200]">
                  <Trophy className="h-2.5 w-2.5 shrink-0" /> {wikiHonors!.championCount}冠
                </span>
              )}
              {(wikiHonors?.mvpCount ?? 0) > 0 && (
                <span className="rounded-full border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-bold text-[var(--warning)]">
                  {wikiHonors!.mvpCount}MVP
                </span>
              )}
              {validTeam && (
                <span
                  className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                >
                  {validTeam}
                </span>
              )}
              {p.former && <span className="text-[11px] text-[var(--text-muted)]">工作人员分类</span>}
              {(p.hasFullHardware || Boolean(curated?.peripherals?.mouse)) && (
                <span
                  className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
                >
                  外设详情
                </span>
              )}
              {pred && (
                <span
                  className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold"
                  style={{
                    borderColor: 'rgba(239, 68, 68, 0.5)',
                    backgroundColor: 'rgba(239, 68, 68, 0.14)',
                    color: '#ef4444',
                  }}
                  title={pred.badgeLabel}
                >
                  <Flame className="h-2.5 w-2.5" />
                  {pred.shortLabel}
                </span>
              )}
              {followerInfo && (
                <>
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px]"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                    title={formatFollowerBreakdown(followerInfo)}
                  >
                    <Users className="h-2.5 w-2.5" />
                    {formatFollowerBadgeLabel(followerInfo)}
                  </span>
                  {traffic && (
                    <span
                      className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px]"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-card-subtle)',
                        color: 'var(--text-secondary)',
                      }}
                      title={formatFollowerBreakdown(followerInfo)}
                    >
                      {traffic}
                    </span>
                  )}
                </>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {effStatus && <span>{effStatus} · {p.bio?.teamHistory?.length ?? 0} 段履历</span>}
              {effUpdated && fresh && (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px]"
                  style={{
                    backgroundColor:
                      fresh.tone === 'stale'
                        ? 'rgba(245, 158, 11, 0.14)'
                        : fresh.tone === 'fresh'
                          ? 'var(--success-soft)'
                          : 'transparent',
                    color:
                      fresh.tone === 'stale'
                        ? '#d97706'
                        : fresh.tone === 'fresh'
                          ? 'var(--success)'
                          : 'var(--text-muted)',
                  }}
                >
                  <Calendar className="h-3 w-3" />
                  {effUpdated || '未标注'}
                  {fresh.tone === 'stale' ? ' · 建议刷新' : ''}
                </span>
              )}
              <span className="inline-flex items-center gap-1 font-mono">
                <Eye className="h-3 w-3" />
                访问 {vc} 次
              </span>
              <RegionBadge raw={p.country} compact />
            </div>
            {curated?.sourceLabel && (
              <div className="mt-1 line-clamp-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                {curated.sourceLabel}
              </div>
            )}
          </div>

          <a
            href={p.sourceUrl}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => {
              e.stopPropagation();
              onRecordVisit(visitKey);
            }}
            className="shrink-0 rounded-xl p-1.5 transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-muted)' }}
            title="查看 Liquipedia 原页"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>

        {(effDpi || effSens) && (
          <div className="mt-3 space-y-1.5">
            <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
              {effDpi && (
                <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-primary)' }}>
                  DPI {effDpi}
                </span>
              )}
              {effSens && (
                <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-primary)' }}>
                  Sens {effSens}
                </span>
              )}
              {effEdpi && (
                <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}>
                  eDPI {effEdpi}
                </span>
              )}
              {effAds && (
                <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}>
                  ADS {effAds}
                </span>
              )}
              {effPoll && (
                <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}>
                  {effPoll}
                </span>
              )}
            </div>
            {Number(effDpi) > 0 && Number(effSens) > 0 && (() => {
              const pDpi = Number(effDpi);
              const pSens = Number(effSens);
              const converted = (pDpi * pSens) / Math.max(1, myDpi);
              const cm = calcCm360(pDpi, pSens);
              return (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRecordVisit(visitKey);
                    onOpenSensitivityCalc?.({ name: p.name, dpi: pDpi, sens: pSens });
                    onToast(`已将 ${p.name} 载入「工具箱 → 灵敏度换算」`, 'info');
                  }}
                  className="max-w-full cursor-pointer truncate rounded-lg px-2 py-0.5 font-mono text-[11px] transition-opacity hover:opacity-85"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                  title="点击前往「工具箱 → 灵敏度换算」"
                >
                  按 {myDpi} DPI 换算：填 {converted.toFixed(3)} · {cm.toFixed(1)} cm/360°
                </button>
              );
            })()}
          </div>
        )}

        <div className="mt-3 space-y-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
          {effPeripherals.controller && (
            <div className="flex items-center gap-1.5 truncate">
              <Gamepad2 className="h-3 w-3 shrink-0 opacity-70" />
              <span className="truncate">手柄：{peripheralModelLabel(effPeripherals.controller)}</span>
            </div>
          )}
          {effPeripherals.mouse && (
            <div className="flex items-center gap-1.5 truncate">
              <Mouse className="h-3 w-3 shrink-0 opacity-70" />
              <span className="truncate">鼠标：{peripheralModelLabel(effPeripherals.mouse)}</span>
            </div>
          )}
          {effPeripherals.mousepad && (
            <div className="truncate pl-4.5 opacity-85">鼠标垫：{peripheralModelLabel(effPeripherals.mousepad)}</div>
          )}
          {effPeripherals.keyboard && (
            <div className="flex items-center gap-1.5 truncate">
              <Keyboard className="h-3 w-3 shrink-0 opacity-70" />
              <span className="truncate">键盘：{peripheralModelLabel(effPeripherals.keyboard)}</span>
            </div>
          )}
          {effPeripherals.monitor && (
            <div className="flex items-center gap-1.5 truncate">
              <Monitor className="h-3 w-3 shrink-0 opacity-70" />
              <span className="truncate">
                显示器：{peripheralModelLabel(effPeripherals.monitor)}
                {effPeripherals.resolution ? ` · ${effPeripherals.resolution}` : ''}
              </span>
            </div>
          )}
          {effPeripherals.headset && (
            <div className="flex items-center gap-1.5 truncate">
              <Headphones className="h-3 w-3 shrink-0 opacity-70" />
              <span className="truncate">耳机：{peripheralModelLabel(effPeripherals.headset)}</span>
            </div>
          )}
        </div>
      </div>

      <div
        className="mt-3 flex items-center justify-between border-t pt-2.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            openCard();
          }}
          className="cursor-pointer text-[11px] font-medium hover:underline"
          style={{ color: 'var(--text-muted)' }}
        >
          详情
        </button>
        <button
          disabled={!p.hasFullHardware && !(Number(p.dpi) && Number(p.sensitivity))}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onUseWikiEntry(p);
          }}
          className="disabled:hidden inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-medium transition-colors"
          style={{
            backgroundColor: isSelected ? 'var(--accent)' : 'var(--accent-soft)',
            color: isSelected ? 'var(--accent-fg)' : 'var(--accent-text)',
          }}
        >
          {isSelected && <Check className="h-3 w-3" />}
          {isSelected ? '当前参考' : '设为当前参考'}
        </button>
      </div>
    </div>
  );
});

export interface WikiPlayersVirtualGridProps {
  players: LiquipediaPlayerEntry[];
  resetKey: string;
  visits: Record<string, number>;
  activePlayerId: string;
  customStreamers: PlayerPresetProfile[];
  myDpi: number;
  restoreFocusPlayerId: string | null;
  onRestoreFocusConsumed: () => void;
  onRecordVisit: (visitKey: string) => void;
  onOpenDetail: (player: LiquipediaPlayerEntry, curated: PlayerPresetProfile | undefined) => void;
  onUseWikiEntry: (entry: LiquipediaPlayerEntry) => void;
  onOpenSensitivityCalc?: (source: CalcSourcePlayer) => void;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
  onClearFilters?: () => void;
}

export function WikiPlayersVirtualGrid({
  players,
  resetKey,
  visits,
  activePlayerId,
  customStreamers,
  myDpi,
  restoreFocusPlayerId,
  onRestoreFocusConsumed,
  onRecordVisit,
  onOpenDetail,
  onUseWikiEntry,
  onOpenSensitivityCalc,
  onToast,
  onClearFilters,
}: WikiPlayersVirtualGridProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const [columns, setColumns] = useState<WikiGridColumns>(() =>
    typeof window !== 'undefined' ? getWikiGridColumns(window.innerWidth) : 2,
  );

  // Sync 2-column (md >= 768px) vs 1-column (< 768px) with Tailwind's md breakpoint.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia(`(min-width: ${WIKI_GRID_MD_BREAKPOINT_PX}px)`);
    const update = () => setColumns(mq.matches ? 2 : 1);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  const syncScrollMargin = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const scrollEl = container.closest('main.app-scroll') as HTMLElement | null;
    if (!scrollEl) return;
    setScrollElement((prev) => (prev === scrollEl ? prev : scrollEl));
    const nextMargin = computeScrollMarginOffset(
      container.getBoundingClientRect().top,
      scrollEl.getBoundingClientRect().top,
      scrollEl.scrollTop,
    );
    setScrollMargin((prev) => (Math.abs(prev - nextMargin) > 1 ? nextMargin : prev));
  }, []);

  useLayoutEffect(() => {
    syncScrollMargin();
    const container = containerRef.current;
    const scrollEl = container?.closest('main.app-scroll') as HTMLElement | null;
    if (!container) return;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncScrollMargin) : null;
    if (ro) {
      if (container.parentElement) ro.observe(container.parentElement);
      if (scrollEl) ro.observe(scrollEl);
    }
    window.addEventListener('resize', syncScrollMargin);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', syncScrollMargin);
    };
  }, [syncScrollMargin]);

  const rowCount = getWikiRowCount(players.length, columns);
  const getScrollElement = useCallback(() => scrollElement, [scrollElement]);

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement,
    estimateSize: () => getWikiRowEstimate(columns),
    gap: WIKI_VIRTUAL_ROW_GAP_PX,
    overscan: getWikiVirtualOverscan(columns),
    scrollMargin,
    getItemKey: (rowIndex) => getWikiRowKey(players, rowIndex, columns),
  });

  // Re-measure when switching between 1-column and 2-column layouts.
  const prevColumnsRef = useRef(columns);
  useLayoutEffect(() => {
    if (prevColumnsRef.current !== columns) {
      prevColumnsRef.current = columns;
      syncScrollMargin();
      virtualizer.measure();
    }
  }, [columns, syncScrollMargin, virtualizer]);

  // Reset scroll position synchronously before paint/ResizeObserver adjustments
  // when search, filters, or sort order change.
  const prevResetKeyRef = useRef(resetKey);
  useLayoutEffect(() => {
    if (prevResetKeyRef.current === resetKey) return;
    prevResetKeyRef.current = resetKey;
    const scrollEl = getScrollElement();
    if (scrollEl && shouldResetWikiScroll(scrollEl.scrollTop, scrollMargin)) {
      virtualizer.scrollToOffset(0);
      scrollEl.scrollTop = 0;
    }
  }, [resetKey, scrollMargin, getScrollElement, virtualizer]);

  // Restore keyboard focus to the originating player card after closing PlayerDetailModal.
  useEffect(() => {
    if (!restoreFocusPlayerId) return;
    const targetId = restoreFocusPlayerId;
    let cancelled = false;
    let rafId = 0;

    const tryFocus = () => {
      const container = containerRef.current;
      if (!container) return false;
      const btn = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-wiki-player-id]')).find(
        (el) => el.getAttribute('data-wiki-player-id') === targetId,
      );
      if (btn) {
        btn.focus({ preventScroll: true });
        return true;
      }
      return false;
    };

    rafId = requestAnimationFrame(() => {
      if (cancelled) return;
      if (tryFocus()) {
        onRestoreFocusConsumed();
        return;
      }
      const rowIdx = findWikiItemRowIndex(players, targetId, columns);
      if (rowIdx >= 0) {
        virtualizer.scrollToIndex(rowIdx, { align: 'auto' });
        rafId = requestAnimationFrame(() => {
          if (cancelled) return;
          tryFocus();
          onRestoreFocusConsumed();
        });
      } else {
        onRestoreFocusConsumed();
      }
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [restoreFocusPlayerId, onRestoreFocusConsumed, players, columns, virtualizer]);

  const virtualRows = virtualizer.getVirtualItems();

  return (
    <>
      <div
        ref={containerRef}
        role="list"
        aria-label={`Liquipedia 职业选手列表（共 ${players.length} 位）`}
        className="w-full min-w-0"
      >
        {players.length === 0 ? (
          <div className="gemini-surface rounded-3xl p-6 text-center text-xs text-[var(--text-muted)]">
            <p role="status">没有找到匹配的百科选手</p>
            {onClearFilters && (
              <button
                type="button"
                onClick={onClearFilters}
                className="mt-2 cursor-pointer rounded-lg px-2 py-1 font-medium text-[var(--accent-text)] hover:bg-[var(--accent-soft)]"
              >
                清除筛选及搜索
              </button>
            )}
          </div>
        ) : (
          <div
            className="relative w-full min-w-0"
            style={{ height: `${virtualizer.getTotalSize()}px` }}
          >
            {virtualRows.map((virtualRow) => {
              const rowPlayers = getWikiRowSlice(players, virtualRow.index, columns);
              return (
                <div
                  key={virtualRow.key}
                  data-index={virtualRow.index}
                  data-wiki-virtual-row={virtualRow.index}
                  ref={virtualizer.measureElement}
                  className="absolute top-0 left-0 grid w-full min-w-0 grid-cols-1 items-stretch gap-4 md:grid-cols-2"
                  style={{
                    transform: `translate3d(0, ${virtualRow.start - scrollMargin}px, 0)`,
                  }}
                >
                  {rowPlayers.map((p) => {
                    const visitKey = `lp_${p.id}`;
                    return (
                      <WikiPlayerCard
                        key={`${p.id}-${p.name}`}
                        player={p}
                        visitCount={visits[visitKey] || 0}
                        isSelected={activePlayerId === visitKey}
                        customStreamers={customStreamers}
                        myDpi={myDpi}
                        onOpenDetail={onOpenDetail}
                        onRecordVisit={onRecordVisit}
                        onUseWikiEntry={onUseWikiEntry}
                        onOpenSensitivityCalc={onOpenSensitivityCalc}
                        onToast={onToast}
                      />
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <p className="text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
        注：被访问次数统计当前客户端本地热度（开源无后端追踪）；以后接入 Cloudflare Worker 后可升级为全网访问排行榜。
      </p>
    </>
  );
}
