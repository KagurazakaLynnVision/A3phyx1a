#pragma once

// Windows SDK only. Include unknwn.h before C++/WinRT to support classic COM
// interfaces in winrt::implements.
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <unknwn.h>
#include <d2d1effects.h>
#include <windows.graphics.effects.interop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Graphics.Effects.h>
#include <winrt/Windows.UI.Composition.h>

namespace glass {
namespace abiEffects = ABI::Windows::Graphics::Effects;
namespace fx = winrt::Windows::Graphics::Effects;
namespace wc = winrt::Windows::UI::Composition;
namespace wf = winrt::Windows::Foundation;

// The factory reads one immutable D2D node. Rebuild only on a sigma change.
// No Win2D deployment, custom shader, frame readback or CPU blur.
struct Gaussian : winrt::implements<Gaussian, fx::IGraphicsEffect,
    fx::IGraphicsEffectSource, abiEffects::IGraphicsEffectD2D1Interop> {
    Gaussian(float pixels, fx::IGraphicsEffectSource const& input)
        : sigma(pixels), source(input) {}

    winrt::hstring Name() const { return name; }
    void Name(winrt::hstring const& value) { name = value; }

    HRESULT STDMETHODCALLTYPE GetEffectId(GUID* id) noexcept override {
        *id = CLSID_D2D1GaussianBlur;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetNamedPropertyMapping(
        LPCWSTR key, UINT* index, abiEffects::GRAPHICS_EFFECT_PROPERTY_MAPPING* mapping
    ) noexcept override {
        if (!key || wcscmp(key, L"BlurAmount") != 0) return E_INVALIDARG;
        *index = D2D1_GAUSSIANBLUR_PROP_STANDARD_DEVIATION;
        *mapping = abiEffects::GRAPHICS_EFFECT_PROPERTY_MAPPING_DIRECT;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetPropertyCount(UINT* count) noexcept override {
        *count = 3;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetProperty(
        UINT index, ABI::Windows::Foundation::IPropertyValue** out
    ) noexcept override {
        *out = nullptr;
        try {
            wf::IInspectable property{nullptr};
            switch (index) {
            case D2D1_GAUSSIANBLUR_PROP_STANDARD_DEVIATION:
                property = wf::PropertyValue::CreateSingle(sigma);
                break;
            case D2D1_GAUSSIANBLUR_PROP_OPTIMIZATION:
                property = wf::PropertyValue::CreateUInt32(D2D1_GAUSSIANBLUR_OPTIMIZATION_BALANCED);
                break;
            case D2D1_GAUSSIANBLUR_PROP_BORDER_MODE:
                property = wf::PropertyValue::CreateUInt32(D2D1_BORDER_MODE_HARD);
                break;
            default: return E_INVALIDARG;
            }
            auto boxed = property.as<wf::IPropertyValue>();
            *out = reinterpret_cast<ABI::Windows::Foundation::IPropertyValue*>(winrt::detach_abi(boxed));
            return S_OK;
        } catch (...) { return winrt::to_hresult(); }
    }
    HRESULT STDMETHODCALLTYPE GetSourceCount(UINT* count) noexcept override {
        *count = 1;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetSource(
        UINT index, abiEffects::IGraphicsEffectSource** out
    ) noexcept override {
        *out = nullptr;
        if (index != 0) return E_INVALIDARG;
        auto copy = source;
        *out = reinterpret_cast<abiEffects::IGraphicsEffectSource*>(winrt::detach_abi(copy));
        return S_OK;
    }
private:
    float sigma;
    fx::IGraphicsEffectSource source;
    winrt::hstring name{L"Gaussian"};
};

inline wc::CompositionBrush filtered(wc::Compositor const& compositor,
                                     wc::CompositionBackdropBrush const& host, float sigmaPx) {
    if (sigmaPx == 0) return host;
    wc::CompositionEffectSourceParameter input{L"Host"};
    auto effect = winrt::make<Gaussian>(sigmaPx, input.as<fx::IGraphicsEffectSource>());
    auto factory = compositor.CreateEffectFactory(effect);
    auto brush = factory.CreateBrush();
    brush.SetSourceParameter(L"Host", host);
    return brush;
}
} // namespace glass
