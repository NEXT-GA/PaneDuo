use std::{
    cell::Cell,
    mem::size_of,
    ptr::{null, null_mut},
    sync::{Mutex, atomic::{AtomicU64, Ordering}},
    thread,
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
    Graphics::{
        Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS},
        Gdi::*,
    },
    System::{LibraryLoader::GetModuleHandleW, Threading::GetCurrentProcessId},
    UI::{HiDpi::*, Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};

#[derive(Default)]
pub struct Snap(Mutex<State>);

#[derive(Default)]
struct State {
    pending: Option<Pending>,
    revision: u64,
    running: bool,
    undo: Option<Placement>,
}

struct Pending {
    token: u64,
    placement: Placement,
    released: bool,
}

#[derive(Clone, Copy)]
struct Placement {
    handle: isize,
    pid: u32,
    thread: u32,
    original: WINDOWPLACEMENT,
}

impl Placement {
    fn hwnd(self) -> HWND { self.handle as HWND }

    unsafe fn valid(self) -> bool {
        let mut pid = 0;
        GetWindowThreadProcessId(self.hwnd(), &mut pid) == self.thread && pid == self.pid
    }
}

#[tauri::command]
pub async fn undo_snap(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<bool, String> {
    if window.label() != "controller" { return Err("Invalid snap caller".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let snap = app.state::<Snap>();
        let placement = {
            let mut state = snap.0.lock().unwrap();
            if state.running { return Ok(false); }
            let Some(placement) = state.undo.take() else { return Ok(false); };
            state.running = true;
            placement
        };
        let _dpi = DpiContext::physical();
        let valid = unsafe { placement.valid() };
        let restored = valid && unsafe { restore(placement) };
        let mut state = snap.0.lock().unwrap();
        state.running = false;
        if valid && !restored {
            state.undo = Some(placement);
            return Err("Could not restore the previous window position".into());
        }
        Ok(restored)
    }).await.map_err(|error| error.to_string())?
}

struct DpiContext(DPI_AWARENESS_CONTEXT);
impl DpiContext {
    fn physical() -> Self {
        Self(unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) })
    }
}
impl Drop for DpiContext {
    fn drop(&mut self) {
        if !self.0.is_null() { unsafe { SetThreadDpiAwarenessContext(self.0); } }
    }
}

fn cursor() -> Option<POINT> {
    let mut point = POINT::default();
    (unsafe { GetPhysicalCursorPos(&mut point) } != 0).then_some(point)
}

unsafe fn target(point: POINT) -> Option<Placement> {
    let hwnd = GetAncestor(WindowFromPhysicalPoint(point), GA_ROOT);
    let mut pid = 0;
    let thread = GetWindowThreadProcessId(hwnd, &mut pid);
    if thread == 0 || pid == GetCurrentProcessId() || IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
        return None;
    }
    let style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
    let extended = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
    if style & WS_THICKFRAME == 0 || extended & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) != 0 {
        return None;
    }
    let mut cloaked = 0u32;
    if DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED as u32, (&mut cloaked as *mut u32).cast(), 4) >= 0 && cloaked != 0 {
        return None;
    }
    let mut original = WINDOWPLACEMENT { length: size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
    if GetWindowPlacement(hwnd, &mut original) == 0 { return None; }
    Some(Placement { handle: hwnd as isize, pid, thread, original })
}

fn rect(rect: RECT) -> [i32; 4] { [rect.left, rect.top, rect.right, rect.bottom] }

#[cfg(test)]
fn zone_rect(area: [i32; 4], [left, top, right, bottom]: [i32; 4]) -> [i32; 4] {
    let [x, y, r, b] = area;
    let offset = |span: i32, percent: i32| (span * percent + 50) / 100;
    [x + offset(r - x, left), y + offset(b - y, top), x + offset(r - x, right), y + offset(b - y, bottom)]
}

#[cfg(test)]
fn contains([l, t, r, b]: [i32; 4], point: POINT) -> bool {
    point.x >= l && point.x < r && point.y >= t && point.y < b
}

#[cfg(test)]
unsafe fn monitor_dpi(monitor: HMONITOR) -> u32 {
    let (mut x, mut y) = (96, 96);
    let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut x, &mut y);
    x.max(96)
}

#[cfg(test)]
const OVERLAY_CLASS: &[u16] = &[80, 97, 110, 101, 68, 117, 111, 83, 110, 97, 112, 0]; // PaneDuoSnap

