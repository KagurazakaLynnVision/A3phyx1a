import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Sparkles, X, Calendar } from 'lucide-react';

export interface ChangelogEntry {
  version: string;
  label: string;
  date: string;
  title: string;
  items: string[];
}

interface ChangelogModalProps {
  open: boolean;
  onClose: () => void;
  entries: ChangelogEntry[];
  currentVersion: string;
}

export function ChangelogModal({ open, onClose, entries, currentVersion }: ChangelogModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/40 backdrop-blur-md"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="liquid-glass relative z-10 max-h-[86vh] w-full max-w-xl overflow-y-auto rounded-[28px] p-6"
          >
            <div className="mb-5 flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                >
                  <Sparkles className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
                    版本更新日志
                  </h2>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    每次小版本更新的具体变化都会记录在这里
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="cursor-pointer rounded-full p-2 transition-colors hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-secondary)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5">
              {entries.map((entry) => {
                const isCurrent = entry.version === currentVersion;
                return (
                  <div
                    key={entry.version}
                    className="rounded-2xl border p-4"
                    style={{
                      backgroundColor: 'var(--bg-card-subtle)',
                      borderColor: isCurrent ? 'var(--accent)' : 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold"
                          style={{
                            backgroundColor: isCurrent ? 'var(--accent)' : 'var(--accent-soft)',
                            color: isCurrent ? 'var(--accent-fg)' : 'var(--accent-text)',
                          }}
                        >
                          v{entry.label}
                        </span>
                        {isCurrent && (
                          <span
                            className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                            style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
                          >
                            当前版本
                          </span>
                        )}
                      </div>
                      <span
                        className="inline-flex items-center gap-1 font-mono text-[10.5px]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <Calendar className="h-3 w-3" />
                        {entry.date}
                      </span>
                    </div>

                    <h3 className="mt-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {entry.title}
                    </h3>
                    <ul className="mt-2 space-y-1.5 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                      {entry.items.map((line, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span
                            className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: isCurrent ? 'var(--accent)' : 'var(--text-muted)' }}
                          />
                          <span>{line}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                知道了
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
