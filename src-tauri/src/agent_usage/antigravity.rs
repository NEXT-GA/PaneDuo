//! Antigravity Desktop publishes a short-lived local language server in each hub file.
//! Desktop 2.x quota and legacy status formats are both in use. No cloud login or
//! app startup is needed here; never expose the hub descriptor or raw RPC reply.
use chrono::DateTime;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    ffi::c_void,
    fs::{self, File},
    io::Read,
    path::Path,
    ptr::{null, null_mut},
    time::{Duration, Instant},
};
use windows_sys::{
    core::w,
    Win32::{
        Foundation::{CloseHandle, ERROR_INSUFFICIENT_BUFFER},
        NetworkManagement::IpHelper::{
            GetExtendedTcpTable, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_LISTENER,
        },
        Networking::{WinHttp::*, WinSock::AF_INET},
        System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
        },
    },
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Hub {
    pid: u32,
    http_port: Option<u16>,
    https_port: Option<u16>,
    csrf_token: String,
}

fn load_hub(path: &Path) -> Option<Hub> {
    let mut bytes = Vec::new();
    File::open(path)
        .ok()?
        .take(8193)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() > 8192 {
        return None;
    }
    let hub: Hub = serde_json::from_slice(&bytes).ok()?;
    if !(1..=512).contains(&hub.csrf_token.len())
        || !hub.csrf_token.bytes().all(|b| b.is_ascii_graphic())
    {
        return None;
    }
    Some(hub)
}

fn is_language_server(pid: u32) -> bool {
    let mut path = [0u16; 1024];
    let mut len = path.len() as u32;
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return false;
        }
        let ok = QueryFullProcessImageNameW(handle, 0, path.as_mut_ptr(), &mut len);
        CloseHandle(handle);
        if ok == 0 {
            return false;
        }
    }
    let path = String::from_utf16_lossy(&path[..len as usize]).to_ascii_lowercase();
    path.contains(r"\antigravity\")
        && matches!(
            path.rsplit('\\').next(),
            Some(
                "language_server.exe"
                    | "language_server_windows_x64.exe"
                    | "language_server_windows_arm64.exe"
            )
        )
}

// Old hub files survive shutdown. Even a valid PID must own this exact listener
// before we send the local anti-CSRF header. Never probe arbitrary ports.
fn owns_listener(pid: u32, port: u16) -> bool {
    if port < 1024 {
        return false;
    }
    let mut size = 0u32;
    let query = |buf, size| unsafe {
        GetExtendedTcpTable(
            buf,
            size,
            0,
            AF_INET as u32,
            TCP_TABLE_OWNER_PID_LISTENER,
            0,
        )
    };
    if query(null_mut(), &mut size) != ERROR_INSUFFICIENT_BUFFER || !(4..=4_194_304).contains(&size)
    {
        return false;
    }
    let mut table = vec![0u32; (size as usize).div_ceil(4)];
    if query(table.as_mut_ptr().cast(), &mut size) != 0 {
        return false;
    }
    // MIB_TCPTABLE_OWNER_PID: one DWORD count followed by DWORD-aligned records.
    let count = table[0] as usize;
    if count > (table.len() - 1) * 4 / size_of::<MIB_TCPROW_OWNER_PID>() {
        return false;
    }
    let rows = unsafe {
        std::slice::from_raw_parts(table[1..].as_ptr().cast::<MIB_TCPROW_OWNER_PID>(), count)
    };
    rows.iter().any(|r| {
        r.dwOwningPid == pid
            && u16::from_be(r.dwLocalPort as u16) == port
            && (r.dwLocalAddr == 0 || r.dwLocalAddr.to_ne_bytes() == [127, 0, 0, 1])
    })
}

struct Http(*mut c_void);
impl Http {
    fn new(raw: *mut c_void) -> Option<Self> {
        if raw.is_null() {
            None
        } else {
            Some(Self(raw))
        }
    }
    fn option(&self, key: u32, value: u32) -> Option<()> {
        (unsafe { WinHttpSetOption(self.0, key, (&value as *const u32).cast(), 4) } != 0)
            .then_some(())
    }
}
impl Drop for Http {
    fn drop(&mut self) {
        unsafe {
            WinHttpCloseHandle(self.0);
        }
    }
}

