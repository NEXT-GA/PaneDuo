# PaneDuo

Windows 多屏工作区工具。把设计软件留在主屏，把素材文件夹和聊天窗口放到竖屏，保存一次，下次打开项目就能恢复布局。

## 下载与使用

前往 [Releases](https://github.com/lzhhenr/PaneDuo/releases/latest) 下载 Windows x64 便携版。完整解压后运行 **PaneDuo.exe**，保留同目录的 native 文件夹。运行需要 Microsoft Edge WebView2 Runtime。当前版本未做代码签名。

## 主要功能

- **工作区**　保存应用和文件夹窗口的位置，按项目切换布局，支持恢复资源管理器标签页。
- **快捷布局**　自定义快捷键，在鼠标附近选择目标屏幕和分区。部分应用会限制最小窗口尺寸。
- **显示器 OSD**　分别调整各屏亮度，支持按日出日落自动调节。硬件控制取决于显示器的 DDC/CI 支持。
- **跨屏鼠标**　调整不同分辨率、不同方向的显示器之间的鼠标跨屏行为。
- **桌面组件**　提供系统信息、便签、待办、取色、剪贴板历史、中转站和 AI 用量等功能。

## 本地构建

使用 Windows x64，安装 Node.js 22.12 或更新版本、Rust stable MSVC、Visual Studio C++ 桌面开发工具、Windows SDK 和 WebView2。

~~~powershell
npm ci
npm test
npm run dev
~~~

运行 npm run package 构建正式版。前端使用 React、TypeScript 和 Vite，桌面端使用 Tauri 2 和 Rust。Windows 辅助脚本在 src-tauri/native 下。

## 许可

PaneDuo 原创代码使用 [MIT](LICENSE) 许可证。第三方依赖、字体和图标按各自许可使用，字体许可见 [public/licenses](public/licenses)。
