use std::{
    net::{SocketAddr, TcpStream},
    process::{Child, Command, Stdio},
    sync::Arc,
    time::Duration,
};

use futures::{channel::mpsc::UnboundedSender, io::AsyncReadExt};
use gpui::{
    BackgroundExecutor,
    http_client::{AsyncBody, HttpClient, Json, Request},
};
use serde_json::{Value, json};

#[derive(Clone, Debug)]
pub enum StreamUpdate {
    Text(String),
    ToolCall {
        id: String,
        name: String,
        arguments: Value,
        result: Option<Value>,
        is_error: bool,
    },
    Permission {
        id: String,
        command: String,
        cwd: String,
    },
    Image {
        model: String,
        prompt: String,
    },
    Done,
}

fn gateway_port() -> String {
    std::env::var("MEMO_DESKTOP_GATEWAY_PORT").unwrap_or_else(|_| "4010".to_string())
}

pub fn start_if_needed() -> Result<Option<Child>, String> {
    let port = gateway_port();
    let address: SocketAddr = format!("127.0.0.1:{port}")
        .parse()
        .map_err(|error| format!("Invalid gateway port: {error}"))?;
    if TcpStream::connect_timeout(&address, Duration::from_millis(150)).is_ok() {
        return Ok(None);
    }

    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let uv_cache = root.join("apps/desktop-rust/target/uv-cache");
    let child = Command::new("uv")
        .args([
            "run",
            "--directory",
            root.to_str()
                .ok_or_else(|| "Memo repository path is not valid UTF-8".to_string())?,
            "memo",
            "gateway",
            "--host",
            "127.0.0.1",
            "--port",
            &port,
        ])
        .current_dir(root)
        .env("UV_CACHE_DIR", uv_cache)
        .stdin(Stdio::null())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .spawn()
        .map_err(|error| format!("Could not start the Memo gateway with `uv`: {error}"))?;
    Ok(Some(child))
}

pub async fn send_chat(
    client: Arc<dyn HttpClient>,
    executor: BackgroundExecutor,
    agent_name: String,
    messages: Vec<(String, String)>,
    updates: UnboundedSender<StreamUpdate>,
) -> Result<(), String> {
    let port = gateway_port();
    let payload = json!({
        "model": "codex",
        "memo_agent": {
            "name": agent_name,
            "role": "General assistant",
            "instructions": "You are a capable, concise, practical Memo assistant.",
            "cli": "codex",
            "model": "gpt-5.6-luna",
            "color": "#89b4fa",
            "composioEnabled": false,
            "composioUserId": "",
            "composioToolkits": [],
            "computerTarget": "host",
            "permissionMode": "always_ask",
            "allowedComposioTools": [],
            "allowedMcpServers": []
        },
        "messages": messages.into_iter().map(|(role, content)| json!({
            "role": role,
            "content": content
        })).collect::<Vec<_>>(),
        "stream": true
    });

    let mut attempts = 0;
    let response = loop {
        let request = Request::builder()
            .uri(format!("http://127.0.0.1:{port}/v1/chat/completions"))
            .method("POST")
            .header("Content-Type", "application/json")
            .header("X-Memo-Desktop", "1")
            .header("X-Memo-Computer-Tools", "1")
            .body(AsyncBody::from(Json(payload.clone())))
            .map_err(|error| format!("Could not build the chat request: {error}"))?;
        match client.send(request).await {
            Ok(response) => break response,
            Err(error) if attempts < 120 => {
                attempts += 1;
                executor.timer(Duration::from_millis(500)).await;
                if attempts == 120 {
                    return Err(format!("Could not reach the Memo gateway: {error}"));
                }
            }
            Err(error) => return Err(format!("Could not reach the Memo gateway: {error}")),
        }
    };

    let status = response.status();
    let mut body = response.into_body();
    if !status.is_success() {
        let mut bytes = Vec::new();
        body.read_to_end(&mut bytes)
            .await
            .map_err(|error| error.to_string())?;
        let error: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        return Err(error
            .get("detail")
            .and_then(Value::as_str)
            .or_else(|| error.pointer("/error/message").and_then(Value::as_str))
            .unwrap_or("The Memo gateway rejected the chat request.")
            .to_string());
    }

    let mut pending = Vec::new();
    let mut chunk = [0_u8; 4096];
    loop {
        let count = body
            .read(&mut chunk)
            .await
            .map_err(|error| format!("Could not read the Memo gateway stream: {error}"))?;
        if count == 0 {
            break;
        }
        pending.extend_from_slice(&chunk[..count]);
        while let Some(end) = pending.windows(2).position(|pair| pair == b"\n\n") {
            let block = String::from_utf8_lossy(&pending[..end]).into_owned();
            pending.drain(..end + 2);
            let data = block
                .lines()
                .filter_map(|line| line.strip_prefix("data:"))
                .map(str::trim)
                .collect::<Vec<_>>()
                .join("\n");
            if !data.is_empty() && parse_stream_data(&data, &updates).await? {
                return Ok(());
            }
        }
    }
    let _ = updates.unbounded_send(StreamUpdate::Done);
    Ok(())
}

