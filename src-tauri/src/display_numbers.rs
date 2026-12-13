use serde_json::{json, Value};
use std::{collections::HashMap, mem::size_of, ptr::null_mut};
use windows_sys::Win32::{Devices::Display::*, Foundation::{LUID, ERROR_INSUFFICIENT_BUFFER, ERROR_SUCCESS}};

fn text(buf: &[u16]) -> String {
    String::from_utf16_lossy(&buf[..buf.iter().position(|&ch| ch == 0).unwrap_or(buf.len())])
}

fn header<T>(kind: DISPLAYCONFIG_DEVICE_INFO_TYPE, adapter: LUID, id: u32) -> DISPLAYCONFIG_DEVICE_INFO_HEADER {
    DISPLAYCONFIG_DEVICE_INFO_HEADER { r#type: kind, size: size_of::<T>() as u32, adapterId: adapter, id }
}

fn paths(flags: u32) -> Option<Vec<DISPLAYCONFIG_PATH_INFO>> {
    for _ in 0..3 {
        let (mut path_count, mut mode_count) = (0, 0);
        if unsafe { GetDisplayConfigBufferSizes(flags, &mut path_count, &mut mode_count) } != ERROR_SUCCESS {
            return None;
        }
        let mut paths = vec![DISPLAYCONFIG_PATH_INFO::default(); path_count as usize];
        let mut modes = vec![DISPLAYCONFIG_MODE_INFO::default(); mode_count as usize];
        let result = unsafe { QueryDisplayConfig(flags, &mut path_count, paths.as_mut_ptr(), &mut mode_count, modes.as_mut_ptr(), null_mut()) };
        match result {
            ERROR_INSUFFICIENT_BUFFER => continue,
            ERROR_SUCCESS => { paths.truncate(path_count as usize); return Some(paths); }
            _ => return None,
        }
    }
    None
}

fn connector_rank(technology: DISPLAYCONFIG_VIDEO_OUTPUT_TECHNOLOGY) -> u8 {
    match technology {
        DISPLAYCONFIG_OUTPUT_TECHNOLOGY_INTERNAL | DISPLAYCONFIG_OUTPUT_TECHNOLOGY_LVDS => 0,
        DISPLAYCONFIG_OUTPUT_TECHNOLOGY_DISPLAYPORT_EMBEDDED | DISPLAYCONFIG_OUTPUT_TECHNOLOGY_UDI_EMBEDDED => 1,
        DISPLAYCONFIG_OUTPUT_TECHNOLOGY_DVI => 2,
        DISPLAYCONFIG_OUTPUT_TECHNOLOGY_DISPLAYPORT_EXTERNAL | DISPLAYCONFIG_OUTPUT_TECHNOLOGY_DISPLAYPORT_USB_TUNNEL => 3,
        DISPLAYCONFIG_OUTPUT_TECHNOLOGY_HDMI => 4,
        _ => 5,
    }
}

pub fn add_numbers(displays: &mut [Value]) {
    let Some(paths) = paths(QDC_ALL_PATHS | QDC_VIRTUAL_MODE_AWARE)
        .or_else(|| paths(QDC_ALL_PATHS)) else { return };
    // QDC_ALL_PATHS includes inactive connected outputs and several routes to
    // the same target. Prefer the active route and number the targets once.
    const PATH_ACTIVE: u32 = 1;
    let mut targets = HashMap::new();
    for path in paths {
        let target = path.targetInfo;
        if target.targetAvailable == 0 && path.flags & PATH_ACTIVE == 0 { continue; }
        let key = (target.adapterId.HighPart, target.adapterId.LowPart, target.id);
        let entry = targets.entry(key).or_insert(path);
        if path.flags & PATH_ACTIVE != 0 { *entry = path; }
    }
    let mut adapters = HashMap::new();
    let mut outputs = Vec::new();
    for ((high, low, target_id), path) in targets {
        let target = path.targetInfo;
        let active = path.flags & PATH_ACTIVE != 0;
        let mut name = DISPLAYCONFIG_TARGET_DEVICE_NAME {
            header: header::<DISPLAYCONFIG_TARGET_DEVICE_NAME>(DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME, target.adapterId, target.id),
            ..Default::default()
        };
        if unsafe { DisplayConfigGetDeviceInfo(&mut name.header) } != 0 { continue; }
        let adapter = adapters.entry((high, low)).or_insert_with(|| {
            let mut name = DISPLAYCONFIG_ADAPTER_NAME {
                header: header::<DISPLAYCONFIG_ADAPTER_NAME>(DISPLAYCONFIG_DEVICE_INFO_GET_ADAPTER_NAME, target.adapterId, 0),
                ..Default::default()
            };
            unsafe { DisplayConfigGetDeviceInfo(&mut name.header); }
            text(&name.adapterDevicePath)
        });
        let source = path.sourceInfo;
        let mut gdi = DISPLAYCONFIG_SOURCE_DEVICE_NAME {
            header: header::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>(DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, source.adapterId, source.id),
            ..Default::default()
        };
        let source_name = if active && unsafe { DisplayConfigGetDeviceInfo(&mut gdi.header) } == 0 {
            text(&gdi.viewGdiDeviceName)
        } else { String::new() };
        outputs.push(((adapter.clone(), high, low, connector_rank(name.outputTechnology), name.connectorInstance, target_id),
            source_name, text(&name.monitorDevicePath)));
    }
    // Path priority and GDI source slots can change on reconnect. Use the
    // adapter and connector order for the display label, independent of both.
    outputs.sort_by(|a, b| a.0.cmp(&b.0));
    for display in displays {
        let ids = outputs.iter().enumerate().filter(|(_, (_, source, _))| display["id"].as_str() == Some(source.as_str()));
        let (numbers, paths): (Vec<_>, Vec<_>) = ids.map(|(index, (_, _, path))| (index + 1, path)).unzip();
        if let Some(&number) = numbers.first() {
            display["displayNumber"] = json!(number);
            display["monitorDevicePaths"] = json!(paths);
        }
    }
}
