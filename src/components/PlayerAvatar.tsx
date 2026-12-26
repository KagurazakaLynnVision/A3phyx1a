import { useEffect, useState } from 'react';
import Avatar from 'boring-avatars';

interface PlayerAvatarProps {
  name: string;
  region?: string;
  avatarUrl?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  rounded?: 'full' | 'md' | 'xl' | '2xl';
  className?: string;
}

const sizes = {
  xs: 'h-5 w-5 text-[10.5px]',
  sm: 'h-8 w-8 text-xs',
  md: 'h-11 w-11 text-base',
  lg: 'h-16 w-16 text-xl',
  xl: 'h-32 w-32 text-4xl',
};
const corners = { full: 'rounded-full', md: 'rounded-md', xl: 'rounded-xl', '2xl': 'rounded-2xl' };

const PALETTES: Record<string, string[]> = {
  CN: ['#881337', '#be123c', '#3f3f46', '#18181b', '#e4e4e7'],
  'APAC-S': ['#134e4a', '#0f766e', '#334155', '#18181b', '#cbd5e1'],
  'APAC-N': ['#1e293b', '#475569', '#334155', '#0f172a', '#e2e8f0'],
  EMEA: ['#27272a', '#52525b', '#3f3f46', '#18181b', '#d4d4d8'],
  NA: ['#0c4a6e', '#0369a1', '#334155', '#0f172a', '#cbd5e1'],
  DEFAULT: ['#27272a', '#3f3f46', '#52525b', '#18181b', '#d4d4d8'],
};

function monogram(name: string) {
  const handle = name.split('·')[0].trim();
  const han = handle.match(/^\p{Script=Han}+/u)?.[0];
  if (han) return Array.from(han).length === 2 ? han : Array.from(han)[0];

  const words = handle.replace(/([a-z])([A-Z])/g, '$1 $2').match(/[\p{L}\p{N}]+/gu) ?? [];
  const letters = words.length > 1 ? words.map((word) => Array.from(word)[0]).join('') : words[0];
  return Array.from((letters || '?').toUpperCase()).slice(0, 2).join('');
}

export function PlayerAvatar({
  name, region = '', avatarUrl, size = 'md', rounded = 'full', className = '',
}: PlayerAvatarProps) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [avatarUrl]);

  const palette = PALETTES[region] ?? PALETTES.DEFAULT;
  const resolvedSrc =
    avatarUrl && !/^https?:\/\//i.test(avatarUrl) && !avatarUrl.startsWith('data:')
      ? `${import.meta.env.BASE_URL}${avatarUrl.replace(/^\//, '')}`
      : avatarUrl;
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden font-semibold text-white ring-1 ring-inset ring-white/10 ${sizes[size]} ${corners[rounded]} ${className}`}
    >
      {resolvedSrc && !failed ? (
        <img
          src={resolvedSrc}
          alt={name}
          referrerPolicy="no-referrer"
          loading="lazy"
          className="h-full w-full object-cover object-top"
          onError={() => setFailed(true)}
        />
      ) : (
        <>
          <span aria-hidden="true" className="absolute inset-0">
            <Avatar name={name || 'player'} variant="marble" colors={palette} size="100%" square />
          </span>
          <span aria-hidden="true" className="absolute inset-0 bg-black/28" />
          <span aria-hidden="true" className="relative z-10 drop-shadow-sm">{monogram(name)}</span>
        </>
      )}
    </span>
  );
}
