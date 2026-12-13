use std::{fs, path::{Path, PathBuf}, sync::atomic::{AtomicBool, Ordering}};
use serde_json::Value;
use windows::{
    core::{implement, BOOL, HRESULT, HSTRING},
    Win32::{
        Foundation::{DRAGDROP_S_CANCEL, DRAGDROP_S_DROP, DRAGDROP_S_USEDEFAULTCURSORS, S_OK},
        System::{
            Com::IDataObject,
            Ole::{DoDragDrop, IDropSource, IDropSource_Impl, OleInitialize, OleUninitialize, DROPEFFECT, DROPEFFECT_COPY},
            SystemServices::{MK_LBUTTON, MODIFIERKEYS_FLAGS},
        },
        UI::Shell::{IShellItem, SHCreateItemFromParsingName, BHID_DataObject},
    },
};
use windows_sys::Win32::UI::{
    Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON},
    WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON},
};

static DRAGGING: AtomicBool = AtomicBool::new(false);

pub fn resolve(root: &Path, id: &str) -> Result<PathBuf, String> {
    let folder = root.join("Transfers");
    let index = fs::read(folder.join("index.json")).map_err(|error| error.to_string())?;
    let index = index.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(&index);
    let entries: Vec<Value> = serde_json::from_slice(index).map_err(|error| error.to_string())?;
    let entry = entries.iter().find(|item| item["id"].as_str() == Some(id))
        .ok_or("Transfer item no longer exists")?;
    let path = match entry["kind"].as_str() {
        Some("file") => PathBuf::from(entry["value"].as_str().ok_or("Transfer path is missing")?),
        Some("image") if id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') => {
            folder.join(format!("{id}.png"))
        }
        _ => return Err("Item has no draggable file".into()),
    };
    if !path.is_absolute() || !path.exists() {
        return Err("Transfer file no longer exists".into());
    }
    Ok(path)
}

struct OleSession;
impl OleSession {
    fn start() -> windows::core::Result<Self> {
        unsafe { OleInitialize(None)?; }
        Ok(Self)
    }
}
impl Drop for OleSession {
    fn drop(&mut self) { unsafe { OleUninitialize(); } }
}

fn shell_data(path: &Path) -> windows::core::Result<IDataObject> {
    // Use the same shell file payload as Explorer, including CF_HDROP.
    unsafe {
        let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(path.as_os_str()), None)?;
        item.BindToHandler(None, &BHID_DataObject)
    }
}

#[implement(IDropSource)]
struct DropSource;

impl IDropSource_Impl for DropSource_Impl {
    fn QueryContinueDrag(&self, escape: BOOL, state: MODIFIERKEYS_FLAGS) -> HRESULT {
        if escape.as_bool() { DRAGDROP_S_CANCEL }
        else if state.0 & MK_LBUTTON.0 == 0 { DRAGDROP_S_DROP }
        else { S_OK }
    }

    fn GiveFeedback(&self, _: DROPEFFECT) -> HRESULT { DRAGDROP_S_USEDEFAULTCURSORS }
}

pub fn start(path: &Path) -> Result<(), String> {
    let primary = if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0 { VK_RBUTTON } else { VK_LBUTTON };
    if unsafe { GetAsyncKeyState(i32::from(primary)) } >= 0 ||
        DRAGGING.swap(true, Ordering::AcqRel) { return Ok(()); }
    struct Reset;
    impl Drop for Reset {
        fn drop(&mut self) { DRAGGING.store(false, Ordering::Release); }
    }
    let _reset = Reset;
    let perform = || -> windows::core::Result<()> {
        let _ole = OleSession::start()?;
        let data = shell_data(path)?;
        let source: IDropSource = DropSource.into();
        let mut effect = DROPEFFECT::default();
        unsafe { DoDragDrop(&data, &source, DROPEFFECT_COPY, &mut effect).ok() }
    };
    perform().map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::{
        System::{
            Com::{DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL},
            Ole::{CF_HDROP, ReleaseStgMedium},
        },
        UI::Shell::{DragQueryFileW, HDROP},
    };

    #[test]
    fn shell_payload_exposes_original_unicode_file_as_hdrop() {
        let parent = std::env::temp_dir().join(format!("paneduo-drag-test-{}", std::process::id()));
        let file = parent.join("图片 空格.png");
        fs::create_dir_all(&parent).unwrap();
        fs::write(&file, [1, 2, 3]).unwrap();

        let _ole = OleSession::start().unwrap();
        let data = shell_data(&file).unwrap();
        let format = FORMATETC { cfFormat: CF_HDROP.0, dwAspect: DVASPECT_CONTENT.0 as u32,
            lindex: -1, tymed: TYMED_HGLOBAL.0 as u32, ..Default::default() };
        unsafe {
            let mut result = data.GetData(&format).unwrap();
            let drop = HDROP(result.u.hGlobal.0);
            assert_eq!(DragQueryFileW(drop, u32::MAX, None), 1);
            let size = DragQueryFileW(drop, 0, None);
            let mut path = vec![0; size as usize + 1];
            DragQueryFileW(drop, 0, Some(&mut path));
            ReleaseStgMedium(&mut result);
            assert_eq!(PathBuf::from(String::from_utf16_lossy(&path[..size as usize])), file);
        }
        fs::remove_file(&file).unwrap();
        fs::remove_dir(&parent).unwrap();
    }

    #[test]
    fn file_items_keep_their_path_and_pasted_images_use_the_stored_png() {
        let root = std::env::temp_dir().join(format!("paneduo-drag-catalog-{}", std::process::id()));
        let folder = root.join("Transfers");
        let original = root.join("original.jpg");
        let id = "ab5fcb93-7e0b-46ff-bb3e-6740ee9ef92a";
        let image = folder.join(format!("{id}.png"));
        let index = folder.join("index.json");
        fs::create_dir_all(&folder).unwrap();
        fs::write(&original, [1]).unwrap();
        fs::write(&image, [2]).unwrap();
        fs::write(&index, serde_json::to_vec(&serde_json::json!([
            { "kind": "file", "id": "original", "value": original },
            { "kind": "image", "id": id, "value": "" },
            { "kind": "text", "id": "text", "value": "https://example.test" }
        ])).unwrap()).unwrap();
        assert_eq!(resolve(&root, "original").unwrap(), original);
        assert_eq!(resolve(&root, id).unwrap(), image);
        assert!(resolve(&root, "text").is_err());
        for file in [original, image, index] { fs::remove_file(file).unwrap(); }
        fs::remove_dir(&folder).unwrap();
        fs::remove_dir(&root).unwrap();
    }
}
