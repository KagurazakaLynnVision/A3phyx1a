// Motion Primitives · MIT · Copyright (c) 2024 ibelick
// https://github.com/ibelick/motion-primitives/blob/main/components/core/animated-background.tsx
import { useLayoutEffect, useRef, type ComponentPropsWithoutRef } from 'react';
import { useMotionDisabled } from '../../hooks/useMotionDisabled';

type AnimatedBackgroundProps = ComponentPropsWithoutRef<'div'> & { value: string };

// The indicator lives inside the selected tab, so resizing and wrapping need no observer.
export function AnimatedBackground({ value, ...props }: AnimatedBackgroundProps) {
  const disabled = useMotionDisabled();
  const group = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const from = previous.current;
    const to = group.current?.querySelector<HTMLElement>('[aria-selected="true"]') ?? null;
    previous.current = to;
    const indicator = to?.querySelector<HTMLElement>('[data-indicator]');
    if (disabled || !indicator || !from?.isConnected || !to || from === to) return;
    const start = from.getBoundingClientRect();
    const end = to.getBoundingClientRect();
    if (!end.width || !start.width) return;
    const offset = `translate(${start.x - end.x}px, ${start.y - end.y}px) scaleX(${start.width / end.width})`;
    const animation = indicator.animate([{ transform: offset }, { transform: 'none' }], {
      duration: 180, easing: 'cubic-bezier(.22,1,.36,1)',
    });
    return () => animation.cancel();
  }, [disabled, value]);

  return <div {...props} ref={group} />;
}