#[cfg(test)]
unsafe extern "system" fn paint_overlay(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if msg == WM_PAINT {
        let mut paint = PAINTSTRUCT::default();
        let dc = BeginPaint(hwnd, &mut paint);
        let brush = CreateSolidBrush(if GetWindowLongPtrW(hwnd, GWLP_USERDATA) != 0 { 0x00f8c65c } else { 0x004d77ee });
        FillRect(dc, &paint.rcPaint, brush);
        DeleteObject(brush);
        EndPaint(hwnd, &paint);
        return 0;
    }
    DefWindowProcW(hwnd, msg, w, l)
}

#[cfg(test)]
struct Overlay(HWND);
#[cfg(test)]
impl Overlay {
    unsafe fn new() -> Option<Self> {
        let module = GetModuleHandleW(null());
        RegisterClassW(&WNDCLASSW {
            lpfnWndProc: Some(paint_overlay), hInstance: module, lpszClassName: OVERLAY_CLASS.as_ptr(), ..Default::default()
        });
        let hwnd = CreateWindowExW(WS_EX_NOACTIVATE | WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_TOOLWINDOW,
            OVERLAY_CLASS.as_ptr(), null(), WS_POPUP, 0, 0, 0, 0, null_mut(), null_mut(), module, null());
        if hwnd.is_null() { return None; }
        let overlay = Self(hwnd);
        (SetLayeredWindowAttributes(hwnd, 0, 228, LWA_ALPHA) != 0).then_some(overlay)
    }

    unsafe fn show(&self, zone: Option<([i32; 4], u32, bool)>) {
        let Some(([l, t, r, b], dpi, fits)) = zone else { ShowWindow(self.0, SW_HIDE); return; };
        let stroke = ((3 * dpi + 48) / 96) as i32;
        let (width, height) = (r - l, b - t);
        let region = CreateRectRgn(0, 0, width, height);
        let inside = CreateRectRgn(stroke, stroke, width - stroke, height - stroke);
        CombineRgn(region, region, inside, RGN_DIFF);
        DeleteObject(inside);
        if SetWindowRgn(self.0, region, 1) == 0 { DeleteObject(region); }
        SetWindowLongPtrW(self.0, GWLP_USERDATA, fits as isize);
        SetWindowPos(self.0, HWND_TOPMOST, l, t, width, height, SWP_NOACTIVATE | SWP_SHOWWINDOW);
        InvalidateRect(self.0, null(), 0);
        UpdateWindow(self.0);
    }
}
#[cfg(test)]
impl Drop for Overlay { fn drop(&mut self) { unsafe { DestroyWindow(self.0); } } }

const MAX_HOLD: Duration = Duration::from_secs(30);
const POINTER_INTERVAL: Duration = Duration::from_millis(15);

#[derive(Clone, Copy)]
struct Chord {
    key: u16,
    modifiers: [bool; 4],
}

const MODIFIER_KEYS: [[u16; 2]; 4] = [
    [VK_LCONTROL, VK_RCONTROL],
    [VK_LMENU, VK_RMENU],
    [VK_LSHIFT, VK_RSHIFT],
    [VK_LWIN, VK_RWIN],
];

impl Chord {
    fn parse(binding: &str) -> Option<Self> {
        let (modifiers, key) = binding.rsplit_once('+').unwrap_or(("", binding));
        let key = match key.as_bytes() {
            [letter] if letter.is_ascii_alphanumeric() => u16::from(letter.to_ascii_uppercase()),
            _ => {
                if let Some(number) = key.strip_prefix('F').and_then(|key| key.parse::<u16>().ok()).filter(|n| (1..=24).contains(n)) {
                    VK_F1 + number - 1
                } else {
                    static KEYS: std::sync::OnceLock<std::collections::HashMap<String, u16>> = std::sync::OnceLock::new();
                    *KEYS.get_or_init(|| serde_json::from_str(include_str!("../../src/core/snap-keys.json")).expect("valid snap keys")).get(key)?
                }
            }
        };
        let mut chord = Self { key, modifiers: [false; 4] };
        for modifier in modifiers.split('+').filter(|value| !value.is_empty()) {
            let index = match modifier {
                "Control" | "Ctrl" => 0,
                "Alt" => 1,
                "Shift" => 2,
                "Super" | "Win" => 3,
                _ => return None,
            };
            chord.modifiers[index] = true;
        }
        Some(chord)
    }

