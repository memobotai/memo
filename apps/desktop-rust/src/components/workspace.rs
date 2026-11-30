use gpui::{
    Animation, AnimationExt as _, App, ClickEvent, Entity, FontWeight, IntoElement, MouseButton,
    ScrollHandle, SharedString, Window, div, prelude::*, px, rgb, svg,
};
use std::{rc::Rc, time::Duration};

use super::composer::composer;
use super::text_input::ComposerInput;
use crate::chat::{ChatKind, ChatMessage};

pub fn workspace(
    active_agent: SharedString,
    messages: Vec<ChatMessage>,
    input: Entity<ComposerInput>,
    attachments: Vec<SharedString>,
    sending: bool,
    can_send: bool,
    show_settings: bool,
    on_send: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    on_stop: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    on_attach: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    on_back: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    on_permission: Rc<dyn Fn(String, bool, &mut App)>,
    settings_section: SharedString,
    on_settings_section: Rc<dyn Fn(SharedString, &mut App)>,
    theme_name: SharedString,
    on_theme: Rc<dyn Fn(&'static str, &mut App)>,
    settings_scroll: ScrollHandle,
) -> impl IntoElement {
    div()
        .flex()
        .flex_col()
        .flex_1()
        .h_full()
        .px_5()
        .pt_3()
        .pb_0()
        .child(header(active_agent.clone()))
        .when(show_settings, |this| {
            this.child(settings_panel(
                settings_section,
                on_settings_section,
                on_back,
                theme_name,
                on_theme,
                settings_scroll,
            ))
        })
        .when(!show_settings, |this| {
            this.child(conversation(
                messages,
                input,
                attachments,
                sending,
                can_send,
                on_send,
                on_stop,
                on_attach,
                on_permission,
            ))
        })
        .child(status_bar())
}

fn header(active_agent: SharedString) -> impl IntoElement {
    div()
        .flex()
        .items_center()
        .justify_between()
        .border_b_1()
        .border_color(rgb(crate::theme::current().border))
        .h(px(42.))
        .flex_shrink_0()
        .pb_2()
        .child(
            div()
                .text_sm()
                .font_weight(FontWeight::MEDIUM)
                .text_color(rgb(crate::theme::current().subtext))
                .child("Memo  /  ")
                .child(
                    div()
                        .text_color(rgb(crate::theme::current().lavender))
                        .child(active_agent),
                ),
        )
        .child(
            div()
                .flex()
                .items_center()
                .gap_2()
                .text_xs()
                .text_color(rgb(crate::theme::current().subtext))
                .child(
                    svg()
                        .data(include_bytes!("../assets/circle.svg"))
                        .w(px(8.))
                        .h(px(8.))
                        .text_color(rgb(crate::theme::current().green)),
                )
                .child("Gateway"),
        )
}

fn conversation(
    messages: Vec<ChatMessage>,
    input: Entity<ComposerInput>,
    attachments: Vec<SharedString>,
    sending: bool,
    can_send: bool,
    on_send: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    on_stop: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    on_attach: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    on_permission: Rc<dyn Fn(String, bool, &mut App)>,
) -> impl IntoElement {
    div()
        .flex()
        .flex_col()
        .flex_1()
        .min_h_0()
        .gap_3()
        .py_4()
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_h_0()
                .gap_3()
                .id("messages")
                .overflow_y_scroll()
                .on_mouse_down(MouseButton::Left, |_, window, cx| window.blur(cx))
                .children(
                    messages
                        .iter()
                        .cloned()
                        .enumerate()
                        .map(|(index, message)| {
                            message_bubble(index, message, on_permission.clone())
                        }),
                ),
        )
        .child(composer(
            input,
            attachments,
            sending,
            can_send,
            on_send,
            on_stop,
            on_attach,
        ))
}

