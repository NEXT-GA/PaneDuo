mod antigravity;
mod antigravity_daily;
mod codex;

use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};

static CODEX: LazyLock<Mutex<codex::Reader>> = LazyLock::new(Default::default);
static ANTIGRAVITY: Mutex<Option<(Instant, Value)>> = Mutex::new(None);

// Both readers are demand-driven. Opening the panel multiple times must not
// start concurrent scans or flood the local language server.
#[tauri::command]
pub async fn agent_usage(
    window: tauri::WebviewWindow,
    provider: String,
    refresh: bool,
) -> Result<Value, String> {
    if window.label() != "quick" {
        return Err("Invalid usage caller".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let home = std::env::var_os("USERPROFILE")
            .map(PathBuf::from)
            .ok_or("Missing user profile")?;
        match provider.as_str() {
            "codex" => {
                let dir = std::env::var_os("CODEX_HOME")
                    .map(PathBuf::from)
                    .filter(|dir| dir.is_absolute())
                    .unwrap_or_else(|| home.join(".codex"));
                let mut reader = CODEX.lock().map_err(|_| "Usage reader unavailable")?;
                Ok(reader.read(&dir, chrono::Local::now()))
            }
            "antigravity" => {
                let mut cache = ANTIGRAVITY.lock().map_err(|_| "Quota reader unavailable")?;
                if let Some((at, result)) = cache.as_ref() {
                    let ttl = if refresh {
                        2
                    } else if result["status"] == "ok" {
                        55
                    } else {
                        10
                    };
                    if at.elapsed() < Duration::from_secs(ttl)
                        && result["day"] == chrono::Local::now().date_naive().to_string()
                    {
                        return Ok(result.clone());
                    }
                }
                let mut result = antigravity::read(&home);
                let now = chrono::Local::now();
                result["day"] = json!(now.date_naive().to_string());
                if let Some(today) = antigravity_daily::read(&home, now) {
                    result["today"] = today;
                }
                if result["status"] == "ok" {
                    result["asOf"] = json!(chrono::Local::now().timestamp_millis());
                } else if let Some((_, previous)) = cache.as_ref() {
                    // Keep a timestamped last observation while the app is closed.
                    if result["status"] == "offline" && previous["asOf"].is_number() {
                        result["limits"] = previous["limits"].clone();
                        result["asOf"] = previous["asOf"].clone();
                    }
                }
                *cache = Some((Instant::now(), result.clone()));
                Ok(result)
            }
            _ => Err("Unknown usage provider".into()),
        }
    })
    .await
    .map_err(|_| "Usage reader unavailable".to_owned())?
}
