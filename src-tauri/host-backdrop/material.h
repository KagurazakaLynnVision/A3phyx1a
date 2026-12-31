#pragma once
// Private to a single translation unit. Each build supplies its own narrow ABI.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <unknwn.h>
#include <dwmapi.h>
#include <commctrl.h>
#include <cstdio>
#include <cwchar>
#include <cmath>
#include <algorithm>
#include <memory>
#include <initguid.h>
#include "blur.h"
#include <windows.ui.composition.interop.h>
#include <winrt/Windows.Foundation.Numerics.h>
#include <DispatcherQueue.h>
#include <winrt/Windows.System.h>
#include <winrt/Windows.UI.h>
#include <winrt/Windows.UI.Composition.Desktop.h>

// Fixed, argument-free callback to the owning UI thread. Never an IPC command.
namespace {
void invalidated() noexcept;
void policyChanged() noexcept;
HRESULT detach(HWND hwnd, int exiting) noexcept;
namespace wc = glass::wc;
namespace abiComp = ABI::Windows::UI::Composition;
namespace ws = winrt::Windows::System;
using winrt::check_hresult;

bool owner(HWND hwnd) noexcept {
    DWORD pid{};
    return hwnd && IsWindow(hwnd) && GetAncestor(hwnd, GA_ROOT) == hwnd &&
        GetWindowThreadProcessId(hwnd, &pid) == GetCurrentThreadId() &&
        pid == GetCurrentProcessId();
}

void checkPolicy() {
    BOOL enabled{};
    check_hresult(DwmIsCompositionEnabled(&enabled));
    HIGHCONTRASTW hc{sizeof(HIGHCONTRASTW), 0, nullptr};
    DWORD transparency{}, bytes = sizeof transparency;
    if (!enabled || !SystemParametersInfoW(SPI_GETHIGHCONTRAST, sizeof hc, &hc, 0) ||
        (hc.dwFlags & HCF_HIGHCONTRASTON) ||
        RegGetValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
            L"EnableTransparency", RRF_RT_REG_DWORD, nullptr, &transparency, &bytes) != ERROR_SUCCESS ||
        transparency != 1) throw winrt::hresult_error(E_ACCESSDENIED);
}

// Borrow Tao's STA. Balance only our RoInitialize, and never shut down a borrowed queue.
// Retain our own queue across Off -> On, since shutdown on this thread is asynchronous.
thread_local bool initialized{}, busy{};
thread_local ws::DispatcherQueueController ownQueue{nullptr};
void prepare() {
    if (!initialized) {
        winrt::init_apartment(winrt::apartment_type::single_threaded);
        initialized = true;
    }
    if (!ws::DispatcherQueue::GetForCurrentThread()) {
        DispatcherQueueOptions opts{sizeof(DispatcherQueueOptions), DQTYPE_THREAD_CURRENT, DQTAT_COM_NONE};
        check_hresult(CreateDispatcherQueueController(opts,
            reinterpret_cast<PDISPATCHERQUEUECONTROLLER*>(winrt::put_abi(ownQueue))));
    }
}

struct Settings {
    int mode = 6, blur = 0, tint = 0, light = 0, pane = 0, mix = 100;
    bool compact = false;
    bool valid() const noexcept {
        return mode == 0 && blur >= 0 && blur <= 64 &&
            tint >= 0 && tint <= 100 && light >= -90 && light <= 90 &&
            pane >= 0 && pane <= 50 && mix >= 0 && mix <= 100;
    }
};

struct Material {
    HWND hwnd;
    DWM_SYSTEMBACKDROP_TYPE system = DWMSBT_AUTO;
    BOOL hostEnabled = FALSE;
    COLORREF border = DWMWA_COLOR_DEFAULT;
    DWM_WINDOW_CORNER_PREFERENCE corner = DWMWCP_DEFAULT;
    bool changedSystem{}, changedHost{}, changedBorder{}, changedCorner{}, destroyed{};
    wc::Compositor comp;
    wc::Desktop::DesktopWindowTarget target{nullptr};
    wc::ContainerVisual root{nullptr};
    wc::CompositionBackdropBrush host{nullptr};
    wc::SpriteVisual base{nullptr}, light{nullptr}, tint{nullptr}, pane{nullptr};
    Settings current;
    float sigma = -1;

    explicit Material(HWND h) : hwnd(h) {}

