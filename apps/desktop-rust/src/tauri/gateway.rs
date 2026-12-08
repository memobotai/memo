use serde::Serialize;
use std::{
    net::{SocketAddr, TcpStream},
    process::{Child, Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::State;

#[derive(Default)]
pub(super) struct GatewayProcess {
    child: Mutex<Option<Child>>,
    error: Mutex<Option<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct GatewayStatus {
    state: &'static str,
    running: bool,
    latency_ms: Option<u64>,
    message: Option<String>,
}

impl GatewayProcess {
    pub(super) fn start(&self) -> Result<(), String> {
        let mut child = self
            .child
            .lock()
            .map_err(|_| "Gateway process state is unavailable".to_string())?;
        if let Some(running) = child.as_mut() {
            if running
                .try_wait()
                .map_err(|error| error.to_string())?
                .is_none()
            {
                return Ok(());
            }
        }
        *child = None;

        let port = gateway_port();
        let address: SocketAddr = format!("127.0.0.1:{port}")
            .parse()
            .map_err(|error| format!("Invalid Memo gateway port: {error}"))?;
        if TcpStream::connect_timeout(&address, Duration::from_millis(150)).is_ok() {
            self.clear_error();
            return Ok(());
        }

        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let uv_cache = root.join("apps/desktop-rust/target/uv-cache");
        let root_string = root
            .to_str()
            .ok_or_else(|| "Memo repository path is not valid UTF-8".to_string())?;
        let process = Command::new("uv")
            .args([
                "run",
                "--directory",
                root_string,
                "memo",
                "gateway",
                "--host",
                "127.0.0.1",
                "--port",
                &port,
            ])
            .current_dir(&root)
            .env("UV_CACHE_DIR", uv_cache)
            .stdin(Stdio::null())
            .stdout(Stdio::inherit())
            .stderr(Stdio::inherit())
            .spawn()
            .map_err(|error| format!("Could not start the Memo gateway with `uv`: {error}"))?;
        *child = Some(process);
        self.clear_error();
        Ok(())
    }

    pub(super) fn remember_error(&self, error: String) {
        if let Ok(mut current) = self.error.lock() {
            *current = Some(error);
        }
    }

    fn clear_error(&self) {
        if let Ok(mut current) = self.error.lock() {
            *current = None;
        }
    }

    fn status(&self) -> GatewayStatus {
        let address = format!("127.0.0.1:{}", gateway_port()).parse::<SocketAddr>();
        let started = Instant::now();
        let connected = address
            .ok()
            .and_then(|address| {
                TcpStream::connect_timeout(&address, Duration::from_millis(150)).ok()
            })
            .is_some();
        let latency = connected.then(|| started.elapsed().as_millis() as u64);
        let process_exited = self
            .child
            .lock()
            .ok()
            .and_then(|mut child| {
                child
                    .as_mut()
                    .and_then(|process| process.try_wait().ok())
                    .flatten()
            })
            .is_some();
        let message = self
            .error
            .lock()
            .ok()
            .and_then(|error| error.clone())
            .or_else(|| {
                (process_exited && !connected)
                    .then(|| "The Memo gateway process exited during startup.".to_string())
            });
        GatewayStatus {
            state: if connected {
                "online"
            } else if message.is_some() {
                "error"
            } else {
                "connecting"
            },
            running: connected,
            latency_ms: latency,
            message,
        }
    }

    pub(super) fn stop(&self) {
        if let Ok(mut child) = self.child.lock() {
            if let Some(mut child) = child.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

pub(super) fn base_url() -> String {
    format!("http://127.0.0.1:{}", gateway_port())
}

fn gateway_port() -> String {
    std::env::var("MEMO_DESKTOP_GATEWAY_PORT").unwrap_or_else(|_| "4010".to_string())
}

#[tauri::command]
pub(super) fn gateway_status(gateway: State<'_, GatewayProcess>) -> GatewayStatus {
    gateway.status()
}

#[tauri::command]
pub(super) fn gateway_restart(gateway: State<'_, GatewayProcess>) -> Result<(), String> {
    gateway.stop();
    match gateway.start() {
        Ok(()) => Ok(()),
        Err(error) => {
            gateway.remember_error(error.clone());
            Err(error)
        }
    }
}