fn message_bubble(
    index: usize,
    message: ChatMessage,
    on_permission: Rc<dyn Fn(String, bool, &mut App)>,
) -> impl IntoElement {
    let accent = match message.kind {
        ChatKind::User => crate::theme::current().blue,
        ChatKind::Assistant => crate::theme::current().green,
        ChatKind::Thinking => crate::theme::current().lavender,
        ChatKind::Tool => crate::theme::current().peach,
        ChatKind::Permission => crate::theme::current().yellow,
        ChatKind::Error => crate::theme::current().red,
    };
    let surface = matches!(
        message.kind,
        ChatKind::User | ChatKind::Tool | ChatKind::Permission | ChatKind::Error
    );
    div()
        .flex()
        .justify_center()
        .child(
            div()
                .max_w(px(720.))
                .w_full()
                .rounded_md()
                .bg(rgb(if surface {
                    crate::theme::current().surface
                } else {
                    crate::theme::current().base
                }))
                .text_color(rgb(crate::theme::current().text))
                .px_3()
                .py_2()
                .when(surface, |this| this.border_l_2().border_color(rgb(accent)))
                .child(
                    div()
                        .mb_1()
                        .text_xs()
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(rgb(accent))
                        .child(message.author),
                )
                .when_some(message.permission_id.clone(), |this, permission_id| {
                    this.child(permission_actions(permission_id, on_permission.clone()))
                })
                .when(message.kind == ChatKind::Thinking, |this| {
                    this.child(typing_indicator())
                })
                .when(message.kind != ChatKind::Thinking, |this| {
                    this.child(
                        div()
                            .text_sm()
                            .text_color(rgb(crate::theme::current().text))
                            .child(message.body),
                    )
                }),
        )
        .with_animation(
            format!("msg-fade-{index}"),
            Animation::new(Duration::from_millis(200)).with_easing(|t| 1.0 - (1.0 - t).powi(3)),
            |this, t| this.opacity(t).mt(px(-4. * (1.0 - t))),
        )
}

pub(super) fn typing_indicator() -> impl IntoElement {
    div()
        .flex()
        .items_center()
        .gap_1()
        .py_1()
        .children((0..3).map(|index| {
            let offset = index as f32 / 3.0;
            div()
                .size(px(6.))
                .rounded_full()
                .bg(rgb(crate::theme::current().lavender))
                .with_animation(
                    format!("typing-dot-{index}"),
                    Animation::new(Duration::from_millis(1200)).repeat(),
                    move |this, delta| {
                        let phase = (delta + offset) % 1.0;
                        let bounce = (1.0 - (phase * std::f32::consts::TAU).cos()) * 0.5;
                        this.opacity(0.3 + 0.7 * bounce).mt(px(-3.0 * bounce))
                    },
                )
        }))
}

fn permission_actions(
    permission_id: String,
    on_permission: Rc<dyn Fn(String, bool, &mut App)>,
) -> impl IntoElement {
    let allow_id = permission_id.clone();
    let allow_action = on_permission.clone();
    let deny_action = on_permission;
    div()
        .flex()
        .gap_2()
        .pt_2()
        .child(
            div()
                .id(format!("allow-{allow_id}"))
                .rounded_md()
                .bg(rgb(crate::theme::current().green))
                .text_color(rgb(crate::theme::current().rail))
                .px_2()
                .py_1()
                .text_xs()
                .child("Allow")
                .cursor_pointer()
                .on_click(move |_, _, cx| allow_action(allow_id.clone(), true, cx)),
        )
        .child(
            div()
                .id(format!("deny-{permission_id}"))
                .rounded_md()
                .bg(rgb(crate::theme::current().surface))
                .text_color(rgb(crate::theme::current().text))
                .px_2()
                .py_1()
                .text_xs()
                .child("Deny")
                .cursor_pointer()
                .on_click(move |_, _, cx| deny_action(permission_id.clone(), false, cx)),
        )
}

fn status_bar() -> impl IntoElement {
    div()
        .flex()
        .items_center()
        .justify_between()
        .h(px(24.))
        .flex_shrink_0()
        .border_t_1()
        .border_color(rgb(crate::theme::current().border))
        .text_xs()
        .text_color(rgb(crate::theme::current().subtext))
        .child("Memo  ·  Assistant")
        .child("Local workspace")
}

