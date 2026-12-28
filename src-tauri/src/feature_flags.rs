use serde::Deserialize;
use std::sync::OnceLock;

const RAW_FLAGS_JSON: &str = include_str!("../../feature-flags.json");

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeatureFlags {
    pub display_color_filter: bool,
    pub display_resolution_switch: bool,
    pub mic_gain_and_apo: bool,
    pub system_tweaks_and_registry: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GatedFeature {
    DisplayColorFilter,
    DisplayResolutionSwitch,
    MicGainAndApo,
    SystemTweaksAndRegistry,
}

impl GatedFeature {
    pub const fn label(self) -> &'static str {
        match self {
            Self::DisplayColorFilter => "色彩滤镜",
            Self::DisplayResolutionSwitch => "分辨率切换",
            Self::MicGainAndApo => "麦克风增益",
            Self::SystemTweaksAndRegistry => "系统优化与注册表修改",
        }
    }

    pub const fn enabled_in(self, flags: &FeatureFlags) -> bool {
        match self {
            Self::DisplayColorFilter => flags.display_color_filter,
            Self::DisplayResolutionSwitch => flags.display_resolution_switch,
            Self::MicGainAndApo => flags.mic_gain_and_apo,
            Self::SystemTweaksAndRegistry => flags.system_tweaks_and_registry,
        }
    }
}

static FLAGS: OnceLock<FeatureFlags> = OnceLock::new();

pub fn flags() -> &'static FeatureFlags {
    FLAGS.get_or_init(|| {
        serde_json::from_str(RAW_FLAGS_JSON).unwrap_or(FeatureFlags {
            display_color_filter: false,
            display_resolution_switch: false,
            mic_gain_and_apo: false,
            system_tweaks_and_registry: false,
        })
    })
}

pub fn require_enabled_with(flags: &FeatureFlags, feature: GatedFeature) -> Result<(), String> {
    if feature.enabled_in(flags) {
        Ok(())
    } else {
        Err(format!(
            "「{}」当前已在集中开关（feature-flags.json）中默认关闭，后端已拒绝执行（还原操作不受影响）",
            feature.label()
        ))
    }
}

pub fn require_enabled(feature: GatedFeature) -> Result<(), String> {
    require_enabled_with(flags(), feature)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_feature_flags_are_all_disabled() {
        let parsed: FeatureFlags =
            serde_json::from_str(RAW_FLAGS_JSON).expect("feature-flags.json must be valid JSON");
        assert!(!parsed.display_color_filter);
        assert!(!parsed.display_resolution_switch);
        assert!(!parsed.mic_gain_and_apo);
        assert!(!parsed.system_tweaks_and_registry);
    }

    #[test]
    fn require_enabled_rejects_all_disabled_features() {
        for feature in [
            GatedFeature::DisplayColorFilter,
            GatedFeature::DisplayResolutionSwitch,
            GatedFeature::MicGainAndApo,
            GatedFeature::SystemTweaksAndRegistry,
        ] {
            let err = require_enabled(feature).unwrap_err();
            assert!(err.contains(feature.label()));
            assert!(err.contains("默认关闭"));
        }
    }

    #[test]
    fn require_enabled_with_allows_enabled_flags() {
        let all_on = FeatureFlags {
            display_color_filter: true,
            display_resolution_switch: true,
            mic_gain_and_apo: true,
            system_tweaks_and_registry: true,
        };
        assert!(require_enabled_with(&all_on, GatedFeature::DisplayColorFilter).is_ok());
        assert!(require_enabled_with(&all_on, GatedFeature::DisplayResolutionSwitch).is_ok());
        assert!(require_enabled_with(&all_on, GatedFeature::MicGainAndApo).is_ok());
        assert!(require_enabled_with(&all_on, GatedFeature::SystemTweaksAndRegistry).is_ok());
    }
}
