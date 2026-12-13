use serde_json::{json, Value};
use std::{sync::Mutex, time::{Duration, Instant}};
use windows::{
    Media::Control::{GlobalSystemMediaTransportControlsSessionManager as SessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as PlaybackStatus},
    Win32::{
        Devices::FunctionDiscovery::PKEY_Device_FriendlyName,
        Media::Audio::{eMultimedia, eRender, Endpoints::IAudioEndpointVolume, IMMDeviceEnumerator, MMDeviceEnumerator},
        System::{Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ,
                StructuredStorage::{PropVariantClear, PropVariantToString}},
            SystemInformation::GetTickCount64},
    },
};
mod battery;
pub mod mixer;
mod potplayer;

// The media session service is shared by Windows and other applications.
// Cache failures and empty sessions as well as successful reads.
const MEDIA_REFRESH: Duration = Duration::from_secs(12);
static MEDIA_CACHE: Mutex<Option<(Instant, Value)>> = Mutex::new(None);
static POTPLAYER_TARGET: Mutex<Option<potplayer::Player>> = Mutex::new(None);

fn media_snapshot(snapshot: &Value, elapsed: Duration) -> Value {
    let mut current = snapshot.clone();
    if current["playing"].as_bool() == Some(true) {
        if let (Some(position), Some(end)) = (current["position"].as_f64(), current["end"].as_f64()) {
            let rate = current["rate"].as_f64().unwrap_or(1.);
            current["position"] = json!((position + elapsed.as_secs_f64() * rate).min(end));
        }
    }
    current
}

fn windows_media_status() -> Value {
    let mut cache = MEDIA_CACHE.lock().unwrap_or_else(|error| error.into_inner());
    if let Some((sampled, snapshot)) = cache.as_ref() {
        let elapsed = sampled.elapsed();
        if elapsed < MEDIA_REFRESH { return media_snapshot(snapshot, elapsed); }
    }
    let snapshot = media("status", None).unwrap_or(Value::Null);
    *cache = Some((Instant::now(), snapshot.clone()));
    snapshot
}

fn media_status() -> Value {
    let potplayer = potplayer::snapshot();
    let mut target = POTPLAYER_TARGET.lock().unwrap_or_else(|error| error.into_inner());
    if let Some((player, snapshot)) = potplayer.as_ref().filter(|(player, data)| data["playing"] == true || Some(*player) == *target) {
        *target = Some(*player);
        return snapshot.clone();
    }
    let snapshot = windows_media_status();
    if let Some((player, data)) = potplayer {
        if snapshot.is_null() || snapshot["playing"] != true {
            *target = Some(player);
            return data;
        }
    }
    *target = None;
    snapshot
}

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) { unsafe { CoUninitialize(); } }
}

fn audio(action: &str, value: Option<f64>) -> windows::core::Result<Value> {
    unsafe {
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let device = devices.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
        let volume: IAudioEndpointVolume = device.Activate(CLSCTX_ALL, None)?;
        if action == "volume" {
            if let Some(value) = value { volume.SetMasterVolumeLevelScalar(value.clamp(0., 100.) as f32 / 100., std::ptr::null())?; }
        } else if action == "mute" {
            volume.SetMute(!volume.GetMute()?.as_bool(), std::ptr::null())?;
        }
        let name = (|| {
            let properties = device.OpenPropertyStore(STGM_READ).ok()?;
            let mut value = properties.GetValue(&PKEY_Device_FriendlyName).ok()?;
            let mut text = [0; 512];
            let result = PropVariantToString(&value, &mut text);
            let _ = PropVariantClear(&mut value);
            result.ok()?;
            let length = text.iter().position(|character| *character == 0).unwrap_or(text.len());
            Some(String::from_utf16_lossy(&text[..length]))
        })();
        Ok(json!({ "name": name, "volume": (volume.GetMasterVolumeLevelScalar()? * 100.).round(), "muted": volume.GetMute()?.as_bool() }))
    }
}

