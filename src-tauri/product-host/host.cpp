constexpr bool production = false;
#include "../host-backdrop/material.h"

extern "C" void qa_invalidated() noexcept;
namespace {
void invalidated() noexcept { qa_invalidated(); }
void policyChanged() noexcept {}
}

extern "C" HRESULT qa_attach(HWND hwnd) noexcept { return attach(hwnd); }
extern "C" HRESULT qa_set(HWND hwnd, int mode, int blur, int tint, int light, int pane, int mix) noexcept {
    return setMaterial(hwnd, {mode, blur, tint, light, pane, mix});
}
extern "C" HRESULT qa_resize(HWND hwnd) noexcept { return resize(hwnd); }
extern "C" HRESULT qa_detach(HWND hwnd, int exiting) noexcept { return detach(hwnd, exiting); }
