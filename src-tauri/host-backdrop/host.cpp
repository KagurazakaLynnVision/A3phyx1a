constexpr bool production = true;
#include "material.h"

extern "C" void backdrop_invalidated() noexcept;
extern "C" void backdrop_policy_changed() noexcept;
namespace {
void invalidated() noexcept { backdrop_invalidated(); }
void policyChanged() noexcept { backdrop_policy_changed(); }
}

// Fixed reference material. No exported setter for effect parameters.
extern "C" HRESULT backdrop_enable(HWND hwnd, int compact) noexcept {
    const HRESULT hr = attach(hwnd);
    if (FAILED(hr)) return hr;
    return setMaterial(hwnd, {0, 8, 3, -10, 5, 100, compact != 0});
}
extern "C" HRESULT backdrop_resize(HWND hwnd) noexcept { return resize(hwnd); }
extern "C" HRESULT backdrop_disable(HWND hwnd, int exiting) noexcept { return detach(hwnd, exiting); }
