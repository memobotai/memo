use futures_util::StreamExt;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::{oneshot, watch};

use super::gateway;

const CHAT_EVENT: &str = "chat:event";
const PERMISSION_EVENT: &str = "permission:request";
const PERMISSION_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Clone, Default)]
pub struct ChatRuntime {
    streams: Arc<Mutex<HashMap<String, watch::Sender<bool>>>>,
    permissions: Arc<Mutex<HashMap<String, oneshot::Sender<bool>>>>,
}

enum Step {
    Continue,
    Done,
    Cancelled,
    Failed(String),
}

enum Outcome {
    Done,
    Cancelled,
    Failed(String),
}

fn emit_chat(app: &AppHandle, payload: Value) {
    let _ = app.emit(CHAT_EVENT, payload);
}

fn cancelled(rx: &watch::Receiver<bool>) -> bool {
    *rx.borrow()
}

fn sse_data(block: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(block).replace("\r\n", "\n");
    let data = text
        .lines()
        .filter(|line| line.starts_with("data:"))
        .map(|line| line[5..].trim_start())
        .collect::<Vec<_>>()
        .join("\n");
    if data.is_empty() { None } else { Some(data) }
}

fn find_boundary(buffer: &[u8]) -> Option<usize> {
    buffer.windows(2).position(|pair| pair == b"\n\n")
}

fn drain_blocks(buffer: &mut Vec<u8>, mut handle: impl FnMut(&[u8])) {
    while let Some(pos) = find_boundary(buffer) {
        let block: Vec<u8> = buffer.drain(..pos + 2).collect();
        handle(&block[..block.len() - 2]);
    }
}

fn open_external(url: &str) {
    #[cfg(target_os = "macos")]
    let (program, args): (&str, Vec<&str>) = ("open", vec![url]);
    #[cfg(target_os = "windows")]
    let (program, args): (&str, Vec<&str>) = ("cmd", vec!["/c", "start", "", url]);
    #[cfg(all(unix, not(target_os = "macos")))]
    let (program, args): (&str, Vec<&str>) = ("xdg-open", vec![url]);
    #[cfg(not(any(unix, target_os = "windows")))]
    let (program, args): (&str, Vec<&str>) = ("", vec![]);
    if program.is_empty() {
        return;
    }
    let _ = std::process::Command::new(program).args(args).spawn();
}

fn permission_field<'a>(permission: &'a Value, key: &str) -> Option<&'a str> {
    permission.get(key).and_then(Value::as_str)
}

async fn resolve_permission(
    app: &AppHandle,
    runtime: &ChatRuntime,
    permission: &Value,
    cancel: &mut watch::Receiver<bool>,
) -> Result<Option<bool>, String> {
    let (Some(id), Some(command), Some(cwd)) = (
        permission_field(permission, "id"),
        permission_field(permission, "command"),
        permission_field(permission, "cwd"),
    ) else {
        return Err("Gateway returned an invalid permission request.".to_string());
    };
    let kind = permission_field(permission, "kind").unwrap_or("computer_control");
    let os_isolated = permission
        .get("os_isolated")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let (tx, rx) = oneshot::channel();
    runtime
        .permissions
        .lock()
        .map_err(|_| "Permission state is unavailable.".to_string())?
        .insert(id.to_string(), tx);

    let _ = app.emit(
        PERMISSION_EVENT,
        json!({
            "id": id,
            "kind": kind,
            "command": command,
            "cwd": cwd,
            "osIsolated": os_isolated,
        }),
    );

    let allowed = tokio::select! {
        _ = cancel.changed() => None,
        result = tokio::time::timeout(PERMISSION_TIMEOUT, rx) => match result {
            Ok(Ok(value)) => Some(value),
            _ => Some(false),
        },
    };
    if let Ok(mut pending) = runtime.permissions.lock() {
        pending.remove(id);
    }
    Ok(allowed)
}

async fn post_permission_response(
    client: &reqwest::Client,
    id: &str,
    allowed: bool,
) -> Result<(), String> {
    let mut url = reqwest::Url::parse(&format!("{}v1/permissions/", gateway::base_url()))
        .map_err(|error| format!("Invalid Memo gateway URL: {error}"))?;
    url.path_segments_mut()
        .map_err(|_| "Invalid Memo gateway URL.".to_string())?
        .push(id);
    let response = client
        .post(url)
        .timeout(Duration::from_secs(10))
        .header("x-memo-desktop", "1")
        .header("x-memo-computer-tools", "1")
        .json(&json!({ "allowed": allowed }))
        .send()
        .await
        .map_err(|error| format!("Could not reach the Memo gateway: {error}"))?;
    if !response.status().is_success() {
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        let detail = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|payload| {
                payload
                    .get("detail")
                    .and_then(Value::as_str)
                    .map(str::to_owned)
            })
            .unwrap_or_else(|| format!("Permission response failed ({status})."));
        return Err(detail);
    }
    Ok(())
}

