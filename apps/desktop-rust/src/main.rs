mod chat;
mod components;
mod gateway;
mod theme;

use components::{ComposerInput, activity_rail, sidebar, text_input, titlebar, workspace};
use futures::{
    StreamExt,
    channel::mpsc,
    future::{AbortHandle, Abortable},
};
use gpui::{
    App, Bounds, Context, Entity, FocusHandle, IntoElement, KeyBinding, KeyDownEvent,
    PathPromptOptions, Render, ScrollHandle, SharedString, Task, TitlebarOptions, Window,
    WindowBounds, WindowDecorations, WindowOptions, div, prelude::*, px, rgb, size,
};
use std::{collections::HashMap, process::Child, rc::Rc};

use chat::{ChatKind, ChatMessage};

struct Assets;

impl gpui::AssetSource for Assets {
    fn load(&self, path: &str) -> gpui::Result<Option<std::borrow::Cow<'static, [u8]>>> {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/assets");
        std::fs::read(root.join(path))
            .map(|bytes| Some(std::borrow::Cow::Owned(bytes)))
            .map_err(Into::into)
    }

    fn list(&self, path: &str) -> gpui::Result<Vec<SharedString>> {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("src/assets")
            .join(path);
        Ok(std::fs::read_dir(root)?
            .filter_map(|entry| {
                Some(SharedString::from(
                    entry.ok()?.file_name().to_string_lossy().into_owned(),
                ))
            })
            .collect())
    }
}

struct MemoDesktop {
    active_agent: SharedString,
    agents: Vec<SharedString>,
    conversations: HashMap<String, Vec<ChatMessage>>,
    input: Entity<ComposerInput>,
    search: String,
    attachments: Vec<SharedString>,
    show_settings: bool,
    settings_section: SharedString,
    theme_name: SharedString,
    settings_scroll: ScrollHandle,
    notice: Option<SharedString>,
    search_focus: FocusHandle,
    running: HashMap<String, (Task<()>, AbortHandle)>,
    _gateway_child: Option<Child>,
}

