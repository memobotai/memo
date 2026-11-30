use gpui::{FontWeight, IntoElement, div, prelude::*, px, rgb};


pub fn brand() -> impl IntoElement {
    div()
        .flex()
        .items_center()
        .gap_2()
        .child(
            div()
                .flex()
                .items_center()
                .justify_center()
                .size(px(25.))
                .rounded_sm()
                .bg(rgb(crate::theme::current().blue))
                .text_color(rgb(crate::theme::current().rail))
                .font_weight(FontWeight::BOLD)
                .child("M"),
        )
        .child(
            div()
                .text_base()
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(rgb(crate::theme::current().text))
                .child("Memo"),
        )
}
