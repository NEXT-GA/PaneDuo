use std::{
    collections::{BTreeMap, HashSet},
    ffi::OsString,
    fs::{File, OpenOptions},
    os::windows::{ffi::OsStringExt, fs::OpenOptionsExt, io::{AsRawHandle, FromRawHandle, OwnedHandle}},
    ptr::null,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};
use windows_sys::{
    core::GUID,
    Win32::{
        Devices::{
            DeviceAndDriverInstallation::{CM_Get_Device_Interface_List_SizeW, CM_Get_Device_Interface_ListW,
                CM_GET_DEVICE_INTERFACE_LIST_PRESENT, CR_SUCCESS},
            HumanInterfaceDevice::{HidD_FreePreparsedData, HidD_GetPreparsedData, HidP_GetCaps, HIDP_CAPS, HIDP_STATUS_SUCCESS},
        },
        Foundation::{ERROR_IO_PENDING, GetLastError, HANDLE},
        Storage::FileSystem::{ReadFile, WriteFile, FILE_FLAG_OVERLAPPED},
        System::{IO::{CancelIoEx, GetOverlappedResult, GetOverlappedResultEx, OVERLAPPED}, Threading::CreateEventW},
    },
};
use super::Reading;

const HID_INTERFACE: GUID = GUID::from_u128(0x4d1e55b2_f16f_11cf_88cb_001111000030);
const TIMEOUT: Duration = Duration::from_millis(450);
type Slots = BTreeMap<(String, u8), Reading>;
static BATTERY_CACHE: LazyLock<Mutex<Slots>> = LazyLock::new(|| Mutex::new(BTreeMap::new()));

struct Port { file: File, sequence: u8 }

impl Port {
    fn open(path: &OsString) -> Option<Self> {
        let file = OpenOptions::new().read(true).write(true).custom_flags(FILE_FLAG_OVERLAPPED).open(path).ok()?;
        let handle = file.as_raw_handle() as HANDLE;
        let mut data = 0;
        if !unsafe { HidD_GetPreparsedData(handle, &mut data) } { return None; }
        let mut caps = HIDP_CAPS::default();
        let status = unsafe { HidP_GetCaps(data, &mut caps) };
        unsafe { HidD_FreePreparsedData(data); }
        let supported = matches!((caps.UsagePage, caps.Usage), (0xff00, 2) | (0xff43, 0x0602));
        if status != HIDP_STATUS_SUCCESS || !supported
            || caps.InputReportByteLength != 20 || caps.OutputReportByteLength != 20 { return None; }
        Some(Self { file, sequence: 10 })
    }

    fn transfer(&self, buffer: &mut [u8], write: bool, deadline: Instant) -> Option<usize> {
        if Instant::now() >= deadline { return None; }
        let handle = self.file.as_raw_handle() as HANDLE;
        let event = unsafe { CreateEventW(null(), 1, 0, null()) };
        if event.is_null() { return None; }
        let event = unsafe { OwnedHandle::from_raw_handle(event) };
        let mut operation = OVERLAPPED { hEvent: event.as_raw_handle(), ..Default::default() };
        let mut bytes = 0;
        let result = unsafe {
            if write {
                WriteFile(handle, buffer.as_ptr(), buffer.len() as u32, &mut bytes, &mut operation)
            } else {
                ReadFile(handle, buffer.as_mut_ptr(), buffer.len() as u32, &mut bytes, &mut operation)
            }
        };
        if result != 0 { return Some(bytes as usize); }
        if unsafe { GetLastError() } != ERROR_IO_PENDING { return None; }
        let timeout = deadline.saturating_duration_since(Instant::now()).as_millis() as u32;
        if unsafe { GetOverlappedResultEx(handle, &operation, &mut bytes, timeout, 0) } == 0 {
            // The operation and buffer remain live until Windows confirms cancellation.
            unsafe {
                CancelIoEx(handle, &operation);
                GetOverlappedResult(handle, &operation, &mut bytes, 1);
            }
            return None;
        }
        Some(bytes as usize)
    }

