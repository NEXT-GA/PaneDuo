use std::{collections::BTreeMap, sync::{Arc, Mutex}, time::Duration};
use serde::Serialize;
use windows::{
    core::GUID,
    Devices::{Bluetooth::{
        Advertisement::{BluetoothLEAdvertisementReceivedEventArgs, BluetoothLEAdvertisementWatcher, BluetoothLEScanningMode},
        BluetoothCacheMode, BluetoothConnectionStatus, BluetoothLEDevice,
        GenericAttributeProfile::GattCommunicationStatus,
    }, Enumeration::DeviceInformation},
    Foundation::TypedEventHandler,
    Storage::Streams::DataReader,
};
use super::Reading;

const BATTERY_SERVICE: GUID = GUID::from_u128(0x0000180f_0000_1000_8000_00805f9b34fb);
const BATTERY_LEVEL: GUID = GUID::from_u128(0x00002a19_0000_1000_8000_00805f9b34fb);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct AirPodsBattery {
    left: Option<u8>, right: Option<u8>, case: Option<u8>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    unconfirmed: bool,
}

fn parse_airpods(bytes: &[u8]) -> Option<(&'static str, AirPodsBattery)> {
    if bytes.len() != 27 || !bytes.starts_with(&[7, 25, 1]) || bytes[4] != 0x20 { return None; }
    let name = match bytes[3] {
        0x02 => "AirPods",
        0x0f => "AirPods 2",
        0x13 => "AirPods 3",
        0x0e => "AirPods Pro",
        0x14 | 0x24 => "AirPods Pro 2",
        0x19 | 0x1b => "AirPods 4",
        0x27 => "AirPods Pro 3",
        _ => return None,
    };
    // Apple proximity-pairing adverts expose coarse battery steps in the clear.
    // Values above ten denote an unavailable reading.
    let percent = |nibble: u8| (nibble <= 10).then_some(nibble * 10);
    let mut left = percent(bytes[6] & 15);
    let mut right = percent(bytes[6] >> 4);
    if bytes[5] & 0x20 == 0 { std::mem::swap(&mut left, &mut right); }
    let case = percent(bytes[7] & 15);
    (left.is_some() || right.is_some() || case.is_some()).then_some((name, AirPodsBattery { left, right, case, unconfirmed: false }))
}

