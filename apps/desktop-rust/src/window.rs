use crate::app::MemoDesktop;
use crate::components::ComposerInput;
use gpui::{
    App, Bounds, SharedString, TitlebarOptions, WindowBounds, WindowDecorations, WindowOptions,
    prelude::*, px, size,
};
use std::{collections::HashMap, process::Child, rc::Rc};

pub fn open_main_window(
    cx: &mut App,
    theme_name: &str,
    startup_notice: Option<SharedString>,
    gateway_child: Option<Child>,
) {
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
                theme_name: theme_name.into(),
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
}
