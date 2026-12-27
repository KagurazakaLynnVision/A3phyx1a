import { Suspense, lazy, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { useMotionDisabled } from '../../hooks/useMotionDisabled';
import type { GlassMaterial, GlassOptics } from './glass-layer';
import { useGlassDisabled, type GlassSurface } from './glass-surface';

const LazyGlassLayer = lazy(() =>
  import('./glass-layer').then((m) => ({ default: m.GlassLayer })),
);

const BUTTON_OPTICS: GlassOptics = {
  bendMode: 'bezel',
  bendDepth: 0.34,
  refraction: 1.4,
  dispersion: 0.04,
  rimShine: 0.3,
  saturation: 1.06,
  light: 0.22,
  mirror: 0.14,
  borderAlpha: 0,
  outlineAlpha: 0,
  dark: { tintColor: '#161822', tint: 0.3 },
};

export interface GlassButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  material?: GlassMaterial;
  surface?: GlassSurface | 'clear';
  backdrop?: string;
  except?: string;
  swell?: boolean;
  pull?: boolean;
  pulse?: unknown;
  optics?: GlassOptics;
  blur?: number;
  tint?: number;
  children?: ReactNode;
}

/**
 * Clear or tinted WebGL2 refracting glass button built on bilalgursen/liquid-glass's GlassLayer.
 * Automatically degrades to the CSS `.liquid-glass-btn` look under `game-mode`, `css`/`off` glass
 * mode, or reduced transparency without loading WebGL.
 */
export function GlassButton({
  material = 'clear',
  surface = 'hybrid',
  backdrop = '.gemini-ambient',
  except = "aside, [data-glass-skip], [role='dialog']",
  swell = true,
  pull = true,
  pulse,
  optics = BUTTON_OPTICS,
  blur = 1.4,
  tint = 0.2,
  disabled = false,
  className = '',
  type = 'button',
  children,
  ...rest
}: GlassButtonProps) {
  const glassDisabled = useGlassDisabled();
  const motionDisabled = useMotionDisabled();
  const renderGlass = !glassDisabled && !disabled;

  return (
    <button
      type={type}
      disabled={disabled}
      data-glass-host={renderGlass ? '' : undefined}
      className={`liquid-glass-btn relative inline-flex cursor-pointer items-center justify-center gap-1.5 select-none disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
      {...rest}
    >
      {renderGlass && (
        <Suspense fallback={null}>
          <LazyGlassLayer
            material={material}
            surface={surface}
            backdrop={backdrop}
            except={except}
            live={false}
            swell={swell && !motionDisabled}
            pull={pull && !motionDisabled}
            pulse={pulse}
            blur={blur}
            tint={tint}
            optics={optics}
          />
        </Suspense>
      )}
      {children}
    </button>
  );
}

export default GlassButton;
