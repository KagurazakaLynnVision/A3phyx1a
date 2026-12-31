import { invoke } from '@tauri-apps/api/core';

export type LauncherAction = 'prepare' | 'options' | 'cancel' | 'automatic' | 'confirmed' | 'direct';
export type LauncherResult = 'unsupported' | 'running' | 'busy' | 'recent' | 'vkRecent' | 'missing' | 'manual' | 'timeout'
  | 'connected' | 'cancelled' | 'expired' | 'sent' | 'uncertain' | 'failed' | 'options';
export type LauncherPhase = Exclude<LauncherResult, 'connected' | 'cancelled'>
  | 'idle' | 'preparing' | 'reserving' | 'sending';

export type VkAutoAccelerationBlocker =
  | 'official_authorization_unverified'
  | 'trusted_publisher_unverified'
  | 'windows_live_verification_pending';

export interface VkAutoAccelerationCapability {
  readonly enabled: boolean;
  readonly deliveryLevel: 'A' | 'B';
  readonly officialAuthorizationVerified: boolean;
  readonly trustedPublisherVerified: boolean;
  readonly windowsLiveVerified: boolean;
  readonly blockers: readonly VkAutoAccelerationBlocker[];
}

// Level A fail-closed default: automatic VK launch/click/confirmation remains
// disabled until official authorization, trusted Authenticode publisher
// verification, and live Windows verification evidence are all confirmed.
export const VK_AUTO_ACCELERATION_CAPABILITY: VkAutoAccelerationCapability = Object.freeze({
  enabled: false,
  deliveryLevel: 'A',
  officialAuthorizationVerified: false,
  trustedPublisherVerified: false,
  windowsLiveVerified: false,
  blockers: Object.freeze([
    'official_authorization_unverified',
    'trusted_publisher_unverified',
    'windows_live_verification_pending',
  ] as const),
});

export function isVkAutoAccelerationEnabled(
  capability: VkAutoAccelerationCapability = VK_AUTO_ACCELERATION_CAPABILITY,
): boolean {
  return Boolean(
    capability.enabled &&
    capability.deliveryLevel === 'B' &&
    capability.officialAuthorizationVerified &&
    capability.trustedPublisherVerified &&
    capability.windowsLiveVerified &&
    capability.blockers.length === 0,
  );
}

export function canConfirmAcceleration(phase: LauncherPhase) {
  return phase === 'manual' || phase === 'timeout' || phase === 'vkRecent';
}

export function canLaunchDirectly(phase: LauncherPhase) {
  return canConfirmAcceleration(phase) || phase === 'options' || phase === 'missing';
}

async function request(action: LauncherAction, id: string): Promise<LauncherResult> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return 'unsupported';
  return invoke<LauncherResult>('apex_launcher', { action, id });
}

// Keep one owner from the first click through the native confirmation lease.
// Invalidate it synchronously, even if cancel IPC fails or never resolves.
export function createApexLauncher(
  update: (phase: LauncherPhase) => void,
  call = request,
  prepareMs = 28_000,
  confirmationMs = 120_000,
  capability: VkAutoAccelerationCapability = VK_AUTO_ACCELERATION_CAPABILITY,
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

  async function run(action: Exclude<LauncherAction, 'cancel'>, id: string) {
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
    let result: LauncherResult;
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
    if (preparing && result === 'connected') {
      if (!isVkAutoAccelerationEnabled(capability)) {
        release();
        return set('failed');
      }
      return run('automatic', id);
    }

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
    capability,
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
