import { useEffect, useRef } from 'react';
import { Copy, ExternalLink, Mail, MessageSquareWarning, X } from 'lucide-react';
import { APP_VERSION } from '../config/endpoints';
import { isTauri } from '../lib/tauriBridge';

interface FeedbackModalProps {
  open: boolean;
  onClose: () => void;
  activeTab: string;
  resolvedTheme: 'light' | 'dark';
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

const ISSUES_URL = 'https://github.com/KagurazakaLynnVision/A3phyx1a/issues/new/choose';
const CONTACT_EMAIL = 'A3phyx1a@gmail.com';

export function FeedbackModal({ open, onClose, activeTab, resolvedTheme, onToast }: FeedbackModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  }, [open]);

  if (!open) return null;

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast(`已复制${label}`, 'success');
      return;
    } catch {
      // Fallback for WebView2 environments where Clipboard API rejects.
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      onToast(ok ? `已复制${label}` : `复制失败，请手动复制：${text}`, ok ? 'success' : 'warning');
    } catch {
      onToast(`复制失败，请手动复制：${text}`, 'warning');
    }
  };

  const envSnippet = [
    `小水怪实验室 版本：v${APP_VERSION}-beta`,
    `运行环境：${isTauri() ? 'Windows 桌面端' : '网页预览'}`,
    `当前页面：${activeTab}`,
    `主题模式：${resolvedTheme === 'dark' ? '深色' : '浅色'}`,
    `窗口尺寸：${window.innerWidth}×${window.innerHeight}`,
  ].join('\n');

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="feedback-modal-title"
      onCancel={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="liquid-glass m-auto w-[min(92vw,28rem)] rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-0 text-[var(--text-primary)] shadow-2xl backdrop:bg-black/55 backdrop:backdrop-blur-sm"
    >
      <div className="p-5">
        <header className="flex items-start justify-between gap-3">
          <div>
            <h2 id="feedback-modal-title" className="flex items-center gap-2 text-base font-semibold">
              <MessageSquareWarning className="h-4 w-4 text-[var(--accent)]" />
              Bug 反馈与功能建议
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
              遇到报错、数据显示有误、想补充选手参数或有新点子，欢迎随时发过来！
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭反馈弹窗"
            onClick={onClose}
            className="cursor-pointer rounded-full bg-[var(--bg-card-subtle)] p-1.5 text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="mt-4 space-y-2.5 text-xs">
          <a
            href={ISSUES_URL}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] p-3.5 transition-colors hover:border-[var(--accent)]"
          >
            <div>
              <strong className="block text-sm text-[var(--accent-text)]">GitHub Issues（推荐）</strong>
              <span className="mt-0.5 block text-[11px] text-[var(--text-secondary)]">
                提交 Bug 报告或功能建议，方便公开跟踪修复进度
              </span>
            </div>
            <ExternalLink className="h-4 w-4 shrink-0 text-[var(--accent-text)]" />
          </a>

          <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-3.5">
            <div>
              <strong className="block text-sm">邮箱联系 / 权利人修正移除</strong>
              <span className="mt-0.5 block font-mono text-[11px] text-[var(--text-muted)] select-all">
                {CONTACT_EMAIL}
              </span>
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => void copyText(CONTACT_EMAIL, '邮箱地址')}
                className="liquid-glass-btn inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1.5 font-medium"
                title="复制邮箱"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
              <a
                href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`[小水怪实验室 v${APP_VERSION}] 反馈与建议`)}`}
                className="liquid-glass-btn inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 font-medium"
                title="打开邮件客户端"
              >
                <Mail className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>

          <div className="rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/50 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-[var(--text-muted)]">
                复制精简环境信息（不含 API Key、路径或隐私）
              </span>
              <button
                type="button"
                onClick={() => void copyText(envSnippet, '环境信息')}
                className="cursor-pointer rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--accent-text)] hover:bg-[var(--accent-soft)]"
              >
                一键复制
              </button>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