impl Render for MemoDesktop {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let entity = cx.entity().downgrade();
        let on_select = Rc::new({
            let entity = entity.clone();
            move |agent: SharedString, _window: &mut Window, app: &mut App| {
                let _ = entity.update(app, |this, cx| {
                    this.active_agent = agent;
                    this.show_settings = false;
                    this.notice = None;
                    cx.notify();
                });
            }
        });
        let on_create = {
            let entity = entity.clone();
            move |_window: &mut Window, app: &mut App| {
                let _ = entity.update(app, |this, cx| {
                    let name: SharedString = format!("New agent {}", this.agents.len()).into();
                    this.agents.push(name.clone());
                    this.conversations.insert(name.to_string(), Vec::new());
                    this.active_agent = name;
                    this.show_settings = false;
                    this.notice = None;
                    cx.notify();
                });
            }
        };
        let on_settings = {
            let entity = entity.clone();
            move |_window: &mut Window, app: &mut App| {
                let _ = entity.update(app, |this, cx| {
                    this.show_settings = true;
                    cx.notify();
                });
            }
        };
        let on_settings_click = {
            let entity = entity.clone();
            move |_: &gpui::ClickEvent, _window: &mut Window, app: &mut App| {
                let _ = entity.update(app, |this, cx| {
                    this.show_settings = true;
                    cx.notify();
                });
            }
        };
        let on_chat_click = {
            let entity = entity.clone();
            move |_: &gpui::ClickEvent, _window: &mut Window, app: &mut App| {
                let _ = entity.update(app, |this, cx| {
                    this.show_settings = false;
                    cx.notify();
                });
            }
        };
        let on_back = {
            let entity = entity.clone();
            move |_: &gpui::ClickEvent, _window: &mut Window, app: &mut App| {
                let _ = entity.update(app, |this, cx| {
                    this.show_settings = false;
                    cx.notify();
                });
            }
        };
        let on_settings_section = Rc::new({
            let entity = entity.clone();
            move |section: SharedString, app: &mut App| {
                let _ = entity.update(app, |this, cx| {
                    this.settings_section = section;
                    cx.notify();
                });
            }
        });
        let on_theme = Rc::new({
            let entity = entity.clone();
            move |name: &'static str, app: &mut App| {
                let _ = entity.update(app, |this, cx| this.set_theme(name, cx));
            }
        });
        let on_send = {
            let entity = entity.clone();
            move |_: &gpui::ClickEvent, _window: &mut Window, app: &mut App| {
                let _ = entity.update(app, |this, cx| this.send_message(cx));
            }
        };
        let on_stop = {
            let entity = entity.clone();
            move |_: &gpui::ClickEvent, _window: &mut Window, app: &mut App| {
                let _ = entity.update(app, |this, cx| {
                    let agent = this.active_agent.to_string();
                    this.stop_agent(&agent, cx);
                });
            }
        };
        let on_attach = {
            let entity = entity.clone();
            move |_: &gpui::ClickEvent, _window: &mut Window, app: &mut App| {
                let receiver = app.prompt_for_paths(PathPromptOptions {
                    files: true,
                    directories: false,
                    multiple: true,
                    prompt: Some("Attach files".into()),
                });
                let entity = entity.clone();
                app.spawn(async move |cx| {
                    if let Ok(Ok(Some(paths))) = receiver.await {
                        let names: Vec<SharedString> = paths
                            .into_iter()
                            .filter_map(|path| {
                                path.file_name()
                                    .map(|name| name.to_string_lossy().into_owned().into())
                            })
                            .collect();
                        let _ = entity.update(cx, |this, cx| {
                            this.attachments.extend(names);
                            this.notice = None;
                            cx.notify();
                        });
                    }
                })
                .detach();
            }
        };
        let on_permission = Rc::new({
            let entity = entity.clone();
            let client = cx.http_client();
            move |permission_id: String, allowed: bool, app: &mut App| {
                let entity = entity.clone();
                let client = client.clone();
                app.spawn(async move |cx| {
                    let result =
                        gateway::respond_permission(client, permission_id.clone(), allowed).await;
                    let _ = entity.update(cx, |this, cx| {
                        for messages in this.conversations.values_mut() {
                            if let Some(message) = messages.iter_mut().find(|message| {
                                message.permission_id.as_deref() == Some(&permission_id)
                            }) {
                                message.body = match &result {
                                    Ok(()) if allowed => {
                                        "Permission approved. The assistant is continuing…".into()
                                    }
                                    Ok(()) => "Permission denied.".into(),
                                    Err(error) => {
                                        format!("Could not send permission response: {error}")
                                            .into()
                                    }
                                };
                                message.permission_id = None;
                            }
                        }
                        cx.notify();
                    });
                })
                .detach();
            }
        });
        let on_search_key = {
            let entity = entity.clone();
            move |event: &KeyDownEvent, _window: &mut Window, app: &mut App| {
                let _ = entity.update(app, |this, cx| {
                    let key = &event.keystroke;
                    if key.key.eq_ignore_ascii_case("backspace") {
                        this.search.pop();
                    } else if !key.modifiers.control
                        && !key.modifiers.alt
                        && !key.modifiers.platform
                        && let Some(character) = key.key_char.as_deref()
                    {
                        this.search.push_str(character);
                    }
                    cx.notify();
                });
            }
        };
        let search_focus = self.search_focus.clone();
        let on_search_focus =
            move |_: &gpui::MouseDownEvent, window: &mut Window, app: &mut App| {
                search_focus.focus(window, app);
            };
        let agents = self.agents.clone();
        let agents = agents
            .into_iter()
            .filter(|agent| {
                self.search.is_empty() || agent.to_lowercase().contains(&self.search.to_lowercase())
            })
            .collect();
        let sending = self.running.contains_key(self.active_agent.as_ref());

        div()
            .flex()
            .flex_col()
            .w_full()
            .h_full()
            .bg(rgb(theme::current().base))
            .text_color(rgb(theme::current().text))
            .child(titlebar(window.is_maximized()))
            .child(
                div()
                    .flex()
                    .flex_1()
                    .min_h_0()
                    // .child(activity_rail(
                    //     self.show_settings,
                    //     on_chat_click,
                    //     on_settings_click,
                    // ))
                    .child(sidebar(
                        agents,
                        self.active_agent.clone(),
                        self.search.clone().into(),
                        self.search_focus.clone(),
                        on_search_key,
                        on_search_focus,
                        on_select,
                        on_create,
                        on_settings,
                    ))
                    .child(workspace(
                        self.active_agent.clone(),
                        self.conversations
                            .get(self.active_agent.as_ref())
                            .cloned()
                            .unwrap_or_default(),
                        self.input.clone(),
                        self.attachments.clone(),
                        sending,
                        !self.input.read(cx).content.trim().is_empty()
                            || !self.attachments.is_empty(),
                        self.show_settings,
                        on_send,
                        on_stop,
                        on_attach,
                        on_back,
                        on_permission,
                        self.settings_section.clone(),
                        on_settings_section,
                        self.theme_name.clone(),
                        on_theme,
                        self.settings_scroll.clone(),
                    ))
                    .when_some(self.notice.clone(), |this, notice| {
                        this.child(
                            div()
                                .absolute()
                                .bottom_4()
                                .right_4()
                                .rounded_md()
                                .bg(rgb(theme::current().surface))
                                .px_3()
                                .py_2()
                                .text_sm()
                                .child(notice),
                        )
                    }),
            )
    }
}

