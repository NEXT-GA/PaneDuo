use std::{cell::{Cell, RefCell}, ptr::null_mut};
use tauri::{AppHandle, Emitter};
use windows_sys::Win32::{
    Foundation::{LPARAM, LRESULT, WPARAM},
    System::LibraryLoader::GetModuleHandleW,
    UI::{
        Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT},
        WindowsAndMessaging::{CallNextHookEx, SetWindowsHookExW, UnhookWindowsHookEx, HC_ACTION,
            HHOOK, KBDLLHOOKSTRUCT, LLKHF_INJECTED, WH_KEYBOARD_LL, WM_KEYDOWN, WM_KEYUP,
            WM_SYSKEYDOWN, WM_SYSKEYUP},
    },
};

thread_local! {
    static ACTIVE: RefCell<Option<(HHOOK, AppHandle)>> = const { RefCell::new(None) };
    static CAPTURED: Cell<bool> = const { Cell::new(false) };
}

fn down(key: u16) -> bool { unsafe { GetAsyncKeyState(i32::from(key)) < 0 } }

unsafe extern "system" fn keyboard(code: i32, message: WPARAM, event: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 && event != 0 {
        let key = &*(event as *const KBDLLHOOKSTRUCT);
        if key.vkCode == u32::from(b'C') && key.flags & LLKHF_INJECTED == 0 {
            let message = message as u32;
            if matches!(message, WM_KEYUP | WM_SYSKEYUP) && CAPTURED.replace(false) { return 1; }
            if matches!(message, WM_KEYDOWN | WM_SYSKEYDOWN) {
                if CAPTURED.get() { return 1; }
                if (down(VK_LWIN) || down(VK_RWIN)) && down(VK_SHIFT) && !down(VK_CONTROL) && !down(VK_MENU) {
                    if let Some(app) = ACTIVE.with_borrow(|active| active.as_ref().map(|(_, app)| app.clone())) {
                        CAPTURED.set(true);
                        let _ = app.emit_to("controller", "pick-color-shortcut", ());
                        return 1;
                    }
                }
            }
        }
    }
    CallNextHookEx(null_mut(), code, message, event)
}

pub async fn configure(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let (send, receive) = tauri::async_runtime::channel(1);
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let result = ACTIVE.with_borrow_mut(|active| {
            if enabled && active.is_none() {
                let hook = unsafe { SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard), GetModuleHandleW(null_mut()), 0) };
                if hook.is_null() { return Err(std::io::Error::last_os_error().to_string()); }
                *active = Some((hook, handle));
            } else if !enabled {
                if let Some((hook, _)) = active.as_ref() {
                    if unsafe { UnhookWindowsHookEx(*hook) } == 0 { return Err(std::io::Error::last_os_error().to_string()); }
                    *active = None;
                    CAPTURED.set(false);
                }
            }
            Ok(())
        });
        let _ = send.try_send(result);
    }).map_err(|error| error.to_string())?;
    let mut receive = receive;
    receive.recv().await.ok_or_else(|| "Shortcut hook stopped".to_string())?
}