fn settings_panel(
    selected: SharedString,
    on_section: Rc<dyn Fn(SharedString, &mut App)>,
    on_back: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    theme_name: SharedString,
    on_theme: Rc<dyn Fn(&'static str, &mut App)>,
    settings_scroll: ScrollHandle,
) -> impl IntoElement {
    const SECTIONS: &[&str] = &[
        "General",
        "Appearance",
        "Updates",
        "Resources",
        "Project workspace",
        "Local VM",
        "VPS",
        "AI agents",
        "Bot settings",
        "API keys",
        "App connections",
    ];
    div()
        .flex()
        .flex_1()
        .min_h_0()
        .overflow_hidden()
        .child(
            div()
                .flex()
                .w_full()
                .h_full()
                .rounded_lg()
                .border_1()
                .border_color(rgb(crate::theme::current().border))
                .overflow_hidden()
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .w(px(190.))
                        .h_full()
                        .bg(rgb(crate::theme::current().mantle))
                        .border_r_1()
                        .border_color(rgb(crate::theme::current().border))
                        .p_3()
                        .child(
                            div()
                                .px_2()
                                .py_2()
                                .text_sm()
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(rgb(crate::theme::current().text))
                                .child("SETTINGS"),
                        )
                        .children(SECTIONS.iter().map(|name| {
                            let section: SharedString = (*name).into();
                            let action = on_section.clone();
                            let active = selected.as_ref() == *name;
                            let anim_id = format!("settings-{}", name.replace(' ', "-").to_lowercase());
                            div()
                                .id(format!(
                                    "settings-{}",
                                    name.replace(' ', "-").to_lowercase()
                                ))
                                .rounded_md()
                                .px_2()
                                .py_2()
                                .text_sm()
                                .bg(rgb(if active {
                                    crate::theme::current().surface
                                } else {
                                    crate::theme::current().mantle
                                }))
                                .text_color(rgb(if active {
                                    crate::theme::current().lavender
                                } else {
                                    crate::theme::current().subtext
                                }))
                                .child(*name)
                                .cursor_pointer()
                                .on_click(move |_, _, cx| action(section.clone(), cx))
                                .with_animation(
                                    anim_id,
                                    Animation::new(Duration::from_millis(150)).with_easing(|t| 1.0 - (1.0 - t).powi(2)),
                                    |this, t| this.opacity(t).ml(px(-4. * (1.0 - t))),
                                )
                        }))
                        .child(div().flex_1())
                        .child(
                            div()
                                .id("back-to-chat")
                                .rounded_md()
                                .px_2()
                                .py_2()
                                .text_sm()
                                .text_color(rgb(crate::theme::current().subtext))
                                .flex()
                                .items_center()
                                .gap_2()
                                .child(
                                    svg()
                                        .data(include_bytes!("../assets/arrow_back.svg"))
                                        .w(px(16.))
                                        .h(px(16.))
                                        .text_color(rgb(crate::theme::current().subtext)),
                                )
                                .child("Back to chat")
                                .cursor_pointer()
                                .on_click(on_back),
                        ),
                )
                .child(settings_detail(
                    selected,
                    theme_name,
                    on_theme,
                    settings_scroll,
                )),
        )
        .with_animation(
            "settings-panel",
            Animation::new(Duration::from_millis(180)).with_easing(|t| 1.0 - (1.0 - t).powi(3)),
            |this, t| this.opacity(t).ml(px(12. * (1.0 - t))),
        )
}

