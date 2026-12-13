//! Only aggregate token events and model names. Never retain prompts or raw rollouts.
use chrono::{DateTime, Local, NaiveDate, Timelike};
use memchr::{memmem, memrchr};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    time::SystemTime,
};

#[derive(Default)]
pub(super) struct Reader {
    day: Option<(NaiveDate, i32)>,
    files: HashMap<PathBuf, Rollout>,
}

#[derive(Default)]
struct Rollout {
    offset: u64,
    modified: Option<SystemTime>,
    last_total: Option<u64>,
    model: String,
    quota: Option<(i64, Value)>,
    today: Stats,
}

struct Stats {
    total: u64,
    input: u64,
    cached: u64,
    output: u64,
    reasoning: u64,
    models: BTreeMap<String, u64>,
    buckets: [u64; 96],
}

impl Default for Stats {
    fn default() -> Self {
        Self {
            total: 0,
            input: 0,
            cached: 0,
            output: 0,
            reasoning: 0,
            models: BTreeMap::new(),
            buckets: [0; 96],
        }
    }
}

impl Stats {
    fn merge(&mut self, other: &Stats) {
        self.total += other.total;
        self.input += other.input;
        self.cached += other.cached;
        self.output += other.output;
        self.reasoning += other.reasoning;
        for (name, count) in &other.models {
            *self.models.entry(name.clone()).or_default() += count;
        }
        for (sum, bucket) in self.buckets.iter_mut().zip(other.buckets) {
            *sum += bucket;
        }
    }
}

// Archive files can move between directories. Enumerate shallow rollout trees by
// modification time, since today's requests may belong to a months-old thread.
fn collect(root: &Path, depth: u8, out: &mut Vec<(SystemTime, PathBuf, u64)>) -> io::Result<()> {
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        let ft = entry.file_type()?;
        let path = entry.path();
        if ft.is_dir() && depth > 0 {
            collect(&path, depth - 1, out)?;
        } else if ft.is_file()
            && path.extension().is_some_and(|s| s == "jsonl")
            && entry.file_name().to_string_lossy().starts_with("rollout-")
        {
            // Windows directory entries may report the pre-write size until
            // the writer closes its handle. Query the live file itself.
            let meta = fs::metadata(&path)?;
            out.push((meta.modified()?, path, meta.len()));
        }
    }
    Ok(())
}

impl Reader {
    pub(super) fn read(&mut self, home: &Path, now: DateTime<Local>) -> Value {
        let date = now.date_naive();
        let key = (date, now.offset().local_minus_utc());
        if self.day != Some(key) {
            self.day = Some(key);
            self.files.clear();
        }
        let mut files = Vec::new();
        let mut partial = false;
        let mut found = false;
        for name in ["sessions", "archived_sessions"] {
            let dir = home.join(name);
            match collect(&dir, 3, &mut files) {
                Ok(_) => found = true,
                Err(e) if e.kind() == io::ErrorKind::NotFound && !dir.exists() => (),
                Err(_) => partial = true,
            }
        }
        if !found && files.is_empty() {
            return json!({"status":if partial {"unavailable"} else {"missing"}, "limits":[]});
        }
        files.sort_unstable_by_key(|(time, _, _)| std::cmp::Reverse(*time));
        let mut total = Stats::default();
        let mut sessions = 0;
        let mut latest = None;
        let mut next = HashMap::new();
        let mut seen = std::collections::HashSet::new();
        for (modified, path, len) in files {
            let stamp = DateTime::<Local>::from(modified);
            // A previous-day observation can still describe the active weekly limit.
            if stamp.date_naive() < date
                && (latest.is_some() || now.signed_duration_since(stamp).num_days() > 7)
            {
                break;
            }
            if !seen.insert(path.file_name().unwrap().to_owned()) {
                continue;
            }
            let mut file = self.files.remove(&path).unwrap_or_default();
            if file.modified != Some(modified) || len != file.offset {
                if file.offset >= len || file.modified.is_some_and(|m| m > modified) {
                    file = Rollout::default();
                }
                if file.update(&path, len, date).is_err() {
                    partial = true;
                } else {
                    file.modified = Some(modified);
                }
            }
            if file.today.total > 0 {
                sessions += 1;
                total.merge(&file.today);
            }
            if let Some((at, q)) = &file.quota {
                if latest.as_ref().is_none_or(|(t, _)| at > t) {
                    latest = Some((*at, q.clone()));
                }
            }
            next.insert(path, file);
        }
        self.files = next;
        let mut data = latest
            .map(|(_, q)| q)
            .unwrap_or_else(|| json!({"limits":[]}));
        data["status"] = json!(if partial && sessions == 0 && data["limits"] == json!([]) {
            "unavailable"
        } else {
            "ok"
        });
        data["today"] = json!({
            "date":date.to_string(), "total":total.total, "input":total.input, "cached":total.cached,
            "output":total.output, "reasoning":total.reasoning, "sessions":sessions, "partial":partial,
            "models":total.models, "buckets":total.buckets.as_slice(),
        });
        data
    }
}

