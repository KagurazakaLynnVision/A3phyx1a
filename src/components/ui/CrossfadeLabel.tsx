import { AnimatePresence, motion } from 'framer-motion';
import { useMotionDisabled } from '../../hooks/useMotionDisabled';

interface CrossfadeLabelProps {
  value: string;
  className?: string;
}

/**
 * Layered opacity crossfade for button/status text transitions (never hard-swaps).
 * Falls back to instant text when `html.game-mode` or `prefers-reduced-motion` is active.
 */
export function CrossfadeLabel({ value, className = '' }: CrossfadeLabelProps) {
  const motionDisabled = useMotionDisabled();

  if (motionDisabled) {
    return <span className={className}>{value}</span>;
  }

  return (
    <span className={`relative inline-grid place-items-center overflow-hidden ${className}`}>
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={value}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          className="col-start-1 row-start-1 whitespace-nowrap"
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
