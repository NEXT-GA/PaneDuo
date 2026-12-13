//! Antigravity Desktop 2.x local usage. Only the two metadata columns are
//! queried. No prompts, tool payloads, titles or identifiers leave this reader.
//! The protobuf layout is not a public API. Field references and cross-checks:
//! https://github.com/ccusage/ccusage/blob/main/rust/adapters/antigravity/src/parser/proto.rs
//! https://github.com/getagentseal/codeburn/blob/main/docs/providers/antigravity.md#accuracy
use chrono::{DateTime, Local, NaiveDate, Timelike};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    ffi::{c_char, c_void, CStr, CString},
    fs,
    path::Path,
    ptr::{null, null_mut},
};

type Handle = *mut c_void;

#[link(name = "winsqlite3")]
extern "system" {
    fn sqlite3_open_v2(path: *const c_char, db: *mut Handle, flags: i32, vfs: *const c_char)
        -> i32;
    fn sqlite3_close(db: Handle) -> i32;
    fn sqlite3_limit(db: Handle, category: i32, new_limit: i32) -> i32;
    fn sqlite3_prepare_v2(
        db: Handle,
        sql: *const c_char,
        n: i32,
        stmt: *mut Handle,
        tail: *mut *const c_char,
    ) -> i32;
    fn sqlite3_finalize(stmt: Handle) -> i32;
    fn sqlite3_step(stmt: Handle) -> i32;
    fn sqlite3_column_int64(stmt: Handle, col: i32) -> i64;
    fn sqlite3_column_blob(stmt: Handle, col: i32) -> *const u8;
    fn sqlite3_column_bytes(stmt: Handle, col: i32) -> i32;
}

struct Database(Handle);
struct Statement(Handle);

impl Drop for Database {
    fn drop(&mut self) {
        unsafe {
            sqlite3_close(self.0);
        }
    }
}
impl Drop for Statement {
    fn drop(&mut self) {
        unsafe {
            sqlite3_finalize(self.0);
        }
    }
}

impl Database {
    fn open(path: &Path) -> Option<Self> {
        let name = CString::new(path.to_str()?).ok()?;
        let mut ptr = null_mut();
        // SQLITE_OPEN_READONLY. Do not use immutable=1: it ignores live WAL data.
        let rc = unsafe { sqlite3_open_v2(name.as_ptr(), &mut ptr, 1, null()) };
        let db = Self(ptr);
        if rc != 0 || ptr.is_null() {
            return None;
        }
        unsafe {
            sqlite3_limit(ptr, 0, 16 * 1024 * 1024);
        } // SQLITE_LIMIT_LENGTH
        Some(db)
    }

    fn rows(&self, sql: &CStr, mut visit: impl FnMut(i64, &[u8])) -> Option<()> {
        let mut stmt = Statement(null_mut());
        // Fixed statements, UTF-8 C strings. A row's blob is borrowed only until
        // the callback returns. Step/finalize can invalidate it thereafter.
        unsafe {
            if sqlite3_prepare_v2(self.0, sql.as_ptr(), -1, &mut stmt.0, null_mut()) != 0
                || stmt.0.is_null()
            {
                return None;
            }
            for _ in 0..=100_000 {
                match sqlite3_step(stmt.0) {
                    101 => return Some(()), // SQLITE_DONE
                    100 => {
                        let idx = sqlite3_column_int64(stmt.0, 0);
                        let ptr = sqlite3_column_blob(stmt.0, 1);
                        let len = sqlite3_column_bytes(stmt.0, 1);
                        if !ptr.is_null() && len > 0 {
                            visit(idx, std::slice::from_raw_parts(ptr, len as usize));
                        }
                    }
                    _ => return None, // e.g. busy during a write; retry next refresh
                }
            }
        }
        None
    }
}

// Decode only the levels of the wire format used for timing and token counts.
enum Wire<'a> {
    Number(u64),
    Bytes(&'a [u8]),
}
struct Fields<'a>(Vec<(u64, Wire<'a>)>);

fn varint(data: &mut &[u8]) -> Option<u64> {
    let mut value = 0;
    for shift in (0..64).step_by(7) {
        let (&byte, rest) = data.split_first()?;
        *data = rest;
        if shift == 63 && byte > 1 {
            return None;
        }
        value |= u64::from(byte & 127) << shift;
        if byte < 128 {
            return Some(value);
        }
    }
    None
}

