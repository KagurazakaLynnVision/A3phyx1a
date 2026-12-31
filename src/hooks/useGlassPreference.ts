import { useSyncExternalStore } from 'react';

export type GlassMode = 'auto' | 'css' | 'off';

export const GLASS_MODE_STORAGE_KEY = 'apex-glass-mode';
const GLASS_MODE_CHANGE_EVENT = 'apex-glass-mode-change';

export interface ResolveGlassModeInput {
  stored: string | null | undefined;
  isGameMode: boolean;
  reducedTransparency: boolean;
  isDesktop: boolean;
}

export function resolveGlassMode({
  stored,
  isGameMode,
  reducedTransparency,
  isDesktop,
}: ResolveGlassModeInput): GlassMode {
  if (isGameMode || reducedTransparency) return 'off';
  if (stored === 'off' || stored === 'css') return stored;
  return isDesktop ? 'auto' : 'css';
}

const desktop = typeof window !== 'undefined'
  ? window.matchMedia('(min-width: 768px) and (hover: hover) and (pointer: fine)')
  : null;
const reduced = typeof window !== 'undefined'
  ? window.matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)')
  : null;

function subscribe(notify: () => void) {
  if (typeof window === 'undefined') return () => {};
  desktop?.addEventListener('change', notify);
  reduced?.addEventListener('change', notify);
  window.addEventListener('storage', notify);
  window.addEventListener(GLASS_MODE_CHANGE_EVENT, notify);
  return () => {
    desktop?.removeEventListener('change', notify);
    reduced?.removeEventListener('change', notify);
    window.removeEventListener('storage', notify);
    window.removeEventListener(GLASS_MODE_CHANGE_EVENT, notify);
  };
}

// A blocked storage write must not prevent the user from turning effects off.
let sessionMode: GlassMode | undefined;

export function readStoredGlassMode(): GlassMode {
  if (sessionMode) return sessionMode;
  try {
    const mode = localStorage.getItem(GLASS_MODE_STORAGE_KEY);
    if (mode === 'off' || mode === 'css' || mode === 'auto') return mode;
  } catch { return 'off'; }
  return 'auto';
}

export function setGlassModePreference(mode: GlassMode): void {
  try {
    if (mode === 'auto') {
      localStorage.removeItem(GLASS_MODE_STORAGE_KEY);
    } else {
      localStorage.setItem(GLASS_MODE_STORAGE_KEY, mode);
    }
    sessionMode = undefined;
  } catch { sessionMode = mode; }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(GLASS_MODE_CHANGE_EVENT, { detail: mode }));
  }
}

function effectivePreference(): GlassMode {
  return resolveGlassMode({
    stored: readStoredGlassMode(),
    isGameMode: false,
    reducedTransparency: Boolean(reduced?.matches),
    isDesktop: Boolean(desktop?.matches),
  });
}

export function useStoredGlassMode(): GlassMode {
  return useSyncExternalStore<GlassMode>(subscribe, readStoredGlassMode, () => 'auto');
}

export function useGlassPreference(isGameMode: boolean): GlassMode {
  const mode = useSyncExternalStore<GlassMode>(subscribe, effectivePreference, () => 'css');
  return isGameMode ? 'off' : mode;
}
