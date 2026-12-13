use std::{mem::{size_of, zeroed}, thread, time::Duration};
use serde::{Serialize, Deserialize};
use windows_sys::Win32::{
    Foundation::HWND,
    System::DataExchange::GetClipboardSequenceNumber,
    UI::{
        Input::KeyboardAndMouse::{
            GetAsyncKeyState, SendInput, INPUT, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
            VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN, VK_V,
        },
        WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId, IsWindow, SetForegroundWindow},
    },
};

#[derive(Clone, Copy, Serialize, Deserialize)]
pub struct PasteTarget {
    handle: usize,
    process: u32,
}

pub fn sequence() -> u32 { unsafe { GetClipboardSequenceNumber() } }

pub fn foreground_target() -> Option<PasteTarget> {
    unsafe {
        let hwnd = GetForegroundWindow();
        let mut process = 0;
        GetWindowThreadProcessId(hwnd, &mut process);
        (process != 0 && process != std::process::id())
            .then_some(PasteTarget { handle: hwnd as usize, process })
    }
}

pub fn paste(target: PasteTarget, expected: u32) -> bool {
    unsafe {
        let hwnd = target.handle as HWND;
        let mut process = 0;
        if IsWindow(hwnd) == 0 || GetWindowThreadProcessId(hwnd, &mut process) == 0
            || process != target.process || process == std::process::id() { return false; }
        let foreground = GetForegroundWindow();
        if foreground != hwnd {
            let mut active_process = 0;
            GetWindowThreadProcessId(foreground, &mut active_process);
            if active_process != 0 && active_process != std::process::id() { return false; }
            SetForegroundWindow(hwnd);
        }
        for _ in 0..20 {
            if [VK_SHIFT, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN].iter()
                .all(|key| GetAsyncKeyState(i32::from(*key)) >= 0) { break; }
            thread::sleep(Duration::from_millis(20));
        }
        if sequence() != expected || GetForegroundWindow() != hwnd || [VK_SHIFT, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN].iter()
            .any(|key| GetAsyncKeyState(i32::from(*key)) < 0) { return false; }
        let key = |code, flags| {
            let mut input: INPUT = zeroed();
            input.r#type = INPUT_KEYBOARD;
            input.Anonymous.ki = KEYBDINPUT { wVk: code, wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 };
            input
        };
        let keys = [key(VK_CONTROL, 0), key(VK_V, 0), key(VK_V, KEYEVENTF_KEYUP), key(VK_CONTROL, KEYEVENTF_KEYUP)];
        SendInput(keys.len() as u32, keys.as_ptr(), size_of::<INPUT>() as i32) == keys.len() as u32
    }
}