async fn parse_stream_data(
    data: &str,
    updates: &UnboundedSender<StreamUpdate>,
) -> Result<bool, String> {
    if data == "[DONE]" {
        let _ = updates.unbounded_send(StreamUpdate::Done);
        return Ok(true);
    }
    let payload: Value = serde_json::from_str(data)
        .map_err(|error| format!("Invalid Memo gateway event: {error}"))?;
    if let Some(error) = payload.pointer("/error/message").and_then(Value::as_str) {
        return Err(error.to_string());
    }
    match payload.get("object").and_then(Value::as_str) {
        Some("memo.tool_call") => {
            let call = payload.get("tool_call").cloned().unwrap_or(Value::Null);
            let _ = updates.unbounded_send(StreamUpdate::ToolCall {
                id: call
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
                name: call
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("Tool")
                    .to_string(),
                arguments: call.get("arguments").cloned().unwrap_or(Value::Null),
                result: call.get("result").cloned(),
                is_error: call
                    .get("is_error")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
            });
        }
        Some("memo.permission_request") => {
            let permission = payload.get("permission").cloned().unwrap_or(Value::Null);
            let _ = updates.unbounded_send(StreamUpdate::Permission {
                id: permission
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
                command: permission
                    .get("command")
                    .and_then(Value::as_str)
                    .unwrap_or("Run computer action")
                    .to_string(),
                cwd: permission
                    .get("cwd")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
            });
        }
        Some("memo.image") => {
            let image = payload.get("image").cloned().unwrap_or(Value::Null);
            let _ = updates.unbounded_send(StreamUpdate::Image {
                model: image
                    .get("model")
                    .and_then(Value::as_str)
                    .unwrap_or("Image model")
                    .to_string(),
                prompt: image
                    .get("prompt")
                    .and_then(Value::as_str)
                    .unwrap_or("Image generated")
                    .to_string(),
            });
        }
        _ => {
            if let Some(text) = payload
                .pointer("/choices/0/delta/content")
                .and_then(Value::as_str)
                && !text.is_empty()
            {
                let _ = updates.unbounded_send(StreamUpdate::Text(text.to_string()));
            }
        }
    }
    Ok(false)
}

pub async fn respond_permission(
    client: Arc<dyn HttpClient>,
    id: String,
    allowed: bool,
) -> Result<(), String> {
    let port = gateway_port();
    let request = Request::builder()
        .uri(format!("http://127.0.0.1:{port}/v1/permissions/{id}"))
        .method("POST")
        .header("Content-Type", "application/json")
        .header("X-Memo-Desktop", "1")
        .header("X-Memo-Computer-Tools", "1")
        .body(AsyncBody::from(Json(json!({"allowed": allowed}))))
        .map_err(|error| error.to_string())?;
    let response = client
        .send(request)
        .await
        .map_err(|error| error.to_string())?;
    if response.status().is_success() {
        Ok(())
    } else {
        Err(format!(
            "Gateway rejected permission response ({})",
            response.status()
        ))
    }
}
