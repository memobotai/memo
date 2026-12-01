mod app;
mod assets;
mod chat;
mod components;
mod config;
mod gateway;
mod keys;
mod stream;
mod theme;
mod window;

use assets::Assets;
use config::load_theme_name;
use gpui::App;

fn main() {
    let theme_name = load_theme_name();
    if let Some(saved) = theme::Theme::named(&theme_name) {
        theme::set(saved);
    }
    let (gateway_child, startup_notice) = match gateway::start_if_needed() {
        Ok(child) => (child, None),
        Err(error) => (None, Some(gpui::SharedString::from(error))),
    };
    gpui_platform::application()
        .with_assets(Assets {})
        .run(move |cx: &mut App| {
            keys::bind_keys(cx);
            window::open_main_window(cx, &theme_name, startup_notice, gateway_child);
        });
}
