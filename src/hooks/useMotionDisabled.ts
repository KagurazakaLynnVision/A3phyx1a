import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
let observer: MutationObserver | undefined;
const reduced = typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

function notify() {
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  if (!observer) {
    observer = new MutationObserver(notify);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    reduced?.addEventListener('change', notify);
  }
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
    if (!listeners.size) {
      observer?.disconnect();
      observer = undefined;
      reduced?.removeEventListener('change', notify);
    }
  };
}

function disabled() {
  return !!reduced?.matches || document.documentElement.classList.contains('game-mode');
}

export function useMotionDisabled() {
  return useSyncExternalStore(subscribe, disabled, () => true);
}
