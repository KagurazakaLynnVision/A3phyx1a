import { type ComponentPropsWithoutRef, type PointerEvent } from 'react';
import { useMotionDisabled } from '../../hooks/useMotionDisabled';
import { Spotlight } from './Spotlight';

type HoverGlowCardProps = Omit<ComponentPropsWithoutRef<'button'>, 'onPointerMove'>;

const hover = typeof window !== 'undefined' ? window.matchMedia('(hover: hover)') : null;

function track(event: PointerEvent<HTMLButtonElement>) {
  if (event.pointerType === 'touch' || !hover?.matches) return;
  const card = event.currentTarget;
  const bounds = card.getBoundingClientRect();
  card.style.setProperty('--spot-x', `${event.clientX - bounds.left}px`);
  card.style.setProperty('--spot-y', `${event.clientY - bounds.top}px`);
}

export function HoverGlowCard({ children, className, ...props }: HoverGlowCardProps) {
  const disabled = useMotionDisabled();
  return (
    <button type="button" {...props} className={`fx-card ${className ?? ''}`} onPointerMove={disabled ? undefined : track}>
      {!disabled && <><Spotlight /><Spotlight edge /></>}
      {children}
    </button>
  );
}
