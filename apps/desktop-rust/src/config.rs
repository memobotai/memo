use crate::theme;

pub fn theme_config_path() -> std::path::PathBuf {
    #[cfg(target_os = "macos")]
    let base = std::env::var("HOME")
        .ok()
        .map(|home| format!("{home}/Library/Application Support"))
        .unwrap_or_else(|| ".".into());

    #[cfg(target_os = "windows")]
    let base = std::env::var("APPDATA")
        .ok()
        .unwrap_or_else(|| ".".into());

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let base = std::env::var("XDG_CONFIG_HOME")
        .ok()
        .filter(|value| !value.is_empty())
        .or_else(|| {
            std::env::var("HOME")
                .ok()
                .map(|home| format!("{home}/.config"))
        })
        .unwrap_or_else(|| ".".into());

    std::path::PathBuf::from(base)
        .join("memo-desktop")
        .join("theme")
}

pub fn load_theme_name() -> String {
    std::fs::read_to_string(theme_config_path())
        .ok()
        .map(|saved| saved.trim().to_string())
        .filter(|name| theme::Theme::named(name).is_some())
        .unwrap_or_else(|| "mocha".to_string())
}
