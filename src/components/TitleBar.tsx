import { useEffect, useState } from 'react';
import { Copy, Minus, Square, X } from 'lucide-react';
import { isTauri } from '../lib/tauriBridge';
import { ApexLauncher } from './ApexLauncher';

let cachedWinPromise: Promise<ReturnType<typeof import('@tauri-apps/api/window')['getCurrentWindow']>> | null = null;
function getTauriWindow() {
  if (!cachedWinPromise) {
    cachedWinPromise = import('@tauri-apps/api/window').then((m) => m.getCurrentWindow());
  }
  return cachedWinPromise;
}

export function TitleBar({ onMaximizedChange }: { onMaximizedChange?: (max: boolean) => void }) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    const sync = (val: boolean) => {
      if (!active) return;
      setMaximized(val);
      onMaximizedChange?.(val);
    };
    void (async () => {
      try {
        const win = await getTauriWindow();
        sync(await win.isMaximized());
        unlisten = await win.onResized(async () => {
          sync(await win.isMaximized());
        });
      } catch {
        // ignore outside Tauri runtime
      }
    })();
    return () => {
      active = false;
      unlisten?.();
    };
  }, [onMaximizedChange]);

  if (!isTauri()) return null;

  const runWindowAction = (action: 'minimize' | 'toggleMaximize' | 'close') => {
    void (async () => {
      try {
        const win = await getTauriWindow();
        if (action === 'minimize') await win.minimize();
        else if (action === 'toggleMaximize') await win.toggleMaximize();
        else await win.close();
      } catch {
        // ignore permission/runtime errors
      }
    })();
  };

  return (
    <header
      data-tauri-drag-region
      onDoubleClick={() => runWindowAction('toggleMaximize')}
      className="flex h-9 shrink-0 select-none items-center justify-between px-4"
      style={{ color: 'var(--text-muted)' }}
    >
      <div data-tauri-drag-region className="flex min-w-0 items-center gap-3">
        <ApexLauncher />
        <span data-tauri-drag-region className="truncate text-[11px] font-medium tracking-wide opacity-70">
          小水怪实验室
        </span>
      </div>

      <div
        className="flex items-center gap-1"
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => runWindowAction('minimize')}
          aria-label="最小化"
          title="最小化"
          className="inline-flex h-6 w-7 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => runWindowAction('toggleMaximize')}
          aria-label={maximized ? '还原窗口' : '最大化'}
          title={maximized ? '还原窗口' : '最大化'}
          className="inline-flex h-6 w-7 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          {maximized ? <Copy className="h-3 w-3" /> : <Square className="h-3 w-3" />}
        </button>
        <button
          type="button"
          onClick={() => runWindowAction('close')}
          aria-label="关闭"
          title="关闭"
          className="inline-flex h-6 w-7 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-rose-500/90 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}
