import { useEffect, useState } from 'react';
import { isBackgroundThrottled, subscribeThrottleState } from '../lib/gameModeRuntime';

export type ThemeMode = 'auto' | 'system' | 'light' | 'dark';

export type AccentTheme = 'vkg' | 'crimson' | 'mono' | 'amber' | 'emerald' | 'blue' | 'cobalt';

const ACCENT_KEY = 'apex-studio-accent-theme-v3';
const STORAGE_KEY = 'apex-studio-theme-mode';

function resolveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode;
  if (mode === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  const hour = new Date().getHours();
  return hour >= 7 && hour < 19 ? 'light' : 'dark';
}

export function useTheme() {
  const [mode, setModeState] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY) as ThemeMode | null;
      return saved && ['auto', 'system', 'light', 'dark'].includes(saved) ? saved : 'auto';
    } catch {
      return 'auto';
    }
  });

  const [accent, setAccent] = useState<AccentTheme>(() => {
    try {
      const saved = localStorage.getItem(ACCENT_KEY) as AccentTheme | null;
      return saved && ['vkg', 'crimson', 'mono', 'amber', 'emerald', 'blue', 'cobalt'].includes(saved) ? saved : 'blue';
    } catch {
      return 'blue';
    }
  });

  useEffect(() => {
    document.documentElement.dataset.accent = accent;
    try {
      localStorage.setItem(ACCENT_KEY, accent);
    } catch {
      /* ignore restricted storage */
    }
  }, [accent]);

  const [resolved, setResolved] = useState<'light' | 'dark'>(() => resolveTheme(mode));

  const setMode = (next: ThemeMode) => {
    setModeState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore restricted storage */
    }
  };

  useEffect(() => {
    const apply = () => {
      const next = resolveTheme(mode);
      setResolved(next);
      document.documentElement.classList.toggle('dark', next === 'dark');
    };
    apply();

    if (mode === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }

    if (mode === 'auto') {
      const timer = window.setInterval(() => {
        if (!isBackgroundThrottled()) apply();
      }, 60_000);
      const unsub = subscribeThrottleState((throttled) => {
        if (!throttled) apply();
      });
      return () => {
        window.clearInterval(timer);
        unsub();
      };
    }
  }, [mode]);

  const cycleQuick = () => {
    const next: ThemeMode = resolved === 'light' ? 'dark' : 'light';
    setMode(next);
  };

  return { mode, setMode, resolved, cycleQuick, accent, setAccent };
}
