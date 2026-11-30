use gpui::{App, ClickEvent, IntoElement, Window, div, prelude::*, px, rgb, svg};


pub fn activity_rail(
    settings_open: bool,
    on_chat: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    on_settings: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> impl IntoElement {
    div()
        .flex()
        .flex_col()
        .items_center()
        .w(px(44.))
        .h_full()
        .bg(rgb(crate::theme::current().rail))
        .border_r_1()
        .border_color(rgb(crate::theme::current().border))
        .py_2()
        .gap_2()
        .child(rail_button(
            include_bytes!("../assets/chat.svg"),
            !settings_open,
            "activity-chat",
            on_chat,
        ))
        .child(div().flex_1())
        .child(rail_button(
            include_bytes!("../assets/settings.svg"),
            settings_open,
            "activity-settings",
            on_settings,
        ))
}

fn rail_button(
    icon_data: &'static [u8],
    active: bool,
    id: &'static str,
    on_click: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> impl IntoElement {
    div()
        .id(id)
        .flex()
        .items_center()
        .justify_center()
        .size(px(34.))
        .rounded_md()
        .bg(rgb(if active { crate::theme::current().surface } else { crate::theme::current().rail }))
        .text_color(rgb(if active { crate::theme::current().blue } else { crate::theme::current().subtext }))
        .child(
            svg()
                .data(icon_data)
                .w(px(20.))
                .h(px(20.))
                .text_color(rgb(if active { crate::theme::current().blue } else { crate::theme::current().subtext })),
        )
        .cursor_pointer()
        .on_click(on_click)
}
