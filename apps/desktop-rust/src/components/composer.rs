use gpui::{
    App, ClickEvent, Entity, Focusable, IntoElement, MouseButton, SharedString, Window, div,
    prelude::*, px, rgb,
};

use super::text_input::ComposerInput;

pub fn composer(
    input: Entity<ComposerInput>,
    attachments: Vec<SharedString>,
    sending: bool,
    can_send: bool,
    on_send: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    on_stop: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    on_attach: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> impl IntoElement {
    let focus_input = input.clone();
    div()
        .id("composer")
        .on_mouse_down(MouseButton::Left, move |_, window, app| {
            let handle = focus_input.read(app).focus_handle(app);
            handle.focus(window, app);
        })
        .w_full()
        .rounded_full()
        .border_1()
        .border_color(rgb(crate::theme::current().border))
        .bg(rgb(crate::theme::current().mantle))
        .flex()
        .items_center()
        .gap_2()
        .pl_2()
        .pr_2()
        .py_1()
        .when(!attachments.is_empty(), |this| {
            this.child(
                div()
                    .flex()
                    .flex_wrap()
                    .gap_1()
                    .children(attachments.into_iter().map(|name| {
                        div()
                            .rounded_full()
                            .bg(rgb(crate::theme::current().surface))
                            .px_2()
                            .py_1()
                            .text_xs()
                            .child(name)
                    })),
            )
        })
        .child(
            div()
                .id("attach-file")
                .w(px(28.))
                .h(px(28.))
                .flex_shrink_0()
                .rounded_full()
                .flex()
                .items_center()
                .justify_center()
                .text_color(rgb(crate::theme::current().surface))
                .bg(rgb(crate::theme::current().subtext))
                .text_lg()
                .cursor_pointer()
                .hover(|style| style.bg(rgb(crate::theme::current().surface)).text_color(rgb(crate::theme::current().text)))
                .on_click(on_attach)
                .child("+"),
        )
        .child(input)
        .child(if sending {
            div()
                .id("stop-message")
                .w(px(30.))
                .h(px(28.))
                .flex_shrink_0()
                .rounded_full()
                .flex()
                .items_center()
                .justify_center()
                .bg(rgb(crate::theme::current().red))
                .text_color(rgb(crate::theme::current().rail))
                .text_sm()
                .cursor_pointer()
                .hover(|style| style.bg(rgb(crate::theme::current().text)))
                .on_click(on_stop)
                .child("■")
                .into_any_element()
        } else {
            div()
                .id("send-message")
                .w(px(30.))
                .h(px(28.))
                .flex_shrink_0()
                .rounded_full()
                .flex()
                .items_center()
                .justify_center()
                .bg(rgb(if can_send { crate::theme::current().text } else { crate::theme::current().surface }))
                .text_color(rgb(if can_send {
                    crate::theme::current().base
                } else {
                    crate::theme::current().subtext
                }))
                .text_sm()
                .when(can_send, |this| {
                    this.cursor_pointer()
                        .hover(|style| style.bg(rgb(crate::theme::current().lavender)))
                        .on_click(on_send)
                })
                .child("↑")
                .into_any_element()
        })
}