type Broadcasts = BTreeMap<u64, (&'static str, AirPodsBattery, i16)>;

fn scan_airpods() -> windows::core::Result<Broadcasts> {
    let devices = Arc::new(Mutex::new(BTreeMap::new()));
    let observed = devices.clone();
    let watcher = BluetoothLEAdvertisementWatcher::new()?;
    watcher.SetScanningMode(BluetoothLEScanningMode::Passive)?;
    let token = watcher.Received(&TypedEventHandler::<BluetoothLEAdvertisementWatcher, BluetoothLEAdvertisementReceivedEventArgs>::new(move |_, args| {
        let Some(args) = args.as_ref() else { return Ok(()); };
        let advertisement = args.Advertisement()?;
        for data in advertisement.GetManufacturerDataByCompanyId(0x004c)? {
            let reader = DataReader::FromBuffer(&data.Data()?)?;
            if reader.UnconsumedBufferLength()? != 27 { continue; }
            let mut bytes = [0; 27];
            reader.ReadBytes(&mut bytes)?;
            if let Some(reading) = parse_airpods(&bytes) {
                if let Ok(mut readings) = observed.lock() {
                    if readings.len() < 32 || readings.contains_key(&args.BluetoothAddress()?) {
                        readings.insert(args.BluetoothAddress()?, (reading.0, reading.1, args.RawSignalStrengthInDBm()?));
                    }
                }
            }
        }
        Ok(())
    }))?;
    if let Err(error) = watcher.Start() {
        let _ = watcher.RemoveReceived(token);
        return Err(error);
    }
    std::thread::sleep(Duration::from_secs(3));
    let _ = watcher.Stop();
    let _ = watcher.RemoveReceived(token);
    let found = devices.lock().map(|mut devices| std::mem::take(&mut *devices)).unwrap_or_default();
    Ok(found)
}

fn standard_battery(device: &BluetoothLEDevice) -> Option<u8> {
    let cached = BluetoothCacheMode::Cached;
    let services = device.GetGattServicesForUuidWithCacheModeAsync(BATTERY_SERVICE, cached).ok()?.join().ok()?;
    if services.Status().ok()? != GattCommunicationStatus::Success { return None; }
    let service = services.Services().ok()?.GetAt(0).ok()?;
    let characteristics = service.GetCharacteristicsForUuidWithCacheModeAsync(BATTERY_LEVEL, cached).ok()?.join().ok()?;
    if characteristics.Status().ok()? != GattCommunicationStatus::Success { return None; }
    let level = characteristics.Characteristics().ok()?.GetAt(0).ok()?;
    let result = level.ReadValueWithCacheModeAsync(BluetoothCacheMode::Uncached).ok()?.join().ok()?;
    if result.Status().ok()? != GattCommunicationStatus::Success { return None; }
    let value = DataReader::FromBuffer(&result.Value().ok()?).ok()?.ReadByte().ok()?;
    (value <= 100).then_some(value)
}

fn merge_airpods(readings: &mut Vec<Reading>, mut devices: Broadcasts) {
    for reading in readings.iter_mut() {
        if let Some((_, parts, _)) = reading.address.and_then(|address| devices.remove(&address)) {
            reading.parts = Some(parts);
        }
    }
    let mut connected: Vec<_> = readings.iter_mut().filter(|device| device.name.to_ascii_lowercase().contains("airpods")
        || device.parts.is_some()).collect();
    if connected.is_empty() {
        readings.extend(devices.into_iter().take(8).map(|(address, (model, parts, _))| Reading {
            id: format!("airpods:{address:012x}"), name: model.to_owned(), percent: None, address: None,
            parts: Some(parts), nearby: true, estimated: false, wired: false, stale: false,
        }));
    } else if let [reading] = connected.as_mut_slice() {
        if reading.parts.is_some() { return; }
        let name = reading.name.to_ascii_lowercase();
        let model_name = name.find("airpods").map(|start| name[start..].trim()).unwrap_or("");
        let same_model = devices.values().map(|(model, _, _)| model)
            .next().is_some_and(|first| devices.values().all(|(model, _, _)| model == first));
        let best = devices.into_values().max_by_key(|(model, parts, signal)| {
            let model = model.to_ascii_lowercase();
            let compatible = name.contains(&model) || (!model_name.is_empty() && model.starts_with(model_name));
            let complete = [parts.left, parts.right, parts.case].into_iter().flatten().count();
            (compatible, complete, *signal)
        });
        if let Some((model, mut parts, _)) = best {
            let model = model.to_ascii_lowercase();
            if !same_model && !name.contains(&model) && (model_name.is_empty() || !model.starts_with(model_name)) { return; }
            parts.unconfirmed = true;
            // Keep the identified Windows record as the only visible icon.
            // The UI labels this nearby sample because its rotating address did not match.
            reading.parts = Some(parts);
        }
    }
}

pub fn supplement(readings: &mut Vec<Reading>) {
    if let Ok(devices) = scan_airpods() { merge_airpods(readings, devices); }
    let Ok(selector) = BluetoothLEDevice::GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus::Connected) else { return; };
    let Ok(devices) = DeviceInformation::FindAllAsyncAqsFilter(&selector).and_then(|op| op.join()) else { return; };
    for info in devices {
        let Ok(id) = info.Id() else { continue; };
        let Ok(device) = BluetoothLEDevice::FromIdAsync(&id).and_then(|op| op.join()) else { continue; };
        let Ok(address) = device.BluetoothAddress() else { continue; };
        let existing = readings.iter_mut().find(|reading| reading.address == Some(address));
        if existing.as_ref().is_some_and(|reading| reading.percent.is_some() || reading.parts.is_some_and(|parts| !parts.unconfirmed)) { continue; }
        let Some(percent) = standard_battery(&device) else { continue; };
        if device.ConnectionStatus().ok() != Some(BluetoothConnectionStatus::Connected) { continue; }
        if let Some(reading) = existing {
            reading.percent = Some(percent);
        } else if let Ok(name) = info.Name() {
            readings.push(Reading { id: format!("ble:{address:012x}"), name: name.to_string(), percent: Some(percent),
                address: Some(address), parts: None, nearby: false, estimated: false, wired: false, stale: false });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_airpods_pro_without_inventing_missing_case_levels() {
        let mut packet = [0; 27];
        packet[..8].copy_from_slice(&[7, 25, 1, 0x0e, 0x20, 0x20, 0x86, 0x0f]);
        let expected = AirPodsBattery { left: Some(60), right: Some(80), case: None, unconfirmed: false };
        assert_eq!(parse_airpods(&packet), Some(("AirPods Pro", expected)));
        packet[5] = 0;
        assert_eq!(parse_airpods(&packet).unwrap().1.left, Some(80));
        assert!(parse_airpods(&packet[..10]).is_none());
    }

    #[test]
    fn keeps_one_icon_for_a_connected_airpods_and_a_compatible_nearby_sample() {
        let mut readings = vec![Reading { id: "paired".into(), name: "AirPods Pro".into(),
            percent: None, address: Some(1), parts: None, nearby: false, estimated: false, wired: false, stale: false }];
        let parts = AirPodsBattery { left: Some(60), right: Some(80), case: None, unconfirmed: false };
        let incomplete = AirPodsBattery { left: None, right: Some(80), case: None, unconfirmed: false };
        merge_airpods(&mut readings, BTreeMap::from([(2, ("AirPods Pro", parts, -50)), (3, ("AirPods Pro", incomplete, -40))]));
        assert_eq!(readings.len(), 1);
        assert!(readings[0].parts.unwrap().unconfirmed);
        assert_eq!(readings[0].parts.unwrap().left, Some(60));
        merge_airpods(&mut readings, BTreeMap::from([(1, ("AirPods Pro", parts, -50)), (2, ("AirPods Pro", parts, -40))]));
        assert_eq!(readings.len(), 1);
        assert!(!readings[0].parts.unwrap().unconfirmed);
    }
}
