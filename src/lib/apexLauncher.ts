import { invoke } from '@tauri-apps/api/core';

type Action = 'prepare' | 'options' | 'cancel' | 'automatic' | 'confirmed' | 'direct';
type Result = 'unsupported' | 'running' | 'busy' | 'recent' | 'vkRecent' | 'missing' | 'manual' | 'timeout'
  | 'connected' | 'cancelled' | 'expired' | 'sent' | 'uncertain' | 'failed' | 'options';
export type LauncherPhase = Exclude<Result, 'connected' | 'cancelled'>
  | 'idle' | 'preparing' | 'reserving' | 'sending';

export function canConfirmAcceleration(phase: LauncherPhase) {
  return phase === 'manual' || phase === 'timeout' || phase === 'vkRecent';
}

export function canLaunchDirectly(phase: LauncherPhase) {
  return canConfirmAcceleration(phase) || phase === 'options' || phase === 'missing';
}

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
  let confirmUntil = 0;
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

  function expireConfirmation(id: string) {
    if (current !== id || !canLaunchDirectly(phase)) return;
    release();
    set('expired');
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

    // Only prepare can return VK's cooldown with a manual permit.
    // Steam's "recent" is terminal and never retains the lease.
    if ((action === 'options' && result === 'options') ||
        (preparing && (result === 'missing' || result === 'timeout' || result === 'vkRecent')) ||
        ((preparing || action === 'automatic') && result === 'manual')) {
      confirmUntil = performance.now() + confirmationMs;
      timer = setTimeout(() => expireConfirmation(id), confirmationMs);
      return set(result);
    }
    if (!(sending && result === 'sent') &&
        !['unsupported', 'running', 'busy', 'recent', 'expired', 'uncertain', 'failed'].includes(result)) {
      release();
      return set('failed');
    }
    current = '';
    set(result as LauncherPhase);
  }

  return {
    preview() {
      if (phase === 'idle') set('unsupported');
    },
    open(options = false) {
      if (phase !== 'idle') return;
      current = crypto.randomUUID();
      void run(options ? 'options' : 'prepare', current);
    },
    launch(action: 'direct' | 'confirmed') {
      if (!current) return;
      const allowed = (action === 'confirmed' && canConfirmAcceleration(phase)) ||
        (action === 'direct' && canLaunchDirectly(phase));
      if (!allowed) return;
      // Input can be dispatched before an overdue timer after a WebView stall.
      if (performance.now() >= confirmUntil) return expireConfirmation(current);
      void run(action, current);
    },
    close() {
      release();
      set('idle');
    },
  };
}
