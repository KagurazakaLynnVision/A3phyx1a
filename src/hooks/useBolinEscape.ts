import { getBolinSessionState, stopBolinEngine } from '../lib/bolinSession';
import { topModal } from './useModalEscape';

export function bindBolinEscape(modalOpen: boolean) {
  const onEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.repeat || event.isComposing || event.defaultPrevented) return;
    const { active, busy, restorePending, restoreStalled } = getBolinSessionState();
    if (restoreStalled || (!restorePending && !active && (!busy || busy === 'stopping'))) return;
    // Decide before a dialog's own listener can close it on this same keydown.
    if (modalOpen || topModal()) return;
    void stopBolinEngine();
  };
  const options = { capture: true };
  window.addEventListener('keydown', onEscape, options);
  return () => window.removeEventListener('keydown', onEscape, options);
}