fn media(action: &str, value: Option<f64>) -> windows::core::Result<Value> {
    let session = SessionManager::RequestAsync()?.join()?.GetCurrentSession()?;
    let playback = session.GetPlaybackInfo()?;
    let controls = playback.Controls()?;
    let time = session.GetTimelineProperties()?;
    let seconds = |ticks: i64| ticks as f64 / 10_000_000.;
    if action == "seek" {
        if let Some(value) = value.filter(|_| controls.IsPlaybackPositionEnabled().unwrap_or(false)) {
            let position = (value * 10_000_000.) as i64;
            let min = time.MinSeekTime()?.Duration;
            let max = time.MaxSeekTime()?.Duration;
            let (min, max) = if max > min { (min, max) } else {
                let start = time.StartTime()?.Duration;
                (start, time.EndTime()?.Duration.max(start))
            };
            return Ok(json!(session.TryChangePlaybackPositionAsync(position.clamp(min, max))?.join()?));
        }
        return Ok(json!(false));
    }
    let playing = playback.PlaybackStatus()? == PlaybackStatus::Playing;
    match action {
        "toggle" if playing => return Ok(json!(session.TryPauseAsync()?.join()?)),
        "toggle" => return Ok(json!(session.TryPlayAsync()?.join()?)),
        "next" => return Ok(json!(session.TrySkipNextAsync()?.join()?)),
        "previous" => return Ok(json!(session.TrySkipPreviousAsync()?.join()?)),
        _ => {}
    }
    let properties = session.TryGetMediaPropertiesAsync()?.join()?;
    let position = seconds(time.Position()?.Duration);
    let rate = playback.PlaybackRate().ok().and_then(|rate| rate.Value().ok())
        .filter(|rate| rate.is_finite() && *rate > 0.).unwrap_or(1.);
    let elapsed = if playing {
        let since_epoch = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs_f64();
        let updated = seconds(time.LastUpdatedTime()?.UniversalTime);
        if updated > 11_644_473_600. { (since_epoch + 11_644_473_600. - updated).max(0.) } else { 0. }
    } else { 0. };
    let end = seconds(time.EndTime()?.Duration);
    let start = seconds(time.StartTime()?.Duration);
    Ok(json!({
        "title": properties.Title()?.to_string(), "artist": properties.Artist()?.to_string(),
        "playing": playing, "position": (position + elapsed * rate).clamp(start, end.max(start)), "rate": rate,
        "start": start, "end": end, "seek": controls.IsPlaybackPositionEnabled()?,
        "toggle": if playing { controls.IsPauseEnabled()? } else { controls.IsPlayEnabled()? },
        "next": controls.IsNextEnabled()?, "previous": controls.IsPreviousEnabled()?,
    }))
}

#[tauri::command]
pub async fn system_info(window: tauri::WebviewWindow, action: String, value: Option<f64>) -> Result<Value, String> {
    if window.label() != "quick" { return Err("Invalid system information caller".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).ok() }.map_err(|error| error.to_string())?;
        let _apartment = Apartment;
        match action.as_str() {
            "status" => Ok(json!({
                "uptime": unsafe { GetTickCount64() } / 1000,
                "audio": audio("status", None).ok(), "media": media_status(),
            })),
            "batteries" => return battery::read().map(|devices| json!(devices)),
            "volume" | "mute" => audio(&action, value),
            "toggle" | "next" | "previous" | "seek" => {
                let target = *POTPLAYER_TARGET.lock().unwrap_or_else(|error| error.into_inner());
                if let Some(player) = target { return Ok(json!(player.control(&action, value))); }
                let mut cache = MEDIA_CACHE.lock().unwrap_or_else(|error| error.into_inner());
                let result = media(&action, value);
                *cache = None;
                result
            }
            _ => return Err("Invalid system information action".into()),
        }.map_err(|error| error.to_string())
    }).await.map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cached_media_advances_only_while_playing_and_stops_at_track_end() {
        let playing = json!({ "playing": true, "position": 8.0, "end": 10.0 });
        let paused = json!({ "playing": false, "position": 8.0, "end": 10.0 });
        assert_eq!(media_snapshot(&playing, Duration::from_secs(1))["position"], 9.0);
        assert_eq!(media_snapshot(&playing, Duration::from_secs(12))["position"], 10.0);
        assert_eq!(media_snapshot(&paused, Duration::from_secs(12)), paused);
        assert_eq!(media_snapshot(&Value::Null, Duration::from_secs(1)), Value::Null);
    }
}
