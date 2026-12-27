import type { ReactNode } from 'react';
import { staggerDelay } from './timing';
import { useEntryMotion } from './useEntryMotion';

type StaggerInProps = { index: number; children: ReactNode };

export function StaggerIn({ index, children }: StaggerInProps) {
  const enter = useEntryMotion();
  return (
    <div className={enter ? 'fx-enter grid' : 'grid'} style={{ animationDelay: `${staggerDelay(index, !enter)}ms` }}>
      {children}
    </div>
  );
}
