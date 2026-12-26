import { useEffect, useState } from 'react';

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
const accents: Record<string, string> = {
  CN: 'from-rose-700 to-rose-950',
  'APAC-S': 'from-teal-600 to-teal-950',
  'APAC-N': 'from-slate-600 to-slate-900',
  EMEA: 'from-zinc-600 to-zinc-900',
  NA: 'from-sky-700 to-slate-900',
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

  const accent = accents[region] ?? 'from-slate-600 to-slate-900';
  const resolvedSrc =
    avatarUrl && !/^https?:\/\//i.test(avatarUrl) && !avatarUrl.startsWith('data:')
      ? `${import.meta.env.BASE_URL}${avatarUrl.replace(/^\//, '')}`
      : avatarUrl;
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden bg-gradient-to-br font-semibold text-white ring-1 ring-inset ring-white/10 ${accent} ${sizes[size]} ${corners[rounded]} ${className}`}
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
        <span aria-hidden="true">{monogram(name)}</span>
      )}
    </span>
  );
}
