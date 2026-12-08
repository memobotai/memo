use super::gateway;
use reqwest::{Method, StatusCode, Url};
use serde_json::Value;
use tauri::command;

async fn request(method: Method, url: Url, body: Option<Value>) -> Result<Value, String> {
    let client = reqwest::Client::new();
    let mut request = client
        .request(method, url)
        .timeout(std::time::Duration::from_secs(30));
    if let Some(body) = body {
        request = request.json(&body);
    }
    let response = request
        .send()
        .await
        .map_err(|error| format!("Could not reach the Memo gateway: {error}"))?;
    let status = response.status();
    let text = response
        .text()
        .await
        .map_err(|error| format!("Could not read the Memo gateway response: {error}"))?;
    let payload = if text.is_empty() {
        Value::Null
    } else {
        serde_json::from_str(&text).unwrap_or(Value::Null)
    };
    if !status.is_success() {
        return Err(gateway_error(status, &payload));
    }
    Ok(payload)
}

fn endpoint(path: &str) -> Result<Url, String> {
    Url::parse(&format!("{}{path}", gateway::base_url()))
        .map_err(|error| format!("Invalid Memo gateway URL: {error}"))
}

fn agent_endpoint(agent_id: &str) -> Result<Url, String> {
    if agent_id.trim().is_empty() {
        return Err("Agent id must not be empty.".to_string());
    }
    let mut url = endpoint("/v1/agents")?;
    url.path_segments_mut()
        .map_err(|_| "Invalid Memo gateway URL.".to_string())?
        .push(agent_id);
    Ok(url)
}

fn gateway_error(status: StatusCode, payload: &Value) -> String {
    payload
        .get("detail")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .unwrap_or_else(|| format!("Memo gateway request failed ({status})."))
}

#[command]
pub(super) async fn agents_list() -> Result<Vec<Value>, String> {
    let payload = request(Method::GET, endpoint("/v1/agents")?, None).await?;
    payload
        .get("data")
        .and_then(Value::as_array)
        .cloned()
        .ok_or_else(|| "The Memo gateway returned an invalid agent list.".to_string())
}

#[command]
pub(super) async fn agents_backends() -> Result<Vec<Value>, String> {
    let payload = request(Method::GET, endpoint("/v1/cli-backends")?, None).await?;
    payload
        .get("data")
        .and_then(Value::as_array)
        .cloned()
        .ok_or_else(|| "The Memo gateway returned an invalid runtime list.".to_string())
}

#[command]
pub(super) async fn agents_create(agent: Value) -> Result<Value, String> {
    request(Method::POST, endpoint("/v1/agents")?, Some(agent)).await
}

#[command]
pub(super) async fn agents_update(agent_id: String, changes: Value) -> Result<Value, String> {
    request(Method::PATCH, agent_endpoint(&agent_id)?, Some(changes)).await
}

#[command]
pub(super) async fn agents_delete(agent_id: String) -> Result<(), String> {
    request(Method::DELETE, agent_endpoint(&agent_id)?, None).await?;
    Ok(())
}

#[command]
pub(super) async fn models_catalog() -> Result<Vec<String>, String> {
    let payload = request(Method::GET, endpoint("/v1/models")?, None).await?;
    Ok(payload
        .get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|model| model.get("id").and_then(Value::as_str))
        .filter(|id| id.contains('/'))
        .map(str::to_owned)
        .collect())
}
