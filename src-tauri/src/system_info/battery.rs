use std::{collections::BTreeMap, ptr::null};
use serde::Serialize;
use windows::Gaming::Input::{Gamepad, RawGameController};
mod bluetooth;
mod logitech;
use windows_sys::{
    core::GUID,
    Win32::{
        Devices::{
            DeviceAndDriverInstallation::{CM_Get_DevNode_PropertyW, CM_Get_Device_ID_List_SizeW,
                CM_Get_Device_ID_ListW, CM_Locate_DevNodeW, CM_GETIDLIST_FILTER_PRESENT, CR_BUFFER_SMALL, CR_SUCCESS},
            Properties::{DEVPKEY_Device_ContainerId, DEVPKEY_Device_FriendlyName, DEVPKEY_NAME,
                DEVPROP_TYPE_BOOLEAN, DEVPROP_TYPE_BYTE, DEVPROP_TYPE_GUID, DEVPROP_TYPE_STRING, DEVPROP_TYPE_UINT32},
        },
        Foundation::DEVPROPKEY,
    },
};

const BATTERY: DEVPROPKEY = DEVPROPKEY { fmtid: GUID::from_u128(0x104ea319_6ee2_4701_bd47_8ddbf425bbe5), pid: 2 };
const CONNECTED: DEVPROPKEY = DEVPROPKEY { fmtid: GUID::from_u128(0x83da6326_97a6_4088_9453_a1923f573b29), pid: 15 };

#[derive(Default)]
struct Container {
    connected: bool,
    name: Option<String>,
    percent: Option<u8>,
    address: Option<u64>,
}

#[derive(Clone, Serialize)]
pub struct Reading {
    id: String,
    name: String,
    percent: Option<u8>,
    #[serde(skip)]
    address: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    parts: Option<bluetooth::AirPodsBattery>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    nearby: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    estimated: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    wired: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    stale: bool,
}

fn present_nodes() -> Result<Vec<u16>, String> {
    for _ in 0..3 {
        let mut length = 0;
        let status = unsafe { CM_Get_Device_ID_List_SizeW(&mut length, null(), CM_GETIDLIST_FILTER_PRESENT) };
        if status != CR_SUCCESS { return Err(format!("Could not count device nodes ({status})")); }
        let mut ids = vec![0; length as usize];
        let status = unsafe { CM_Get_Device_ID_ListW(null(), ids.as_mut_ptr(), length, CM_GETIDLIST_FILTER_PRESENT) };
        if status == CR_SUCCESS { return Ok(ids); }
        if status != CR_BUFFER_SMALL { return Err(format!("Could not list device nodes ({status})")); }
    }
    Err("Device list changed during enumeration".into())
}

fn property<const N: usize>(node: u32, key: &DEVPROPKEY) -> Option<(u32, [u8; N], usize)> {
    let mut buffer = [0; N];
    let mut kind = 0;
    let mut length = N as u32;
    let status = unsafe { CM_Get_DevNode_PropertyW(node, key, &mut kind, buffer.as_mut_ptr(), &mut length, 0) };
    (status == CR_SUCCESS && length as usize <= N).then_some((kind, buffer, length as usize))
}

