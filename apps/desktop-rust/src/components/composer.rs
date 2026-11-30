use gpui::{
    Animation, AnimationExt as _, App, ClickEvent, Entity, Focusable, IntoElement, MouseButton,
    SharedString, Window, div, prelude::*, px, rgb, svg,
};
use std::time::Duration;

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
                    .children(attachments.into_iter().enumerate().map(|(index, name)| {
                        div()
                            .rounded_full()
                            .bg(rgb(crate::theme::current().surface))
                            .px_2()
                            .py_1()
                            .text_xs()
                            .child(name)
                            .with_animation(
                                format!("attachment-{index}"),
                                Animation::new(Duration::from_millis(200)).with_easing(|t| 1.0 - (1.0 - t).powi(3)),
                                |this, t| this.opacity(t).mb(px(-4. * (1.0 - t))),
                            )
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
                .cursor_pointer()
                .hover(|style| style.bg(rgb(crate::theme::current().surface)).text_color(rgb(crate::theme::current().text)))
                .on_click(on_attach)
                .child(
                    svg()
                        .data(include_bytes!("../assets/attach_file.svg"))
                        .w(px(16.))
                        .h(px(16.))
                        .text_color(rgb(crate::theme::current().surface)),
                ),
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
                .cursor_pointer()
                .hover(|style| style.bg(rgb(crate::theme::current().text)))
                .on_click(on_stop)
                .child(
                    svg()
                        .data(include_bytes!("../assets/stop.svg"))
                        .w(px(14.))
                        .h(px(14.))
                        .text_color(rgb(crate::theme::current().rail)),
                )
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
                .when(can_send, |this| {
                    this.cursor_pointer()
                        .hover(|style| style.bg(rgb(crate::theme::current().lavender)))
                        .on_click(on_send)
                })
                .child(
                    svg()
                        .data(include_bytes!("../assets/send.svg"))
                        .w(px(16.))
                        .h(px(16.))
                        .text_color(rgb(if can_send {
                            crate::theme::current().base
                        } else {
                            crate::theme::current().subtext
                        })),
                )
                .into_any_element()
        })
}
