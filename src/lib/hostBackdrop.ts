// One queue across React remounts. Only the latest acknowledged request can
// expose the desktop. Never use Tauri's effects API in this build.
type Apply = (enable: boolean, compact: boolean) => Promise<boolean>;

export function createBackdropController(apply: Apply) {
  type PendingRequest = {
    request: number;
    enable: boolean;
    compact: boolean;
    report: (ready: boolean) => void;
    resolve: () => void;
  };
  let revision = 0;
  let inFlight = false;
  let inFlightEnable = false;
  let revokeInFlight: Promise<void> | null = null;
  let latestRevoke: { request: number; report: (ready: boolean) => void } | null = null;
  let pending: PendingRequest | null = null;

  const dispatchPriorityRevoke = (request: number, report: (ready: boolean) => void): Promise<void> => {
    latestRevoke = { request, report };
    if (revokeInFlight) {
      // Never send duplicate concurrent revokes; keep UI solid and share the active revoke
      // while ensuring the latest revoke request receives the completion report.
      return revokeInFlight;
    }
    const p = (async () => {
      try {
        await Promise.resolve().then(() => apply(false, false));
      } catch {
        // Failed revoke keeps UI solid; do not fake native revocation.
      } finally {
        const target = latestRevoke;
        latestRevoke = null;
        revokeInFlight = null;
        if (target && target.request === revision) target.report(false);
        pump();
      }
    })();
    revokeInFlight = p;
    return p;
  };

  const pump = () => {
    // Do not start a new enable (or queued call) while either an earlier call
    // or a priority revoke is still in flight, avoiding races with late revokes.
    if (inFlight || revokeInFlight || !pending) return;
    const next = pending;
    pending = null;
    if (next.request !== revision) {
      next.resolve();
      pump();
      return;
    }
    inFlight = true;
    inFlightEnable = next.enable;
    void (async () => {
      let ready = false;
      try {
        ready = await Promise.resolve().then(() => apply(next.enable, next.compact)) === true && next.enable;
      } catch {
        // A missing reply does not prove that attach failed.
        if (next.request === revision) next.report(false);
        if (next.enable && !revokeInFlight) {
          await Promise.resolve().then(() => apply(false, false)).catch(() => false);
        }
        inFlight = false;
        inFlightEnable = false;
        next.resolve();
        pump();
        return;
      }
      if (next.request === revision) next.report(ready);
      inFlight = false;
      inFlightEnable = false;
      next.resolve();
      pump();
    })();
  };

  return (enable: boolean, compact: boolean, report: (ready: boolean) => void) => {
    const request = ++revision;
    if (!enable && inFlight && inFlightEnable) {
      // Revoke-first: do not block disable behind a hanging enable IPC.
      if (pending) {
        const dropped = pending;
        pending = null;
        dropped.resolve();
      }
      return dispatchPriorityRevoke(request, report);
    }
    if (pending) {
      // Bounded single-slot queue: latest intent supersedes older unstarted intent.
      const dropped = pending;
      pending = null;
      dropped.resolve();
    }
    return new Promise<void>(resolve => {
      pending = { request, enable, compact, report, resolve };
      pump();
    });
  };
}

const send = /* @__PURE__ */ createBackdropController(async (enable, compact) => {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  if (getCurrentWindow().label !== 'main') return false;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<boolean>('set_main_native_glass', { enable, compact });
});

export function bindHostBackdrop(
  requested: boolean,
  setReady: (ready: boolean) => void,
  sync = send,
) {
  const solid = () => {
    document.documentElement.classList.remove('tauri-frameless');
    delete document.documentElement.dataset.hostGlass;
    setReady(false);
  };
  const stop = () => {
    solid();
    void sync(false, false, () => {});
  };
  if (!requested) {
    stop();
    return;
  }

  const policy = window.matchMedia('(prefers-reduced-transparency: no-preference) and (prefers-contrast: no-preference) and (forced-colors: none)');
  const allowed = () => policy.matches && !document.hidden && document.hasFocus();
  const isCompact = () => !!document.querySelector('.app-shell > :is(.aq-rail[data-compact="true"], [data-focus-mode="true"])');
  let compact = isCompact();
  let suspended = false;
  let dirty = false;
  const suspend = () => {
    suspended = true;
    solid();
    if (!dirty) return;
    dirty = false;
    void sync(false, false, () => {});
  };
  // Native-emitted backdrop-off is an invalidation notification, never a trigger
  // to echo another disable IPC (which would loop forever when restoreError is latched).
  const onBackdropOff = () => {
    suspended = true;
    dirty = false;
    solid();
  };
  const request = () => {
    if (!allowed()) return suspend();
    suspended = false;
    dirty = true;
    compact = isCompact();
    void sync(true, compact, ready => {
      if (!ready) solid();
      else if (suspended || !allowed()) {
        dirty = true;
        suspend();
      } else setReady(true);
    });
  };
  // Observe only the shell and its direct rail, never mutations inside pages.
  const shell = document.querySelector('.app-shell');
  const observeRail = () => {
    const sidebar = shell?.querySelector(':scope > :is(.aq-rail, [data-focus-mode])');
    if (sidebar) rail.observe(sidebar, { attributes: true, attributeFilter: ['data-compact', 'data-focus-mode'] });
  };
  const rail = new MutationObserver(records => {
    if (records.some(record => record.type === 'childList')) observeRail();
    if (!suspended && compact !== isCompact()) request();
  });
  if (shell) rail.observe(shell, { childList: true });
  observeRail();
  window.addEventListener('blur', suspend);
  window.addEventListener('pagehide', suspend);
  window.addEventListener('backdrop-off', onBackdropOff);
  window.addEventListener('focus', request);
  window.addEventListener('pageshow', request);
  window.addEventListener('backdrop-policy', request);
  document.addEventListener('visibilitychange', request);
  policy.addEventListener('change', request);
  solid();
  request();
  return () => {
    rail.disconnect();
    window.removeEventListener('blur', suspend);
    window.removeEventListener('pagehide', suspend);
    window.removeEventListener('backdrop-off', onBackdropOff);
    window.removeEventListener('focus', request);
    window.removeEventListener('pageshow', request);
    window.removeEventListener('backdrop-policy', request);
    document.removeEventListener('visibilitychange', request);
    policy.removeEventListener('change', request);
    suspend();
  };
}

// Match the existing fast process check. A failed or overdue check revokes
// permission without replacing the user's preference or guessing game exit.
export function watchBackdropGame(
  read: () => Promise<{ running: boolean }>,
  report: (running: boolean | undefined) => void,
) {
  let active = true;
  let pending = false;
  let overdue = false;
  const check = async () => {
    if (!active) return;
    if (pending) {
      overdue = true;
      report(undefined);
      return;
    }
    pending = true;
    overdue = false;
    try {
      const status = await read();
      if (active && !overdue) report(typeof status.running === 'boolean' ? status.running : undefined);
    } catch {
      if (active && !overdue) report(undefined);
    } finally {
      pending = false;
    }
  };
  void check();
  const timer = window.setInterval(check, 1500);
  return () => {
    active = false;
    window.clearInterval(timer);
  };
}
