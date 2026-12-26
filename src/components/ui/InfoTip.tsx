import type { ReactNode } from 'react';
import type { Placement } from '@floating-ui/react';
import { Info } from 'lucide-react';
import { GlassTooltip } from './GlassTooltip';

interface InfoTipProps {
  content: ReactNode;
  label?: string;
  placement?: Placement;
  className?: string;
}

/**
 * Compact "(i)" info button that reveals extended details on hover/focus.
 * Keeps dense utility pages clean without removing important explanations.
 */
export function InfoTip({
  content,
  label = '查看详细说明',
  placement = 'top',
  className = '',
}: InfoTipProps) {
  return (
    <GlassTooltip
      content={<div className="whitespace-pre-line leading-relaxed">{content}</div>}
      placement={placement}
      delay={120}
    >
      <button
        type="button"
        aria-label={label}
        className={`inline-flex h-5 w-5 shrink-0 cursor-help items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:text-[var(--text-primary)] ${className}`}
      >
        <Info className="h-3.5 w-3.5" strokeWidth={2} />
      </button>
    </GlassTooltip>
  );
}
