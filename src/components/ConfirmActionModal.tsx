import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { topModal } from '../hooks/useModalEscape';
import { AnimatePresence, motion } from 'framer-motion';
import { ShieldAlert, ShieldCheck, X } from 'lucide-react';

interface ConfirmActionModalProps {
  open: boolean;
  title: string;
  description: string;
  warning?: string;
  changes: string[];
  backupNote: string;
  confirmLabel?: string;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmActionModal({
  open,
  title,
  description,
  warning,
  changes,
  backupNote,
  confirmLabel = '确认备份并应用',
  loading = false,
  onCancel,
  onConfirm,
}: ConfirmActionModalProps) {
  const id = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  // Start on the safe choice; hand focus back to whatever opened the dialog.
  // Passive effect on purpose: React undoes focus moves made during the commit itself.
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    cancel.current?.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]);

  // AnimatePresence keeps the node mounted after the dialog releases keyboard ownership.
  useLayoutEffect(() => {
    dialog.current?.toggleAttribute('data-exiting', !open);
  }, [open]);

  // Both buttons disable while applying, so keep focus on the dialog itself.
  useLayoutEffect(() => {
    if (open && loading) dialog.current?.focus({ preventScroll: true });
  }, [open, loading]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (topModal() !== dialog.current) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!loading && !e.repeat) onCancel();
      }
      if (e.key !== 'Tab' || !dialog.current) return;
      e.preventDefault();
      const buttons = Array.from(dialog.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      if (!buttons.length) return;
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = at < 0 ? (e.shiftKey ? buttons.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
      buttons[next].focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, loading, onCancel]);

  return (
    <AnimatePresence>
      {open && (
        <div data-glass-skip="" className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !loading && onCancel()}
            className="absolute inset-0 bg-black/40 backdrop-blur-md"
          />
          <motion.div
            ref={dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${id}-title`}
            aria-describedby={warning ? `${id}-desc ${id}-warning` : `${id}-desc`}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="liquid-glass relative z-10 w-full max-w-md rounded-[28px] p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl"
                  style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
                >
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div>
                  <h2 id={`${id}-title`} className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {title}
                  </h2>
                  <p id={`${id}-desc`} className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {description}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="关闭对话框"
                disabled={loading}
                onClick={onCancel}
                className="cursor-pointer rounded-full p-1.5 hover:bg-[var(--bg-hover)] disabled:opacity-50"
                style={{ color: 'var(--text-secondary)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {warning && (
              <div id={`${id}-warning`} role="alert" className="mt-4 rounded-2xl p-3.5 text-xs font-semibold leading-relaxed"
                style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}>
                {warning}
              </div>
            )}
            {changes.length > 0 && <div
              className="mt-4 rounded-2xl border p-3.5 text-xs"
              style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="mb-2 font-semibold" style={{ color: 'var(--text-primary)' }}>
                本次将修改以下项目：
              </div>
              <ul className="space-y-1.5" style={{ color: 'var(--text-secondary)' }}>
                {changes.map((c) => (
                  <li key={c} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: 'var(--accent)' }} />
                    <span className="break-all">{c}</span>
                  </li>
                ))}
              </ul>
            </div>}

            {backupNote && <div
              className="mt-3 flex items-start gap-2 rounded-2xl border px-3.5 py-2.5 text-[11.5px]"
              style={{
                backgroundColor: 'var(--success-soft)',
                borderColor: 'transparent',
                color: 'var(--success)',
              }}
            >
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{backupNote}</span>
            </div>}

            <div className="mt-5 flex justify-end gap-2">
              <button
                ref={cancel}
                type="button"
                disabled={loading}
                onClick={onCancel}
                className="cursor-pointer rounded-xl px-4 py-2 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-50"
                style={{ color: 'var(--text-secondary)' }}
              >
                {changes.length ? '取消' : '关闭'}
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={onConfirm}
                className="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90 disabled:opacity-60"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                {loading ? '正在备份并应用…' : confirmLabel}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
