import type { getWikiRoleFlags } from '../data/algsEligibility';

type Props = { role: ReturnType<typeof getWikiRoleFlags> };

export function CompetitionBadges({ role }: Props) {
  const badge = 'inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[11px] font-bold tracking-wider';
  return (
    <>
      {(role.isPro || role.isFormer) && (
        <span
          className={badge}
          style={{ backgroundColor: role.isPro ? '#0066d6' : '#65656b', color: '#fff' }}
          aria-label={`PRO · ${role.label}`}
          title={role.description}
        >
          PRO
        </span>
      )}
      {role.isCC && (
        <span className={`${badge} border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-[var(--text-primary)]`}
          aria-label="CC · 挑战者巡回赛" title={role.description}>
          CC
        </span>
      )}
    </>
  );
}
