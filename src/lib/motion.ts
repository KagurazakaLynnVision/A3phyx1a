/**
 * Quantified Apple Liquid Glass spring & geometry tokens.
 *
 * Parameterized with angular frequency ω (rad/s) and damping ratio ζ
 * (for unit mass: stiffness = ω², damping = 2·ζ·ω) instead of ad-hoc
 * stiffness numbers so every control keeps one consistent physical feel.
 *
 * Note: Framer Motion's `<MotionConfig reducedMotion="user">` and the
 * global `html.game-mode` stylesheet degrade non-essential motion during play.
 */
export const MOTION_SPRINGS = {
  /** Tactile button press: ω = 16 rad/s, ζ = 0.60 */
  press: { type: 'spring' as const, stiffness: 256, damping: 19.2, mass: 1 },
  /** Dual-axis asynchronous liquid hover — X settles faster than Y so motion feels fluid rather than stiff rubber. */
  liquidHoverX: { type: 'spring' as const, stiffness: 289, damping: 14.3, mass: 1 }, // ω = 17, ζ = 0.42
  liquidHoverY: { type: 'spring' as const, stiffness: 144, damping: 8.2, mass: 1 },  // ω = 12, ζ = 0.34
  /** Segmented control / dock lens / sidebar active pill: ω = 21 rad/s, ζ = 0.76 */
  slide: { type: 'spring' as const, stiffness: 441, damping: 32, mass: 1 },
  /** Toggle switch flip: ω = 25 rad/s, ζ = 0.72 */
  switchFlip: { type: 'spring' as const, stiffness: 625, damping: 36, mass: 1 },
  /** Search clear-button pinch-in/out: ω = 22 rad/s, ζ = 0.68 */
  pinch: { type: 'spring' as const, stiffness: 484, damping: 30, mass: 1 },
} as const;

/** Canonical Apple-style control height tiers (px). */
export const CONTROL_HEIGHTS = {
  sm: 32,
  md: 40,
  lg: 48,
} as const;

/** Minimum spacing between adjacent glass pills/buttons (px) to avoid visual bridging. */
export const GLASS_MIN_GAP_PX = 8;