impl<'a> Fields<'a> {
    fn parse(mut data: &'a [u8]) -> Option<Self> {
        let mut fields = Vec::new();
        while !data.is_empty() {
            let key = varint(&mut data)?;
            if key < 8 || fields.len() >= 2048 {
                return None;
            }
            let value = match key & 7 {
                0 => Wire::Number(varint(&mut data)?),
                2 => {
                    let len = usize::try_from(varint(&mut data)?).ok()?;
                    let (bytes, rest) = data.split_at_checked(len)?;
                    data = rest;
                    Wire::Bytes(bytes)
                }
                1 | 5 => {
                    let width = if key & 7 == 1 { 8 } else { 4 };
                    data = data.get(width..)?;
                    continue;
                }
                _ => return None,
            };
            fields.push((key >> 3, value));
        }
        Some(Self(fields))
    }
    fn number(&self, key: u64) -> u64 {
        self.0
            .iter()
            .find_map(|(k, v)| match v {
                Wire::Number(n) if *k == key => Some(*n),
                _ => None,
            })
            .unwrap_or(0)
    }
    fn bytes(&self, key: u64) -> Option<&'a [u8]> {
        self.0.iter().find_map(|(k, v)| match v {
            Wire::Bytes(b) if *k == key => Some(*b),
            _ => None,
        })
    }
    fn nested(&self, key: u64) -> Option<Self> {
        Self::parse(self.bytes(key)?)
    }
    fn timestamp(&self, key: u64) -> Option<DateTime<Local>> {
        let secs = i64::try_from(self.nested(key)?.number(1)).ok()?;
        (secs > 0).then_some(())?;
        Some(DateTime::from_timestamp(secs, 0)?.with_timezone(&Local))
    }
    fn indices(&self) -> Option<Vec<i64>> {
        let mut ids = Vec::new();
        for (_, v) in self.0.iter().filter(|(key, _)| *key == 2) {
            match v {
                Wire::Number(n) => ids.push(i64::try_from(*n).ok()?),
                Wire::Bytes(bytes) => {
                    let mut b = *bytes;
                    while !b.is_empty() {
                        if ids.len() >= 4096 {
                            return None;
                        }
                        ids.push(i64::try_from(varint(&mut b)?).ok()?);
                    }
                }
            }
        }
        Some(ids)
    }
}

#[derive(Default, PartialEq)]
struct Usage {
    model: u64,
    input: u64,
    cached: u64,
    output: u64,
    reasoning: u64,
    id: Option<Vec<u8>>,
}

impl Usage {
    fn parse(bytes: &[u8]) -> Option<Self> {
        let fields = Fields::parse(bytes)?;
        let n = |k| u32::try_from(fields.number(k)).ok().map(u64::from);
        let cached = n(5)?;
        let reasoning = n(9)?;
        Some(Self {
            model: n(1)?,
            input: n(2)? + n(4)? + cached, // normalize to Codex's inclusive input
            cached,
            output: n(3)?.max(reasoning + n(10)?),
            reasoning,
            id: [11, 12, 7].into_iter().find_map(|key| {
                fields
                    .bytes(key)
                    .filter(|b| !b.is_empty() && b.len() <= 256)
                    .map(<[u8]>::to_vec)
            }),
        })
    }
}

fn attempts(fields: &Fields<'_>, main: u64, retries: u64) -> Option<Vec<Usage>> {
    let mut usages = Vec::new();
    let mut mirror = false;
    if let Some(bytes) = fields.bytes(main) {
        usages.push(Usage::parse(bytes)?);
        mirror = true;
    }
    for (_, field) in fields.0.iter().filter(|(key, _)| *key == retries) {
        if let Wire::Bytes(bytes) = field {
            if let Some(raw) = Fields::parse(bytes)?.bytes(2) {
                let usage = Usage::parse(raw)?;
                // retry_infos can include one copy of the successful attempt.
                if mirror && usage == usages[0] {
                    mirror = false;
                    continue;
                }
                usages.push(usage);
            }
        }
    }
    usages.retain(|u| u.input + u.output > 0);
    Some(usages)
}

