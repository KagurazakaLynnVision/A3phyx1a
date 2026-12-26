import { normalizeRegion } from '../data/regionCompliance';

interface RegionBadgeProps {
  raw?: string;
  compact?: boolean;
  className?: string;
}

export function RegionBadge({ raw, compact, className = '' }: RegionBadgeProps) {
  const info = normalizeRegion(raw);
  return (
    <span className={`inline-flex items-center gap-1.5 align-middle ${className}`}>
      {info.flagKind === 'chinese-taipei-olympic' ? (
        <svg width="24" height="16" viewBox="0 0 24 16" className="shrink-0" role="img" aria-label="Chinese Taipei Olympic flag">
          <rect x=".5" y=".5" width="23" height="15" rx="1" fill="white" stroke="#D8DCE0" />
          <g transform="translate(12 8)" fill="none" strokeLinejoin="round">
            <path stroke="#D92D20" strokeWidth="1.3" d="M-3-3.6C-3-7.4 3-7.4 3-3.6C6.8-4 8 1 4.4 2C6.1 5.5 1.9 7.6 0 5C-1.9 7.6-6.1 5.5-4.4 2C-8 1-6.8-4-3-3.6Z" />
            <path stroke="#1D4ED8" strokeWidth=".6" d="M-3-3.6C-3-7.4 3-7.4 3-3.6C6.8-4 8 1 4.4 2C6.1 5.5 1.9 7.6 0 5C-1.9 7.6-6.1 5.5-4.4 2C-8 1-6.8-4-3-3.6Z" />
            <g strokeWidth=".45">
              <circle cx="-2.6" r="1.15" stroke="#1D4ED8" />
              <circle r="1.15" stroke="#111827" />
              <circle cx="2.6" r="1.15" stroke="#D92D20" />
              <circle cx="-1.3" cy="1.2" r="1.15" stroke="#EAB308" />
              <circle cx="1.3" cy="1.2" r="1.15" stroke="#16A34A" />
            </g>
          </g>
        </svg>
      ) : info.flagKind === 'svg' && info.iso2 ? (
        <img
          src={`${import.meta.env.BASE_URL}flags/${info.iso2}.svg`}
          alt={info.labelEn || info.displayLabel}
          width="24"
          height="16"
          loading="lazy"
          decoding="async"
          className="h-4 w-6 shrink-0 rounded-[2px] border border-black/10 object-cover dark:border-white/15"
        />
      ) : info.emoji && <span aria-hidden="true">{info.emoji}</span>}
      <span>{compact && info.labelCn ? info.labelCn : info.displayLabel}</span>
    </span>
  );
}