fn quota(at: i64, limits: &Value) -> Option<Value> {
    if limits
        .get("limit_id")
        .and_then(Value::as_str)
        .is_some_and(|id| id != "codex")
    {
        return None;
    }
    let mut windows = Vec::new();
    for name in ["primary", "secondary"] {
        let item = &limits[name];
        let used = item["used_percent"]
            .as_f64()
            .filter(|p| (0.0..=100.0).contains(p));
        let reset = item["resets_at"]
            .as_i64()
            .and_then(|t| t.checked_mul(1000))
            .filter(|t| (1_000_000_000_000..=253_402_300_799_999).contains(t));
        if used.is_none() && reset.is_none() {
            continue;
        }
        windows.push(json!({"windowMinutes":item["window_minutes"].as_u64(),
            "usedPercent":used, "resetsAt":reset}));
    }
    if windows.is_empty() {
        return None;
    }
    let plan = limits["plan_type"].as_str().filter(|s| s.len() <= 32);
    Some(json!({"plan":plan,"asOf":at,"limits":windows}))
}

enum Event {
    Model(String),
    Tokens(DateTime<Local>, Value),
}

fn parse(line: &[u8]) -> Option<Event> {
    // Avoid JSON decoding chat text, embedded media and tool responses.
    if memmem::find(line, b"\"token_count\"").is_none()
        && memmem::find(line, b"\"turn_context\"").is_none()
    {
        return None;
    }
    let mut record: Value = serde_json::from_slice(line).ok()?;
    let body = record.get_mut("payload")?.take();
    match record["type"].as_str()? {
        "turn_context" => Some(Event::Model(
            body["model"].as_str()?.chars().take(72).collect(),
        )),
        "event_msg" if body["type"] == "token_count" => {
            let at = DateTime::parse_from_rfc3339(record["timestamp"].as_str()?).ok()?;
            Some(Event::Tokens(at.with_timezone(&Local), body))
        }
        _ => None,
    }
}

