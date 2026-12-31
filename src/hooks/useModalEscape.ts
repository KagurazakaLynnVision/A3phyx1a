import { useEffect, useLayoutEffect, useRef } from 'react';

export function topModal() {
  const native = document.querySelector('dialog[open]');
  if (native) return native;
  const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
  for (let i = dialogs.length - 1; i >= 0; i--) {
    const dialog = dialogs[i];
    if (dialog.tagName !== 'DIALOG' && !dialog.hasAttribute('data-exiting')) return dialog;
  }
  // Radix popovers use data-state rather than aria-modal.
  return document.querySelector('[role="dialog"][data-state="open"]');
}

export function useModalEscape(open: boolean, onClose: () => void) {
  const dialog = useRef<HTMLDivElement>(null);
  // AnimatePresence can retain the dialog after it releases keyboard ownership.
  useLayoutEffect(() => {
    dialog.current?.toggleAttribute('data-exiting', !open);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.repeat || event.defaultPrevented) return;
      if (topModal() !== dialog.current) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  return dialog;
}