impl MemoDesktop {
    fn set_theme(&mut self, name: &'static str, cx: &mut Context<Self>) {
        let Some(new_theme) = theme::Theme::named(name) else {
            return;
        };
        theme::set(new_theme);
        self.theme_name = name.into();
        let path = theme_config_path();
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::write(path, name);
        cx.notify();
    }

    fn stop_agent(&mut self, agent: &str, cx: &mut Context<Self>) {
        if let Some((_, abort)) = self.running.remove(agent) {
            abort.abort();
        }
        if let Some(conversation) = self.conversations.get_mut(agent) {
            conversation.retain(|message| message.kind != ChatKind::Thinking);
        }
        cx.notify();
    }

    fn send_message(&mut self, cx: &mut Context<Self>) {
        let content = self.input.read(cx).content.to_string();
        let mut body = content.trim().to_string();
        if content.trim().is_empty() && self.attachments.is_empty() {
            return;
        }
        if self.running.contains_key(self.active_agent.as_ref()) {
            return;
        }
        if !self.attachments.is_empty() {
            let files = self
                .attachments
                .iter()
                .map(|name| name.as_ref())
                .collect::<Vec<_>>()
                .join(", ");
            if !body.is_empty() {
                body.push('\n');
            }
            body.push_str(&format!("Attached files: {files}"));
        }

        let agent_name = self.active_agent.to_string();
        let conversation = self.conversations.entry(agent_name.clone()).or_default();
        let request_key = format!("request-{}", conversation.len());
        conversation.push(ChatMessage {
            key: format!("user-{request_key}"),
            author: "You".into(),
            body: body.into(),
            kind: ChatKind::User,
            permission_id: None,
        });
        conversation.push(ChatMessage {
            key: format!("thinking-{request_key}"),
            author: "Memo".into(),
            body: "Thinking…".into(),
            kind: ChatKind::Thinking,
            permission_id: None,
        });
        self.input.update(cx, |input, cx| input.clear(cx));
        self.attachments.clear();
        self.notice = None;
        cx.notify();

        let messages = self
            .conversations
            .get(&agent_name)
            .into_iter()
            .flatten()
            .filter_map(|message| {
                let role = match message.kind {
                    ChatKind::User => "user",
                    ChatKind::Assistant | ChatKind::Tool => "assistant",
                    _ => return None,
                };
                Some((role.to_string(), message.body.to_string()))
            })
            .collect();
        let client = cx.http_client();
        let executor = cx.background_executor().clone();
        let request_agent_name = agent_name.clone();
        let (updates_tx, mut updates_rx) = mpsc::unbounded();
        let request_key_for_stream = request_key.clone();
        let running_key = agent_name.clone();
        let (abort_handle, abort_registration) = AbortHandle::new_pair();
        let send_fut = Abortable::new(
            gateway::send_chat(
                client,
                executor.clone(),
                request_agent_name,
                messages,
                updates_tx,
            ),
            abort_registration,
        );
        let send_task = executor.spawn(async move { send_fut.await.unwrap_or(Ok(())) });
        let task = cx.spawn(async move |this, cx| {
            while let Some(update) = updates_rx.next().await {
                let _ = this.update(cx, |this, cx| {
                    apply_stream_update(this, &agent_name, &request_key_for_stream, update, cx)
                });
            }
            if let Err(error) = send_task.await {
                let _ = this.update(cx, |this, cx| {
                    let conversation = this.conversations.entry(agent_name.clone()).or_default();
                    conversation.retain(|message| {
                        message.key != format!("thinking-{request_key_for_stream}")
                    });
                    conversation.push(ChatMessage {
                        key: format!("error-{request_key_for_stream}"),
                        author: "Memo gateway".into(),
                        body: error.into(),
                        kind: ChatKind::Error,
                        permission_id: None,
                    });
                    cx.notify();
                });
            }
            let _ = this.update(cx, |this, _| {
                this.running.remove(&agent_name);
            });
        });
        self.running.insert(running_key, (task, abort_handle));
    }
}