fn query(hub: &Hub, port: u16, secure: bool, summary: bool, deadline: Instant) -> Option<Value> {
    if Instant::now() >= deadline || !owns_listener(hub.pid, port) {
        return None;
    }
    let (path, body) = if summary {
        (
            w!("/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary"),
            r#"{"forceRefresh":false}"#,
        )
    } else {
        (
            w!("/exa.language_server_pb.LanguageServerService/GetUserStatus"),
            r#"{"metadata":{"ideName":"antigravity","extensionName":"antigravity"}}"#,
        )
    };
    let headers: Vec<_> = format!(
        "Content-Type: application/json\r\nConnect-Protocol-Version: 1\r\nX-Codeium-Csrf-Token: {}\r\n",
        hub.csrf_token
    ).encode_utf16().collect();
    unsafe {
        let session = Http::new(WinHttpOpen(
            w!("PaneDuo"),
            WINHTTP_ACCESS_TYPE_NO_PROXY,
            null(),
            null(),
            0,
        ))?;
        if WinHttpSetTimeouts(session.0, 200, 300, 400, 1000) == 0 {
            return None;
        }
        let conn = Http::new(WinHttpConnect(session.0, w!("127.0.0.1"), port, 0))?;
        let req = Http::new(WinHttpOpenRequest(
            conn.0,
            w!("POST"),
            path,
            null(),
            null(),
            null(),
            if secure { WINHTTP_FLAG_SECURE } else { 0 },
        ))?;
        req.option(
            WINHTTP_OPTION_DISABLE_FEATURE,
            WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_AUTHENTICATION | WINHTTP_DISABLE_COOKIES,
        )?;
        if secure {
            // The desktop server uses a self-signed localhost certificate. Only
            // this single, process-verified loopback request gets these flags.
            req.option(
                WINHTTP_OPTION_SECURITY_FLAGS,
                SECURITY_FLAG_IGNORE_UNKNOWN_CA | SECURITY_FLAG_IGNORE_CERT_CN_INVALID,
            )?;
        }
        let len = body.len() as u32;
        if WinHttpSendRequest(
            req.0,
            headers.as_ptr(),
            headers.len() as u32,
            body.as_ptr().cast(),
            len,
            len,
            0,
        ) == 0
            || WinHttpReceiveResponse(req.0, null_mut()) == 0
        {
            return None;
        }
        let mut status = 0u32;
        let mut size = 4u32;
        if WinHttpQueryHeaders(
            req.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            null(),
            (&mut status as *mut u32).cast(),
            &mut size,
            null_mut(),
        ) == 0
            || status != 200
        {
            return None;
        }
        let mut reply = Vec::new();
        let mut buffer = [0u8; 8192];
        while Instant::now() < deadline {
            let mut n = 0;
            if WinHttpReadData(
                req.0,
                buffer.as_mut_ptr().cast(),
                buffer.len() as u32,
                &mut n,
            ) == 0
            {
                return None;
            }
            if n == 0 {
                return serde_json::from_slice(&reply).ok();
            }
            if reply.len() + n as usize > 1024 * 1024 {
                return None;
            }
            reply.extend_from_slice(&buffer[..n as usize]);
        }
    }
    None
}

fn reset_ms(value: &Value) -> Option<i64> {
    let ms = if let Some(s) = value
        .as_str()
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
    {
        s.timestamp_millis()
    } else {
        let seconds = value.get("seconds").unwrap_or(value);
        let epoch = seconds
            .as_i64()
            .or_else(|| seconds.as_str()?.parse::<i64>().ok())?;
        if epoch >= 1_000_000_000_000 {
            epoch
        } else {
            epoch.checked_mul(1000)?
        }
    };
    (1_000_000_000_000..=253_402_300_799_999)
        .contains(&ms)
        .then_some(ms)
}

fn window(bucket: &Value) -> Option<u32> {
    for key in ["window", "bucketId", "displayName"] {
        let s = bucket[key].as_str().unwrap_or("").to_ascii_lowercase();
        if s.contains("weekly") || s.contains("每周") || s == "7d" {
            return Some(10080);
        }
        if s.contains("daily") || s.contains("每日") || s == "24h" {
            return Some(1440);
        }
        if s == "5h"
            || s.ends_with("-5h")
            || s.contains("5-hour")
            || s.contains("5 hour")
            || s.contains("5 小时")
            || s == "five-hour"
        {
            return Some(300);
        }
    }
    None
}