    wc::SpriteVisual layer() {
        auto v = comp.CreateSpriteVisual();
        root.Children().InsertAtTop(v);
        return v;
    }

    void syncCorner() {
        const DWM_WINDOW_CORNER_PREFERENCE desired = IsZoomed(hwnd) ? DWMWCP_DONOTROUND : DWMWCP_ROUND;
        const HRESULT hr = DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &desired, sizeof desired);
        if (production) check_hresult(hr);
        if (SUCCEEDED(hr)) changedCorner = true;
    }

    void connect() {
        const auto style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        if (!production) std::fprintf(stderr, "[host] main exstyle=0x%lX\n", static_cast<DWORD>(style));
        if (!(style & WS_EX_NOREDIRECTIONBITMAP) || (style & WS_EX_LAYERED))
            throw winrt::hresult_error(E_UNEXPECTED);

        check_hresult(DwmGetWindowAttribute(hwnd, DWMWA_SYSTEMBACKDROP_TYPE, &system, sizeof system));
        if (system != DWMSBT_AUTO && system != DWMSBT_NONE) throw winrt::hresult_error(E_UNEXPECTED);
        // Some builds expose these only for writing. This is a fresh main with
        // no effects capability and no other writer. Its creation defaults are known.
        if (FAILED(DwmGetWindowAttribute(hwnd, DWMWA_USE_HOSTBACKDROPBRUSH, &hostEnabled, sizeof hostEnabled)))
            hostEnabled = FALSE;
        if (FAILED(DwmGetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, &border, sizeof border)))
            border = DWMWA_COLOR_DEFAULT;
        if (FAILED(DwmGetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &corner, sizeof corner)))
            corner = DWMWCP_DEFAULT;
        const DWM_SYSTEMBACKDROP_TYPE none = DWMSBT_NONE;
        const BOOL yes = TRUE;
        const COLORREF noBorder = DWMWA_COLOR_NONE;
        check_hresult(DwmSetWindowAttribute(hwnd, DWMWA_SYSTEMBACKDROP_TYPE, &none, sizeof none));
        changedSystem = true;
        check_hresult(DwmSetWindowAttribute(hwnd, DWMWA_USE_HOSTBACKDROPBRUSH, &yes, sizeof yes));
        changedHost = true;
        check_hresult(DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, &noBorder, sizeof noBorder));
        changedBorder = true;
        syncCorner();

        auto desktop = comp.as<abiComp::Desktop::ICompositorDesktopInterop>();
        check_hresult(desktop->CreateDesktopWindowTarget(hwnd, FALSE,
            reinterpret_cast<abiComp::Desktop::IDesktopWindowTarget**>(winrt::put_abi(target))));
        root = comp.CreateContainerVisual();
        base = layer();
        light = layer();
        tint = layer();
        pane = layer();
        tint.Brush(comp.CreateColorBrush({255,22,22,22}));
        pane.Brush(comp.CreateColorBrush({255,0,0,0}));
        apply(current);
        target.Root(root);
    }

    void apply(Settings s) {
        RECT r{};
        const UINT dpi = GetDpiForWindow(hwnd);
        if (!dpi || !GetClientRect(hwnd, &r) || r.right <= 0 || r.bottom <= 0)
            throw winrt::hresult_error(E_FAIL);
        const float w = float(r.right), h = float(r.bottom);
        const float scale = float(dpi) / 96.f;
        // Match --rail-w and --rail-mini. Preserve the original QA reference split.
        const float rail = s.compact ? 64.f * scale : std::clamp(w * .231f, 210.f * scale, 304.f * scale);
        const float split = std::round(production ? rail : w * .231f);
        root.Size({w,h});
        base.Size({w,h});
        tint.Size({w,h});
        light.Size({w,h});
        pane.Offset({split,0,0});
        pane.Size({w-split,h});

        // Mode 6 is only the opaque base during connect, never an IPC option.
        if (s.mode == 6) {
            base.Brush(comp.CreateColorBrush({255,29,31,32}));
        } else {
            if (!host) host = comp.CreateHostBackdropBrush();
            if (!host) throw winrt::hresult_error(E_FAIL);
            const float pixels = std::min(250.f, float(s.blur) * float(dpi) / 96.f);
            if (pixels != sigma) {
                base.Brush(glass::filtered(comp, host, pixels));
                sigma = pixels;
            }
        }
        base.Opacity(s.mix / 100.f);
        BYTE level = s.light > 0 ? 255 : 0;
        light.Brush(comp.CreateColorBrush({255,level,level,level}));
        light.Opacity(std::abs(s.light) / 100.f);
        tint.Opacity(s.tint / 100.f);
        pane.Opacity(s.pane / 100.f);
        current = s;
        if (!production) std::fprintf(stderr, "[host] %ldx%ld dpi=%u mode=%d sigmaPx=%.2f tint=%d light=%d pane=%d mix=%d\n",
            r.right, r.bottom, dpi, s.mode, sigma, s.tint, s.light, s.pane, s.mix);
    }

    HRESULT restore(bool provenDestroyed = false) noexcept {
        HRESULT result = S_OK;
        auto record = [&](HRESULT hr) { if (FAILED(hr) && SUCCEEDED(result)) result = hr; };
        if (target) {
            try { target.Root(nullptr); } catch (...) { record(winrt::to_hresult()); }
            try { target.Close(); } catch (...) { record(winrt::to_hresult()); }
            target = nullptr;
        }
        // Once a verified WM_DESTROY arrived, never touch DWM even if the HWND
        // value was quickly reused on the same thread/process.
        if (provenDestroyed || destroyed) {
            record(E_HANDLE);
            return result;
        }
        if (!owner(hwnd)) return E_HANDLE;
        if (changedCorner) record(DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &corner, sizeof corner));
        if (changedBorder) record(DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, &border, sizeof border));
        if (changedHost) record(DwmSetWindowAttribute(hwnd, DWMWA_USE_HOSTBACKDROPBRUSH, &hostEnabled, sizeof hostEnabled));
        if (changedSystem) record(DwmSetWindowAttribute(hwnd, DWMWA_SYSTEMBACKDROP_TYPE, &system, sizeof system));
        return result;
    }
};

