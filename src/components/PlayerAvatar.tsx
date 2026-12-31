import { useEffect, useMemo, useState } from 'react';
import { resolveRealAvatarCandidates } from '../lib/avatarResolver';

interface PlayerAvatarProps {
  name: string;
  decorative?: boolean;
  region?: string;
  avatarUrl?: string;
  aliases?: readonly string[];
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  rounded?: 'full' | 'md' | 'xl' | '2xl';
  className?: string;
}

const SIZE_CLASS: Record<NonNullable<PlayerAvatarProps['size']>, string> = {
  xs: 'h-5 w-5',
  sm: 'h-8 w-8',
  md: 'h-11 w-11',
  lg: 'h-16 w-16',
  xl: 'h-32 w-32',
};

const ICON_SIZE_CLASS: Record<NonNullable<PlayerAvatarProps['size']>, string> = {
  xs: 'h-3 w-3',
  sm: 'h-4 w-4',
  md: 'h-5 w-5',
  lg: 'h-7 w-7',
  xl: 'h-12 w-12',
};

const ROUNDED_CLASS: Record<NonNullable<PlayerAvatarProps['rounded']>, string> = {
  full: 'rounded-full',
  md: 'rounded-md',
  xl: 'rounded-xl',
  '2xl': 'rounded-2xl',
};

/** Authentic Apex Legends "A" crest mark used strictly when no real player portrait is available. */
export function ApexLogoMark({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M32 6L7 55.5h12.2L32 30.2l12.8 25.3H57L32 6Zm0 28.4-6.4 13.1h12.8L32 34.4Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function PlayerAvatar({
  name,
  decorative = false,
  avatarUrl,
  aliases,
  size = 'md',
  rounded = 'full',
  className = '',
}: PlayerAvatarProps) {
  const aliasKey = aliases?.join('|') ?? '';
  const candidates = useMemo(
    () => resolveRealAvatarCandidates(name, avatarUrl, aliases),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [name, avatarUrl, aliasKey],
  );
  const candidateKey = candidates.join('|');
  const [candidateIdx, setCandidateIdx] = useState(0);

  useEffect(() => {
    setCandidateIdx(0);
  }, [candidateKey]);

  const currentSrc = candidates[candidateIdx];
  const shape = `relative inline-flex shrink-0 items-center justify-center overflow-hidden select-none border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] ${SIZE_CLASS[size]} ${ROUNDED_CLASS[rounded]} ${className}`;

  if (currentSrc) {
    return (
      <span className={shape}>
        <img
          src={currentSrc}
          alt={decorative ? '' : name}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setCandidateIdx((i) => i + 1)}
          className="h-full w-full object-cover object-top"
        />
      </span>
    );
  }

  return (
    <span
      aria-hidden={decorative || undefined}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : name}
      title={name}
      className={`${shape} text-[var(--text-secondary)]`}
    >
      <ApexLogoMark className={ICON_SIZE_CLASS[size]} />
    </span>
  );
}