fn friendly_name(node: u32) -> Option<String> {
    let (kind, buffer, length) = property::<1024>(node, &DEVPKEY_Device_FriendlyName)
        .or_else(|| property::<1024>(node, &DEVPKEY_NAME))?;
    if kind != DEVPROP_TYPE_STRING { return None; }
    let text: Vec<_> = buffer[..length].chunks_exact(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .take_while(|value| *value != 0).collect();
    let name = String::from_utf16_lossy(&text);
    (!name.trim().is_empty()).then_some(name)
}

pub fn read() -> Result<Vec<Reading>, String> {
    let ids = present_nodes()?;
    let mut containers = BTreeMap::<[u8; 16], Container>::new();
    let mut detected_keyboards = BTreeMap::new();
    let mut start = 0;
    for (end, unit) in ids.iter().enumerate() {
        if *unit != 0 { continue; }
        if start == end { break; }
        let instance = &ids[start..=end];
        start = end + 1;
        let mut node = 0;
        if unsafe { CM_Locate_DevNodeW(&mut node, instance.as_ptr(), 0) } != CR_SUCCESS { continue; }
        let device_id = String::from_utf16_lossy(&instance[..instance.len() - 1]).to_ascii_uppercase();
        if device_id.starts_with("USB\\VID_046D&PID_C547\\") {
            if let Some(name) = friendly_name(node).filter(|name| logitech::is_lightspeed_keyboard(name)) {
                detected_keyboards.insert(device_id.clone(), name);
            }
        }
        let is_connected = matches!(property::<1>(node, &CONNECTED), Some((DEVPROP_TYPE_BOOLEAN, [255 | 1], 1)));
        let percent = match property::<4>(node, &BATTERY) {
            Some((DEVPROP_TYPE_BYTE, bytes, 1)) => Some(u32::from(bytes[0])),
            Some((DEVPROP_TYPE_UINT32, bytes, 4)) => Some(u32::from_le_bytes(bytes)),
            _ => None,
        }.filter(|value| *value <= 100).map(|value| value as u8);
        if !is_connected && percent.is_none() { continue; }
        let Some((DEVPROP_TYPE_GUID, id, 16)) = property::<16>(node, &DEVPKEY_Device_ContainerId) else { continue; };
        if id == [0; 16] { continue; }
        let address = device_id.strip_prefix("BTHENUM\\DEV_").or_else(|| device_id.strip_prefix("BTHLE\\DEV_"))
            .and_then(|suffix| suffix.get(..12)).and_then(|address| u64::from_str_radix(address, 16).ok());
        let is_remote = address.is_some() || device_id.starts_with("BTHLEDEVICE\\");
        let container = containers.entry(id).or_default();
        container.connected |= is_connected;
        if let Some(percent) = percent { container.percent = Some(percent); }
        if is_remote && is_connected {
            container.address = address.or(container.address);
            if let Some(name) = friendly_name(node) { container.name = Some(name); }
        } else if container.name.is_none() && percent.is_some() {
            container.name = friendly_name(node);
        }
    }
    let mut readings: Vec<_> = containers.into_iter().filter_map(|(id, container)| {
        if !container.connected { return None; }
        Some(Reading { id: format!("{:032x}", u128::from_le_bytes(id)), name: container.name?, percent: container.percent,
            address: container.address, parts: None, nearby: false, estimated: false, wired: false, stale: false })
    }).collect();
    // HID receiver timeouts must not delay the BLE advertisement window.
    // Keep WinRT on this COM-initialized thread.
    let hid = std::thread::scope(|scope| {
        let receiver = scope.spawn(logitech::read);
        bluetooth::supplement(&mut readings);
        receiver.join().map_err(|_| "Receiver scan failed".to_owned())
    })?;
    readings.extend(hid);
    for (id, name) in detected_keyboards {
        if readings.iter().any(|reading| logitech::is_lightspeed_keyboard(&reading.name)) { continue; }
        readings.push(Reading { id: format!("logitech:{id}"), name, percent: None,
            address: None, parts: None, nearby: false, estimated: false, wired: false, stale: false });
    }
    if let Ok(gamepads) = Gamepad::Gamepads() {
        readings.extend(gamepads.into_iter().filter_map(|gamepad| {
            controller_reading(&RawGameController::FromGameController(&gamepad).ok()?)
        }));
    }
    readings.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(readings)
}

fn controller_reading(controller: &RawGameController) -> Option<Reading> {
    let report = controller.TryGetBatteryReport().ok()?;
    let full = report.FullChargeCapacityInMilliwattHours().ok()?.Value().ok()?;
    let remaining = report.RemainingCapacityInMilliwattHours().ok()?.Value().ok()?;
    if full <= 0 || remaining < 0 { return None; }
    let percent = (100. * f64::from(remaining) / f64::from(full)).round().min(100.) as u8;
    Some(Reading {
        id: format!("gamepad:{}", controller.NonRoamableId().ok()?),
        name: controller.DisplayName().ok()?.to_string(),
        percent: Some(percent),
        address: None, parts: None, nearby: false, estimated: false, wired: false, stale: false,
    })
}
