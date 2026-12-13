param(
  [ValidateSet('Capture', 'Restore', 'Launch', 'HideBorder', 'ReadTransferFiles', 'WriteTransferFile', 'PickColor', 'MeasureMouseDisplays')][string]$Mode = 'Capture',
  [int]$ExcludeProcessId = 0
)

$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

if ($Mode -eq 'MeasureMouseDisplays') {
  & (Join-Path $PSScriptRoot 'mouse-measure.ps1')
  return
}

if ($Mode -eq 'PickColor') {
  & (Join-Path $PSScriptRoot 'color-picker.ps1') -OwnerPid $ExcludeProcessId
  return
}

if ($Mode -eq 'Launch') {
  $request = ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd())
  $executable = [string]$request.executable
  if ($executable -match '(?i)[\\/]WindowsApps[\\/]') {
    . (Join-Path $PSScriptRoot 'packaged-app.ps1')
    $executable = Resolve-PackagedAppTarget $executable -Executable
  }
  $start = New-Object System.Diagnostics.ProcessStartInfo
  $start.FileName = $executable
  $start.Arguments = [string]$request.arguments
  $start.UseShellExecute = $true
  if ($request.elevated -eq $true) { $start.Verb = 'runas' }
  $process = [System.Diagnostics.Process]::Start($start)
  if ($null -ne $process) { $process.Dispose() }
  'true'
  return
}