fn settings_detail(
    section: SharedString,
    theme_name: SharedString,
    on_theme: Rc<dyn Fn(&'static str, &mut App)>,
    settings_scroll: ScrollHandle,
) -> impl IntoElement {
    let (description, rows): (&str, &[&str]) = match section.as_ref() {
        "Appearance" => (
            "Choose Memo's color theme. Your preference is saved on this computer.",
            &[] as &[&str],
        ),
        "Updates" => (
            "Check for and install Memo updates.",
            &[
                "Installed version",
                "Check for updates",
                "Install available update",
            ],
        ),
        "Resources" => (
            "Control CPU use and idle model retention.",
            &[
                "Low power · 2 threads · 10 second idle timeout",
                "Balanced · 4 threads · 30 second idle timeout",
                "Performance · 8 threads · 90 second idle timeout",
            ],
        ),
        "Project workspace" => (
            "Choose a project folder and create safe checkpoints.",
            &["Workspace folder", "Choose folder…", "Create checkpoint"],
        ),
        "Local VM" => (
            "Configure the shared Local VM used by agents.",
            &[
                "Virtual desktop endpoint",
                "Access token",
                "Connect / inspect VM",
            ],
        ),
        "VPS" => (
            "Configure a separate remote VPS desktop connection.",
            &[
                "SSH host and user",
                "SSH port and identity file",
                "Virtual desktop endpoint and token",
            ],
        ),
        "AI agents" => (
            "Connect and inspect AI agent runtimes.",
            &[
                "Installed runtimes",
                "Sign in to a runtime",
                "Runtime model catalog",
            ],
        ),
        "Bot settings" => (
            "Turn the selected agent into a persistent task bot.",
            &[
                "Enable bot and command",
                "Instructions",
                "Allowed tools and permission mode",
                "Connected apps and MCP servers",
            ],
        ),
        "API keys" => (
            "Manage encrypted service credentials.",
            &["Composio API key", "Save or replace key", "Key status"],
        ),
        "App connections" => (
            "Connect external apps and services.",
            &[
                "Search app catalog",
                "Authorize app toolkit",
                "Manage active connections",
            ],
        ),
        _ => (
            "Gateway and provider readiness.",
            &[
                "Local gateway status",
                "AI provider status",
                "Latency and diagnostics",
            ],
        ),
    };
    let is_appearance = section.as_ref() == "Appearance";
    let detail_anim = format!("settings-detail-{}", section.as_ref());
    div()
        .id("settings-detail")
        .flex()
        .flex_col()
        .flex_1()
        .min_w_0()
        .h_full()
        .bg(rgb(crate::theme::current().base))
        .p_5()
        .overflow_y_scroll()
        .track_scroll(&settings_scroll)
        .child(
            div()
                .text_lg()
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(rgb(crate::theme::current().text))
                .child(section),
        )
        .child(
            div()
                .pt_1()
                .pb_4()
                .text_sm()
                .text_color(rgb(crate::theme::current().subtext))
                .child(description),
        )
        .when(is_appearance, |this| {
            this.children(crate::theme::THEMES.chunks(2).map(|pair| {
                div()
                    .flex()
                    .gap_2()
                    .children(pair.iter().map(|(label, name)| {
                        let name: &'static str = *name;
                        let label: SharedString = (*label).into();
                        let action = on_theme.clone();
                        let active = theme_name.as_ref() == name;
                        let anim_id = format!("theme-{name}");
                        div()
                            .id(format!("theme-{name}"))
                            .flex_1()
                            .min_w_0()
                            .rounded_md()
                            .border_1()
                            .border_color(rgb(crate::theme::current().border))
                            .bg(rgb(crate::theme::current().mantle))
                            .px_3()
                            .py_2()
                            .text_sm()
                            .text_color(rgb(if active {
                                crate::theme::current().lavender
                            } else {
                                crate::theme::current().text
                            }))
                            .child(label)
                            .cursor_pointer()
                            .on_click(move |_, _, cx| action(name, cx))
                            .with_animation(
                                anim_id,
                                Animation::new(Duration::from_millis(150)),
                                |this, t| this.opacity(t).mt(px(-2. * (1.0 - t))),
                            )
                    }))
            }))
        })
        .when(!is_appearance, |this| {
            this.children(rows.iter().map(|row| {
                div()
                    .w_full()
                    .rounded_md()
                    .border_1()
                    .border_color(rgb(crate::theme::current().border))
                    .bg(rgb(crate::theme::current().mantle))
                    .px_3()
                    .py_3()
                    .text_sm()
                    .text_color(rgb(crate::theme::current().text))
                    .child(*row)
            }))
        })
        .child(div().flex_1())
        .child(
            div()
                .text_xs()
                .text_color(rgb(crate::theme::current().subtext))
                .child(
                    "Some native settings actions are still being ported from the Electron app.",
                ),
        )
        .with_animation(
            detail_anim,
            Animation::new(Duration::from_millis(160)).with_easing(|t| 1.0 - (1.0 - t).powi(3)),
            |this, t| this.opacity(t).mt(px(-4. * (1.0 - t))),
        )
}