fn add_limit(out: &mut Vec<Value>, label: &str, item: &Value) {
    if item["disabled"] == true || out.len() >= 32 {
        return;
    }
    let field = |name: &str| item.get(name).or_else(|| item["remaining"].get(name));
    let used = field("remainingFraction")
        .and_then(Value::as_f64)
        .filter(|v| (0.0..=1.0).contains(v))
        .map(|v| ((1.0 - v) * 10000.0).round() / 100.0);
    let reset = field("resetTime").and_then(reset_ms);
    if used.is_none() && reset.is_none() {
        return;
    }
    let mut row = json!({"label":label.chars().take(60).collect::<String>(), "usedPercent":used, "resetsAt":reset});
    if let Some(minutes) = window(item) {
        row["windowMinutes"] = json!(minutes);
    }
    if !out.contains(&row) {
        out.push(row);
    }
}

fn gemini(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    name.contains("gemini") && !name.contains("claude") && !name.contains("gpt")
}

fn parse(reply: &Value) -> Option<Value> {
    let mut limits = Vec::new();
    let payload = reply.get("response").unwrap_or(reply);
    for group in payload["groups"].as_array().into_iter().flatten() {
        let label = group["displayName"].as_str().unwrap_or("");
        for bucket in group["buckets"].as_array().into_iter().flatten() {
            let id = bucket["bucketId"]
                .as_str()
                .unwrap_or("")
                .to_ascii_lowercase();
            if id.contains("claude") || id.contains("gpt") {
                continue;
            }
            if gemini(label) {
                add_limit(
                    &mut limits,
                    label.strip_suffix(" Models").unwrap_or(label),
                    bucket,
                );
            } else if id.starts_with("gemini-") {
                add_limit(&mut limits, "Gemini", bucket);
            }
        }
    }
    let status = &payload["userStatus"];
    if limits.is_empty() {
        for model in status["cascadeModelConfigData"]["clientModelConfigs"]
            .as_array()
            .into_iter()
            .flatten()
        {
            let label = model["label"]
                .as_str()
                .or_else(|| model["displayName"].as_str())
                .unwrap_or("");
            if gemini(label) {
                add_limit(&mut limits, label, &model["quotaInfo"]);
            }
        }
    }
    if limits.is_empty() {
        return None;
    }
    limits.sort_by_key(|row| row["windowMinutes"].as_u64().unwrap_or(u64::MAX));
    let mut result = json!({"status":"ok", "limits":limits});
    if let Some(plan) = status["userTier"]["name"]
        .as_str()
        .or_else(|| status["planStatus"]["planInfo"]["planName"].as_str())
    {
        result["plan"] = json!(plan.chars().take(48).collect::<String>());
    }
    Some(result)
}

