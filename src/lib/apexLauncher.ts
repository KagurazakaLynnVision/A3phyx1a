import { invoke } from '@tauri-apps/api/core';

type Action = 'prepare' | 'options' | 'cancel' | 'automatic' | 'confirmed' | 'direct';
type Result = 'unsupported' | 'running' | 'busy' | 'recent' | 'missing' | 'manual' | 'timeout'
  | 'connected' | 'cancelled' | 'expired' | 'sent' | 'uncertain' | 'failed' | 'options';
export type LauncherPhase = Exclude<Result, 'connected' | 'cancelled'>
  | 'idle' | 'preparing' | 'reserving' | 'sending';

async function request(action: Action, id: string): Promise<Result> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return 'unsupported';
  return invoke<Result>('apex_launcher', { action, id });
}

// Keep one owner from the first click through the native confirmation lease.
// Invalidate it synchronously, even if cancel IPC fails or never resolves.
export function createApexLauncher(
  update: (phase: LauncherPhase) => void,
  call = request,
  prepareMs = 28_000,
  confirmationMs = 120_000,
) {
  let phase: LauncherPhase = 'idle';
  let current = '';
  let timer: ReturnType<typeof setTimeout> | undefined;

  function set(next: LauncherPhase) {
    phase = next;
    update(next);
  }

  function release() {
    clearTimeout(timer);
    const id = current;
    current = '';
    if (id) void cancel(id);
  }

  async function cancel(id: string) {
    try { await call('cancel', id); } catch { /* Native deadlines still apply. */ }
  }

  async function run(action: Exclude<Action, 'cancel'>, id: string) {
    clearTimeout(timer);
    const preparing = action === 'prepare';
    const sending = !preparing && action !== 'options';
    const limit = preparing ? prepareMs : 9_000;
    const deadline = performance.now() + limit;
    function expire() {
      if (current !== id) return;
      release();
      set(sending ? 'uncertain' : 'expired');
    }
    timer = setTimeout(expire, limit);
    set(preparing ? 'preparing' : sending ? 'sending' : 'reserving');
    if (current !== id) return;
    let result: Result;
    try {
      result = await call(action, id);
    } catch {
      if (current !== id) return;
      release();
      return set(sending ? 'uncertain' : 'failed');
    }
    if (current !== id) return;
    clearTimeout(timer);
    if (performance.now() >= deadline) return expire();
    if (preparing && result === 'connected') return run('automatic', id);

    if ((action === 'options' && result === 'options') ||
        (preparing && (result === 'missing' || result === 'timeout')) ||
        ((preparing || action === 'automatic') && result === 'manual')) {
      timer = setTimeout(() => {
        if (current !== id) return;
        release();
        set('expired');
      }, confirmationMs);
      return set(result);
    }
    if (!['unsupported', 'running', 'busy', 'recent', 'expired', 'sent', 'uncertain', 'failed'].includes(result)) {
      release();
      return set('failed');
    }
    current = '';
    set(result as LauncherPhase);
  }

  return {
    open(options = false) {
      if (phase !== 'idle') return;
      current = crypto.randomUUID();
      void run(options ? 'options' : 'prepare', current);
    },
    launch(action: 'direct' | 'confirmed') {
      if (!current) return;
      const confirmable = phase === 'manual' || phase === 'timeout';
      if (!confirmable && !(action === 'direct' && (phase === 'options' || phase === 'missing'))) return;
      void run(action, current);
    },
    close() {
      release();
      set('idle');
    },
  };
}