    fn held(self, mut pressed: impl FnMut(u16) -> bool) -> bool {
        pressed(self.key) && self.modifiers.into_iter().zip(MODIFIER_KEYS).all(|(required, [left, right])|
            !required || pressed(left) || pressed(right))
    }

}

fn key_down(vkey: u16) -> bool {
    unsafe { GetAsyncKeyState(i32::from(vkey)) < 0 }
}

pub fn mouse_binding(binding: &str) -> bool {
    matches!(binding, "MouseMiddle" | "MouseBack" | "MouseForward")
}

pub fn configure_mouse_binding(app: &tauri::AppHandle, binding: Option<&str>) {
    static REVISION: AtomicU64 = AtomicU64::new(0);
    let generation = REVISION.fetch_add(1, Ordering::Relaxed) + 1;
    let Some(binding) = binding.filter(|key| mouse_binding(key)) else { return; };
    let chord = Chord::parse(binding).expect("mouse button key");
    let binding = binding.to_owned();
    let app = app.clone();
    thread::spawn(move || {
        let mut was_down = chord.held(key_down);
        while REVISION.load(Ordering::Relaxed) == generation {
            let down = chord.held(key_down);
            if down && !was_down { begin(app.clone(), &binding); }
            was_down = down;
            thread::sleep(Duration::from_millis(12));
        }
    });
}

#[derive(Clone, Copy)]
struct GestureEnd {
    point: Option<POINT>,
    cancelled: bool,
}

impl GestureEnd {
    fn can_move(self) -> bool {
        !self.cancelled && self.point.is_some()
    }
}

thread_local! {
    static CLICK_STARTED: Cell<bool> = const { Cell::new(false) };
    static GESTURE_END: Cell<Option<GestureEnd>> = const { Cell::new(None) };
}

unsafe extern "system" fn watch_keyboard(code: i32, message: WPARAM, event: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 && event != 0 && GESTURE_END.get().is_none() {
        let key = (*(event as *const KBDLLHOOKSTRUCT)).vkCode as u16;
        let message = message as u32;
        let cancelled = key == VK_ESCAPE && matches!(message, WM_KEYDOWN | WM_SYSKEYDOWN);
        if cancelled {
            GESTURE_END.set(Some(GestureEnd { point: cursor(), cancelled: true }));
            return 1;
        }
    }
    CallNextHookEx(null_mut(), code, message, event)
}

unsafe extern "system" fn watch_click(code: i32, message: WPARAM, event: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 && event != 0 {
        match message as u32 {
            WM_LBUTTONDOWN if GESTURE_END.get().is_none() => {
                CLICK_STARTED.set(true);
                return 1;
            }
            WM_LBUTTONUP if CLICK_STARTED.replace(false) => {
                if GESTURE_END.get().is_none() {
                    let point = (*(event as *const MSLLHOOKSTRUCT)).pt;
                    GESTURE_END.set(Some(GestureEnd { point: Some(point), cancelled: false }));
                }
                return 1;
            }
            _ => {}
        }
    }
    CallNextHookEx(null_mut(), code, message, event)
}

struct GestureHooks(HHOOK, HHOOK);

impl GestureHooks {
    fn install() -> Self {
        unsafe {
            let module = GetModuleHandleW(null());
            Self(SetWindowsHookExW(WH_KEYBOARD_LL, Some(watch_keyboard), module, 0),
                SetWindowsHookExW(WH_MOUSE_LL, Some(watch_click), module, 0))
        }
    }
}

impl Drop for GestureHooks {
    fn drop(&mut self) {
        if !self.0.is_null() { unsafe { UnhookWindowsHookEx(self.0); } }
        if !self.1.is_null() { unsafe { UnhookWindowsHookEx(self.1); } }
    }
}

pub fn begin(app: tauri::AppHandle, binding: &str) {
    if Chord::parse(binding).is_none() { return; }
    let started = Instant::now();
    let _dpi = DpiContext::physical();
    let Some(point) = cursor() else { return; };
    let Some(placement) = (unsafe { target(point) }) else { return; };
    let snap = app.state::<Snap>();
    let token = {
        let mut state = snap.0.lock().unwrap();
        if state.running || state.pending.as_ref().is_some_and(|pending| !pending.released) { return; }
        state.revision += 1;
        let token = state.revision;
        state.pending = Some(Pending { token, placement, released: false });
        token
    };
    let worker_app = app.clone();
    if thread::Builder::new().name("pane-duo-snap-gesture".into())
        .spawn(move || monitor_gesture(worker_app, token, point, started)).is_err() {
        clear_pending(&snap, token);
    }
}