#[derive(Default)]
struct Conversation {
    times: HashMap<i64, DateTime<Local>>,
    steps: HashMap<i64, Vec<Usage>>,
    calls: Vec<(DateTime<Local>, Usage)>,
    partial: bool,
}

impl Conversation {
    fn step(&mut self, idx: i64, data: &[u8]) -> Option<()> {
        let step = Fields::parse(data)?;
        if let Some(time) = step.timestamp(1).or_else(|| step.timestamp(8)) {
            self.times.insert(idx, time);
        }
        let usage = attempts(&step, 9, 28)?;
        if !usage.is_empty() {
            self.steps.insert(idx, usage);
        }
        Some(())
    }
    fn generation(&mut self, data: &[u8]) -> Option<()> {
        let root = Fields::parse(data)?;
        let chat = root.nested(1)?;
        let usage = attempts(&chat, 4, 17)?;
        if usage.is_empty() {
            return Some(());
        }
        let ids = root.indices()?;
        // Desktop often omits generation.created_at. Use the first linked
        // step's time instead, never the mtime of the entire conversation.
        let at = chat
            .nested(9)
            .and_then(|g| g.timestamp(4))
            .or_else(|| ids.iter().find_map(|id| self.times.get(id).copied()))?;
        for id in ids {
            self.steps.remove(&id);
        }
        self.calls.extend(usage.into_iter().map(|u| (at, u)));
        Some(())
    }
    fn scan(path: &Path) -> Option<Self> {
        let db = Database::open(path)?;
        let mut result = Self::default();
        // Keep both tables on the same read snapshot. Closing ends the transaction.
        db.rows(c"BEGIN", |_, _| {})?;
        if db
            .rows(c"SELECT idx, metadata FROM steps", |idx, bytes| {
                if result.step(idx, bytes).is_none() {
                    result.partial = true;
                }
            })
            .is_none()
        {
            result.partial = true;
        }
        db.rows(c"SELECT idx, data FROM gen_metadata", |_, bytes| {
            if result.generation(bytes).is_none() {
                result.partial = true;
            }
        })?;
        Some(result)
    }
}

struct Day {
    ids: HashSet<Vec<u8>>,
    sessions: u64,
    sums: Usage,
    models: BTreeMap<String, u64>,
    buckets: [u64; 96],
    partial: bool,
}

impl Day {
    fn new() -> Self {
        Self {
            ids: HashSet::new(),
            sessions: 0,
            sums: Usage::default(),
            models: BTreeMap::new(),
            buckets: [0; 96],
            partial: false,
        }
    }
    fn add(&mut self, mut conversation: Conversation, day: NaiveDate) {
        self.partial |= conversation.partial;
        // Preserve standalone step usage (e.g. compactions) without adding
        // another copy of the steps already covered by a generation.
        for (idx, usages) in conversation.steps {
            if let Some(&at) = conversation.times.get(&idx) {
                conversation
                    .calls
                    .extend(usages.into_iter().map(|u| (at, u)));
            } else {
                self.partial = true;
            }
        }
        let mut included = false;
        for (time, usage) in conversation.calls {
            if time.date_naive() != day {
                continue;
            }
            if usage.id.is_some_and(|id| !self.ids.insert(id)) {
                continue;
            }
            included = true;
            let label = if usage.model == 0 {
                "Antigravity".to_owned()
            } else {
                format!("Antigravity #{}", usage.model)
            };
            let total = usage.input + usage.output;
            *self.models.entry(label).or_default() += total;
            self.buckets[(time.hour() * 4 + time.minute() / 15) as usize] += total;
            self.sums.input += usage.input;
            self.sums.cached += usage.cached;
            self.sums.output += usage.output;
            self.sums.reasoning += usage.reasoning;
        }
        self.sessions += u64::from(included);
    }
    fn finish(self, date: NaiveDate) -> Option<Value> {
        let u = self.sums;
        if self.sessions == 0 {
            return None;
        }
        Some(json!({
            "date": date.to_string(), "sessions": self.sessions, "partial": self.partial,
            "models": self.models, "buckets": self.buckets.as_slice(),
            "total": u.input + u.output, "input": u.input, "cached": u.cached,
            "output": u.output, "reasoning": u.reasoning,
        }))
    }
}

