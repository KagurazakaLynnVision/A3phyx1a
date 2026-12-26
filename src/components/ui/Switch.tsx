import { motion } from 'framer-motion';
import { MOTION_SPRINGS } from '../../lib/motion';

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
}

export function Switch({ checked, onChange, disabled = false, label }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
      }`}
      style={{
        backgroundColor: checked ? 'var(--accent)' : 'var(--border-strong)',
      }}
    >
      <motion.span
        initial={false}
        animate={{ x: checked ? 20 : 0 }}
        whileTap={{ scaleX: 1.14, scaleY: 0.9 }}
        transition={MOTION_SPRINGS.switchFlip}
        className="block h-5 w-5 rounded-full shadow-sm will-change-transform"
        style={{ backgroundColor: checked ? 'var(--accent-fg)' : '#ffffff' }}
      />
    </button>
  );
}
