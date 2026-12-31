import type { Window as TauriWindow } from '@tauri-apps/api/window';

type EffectsWindow = Pick<TauriWindow, 'label' | 'setEffects' | 'clearEffects'>;
type WindowApi = Pick<typeof import('@tauri-apps/api/window'), 'Effect' | 'EffectState'> & {
  getCurrentWindow(): EffectsWindow;
};
type CoreApi = Pick<typeof import('@tauri-apps/api/core'), 'invoke'>;

export const WINDOWS_NATIVE_GLASS_CMD = 'set_main_native_glass';

// Keep one queue per WebView. A late enable must never reopen the canvas after
// game mode, a preference change, a StrictMode remount or a visibility change.
export function createGlassController(
  load: () => Promise<WindowApi> = () => import('@tauri-apps/api/window'),
  loadCore: () => Promise<CoreApi> = () => import('@tauri-apps/api/core'),
) {
  let revision = 0;
  let pending = Promise.resolve(false);

  return (enable: boolean, platform: string): Promise<boolean> => {
    const request = ++revision;
    pending = pending.then(async () => {
      const mac = platform.startsWith('Mac');
      const winOs = platform.startsWith('Win');
      if (request !== revision || (!mac && !winOs)) return false;
      const { getCurrentWindow, Effect, EffectState } = await load();
      const win = getCurrentWindow();
      if (win.label !== 'main' || request !== revision) return false;

      if (mac) {
        if (!enable) {
          await win.clearEffects();
          return false;
        }
        try {
          // Tauri selects the visual effect material on pre-26 macOS.
          await win.setEffects({
            effects: [Effect.LiquidGlassClear, Effect.UnderWindowBackground],
            state: EffectState.Active,
            interactive: false,
          });
          return request === revision;
        } catch {
          // A partially applied effect must not survive a failed request.
          await win.clearEffects();
          return false;
        }
      }

      const { invoke } = await loadCore();
      if (request !== revision) return false;

      const clearWindows = async () => {
        await invoke<boolean>(WINDOWS_NATIVE_GLASS_CMD, { enable: false }).catch(() => false);
        await win.clearEffects().catch(() => {});
      };

      if (!enable) {
        await clearWindows();
        return false;
      }

      try {
        const applied = await invoke<boolean>(WINDOWS_NATIVE_GLASS_CMD, { enable: true });
        if (applied !== true) {
          await win.clearEffects().catch(() => {});
          return false;
        }
        return request === revision;
      } catch {
        // Restore initial DWM state and keep the canvas opaque on any IPC/native failure.
        await clearWindows();
        return false;
      }
    }).catch(() => false);
    return pending;
  };
}

export const syncNativeGlass = /* @__PURE__ */ createGlassController();
