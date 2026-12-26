import { useEffect, useRef, type ReactNode, type MouseEvent } from 'react';
import Ola from 'ola';

interface TiltCardProps {
  children: ReactNode;
  className?: string;
  intensity?: number;
}

const SETTLE_EPSILON = 0.015;

export function TiltCard({ children, className = '', intensity = 5 }: TiltCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const light = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const target = useRef({ rx: 0, ry: 0, lx: 0, ly: 0 });
  const smooth = useRef(Ola({ rx: 0, ry: 0, lx: 0, ly: 0 }, 160));
  const hovering = useRef(false);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  function startLoop() {
    if (frame.current) return;
    const tick = () => {
      const el = ref.current;
      const glow = light.current;
      if (!el || !glow) {
        frame.current = 0;
        return;
      }
      const rx = smooth.current.value.rx;
      const ry = smooth.current.value.ry;
      const lx = smooth.current.value.lx;
      const ly = smooth.current.value.ly;
      const t = target.current;

      el.style.transform = `perspective(900px) rotateX(${rx.toFixed(3)}deg) rotateY(${ry.toFixed(3)}deg)`;
      glow.style.transform = `translate3d(${lx.toFixed(1)}px,${ly.toFixed(1)}px,0)`;

      const settled =
        Math.abs(rx - t.rx) < SETTLE_EPSILON &&
        Math.abs(ry - t.ry) < SETTLE_EPSILON &&
        Math.abs(lx - t.lx) < 0.4 &&
        Math.abs(ly - t.ly) < 0.4;

      if (settled && !hovering.current) {
        el.style.removeProperty('transform');
        frame.current = 0;
        return;
      }
      if (settled) {
        frame.current = 0;
        return;
      }
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }

  function handleMove(e: MouseEvent<HTMLDivElement>) {
    if (
      document.documentElement.classList.contains('game-mode') ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const rx = (0.5 - y / rect.height) * intensity;
    const ry = (x / rect.width - 0.5) * intensity;
    hovering.current = true;
    target.current = { rx, ry, lx: x, ly: y };
    smooth.current.set({ rx, ry, lx: x, ly: y }, 140);
    startLoop();
  }

  function handleLeave() {
    hovering.current = false;
    target.current = { ...target.current, rx: 0, ry: 0 };
    smooth.current.set({ rx: 0, ry: 0 }, 240);
    startLoop();
  }

  return (
    <div
      ref={ref}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      className={`tilt-card relative overflow-hidden rounded-3xl gemini-surface ${className}`}
    >
      <div ref={light} aria-hidden className="tilt-light pointer-events-none absolute" />
      <div className="relative z-10">{children}</div>
    </div>
  );
}
