use crate::mouse_routing::{Display, Layout, Point};
use std::{
    cell::RefCell,
    io::{self, BufRead, BufReader, Write},
    mem::size_of,
    os::windows::process::CommandExt,
    panic::catch_unwind,
    process::{Child, ChildStdin, Command, Stdio},
    ptr::{null, null_mut},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
    System::{LibraryLoader::GetModuleHandleW, Threading::GetCurrentThreadId},
    UI::{
        HiDpi::{
            SetProcessDpiAwarenessContext, SetThreadDpiAwarenessContext,
            DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
        },
        Input::*,
        WindowsAndMessaging::*,
    },
};

struct Router {
    layout: Layout,
    last: Option<Point>,
}

thread_local! {
    static ROUTER: RefCell<Option<Router>> = const { RefCell::new(None) };
}

#[cfg(test)]
const LIVE_TEST_INPUT: usize = 0x5044_5150;
#[cfg(test)]
const LIVE_TEST_RIGHT_EDGE: usize = LIVE_TEST_INPUT + 1;
#[cfg(test)]
static DIRECT_CROSSINGS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

pub(super) const WORKER_ARGUMENT: &str = "--mouse-native-worker";

pub(super) struct MouseWorker {
    process: Child,
    input: Option<ChildStdin>,
}

impl MouseWorker {
    pub fn start(displays: &[Display]) -> Result<Self, String> {
        let program = std::env::current_exe().map_err(|error| error.to_string())?;
        // Raw Input registrations are per process. Isolate this receiver from Tao's event loop.
        let mut process = Command::new(program)
            .arg(WORKER_ARGUMENT)
            .creation_flags(0x08000000)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| error.to_string())?;
        let output = process
            .stdout
            .take()
            .expect("mouse worker stdout was piped");
        let mut worker = Self {
            input: process.stdin.take(),
            process,
        };
        let input = worker.input.as_mut().expect("mouse worker stdin was piped");
        serde_json::to_writer(&mut *input, displays).map_err(|error| error.to_string())?;
        input.write_all(b"\n").map_err(|error| error.to_string())?;

        let (sender, receiver) = mpsc::sync_channel(1);
        thread::spawn(move || {
            let mut line = String::new();
            let result = BufReader::new(output).read_line(&mut line).map(|_| line);
            let _ = sender.send(result);
        });
        let reply = receiver
            .recv_timeout(Duration::from_secs(5))
            .map_err(|error| format!("Mouse worker: {error}"))?
            .map_err(|error| error.to_string())?;
        match reply.trim() {
            "ready" => Ok(worker),
            "" => Err("Mouse worker exited during startup".into()),
            error => Err(error.to_owned()),
        }
    }
}

