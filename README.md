# PaneDuo

**Save a multi-monitor workspace and bring it back in one click.** PaneDuo remembers where your apps and folders belong on Windows, including the tabs you had open in File Explorer.

[Download for Windows x64](https://github.com/lzhhenr/PaneDuo/releases/latest) · [Getting started](#getting-started) · [Build from source](#build-from-source)

## Workspaces and quick layouts

Keep your editor on the main display and your files and chats on a portrait monitor. Save that arrangement as a workspace. When you switch projects, click a workspace name to restore its windows.

To move just one window, point at it and open **Quick layouts** with your keyboard shortcut or mouse button. Click a zone on either display to place the window there. Click outside the menu to cancel.

<p align="center">
  <a href="docs/images/01-workspaces.png"><img src="docs/images/01-workspaces.png" width="48%" alt="A saved workspace with Illustrator on the main monitor and files and chats on the portrait monitor"></a>
  <a href="docs/images/02-quick-layouts.png"><img src="docs/images/02-quick-layouts.png" width="48%" alt="Quick layouts menu moving WeChat to the right half of the main display"></a>
</p>

## Display controls and desktop widgets

- **Monitor OSD** — Adjust brightness per display or across all screens. Set daytime and nighttime levels for gradual transitions at sunrise and sunset. Hardware controls depend on your monitor and its DDC/CI connection.
- **Cross-display mouse** — Line up the on-screen rulers so the pointer crosses at the same physical height, even when your monitors have different resolutions.
- **Desktop widgets** — Open the panel from the screen edge to check system status and remaining AI quotas, pick colors, take notes, or find a recent clipboard item.

<p align="center">
  <a href="docs/images/03-monitor-osd.png"><img src="docs/images/03-monitor-osd.png" width="32%" alt="Monitor brightness, resolution, refresh rate, color controls and a day-to-night brightness schedule"></a>
  <a href="docs/images/04-cross-display-mouse.png"><img src="docs/images/04-cross-display-mouse.png" width="32%" alt="A level cursor path between a vertical and a horizontal monitor"></a>
  <a href="docs/images/05-widgets.png"><img src="docs/images/05-widgets.png" width="32%" alt="Dark frosted glass widgets for system status, AI usage, notes, tasks, color picking, file transfers and clipboard history"></a>
</p>

*Click any image for the full-size view. The examples use the English interface with sample data.*

## Getting started

1. Download the Windows x64 portable ZIP from [Releases](https://github.com/lzhhenr/PaneDuo/releases/latest).
2. Extract the entire archive. Keep the **native** folder next to **PaneDuo.exe**.
3. Run **PaneDuo.exe**. Arrange your windows, then click **+** on the workspace bar to save your first layout.

PaneDuo requires the Microsoft Edge WebView2 Runtime. The current release is unsigned. Some apps enforce a minimum window size that may prevent them from fitting into smaller zones.

## Build from source

On Windows x64, install Node.js 22.12 or later, stable Rust with the MSVC toolchain, Visual Studio Build Tools with Desktop development with C++, the Windows SDK, and WebView2.

~~~powershell
npm ci
npm test
npm run dev
~~~

Run **npm run package** to build a release. The frontend uses React, TypeScript, and Vite. The desktop application uses Tauri 2 and Rust, with Windows helpers in [src-tauri/native](src-tauri/native).

## License

PaneDuo's original code is available under the [MIT License](LICENSE). Third-party dependencies, fonts, icons, and artwork remain subject to their respective licenses. See [font licenses](public/licenses).
