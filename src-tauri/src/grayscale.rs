use std::sync::Mutex;

type ColorEffect = [[f32; 5]; 5];

const GRAYSCALE: ColorEffect = [
    [0.2126, 0.2126, 0.2126, 0.0, 0.0],
    [0.7152, 0.7152, 0.7152, 0.0, 0.0],
    [0.0722, 0.0722, 0.0722, 0.0, 0.0],
    [0.0, 0.0, 0.0, 1.0, 0.0],
    [0.0, 0.0, 0.0, 0.0, 1.0],
];

#[link(name = "Magnification")]
unsafe extern "system" {
    fn MagInitialize() -> i32;
    fn MagUninitialize() -> i32;
    fn MagGetFullscreenColorEffect(effect: *mut ColorEffect) -> i32;
    fn MagSetFullscreenColorEffect(effect: *const ColorEffect) -> i32;
}

#[derive(Default)]
pub struct Grayscale(Mutex<Option<ColorEffect>>);

impl Grayscale {
    pub fn update(&self, enabled: Option<bool>) -> Result<bool, String> {
        let mut previous = self.0.lock().map_err(|e| e.to_string())?;
        match enabled {
            Some(true) if previous.is_none() => unsafe {
                if MagInitialize() == 0 {
                    return Err("Unable to initialize desktop color effects".into());
                }
                let mut original = [[0.0; 5]; 5];
                if MagGetFullscreenColorEffect(&mut original) == 0
                    || MagSetFullscreenColorEffect(&GRAYSCALE) == 0
                {
                    MagUninitialize();
                    return Err("Unable to apply desktop grayscale".into());
                }
                *previous = Some(original);
            },
            Some(false) => {
                if let Some(original) = previous.as_ref() {
                    unsafe {
                        if MagSetFullscreenColorEffect(original) == 0 {
                            return Err("Unable to restore desktop colors".into());
                        }
                        MagUninitialize();
                    }
                    *previous = None;
                }
            }
            _ => {}
        }
        Ok(previous.is_some())
    }
}

#[tauri::command]
pub fn grayscale(state: tauri::State<'_, Grayscale>, enabled: Option<bool>) -> Result<bool, String> {
    state.update(enabled)
}
