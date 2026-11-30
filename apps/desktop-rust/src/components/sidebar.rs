use std::{rc::Rc, time::Duration};

use gpui::{
    Animation, AnimationExt as _, App, FocusHandle, FontWeight, IntoElement, KeyDownEvent,
    MouseDownEvent, SharedString, Window, div, prelude::*, px, rgb, svg,
};

use super::brand::brand;

pub fn sidebar(
    agents: Vec<SharedString>,
    active_agent: SharedString,
    search: SharedString,
    search_focus: FocusHandle,
    on_search_key: impl Fn(&KeyDownEvent, &mut Window, &mut App) + 'static,
    on_search_focus: impl Fn(&MouseDownEvent, &mut Window, &mut App) + 'static,
    on_select: Rc<dyn Fn(SharedString, &mut Window, &mut App)>,
    on_create: impl Fn(&mut Window, &mut App) + 'static,
    on_settings: impl Fn(&mut Window, &mut App) + 'static,
) -> impl IntoElement {
    div()
        .flex()
        .flex_col()
        .w(px(236.))
        .h_full()
        .gap_4()
        .bg(rgb(crate::theme::current().mantle))
        .px_3()
        .py_3()
        .child(brand())
        .child(search_field(
            search,
            search_focus,
            on_search_key,
            on_search_focus,
        ))
        .child(agent_list(agents, active_agent, on_select, on_create))
        .child(div().flex_1())
        .child(settings_link(on_settings))
}

fn search_field(
    search: SharedString,
    focus_handle: FocusHandle,
    on_key: impl Fn(&KeyDownEvent, &mut Window, &mut App) + 'static,
    on_focus: impl Fn(&MouseDownEvent, &mut Window, &mut App) + 'static,
) -> impl IntoElement {
    div()
        .id("agent-search")
        .track_focus(&focus_handle)
        .focusable()
        .on_key_down(on_key)
        .on_mouse_down(gpui::MouseButton::Left, on_focus)
        .w_full()
        .rounded_md()
        .border_1()
        .border_color(rgb(crate::theme::current().border))
        .bg(rgb(crate::theme::current().rail))
        .px_2()
        .py_1()
        .text_sm()
        .text_color(rgb(crate::theme::current().subtext))
        .flex()
        .items_center()
        .gap_2()
        .child(
            svg()
                .data(include_bytes!("../assets/search.svg"))
                .w(px(16.))
                .h(px(16.))
                .text_color(rgb(crate::theme::current().subtext)),
        )
        .child(if search.is_empty() {
            "Search agents…".to_string()
        } else {
            search.to_string()
        })
}

fn agent_list(
    agents: Vec<SharedString>,
    active_agent: SharedString,
    on_select: Rc<dyn Fn(SharedString, &mut Window, &mut App)>,
    on_create: impl Fn(&mut Window, &mut App) + 'static,
) -> impl IntoElement {
    div()
        .flex()
        .flex_col()
        .gap_1()
        .child(
            div()
                .px_2()
                .py_1()
                .text_xs()
                .text_color(rgb(crate::theme::current().subtext))
                .child("YOUR AGENTS"),
        )
        .children(agents.into_iter().map(|agent| {
            let selected = agent == active_agent;
            agent_row(agent.clone(), selected, on_select.clone())
        }))
        .child(
            div()
                .flex()
                .items_center()
                .gap_2()
                .px_2()
                .py_1()
                .text_sm()
                .text_color(rgb(crate::theme::current().subtext))
                .child(
                    svg()
                        .data(include_bytes!("../assets/add.svg"))
                        .w(px(16.))
                        .h(px(16.))
                        .text_color(rgb(crate::theme::current().subtext)),
                )
                .child("Create agent")
                .cursor_pointer()
                .id("create-agent")
                .on_click(move |_, window, cx| on_create(window, cx)),
        )
}

fn agent_row(
    agent: SharedString,
    selected: bool,
    on_select: Rc<dyn Fn(SharedString, &mut Window, &mut App)>,
) -> impl IntoElement {
    let title = agent.clone();
    let anim_id = format!("agent-row-{}", agent);
    div()
        .id(format!("agent-{}", agent))
        .flex()
        .items_center()
        .gap_2()
        .rounded_md()
        .bg(rgb(if selected { crate::theme::current().surface } else { crate::theme::current().mantle }))
        .cursor_pointer()
        .px_2()
        .py_2()
        .child(
            div()
                .flex()
                .items_center()
                .justify_center()
                .size(px(25.))
                .rounded_md()
                .bg(rgb(crate::theme::current().blue))
                .text_color(rgb(crate::theme::current().mantle))
                .font_weight(FontWeight::SEMIBOLD)
                .child("M"),
        )
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .gap_1()
                .child(div().text_sm().font_weight(FontWeight::MEDIUM).child(agent))
                .child(div().text_xs().text_color(rgb(crate::theme::current().subtext)).child("Assistant")),
        )
        .when(selected, |this| {
            this.child(
                svg()
                    .data(include_bytes!("../assets/check.svg"))
                    .w(px(16.))
                    .h(px(16.))
                    .text_color(rgb(crate::theme::current().blue)),
            )
        })
        .on_click(move |_, window, cx| on_select(title.clone(), window, cx))
        .with_animation(
            anim_id,
            Animation::new(Duration::from_millis(150)).with_easing(|t| 1.0 - (1.0 - t).powi(2)),
            |this, t| this.opacity(t).ml(px(-8. * (1.0 - t))),
        )
}

fn settings_link(on_settings: impl Fn(&mut Window, &mut App) + 'static) -> impl IntoElement {
    div()
        .rounded_md()
        .px_3()
        .py_2()
        .text_sm()
        .text_color(rgb(crate::theme::current().subtext))
        .flex()
        .items_center()
        .gap_2()
        .child(
            svg()
                .data(include_bytes!("../assets/settings.svg"))
                .w(px(16.))
                .h(px(16.))
                .text_color(rgb(crate::theme::current().subtext)),
        )
        .child("Settings")
        .cursor_pointer()
        .id("open-settings")
        .on_click(move |_, window, cx| on_settings(window, cx))
}
