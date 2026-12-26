import { useEffect, useId, useState } from 'react';
import { extractSeasonNumber, formatRankDiv, normalizeTierKey, tierLabelZh, type SeasonRankRecord, type TierKey } from '../lib/rankProfile';

const TIER_PALETTES: Record<
  TierKey,
  { primary: string; secondary: string; glow: string; border: string; labelColor: string }
> = {
  predator: {
    primary: '#dc2626',
    secondary: '#fbbf24',
    glow: 'rgba(220, 38, 38, 0.28)',
    border: 'rgba(239, 68, 68, 0.55)',
    labelColor: '#f87171',
  },
  master: {
    primary: '#9333ea',
    secondary: '#f0abfc',
    glow: 'rgba(147, 51, 234, 0.28)',
    border: 'rgba(192, 132, 252, 0.55)',
    labelColor: '#c084fc',
  },
  diamond: {
    primary: '#0284c7',
    secondary: '#7dd3fc',
    glow: 'rgba(14, 165, 233, 0.26)',
    border: 'rgba(56, 189, 248, 0.52)',
    labelColor: '#38bdf8',
  },
  platinum: {
    primary: '#0d9488',
    secondary: '#99f6e4',
    glow: 'rgba(20, 184, 166, 0.22)',
    border: 'rgba(45, 212, 191, 0.45)',
    labelColor: '#2dd4bf',
  },
  gold: {
    primary: '#d97706',
    secondary: '#fde68a',
    glow: 'rgba(245, 158, 11, 0.22)',
    border: 'rgba(251, 191, 36, 0.45)',
    labelColor: '#fbbf24',
  },
  silver: {
    primary: '#64748b',
    secondary: '#e2e8f0',
    glow: 'rgba(148, 163, 184, 0.18)',
    border: 'rgba(148, 163, 184, 0.4)',
    labelColor: '#cbd5e1',
  },
  bronze: {
    primary: '#9a5b32',
    secondary: '#f1c29b',
    glow: 'rgba(180, 83, 9, 0.18)',
    border: 'rgba(217, 119, 6, 0.38)',
    labelColor: '#d97706',
  },
  rookie: {
    primary: '#52525b',
    secondary: '#a1a1aa',
    glow: 'rgba(113, 113, 122, 0.16)',
    border: 'rgba(113, 113, 122, 0.35)',
    labelColor: '#a1a1aa',
  },
  unranked: {
    primary: '#52525b',
    secondary: '#71717a',
    glow: 'transparent',
    border: 'var(--border-subtle)',
    labelColor: 'var(--text-muted)',
  },
};