thread_local std::unique_ptr<Material> active;
thread_local HWND subclassedHwnd{};
thread_local HWND deferredDestroyHwnd{};
thread_local bool interrupted{}, destroying{}, pendingDisable{}, pendingExit{}, deferredDestroyVerified{};
thread_local HRESULT restoreError = S_OK;
HRESULT release(bool provenDestroyed = false) noexcept {
    if (active) {
        const bool skipDwm = provenDestroyed || active->destroyed;
        restoreError = active->restore(skipDwm);
        active.reset();
        if (!production) std::fprintf(stderr, "[host] restore hr=0x%08lX\n", static_cast<DWORD>(restoreError));
    }
    return restoreError; // lock out further attach after a failed restore
}

// Splits owned COM/Target/queue/apartment cleanup from owner()-verified DWM restore.
// Never shuts down a borrowed Tao queue; only balances our own RoInitialize.
HRESULT cleanupOwnedResources(bool exiting, bool provenDestroyed = false) noexcept {
    HRESULT result = release(provenDestroyed);
    auto record = [&](HRESULT hr) { if (FAILED(hr) && SUCCEEDED(result)) result = hr; };
    if (exiting && initialized) {
        if (ownQueue) {
            try {
                // The UI thread must not block waiting for its own dispatcher.
                auto shutdown = ownQueue.ShutdownQueueAsync();
            } catch (...) {
                record(winrt::to_hresult());
            }
            ownQueue = nullptr;
        }
        winrt::uninit_apartment();
        initialized = false;
    }
    return result;
}

