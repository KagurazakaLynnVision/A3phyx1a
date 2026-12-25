import { cloneElement, isValidElement, useState, type ReactElement, type ReactNode } from 'react';
import {
  FloatingPortal,
  autoUpdate,
  flip,
  offset,
  shift,
  useDismiss,
  useFloating,
  useFocus,
  useHover,
  useInteractions,
  useRole,
  type Placement,
} from '@floating-ui/react';

interface GlassTooltipProps {
  content: ReactNode;
  children: ReactElement;
  placement?: Placement;
  delay?: number;
}

/**
 * Smart-positioned Liquid Glass tooltip backed by Floating UI.
 * Flips/shifts automatically so hints never clip inside desktop viewports.
 */
export function GlassTooltip({
  content,
  children,
  placement = 'top',
  delay = 180,
}: GlassTooltipProps) {
  const [open, setOpen] = useState(false);
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement,
    whileElementsMounted: autoUpdate,
    middleware: [offset(8), flip({ padding: 10 }), shift({ padding: 10 })],
  });

  const hover = useHover(context, { move: false, delay: { open: delay, close: 60 } });
  const focus = useFocus(context);
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: 'tooltip' });
  const { getReferenceProps, getFloatingProps } = useInteractions([hover, focus, dismiss, role]);

  if (!content) return children;

  const trigger = isValidElement(children)
    ? cloneElement(children, getReferenceProps({ ref: refs.setReference, ...(children.props as Record<string, unknown>) }) as Record<string, unknown>)
    : (
        <span ref={refs.setReference} {...getReferenceProps()} className="inline-flex">
          {children}
        </span>
      );

  return (
    <>
      {trigger}
      {open && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={{
              ...floatingStyles,
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
            {...getFloatingProps()}
            className="liquid-glass pointer-events-none z-[120] max-w-[260px] rounded-xl border px-2.5 py-1.5 text-[11px] leading-snug shadow-lg backdrop-blur-xl"
          >
            {content}
          </div>
        </FloatingPortal>
      )}
    </>
  );
}