function TierSvgCrest({
  tier,
  size,
  seasonNum = 0,
}: {
  tier: TierKey;
  size: number;
  seasonNum?: number;
}) {
  const pal = TIER_PALETTES[tier];
  const uid = useId();
  // Unique per SVG instance so current badge + season badges never collide on gradient IDs.
  const gradId = `crest-${uid.replace(/[^a-zA-Z0-9_-]/g, '')}-${tier}-${seasonNum}`;
  const hasTopCrown = tier === 'master' || tier === 'predator';
  const hasWings = tier === 'diamond' || tier === 'platinum';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className="shrink-0 drop-shadow-sm"
    >
      <defs>
        <linearGradient id={gradId} x1="12" y1="6" x2="52" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={pal.secondary} />
          <stop offset="55%" stopColor={pal.primary} />
          <stop offset="100%" stopColor="#18181b" stopOpacity="0.92" />
        </linearGradient>
      </defs>

      {/* Outer silhouette uniquely tailored to each rank tier */}
      {tier === 'predator' ? (
        <>
          <path d="M10 14L22 22L32 6L42 22L54 14L49 41L32 58L15 41L10 14Z" fill={`url(#${gradId})`} stroke={pal.secondary} strokeWidth="2.2" />
          <path d="M22 28L32 45L42 28L32 34L22 28Z" fill="#09090b" fillOpacity="0.55" />
          <path d="M26 30L32 39L38 30" stroke={pal.secondary} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="32" cy="18" r="3" fill="#fef08a" />
        </>
      ) : tier === 'master' ? (
        <>
          <path d="M32 6L52 20L48 44L32 58L16 44L12 20L32 6Z" fill={`url(#${gradId})`} stroke={pal.secondary} strokeWidth="2.2" />
          <path d="M20 22L26 14L32 21L38 14L44 22L40 34H24L20 22Z" fill="#fff" fillOpacity="0.22" stroke={pal.secondary} strokeWidth="1.5" />
          <path d="M32 28L38 36L32 46L26 36L32 28Z" fill="#fdf4ff" />
        </>
      ) : tier === 'diamond' ? (
        <>
          <path d="M32 7L53 24L32 57L11 24L32 7Z" fill={`url(#${gradId})`} stroke={pal.secondary} strokeWidth="2.2" />
          <path d="M32 14L45 24L32 48L19 24L32 14Z" fill="#e0f2fe" fillOpacity="0.28" />
          <path d="M11 24H53" stroke="#e0f2fe" strokeOpacity="0.55" strokeWidth="1.4" />
          <path d="M32 7V57" stroke="#e0f2fe" strokeOpacity="0.45" strokeWidth="1.2" />
        </>
      ) : tier === 'platinum' ? (
        <>
          <path d="M7 18L20 22L32 9L44 22L57 18L49 41L32 56L15 41L7 18Z" fill={`url(#${gradId})`} stroke={pal.secondary} strokeWidth="2" />
          <path d="M22 29L32 40L42 29" stroke="#f0fdfa" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M25 22L32 30L39 22" stroke="#ccfbf1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : tier === 'gold' ? (
        <>
          <path d="M32 8L51 19V41L32 56L13 41V19L32 8Z" fill={`url(#${gradId})`} stroke={pal.secondary} strokeWidth="2" />
          <path d="M23 30L32 39L41 30" stroke="#fef3c7" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <>
          <path d="M32 10L49 20V38L32 54L15 38V20L32 10Z" fill={`url(#${gradId})`} stroke={pal.secondary} strokeWidth="1.8" />
          <path d="M24 30L32 38L40 30" stroke="#ffffff" strokeOpacity="0.8" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}

      {/* Subtle seasonal dot-ring ornament so S31 vs S30 badges differentiate visually even on the same tier */}
      {(hasTopCrown || hasWings) && seasonNum > 0 && (
        <circle
          cx="32"
          cy="52"
          r="2"
          fill={seasonNum % 2 === 0 ? '#fde047' : '#ffffff'}
          fillOpacity="0.85"
        />
      )}
    </svg>
  );
}

export function RankCrest({
  rankName,
  rankImg,
  seasonLabel,
  size = 44,
}: {
  rankName: string;
  rankImg?: string;
  seasonLabel?: string;
  size?: number;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => {
    setImgFailed(false);
  }, [rankImg]);
  const tier = normalizeTierKey(rankName);
  const seasonNum = seasonLabel ? extractSeasonNumber(seasonLabel) : 0;

  if (rankImg && !imgFailed && /^https:\/\//i.test(rankImg)) {
    return (
      <img
        src={rankImg}
        alt={tierLabelZh(rankName)}
        width={size}
        height={size}
        onError={() => setImgFailed(true)}
        className="shrink-0 object-contain drop-shadow-sm"
        style={{ width: size, height: size }}
      />
    );
  }
  return <TierSvgCrest tier={tier} size={size} seasonNum={seasonNum} />;
}

export function SeasonRankChip({ record }: { record: SeasonRankRecord }) {
  const tier = normalizeTierKey(record.rankName);
  const pal = TIER_PALETTES[tier];
  const div = formatRankDiv(record.rankName, record.rankDiv);

  return (
    <div
      className="flex items-center gap-2 rounded-2xl border px-2.5 py-1.5"
      style={{
        borderColor: pal.border,
        backgroundColor: 'var(--bg-card-subtle)',
        boxShadow: `0 0 0 0 transparent, inset 0 1px 0 rgba(255,255,255,0.08)`,
      }}
      title={record.updatedAt ? `${record.seasonLabel} 最高记录 · ${record.updatedAt}` : `${record.seasonLabel} 历史徽章`}
    >
      <RankCrest rankName={record.rankName} rankImg={record.rankImg} seasonLabel={record.seasonLabel} size={30} />
      <div className="min-w-0 leading-tight">
        <div className="font-mono text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
          {record.seasonLabel}
        </div>
        <div className="whitespace-nowrap text-[11.5px] font-semibold" style={{ color: pal.labelColor }}>
          {tierLabelZh(record.rankName)} {div}
          {record.ladderPos && record.ladderPos > 0 ? ` #${record.ladderPos}` : ''}
        </div>
        {record.rp > 0 && (
          <div className="font-mono text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
            {record.rp.toLocaleString()} RP
          </div>
        )}
      </div>
    </div>
  );
}
