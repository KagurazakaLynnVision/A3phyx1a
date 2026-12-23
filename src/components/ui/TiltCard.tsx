import { useEffect, useRef, type ReactNode, type MouseEvent } from 'react';

interface TiltCardProps {
  children: ReactNode;
  className?: string;
  intensity?: number;
}

export function TiltCard({ children, className = '', intensity = 5 }: TiltCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const light = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const pointer = useRef({x:0, y:0});
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  function handleMove(e: MouseEvent<HTMLDivElement>) {
    if (document.documentElement.classList.contains('game-mode') ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    pointer.current.x = e.clientX;
    pointer.current.y = e.clientY;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const el = ref.current;
      if (!el || !light.current) return;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = pointer.current.x - rect.left;
      const y = pointer.current.y - rect.top;
      el.style.transform = `perspective(900px) rotateX(${(0.5-y/rect.height)*intensity}deg) rotateY(${(x/rect.width-0.5)*intensity}deg)`;
      light.current.style.transform = `translate3d(${x}px,${y}px,0)`;
    });
  }

  function handleLeave() {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    ref.current?.style.removeProperty('transform');
  }

  return (
    <div ref={ref} onMouseMove={handleMove} onMouseLeave={handleLeave}
      className={`tilt-card relative overflow-hidden rounded-3xl gemini-surface ${className}`}>
      <div ref={light} aria-hidden className="tilt-light pointer-events-none absolute" />
      <div className="relative z-10">{children}</div>
    </div>
  );
}
