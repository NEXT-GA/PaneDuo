use super::*;
use chrono::Local;
use std::{thread, time::Duration};

#[link(name = "PowrProf")]
extern "system" {
    fn SetSuspendState(hibernate: u8, force: u8, disable_wake: u8) -> u8;
}
struct Timer {
    kind: String,
    at: i64,
    worker: thread::Thread,
}
static TIMER: Mutex<Option<Timer>> = Mutex::new(None);
static FAILED: Mutex<bool> = Mutex::new(false);
fn valid(kind: &str, minutes: u32) -> bool {
    matches!(kind, "sleep" | "shutdown") && (1..=1440).contains(&minutes)
}
fn execute(kind: &str) -> bool {
    if kind == "sleep" {
        return unsafe { SetSuspendState(0, 0, 0) != 0 };
    }
    if kind != "shutdown" {
        return false;
    }
    let Some(root) = std::env::var_os("SystemRoot") else {
        return false;
    };
    Command::new(PathBuf::from(root).join("System32/shutdown.exe"))
        .args(["/s", "/t", "0"])
        .creation_flags(0x08000000)
        .status()
        .is_ok_and(|s| s.success())
}
#[tauri::command]
pub fn power_timer(
    window: tauri::WebviewWindow,
    action: String,
    minutes: u32,
) -> Result<Value, String> {
    if window.label() != "power-panel" && !(window.label() == "quick" && action == "status") {
        return Err("Invalid caller".into());
    }
    let mut state = TIMER.lock().unwrap();
    if action == "cancel" {
        if let Some(t) = state.take() {
            t.worker.unpark()
        }
        *FAILED.lock().unwrap() = false;
    } else if action != "status" {
        if !valid(&action, minutes) || state.is_some() {
            return Err("Invalid timer".into());
        }
        let at = Local::now().timestamp_millis() + i64::from(minutes) * 60000;
        let worker = thread::spawn(move || loop {
            let mut current = TIMER.lock().unwrap();
            if !current
                .as_ref()
                .is_some_and(|t| t.worker.id() == thread::current().id())
            {
                break;
            }
            let delay = at - Local::now().timestamp_millis();
            if delay <= 0 {
                let timer = current.take().unwrap();
                drop(current);
                if delay < -60000 || !execute(&timer.kind) {
                    *FAILED.lock().unwrap() = true;
                }
                break;
            }
            drop(current);
            thread::park_timeout(Duration::from_millis(delay.min(30000) as u64));
        });
        *FAILED.lock().unwrap() = false;
        *state = Some(Timer {
            kind: action,
            at,
            worker: worker.thread().clone(),
        });
    }
    Ok(match state.as_ref() {
        Some(t) => json!({"kind":t.kind,"at":t.at}),
        None => json!({"failed":*FAILED.lock().unwrap()}),
    })
}

#[test]
fn power_timer_requires_explicit_valid_action() {
    assert!(valid("sleep", 1) && valid("shutdown", 1440));
    assert!(!valid("shutdown", 0) && !valid("sleep", 1441) && !valid("restart", 10));
}