fn clear_pending(snap: &Snap, token: u64) {
    let mut state = snap.0.lock().unwrap();
    if state.pending.as_ref().is_some_and(|pending| pending.token == token) { state.pending = None; }
}

fn monitor_gesture(app: tauri::AppHandle, token: u64, anchor: POINT, started: Instant) {
    let _dpi = DpiContext::physical();
    let snap = app.state::<Snap>();
    let hook = GestureHooks::install();
    if hook.1.is_null() || key_down(VK_ESCAPE) || app.emit_to("controller", "snap-menu",
        serde_json::json!({ "token": token, "x": anchor.x, "y": anchor.y })).is_err() {
        clear_pending(&snap, token);
        return;
    }
    let mut last = anchor;
    let mut last_sent = started;
    let end = loop {
        unsafe {
            let mut message = MSG::default();
            while PeekMessageW(&mut message, null_mut(), 0, 0, PM_REMOVE) != 0 {
                DispatchMessageW(&message);
            }
        }
        if !snap.0.lock().unwrap().pending.as_ref().is_some_and(|pending| pending.token == token) { return; }
        if let Some(end) = GESTURE_END.take() { break end; }
        let now = Instant::now();
        let cancelled = key_down(VK_ESCAPE) || now.saturating_duration_since(started) >= MAX_HOLD;
        if cancelled { break GestureEnd { point: cursor(), cancelled }; }
        if now.saturating_duration_since(last_sent) >= POINTER_INTERVAL {
            if let Some(point) = cursor().filter(|point| (point.x, point.y) != (last.x, last.y)) {
                if app.emit_to("controller", "snap-menu-pointer",
                    serde_json::json!({ "token": token, "x": point.x, "y": point.y })).is_err() {
                    clear_pending(&snap, token);
                    return;
                }
                last = point;
                last_sent = now;
            }
        }
        unsafe { MsgWaitForMultipleObjectsEx(0, null(), 8, QS_ALLINPUT, MWMO_INPUTAVAILABLE); }
    };
    drop(hook);
    let cancelled = !end.can_move();
    {
        let mut state = snap.0.lock().unwrap();
        let Some(pending) = state.pending.as_mut().filter(|pending| pending.token == token) else { return; };
        if cancelled { state.pending = None; } else { pending.released = true; }
    }
    let point = end.point.unwrap_or(last);
    if app.emit_to("controller", "snap-menu-release",
        serde_json::json!({ "token": token, "x": point.x, "y": point.y, "cancelled": cancelled })).is_err() {
        clear_pending(&snap, token);
    }
}

#[tauri::command]
pub fn cancel_snap(window: tauri::WebviewWindow, snap: tauri::State<Snap>, token: u64) {
    if window.label() != "controller" { return; }
    clear_pending(&snap, token);
}

#[tauri::command]
pub async fn move_snap(window: tauri::WebviewWindow, app: tauri::AppHandle, token: u64, zone: [i32; 4]) -> Result<&'static str, String> {
    if window.label() != "controller" { return Err("Invalid snap caller".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let snap = app.state::<Snap>();
        let placement = {
            let mut state = snap.0.lock().unwrap();
            if state.running { return "expired"; }
            let Some(pending) = state.pending.as_ref().filter(|pending| pending.token == token && pending.released) else { return "expired"; };
            let placement = pending.placement;
            state.pending = None;
            state.running = true;
            placement
        };
        let _dpi = DpiContext::physical();
        let result = unsafe { move_to_zone(placement, zone) };
        let mut state = snap.0.lock().unwrap();
        state.running = false;
        if result == "moved" {
            state.undo = Some(placement);
        }
        result
    }).await.map_err(|error| error.to_string())
}

unsafe fn move_to_zone(placement: Placement, zone: [i32; 4]) -> &'static str {
    if !placement.valid() || IsIconic(placement.hwnd()) != 0 { return "expired"; }
    let [left, top, right, bottom] = zone;
    if left >= right || top >= bottom { return "invalid"; }
    let monitor = MonitorFromPoint(POINT { x: left, y: top }, MONITOR_DEFAULTTONULL);
    let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    if monitor.is_null() || GetMonitorInfoW(monitor, &mut info) == 0 { return "invalid"; }
    let area = info.rcWork;
    if left < area.left || top < area.top || right > area.right || bottom > area.bottom { return "invalid"; }
    if frame(placement.hwnd()).is_some_and(|(_, visible)| frame_matches(visible, zone)) { return "unchanged"; }
    place(placement, zone)
}

