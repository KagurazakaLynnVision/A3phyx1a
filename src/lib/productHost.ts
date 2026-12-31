// Internal build only. The native feature replaces the normal glass handler.
// Never call clearEffects / setEffects here: Tauri would become a second DWM writer.
export type HostPreset = 0 | 1 | 2;
type Apply = (preset: HostPreset) => Promise<boolean>;

export function createProductHostController(apply: Apply) {
  let revision = 0;
  let tail = Promise.resolve();
  return (preset: HostPreset, report: (ready: boolean) => void) => {
    const request = ++revision;
    tail = tail.then(async () => {
      if (revision !== request) return;
      let ready = false;
      try {
        ready = await apply(preset) === true && preset !== 0;
      } catch {
        // A lost acknowledgement can follow a successful native attach.
        await apply(0).catch(() => false);
      }
      if (revision === request) report(ready);
    });
    return tail;
  };
}

const sync = /* @__PURE__ */ createProductHostController(async preset => {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  if (getCurrentWindow().label !== 'main') return false;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<boolean>('set_main_native_glass', { preset });
});

// A native policy failure can occur between two IPC calls, including during a
// resize. Return to solid and require a fresh explicit choice after suspension.
export function bindProductHost(
  preset: HostPreset,
  setReady: (ready: boolean) => void,
  reset: (failed: boolean) => void,
  send = sync,
) {
  const stop = (failed = false) => {
    setReady(false);
    void send(0, () => {});
    reset(failed);
  };
  const suspend = () => stop();
  const visibility = () => { if (document.hidden) stop(); };
  setReady(false);
  if (document.hidden || preset === 0) {
    stop();
    return;
  }
  window.addEventListener('product-host-off', suspend);
  window.addEventListener('pagehide', suspend);
  document.addEventListener('visibilitychange', visibility);
  void send(preset, ready => {
    if (!ready || document.hidden) stop(!ready && !document.hidden);
    else setReady(true);
  });
  return () => {
    window.removeEventListener('product-host-off', suspend);
    window.removeEventListener('pagehide', suspend);
    document.removeEventListener('visibilitychange', visibility);
    void send(0, () => {});
  };
}
