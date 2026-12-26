import { motion } from 'framer-motion';
import { Check, Loader2 } from 'lucide-react';
import { MOTION_SPRINGS } from '../../lib/motion';

export interface StepItem {
  id: string;
  label: string;
}

interface StepProgressProps {
  steps: StepItem[];
  activeIndex: number;
  failed?: boolean;
}

/**
 * Compact compositor-only workflow stepper inspired by affectui status traces.
 * Uses transform/opacity only so it stays smooth even while downloads run.
 */
export function StepProgress({ steps, activeIndex, failed = false }: StepProgressProps) {
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1.5" aria-label="更新进度步骤">
      {steps.map((step, idx) => {
        const done = idx < activeIndex;
        const active = idx === activeIndex && !failed;
        const isErr = idx === activeIndex && failed;
        return (
          <li key={step.id} className="inline-flex items-center gap-1.5">
            <motion.span
              initial={false}
              animate={{ scale: active ? 1.04 : 1, opacity: done || active || isErr ? 1 : 0.52 }}
              transition={MOTION_SPRINGS.pinch}
              className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium"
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
                    : 'var(--text-muted)',
              }}
            >
              {done ? (
                <Check className="h-2.5 w-2.5 shrink-0" strokeWidth={2.5} />
              ) : active ? (
                <Loader2 className="h-2.5 w-2.5 shrink-0 animate-spin" />
              ) : (
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: isErr ? 'var(--warning)' : 'var(--text-muted)' }}
                />
              )}
              {step.label}
            </motion.span>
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