    fn request(&mut self, slot: u8, index: u8, function: u8, params: [u8; 3]) -> Option<Vec<u8>> {
        self.sequence = self.sequence % 15 + 1;
        let tag = (function << 4) | self.sequence;
        let mut send = [0; 20];
        send[..7].copy_from_slice(&[0x11, slot, index, tag, params[0], params[1], params[2]]);
        let deadline = Instant::now() + TIMEOUT;
        if self.transfer(&mut send, true, deadline)? != send.len() { return None; }
        let mut response = [0; 20];
        loop {
            let length = self.transfer(&mut response, false, deadline)?;
            if length < 7 || !matches!(response[0], 0x10 | 0x11) || response[1] != slot { continue; }
            if response[2] == index && response[3] == tag { return Some(response[4..length].to_vec()); }
            if matches!(response[2], 0xff | 0x8f) && response[3] == index && response[4] == tag { return None; }
        }
    }

    fn feature(&mut self, slot: u8, feature: u16) -> Option<u8> {
        let [high, low] = feature.to_be_bytes();
        let reply = self.request(slot, 0, 0, [high, low, 0])?;
        (reply[0] != 0).then_some(reply[0])
    }

    fn name(&mut self, slot: u8) -> Option<String> {
        let index = self.feature(slot, 0x0005)?;
        let length = usize::from(self.request(slot, index, 0, [0; 3])?[0]).min(96);
        let mut name = Vec::new();
        while name.len() < length {
            let bytes = self.request(slot, index, 1, [name.len() as u8, 0, 0])?;
            name.extend(bytes.into_iter().take(length - name.len()));
        }
        let name = String::from_utf8_lossy(&name).trim_matches('\0').trim().to_owned();
        (!name.is_empty()).then_some(name)
    }

    fn battery(&mut self, slot: u8) -> Option<(u8, bool)> {
        for (feature, function) in [(0x1004, 1), (0x1000, 0), (0x1001, 0)] {
            let Some(index) = self.feature(slot, feature) else { continue; };
            let Some(reply) = self.request(slot, index, function, [0; 3]) else { continue; };
            if feature == 0x1001 {
                let millivolts = u16::from_be_bytes([reply[0], reply[1]]);
                if (3000..=4500).contains(&millivolts) { return Some((estimate(millivolts), true)); }
            } else if reply[0] <= 100 && (reply[0] != 0 || reply[1] == 0) {
                return Some((reply[0], false));
            }
        }
        None
    }
}

fn estimate(voltage: u16) -> u8 {
    // Coarse lithium-ion discharge curve; a voltage reading is not a measured percentage.
    let points = [(3500, 0_u8), (3670, 10), (3720, 20), (3810, 50), (3930, 70), (4070, 90), (4200, 100)];
    let voltage = voltage.clamp(points[0].0, points[points.len() - 1].0);
    points.windows(2).find_map(|segment| {
        let [(low, start), (high, end)] = segment else { return None; };
        (*low..=*high).contains(&voltage).then(|| {
            let fraction = f32::from(voltage - low) / f32::from(high - low);
            (*start as f32 + fraction * f32::from(end - start)).round() as u8
        })
    }).unwrap_or(0)
}