impl Rollout {
    // Read from the tail to the last pre-midnight cumulative sample on first
    // open, then just the new complete lines. A single screenshot may be >10 MB.
    fn update(&mut self, path: &Path, len: u64, date: NaiveDate) -> io::Result<()> {
        const BLOCK: usize = 256 * 1024;
        const MAX_RECORD: usize = 128 * 1024;
        let mut file = File::open(path)?;
        let mut bytes = vec![0; BLOCK + MAX_RECORD];
        let mut end = len;
        let mut suffix = 0;
        let mut events = Vec::new();
        let mut committed = None;
        'blocks: while end > self.offset {
            let size = (end - self.offset).min(BLOCK as u64) as usize;
            end -= size as u64;
            file.seek(SeekFrom::Start(end))?;
            file.read_exact(&mut bytes[..size])?;
            if size < BLOCK && suffix != 0 {
                bytes.copy_within(BLOCK..BLOCK + suffix, size);
            }
            let mut line_end = size + suffix;
            if committed.is_none() {
                let Some(pos) = memrchr(b'\n', &bytes[..size]) else {
                    continue;
                };
                committed = Some(end + pos as u64 + 1);
                line_end = pos;
            }
            loop {
                let prev = memrchr(b'\n', &bytes[..line_end]);
                let start = prev.map_or(0, |i| i + 1);
                if prev.is_none() && end != self.offset {
                    suffix = line_end.min(MAX_RECORD);
                    bytes.copy_within(0..suffix, BLOCK);
                    break;
                }
                if line_end - start <= MAX_RECORD {
                    if let Some(event) = parse(&bytes[start..line_end]) {
                        let baseline = matches!(&event, Event::Tokens(at, p) if at.date_naive() < date
                            && p["info"]["total_token_usage"]["total_tokens"].is_u64());
                        events.push(event);
                        if baseline {
                            break 'blocks;
                        }
                    }
                }
                let Some(i) = prev else {
                    break;
                };
                line_end = i;
            }
        }
        for event in events.into_iter().rev() {
            match event {
                Event::Model(model) => self.model = model,
                Event::Tokens(at, payload) => self.record(date, at, &payload),
            }
        }
        if let Some(pos) = committed {
            self.offset = pos;
        }
        Ok(())
    }

    fn record(&mut self, date: NaiveDate, at: DateTime<Local>, body: &Value) {
        let ms = at.timestamp_millis();
        if let Some(snapshot) = quota(ms, &body["rate_limits"]) {
            self.quota = Some((ms, snapshot));
        }
        let info = &body["info"];
        let cumulative = info["total_token_usage"]["total_tokens"].as_u64();
        // Quota-only changes can repeat nonzero last_token_usage. A fork may
        // inherit a large cumulative counter, so never charge it as one request.
        if let Some(n) = cumulative {
            if self.last_total.replace(n) == Some(n) {
                return;
            }
        }
        if at.date_naive() != date {
            return;
        }
        let item = &info["last_token_usage"];
        let count = |key: &str| {
            item[key]
                .as_u64()
                .filter(|n| *n <= u32::MAX as u64)
                .unwrap_or(0)
        };
        let input = count("input_tokens");
        let output = count("output_tokens");
        let total = count("total_tokens").max(input + output);
        if total == 0 || input + output == 0 {
            return;
        }
        let stats = &mut self.today;
        stats.total += total;
        stats.input += input;
        stats.output += output;
        stats.cached += count("cached_input_tokens").min(input);
        stats.reasoning += count("reasoning_output_tokens").min(output);
        let model = if self.model.is_empty() {
            "Codex"
        } else {
            &self.model
        };
        *stats.models.entry(model.to_owned()).or_default() += total;
        stats.buckets[(at.num_seconds_from_midnight() / 900) as usize] += total;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    fn sample(at: DateTime<Local>, cumulative: u64, used: u8) -> String {
        json!({"timestamp":at.to_rfc3339(),"type":"event_msg","payload":{
            "type":"token_count","info":{"total_token_usage":{"total_tokens":cumulative},
            "last_token_usage":{"input_tokens":90,"cached_input_tokens":72,"output_tokens":10,
            "reasoning_output_tokens":3,"total_tokens":100}},
            "rate_limits":{"limit_id":"codex","primary":{"window_minutes":300,"used_percent":used,
            "resets_at":1800000000},"secondary":{"window_minutes":10080,"used_percent":22,"resets_at":1800010000}}
        }}).to_string()
    }

    #[test]
    fn daily_rollouts_handle_partial_appends_duplicates_archives_and_new_days() {
        let now = Local::now();
        let dir = std::env::temp_dir().join(format!(
            "paneduo-usage-{}-{}",
            std::process::id(),
            now.timestamp_micros()
        ));
        let archive = dir.join("archived_sessions");
        let sessions = dir.join("sessions/2024/01/01");
        fs::create_dir_all(&archive).unwrap();
        fs::create_dir_all(&sessions).unwrap();
        let path = sessions.join("rollout-test.jsonl");
        let mut file = File::create(&path).unwrap();
        let last = sample(now, 900_200, 51);
        writeln!(
            file,
            "{}",
            sample(now - chrono::Duration::days(1), 900_000, 40)
        )
        .unwrap();
        writeln!(file, "{}", sample(now, 900_000, 41)).unwrap();
        writeln!(
            file,
            "{}",
            json!({"type":"turn_context","payload":{"model":"sample"}})
        )
        .unwrap();
        writeln!(file, "{}", sample(now, 900_100, 45)).unwrap();
        writeln!(file, "{}", sample(now, 900_100, 46)).unwrap();
        writeln!(file, "{}", "_".repeat(600_000)).unwrap();
        write!(file, "{}", &last[..56]).unwrap();
        let mut reader = Reader::default();
        let first = reader.read(&dir, now);
        assert_eq!(
            first["today"]["total"],
            100,
            "files: {:?}, snapshot: {}",
            reader
                .files
                .values()
                .map(|r| (r.offset, r.last_total, r.modified))
                .collect::<Vec<_>>(),
            first
        );
        assert_eq!(first["today"]["models"]["sample"], 100);
        assert_eq!(first["limits"][0]["usedPercent"], 46.0);
        assert_eq!(first["limits"][1]["resetsAt"], 1800010000000_i64);
        assert_eq!(first, reader.read(&dir, now));
        writeln!(file, "{}", &last[56..]).unwrap();
        drop(file);
        let second = reader.read(&dir, now);
        assert_eq!(second["today"]["total"], 200);
        assert_eq!(second["today"]["cached"], 144);
        assert_eq!(second["today"]["sessions"], 1);
        assert_eq!(second["limits"][0]["usedPercent"], 51.0);
        let archived = archive.join("rollout-test.jsonl");
        fs::rename(&path, &archived).unwrap();
        assert_eq!(reader.read(&dir, now), second);
        let tomorrow = reader.read(&dir, now + chrono::Duration::days(1));
        assert_eq!(tomorrow["today"]["total"], 0);
        assert_eq!(tomorrow["limits"], second["limits"]);
        fs::remove_file(archived).unwrap();
        for folder in [
            archive,
            sessions,
            dir.join("sessions/2024/01"),
            dir.join("sessions/2024"),
            dir.join("sessions"),
            dir,
        ] {
            fs::remove_dir(folder).unwrap();
        }
    }

    #[test]
    fn other_pools_do_not_replace_codex_or_make_up_reset_times() {
        assert!(quota(
            1,
            &json!({"limit_id":"premium","primary":{"used_percent":100}})
        )
        .is_none());
        assert!(quota(1, &json!({"primary":{"used_percent":150,"resets_at":-1}})).is_none());
        let q = quota(1, &json!({"primary":{"used_percent":0}})).unwrap();
        assert!(q["limits"][0]["resetsAt"].is_null());
    }

    #[test]
    #[ignore = "Read the local Codex usage metrics only"]
    fn local_smoke() {
        let root = PathBuf::from(std::env::var_os("USERPROFILE").unwrap()).join(".codex");
        let mut reader = Reader::default();
        for _ in 0..2 {
            let start = std::time::Instant::now();
            let v = reader.read(&root, Local::now());
            println!(
                "read={:?} status={} total={} sessions={} models={} limits={} partial={}",
                start.elapsed(),
                v["status"],
                v["today"]["total"],
                v["today"]["sessions"],
                v["today"]["models"],
                v["limits"],
                v["today"]["partial"]
            );
            assert_eq!(v["status"], "ok");
        }
    }
}
