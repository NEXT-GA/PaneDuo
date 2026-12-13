use serde_json::{json, Value};
use windows_sys::{core::BOOL, Win32::{
    Foundation::{HWND, LPARAM},
    UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
        SendMessageTimeoutW, SMTO_ABORTIFHUNG, SMTO_BLOCK, WM_USER,
    },
}};

const TOTAL: usize = 0x5002;
const POSITION: usize = 0x5004;
const SEEK: usize = 0x5005;
const PLAY_STATUS: usize = 0x5006;
const SET_PLAY_STATUS: usize = 0x5007;
const PLAY_ORDER: usize = 0x5008;

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Player {
    handle: isize,
    pid: u32,
}

fn is_potplayer(hwnd: HWND) -> bool {
    let mut class = [0u16; 32];
    let len = unsafe { GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32) };
    len > 0 && matches!(String::from_utf16_lossy(&class[..len as usize]).as_str(), "PotPlayer64" | "PotPlayer")
}

impl Player {
    fn send(self, command: usize, value: isize) -> Option<isize> {
        let hwnd = self.handle as HWND;
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid); }
        if pid == 0 || pid != self.pid || !is_potplayer(hwnd) { return None; }
        let mut response = 0;
        let sent = unsafe {
            SendMessageTimeoutW(hwnd, WM_USER, command, value, SMTO_ABORTIFHUNG | SMTO_BLOCK, 100, &mut response)
        };
        (sent != 0).then_some(response as isize)
    }

    pub fn control(self, action: &str, value: Option<f64>) -> bool {
        match action {
            "seek" => {
                let Some(ms) = value.filter(|v| v.is_finite()).map(|v| (v * 1000.).round() as isize) else { return false; };
                let Some(total) = self.send(TOTAL, 0).filter(|&n| n > 0) else { return false; };
                self.send(SEEK, ms.clamp(0, total)).is_some()
            }
            "toggle" => self.send(SET_PLAY_STATUS, 0).is_some(),
            "previous" => self.send(PLAY_ORDER, 0).is_some(),
            "next" => self.send(PLAY_ORDER, 1).is_some(),
            _ => false,
        }
    }
}

pub fn snapshot() -> Option<(Player, Value)> {
    unsafe extern "system" fn visit(hwnd: HWND, output: LPARAM) -> BOOL {
        if !is_potplayer(hwnd) || unsafe { IsWindowVisible(hwnd) } == 0 { return 1; }
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid); }
        let candidates = unsafe { &mut *(output as *mut Vec<Player>) };
        candidates.push(Player { handle: hwnd as isize, pid });
        (candidates.len() < 4) as BOOL
    }
    let mut candidates = Vec::<Player>::new();
    unsafe { EnumWindows(Some(visit), &mut candidates as *mut _ as LPARAM); }
    let mut paused = None;
    for player in candidates {
        let Some(state @ (1 | 2)) = player.send(PLAY_STATUS, 0) else { continue; };
        let total = player.send(TOTAL, 0).unwrap_or(0).max(0);
        let position = if total > 0 { player.send(POSITION, 0).unwrap_or(0).clamp(0, total) } else { 0 };
        let mut title = [0u16; 512];
        let len = unsafe { GetWindowTextW(player.handle as HWND, title.as_mut_ptr(), title.len() as i32) }.max(0) as usize;
        let title = String::from_utf16_lossy(&title[..len]);
        let result = (player, json!({
            "title": title, "artist": "", "playing": state == 2,
            "position": position as f64 / 1000., "start": 0, "end": total as f64 / 1000.,
            "seek": total > 0, "toggle": true, "next": true, "previous": true,
        }));
        if state == 2 { return Some(result); }
        if paused.is_none() { paused = Some(result); }
    }
    paused
}
