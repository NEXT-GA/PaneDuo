use serde_json::{json,Value};
use windows_sys::core::BOOL;
use windows_sys::Win32::{Foundation::{LPARAM,POINT,RECT},Graphics::Gdi::{EnumDisplayMonitors,GetMonitorInfoW,HDC,HMONITOR,MONITORINFO,MONITORINFOEXW},UI::{WindowsAndMessaging::{GetCursorPos,SetWindowPos,HWND_TOPMOST,SWP_NOMOVE,SWP_NOSIZE,SWP_NOACTIVATE},HiDpi::{GetDpiForMonitor,MDT_EFFECTIVE_DPI}},Graphics::Dwm::DwmSetWindowAttribute};
pub fn cursor()->Value {unsafe {let mut p=POINT{x:0,y:0};GetCursorPos(&mut p);json!({"x":p.x,"y":p.y})}}
pub fn displays()->Vec<Value>{
    unsafe extern "system" fn monitor(h:HMONITOR,_:HDC,_:*mut RECT,data:LPARAM)->BOOL {
        let list=&mut *(data as *mut Vec<Value>);let mut info:MONITORINFOEXW=std::mem::zeroed();info.monitorInfo.cbSize=std::mem::size_of::<MONITORINFOEXW>() as u32;
        if GetMonitorInfoW(h,&mut info as *mut _ as *mut MONITORINFO)!=0 {
            let mut dx=96;let mut dy=96;GetDpiForMonitor(h,MDT_EFFECTIVE_DPI,&mut dx,&mut dy);let scale=dx as f64/96.0;
            let name=String::from_utf16_lossy(&info.szDevice[..info.szDevice.iter().position(|c|*c==0).unwrap_or(info.szDevice.len())]);
            let rect=|r:RECT,s:f64|json!({"x":r.left as f64/s,"y":r.top as f64/s,"width":(r.right-r.left) as f64/s,"height":(r.bottom-r.top) as f64/s});
            list.push(json!({"id":name,"label":name,"bounds":rect(info.monitorInfo.rcMonitor,scale),"workArea":rect(info.monitorInfo.rcWork,scale),"physical":rect(info.monitorInfo.rcMonitor,1.0),"scaleFactor":scale,"rotation":0,"primary":info.monitorInfo.dwFlags&1!=0}));
        } 1
    }
    let mut list=Vec::new();unsafe{EnumDisplayMonitors(std::ptr::null_mut(),std::ptr::null(),Some(monitor),&mut list as *mut _ as LPARAM);}list
}
pub fn raise(w:&tauri::WebviewWindow){if w.label()=="main" {return}if let Ok(h)=w.hwnd(){unsafe{SetWindowPos(h.0 as _,HWND_TOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE);}}}
pub fn settings_material(hwnd: windows_sys::Win32::Foundation::HWND, acrylic: bool) -> Result<(), String> {
    use windows_sys::Win32::Graphics::Dwm::DwmExtendFrameIntoClientArea;
    use windows_sys::Win32::UI::Controls::MARGINS;
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW, GWL_STYLE, GWL_EXSTYLE, WS_CAPTION, WS_EX_WINDOWEDGE, WS_EX_CLIENTEDGE, SetWindowPos, SWP_FRAMECHANGED, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_NOACTIVATE};
    unsafe {
        let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
        let extended = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let edge_styles = (WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE) as isize;
        if style & WS_CAPTION as isize != 0 || extended & edge_styles != 0 {
            // Tao keeps caption style bits on a frameless window for DWM integration.
            // Extending the DWM frame can then paint a second title bar over the app.
            SetWindowLongPtrW(hwnd, GWL_STYLE, style & !(WS_CAPTION as isize));
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, extended & !edge_styles);
            SetWindowPos(hwnd, std::ptr::null_mut(), 0, 0, 0, 0, SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        }
        let border_rendering_disabled: u32 = 1;
        DwmSetWindowAttribute(hwnd, 2, &border_rendering_disabled as *const _ as _, 4);
        let backdrop: u32 = if acrylic { 3 } else { 1 };
        let result = DwmSetWindowAttribute(hwnd, 38, &backdrop as *const _ as _, 4);
        if acrylic && result < 0 { return Err(format!("Windows acrylic unavailable: {result:#x}")); }
        let inset = if acrylic { -1 } else { 0 };
        let margins = MARGINS { cxLeftWidth: inset, cxRightWidth: inset, cyTopHeight: inset, cyBottomHeight: inset };
        DwmExtendFrameIntoClientArea(hwnd, &margins);
        let corners: u32 = if acrylic { 2 } else { 1 };
        let border: u32 = if acrylic { 0x00ffffff } else { 0xfffffffe };
        DwmSetWindowAttribute(hwnd, 33, &corners as *const _ as _, 4);
        DwmSetWindowAttribute(hwnd, 34, &border as *const _ as _, 4);
    }
    Ok(())
}

pub fn settings_window_can_sample(hwnd: windows_sys::Win32::Foundation::HWND) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::IsIconic;
    unsafe { IsIconic(hwnd) == 0 }
}
pub fn explorer_windows() -> Vec<Value> {
    use windows_sys::Win32::{Foundation::HWND, UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowRect, IsWindowVisible, IsIconic, IsZoomed,
    }};
    unsafe extern "system" fn visit(hwnd: HWND, data: LPARAM) -> BOOL {
        let mut class = [0u16; 32];
        let length = GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32);
        if length <= 0 || String::from_utf16_lossy(&class[..length as usize]) != "CabinetWClass"
            || IsWindowVisible(hwnd) == 0 { return 1; }
        let mut bounds = RECT::default();
        let normal = IsIconic(hwnd) == 0 && IsZoomed(hwnd) == 0 && GetWindowRect(hwnd, &mut bounds) != 0;
        let list = &mut *(data as *mut Vec<Value>);
        list.push(json!({"handle": hwnd as isize, "bounds": if normal {
            json!({"x":bounds.left,"y":bounds.top,"width":bounds.right-bounds.left,"height":bounds.bottom-bounds.top})
        } else { Value::Null }}));
        1
    }
    let mut list = Vec::new();
    unsafe { EnumWindows(Some(visit), &mut list as *mut _ as LPARAM); }
    list
}

pub fn restore_explorer(handle: isize, bounds: [i32; 4], size: bool, position: bool) -> bool {
    use windows_sys::Win32::{Foundation::HWND, UI::WindowsAndMessaging::{
        GetClassNameW, IsIconic, IsZoomed, SWP_NOZORDER, SWP_NOOWNERZORDER,
    }};
    let hwnd = handle as HWND;
    let mut class = [0u16; 32];
    unsafe {
        let length = GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32);
        if length <= 0 || String::from_utf16_lossy(&class[..length as usize]) != "CabinetWClass"
            || IsIconic(hwnd) != 0 || IsZoomed(hwnd) != 0 { return false; }
        let flags = SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER
            | if size { 0 } else { SWP_NOSIZE } | if position { 0 } else { SWP_NOMOVE };
        SetWindowPos(hwnd, std::ptr::null_mut(), bounds[0], bounds[1], bounds[2], bounds[3], flags) != 0
    }
}