async fn handle_sse_data(
    app: &AppHandle,
    client: &reqwest::Client,
    runtime: &ChatRuntime,
    request_id: &str,
    cancel: &mut watch::Receiver<bool>,
    data: &str,
) -> Step {
    if data == "[DONE]" {
        return Step::Done;
    }
    let payload: Value = match serde_json::from_str(data) {
        Ok(value) => value,
        Err(_) => return Step::Continue,
    };
    if let Some(message) = payload
        .get("error")
        .and_then(|error| error.get("message"))
        .and_then(Value::as_str)
    {
        return Step::Failed(message.to_string());
    }

    match payload.get("object").and_then(Value::as_str) {
        Some("memo.permission_request") => {
            let Some(permission) = payload.get("permission") else {
                return Step::Failed("Gateway returned an empty permission request.".to_string());
            };
            match resolve_permission(app, runtime, permission, cancel).await {
                Ok(Some(allowed)) => {
                    if let Err(message) = post_permission_response(
                        client,
                        permission_field(permission, "id").unwrap_or(""),
                        allowed,
                    )
                    .await
                    {
                        return Step::Failed(message);
                    }
                    Step::Continue
                }
                Ok(None) => Step::Cancelled,
                Err(message) => Step::Failed(message),
            }
        }
        Some("memo.tool_call") => {
            let tool_call = payload.get("tool_call").cloned().unwrap_or(Value::Null);
            let valid = tool_call.get("id").and_then(Value::as_str).is_some()
                && tool_call.get("name").and_then(Value::as_str).is_some()
                && tool_call
                    .get("arguments")
                    .is_some_and(|args| args.is_object());
            if valid {
                if let Some(result) = tool_call.get("result") {
                    if let Some(sign_in) = result.get("memo_sign_in_url").and_then(Value::as_str) {
                        if sign_in.starts_with("https://") {
                            open_external(sign_in);
                        }
                    }
                }
                emit_chat(
                    app,
                    json!({
                        "id": request_id,
                        "type": "tool-call",
                        "toolCall": {
                            "id": tool_call.get("id"),
                            "name": tool_call.get("name"),
                            "arguments": tool_call.get("arguments"),
                            "result": tool_call.get("result"),
                            "isError": tool_call.get("is_error"),
                        },
                    }),
                );
            }
            Step::Continue
        }
        Some("memo.image") => {
            let image = payload.get("image").cloned().unwrap_or(Value::Null);
            let data = image.get("data").and_then(Value::as_str).unwrap_or("");
            let media_type = image
                .get("media_type")
                .and_then(Value::as_str)
                .unwrap_or("");
            if !data.is_empty() && media_type.starts_with("image/") {
                emit_chat(
                    app,
                    json!({
                        "id": request_id,
                        "type": "image",
                        "image": format!("data:{media_type};base64,{data}"),
                        "model": image.get("model"),
                        "prompt": image.get("prompt"),
                    }),
                );
            }
            Step::Continue
        }
        _ => {
            if let Some(content) = payload
                .pointer("/choices/0/delta/content")
                .and_then(Value::as_str)
            {
                if !content.is_empty() {
                    emit_chat(
                        app,
                        json!({ "id": request_id, "type": "delta", "content": content }),
                    );
                }
            }
            Step::Continue
        }
    }
}

