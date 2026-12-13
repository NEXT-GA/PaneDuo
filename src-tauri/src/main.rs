#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod native;
mod desktop_tools;
mod agent_usage;
mod display_numbers;
mod grayscale;
mod frosted;
mod transfer_drop;
mod transfer_drag;
mod transfer_pin_input;
mod clipboard_history;
mod mouse_hook;
mod mouse_routing;
mod window_snap;
use serde_json::{json, Value};
use std::{collections::HashMap, fs, io::{BufRead, BufReader, Write}, path::PathBuf, process::{Child, ChildStdin, Command, Stdio}, sync::Mutex};
use std::os::windows::process::CommandExt;
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

struct Worker { child: Child, input: ChildStdin, output: BufReader<std::process::ChildStdout> }
impl Drop for Worker { fn drop(&mut self) { let _ = self.child.kill(); } }
#[derive(Default)]
struct Runtime { workers: Mutex<HashMap<String, Worker>>, mouse: Mutex<Option<(u64, Option<mouse_hook::MouseWorker>)>>, transfer: Mutex<Option<Worker>>, thumbnails: Mutex<Option<Worker>>, motion: Mutex<Option<Worker>> }
fn ps() -> Command { let mut c=Command::new("powershell.exe"); c.creation_flags(0x08000000).args(["-NoLogo","-NoProfile","-NonInteractive","-STA","-ExecutionPolicy","Bypass"]); c }
fn root(app: &tauri::AppHandle) -> Result<PathBuf,String> { if let Ok(p)=std::env::var("PANEDUO_TAURI_DATA_DIR") { return Ok(PathBuf::from(p)); } app.path().app_data_dir().map_err(|e|e.to_string()) }
fn scripts(app: &tauri::AppHandle) -> Result<PathBuf,String> {
    if cfg!(debug_assertions) { return Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("native")); }
    // Windows PowerShell 5.1 cannot resolve Join-Path from a verbatim script root.
    let resources = app.path().resource_dir().map_err(|e|e.to_string())?;
    Ok(dunce::simplified(&resources).join("native"))
}
fn read_json(p: PathBuf) -> Result<Value,String> { if !p.exists() { return Ok(Value::Null) } serde_json::from_slice(&fs::read(p).map_err(|e|e.to_string())?).map_err(|e|e.to_string()) }
fn write_json(p: PathBuf, value: &Value) -> Result<(),String> {
    fs::create_dir_all(p.parent().unwrap()).map_err(|e|e.to_string())?;
    let temp=p.with_extension("tmp"); fs::write(&temp,serde_json::to_vec_pretty(value).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
    fs::rename(temp,p).map_err(|e|e.to_string())
}
#[tauri::command]
async fn load_data(app: tauri::AppHandle) -> Result<Value,String> {
    let dir=root(&app)?; fs::create_dir_all(&dir).map_err(|e|e.to_string())?;
    // Import is a copy into the isolated Tauri profile; the Electron profile is never written.
    if std::env::var("PANEDUO_TAURI_DATA_DIR").is_err() && !dir.join("state.json").exists() && !dir.join("imported.json").exists() {
        if let Ok(roaming)=std::env::var("APPDATA") { let old=PathBuf::from(roaming).join("MUSEQ");
            for file in ["state.json","window-positions.json"] { if old.join(file).exists() { fs::copy(old.join(file),dir.join(file)).map_err(|e|e.to_string())?; } }
            let transfers=old.join("Transfers"); if transfers.exists() { fs::create_dir_all(dir.join("Transfers")).map_err(|e|e.to_string())?;
                for entry in fs::read_dir(transfers).map_err(|e|e.to_string())? { let e=entry.map_err(|e|e.to_string())?; if e.path().is_file() { fs::copy(e.path(),dir.join("Transfers").join(e.file_name())).map_err(|e|e.to_string())?; } }
            }
        }
        write_json(dir.join("imported.json"),&json!({"source":"MUSEQ","copyOnly":true}))?;
    }
    Ok(json!({"state":read_json(dir.join("state.json"))?,"positions":read_json(dir.join("window-positions.json"))?,"dataPath":dir,"pid":std::process::id(),"args":std::env::args().collect::<Vec<_>>()}))
}
#[tauri::command]
fn save_data(app: tauri::AppHandle, window: tauri::WebviewWindow, kind: String, value: Value) -> Result<(),String> {
    if window.label()!="controller" { return Err("State writes must pass through the controller".into()) }
    let name=match kind.as_str() { "state"=>"state.json", "positions"=>"window-positions.json", _=>return Err("Invalid data kind".into()) };
    write_json(root(&app)?.join(name),&value)?;
    Ok(())
}
fn reveal_file_location(path: &Value) -> Result<Value, String> {
    let path = std::path::Path::new(path.as_str().ok_or("Missing file path")?);
    if !path.is_absolute() {
        return Err("Invalid file location".into());
    }
    fs::metadata(path).map_err(|error| error.to_string())?;
    tauri_plugin_opener::reveal_item_in_dir(path).map_err(|error| error.to_string())?;
    Ok(Value::Null)
}

#[tauri::command]
async fn native_call(app: tauri::AppHandle, method: String, input: Value) -> Result<Value,String> {
    if method == "Reveal" {
        return tauri::async_runtime::spawn_blocking(move || reveal_file_location(&input["path"]))
            .await.map_err(|error| error.to_string())?;
    }
    let dir=scripts(&app)?; let data=root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut command=ps();
        match method.as_str() {
            "Capture"|"Restore"|"Launch"|"HideBorder"|"ReadTransferFiles"|"WriteTransferFile"|"PickColor"|"MeasureMouseDisplays" => {
                command.arg("-File").arg(dir.join("windows.ps1")).arg("-Mode").arg(&method).arg("-ExcludeProcessId").arg(std::process::id().to_string());
            },
            "Applications"|"Icon"|"Startup"|"Shortcut"|"Appearance"|"Open"|"TransferList"|"TransferAdd"|"TransferRemove"|"TransferPreview"|"TransferCopy"|"TransferPaste"|"TransferOpen"|"TransferPhotoshop"|"TransferPinSource"|"TransferExportImages"|"IllustratorPalette"|"Backdrop" => {
                command.arg("-File").arg(dir.join("desktop.ps1")).arg("-Mode").arg(&method).arg("-DataRoot").arg(data).arg("-Exe").arg(std::env::current_exe().map_err(|e|e.to_string())?);
            }, _=>return Err("Unknown native operation".into())
        }
        let mut child=command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e|e.to_string())?;
        child.stdin.take().unwrap().write_all(input.to_string().as_bytes()).map_err(|e|e.to_string())?;
        let output=child.wait_with_output().map_err(|e|e.to_string())?;
        if !output.status.success() { return Err(String::from_utf8_lossy(&output.stderr).trim().into()) }
        let text=String::from_utf8_lossy(&output.stdout); if text.trim().is_empty() { Ok(Value::Null) } else { serde_json::from_str(text.trim().trim_start_matches('\u{feff}')).map_err(|e|format!("Native response: {e}: {text}")) }
    }).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn display_call(app: tauri::AppHandle, channel: String, payload: Value) -> Result<Value,String> {
    if channel!="night" && channel!="monitors" { return Err("Invalid worker channel".into()) }
    let dir=scripts(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state=app.state::<Runtime>(); let mut workers=state.workers.lock().map_err(|e|e.to_string())?;
        if !workers.contains_key(&channel) {
            let mut child=ps().arg("-File").arg(dir.join("display-worker.ps1")).arg("-Channel").arg(&channel).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e|e.to_string())?;
            let input=child.stdin.take().unwrap(); let mut output=BufReader::new(child.stdout.take().unwrap()); let mut line=String::new(); output.read_line(&mut line).map_err(|e|e.to_string())?;
            if line.trim()!="ready" { let _=child.kill(); return Err("Display worker failed to initialize".into()) }
            workers.insert(channel.clone(),Worker {child,input,output});
        }
        let worker=workers.get_mut(&channel).unwrap();
        let result=(|| { writeln!(worker.input,"{}",payload).map_err(|e|e.to_string())?; worker.input.flush().map_err(|e|e.to_string())?;
            let mut line=String::new(); worker.output.read_line(&mut line).map_err(|e|e.to_string())?;
            let response:Value=serde_json::from_str(&line).map_err(|e|e.to_string())?;
            if let Some(error)=response.get("error") { Err(error.as_str().unwrap_or("Display error").to_string()) } else { Ok(response["value"].clone()) }
        })();
        if result.is_err() { workers.remove(&channel); } result
    }).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn transfer_call(app: tauri::AppHandle, window: tauri::WebviewWindow, method: String, input: Value) -> Result<Value, String> {
    if method.starts_with("Clipboard") && window.label() != "controller" {
        return Err("Invalid clipboard caller".into());
    }
    if !matches!(method.as_str(), "TransferList" | "TransferAdd" | "TransferPaste" | "TransferRemove" | "TransferClear" | "TransferCopy" | "TransferOpen" | "TransferReveal" | "TransferPreview"
        | "ClipboardList" | "ClipboardCapture" | "ClipboardPin" | "ClipboardRemove" | "ClipboardClear" | "ClipboardRestore" | "ClipboardStage" | "ClipboardStageImages" | "ClipboardPreview" | "ClipboardReveal" | "ClipboardTrim") {
        return Err("Invalid transfer operation".into());
    }
    let script = scripts(&app)?.join("desktop.ps1");
    let data = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<Runtime>();
        let lane = if method == "TransferPreview" { &runtime.thumbnails } else { &runtime.transfer };
        let mut slot = lane.lock().map_err(|e| e.to_string())?;
        if slot.is_none() {
            let mut child = ps().arg("-File").arg(script).arg("-Mode").arg("TransferWorker")
                .arg("-DataRoot").arg(data).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
                .spawn().map_err(|e| e.to_string())?;
            let input = child.stdin.take().unwrap();
            let output = BufReader::new(child.stdout.take().unwrap());
            let mut worker = Worker { child, input, output };
            let mut ready = String::new();
            worker.output.read_line(&mut ready).map_err(|e| e.to_string())?;
            if ready.trim() != "ready" { return Err("Transfer worker failed to initialize".into()); }
            *slot = Some(worker);
        }
        let worker = slot.as_mut().unwrap();
        let response = (|| -> Result<Value, String> {
            writeln!(worker.input, "{}", json!({"method": method, "input": input})).map_err(|e| e.to_string())?;
            worker.input.flush().map_err(|e| e.to_string())?;
            let mut line = String::new();
            worker.output.read_line(&mut line).map_err(|e| e.to_string())?;
            serde_json::from_str(&line).map_err(|e| e.to_string())
        })();
        let value = match response {
            Ok(response) => match response.get("error").and_then(Value::as_str) {
                Some(error) => Err(error.to_owned()),
                None => Ok(response["value"].clone()),
            },
            Err(error) => { slot.take(); Err(error) }
        }?;
        drop(slot);
        if matches!(method.as_str(), "TransferReveal" | "ClipboardReveal") {
            reveal_file_location(&value)
        } else {
            Ok(value)
        }
    }).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn mouse_worker(app: tauri::AppHandle, layout: Vec<mouse_routing::Display>, generation: u64) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<Runtime>();
        let mut slot = runtime.mouse.lock().map_err(|error| error.to_string())?;
        if slot.as_ref().is_some_and(|(current, _)| *current >= generation) { return Ok(false); }
        *slot = Some((generation, None));
        if layout.len() < 2 { return Ok(false); }
        *slot = Some((generation, Some(mouse_hook::MouseWorker::start(&layout)?)));
        Ok(true)
    }).await.map_err(|error| error.to_string())?
}
#[tauri::command]
fn explorer_windows() -> Vec<Value> { native::explorer_windows() }
#[tauri::command]
fn restore_explorer(handle: isize, bounds: [i32; 4], size: bool, position: bool) -> bool {
    native::restore_explorer(handle, bounds, size, position)
}
#[tauri::command]
async fn set_feature_shortcut(app: tauri::AppHandle, window: tauri::WebviewWindow, feature: String, current: Option<String>, next: Option<String>) -> Result<(), String> {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
    if window.label() != "controller" { return Err("Invalid shortcut caller".into()); }
    let event_name = match feature.as_str() {
        "workbench" => "workbench-shortcut",
        "color" => "pick-color-shortcut",
        "clipboard" => "clipboard-shortcut",
        "snap" => "snap-shortcut",
        _ => return Err("Invalid shortcut feature".into()),
    };
    if current == next { return Ok(()); }
    let shortcuts = app.global_shortcut();
    let mouse = |key: &str| feature == "snap" && window_snap::mouse_binding(key);
    if let Some(next) = next.as_deref().filter(|key| !mouse(key)) {
        if shortcuts.is_registered(next) { return Err("Shortcut already registered".into()); }
        let binding = next.to_owned();
        let registered = shortcuts.on_shortcut(next, move |app, _, event| {
            if event.state() != ShortcutState::Pressed { return; }
            if event_name == "snap-shortcut" {
                window_snap::begin(app.clone(), &binding);
            } else if event_name == "clipboard-shortcut" {
                let _ = app.emit_to("controller", event_name, clipboard_history::foreground_target());
            } else {
                let _ = app.emit_to("controller", event_name, ());
            }
        });
        if let Err(error) = registered {
            let message = error.to_string();
            let occupied = message.contains("1409") || message.to_ascii_lowercase().contains("already registered");
            if feature != "color" || next != "Super+Shift+C" || !occupied {
                return Err(message);
            }
            color_shortcut_hook::configure(&app, true).await?;
        }
    }
    if let Some(current) = current.as_deref().filter(|key| !mouse(key)) {
        let removed = if feature == "color" && current == "Super+Shift+C" && !shortcuts.is_registered(current) {
            color_shortcut_hook::configure(&app, false).await
        } else { shortcuts.unregister(current).map_err(|error| error.to_string()) };
        if let Err(error) = removed {
            if let Some(next) = next.as_deref().filter(|key| !mouse(key)) { let _ = shortcuts.unregister(next); }
            return Err(error.to_string());
        }
    }
    if feature == "snap" && (current.as_deref().is_some_and(mouse) || next.as_deref().is_some_and(mouse)) {
        window_snap::configure_mouse_binding(&app, next.as_deref());
    }
    Ok(())
}
mod color_shortcut_hook;
mod system_info;
#[tauri::command]
fn displays() -> Vec<Value> {
    let mut displays = native::displays();
    display_numbers::add_numbers(&mut displays);
    displays
}
#[tauri::command]
fn clipboard_sequence() -> u32 { clipboard_history::sequence() }
#[tauri::command]
async fn paste_clipboard(window: tauri::WebviewWindow, target: clipboard_history::PasteTarget, sequence: u32) -> Result<bool, String> {
    if window.label() != "controller" { return Err("Invalid paste caller".into()); }
    tauri::async_runtime::spawn_blocking(move || clipboard_history::paste(target, sequence)).await.map_err(|e| e.to_string())
}
#[tauri::command]
async fn motion_call(app:tauri::AppHandle,label:String,action:String,edge:String)->Result<Value,String>{
    let w=app.get_webview_window(&label).ok_or("Window closed")?;let handle=w.hwnd().map_err(|e|e.to_string())?.0 as isize;
    if action=="live-backdrop" && !native::settings_window_can_sample(handle as _) { return Ok(Value::Null); }
    let path=scripts(&app)?.join("panel-motion.ps1");
    tauri::async_runtime::spawn_blocking(move || {
        let state=app.state::<Runtime>();let mut slot=state.motion.lock().map_err(|e|e.to_string())?;
        if slot.is_none(){let mut child=ps().arg("-File").arg(path).arg("-OwnerPid").arg(std::process::id().to_string()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e|e.to_string())?;
            let input=child.stdin.take().unwrap();let mut output=BufReader::new(child.stdout.take().unwrap());let mut line=String::new();output.read_line(&mut line).map_err(|e|e.to_string())?;
            if line.trim()!="ready"{let _=child.kill();return Err("Motion worker failed to start".into())}*slot=Some(Worker{child,input,output});
        }
        let worker=slot.as_mut().unwrap();
        if action=="backdrop" || action=="live-backdrop"{
            writeln!(worker.input,"{action} 1 {handle}").map_err(|e|e.to_string())?;worker.input.flush().map_err(|e|e.to_string())?;
            let mut line=String::new();worker.output.read_line(&mut line).map_err(|e|e.to_string())?;let encoded=line.trim().strip_prefix("backdrop 1 ").unwrap_or("");return Ok(if encoded.is_empty(){Value::Null}else{json!(format!("data:image/jpeg;base64,{encoded}"))});
        }
        if action!="present"|| !["left","right","top"].contains(&edge.as_str()){return Err("Invalid motion operation".into())}
        writeln!(worker.input,"{handle} {edge} 18 10").map_err(|e|e.to_string())?;worker.input.flush().map_err(|e|e.to_string())?;
        loop{let mut line=String::new();worker.output.read_line(&mut line).map_err(|e|e.to_string())?;match line.trim(){"prepared"=>{w.show().map_err(|e|e.to_string())?;native::raise(&w);},"done"=>break,"skip"=>{w.show().map_err(|e|e.to_string())?;break},_=>{*slot=None;return Err("Motion worker stopped".into())}}}
        Ok(Value::Null)
    }).await.map_err(|e|e.to_string())?
}