fn apply_stream_update(
    app: &mut MemoDesktop,
    agent: &str,
    request_key: &str,
    update: gateway::StreamUpdate,
    cx: &mut Context<MemoDesktop>,
) {
    let conversation = app.conversations.entry(agent.to_string()).or_default();
    match update {
        gateway::StreamUpdate::Text(text) => {
            conversation.retain(|message| message.key != format!("thinking-{request_key}"));
            let key = format!("assistant-{request_key}");
            if let Some(message) = conversation.iter_mut().find(|message| message.key == key) {
                message.body = format!("{}{}", message.body, text).into();
            } else {
                conversation.push(ChatMessage {
                    key,
                    author: agent.into(),
                    body: text.into(),
                    kind: ChatKind::Assistant,
                    permission_id: None,
                });
            }
        }
        gateway::StreamUpdate::ToolCall {
            id,
            name,
            arguments,
            result,
            is_error,
        } => {
            conversation.retain(|message| message.key != format!("thinking-{request_key}"));
            let key = format!("tool-{id}");
            let mut detail = format!(
                "{name}  {}",
                if result.is_some() {
                    "completed"
                } else {
                    "running…"
                }
            );
            if !arguments.is_null() {
                detail.push_str(&format!("\n{arguments}"));
            }
            if let Some(result) = result {
                detail.push_str(&format!("\nResult: {result}"));
            }
            if is_error {
                detail.push_str("\nTool failed");
            }
            let kind = if is_error {
                ChatKind::Error
            } else {
                ChatKind::Tool
            };
            if let Some(message) = conversation.iter_mut().find(|message| message.key == key) {
                message.body = detail.into();
                message.kind = kind;
            } else {
                conversation.push(ChatMessage {
                    key,
                    author: "Tool run".into(),
                    body: detail.into(),
                    kind,
                    permission_id: None,
                });
            }
        }
        gateway::StreamUpdate::Permission { id, command, cwd } => {
            conversation.push(ChatMessage {
                key: format!("permission-{id}"),
                author: "Permission required".into(),
                body: format!("{command}\n{cwd}\nAllow or deny this action?").into(),
                kind: ChatKind::Permission,
                permission_id: Some(id),
            });
        }
        gateway::StreamUpdate::Image { model, prompt } => {
            let key = format!("image-{}", conversation.len());
            conversation.push(ChatMessage {
                key,
                author: "Image generated".into(),
                body: format!("{prompt}\nModel: {model}").into(),
                kind: ChatKind::Tool,
                permission_id: None,
            });
        }
        gateway::StreamUpdate::Done => {
            conversation.retain(|message| message.key != format!("thinking-{request_key}"))
        }
    }
    cx.notify();
}

