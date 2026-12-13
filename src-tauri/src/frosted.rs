use std::{cell::RefCell, collections::HashMap};

use serde::Deserialize;
use windows::{
    core::Interface,
    System::{DispatcherQueue, DispatcherQueueController},
    UI::Composition::{Desktop::DesktopWindowTarget, CompositionBackdropBrush, CompositionRoundedRectangleGeometry, Compositor, ContainerVisual, SpriteVisual},
    Win32::{
        Foundation::HWND,
        System::WinRT::{
            Composition::ICompositorDesktopInterop, CreateDispatcherQueueController,
            DispatcherQueueOptions, DQTAT_COM_NONE, DQTYPE_THREAD_CURRENT,
        },
    },
};
use windows_numerics::{Vector2, Vector3};
use windows_sys::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWA_USE_HOSTBACKDROPBRUSH,
};

#[derive(Clone, Copy, Deserialize, PartialEq)]
pub struct FrostedPane {
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    radius: f32,
}

struct PaneVisual {
    sprite: SpriteVisual,
    geometry: CompositionRoundedRectangleGeometry,
}

struct FrostedBackdrop {
    compositor: Compositor,
    _target: DesktopWindowTarget,
    root: ContainerVisual,
    brush: CompositionBackdropBrush,
    visuals: Vec<PaneVisual>,
    panes: Vec<FrostedPane>,
}

thread_local! {
    static QUEUE: RefCell<Option<DispatcherQueueController>> = const { RefCell::new(None) };
    static BACKDROPS: RefCell<HashMap<isize, FrostedBackdrop>> = RefCell::new(HashMap::new());
}

impl FrostedBackdrop {
    fn new(hwnd: HWND) -> windows::core::Result<Self> {
        if DispatcherQueue::GetForCurrentThread().is_err() {
            QUEUE.with_borrow_mut(|queue| {
                *queue = Some(unsafe {
                    CreateDispatcherQueueController(DispatcherQueueOptions {
                        dwSize: std::mem::size_of::<DispatcherQueueOptions>() as u32,
                        threadType: DQTYPE_THREAD_CURRENT,
                        apartmentType: DQTAT_COM_NONE,
                    })?
                });
                Ok::<_, windows::core::Error>(())
            })?;
        }
        let enabled = 1i32;
        windows::core::HRESULT(unsafe {
            DwmSetWindowAttribute(
                hwnd.0, DWMWA_USE_HOSTBACKDROPBRUSH as u32,
                &enabled as *const _ as _, std::mem::size_of_val(&enabled) as u32,
            )
        }).ok()?;
        let compositor = Compositor::new()?;
        let interop = compositor.cast::<ICompositorDesktopInterop>()?;
        let target = unsafe { interop.CreateDesktopWindowTarget(hwnd, false)? };
        let root = compositor.CreateContainerVisual()?;
        target.SetRoot(&root)?;
        let brush = compositor.CreateHostBackdropBrush()?;
        Ok(Self { compositor, _target: target, root, brush, visuals: Vec::new(), panes: Vec::new() })
    }

    fn set_panes(&mut self, panes: Vec<FrostedPane>) -> windows::core::Result<()> {
        if panes == self.panes { return Ok(()); }
        let children = self.root.Children()?;
        while self.visuals.len() < panes.len() {
            let sprite = self.compositor.CreateSpriteVisual()?;
            let geometry = self.compositor.CreateRoundedRectangleGeometry()?;
            sprite.SetClip(&self.compositor.CreateGeometricClipWithGeometry(&geometry)?)?;
            sprite.SetBrush(&self.brush)?;
            children.InsertAtTop(&sprite)?;
            self.visuals.push(PaneVisual { sprite, geometry });
        }
        while self.visuals.len() > panes.len() {
            children.Remove(&self.visuals.last().unwrap().sprite)?;
            self.visuals.pop();
        }
        for (pane, visual) in panes.iter().zip(&self.visuals) {
            let size = Vector2 { X: pane.width, Y: pane.height };
            let radius = pane.radius.min(pane.width / 2.0).min(pane.height / 2.0);
            visual.geometry.SetSize(size)?;
            visual.geometry.SetCornerRadius(Vector2 { X: radius, Y: radius })?;
            visual.sprite.SetSize(size)?;
            visual.sprite.SetOffset(Vector3 { X: pane.x, Y: pane.y, Z: 0.0 })?;
        }
        self.panes = panes;
        Ok(())
    }
}

pub fn update(hwnd: HWND, panes: Vec<FrostedPane>) -> windows::core::Result<()> {
    update_backdrop(hwnd, panes, 16)
}

pub fn update_menu(hwnd: HWND, panes: Vec<FrostedPane>) -> windows::core::Result<()> {
    update_backdrop(hwnd, panes, 512)
}

fn update_backdrop(hwnd: HWND, panes: Vec<FrostedPane>, limit: usize) -> windows::core::Result<()> {
    if panes.len() > limit || panes.iter().any(|pane| {
        [pane.x, pane.y, pane.width, pane.height, pane.radius].iter().any(|v| !v.is_finite())
            || pane.width <= 0.0 || pane.height <= 0.0 || pane.radius < 0.0
    }) {
        return Err(windows::core::Error::from_hresult(windows::Win32::Foundation::E_INVALIDARG));
    }
    BACKDROPS.with_borrow_mut(|backdrops| {
        let key = hwnd.0 as isize;
        if panes.is_empty() {
            if let Some(mut active) = backdrops.remove(&key) {
                active.set_panes(panes)?;
            }
            return Ok(());
        }
        let active = match backdrops.entry(key) {
            std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
            std::collections::hash_map::Entry::Vacant(entry) => entry.insert(FrostedBackdrop::new(hwnd)?),
        };
        active.set_panes(panes)
    })
}
