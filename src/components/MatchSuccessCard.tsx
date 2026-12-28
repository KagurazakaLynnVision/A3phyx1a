import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, Eye, TrendingDown, TrendingUp, Trophy, Users, X } from 'lucide-react';
import type { SummaryRecord } from '../lib/summary';
import type { MatchRecord, PlayerSnapshot } from '../lib/tauriBridge';
import { RankCrest } from './RankBadgeCard';
import { formatRankDiv, legendToZh, tierLabelZh } from '../lib/rankProfile';

interface MatchSuccessCardProps {
  record: SummaryRecord;
  player: PlayerSnapshot | null;
  matchedMatch?: MatchRecord | null;
  teammateLabels: string[];
  onPreview: () => void;
  onDismiss: () => void;
}

export function MatchSuccessCard({
  record,
  player,
  matchedMatch,
  teammateLabels,
  onPreview,
  onDismiss,
}: MatchSuccessCardProps) {
  const slotIdx = record.slot ?? 1;
  const mine = record.cards?.[slotIdx] ?? record.cards?.[0];
  const combatParts = mine?.combat?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{1,2})$/);
  const kills = combatParts ? Number(combatParts[1]) : null;
  const assists = combatParts ? Number(combatParts[2]) : null;
  const knocks = combatParts ? Number(combatParts[3]) : null;
  const damage = mine?.damage ? Number(mine.damage) : null;
  const isWin = record.rank === '1';

  // Single-match KDA: if champion (won without dying), mark K+A as flawless; otherwise (K+A)/1.
  const kdaText =
    kills !== null && assists !== null
      ? isWin
        ? `${kills + assists}.0 (零阵亡)`
        : `${(kills + assists).toFixed(1)}`
      : '—';

  // Match teammate names from saved directory aliases OR OCR card names above other slots.
  const ocrTeammates = (record.cards ?? [])
    .map((c, idx) => (idx !== slotIdx && c.name ? c.name : ''))
    .filter(Boolean);
  const displayTeammates = [...new Set([...teammateLabels, ...ocrTeammates])].slice(0, 2);

  const rpDelta = matchedMatch?.rpDelta ?? null;
  const rankName = player?.rankName ?? '未定级';
  const rankDiv = player ? formatRankDiv(player.rankName, player.rankDiv) : '';
  const legendName = legendToZh(matchedMatch?.legend || player?.selectedLegend);
  const legendIcon = player?.selectedLegendIcon ?? null;
  const [iconFailed, setIconFailed] = useState(false);
  useEffect(() => {
    setIconFailed(false);
  }, [legendIcon]);

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.96, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97, y: 6 }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      className="relative overflow-hidden rounded-[24px] border p-4 sm:p-5"
      style={{
        borderColor: isWin ? 'rgba(251, 191, 36, 0.55)' : 'var(--success)',
        background: isWin
          ? 'linear-gradient(135deg, rgba(251,191,36,0.14) 0%, var(--bg-card-subtle) 58%)'
          : 'linear-gradient(135deg, var(--success-soft) 0%, var(--bg-card-subtle) 58%)',
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        {/* Left: Legend Big Portrait + Outcome + Teammates */}
        <div className="flex min-w-0 items-center gap-3.5">
          <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl border shadow-sm" style={{ borderColor: isWin ? 'rgba(251,191,36,0.6)' : 'var(--border-strong)', backgroundColor: 'var(--bg-card)' }}>
            {legendIcon && !iconFailed && /^https:\/\//i.test(legendIcon) ? (
              <img
                src={legendIcon}
                alt={legendName}
                className="h-full w-full object-cover"
                onError={() => setIconFailed(true)}
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-lg font-bold" style={{ color: 'var(--accent-text)' }}>
                {legendName.slice(0, 1)}
              </div>
            )}
            <span
              className="absolute bottom-0 inset-x-0 truncate bg-black/65 px-1 py-0.5 text-center text-[10.5px] font-medium text-white"
            >
              {legendName}
            </span>
          </div>

          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: isWin ? 'rgba(251,191,36,0.22)' : 'var(--success-soft)',
                  color: isWin ? '#f59e0b' : 'var(--success)',
                }}
              >
                {isWin ? <Trophy className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                {isWin ? '冠军吃鸡 · 识别成功' : `第 ${record.rank || '?'} 名 · 识别成功`}
              </span>
              {record.mode && (
                <span
                  className="rounded-full border px-2 py-0.5 text-[10.5px] font-medium"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                >
                  {record.mode}
                </span>
              )}
              {record.stabilized && (
                <span
                  className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                >
                  稳帧优选
                </span>
              )}
              <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                {new Date(record.time).toLocaleTimeString('zh-CN', { hour12: false })}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
              <Users className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>队友：</span>
              {displayTeammates.length > 0 ? (
                displayTeammates.map((tm) => (
                  <span
                    key={tm}
                    className="rounded-full border px-2 py-0.5 text-[11px] font-medium"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-card)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {tm}
                  </span>
                ))
              ) : (
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  未识别到队友名（可在下方备注固定队友）
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Right: Rank crest + Tier + Actions */}
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-2 rounded-2xl border px-3 py-1.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}>
            <RankCrest
              rankName={rankName}
              rankImg={player?.rankImg ?? undefined}
              size={34}
            />
            <div className="leading-tight">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>当前段位</div>
              <div className="whitespace-nowrap text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                {tierLabelZh(rankName)} {rankDiv}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="收起本局识别卡片"
            className="cursor-pointer rounded-full p-1.5 hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Metrics grid: 伤害 / 击杀 / KDA / 加分数 */}
      <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-2xl border px-3.5 py-2.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}>
          <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>本局伤害</div>
          <div className="mt-0.5 font-mono text-xl font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
            {damage !== null ? damage.toLocaleString() : '—'}
          </div>
        </div>

        <div className="rounded-2xl border px-3.5 py-2.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}>
          <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>击杀 / 助攻 / 击倒</div>
          <div className="mt-0.5 font-mono text-xl font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
            {kills !== null ? kills : '—'}
            <span className="ml-1 text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
              {assists !== null && knocks !== null ? `/ ${assists} / ${knocks}` : ''}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border px-3.5 py-2.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}>
          <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>单局 KDA</div>
          <div className="mt-0.5 font-mono text-xl font-bold tabular-nums" style={{ color: 'var(--accent-text)' }}>
            {kdaText}
          </div>
        </div>

        <div className="rounded-2xl border px-3.5 py-2.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}>
          <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>排位加分 (RP)</div>
          <div className="mt-0.5 flex items-center gap-1 font-mono text-xl font-bold tabular-nums">
            {rpDelta !== null ? (
              <span
                className="inline-flex items-center gap-1"
                style={{ color: rpDelta >= 0 ? 'var(--success)' : 'var(--danger)' }}
              >
                {rpDelta >= 0 ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" />}
                {rpDelta >= 0 ? `+${rpDelta}` : rpDelta}
              </span>
            ) : (
              <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                待 ALS 同步
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
        <span>
          {matchedMatch
            ? `已自动匹配最近 RP 变动记录（${matchedMatch.rpAfter.toLocaleString()} RP）`
            : '提示：开启自动追分后，ALS 同步完本局 RP 会自动填入上方加分数。'}
        </span>
        <button
          type="button"
          onClick={onPreview}
          className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--accent-text)' }}
        >
          <Eye className="h-3.5 w-3.5" />
          核对结算截图
        </button>
      </div>
    </motion.div>
  );
}