impl Drop for MemoDesktop {
    fn drop(&mut self) {
        if let Some(child) = self._gateway_child.as_mut() {
            let _ = child.kill();
        }
    }
}

fn theme_config_path() -> std::path::PathBuf {
    let base = std::env::var("XDG_CONFIG_HOME")
        .ok()
        .filter(|value| !value.is_empty())
        .or_else(|| {
            std::env::var("HOME")
                .ok()
                .map(|home| format!("{home}/.config"))
        })
        .unwrap_or_else(|| ".".into());
    std::path::PathBuf::from(base)
        .join("memo-desktop")
        .join("theme")
}

fn load_theme_name() -> String {
    std::fs::read_to_string(theme_config_path())
        .ok()
        .map(|saved| saved.trim().to_string())
        .filter(|name| theme::Theme::named(name).is_some())
        .unwrap_or_else(|| "mocha".to_string())
}

fn main() {
    let theme_name = load_theme_name();
    if let Some(saved) = theme::Theme::named(&theme_name) {
        theme::set(saved);
    }
    let (gateway_child, startup_notice) = match gateway::start_if_needed() {
        Ok(child) => (child, None),
        Err(error) => (None, Some(SharedString::from(error))),
    };
    gpui_platform::application()
        .with_assets(Assets {})
        .run(move |cx: &mut App| {
            cx.bind_keys([
                KeyBinding::new("backspace", text_input::Backspace, Some("ComposerInput")),
                KeyBinding::new("delete", text_input::Delete, Some("ComposerInput")),
                KeyBinding::new("left", text_input::Left, Some("ComposerInput")),
                KeyBinding::new("right", text_input::Right, Some("ComposerInput")),
                KeyBinding::new("shift-left", text_input::SelectLeft, Some("ComposerInput")),
                KeyBinding::new(
                    "shift-right",
                    text_input::SelectRight,
                    Some("ComposerInput"),
                ),
                KeyBinding::new("cmd-a", text_input::SelectAll, Some("ComposerInput")),
                KeyBinding::new("ctrl-a", text_input::SelectAll, Some("ComposerInput")),
                KeyBinding::new("cmd-v", text_input::Paste, Some("ComposerInput")),
                KeyBinding::new("ctrl-v", text_input::Paste, Some("ComposerInput")),
                KeyBinding::new("cmd-c", text_input::Copy, Some("ComposerInput")),
                KeyBinding::new("ctrl-c", text_input::Copy, Some("ComposerInput")),
                KeyBinding::new("cmd-x", text_input::Cut, Some("ComposerInput")),
                KeyBinding::new("ctrl-x", text_input::Cut, Some("ComposerInput")),
                KeyBinding::new("home", text_input::Home, Some("ComposerInput")),
                KeyBinding::new("end", text_input::End, Some("ComposerInput")),
                KeyBinding::new("enter", text_input::Submit, Some("ComposerInput")),
                KeyBinding::new("escape", text_input::Unfocus, Some("ComposerInput")),
            ]);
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
                        theme_name: theme_name.as_str().into(),
                        settings_scroll: ScrollHandle::new(),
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
        });
}
