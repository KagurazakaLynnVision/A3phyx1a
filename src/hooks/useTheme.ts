import { useEffect, useState } from 'react';

export type ThemeMode = 'auto' | 'system' | 'light' | 'dark';

export type AccentTheme = 'vkg' | 'crimson' | 'mono' | 'amber' | 'emerald' | 'blue';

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
    const saved = localStorage.getItem(STORAGE_KEY) as ThemeMode | null;
    return saved && ['auto', 'system', 'light', 'dark'].includes(saved) ? saved : 'auto';
  });

  const [accent, setAccent] = useState<AccentTheme>(() => {
    const saved = localStorage.getItem(ACCENT_KEY) as AccentTheme | null;
    return saved && ['vkg', 'crimson', 'mono', 'amber', 'emerald', 'blue'].includes(saved) ? saved : 'mono';
  });

  useEffect(() => {
    document.documentElement.dataset.accent = accent;
    localStorage.setItem(ACCENT_KEY, accent);
  }, [accent]);

  const [resolved, setResolved] = useState<'light' | 'dark'>(() => resolveTheme(mode));

  const setMode = (next: ThemeMode) => {
    setModeState(next);
    localStorage.setItem(STORAGE_KEY, next);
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
      const timer = window.setInterval(apply, 60_000);
      return () => window.clearInterval(timer);
    }
  }, [mode]);

  const cycleQuick = () => {
    const next: ThemeMode = resolved === 'light' ? 'dark' : 'light';
    setMode(next);
  };

  return { mode, setMode, resolved, cycleQuick, accent, setAccent };
}