async fn stream_chat(
    app: &AppHandle,
    runtime: &ChatRuntime,
    request_id: &str,
    request: &Value,
    cancel: &mut watch::Receiver<bool>,
) -> Outcome {
    let client = reqwest::Client::new();
    let url = format!("{}{}", gateway::base_url(), "/v1/chat/completions");
    let body = json!({
        "model": "codex",
        "memo_agent": request.get("agent").cloned().unwrap_or(Value::Null),
        "messages": request.get("messages").cloned().unwrap_or_else(|| json!([])),
        "stream": true,
    });
    let send = || {
        client
            .post(&url)
            .header("accept", "text/event-stream")
            .header("content-type", "application/json")
            .header("x-memo-desktop", "1")
            .header("x-memo-computer-tools", "1")
            .json(&body)
    };

    let mut response = match send().send().await {
        Ok(response) => response,
        Err(error) => {
            return Outcome::Failed(format!("Could not reach the Memo gateway: {error}"));
        }
    };
    if response.status() == reqwest::StatusCode::BAD_GATEWAY && !cancelled(cancel) {
        let _ = response.chunk().await;
        tokio::time::sleep(Duration::from_millis(350)).await;
        if cancelled(cancel) {
            return Outcome::Cancelled;
        }
        response = match send().send().await {
            Ok(response) => response,
            Err(error) => {
                return Outcome::Failed(format!("Could not reach the Memo gateway: {error}"));
            }
        };
    }
    if !response.status().is_success() {
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        let detail = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|payload| {
                payload
                    .get("detail")
                    .and_then(Value::as_str)
                    .map(str::to_owned)
            })
            .unwrap_or_else(|| format!("Chat API request failed ({status})."));
        return Outcome::Failed(detail);
    }

    let mut byte_stream = response.bytes_stream();
    let mut buffer: Vec<u8> = Vec::new();
    let mut pending_data: Vec<String> = Vec::new();
    let mut step = Step::Continue;
    loop {
        if matches!(step, Step::Done | Step::Cancelled | Step::Failed(_)) {
            break;
        }
        let chunk = tokio::select! {
            _ = cancel.changed() => return Outcome::Cancelled,
            item = byte_stream.next() => item,
        };
        let Some(chunk) = chunk else { break };
        match chunk {
            Ok(bytes) => buffer.extend_from_slice(&bytes),
            Err(error) => return Outcome::Failed(format!("Chat stream failed: {error}")),
        }
        drain_blocks(&mut buffer, |block| {
            if let Some(data) = sse_data(block) {
                pending_data.push(data);
            }
        });
        for data in pending_data.drain(..) {
            step = handle_sse_data(app, &client, runtime, request_id, cancel, &data).await;
            if !matches!(step, Step::Continue) {
                break;
            }
        }
    }
    if matches!(step, Step::Continue) && !buffer.is_empty() {
        if let Some(data) = sse_data(&buffer) {
            step = handle_sse_data(app, &client, runtime, request_id, cancel, &data).await;
        }
    }
    match step {
        Step::Done => Outcome::Done,
        Step::Cancelled => Outcome::Cancelled,
        Step::Failed(message) => Outcome::Failed(message),
        Step::Continue => Outcome::Done,
    }
}

#[tauri::command]
pub fn chat_stream(
    app: AppHandle,
    runtime: State<'_, ChatRuntime>,
    request: Value,
) -> Result<(), String> {
    let request_id = request
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if request_id.is_empty() || !request.get("messages").is_some_and(Value::is_array) {
        if !request_id.is_empty() {
            emit_chat(
                &app,
                json!({ "id": request_id, "type": "error", "message": "Invalid chat request." }),
            );
        }
        return Ok(());
    }

    if let Ok(streams) = runtime.streams.lock() {
        if let Some(existing) = streams.get(&request_id) {
            let _ = existing.send(true);
        }
    }
    let (tx, rx) = watch::channel(false);
    if let Ok(mut streams) = runtime.streams.lock() {
        streams.insert(request_id.clone(), tx.clone());
    }

    let runtime = runtime.inner().clone();
    tauri::async_runtime::spawn(async move {
        let mut cancel = rx;
        let outcome = stream_chat(&app, &runtime, &request_id, &request, &mut cancel).await;
        match outcome {
            Outcome::Done | Outcome::Cancelled => {
                emit_chat(&app, json!({ "id": request_id, "type": "done" }));
            }
            Outcome::Failed(message) => {
                emit_chat(
                    &app,
                    json!({ "id": request_id, "type": "error", "message": message }),
                );
            }
        }
        if let Ok(mut streams) = runtime.streams.lock() {
            if streams
                .get(&request_id)
                .is_some_and(|sender| sender.same_channel(&tx))
            {
                streams.remove(&request_id);
            }
        }
    });
    Ok(())
}

#[tauri::command]
pub fn chat_cancel(runtime: State<'_, ChatRuntime>, request_id: String) -> Result<(), String> {
    if let Ok(streams) = runtime.streams.lock() {
        if let Some(sender) = streams.get(&request_id) {
            let _ = sender.send(true);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn permission_respond(
    runtime: State<'_, ChatRuntime>,
    id: String,
    allowed: bool,
) -> Result<(), String> {
    if let Ok(mut permissions) = runtime.permissions.lock() {
        if let Some(sender) = permissions.remove(&id) {
            let _ = sender.send(allowed);
        }
    }
    Ok(())
}