template<class F> HRESULT guarded(HWND hwnd, F action) noexcept {
    if (!owner(hwnd) || (active && active->hwnd != hwnd)) return E_ACCESSDENIED;
    if (busy) return HRESULT_FROM_WIN32(ERROR_BUSY);
    busy = true;
    interrupted = false;
    HRESULT result = S_OK;
    try {
        action();
        if (interrupted && active) throw winrt::hresult_error(E_ABORT);
    } catch (...) {
        result = winrt::to_hresult();
        const bool provenDestroyed = (deferredDestroyVerified && deferredDestroyHwnd == hwnd) ||
            (active && active->hwnd == hwnd && active->destroyed);
        release(provenDestroyed);
    }
    busy = false;
    const bool doExit = destroying || pendingExit;
    const bool doDisable = doExit || pendingDisable;
    const bool doDeferredDestroy = doExit && deferredDestroyVerified && deferredDestroyHwnd == hwnd;
    if (doDisable) {
        destroying = false;
        pendingExit = false;
        pendingDisable = false;
        deferredDestroyVerified = false;
        deferredDestroyHwnd = nullptr;
        HRESULT disableHr = S_OK;
        if (doDeferredDestroy) {
            busy = true;
            disableHr = cleanupOwnedResources(true, true);
            busy = false;
        } else {
            disableHr = detach(hwnd, doExit ? 1 : 0);
        }
        if (FAILED(disableHr)) result = disableHr;
        else if (SUCCEEDED(result)) result = E_ABORT;
    }
    return result;
}
// Tauri has no cross-platform hide or Windows policy-change event. Stop on
// the actual HWND, even when the WebView is suspended. Never consume messages.
LRESULT CALLBACK lifecycle(HWND hwnd, UINT msg, WPARAM w, LPARAM l, UINT_PTR id, DWORD_PTR) noexcept {
    if (msg == WM_DESTROY) {
        const bool isOwned = (subclassedHwnd == hwnd) || (active && active->hwnd == hwnd);
        RemoveWindowSubclass(hwnd, lifecycle, id);
        if (isOwned && subclassedHwnd == hwnd) subclassedHwnd = nullptr;
        if (isOwned) {
            if (active && active->hwnd == hwnd) active->destroyed = true;
            if (busy) {
                interrupted = destroying = pendingDisable = pendingExit = deferredDestroyVerified = true;
                deferredDestroyHwnd = hwnd;
            } else {
                busy = true;
                cleanupOwnedResources(true, true);
                busy = false;
            }
        }
    } else if (production || (active && active->hwnd == hwnd && !busy)) {
        bool stop = (msg == WM_SHOWWINDOW && !w) || (msg == WM_SIZE && w == SIZE_MINIMIZED) ||
            (msg == WM_WINDOWPOSCHANGED && l &&
             (reinterpret_cast<const WINDOWPOS*>(l)->flags & SWP_HIDEWINDOW)) ||
            (production && ((msg == WM_ACTIVATE && LOWORD(w) == WA_INACTIVE) ||
                            (msg == WM_ACTIVATEAPP && !w)));
        if (msg == WM_SETTINGCHANGE || msg == WM_THEMECHANGED ||
            msg == WM_DWMCOLORIZATIONCOLORCHANGED || msg == WM_DWMCOMPOSITIONCHANGED) {
            try {
                checkPolicy();
                if (production && !active && !busy) policyChanged();
            } catch (...) { stop = true; }
        }
        if (stop) {
            if (busy) interrupted = pendingDisable = true;
            else detach(hwnd, 0);
            invalidated();
        }
    }
    return DefSubclassProc(hwnd, msg, w, l);
}

void checkVisible(HWND hwnd) {
    if (!IsWindowVisible(hwnd) || IsIconic(hwnd) || (production && GetForegroundWindow() != hwnd))
        throw winrt::hresult_error(E_ACCESSDENIED);
}

HRESULT attach(HWND hwnd) noexcept {
    return guarded(hwnd, [&] {
        check_hresult(restoreError);
        checkVisible(hwnd);
        if (!SetWindowSubclass(hwnd, lifecycle, 1, 0)) throw winrt::hresult_error(E_FAIL);
        subclassedHwnd = hwnd;
        checkPolicy();
        if (active) return;
        prepare();
        active = std::make_unique<Material>(hwnd);
        active->connect();
    });
}

HRESULT setMaterial(HWND hwnd, Settings s) noexcept {
    return guarded(hwnd, [&] {
        if (!active || !s.valid()) throw winrt::hresult_error(E_INVALIDARG);
        checkPolicy();
        checkVisible(hwnd);
        active->apply(s);
    });
}

HRESULT resize(HWND hwnd) noexcept {
    return guarded(hwnd, [&] {
        if (!active) return;
        checkVisible(hwnd);
        checkPolicy();
        const COLORREF noBorder = DWMWA_COLOR_NONE;
        check_hresult(DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, &noBorder, sizeof noBorder));
        active->syncCorner();
        active->apply(active->current);
    });
}

HRESULT detach(HWND hwnd, int exiting) noexcept {
    if (!owner(hwnd) || (active && active->hwnd != hwnd)) return E_ACCESSDENIED;
    if (busy) {
        interrupted = true;
        pendingDisable = true;
        if (exiting) pendingExit = destroying = true;
        return HRESULT_FROM_WIN32(ERROR_BUSY);
    }
    return guarded(hwnd, [&] {
        check_hresult(cleanupOwnedResources(exiting != 0));
    });
}
} // namespace