unsafe fn restore(placement: Placement) -> bool {
    let mut original = placement.original;
    original.flags |= WPF_ASYNCWINDOWPLACEMENT;
    if original.showCmd == SW_SHOWNORMAL as u32 { original.showCmd = SW_SHOWNOACTIVATE as u32; }
    SetWindowPlacement(placement.hwnd(), &original) != 0
}

unsafe fn frame(hwnd: HWND) -> Option<([i32; 4], [i32; 4])> {
    let mut outer = RECT::default();
    if GetWindowRect(hwnd, &mut outer) == 0 { return None; }
    let mut visible = RECT::default();
    let use_outer = DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS as u32,
        (&mut visible as *mut RECT).cast(), size_of::<RECT>() as u32) < 0;
    Some((rect(outer), rect(if use_outer { outer } else { visible })))
}

const FRAME_TOLERANCE: u32 = 2;

fn frame_matches(actual: [i32; 4], requested: [i32; 4]) -> bool {
    actual.into_iter().zip(requested).all(|(actual, target)| actual.abs_diff(target) <= FRAME_TOLERANCE)
}

fn frame_exceeds_zone([l, t, r, b]: [i32; 4], [x, y, right, bottom]: [i32; 4]) -> bool {
    l.abs_diff(x) <= FRAME_TOLERANCE && t.abs_diff(y) <= FRAME_TOLERANCE
        && (i64::from(r) - i64::from(l) > i64::from(right) - i64::from(x) + i64::from(FRAME_TOLERANCE)
            || i64::from(b) - i64::from(t) > i64::from(bottom) - i64::from(y) + i64::from(FRAME_TOLERANCE))
}

