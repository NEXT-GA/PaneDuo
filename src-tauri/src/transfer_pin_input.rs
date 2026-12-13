use std::{cell::RefCell, collections::HashMap, ptr::{null, null_mut}};
use tauri::{Emitter, WebviewWindow};
use windows_sys::Win32::{
    Foundation::{LPARAM, LRESULT, RECT, WPARAM},
    System::LibraryLoader::GetModuleHandleW,
    UI::{
        WindowsAndMessaging::{
            CallNextHookEx, GetAncestor, GetWindowLongPtrW, GetWindowRect, SetWindowsHookExW,
            UnhookWindowsHookEx, WindowFromPoint, GA_ROOT, GWL_EXSTYLE, HHOOK, MSLLHOOKSTRUCT,
            WH_MOUSE_LL, WM_MOUSEWHEEL, WS_EX_TRANSPARENT,
        },
    },
};

#[derive(Default)]
struct PinInput {
    hook: HHOOK,
    windows: HashMap<usize, WebviewWindow>,
}

thread_local! {
    static INPUT: RefCell<PinInput> = RefCell::new(PinInput::default());
}

pub fn attach(window: WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    INPUT.with(|state| {
        let mut state = state.borrow_mut();
        if state.hook.is_null() {
            state.hook = unsafe {
                SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_wheel), GetModuleHandleW(null()), 0)
            };
        }
        if !state.hook.is_null() {
            state.windows.insert(hwnd.0 as usize, window);
        }
    });
}

pub fn detach(label: &str) {
    INPUT.with(|state| {
        let mut state = state.borrow_mut();
        state.windows.retain(|_, window| window.label() != label);
        if state.windows.is_empty() && !state.hook.is_null() {
            unsafe { UnhookWindowsHookEx(state.hook) };
            state.hook = null_mut();
        }
    });
}

unsafe extern "system" fn mouse_wheel(code: i32, message: WPARAM, data: LPARAM) -> LRESULT {
    if code == 0 && message == WM_MOUSEWHEEL as usize {
        let event = &*(data as *const MSLLHOOKSTRUCT);
        let hwnd = GetAncestor(WindowFromPoint(event.pt), GA_ROOT);
        let window = INPUT.with(|state| {
            state.try_borrow().ok()?.windows.get(&(hwnd as usize)).cloned()
        });
        if let Some(window) = window {
            let transparent = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TRANSPARENT as isize != 0;
            let mut bounds = RECT::default();
            let delta = (event.mouseData >> 16) as i16;
            if !transparent && delta != 0 && GetWindowRect(hwnd, &mut bounds) != 0
                && bounds.right > bounds.left && bounds.bottom > bounds.top
            {
                let fraction = |point, start, end| {
                    (f64::from(point - start) / f64::from(end - start)).clamp(0.0, 1.0)
                };
                let sent = window.emit_to(window.label(), "transfer-pin-wheel", serde_json::json!({
                    "steps": f64::from(delta) / 120.0,
                    "x": fraction(event.pt.x, bounds.left, bounds.right),
                    "y": fraction(event.pt.y, bounds.top, bounds.bottom),
                }));
                if sent.is_ok() { return 1; }
            }
        }
    }
    CallNextHookEx(null_mut(), code, message, data)
}