#[tauri::command]
async fn window_create(app:tauri::AppHandle, label:String, url:String, bounds:Value, scale:f64, transparent:bool) -> Result<(),String> {
    let snap_ring = label.starts_with("snap-ring-");
    let snap_editor = label.starts_with("snap-editor-");
    if label=="controller" || !(matches!(label.as_str(),"main"|"quick"|"note"|"notes"|"tasks"|"osd"|"reminder"|"add"|"shortcuts"|"workspace-edit"|"color-comparison"|"image-palette"|"clipboard-history"|"task-edit"|"task-date"|"audio-panel"|"power-panel"|"cat-reminder") || label.starts_with("note-") || label.starts_with("ruler-") || label.starts_with("transfer-pin-") || snap_ring || snap_editor) { return Err("Invalid window".into()) }
    if !url.starts_with("index.html?") { return Err("Only local surfaces are allowed".into()) }
    if app.get_webview_window(&label).is_some() { return Err("Window already exists".into()) }
    let mut builder=WebviewWindowBuilder::new(&app,&label,WebviewUrl::App(url.into())).title("PaneDuo").decorations(false).transparent(transparent).shadow(!transparent).visible(false).skip_taskbar(label!="main" && !label.starts_with("note-")).always_on_top(label!="main").resizable(label=="main" || label.starts_with("note-") || label=="clipboard-history").drag_and_drop(label!="quick");
    if label=="clipboard-history" { builder=builder.min_inner_size(320.0,260.0); }
    if label == "main" {
        // The transparent settings surface is painted by WebView2 and the compositor.
        // A separate Windows redirection bitmap can expose the old frame through it.
        builder = builder.no_redirection_bitmap(true);
    }
    if label.starts_with("ruler-") { builder=builder.shadow(false).focused(false).drag_and_drop(false); }
    if snap_ring || snap_editor {
        builder = builder.focused(false).drag_and_drop(false).zoom_hotkeys_enabled(false);
        if snap_ring { builder = builder.focusable(false); }
    }
    if label.starts_with("note-") {
        builder = builder.min_inner_size(240.0, 220.0);
    }
    if label.starts_with("transfer-pin-") {
        builder=builder.shadow(false).drag_and_drop(false).zoom_hotkeys_enabled(false);
    }
    if matches!(label.as_str(),"add"|"shortcuts"|"workspace-edit"|"color-comparison"|"image-palette"|"task-edit"|"task-date"|"audio-panel"|"power-panel") {
        if let Some(owner)=app.get_webview_window("quick").filter(|w|w.is_visible().unwrap_or(false)) {
            builder=builder.owner(&owner).map_err(|e|e.to_string())?;
        }
    }
    let window=builder.build().map_err(|e|e.to_string())?;
    if snap_ring { window.set_ignore_cursor_events(true).map_err(|e|e.to_string())?; }
    if label=="quick" { transfer_drop::install(window.clone()).map_err(|e|e.to_string())?; }
    if label.starts_with("transfer-pin-") {
        let pin=window.clone();
        app.run_on_main_thread(move || transfer_pin_input::attach(pin)).map_err(|e|e.to_string())?;
    }
    set_bounds(&window,&bounds)?;
    window.set_zoom(scale).map_err(|e|e.to_string())?;
    // The renderer explicitly reveals its HWND after state and layout are ready.
    Ok(())
}
fn set_bounds(window:&tauri::WebviewWindow,b:&Value)->Result<(),String> {
    let x=b["x"].as_f64().ok_or("Invalid x")?; let y=b["y"].as_f64().ok_or("Invalid y")?;
    let w=b["width"].as_f64().ok_or("Invalid width")?; let h=b["height"].as_f64().ok_or("Invalid height")?;
    if ![x,y,w,h].iter().all(|v|v.is_finite()) || !(20.0..=32768.0).contains(&w) || !(20.0..=32768.0).contains(&h) { return Err("Invalid bounds".into()) }
    if window.label()=="quick" || window.label().starts_with("ruler-") || window.label().starts_with("transfer-pin-") || window.label().starts_with("snap-ring-") || window.label().starts_with("snap-editor-") {
        use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowPos,SWP_NOACTIVATE,SWP_NOZORDER};
        let hwnd=window.hwnd().map_err(|e|e.to_string())?;
        let apply=||unsafe{SetWindowPos(hwnd.0 as _,std::ptr::null_mut(),x.round() as i32,y.round() as i32,w.round() as i32,h.round() as i32,SWP_NOACTIVATE|SWP_NOZORDER)};
        let mut applied=apply();
        if applied!=0 && window.label().starts_with("ruler-") { applied=apply(); }
        return if applied!=0 {Ok(())} else {Err(std::io::Error::last_os_error().to_string())};
    }
    window.set_position(PhysicalPosition::new(x.round() as i32,y.round() as i32)).map_err(|e|e.to_string())?;
    window.set_size(PhysicalSize::new(w.round() as u32,h.round() as u32)).map_err(|e|e.to_string())
}
#[tauri::command]
fn window_action(app:tauri::AppHandle,label:String,action:String,payload:Value)->Result<Value,String> {
    let w=app.get_webview_window(&label).ok_or("Window is closed")?;
    match action.as_str() {
        "show"=>{
            if payload==true && w.is_minimized().unwrap_or(false) { w.unminimize().map_err(|e|e.to_string())?; }
            w.show().map_err(|e|e.to_string())?;
            if payload==true { let _=w.set_focus(); }
            if !label.starts_with("note-") { native::raise(&w); }
        },
        "note-pinned" if label.starts_with("note-") => {
            w.set_always_on_top(payload.as_bool().ok_or("Invalid pin state")?).map_err(|e|e.to_string())?;
        },
        "hide"=>{w.hide().map_err(|e|e.to_string())?;},
        "close"=>{if label.starts_with("note-") || label.starts_with("snap-ring-") { if let Ok(hwnd)=w.hwnd() { let _=frosted::update(hwnd,Vec::new()); } } w.destroy().map_err(|e|e.to_string())?;},
        "bounds"=>set_bounds(&w,&payload)?,
        "zoom"=>w.set_zoom(payload.as_f64().ok_or("Invalid scale")?).map_err(|e|e.to_string())?,
        "raise"=>native::raise(&w),
        "frosted-panes" if matches!(label.as_str(), "quick" | "main") || label.starts_with("note-") || label.starts_with("snap-ring-") => {
            let panes = serde_json::from_value(payload).map_err(|e|e.to_string())?;
            let hwnd = w.hwnd().map_err(|e|e.to_string())?;
            if label.starts_with("snap-ring-") { frosted::update_menu(hwnd, panes) } else { frosted::update(hwnd, panes) }
                .map_err(|e|e.to_string())?;
        },
        "material"=>{
            w.set_background_color(Some(tauri::window::Color(0,0,0,0))).map_err(|e|e.to_string())?;
            if let Ok(hwnd)=w.hwnd(){native::settings_material(hwnd.0 as _, payload.as_str() == Some("glass"))?;}
        },
        "geometry"=>{ let p=w.outer_position().map_err(|e|e.to_string())?;let s=w.inner_size().map_err(|e|e.to_string())?;return Ok(json!({"x":p.x,"y":p.y,"width":s.width,"height":s.height,"visible":w.is_visible().unwrap_or(false)}));},
        "client-geometry" if label.starts_with("snap-ring-") => {
            let p = w.inner_position().map_err(|e| e.to_string())?;
            let s = w.inner_size().map_err(|e| e.to_string())?;
            return Ok(json!({"x":p.x,"y":p.y,"width":s.width,"height":s.height}));
        },
        _=>return Err("Unknown window action".into())
    };Ok(Value::Null)
}
#[tauri::command]
async fn read_file(path:String)->Result<tauri::ipc::Response,String>{ let p=PathBuf::from(path);let info=fs::metadata(&p).map_err(|e|e.to_string())?; if !p.is_absolute() || !info.is_file() || info.len()>32*1024*1024 {return Err("Invalid image file or larger than 32 MB".into())} fs::read(p).map(tauri::ipc::Response::new).map_err(|e|e.to_string()) }
#[tauri::command]
async fn drag_transfer(app: tauri::AppHandle, window: tauri::WebviewWindow, id: String, file: Option<PathBuf>) -> Result<(), String> {
    if window.label() != "quick" {
        return Err("Invalid transfer drag caller".into());
    }
    let path = match file {
        Some(p) if p.is_absolute() && p.exists() => p,
        Some(_) => return Err("Invalid drag path".into()),
        None => transfer_drag::resolve(&root(&app)?, &id)?,
    };
    let (sender, mut receiver) = tauri::async_runtime::channel(1);
    app.run_on_main_thread(move || {
        let result = transfer_drag::start(&path);
        let _ = sender.try_send(result);
    }).map_err(|error| error.to_string())?;
    receiver.recv().await.ok_or_else(|| "Transfer drag closed".to_string())?
}