pub(super) fn read(home: &Path, now: DateTime<Local>) -> Option<Value> {
    let dir = home.join(".gemini/antigravity/conversations");
    let date = now.date_naive();
    let mut result = Day::new();
    let recent = |meta: fs::Metadata| {
        meta.modified()
            .map(DateTime::<Local>::from)
            .map_or(true, |dt| dt.date_naive() >= date)
    };
    for entry in fs::read_dir(dir).ok()? {
        let Ok(entry) = entry else {
            result.partial = true;
            continue;
        };
        let path = entry.path();
        let ext = path.extension().and_then(|s| s.to_str());
        if !matches!(ext, Some("db" | "pb")) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            result.partial = true;
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        if ext == Some("pb") {
            result.partial |= recent(meta);
            continue;
        }
        if !recent(meta) && !fs::metadata(path.with_extension("db-wal")).is_ok_and(recent) {
            continue;
        }
        if let Some(conv) = Conversation::scan(&path) {
            result.add(conv, date);
        } else {
            result.partial = true; // busy DB or unrecognized schema
        }
    }
    result.finish(date)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn field(number: u8, body: &[u8]) -> Vec<u8> {
        assert!(body.len() < 128);
        let mut tag = vec![(number << 3) | 2];
        if number >= 16 {
            tag.push(number >> 4);
        }
        tag.push(body.len() as u8);
        tag.extend_from_slice(body);
        tag
    }
    fn timestamp(time: DateTime<Local>) -> Vec<u8> {
        let mut seconds = time.timestamp() as u64;
        let mut ts = vec![8];
        while seconds >= 128 {
            ts.push(seconds as u8 | 128);
            seconds >>= 7;
        }
        ts.push(seconds as u8);
        ts
    }

    #[test]
    fn desktop_links_first_step_and_deduplicates_forks_and_retries() {
        let now = Local::now();
        let date = now.date_naive();
        // model 16, 10 uncached, 2 writes, 30 reads, 7 output incl. 3 thinking
        let counts = [8, 16, 16, 10, 24, 7, 32, 2, 40, 30, 72, 3, 80, 4, 90, 1, 65];
        let mut chat = field(4, &counts);
        chat.extend(field(17, &field(2, &counts)));
        let mut gen = field(1, &chat);
        gen.extend(field(2, &[5]));
        let mut step = field(1, &timestamp(now));
        step.extend(field(9, &counts));
        let mut day = Day::new();
        for _ in 0..2 {
            let mut convo = Conversation::default();
            convo.step(5, &step).unwrap();
            convo.generation(&gen).unwrap();
            day.add(convo, date);
        }
        let result = day.finish(date).unwrap();
        assert_eq!(result["sessions"], 1);
        assert_eq!(result["input"], 42);
        assert_eq!(result["cached"], 30);
        assert_eq!(result["reasoning"], 3);
        assert_eq!(result["output"], 7);
        assert_eq!(result["total"], 49);
        assert_eq!(result["models"]["Antigravity #16"], 49);
        assert_eq!(
            result["buckets"][(now.hour() * 4 + now.minute() / 15) as usize],
            49
        );
    }

    #[test]
    fn local_day_excludes_old_calls_and_undated_counts() {
        let now = Local::now();
        let date = now.date_naive();
        let mut convo = Conversation::default();
        let mut chat = field(4, &[16, 50]);
        assert!(convo.generation(&field(1, &chat)).is_none());
        chat.extend(field(
            9,
            &field(4, &timestamp(now - chrono::Duration::days(2))),
        ));
        convo.generation(&field(1, &chat)).unwrap();
        let mut day = Day::new();
        day.add(convo, date);
        assert!(day.finish(date).is_none());
    }

    #[test]
    fn handles_unpacked_indices_and_rejects_malformed_wire_data() {
        let fields = Fields::parse(&[16, 7, 16, 8]).unwrap();
        assert_eq!(fields.indices(), Some(vec![7, 8]));
        assert!(Fields::parse(&[10, 4, 1]).is_none());
        assert!(Fields::parse(&[255; 16]).is_none());
    }
}