if ($Mode -eq 'ReadTransferFiles' -or $Mode -eq 'WriteTransferFile') {
  Add-Type -AssemblyName System.Windows.Forms
  if ($Mode -eq 'ReadTransferFiles') {
    $files = @([System.Windows.Forms.Clipboard]::GetFileDropList() | ForEach-Object { [string]$_ })
    ConvertTo-Json -InputObject $files -Compress
  } else {
    $file = ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd())
    $files = New-Object System.Collections.Specialized.StringCollection
    [void]$files.Add([string]$file)
    [System.Windows.Forms.Clipboard]::SetFileDropList($files)
    'true'
  }
  return
}

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class MuseqNative {
  public delegate bool EnumProc(IntPtr handle, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct PLACEMENT {
    public int length, flags, showCmd; public POINT minPosition, maxPosition; public RECT normalPosition;
  }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO {
    public int size; public RECT monitor, work; public uint flags;
  }
  public class WindowInfo {
    public string handle, title, processName, exePath, folderPath;
    public string[] folderTabs;
    public Bounds bounds;
    public bool maximized, minimized;
  }
  public class Bounds { public int x, y, width, height; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr handle);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr handle);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr handle);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr handle);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr handle, StringBuilder text, int max);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr handle, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr handle, int index);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr handle, out uint processId);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr handle, out RECT rect);
  [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr handle, ref PLACEMENT placement);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr handle, uint flags);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromRect(ref RECT rect, uint flags);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr handle, int command);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr handle, uint message, IntPtr wParam, IntPtr lParam);
  public static bool OpenExplorerTab(IntPtr window) {
    var tab = FindWindowEx(window, IntPtr.Zero, "ShellTabWindowClass", null);
    return tab != IntPtr.Zero && PostMessage(tab, 0x0111, new IntPtr(0xA21B), IntPtr.Zero);
  }
  [DllImport("user32.dll", SetLastError=true)] static extern bool SetWindowPos(IntPtr handle, IntPtr after, int x, int y, int width, int height, uint flags);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr handle, int attribute, out int value, int size);
  [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr handle, int attribute, ref uint value, int size);

  public static bool HideBorder(string handle, int ownerPid) {
    long parsed;
    if (!long.TryParse(handle, out parsed)) return false;
    var hwnd = new IntPtr(parsed);
    uint actualPid;
    if (GetWindowThreadProcessId(hwnd, out actualPid) == 0 || actualPid != ownerPid) return false;
    uint color = 0xFFFFFFFE; // DWMWA_COLOR_NONE
    return DwmSetWindowAttribute(hwnd, 34, ref color, 4) == 0; // DWMWA_BORDER_COLOR
  }

  public static List<WindowInfo> Capture(int excluded) {
    IntPtr previous = SetThreadDpiAwarenessContext(new IntPtr(-4));
    var items = new List<WindowInfo>();
    try {
      EnumWindows(delegate(IntPtr hwnd, IntPtr data) {
        if (!IsWindowVisible(hwnd)) return true;
        int cloaked = 0;
        DwmGetWindowAttribute(hwnd, 14, out cloaked, 4);
        if (cloaked != 0 || (GetWindowLong(hwnd, -20) & 0x80) != 0) return true;
        uint processId;
        GetWindowThreadProcessId(hwnd, out processId);
        if (processId == excluded || processId == Process.GetCurrentProcess().Id) return true;
        var title = new StringBuilder(4096);
        GetWindowText(hwnd, title, title.Capacity);
        if (title.Length == 0) return true;
        var className = new StringBuilder(256);
        GetClassName(hwnd, className, className.Capacity);
        if (className.ToString() == "Progman" || className.ToString() == "WorkerW" || className.ToString() == "Shell_TrayWnd") return true;
        RECT rect;
        if (!GetWindowRect(hwnd, out rect)) return true;
        bool minimized = IsIconic(hwnd);
        bool maximized = IsZoomed(hwnd);
        if (minimized || maximized) {
          var placement = new PLACEMENT();
          placement.length = Marshal.SizeOf(typeof(PLACEMENT));
          if (GetWindowPlacement(hwnd, ref placement)) {
            rect = placement.normalPosition;
            // WINDOWPLACEMENT uses workspace coordinates for ordinary top-level windows.
            // Convert them back to screen coordinates when a taskbar sits at the top/left.
            var monitorInfo = new MONITORINFO();
            monitorInfo.size = Marshal.SizeOf(typeof(MONITORINFO));
            if (GetMonitorInfo(MonitorFromWindow(hwnd, 2), ref monitorInfo)) {
              int dx = monitorInfo.work.Left - monitorInfo.monitor.Left;
              int dy = monitorInfo.work.Top - monitorInfo.monitor.Top;
              rect.Left += dx; rect.Right += dx; rect.Top += dy; rect.Bottom += dy;
            }
          }
        }
        if (rect.Right - rect.Left < 80 || rect.Bottom - rect.Top < 60) return true;
        try {
          var process = Process.GetProcessById((int)processId);
          string executable = "";
          try { executable = process.MainModule.FileName; } catch { }
          items.Add(new WindowInfo {
            handle = hwnd.ToInt64().ToString(), title = title.ToString(), processName = process.ProcessName,
            exePath = executable, maximized = maximized, minimized = minimized,
            bounds = new Bounds { x = rect.Left, y = rect.Top, width = rect.Right - rect.Left, height = rect.Bottom - rect.Top }
          });
        } catch { }
        return true;
      }, IntPtr.Zero);
    } finally { SetThreadDpiAwarenessContext(previous); }
    return items;
  }

  public static bool Restore(string handle, int x, int y, int width, int height, bool maximized) {
    long parsed;
    if (!long.TryParse(handle, out parsed)) return false;
    var hwnd = new IntPtr(parsed);
    if (!IsWindow(hwnd)) return false;
    IntPtr previous = SetThreadDpiAwarenessContext(new IntPtr(-4));
    try {
      var expected = new RECT { Left = x, Top = y, Right = x + width, Bottom = y + height };
      IntPtr target = MonitorFromRect(ref expected, 2);
      for (int attempt = 0; attempt < 2 && IsWindow(hwnd); attempt++) {
        if (IsZoomed(hwnd) || IsIconic(hwnd)) {
          ShowWindowAsync(hwnd, 9);
          for (int check = 0; check < 12 && (IsZoomed(hwnd) || IsIconic(hwnd)); check++)
            System.Threading.Thread.Sleep(25);
          if (IsZoomed(hwnd) || IsIconic(hwnd)) continue;
        }
        // NOZORDER | NOACTIVATE | ASYNCWINDOWPOS preserves the user's foreground app.
        if (!SetWindowPos(hwnd, IntPtr.Zero, x, y, width, height, 0x0004 | 0x0010 | 0x4000)) continue;
        for (int check = 0; check < 12 && IsWindow(hwnd); check++) {
          RECT actual;
          if (!IsIconic(hwnd) && MonitorFromWindow(hwnd, 2) == target && GetWindowRect(hwnd, out actual) &&
              Math.Abs(actual.Left - expected.Left) <= 16 && Math.Abs(actual.Top - expected.Top) <= 16 &&
              Math.Abs(actual.Right - expected.Right) <= 16 && Math.Abs(actual.Bottom - expected.Bottom) <= 16) {
            if (!maximized) return !IsZoomed(hwnd);
            ShowWindowAsync(hwnd, 3);
            for (int zoomCheck = 0; zoomCheck < 12; zoomCheck++) {
              if (IsZoomed(hwnd) && MonitorFromWindow(hwnd, 2) == target) return true;
              System.Threading.Thread.Sleep(25);
            }
            break;
          }
          System.Threading.Thread.Sleep(25);
        }
      }
      return false;
    } finally { SetThreadDpiAwarenessContext(previous); }
  }
}
'@

