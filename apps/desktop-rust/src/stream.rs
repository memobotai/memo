use crate::chat::{ChatKind, ChatMessage};
use crate::gateway;

pub fn apply_stream_update(
    app: &mut crate::app::MemoDesktop,
    agent: &str,
    request_key: &str,
    update: gateway::StreamUpdate,
    cx: &mut gpui::Context<crate::app::MemoDesktop>,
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