pub fn read() -> Vec<Reading> {
    // Serialize scans so two requests cannot race to query the same HID collection.
    let mut cache = BATTERY_CACHE.lock().unwrap_or_else(|error| error.into_inner());
    let cached = |cache: &Slots| cache.values().cloned().map(|mut reading| {
        reading.stale = true;
        reading
    }).collect();
    let mut length = 0;
    let flags = CM_GET_DEVICE_INTERFACE_LIST_PRESENT;
    if unsafe { CM_Get_Device_Interface_List_SizeW(&mut length, &HID_INTERFACE, null(), flags) } != CR_SUCCESS { return cached(&cache); }
    let mut buffer = vec![0; length as usize];
    if unsafe { CM_Get_Device_Interface_ListW(&HID_INTERFACE, null(), buffer.as_mut_ptr(), length, flags) } != CR_SUCCESS { return cached(&cache); }
    let mut present = HashSet::new();
    let mut fresh = Slots::new();
    for path in buffer.split(|unit| *unit == 0).take_while(|item| !item.is_empty()) {
        let path_text = String::from_utf16_lossy(path).to_ascii_lowercase();
        let Some(pid) = ["c539", "c547", "c361"].into_iter().find(|pid| path_text.contains(&format!("vid_046d&pid_{pid}"))) else { continue; };
        present.insert(path_text.clone());
        let Some(mut port) = Port::open(&OsString::from_wide(path)) else { continue; };
        for slot in if pid == "c361" { &[0xff][..] } else { &[1, 2, 3, 4, 5, 6, 0xff] } {
            let slot = *slot;
            let key = (path_text.clone(), slot);
            let ping = port.request(slot, 0, 1, [0, 0, 0x59]);
            let answered = ping.is_some_and(|reply| reply[0] >= 2 && reply[2] == 0x59);
            // A reachable receiver can drop a ping while another client is polling it.
            if !answered && !(pid == "c547" && slot == 1 || cache.contains_key(&key)) { continue; }
            let wired = pid == "c361";
            let (percent, estimated) = if wired { (None, false) } else {
                let Some((percent, estimated)) = port.battery(slot) else { continue; };
                (Some(percent), estimated)
            };
            let Some(name) = port.name(slot).or_else(|| cache.get(&key).map(|reading| reading.name.clone())) else { continue; };
            if fresh.values().any(|reading| reading.name == name) { continue; }
            fresh.insert(key, Reading { id: format!("hidpp:{path_text}:{slot}"), name, percent,
                address: None, parts: None, nearby: false, estimated, wired, stale: false });
        }
    }
    reconcile(&mut cache, &present, fresh)
}

pub(super) fn is_lightspeed_keyboard(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    name.contains("G913") || name.contains("G915")
}

fn reconcile(cache: &mut Slots, present: &HashSet<String>, fresh: Slots) -> Vec<Reading> {
    cache.retain(|(path, _), reading| present.contains(path) && !reading.wired
        && !fresh.values().any(|current| current.name == reading.name));
    let mut readings: Vec<_> = cache.values().cloned().map(|mut reading| {
        reading.stale = true;
        reading
    }).collect();
    readings.extend(fresh.values().cloned());
    cache.extend(fresh);
    readings
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_last_wireless_reading_only_as_long_as_the_receiver_is_present() {
        let key = ("receiver".to_owned(), 1);
        let reading = Reading { id: "keyboard".into(), name: "G913 TKL".into(), percent: Some(36), address: None,
            parts: None, nearby: false, estimated: false, wired: false, stale: false };
        let mut cache = Slots::new();
        let present = HashSet::from([key.0.clone()]);
        assert!(!reconcile(&mut cache, &present, Slots::from([(key, reading)]))[0].stale);
        let previous = reconcile(&mut cache, &present, Slots::new());
        assert_eq!(previous[0].percent, Some(36));
        assert!(previous[0].stale);
        assert!(reconcile(&mut cache, &HashSet::new(), Slots::new()).is_empty());
    }
    #[test]
    #[ignore = "requires the Logitech LIGHTSPEED receivers"]
    fn reads_lightspeed_hardware() {
        let readings = super::super::read().expect("device enumeration");
        for reading in &readings { eprintln!("{}: {:?}%", reading.name, reading.percent); }
        assert!(readings.iter().any(|reading| reading.name.contains("G502") && reading.percent.is_some()));
        assert!(readings.iter().any(|reading| reading.name.contains("G316") && reading.wired && reading.percent.is_none()));
        assert!(readings.iter().any(|reading| is_lightspeed_keyboard(&reading.name)));
    }
}
