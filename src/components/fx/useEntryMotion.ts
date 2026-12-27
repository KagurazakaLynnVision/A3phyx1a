import { useEffect, useState } from 'react';
import { useMotionDisabled } from '../../hooks/useMotionDisabled';

// Once cancelled, an entry must not replay when the player leaves game mode.
export function useEntryMotion() {
  const disabled = useMotionDisabled();
  const [cancelled, setCancelled] = useState(disabled);
  useEffect(() => {
    if (disabled) setCancelled(true);
  }, [disabled]);
  return !disabled && !cancelled;
}
