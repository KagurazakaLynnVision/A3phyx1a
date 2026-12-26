import { Check, Loader2, X } from 'lucide-react';

export interface StepItem {
  id: string;
  label: string;
}

interface StepProgressProps {
  steps: StepItem[];
  activeIndex: number;
  failed?: boolean;
}

export function StepProgress({ steps, activeIndex, failed = false }: StepProgressProps) {
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1.5" aria-label="更新进度步骤">
      {steps.map((step, idx) => {
        const done = idx < activeIndex;
        const active = idx === activeIndex && !failed;
        const isErr = idx === activeIndex && failed;
        return (
          <li key={step.id} aria-current={active || isErr ? 'step' : undefined} className="inline-flex items-center gap-1.5">
            <span
              className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors"
              style={{
                borderColor: isErr
                  ? 'var(--warning)'
                  : done || active
                    ? 'var(--accent)'
                    : 'var(--border-subtle)',
                backgroundColor: isErr
                  ? 'var(--warning-soft)'
                  : done || active
                    ? 'var(--accent-soft)'
                    : 'transparent',
                color: isErr
                  ? 'var(--warning)'
                  : done || active
                    ? 'var(--accent-text)'
                    : 'var(--text-secondary)',
              }}
            >
              {done ? (
                <Check className="h-2.5 w-2.5 shrink-0" strokeWidth={2.5} />
              ) : isErr ? (
                <X className="h-3 w-3" aria-hidden="true" />
              ) : active ? (
                <Loader2 className="h-2.5 w-2.5 shrink-0 animate-spin" />
              ) : (
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: 'var(--text-muted)' }}
                />
              )}
              {step.label}{isErr && <span className="sr-only">失败</span>}
            </span>
            {idx < steps.length - 1 && (
              <span
                aria-hidden="true"
                className="h-px w-2.5 rounded-full"
                style={{
                  backgroundColor: done ? 'var(--accent)' : 'var(--border-subtle)',
                }}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
