import { AnimatePresence, motion } from 'framer-motion';

interface SlidingNumberProps {
  value: string | number;
  className?: string;
}

export function SlidingNumber({ value, className = '' }: SlidingNumberProps) {
  const chars = String(value).split('');
  return (
    <span className={`inline-flex items-baseline tabular-nums overflow-hidden ${className}`}>
      {chars.map((ch, idx) => {
        const isDigit = /[0-9]/.test(ch);
        if (!isDigit) {
          return (
            <span key={`sep-${idx}`} className="inline-block">
              {ch}
            </span>
          );
        }
        return (
          <span key={`pos-${idx}`} className="relative inline-block h-[1.15em] w-[0.64em] overflow-hidden align-middle">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={`${idx}-${ch}`}
                initial={{ y: '65%', opacity: 0 }}
                animate={{ y: '0%', opacity: 1 }}
                exit={{ y: '-65%', opacity: 0 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0 flex items-center justify-center"
              >
                {ch}
              </motion.span>
            </AnimatePresence>
          </span>
        );
      })}
    </span>
  );
}

export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h, m, sec].map((n) => String(n).padStart(2, '0')).join(':');
}
