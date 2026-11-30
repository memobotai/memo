mod app;
mod assets;
mod chat;
mod components;
mod config;
mod gateway;
mod stream;
mod theme;

use app::MemoDesktop;
use assets::Assets;
use components::{ComposerInput, text_input};
use config::load_theme_name;
use gpui::{
    App, Bounds, Context, KeyBinding, SharedString, TitlebarOptions, Window,
    WindowBounds, WindowDecorations, WindowOptions, div, prelude::*, px, rgb, size,
};
use std::{collections::HashMap, rc::Rc};

fn main() {
    let theme_name = load_theme_name();
    if let Some(saved) = theme::Theme::named(&theme_name) {
        theme::set(saved);
    }
    let (gateway_child, startup_notice) = match gateway::start_if_needed() {
        Ok(child) => (child, None),
        Err(error) => (None, Some(SharedString::from(error))),
    };
    gpui_platform::application()
        .with_assets(Assets {})
        .run(move |cx: &mut App| {
            cx.bind_keys([
                KeyBinding::new("backspace", text_input::Backspace, Some("ComposerInput")),
                KeyBinding::new("delete", text_input::Delete, Some("ComposerInput")),
                KeyBinding::new("left", text_input::Left, Some("ComposerInput")),
                KeyBinding::new("right", text_input::Right, Some("ComposerInput")),
                KeyBinding::new("shift-left", text_input::SelectLeft, Some("ComposerInput")),
                KeyBinding::new("shift-right", text_input::SelectRight, Some("ComposerInput")),
                KeyBinding::new("cmd-a", text_input::SelectAll, Some("ComposerInput")),
                KeyBinding::new("ctrl-a", text_input::SelectAll, Some("ComposerInput")),
                KeyBinding::new("cmd-v", text_input::Paste, Some("ComposerInput")),
                KeyBinding::new("ctrl-v", text_input::Paste, Some("ComposerInput")),
                KeyBinding::new("cmd-c", text_input::Copy, Some("ComposerInput")),
                KeyBinding::new("ctrl-c", text_input::Copy, Some("ComposerInput")),
                KeyBinding::new("cmd-x", text_input::Cut, Some("ComposerInput")),
                KeyBinding::new("ctrl-x", text_input::Cut, Some("ComposerInput")),
                KeyBinding::new("home", text_input::Home, Some("ComposerInput")),
                KeyBinding::new("end", text_input::End, Some("ComposerInput")),
                KeyBinding::new("enter", text_input::Submit, Some("ComposerInput")),
                KeyBinding::new("escape", text_input::Unfocus, Some("ComposerInput")),
            ]);
            let bounds = Bounds::centered(None, size(px(1040.), px(720.)), cx);
            cx.open_window(
                WindowOptions {
                    window_bounds: Some(WindowBounds::Windowed(bounds)),
                    titlebar: Some(TitlebarOptions {
                        title: Some("Memo".into()),
                        appears_transparent: true,
                        traffic_light_position: None,
                    }),
                    app_owns_titlebar_drag: true,
                    window_decorations: Some(WindowDecorations::Client),
                    ..Default::default()
                },
                |_, cx| {
                    let input = cx.new(ComposerInput::new);
                    let desktop = cx.new(|cx| MemoDesktop {
                        active_agent: "Memo assistant".into(),
                        agents: vec!["Memo assistant".into()],
                        conversations: HashMap::from([("Memo assistant".to_string(), Vec::new())]),
                        input,
                        search: String::new(),
                        attachments: Vec::new(),
                        show_settings: false,
                        settings_section: "General".into(),
                        theme_name: theme_name.as_str().into(),
                        settings_scroll: gpui::ScrollHandle::new(),
                        notice: startup_notice,
                        search_focus: cx.focus_handle(),
                        running: HashMap::new(),
                        _gateway_child: gateway_child,
                    });
                    let weak = desktop.downgrade();
                    desktop.update(cx, |this, cx| {
                        let on_submit = {
                            let weak = weak.clone();
                            move |app: &mut App| {
                                let _ = weak.update(app, |this, cx| this.send_message(cx));
                            }
                        };
                        this.input
                            .update(cx, |input, _| input.on_submit = Some(Rc::new(on_submit)));
                    });
                    desktop
                },
            )
            .expect("failed to open Memo Desktop window");
        });
}