unsafe fn place(placement: Placement, zone: [i32; 4]) -> &'static str {
    let hwnd = placement.hwnd();
    if !placement.valid() || IsIconic(hwnd) != 0 { return "expired"; }
    let mut changed = false;
    let mut attempted = false;
    if IsZoomed(hwnd) != 0 {
        let mut normal = placement.original;
        normal.flags = WPF_ASYNCWINDOWPLACEMENT;
        normal.showCmd = SW_SHOWNOACTIVATE as u32;
        if SetWindowPlacement(hwnd, &normal) == 0 { return "failed"; }
        changed = true;
        let deadline = Instant::now() + Duration::from_millis(350);
        while IsZoomed(hwnd) != 0 && placement.valid() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
    }
    // A window's tracking limits describe interactive resizing at its current
    // DPI. Let Windows attempt the placement, then inspect the visible frame.
    for _ in 0..2 {
        if !placement.valid() || IsZoomed(hwnd) != 0 { break; }
        let Some((outer, visible)) = frame(hwnd) else { break; };
        if frame_matches(visible, zone) { return if changed { "moved" } else { "unchanged" }; }
        let [l, t, r, b] = std::array::from_fn(|i| zone[i] + outer[i] - visible[i]);
        if SetWindowPos(hwnd, null_mut(), l, t, r - l, b - t,
            SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS) == 0 { break; }
        changed = true;
        attempted = true;
        let deadline = Instant::now() + Duration::from_millis(250);
        let mut last = None;
        let mut settled = 0;
        while placement.valid() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
            if let Some((current_outer, current_visible)) = frame(hwnd) {
                if frame_matches(current_visible, zone) { return "moved"; }
                let current = (current_outer, current_visible);
                if current_outer != outer && last == Some(current) {
                    settled += 1;
                    if settled == 3 { break; }
                } else {
                    settled = 0;
                }
                last = Some(current);
            }
        }
    }
    if !placement.valid() { return "expired"; }
    let too_small = attempted && frame(hwnd).is_some_and(|(_, visible)| frame_exceeds_zone(visible, zone));
    if changed { restore(placement); }
    if too_small { "too-small" } else { "failed" }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chord_accepts_standard_keys_and_driver_remapped_function_keys() {
        let chord = Chord::parse("Control+Alt+Z").unwrap();
        let pressed = |key| matches!(key, VK_LCONTROL | VK_RCONTROL | VK_RMENU) || key == u16::from(b'Z');
        assert!(chord.held(pressed));
        assert!(Chord::parse("F13").unwrap().held(|key| key == VK_F1 + 12));
        assert!(Chord::parse("Super+Shift+7").unwrap().held(|key|
            matches!(key, VK_RSHIFT | VK_LWIN) || key == u16::from(b'7')));
        assert!(Chord::parse("Control+Alt+Escape").is_none());
    }

    #[test]
    fn selection_requires_a_click_and_cancellation_cannot_place() {
        let click = |cancelled| GestureEnd {
            point: Some(POINT { x: -78, y: 174 }),
            cancelled,
        };
        assert!(!click(true).can_move());
        assert!(click(false).can_move());
    }

    #[test]
    fn adjacent_zones_share_one_physical_boundary_on_negative_origin() {
        let area = [-1539, -300, 0, 2171];
        let left = zone_rect(area, [0, 0, 70, 100]);
        let right = zone_rect(area, [70, 0, 100, 100]);
        assert_eq!(left[2], right[0]);
        let seam = POINT { x: right[0], y: 0 };
        assert!(!contains(left, seam));
        assert!(contains(right, seam));
        assert!(!contains(right, POINT { x: -1, y: area[3] }));
    }

    #[test]
    fn classifies_a_resize_using_the_actual_visible_frame() {
        let zone = [-600, 50, 0, 500];
        assert!(frame_matches([-599, 51, 1, 501], zone));
        assert!(!frame_exceeds_zone([-600, 50, 2, 502], zone));
        assert!(frame_exceeds_zone([-600, 50, 30, 500], zone));
        assert!(!frame_exceeds_zone([50, 50, 700, 500], zone));
    }

    #[test]
    #[ignore = "requires a Windows desktop with at least two active monitors"]
    fn desktop_preview_and_window_frames_use_the_same_work_area() {
        let _dpi = DpiContext::physical();
        unsafe {
            let mut monitors = Vec::<(RECT, u32)>::new();
            unsafe extern "system" fn collect(monitor: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> i32 {
                let mut info = MONITORINFO::default();
                info.cbSize = size_of::<MONITORINFO>() as u32;
                if GetMonitorInfoW(monitor, &mut info) != 0 {
                    (*(data as *mut Vec<(RECT, u32)>)).push((info.rcWork, monitor_dpi(monitor)));
                }
                1
            }
            EnumDisplayMonitors(null_mut(), null(), Some(collect), (&mut monitors as *mut Vec<(RECT, u32)>) as LPARAM);
            assert!(monitors.len() >= 2, "Need two active monitors");
            let module = GetModuleHandleW(null());
            let overlay = Overlay::new().expect("native preview window");
            assert_ne!(SetLayeredWindowAttributes(overlay.0, 0, 0, LWA_ALPHA), 0);
            let foreground = GetForegroundWindow();
            let (origin, origin_dpi) = monitors[0];
            let class = [83, 84, 65, 84, 73, 67, 0]; // STATIC
            let hwnd = CreateWindowExW(WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_LAYERED,
                class.as_ptr(), null(), WS_OVERLAPPEDWINDOW, origin.left + 30, origin.top + 30, 500, 420,
                null_mut(), null_mut(), module, null());
            assert!(!hwnd.is_null());
            let window = Overlay(hwnd);
            assert_ne!(SetLayeredWindowAttributes(window.0, 0, 0, LWA_ALPHA), 0);
            ShowWindow(window.0, SW_SHOWNOACTIVATE);
            let mut original = WINDOWPLACEMENT { length: size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
            assert_ne!(GetWindowPlacement(window.0, &mut original), 0);
            let initial = frame(window.0).unwrap().1;
            let mut pid = 0;
            let thread = GetWindowThreadProcessId(window.0, &mut pid);
            let placement = Placement { handle: window.0 as isize, pid, thread, original };
            for (destination, dpi) in &monitors[1..] {
                let area = rect(*destination);
                let zone = if area[2] - area[0] > area[3] - area[1] { zone_rect(area, [0, 0, 70, 100]) } else { zone_rect(area, [0, 0, 100, 70]) };
                overlay.show(Some((zone, *dpi, true)));
                assert_eq!(frame(overlay.0).unwrap().0, zone);
                overlay.show(None);
                assert_eq!(move_to_zone(placement, zone), "moved", "snap from {origin_dpi} DPI to {dpi} DPI: {zone:?}");
                assert_eq!(frame(window.0).unwrap().1, zone);
                assert!(restore(placement));
                assert_eq!(frame(window.0).unwrap().1, initial);
                println!("Verified {origin_dpi} → {dpi} DPI: {zone:?}");
            }
            assert_eq!(GetForegroundWindow(), foreground);
        }
    }
}
