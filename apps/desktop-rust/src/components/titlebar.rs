use gpui::{IntoElement, WindowControlArea, div, prelude::*, px, rgb, svg};


pub fn titlebar(_maximized: bool) -> impl IntoElement {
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
                .window_control_area(WindowControlArea::Drag),
        )
        .child(window_control("minimize.svg", "minimize-window", WindowControlArea::Min))
        .child(window_control(
            if _maximized {
                "unmaximize.svg"
            } else {
                "maximize.svg"
            },
            "maximize-window",
            WindowControlArea::Max,
        ))
        .child(window_control("close.svg", "close-window", WindowControlArea::Close))
}

fn window_control(
    icon: &'static str,
    id: &'static str,
    control_area: WindowControlArea,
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
        .window_control_area(control_area)
        .child(
            svg()
                .data(data)
                .w(px(20.))
                .h(px(20.))
                .text_color(rgb(crate::theme::current().subtext)),
        )
}
