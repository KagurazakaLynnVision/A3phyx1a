import { useLayoutEffect, useRef, type ReactNode, type MouseEvent } from 'react';
import Ola, { type OlaObject } from 'ola';
import { useMotionDisabled } from '../../hooks/useMotionDisabled';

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
  const disabled = useMotionDisabled();
  const smooth = useRef<OlaObject<typeof target.current> | null>(null);
  const hovering = useRef(false);

  useLayoutEffect(() => {
    const el = ref.current;
    const glow = light.current;
    return () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      hovering.current = false;
      smooth.current = null;
      el?.style.removeProperty('transform');
      glow?.style.removeProperty('transform');
    };
  }, [disabled]);

  function startLoop() {
    if (frame.current) return;
    const tick = () => {
      const el = ref.current;
      const glow = light.current;
      if (!el || !glow || !smooth.current) {
        frame.current = 0;
        return;
      }
      const { rx, ry, lx, ly } = smooth.current;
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
        glow.style.removeProperty('transform');
        smooth.current = null;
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
    smooth.current ??= Ola({ rx: 0, ry: 0, lx: x, ly: y }, 140);
    smooth.current.set(target.current, 140);
    startLoop();
  }

  function handleLeave() {
    if (!smooth.current || !hovering.current) return;
    hovering.current = false;
    target.current = { ...target.current, rx: 0, ry: 0 };
    smooth.current.set({ rx: 0, ry: 0 }, 240);
    startLoop();
  }

  return (
    <div
      ref={ref}
      onMouseMove={disabled ? undefined : handleMove}
      onMouseLeave={disabled ? undefined : handleLeave}
      className={`tilt-card relative overflow-hidden rounded-3xl gemini-surface ${className}`}
    >
      <div ref={light} aria-hidden className="tilt-light pointer-events-none absolute" />
      <div className="relative z-10">{children}</div>
    </div>
  );
}