impl Drop for MouseWorker {
    fn drop(&mut self) {
        self.input.take(); // EOF lets the worker remove the hook, including if PaneDuo exits unexpectedly.
        let deadline = Instant::now() + Duration::from_millis(600);
        while matches!(self.process.try_wait(), Ok(None)) {
            if Instant::now() >= deadline {
                let _ = self.process.kill();
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        let _ = self.process.wait();
    }
}

pub(super) fn run_worker() -> Result<(), String> {
    // A thread override alone does not protect cursor positioning inside the hook.
    unsafe {
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let mut input = io::stdin().lock();
    let mut line = String::new();
    input
        .read_line(&mut line)
        .map_err(|error| error.to_string())?;
    let displays = serde_json::from_str(&line).map_err(|error| error.to_string())?;
    let layout = Layout::new(displays)?;
    let _hook = MouseHook::start(layout)?;
    println!("ready");
    io::stdout().flush().map_err(|error| error.to_string())?;
    // Only the parent lifetime pipe is relevant after loading the layout.
    io::copy(&mut input, &mut io::sink()).map_err(|error| error.to_string())?;
    Ok(())
}

struct MouseHook {
    id: u32,
    thread: Option<thread::JoinHandle<()>>,
}

impl MouseHook {
    fn start(layout: Layout) -> Result<Self, String> {
        let (sender, receiver) = mpsc::sync_channel(1);
        let task = thread::Builder::new()
            .name("paneduo-mouse".into())
            .spawn(move || unsafe {
                let owner_dpi =
                    SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
                let mut message = MSG::default();
                PeekMessageW(&mut message, null_mut(), 0, 0, PM_NOREMOVE);
                let handle = GetModuleHandleW(null());
                let window = CreateWindowExW(
                    0,
                    windows_sys::w!("STATIC"),
                    null(),
                    0,
                    0,
                    0,
                    0,
                    0,
                    HWND_MESSAGE,
                    null_mut(),
                    handle,
                    null(),
                );
                if window.is_null() {
                    let _ = sender.send(Err(format!(
                        "Mouse input window: {}",
                        io::Error::last_os_error()
                    )));
                    return;
                }
                let registration = register_mouse(window, RIDEV_INPUTSINK);
                if registration == 0 {
                    let _ = sender.send(Err(format!(
                        "Raw mouse input: {}",
                        io::Error::last_os_error()
                    )));
                    DestroyWindow(window);
                    return;
                }
                ROUTER.with(|router| {
                    *router.borrow_mut() = Some(Router {
                        layout,
                        last: position(),
                    });
                });
                let hook = SetWindowsHookExW(WH_MOUSE_LL, Some(on_mouse), handle, 0);
                if hook.is_null() {
                    let _ = sender.send(Err(format!("Mouse hook: {}", io::Error::last_os_error())));
                } else {
                    if sender.send(Ok(GetCurrentThreadId())).is_ok() {
                        while GetMessageW(&mut message, null_mut(), 0, 0) > 0 {
                            if message.message == WM_INPUT {
                                on_raw_mouse(message.lParam);
                            }
                            DispatchMessageW(&message);
                        }
                    }
                    UnhookWindowsHookEx(hook);
                }
                register_mouse(null_mut(), RIDEV_REMOVE);
                DestroyWindow(window);
                SetThreadDpiAwarenessContext(owner_dpi);
            })
            .map_err(|error| error.to_string())?;
        match receiver.recv_timeout(std::time::Duration::from_secs(3)) {
            Ok(Ok(id)) => Ok(Self {
                id,
                thread: Some(task),
            }),
            Ok(Err(error)) => {
                let _ = task.join();
                Err(error)
            }
            Err(error) => Err(format!("Mouse thread did not start: {error}")),
        }
    }
}

impl Drop for MouseHook {
    fn drop(&mut self) {
        if let Some(thread) = self.thread.take() {
            unsafe {
                PostThreadMessageW(self.id, WM_QUIT, 0, 0);
            }
            let _ = thread.join();
        }
    }
}

unsafe fn register_mouse(window: HWND, flags: RAWINPUTDEVICE_FLAGS) -> i32 {
    let device = RAWINPUTDEVICE {
        usUsagePage: 1,
        usUsage: 2,
        dwFlags: flags,
        hwndTarget: window,
    };
    RegisterRawInputDevices(&device, 1, size_of::<RAWINPUTDEVICE>() as u32)
}

unsafe fn position() -> Option<Point> {
    let mut point = POINT::default();
    (GetPhysicalCursorPos(&mut point) != 0).then_some(Point(point.x, point.y))
}

unsafe extern "system" fn on_mouse(code: i32, message: WPARAM, data: LPARAM) -> LRESULT {
    if code >= 0 && message == WM_MOUSEMOVE as usize && data != 0 {
        let event = &*(data as *const MSLLHOOKSTRUCT);
        let next = Point(event.pt.x, event.pt.y);
        let physical = event.flags & LLMHF_INJECTED == 0;
        #[cfg(test)]
        let physical =
            physical || [LIVE_TEST_INPUT, LIVE_TEST_RIGHT_EDGE].contains(&event.dwExtraInfo);

        let handled = catch_unwind(|| {
            ROUTER.with(|context| {
                let Ok(mut context) = context.try_borrow_mut() else {
                    return false;
                };
                let Some(router) = context.as_mut() else {
                    return false;
                };
                let previous = router.last.replace(next);
                if !physical || previous.is_some_and(|point| router.layout.same_screen(point, next))
                {
                    return false;
                }
                // The last hook event can predate an external SetCursorPos or a
                // clipped move. Use the committed physical point at the edge.
                let Some(previous) = position() else {
                    return false;
                };

                let landing = router.layout.crossing(previous, next, true);
                #[cfg(test)]
                let landing = landing.or_else(|| {
                    (event.dwExtraInfo == LIVE_TEST_RIGHT_EDGE)
                        .then(|| router.layout.blocked(next, 18, 0))
                        .flatten()
                });
                let Some(landing) = landing else {
                    return false;
                };

                // Let the original event proceed unless the replacement point is
                // already committed. Reentrant events from SetCursorPos pass through.
                if !move_across(landing) {
                    return false;
                }
                router.last = Some(landing);
                #[cfg(test)]
                DIRECT_CROSSINGS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                true
            })
        })
        .unwrap_or(false);
        if handled {
            return 1;
        }
    }
    CallNextHookEx(null_mut(), code, message, data)
}

#[cfg(test)]
mod desktop_test {
    use super::*;
    use std::sync::atomic::Ordering::Relaxed;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_MOUSE, MOUSEEVENTF_MOVE,
    };

    #[test]
    #[ignore = "moves the system pointer briefly; run only with interactive permission"]
    fn windows_crossing_works_with_calibration_and_after_disabling() {
        unsafe {
            SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let mut monitors: Vec<_> = crate::native::displays()
                .into_iter()
                .map(|monitor| {
                    let rect = &monitor["physical"];
                    ["x", "y", "width", "height"].map(|key| rect[key].as_f64().unwrap() as i32)
                })
                .collect();
            monitors.sort_unstable_by_key(|rect| rect[0]);
            let pair = monitors
                .windows(2)
                .find(|pair| {
                    let [x, y, w, h] = pair[0];
                    let [right_x, right_y, _, right_h] = pair[1];
                    x + w == right_x && (y + h).min(right_y + right_h) - y.max(right_y) > 650
                })
                .expect("test needs two adjacent Windows displays with a shared edge");
            let border = pair[1][0];
            let y = (pair[0][1].max(pair[1][1])
                + (pair[0][1] + pair[0][3]).min(pair[1][1] + pair[1][3]))
                / 2;
            let original = position().expect("input desktop is not available");
            struct Restore(Point);
            impl Drop for Restore {
                fn drop(&mut self) {
                    unsafe {
                        SetCursorPos(self.0 .0, self.0 .1);
                    }
                }
            }
            let _restore = Restore(original);

            let make_layout = |offset: f64| {
                let displays: Vec<Display> = pair.iter().enumerate().map(|(index, &[x,y,w,h])| {
                    serde_json::from_value(serde_json::json!({
                        "pixels": {"x":x,"y":y,"width":w,"height":h},
                        "physical": {"x":x as f64 / 6.0,"y":y as f64 / 6.0 + if index == 0 { offset } else { 0.0 },
                                     "width":w as f64 / 6.0,"height":h as f64 / 6.0}
                    })).unwrap()
                }).collect();
                Layout::new(displays).unwrap()
            };

            let cross = |leftward: bool, expected_y: i32| {
                assert_ne!(SetCursorPos(border + if leftward { 6 } else { -7 }, y), 0);
                thread::sleep(Duration::from_millis(40));
                let mut input = INPUT {
                    r#type: INPUT_MOUSE,
                    ..Default::default()
                };
                input.Anonymous.mi.dx = if leftward { -18 } else { 18 };
                input.Anonymous.mi.dwFlags = MOUSEEVENTF_MOVE;
                input.Anonymous.mi.dwExtraInfo = LIVE_TEST_INPUT;
                assert_eq!(
                    SendInput(1, &input, size_of::<INPUT>() as i32),
                    1,
                    "Windows rejected test input"
                );
                thread::sleep(Duration::from_millis(95));
                let actual = position().unwrap();
                assert_eq!(
                    actual.0 < border,
                    leftward,
                    "pointer stayed on source screen: {actual:?}"
                );
                assert_eq!(actual.1, expected_y, "unexpected crossing: {actual:?}");
                assert_eq!(
                    cursor_clip().unwrap().left,
                    GetSystemMetrics(SM_XVIRTUALSCREEN),
                    "pointer became confined"
                );
            };

            cross(true, y);
            cross(false, y);
            let enabled = MouseHook::start(make_layout(40.0)).unwrap();
            let before = DIRECT_CROSSINGS.load(Relaxed);
            cross(true, y - 240);
            cross(false, y + 240);
            assert_eq!(
                DIRECT_CROSSINGS.load(Relaxed) - before,
                2,
                "both directions must finish in the hook"
            );
            drop(enabled);
            let unmatched = MouseHook::start(make_layout(1000.0)).unwrap();
            cross(true, y);
            cross(false, y);
            drop(unmatched);
            cross(true, y);
            cross(false, y);

            if pair[0] == [-2160, -1617, 2160, 3840] && pair[1] == [0, 0, 2560, 1440] {
                let layout = serde_json::from_str::<Vec<Display>>(r#"[
                    {"pixels":{"x":-2160,"y":-1617,"width":2160,"height":3840},"physical":{"x":-437,"y":-191,"width":340,"height":600}},
                    {"pixels":{"x":0,"y":0,"width":2560,"height":1440},"physical":{"x":-97,"y":-24,"width":600,"height":340}}
                ]"#).unwrap();
                let active = MouseHook::start(Layout::new(layout).unwrap()).unwrap();
                let before = DIRECT_CROSSINGS.load(Relaxed);
                for (from_y, expected_y) in [(-400, 98), (1580, 1408), (-400, 98), (1580, 1408)] {
                    assert_ne!(SetCursorPos(-1, from_y), 0);
                    thread::sleep(Duration::from_millis(40));
                    let mut input = INPUT {
                        r#type: INPUT_MOUSE,
                        ..Default::default()
                    };
                    input.Anonymous.mi.dx = 18;
                    input.Anonymous.mi.dwFlags = MOUSEEVENTF_MOVE;
                    input.Anonymous.mi.dwExtraInfo = LIVE_TEST_RIGHT_EDGE;
                    assert_eq!(SendInput(1, &input, size_of::<INPUT>() as i32), 1);
                    thread::sleep(Duration::from_millis(95));
                    let actual = position().unwrap();
                    assert!(
                        actual.0 >= 0,
                        "cursor did not cross the non-shared portion: {actual:?}"
                    );
                    assert_eq!(actual.1, expected_y, "low-resolution return from {from_y}");
                }
                assert_eq!(
                    DIRECT_CROSSINGS.load(Relaxed) - before,
                    4,
                    "return crossings must finish in the hook"
                );
                drop(active);
                println!("Current 2560x1440 and 2160x3840 desktop: four return crossings through the upper and lower offsets passed");
            }
        }
    }
}

unsafe fn on_raw_mouse(data: LPARAM) {
    let mut input = RAWINPUT::default();
    let mut size = size_of::<RAWINPUT>() as u32;
    let bytes = GetRawInputData(
        data as HRAWINPUT,
        RID_INPUT,
        (&mut input as *mut RAWINPUT).cast(),
        &mut size,
        size_of::<RAWINPUTHEADER>() as u32,
    );
    if bytes != size_of::<RAWINPUT>() as u32 || input.header.dwType != RIM_TYPEMOUSE {
        return;
    }
    let mouse = input.data.mouse;
    if mouse.usFlags & MOUSE_MOVE_ABSOLUTE as u16 != 0 || (mouse.lLastX == 0 && mouse.lLastY == 0) {
        return;
    }
    ROUTER.with(|context| {
        let Ok(mut context) = context.try_borrow_mut() else {
            return;
        };
        let Some(router) = context.as_mut() else {
            return;
        };
        let Some(point) = position() else {
            return;
        };
        // Raw motion is only used when Windows has no adjoining pixel to enter.
        // It never applies a deferred correction to a native crossing.
        let Some(target) = router.layout.blocked(point, mouse.lLastX, mouse.lLastY) else {
            return;
        };
        if position() == Some(point) && move_across(target) {
            router.last = Some(target);
        }
    });
}

unsafe fn cursor_clip() -> Option<RECT> {
    let mut clip = RECT::default();
    (GetClipCursor(&mut clip) != 0).then_some(clip)
}

unsafe fn move_across(target: Point) -> bool {
    let Some(clip) = cursor_clip() else {
        return false;
    };
    let left = GetSystemMetrics(SM_XVIRTUALSCREEN);
    let top = GetSystemMetrics(SM_YVIRTUALSCREEN);
    if clip.left > left
        || clip.top > top
        || clip.right < left + GetSystemMetrics(SM_CXVIRTUALSCREEN)
        || clip.bottom < top + GetSystemMetrics(SM_CYVIRTUALSCREEN)
    {
        return false;
    }
    let mut info = CURSORINFO {
        cbSize: size_of::<CURSORINFO>() as u32,
        ..Default::default()
    };
    if GetCursorInfo(&mut info) != 0 && info.flags == 0 {
        return false;
    }

    let Point(x, y) = target;
    SetPhysicalCursorPos(x, y) != 0 && position() == Some(target)
}
