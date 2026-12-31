import { Suspense, lazy, useState } from 'react';
import { motion } from 'framer-motion';
import { useMotionDisabled } from '../../hooks/useMotionDisabled';
import { MOTION_SPRINGS } from '../../lib/motion';
import { CLEAR_CONTROL_OPTICS } from './clearOptics';
import type { GlassOptics } from './glass-layer';
import { useGlassDisabled } from './glass-surface';

const LazyGlassLayer = lazy(() =>
  import('./glass-layer').then((m) => ({ default: m.GlassLayer })),
);

const KNOB_OPTICS: GlassOptics = {
  ...CLEAR_CONTROL_OPTICS,
  bendDepth: 0.45,
};

export interface GlassSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
  /** Keep WebGL2 refraction active only during interaction (default) to avoid idle canvas sprawl on lists. */
  alwaysGlass?: boolean;
}

/**
 * On/off switch whose knob swells into clear refracting glass as it crosses the track.
 * Falls back cleanly to a high-contrast solid knob in `game-mode`, `css`/`off` mode, or reduced motion.
 */
export function GlassSwitch({
  checked,
  onChange,
  disabled = false,
  label,
  alwaysGlass = false,
}: GlassSwitchProps) {
  const glassDisabled = useGlassDisabled();
  const motionDisabled = useMotionDisabled();
  const [engaged, setEngaged] = useState(false);
  const showGlass = !glassDisabled && !motionDisabled && !disabled && (alwaysGlass || engaged);

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onPointerEnter={() => setEngaged(true)}
      onPointerLeave={() => setEngaged(false)}
      onFocus={() => setEngaged(true)}
      onBlur={() => setEngaged(false)}
      onClick={() => onChange(!checked)}
      className={`glass-switch relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
      }`}
      style={{
        backgroundColor: checked ? 'var(--accent)' : 'var(--border-strong)',
      }}
    >
      <motion.span
        data-glass-host={showGlass ? '' : undefined}
        initial={false}
        animate={{ x: checked ? 20 : 0 }}
        whileTap={motionDisabled ? undefined : { scaleX: 1.18, scaleY: 0.92 }}
        transition={motionDisabled ? { duration: 0 } : MOTION_SPRINGS.switchFlip}
        className="relative block h-5 w-5 rounded-full shadow-sm will-change-transform"
        style={{ backgroundColor: checked ? 'var(--accent-fg)' : '#ffffff' }}
      >
        {showGlass && (
          <Suspense fallback={null}>
            <LazyGlassLayer
              material="clear"
              surface="liquid"
              live={false}
              swell={false}
              pull={false}
              blur={0}
              tint={0}
              optics={KNOB_OPTICS}
            />
          </Suspense>
        )}
      </motion.span>
    </button>
  );
}

export default GlassSwitch;