#[tauri::command]
async fn save_palette_file(path: PathBuf, bytes: Vec<u8>) -> Result<(), String> {
    if !path.is_absolute() || !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("ase"))
        || bytes.len() > 65536 || !bytes.starts_with(b"ASEF")
    { return Err("Invalid ASE output".into()); }
    fs::write(path, bytes).map_err(|error| error.to_string())
}
#[tauri::command]
fn glance_tokens() -> Value {
    { Value::Null }
}
#[tauri::command]
fn quit(app:tauri::AppHandle){ app.exit(0); }
fn main() {
    if std::env::args().nth(1).as_deref() == Some(mouse_hook::WORKER_ARGUMENT) {
        if let Err(error) = mouse_hook::run_worker() { println!("{error}"); std::process::exit(1); }
        return;
    }
    let app=tauri::Builder::default().manage(Runtime::default()).manage(grayscale::Grayscale::default()).manage(window_snap::Snap::default())
        .plugin(tauri_plugin_single_instance::init(|app,args,_|{let _=app.emit_to("controller","activation",args);}))
        .plugin(tauri_plugin_dialog::init()).plugin(tauri_plugin_clipboard_manager::init()).plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![glance_tokens,desktop_tools::power_timer,system_info::mixer::audio_mixer,agent_usage::agent_usage,system_info::system_info,grayscale::grayscale,load_data,save_data,native_call,display_call,transfer_call,mouse_worker,displays,explorer_windows,restore_explorer,set_feature_shortcut,clipboard_sequence,paste_clipboard,motion_call,window_create,window_action,read_file,drag_transfer,save_palette_file,window_snap::move_snap,window_snap::cancel_snap,window_snap::undo_snap,quit])
        .setup(|app|{
            let show=tauri::menu::MenuItem::with_id(app,"widgets","显示组件 / Widgets",true,None::<&str>)?;
            let settings=tauri::menu::MenuItem::with_id(app,"settings","设置 / Settings",true,None::<&str>)?;
            let quit_item=tauri::menu::MenuItem::with_id(app,"quit","退出 / Quit",true,None::<&str>)?;
            let menu=tauri::menu::Menu::with_items(app,&[&show,&settings,&quit_item])?;
            let tray_icon = tauri::image::Image::from_bytes(include_bytes!("../../assets/tray-icon.png"))?;
            tauri::tray::TrayIconBuilder::new().icon(tray_icon).tooltip("PaneDuo").menu(&menu).on_menu_event(|app,event| {
                match event.id.as_ref() {
                    "quit" => app.exit(0),
                    id @ ("widgets" | "settings") => {
                        let _=app.emit_to("controller","tray",id);
                    }
                    _ => {}
                }
            }).build(app)?;
            let handle=app.handle().clone(); std::thread::spawn(move || {let mut tick=0;loop{std::thread::sleep(std::time::Duration::from_millis(100));tick+=1;let _=handle.emit_to("controller","native-tick",json!({"cursor":native::cursor(),"second":tick%10==0,"pollDisplays":tick%10==0,"clipboardSequence":clipboard_history::sequence()}));}});
            Ok(())
        }).on_window_event(|window,event|{
            if window.label().starts_with("transfer-pin-") && matches!(event,tauri::WindowEvent::Destroyed) {
                transfer_pin_input::detach(window.label());
            }
            if let tauri::WindowEvent::CloseRequested{api,..}=event {api.prevent_close();let _=window.emit_to("controller","window-close",window.label());}
        })
        .build(tauri::generate_context!()).expect("Unable to start PaneDuo");
    app.run(|app,event|{if let tauri::RunEvent::Exit = event {let _ = app.state::<grayscale::Grayscale>().update(Some(false));let r=app.state::<Runtime>();r.workers.lock().unwrap().clear();r.motion.lock().unwrap().take();r.transfer.lock().unwrap().take();r.thumbnails.lock().unwrap().take();r.mouse.lock().unwrap().take();}});
}

