import { Toaster, toast } from 'sonner';
import { CheckCircle2, Info, AlertTriangle } from 'lucide-react';

export type ToastTone = 'success' | 'info' | 'warning';

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

export function showToast(message: string, tone: ToastTone = 'info') {
  const iconColor =
    tone === 'success' ? 'var(--success)' : tone === 'warning' ? 'var(--warning)' : 'var(--accent-text)';
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'warning' ? AlertTriangle : Info;
  toast(message, {
    duration: 3400,
    icon: <Icon className="h-4 w-4 shrink-0" style={{ color: iconColor }} />,
  });
}

export function AppToaster({ theme }: { theme: 'light' | 'dark' }) {
  return (
    <Toaster
      theme={theme}
      position="bottom-right"
      offset={{ bottom: 92, right: 24 }}
      gap={8}
      visibleToasts={4}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            'liquid-glass flex w-[min(360px,calc(100vw-32px))] items-center gap-2.5 rounded-2xl px-4 py-3 text-sm font-medium text-[var(--text-primary)]',
          title: 'text-[13px] leading-snug',
          description: 'text-xs text-[var(--text-muted)]',
        },
      }}
    />
  );
}