pub(super) fn read(home: &Path) -> Value {
    let root = home.join(".gemini/antigravity");
    let empty = |status: &str| json!({"status":status,"limits":[]});
    if !root.is_dir() {
        return empty("missing");
    }
    let Ok(entries) = fs::read_dir(root.join("daemon")) else {
        return empty("offline");
    };
    let mut paths: Vec<_> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name();
            let name = name.to_str()?;
            if !name.starts_with("hub_")
                || !name.ends_with(".json")
                || !entry.file_type().ok()?.is_file()
            {
                return None;
            }
            Some((entry.metadata().ok()?.modified().ok()?, entry.path()))
        })
        .collect();
    paths.sort_unstable_by_key(|(time, _)| std::cmp::Reverse(*time));
    let deadline = Instant::now() + Duration::from_secs(6);
    let mut state = "offline";
    for (_, path) in paths.iter().take(24) {
        if Instant::now() >= deadline {
            break;
        }
        let Some(hub) = load_hub(path) else {
            continue;
        };
        if !is_language_server(hub.pid) {
            continue;
        }
        state = "unavailable";
        for summary in [true, false] {
            let attempt = Instant::now();
            for (port, secure) in [(hub.http_port, false), (hub.https_port, true)] {
                let Some(port) = port else {
                    continue;
                };
                if let Some(response) = query(&hub, port, secure, summary, deadline) {
                    if let Some(data) = parse(&response) {
                        return data;
                    }
                    break;
                }
                // A slow quota RPC can leave the status cache perfectly usable.
                // Don't repeat the same slow RPC over another transport.
                if attempt.elapsed() >= Duration::from_millis(900) {
                    break;
                }
            }
        }
    }
    empty(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "Opt-in read of this user's running Antigravity Desktop quota"]
    fn local_smoke() {
        let home = std::env::var_os("USERPROFILE").expect("USERPROFILE");
        let report = read(Path::new(&home));
        println!(
            "{}",
            json!({
                "status":report["status"], "limits":report["limits"], "plan":report["plan"]
            })
        );
        assert_eq!(report["status"], "ok", "Live quota is not available");
        assert!(report["limits"]
            .as_array()
            .is_some_and(|rows| !rows.is_empty()));
    }

    #[test]
    #[ignore = "Opens an ephemeral, loopback-only test listener"]
    fn local_transport() {
        use std::{io::Write, net::TcpListener, thread};
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let hub = Hub {
            pid: std::process::id(),
            http_port: Some(port),
            https_port: None,
            csrf_token: "local-test".to_owned(),
        };
        assert!(owns_listener(hub.pid, port));
        assert!(!owns_listener(0, port));
        let server = thread::spawn(move || {
            let (mut client, _) = listener.accept().unwrap();
            client
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut request = Vec::new();
            let mut chunk = [0u8; 2048];
            while !request.ends_with(br#"{"forceRefresh":false}"#) {
                let size = client.read(&mut chunk).unwrap();
                assert!(size > 0 && request.len() < 8192);
                request.extend_from_slice(&chunk[..size]);
            }
            let request = std::str::from_utf8(&request).unwrap().to_ascii_lowercase();
            assert!(request.starts_with(
                "post /exa.language_server_pb.languageserverservice/retrieveuserquotasummary "
            ));
            assert!(request.contains("x-codeium-csrf-token: local-test\r\n"));
            let body = r#"{"groups":[{"displayName":"Gemini","buckets":[{"window":"5h","remainingFraction":0.7}]}]}"#;
            write!(client,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
        });
        let reply = query(
            &hub,
            port,
            false,
            true,
            Instant::now() + Duration::from_secs(3),
        )
        .unwrap();
        server.join().unwrap();
        assert_eq!(parse(&reply).unwrap()["limits"][0]["usedPercent"], 30.0);
    }

    #[test]
    fn parses_both_summary_shapes_and_keeps_only_gemini() {
        let data = parse(&json!({"response":{"groups":[
            {"displayName":"Gemini Models","buckets":[
                {"bucketId":"gemini-weekly","remaining":{"remainingFraction":0.8,"resetTime":"2026-12-10T08:00:00+08:00"}},
                {"window":"5h","remainingFraction":0.0,"resetTime":"2026-12-10T00:00:00Z"},
                {"disabled":true,"remainingFraction":0.5}
            ]},
            {"displayName":"Claude and GPT models","buckets":[{"remainingFraction":0.1}]}
        ]}})).unwrap();
        let rows = data["limits"].as_array().unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["windowMinutes"], 300);
        assert_eq!(rows[0]["usedPercent"], 100.0);
        assert_eq!(rows[1]["windowMinutes"], 10080);
        assert_eq!(rows[1]["usedPercent"], 20.0);
        assert_eq!(rows[0]["resetsAt"], 1796860800000_i64);
        assert_eq!(rows[1]["resetsAt"], rows[0]["resetsAt"]);
    }

    #[test]
    fn missing_usage_is_not_exhaustion_and_unknown_window_is_not_inferred() {
        let data = parse(
            &json!({"userStatus":{"cascadeModelConfigData":{"clientModelConfigs":[
                {"label":"Gemini Flash","quotaInfo":{"resetTime":1796860800}},
                {"label":"Gemini Pro","quotaInfo":{"remainingFraction":1.2,"resetTime":"bad"}},
                {"label":"Claude","quotaInfo":{"remainingFraction":0.2}}
            ]}}}),
        )
        .unwrap();
        assert_eq!(
            data["limits"],
            json!([{"label":"Gemini Flash","usedPercent":null,"resetsAt":1796860800000_i64}])
        );
        assert!(parse(&json!({"response":{"groups":[]}})).is_none());
    }
}
