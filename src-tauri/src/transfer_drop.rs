use std::{cell::Cell, ptr::null_mut};
use tauri::{Emitter, WebviewWindow};
use windows::{
    core::{implement, w, BOOL, Ref},
    Win32::{
        Foundation::{HWND, LPARAM, POINT, POINTL},
        Graphics::Gdi::ScreenToClient,
        System::{
            Com::{DVASPECT_CONTENT, FORMATETC, IDataObject, TYMED_HGLOBAL},
            DataExchange::RegisterClipboardFormatW,
            Memory::{GlobalLock, GlobalSize, GlobalUnlock},
            Ole::{CF_HDROP, CF_UNICODETEXT, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_NONE,
                IDropTarget, IDropTarget_Impl, RegisterDragDrop, ReleaseStgMedium, RevokeDragDrop},
            SystemServices::MODIFIERKEYS_FLAGS,
        },
        UI::{Shell::{DragQueryFileW, HDROP}, WindowsAndMessaging::EnumChildWindows},
    },
};

#[implement(IDropTarget)]
struct TransferDrop {
    window: WebviewWindow,
    origin: HWND,
    url_format: u16,
    accepted: Cell<bool>,
}

fn format(id: u16) -> FORMATETC {
    FORMATETC { cfFormat: id, ptd: null_mut(), dwAspect: DVASPECT_CONTENT.0,
        lindex: -1, tymed: TYMED_HGLOBAL.0 as u32 }
}

fn read_paths(data: &IDataObject) -> Vec<String> {
    let Ok(mut medium) = (unsafe { data.GetData(&format(CF_HDROP.0)) }) else { return Vec::new(); };
    let mut paths = Vec::new();
    unsafe {
        let drop = HDROP(medium.u.hGlobal.0);
        for index in 0..DragQueryFileW(drop, u32::MAX, None).min(128) {
            let length = DragQueryFileW(drop, index, None);
            let mut buffer = vec![0u16; length as usize + 1];
            let written = DragQueryFileW(drop, index, Some(&mut buffer)) as usize;
            if written > 0 { paths.push(String::from_utf16_lossy(&buffer[..written])); }
        }
        ReleaseStgMedium(&mut medium);
    }
    paths
}

fn read_text(data: &IDataObject, id: u16) -> Option<String> {
    if id == 0 { return None; }
    let mut medium = unsafe { data.GetData(&format(id)) }.ok()?;
    unsafe {
        let memory = medium.u.hGlobal;
        let ptr = GlobalLock(memory);
        let text = if ptr.is_null() { None } else {
            let words = std::slice::from_raw_parts(ptr.cast::<u16>(), (GlobalSize(memory) / 2).min(250_000));
            let length = words.iter().position(|word| *word == 0).unwrap_or(words.len());
            let result = String::from_utf16_lossy(&words[..length]);
            let _ = GlobalUnlock(memory);
            Some(result)
        };
        ReleaseStgMedium(&mut medium);
        text
    }
}

impl IDropTarget_Impl for TransferDrop_Impl {
    fn DragEnter(&self, data: Ref<IDataObject>, _: MODIFIERKEYS_FLAGS, _: &POINTL, effect: *mut DROPEFFECT) -> windows::core::Result<()> {
        let supported = data.as_ref().is_some_and(|data| [CF_HDROP.0, self.url_format, CF_UNICODETEXT.0]
            .into_iter().any(|id| id != 0 && unsafe { data.QueryGetData(&format(id)).is_ok() }));
        self.accepted.set(supported);
        unsafe { *effect = if supported { DROPEFFECT_COPY } else { DROPEFFECT_NONE }; }
        Ok(())
    }

    fn DragOver(&self, _: MODIFIERKEYS_FLAGS, _: &POINTL, effect: *mut DROPEFFECT) -> windows::core::Result<()> {
        unsafe { *effect = if self.accepted.get() { DROPEFFECT_COPY } else { DROPEFFECT_NONE }; }
        Ok(())
    }

    fn DragLeave(&self) -> windows::core::Result<()> {
        self.accepted.set(false);
        Ok(())
    }

    fn Drop(&self, data: Ref<IDataObject>, _: MODIFIERKEYS_FLAGS, point: &POINTL, effect: *mut DROPEFFECT) -> windows::core::Result<()> {
        let Some(data) = data.as_ref().filter(|_| self.accepted.replace(false)) else {
            unsafe { *effect = DROPEFFECT_NONE; }
            return Ok(());
        };
        let paths = read_paths(data);
        let text = if paths.is_empty() {
            read_text(data, self.url_format).or_else(|| read_text(data, CF_UNICODETEXT.0))
        } else { None };
        if paths.is_empty() && text.as_ref().is_none_or(|value| value.is_empty()) {
            unsafe { *effect = DROPEFFECT_NONE; }
            return Ok(());
        }
        let mut pt = POINT { x: point.x, y: point.y };
        unsafe { let _ = ScreenToClient(self.origin, &mut pt); *effect = DROPEFFECT_COPY; }
        // Route only to the receiving card, even if other drop targets overlap it.
        let _ = self.window.emit_to("quick", "transfer-drop", serde_json::json!({"paths":paths,"text":text,"x":pt.x,"y":pt.y}));
        Ok(())
    }
}

pub fn install(window: WebviewWindow) -> tauri::Result<()> {
    let parent = window.hwnd()?.0 as usize;
    let owner = window.clone();
    window.with_webview(move |_| {
        unsafe extern "system" fn attach(hwnd: HWND, data: LPARAM) -> BOOL {
            let (owner, origin, url_format) = &*(data.0 as *const (WebviewWindow, HWND, u16));
            let target: IDropTarget = TransferDrop {
                window: owner.clone(), origin: *origin, url_format: *url_format, accepted: Cell::new(false),
            }.into();
            let _ = RevokeDragDrop(hwnd);
            let _ = RegisterDragDrop(hwnd, &target);
            BOOL(1)
        }
        unsafe {
            let args = (owner, HWND(parent as *mut _), RegisterClipboardFormatW(w!("UniformResourceLocatorW")) as u16);
            let _ = EnumChildWindows(Some(args.1), Some(attach), LPARAM(&args as *const _ as isize));
        }
    })
}