if ($Mode -eq 'HideBorder') {
  $handle = [Console]::In.ReadToEnd() | ConvertFrom-Json
  ConvertTo-Json -InputObject ([MuseqNative]::HideBorder([string]$handle, $ExcludeProcessId))
} elseif ($Mode -eq 'Capture') {
  $windows = @([MuseqNative]::Capture($ExcludeProcessId))
  $explorer = @{}
  foreach ($window in $windows) {
    if ($window.processName -eq 'explorer') { $explorer[$window.handle] = $window }
  }
  if ($explorer.Count) {
    try {
      $shell = New-Object -ComObject Shell.Application
      foreach ($view in $shell.Windows()) {
        try {
          $window = $explorer[[string]$view.HWND]
          if ($window) {
            $folder = [string]$view.Document.Folder.Self.Path
            if ($folder -match '^(?:[A-Z]:[\\/]|\\\\)') {
              if (!$window.folderPath) { $window.folderPath = $folder }
              $window.folderTabs = @($window.folderTabs | Where-Object { $_ }) + @($folder)
            }
          }
        } catch { }
      }
    } catch { }
  }
  ConvertTo-Json -InputObject $windows -Depth 5 -Compress
} else {
  $inputText = [Console]::In.ReadToEnd().TrimStart([char]0xFEFF)
  # Windows PowerShell emits a JSON array as one pipeline object. Assign it
  # directly so foreach enumerates the individual window requests.
  $requests = ConvertFrom-Json -InputObject $inputText
  function Get-FolderViews($shell, $handle) {
    foreach ($view in $shell.Windows()) {
      try { if ([long]$view.HWND -eq $handle) { $view } } catch { }
    }
  }
  function Get-ViewIdentity($view) {
    $pointer = [Runtime.InteropServices.Marshal]::GetIUnknownForObject($view)
    try { $pointer.ToInt64() } finally { [void][Runtime.InteropServices.Marshal]::Release($pointer) }
  }
  function Restore-FolderTabs($request) {
    $handle = [long]$request.handle
    $hwnd = [IntPtr]$handle
    $shell = New-Object -ComObject Shell.Application
    $available = @{}
    foreach ($view in (Get-FolderViews $shell $handle)) {
      $folder = [string]$view.Document.Folder.Self.Path
      if ($folder) { $available[$folder] = 1 + [int]$available[$folder] }
    }
    foreach ($folder in $request.folderTabs) {
      if ($available[$folder] -gt 0) { $available[$folder]--; continue }
      if ($folder -notmatch '^(?:[A-Z]:[\\/]|\\\\)' -or $folder -match '[\x00-\x1f]') { throw 'Invalid folder' }
      $views = @(Get-FolderViews $shell $handle)
      if (!$views.Count) { throw 'Explorer window unavailable' }
      $known = @($views | ForEach-Object { Get-ViewIdentity $_ })
      if (![MuseqNative]::OpenExplorerTab($hwnd)) { throw 'Explorer could not open a tab in the target window' }
      $tab = $null
      for ($attempt = 0; $attempt -lt 24 -and !$tab; $attempt++) {
        Start-Sleep -Milliseconds 100
        $tab = Get-FolderViews $shell $handle | Where-Object { (Get-ViewIdentity $_) -notin $known } | Select-Object -First 1
      }
      if (!$tab) { throw 'New Explorer tab unavailable' }
      $tab.Navigate2($folder)
      for ($attempt = 0; $attempt -lt 24; $attempt++) {
        Start-Sleep -Milliseconds 100
        if ([string]$tab.Document.Folder.Self.Path -eq $folder) { break }
      }
      if ([string]$tab.Document.Folder.Self.Path -ne $folder) { throw 'Explorer tab navigation failed' }
    }
  }
  $results = @()
  foreach ($request in $requests) {
    $succeeded = $false
    try {
      $b = $request.bounds
      if ($request.handle -and $b.width -gt 0 -and $b.height -gt 0) {
        $succeeded = [MuseqNative]::Restore([string]$request.handle, [int]$b.x, [int]$b.y, [int]$b.width, [int]$b.height, [bool]$request.maximized)
      }
    } catch { }
    $tabsFailed = $false
    if ($request.handle -and $request.folderTabs.Count -gt 1) {
      try { Restore-FolderTabs $request } catch { $tabsFailed = $true }
    }
    $results += @{ handle = [string]$request.handle; restored = $succeeded; tabsFailed = $tabsFailed }
  }
  ConvertTo-Json -InputObject $results -Depth 3 -Compress
}
