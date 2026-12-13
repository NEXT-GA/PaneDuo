use super::*;
use windows::core::{Interface, Result, GUID, HRESULT, PCWSTR, PWSTR};
use windows::Win32::{Media::Audio::*, System::Com::CoTaskMemFree};
use windows_sys::Win32::{Foundation::CloseHandle, System::Threading::*};

// Windows' PolicyConfig client exposes SetDefaultEndpoint after ten policy methods.
#[repr(C)]
pub struct PolicyTable {
    base: windows::core::IUnknown_Vtbl,
    reserved: [usize; 10],
    set: unsafe extern "system" fn(*mut std::ffi::c_void, PCWSTR, ERole) -> HRESULT,
}
windows_core::imp::define_interface!(Policy, PolicyTable, 0xf8679f50_850a_41cf_9c72_430f290290c8);

unsafe fn string(p: PWSTR) -> String {
    if p.is_null() {
        return String::new();
    }
    let text = p.to_string().unwrap_or_default();
    CoTaskMemFree(Some(p.0.cast()));
    text
}
unsafe fn process(pid: u32) -> String {
    if pid == 0 {
        return "系统声音".into();
    }
    let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    let mut buf = [0; 1024];
    let mut n = buf.len() as u32;
    if !h.is_null() {
        let ok = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut n);
        CloseHandle(h);
        if ok != 0 {
            let path = String::from_utf16_lossy(&buf[..n as usize]);
            return path
                .rsplit('\\')
                .next()
                .unwrap_or("")
                .trim_end_matches(".exe")
                .into();
        }
    }
    format!("PID {pid}")
}
unsafe fn name(device: &IMMDevice) -> Result<String> {
    let mut prop = device
        .OpenPropertyStore(STGM_READ)?
        .GetValue(&PKEY_Device_FriendlyName)?;
    let mut text = [0; 512];
    let res = PropVariantToString(&prop, &mut text);
    let _ = PropVariantClear(&mut prop);
    res?;
    Ok(String::from_utf16_lossy(
        &text[..text.iter().position(|n| *n == 0).unwrap_or(text.len())],
    ))
}
unsafe fn sessions(
    device: &IMMDevice,
    target: &str,
    action: &str,
    value: f64,
) -> Result<(Vec<Value>, bool)> {
    let manager: IAudioSessionManager2 = device.Activate(CLSCTX_ALL, None)?;
    let list = manager.GetSessionEnumerator()?;
    let mut rows = vec![];
    let mut matched = false;
    for i in 0..list.GetCount()? {
        let Ok(control) = list.GetSession(i) else {
            continue;
        };
        if control.GetState()? == AudioSessionStateExpired {
            continue;
        }
        let session: IAudioSessionControl2 = control.cast()?;
        let volume: ISimpleAudioVolume = control.cast()?;
        let id = string(session.GetSessionInstanceIdentifier()?);
        if id.is_empty() {
            continue;
        }
        if id == target {
            matched = true;
            match action {
                "level" => {
                    volume.SetMasterVolume((value / 100.).clamp(0., 1.) as f32, std::ptr::null())?
                }
                "mute" => volume.SetMute(!volume.GetMute()?.as_bool(), std::ptr::null())?,
                _ => (),
            }
        }
        let pid = session.GetProcessId()?;
        rows.push(json!({"id":id,"name":process(pid),"volume":(volume.GetMasterVolume()?*100.).round(),"muted":volume.GetMute()?.as_bool()}));
    }
    Ok((rows, matched))
}
unsafe fn read(action: &str, target: &str, value: f64) -> Result<Value> {
    let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
    let mut endpoints = vec![];
    let mut apps = vec![];
    let mut found = action == "list";
    for flow in [eRender, eCapture] {
        let current = devices
            .GetDefaultAudioEndpoint(flow, eMultimedia)
            .and_then(|d| d.GetId())
            .map(|id| string(id))
            .unwrap_or_default();
        let list = devices.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE)?;
        for i in 0..list.GetCount()? {
            let Ok(device) = list.Item(i) else { continue };
            let id = string(device.GetId()?);
            if action == "device" && target == id && !id.is_empty() {
                let client: Policy = CoCreateInstance(
                    &GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9),
                    None,
                    CLSCTX_ALL,
                )?;
                let wide = windows::core::HSTRING::from(&id);
                for role in [eConsole, eMultimedia, eCommunications] {
                    (client.vtable().set)(client.as_raw(), PCWSTR(wide.as_ptr()), role).ok()?;
                }
                return read("list", "", 0.);
            }
            let title = name(&device).unwrap_or_else(|_| format!("Audio {}", i + 1));
            endpoints
                .push(json!({"id":id,"name":title,"input":flow==eCapture,"selected":id==current}));
            if flow == eRender {
                if let Ok((mut rows, changed)) = sessions(&device, target, action, value) {
                    found |= changed;
                    for row in &mut rows {
                        row["device"] = json!(title);
                    }
                    apps.append(&mut rows);
                }
            }
        }
    }
    if !found {
        return Err(windows::core::Error::from_hresult(
            windows::Win32::Foundation::E_FAIL,
        ));
    }
    Ok(json!({"devices":endpoints,"apps":apps}))
}

#[tauri::command]
pub async fn audio_mixer(
    window: tauri::WebviewWindow,
    action: String,
    target: String,
    value: f64,
) -> std::result::Result<Value, String> {
    if window.label() != "audio-panel" {
        return Err("Invalid caller".into());
    }
    tauri::async_runtime::spawn_blocking(move || unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .map_err(|e| e.to_string())?;
        let _apartment = Apartment;
        read(&action, &target, value).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore]
    fn list_audio() {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok().unwrap();
            let _apartment = Apartment;
            let data = read("list", "", 0.).unwrap();
            println!(
                "devices={} sessions={}",
                data["devices"].as_array().unwrap().len(),
                data["apps"].as_array().unwrap().len()
            );
        }
    }
}
