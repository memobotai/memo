use crate::chat::{ChatKind, ChatMessage};
use crate::components::{ComposerInput, sidebar, titlebar, workspace};
use crate::gateway;
use crate::stream::apply_stream_update;
use crate::theme;
use futures::{StreamExt, channel::mpsc, future::{AbortHandle, Abortable}};
use gpui::{
    App, ClickEvent, Context, Entity, FocusHandle, IntoElement, KeyDownEvent,
    MouseDownEvent, PathPromptOptions, Render, ScrollHandle, SharedString, Task, Window,
    div, prelude::*, rgb,
};
use std::{collections::HashMap, process::Child, rc::Rc};

pub struct MemoDesktop {
    pub active_agent: SharedString,
    pub agents: Vec<SharedString>,
    pub conversations: HashMap<String, Vec<ChatMessage>>,
    pub input: Entity<ComposerInput>,
    pub search: String,
    pub attachments: Vec<SharedString>,
    pub show_settings: bool,
    pub settings_section: SharedString,
    pub theme_name: SharedString,
    pub settings_scroll: ScrollHandle,
    pub notice: Option<SharedString>,
    pub search_focus: FocusHandle,
    pub running: HashMap<String, (Task<()>, AbortHandle)>,
    pub _gateway_child: Option<Child>,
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
        let on_back = {
            let entity = entity.clone();
            move |_: &ClickEvent, _window: &mut Window, app: &mut App| {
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
            move |_: &ClickEvent, _window: &mut Window, app: &mut App| {
                let _ = entity.update(app, |this, cx| this.send_message(cx));
            }
        };
        let on_stop = {
            let entity = entity.clone();
            move |_: &ClickEvent, _window: &mut Window, app: &mut App| {
                let _ = entity.update(app, |this, cx| {
                    let agent = this.active_agent.to_string();
                    this.stop_agent(&agent, cx);
                });
            }
        };
        let on_attach = {
            let entity = entity.clone();
            move |_: &ClickEvent, _window: &mut Window, app: &mut App| {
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
            move |_: &MouseDownEvent, window: &mut Window, app: &mut App| {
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
    pub fn set_theme(&mut self, name: &'static str, cx: &mut Context<Self>) {
        let Some(new_theme) = theme::Theme::named(name) else {
            return;
        };
        theme::set(new_theme);
        self.theme_name = name.into();
        let path = crate::config::theme_config_path();
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::write(path, name);
        cx.notify();
    }

    pub fn stop_agent(&mut self, agent: &str, cx: &mut Context<Self>) {
        if let Some((_, abort)) = self.running.remove(agent) {
            abort.abort();
        }
        if let Some(conversation) = self.conversations.get_mut(agent) {
            conversation.retain(|message| message.kind != ChatKind::Thinking);
        }
        cx.notify();
    }

    pub fn send_message(&mut self, cx: &mut Context<Self>) {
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

impl Drop for MemoDesktop {
    fn drop(&mut self) {
        if let Some(child) = self._gateway_child.as_mut() {
            let _ = child.kill();
        }
    }
}
