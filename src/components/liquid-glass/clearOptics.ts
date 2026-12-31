import type { GlassOptics } from './glass-layer';

/**
 * Shared Clear 2.0 WebGL2 optics presets for G2-B interactive components.
 * Zero center white veil (blur=0, tint=0, reflection=0, inner=0) with symmetric
 * bezel refraction, controlled chromatic dispersion, and crisp rim highlight.
 */
export const CLEAR_TOOLBAR_OPTICS: GlassOptics = {
  bendMode: 'bezel',
  bendDepth: 0.2,
  refraction: 1.55,
  dispersion: 0.4,
  zoom: 1,
  rimShine: 0.36,
  saturation: 1,
  light: 0.2,
  reflection: 0,
  inner: 0,
  caustic: 0.14,
  fresnel: 1.35,
  mirror: 0.16,
  borderAlpha: 0,
  outlineAlpha: 0,
  shadow: 0.45,
  dark: { tintColor: '#0c101a', tint: 0 },
};

export const CLEAR_CONTROL_OPTICS: GlassOptics = {
  bendMode: 'bezel',
  bendDepth: 0.36,
  refraction: 1.55,
  dispersion: 0.38,
  zoom: 1.06,
  rimShine: 0.38,
  saturation: 1,
  light: 0.22,
  reflection: 0,
  inner: 0,
  caustic: 0.14,
  fresnel: 1.35,
  mirror: 0.16,
  borderAlpha: 0,
  outlineAlpha: 0,
  shadow: 0.4,
  dark: { tintColor: '#0c101a', tint: 0 },
};

export const CLEAR_MENU_OPTICS: GlassOptics = {
  bendMode: 'bezel',
  bendDepth: 0.16,
  refraction: 1.5,
  dispersion: 0.36,
  zoom: 1,
  rimShine: 0.36,
  saturation: 1,
  light: 0.18,
  reflection: 0,
  inner: 0,
  caustic: 0.12,
  fresnel: 1.3,
  mirror: 0.15,
  borderAlpha: 0,
  outlineAlpha: 0,
  shadow: 0.6,
  dark: { tintColor: '#0c101a', tint: 0 },
};
