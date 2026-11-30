use gpui::{IntoElement, WindowControlArea, div, prelude::*, px, rgb};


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
}
