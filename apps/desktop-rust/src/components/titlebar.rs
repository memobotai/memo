use gpui::{App, IntoElement, MouseButton, Window, div, prelude::*, px, rgb, svg};


pub fn titlebar(maximized: bool) -> impl IntoElement {
    div()
        .flex()
        .items_center()
        .h(px(28.))
        .w_full()
        .bg(rgb(crate::theme::current().mantle))
        .border_b_1()
        .border_color(rgb(crate::theme::current().border))
        .child(
            div()
                .flex()
                .items_center()
                .gap_2()
                .px_3()
                .text_sm()
                .text_color(rgb(crate::theme::current().text))
                .child(div().text_color(rgb(crate::theme::current().blue)).child(":P")),
            // .child("Memo"),
        )
        .child(
            div()
                .id("titlebar-drag-region")
                .flex()
                .flex_1()
                .h_full()
                .items_center()
                .justify_center()
                .text_xs()
                .text_color(rgb(crate::theme::current().subtext))
                .child("Memo")
                .on_mouse_down(MouseButton::Left, |_, window: &mut Window, _: &mut App| {
                    window.start_window_move();
                }),
        )
        .child(window_control(
            "minimize.svg",
            "minimize-window",
            |window, _| {
                window.minimize_window();
            },
        ))
        .child(window_control(
            if maximized {
                "unmaximize.svg"
            } else {
                "maximize.svg"
            },
            "maximize-window",
            |window, _| {
                window.zoom_window();
            },
        ))
        .child(window_control("close.svg", "close-window", |window, _| {
            window.remove_window();
        }))
}

fn window_control(
    icon: &'static str,
    id: &'static str,
    action: impl Fn(&mut Window, &mut App) + 'static,
) -> impl IntoElement {
    let data: &'static [u8] = match icon {
        "minimize.svg" => include_bytes!("../assets/minimize.svg"),
        "maximize.svg" => include_bytes!("../assets/maximize.svg"),
        "unmaximize.svg" => include_bytes!("../assets/unmaximize.svg"),
        _ => include_bytes!("../assets/close.svg"),
    };
    div()
        .id(id)
        .flex()
        .items_center()
        .justify_center()
        .w(px(42.))
        .h_full()
        .text_color(rgb(crate::theme::current().subtext))
        .hover(|style| style.bg(rgb(crate::theme::current().surface)).text_color(rgb(crate::theme::current().text)))
        .cursor_pointer()
        .child(
            svg()
                .data(data)
                .w(px(14.))
                .h(px(14.))
                .text_color(rgb(crate::theme::current().subtext)),
        )
        .on_click(move |_, window, cx| action(window, cx))
}
