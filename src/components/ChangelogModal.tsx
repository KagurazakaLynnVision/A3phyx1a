import * as Dialog from '@radix-ui/react-dialog';
import { Sparkles, X, Calendar } from 'lucide-react';
import { GlassMarkdown } from './ui/GlassMarkdown';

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
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay data-glass-skip="" className="fixed inset-0 z-50 bg-black/40 backdrop-blur-md" />
        <Dialog.Content
          aria-describedby="changelog-modal-desc"
          className="liquid-glass fixed left-1/2 top-1/2 z-50 max-h-[86vh] w-[min(92vw,36rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[28px] p-6 outline-none"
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
                <Dialog.Title className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
                  版本更新日志
                </Dialog.Title>
                <Dialog.Description id="changelog-modal-desc" className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  每次小版本更新的具体变化都会记录在这里（支持 Markdown 排版）
                </Dialog.Description>
              </div>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="关闭更新日志"
                className="cursor-pointer rounded-full p-2 transition-colors hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-secondary)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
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
                          className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                          style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
                        >
                          当前版本
                        </span>
                      )}
                    </div>
                    <span
                      className="inline-flex items-center gap-1 font-mono text-[11px]"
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
                        <GlassMarkdown inline className="min-w-0 flex-1">{line}</GlassMarkdown>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>

          <div className="mt-5 flex justify-end">
            <Dialog.Close asChild>
              <button
                type="button"
                className="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                知道了
              </button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
