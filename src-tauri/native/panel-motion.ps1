param([int]$OwnerPid)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.dll,System.Drawing.dll -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
public static class MuseqMotion {
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr handle, out Rect rect);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr handle, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr hwnd);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr hwnd, IntPtr dc);
    [DllImport("gdi32.dll")] static extern int SetStretchBltMode(IntPtr dc, int mode);
    [DllImport("gdi32.dll")] static extern bool StretchBlt(IntPtr target, int x, int y, int w, int h, IntPtr source, int sx, int sy, int sw, int sh, uint operation);
    [DllImport("user32.dll")] static extern bool GetWindowDisplayAffinity(IntPtr handle, out uint affinity);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr handle, IntPtr insertAfter, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("dwmapi.dll")] static extern int DwmFlush();
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr handle, int attribute, ref uint value, int size);
    // NOSIZE | NOZORDER | NOACTIVATE | NOOWNERZORDER
    static bool Move(IntPtr handle, int x, int y) {
        return SetWindowPos(handle, IntPtr.Zero, x, y, 0, 0, 0x0215);
    }
    public static void Slide(long value, int owner, string edge, int distance, int frames) {
        int dx = edge == "right" ? 1 : edge == "left" ? -1 : 0;
        int dy = edge == "top" ? -1 : 0;
        IntPtr handle = new IntPtr(value);
        uint pid;
        Rect end;
        if (owner <= 0 || GetWindowThreadProcessId(handle, out pid) == 0 || pid != (uint)owner ||
            distance < 1 || distance > 80 || frames < 8 || frames > 32 ||
            IsWindowVisible(handle) || !GetWindowRect(handle, out end)) {
            Console.WriteLine("skip"); return;
        }
        if (!Move(handle, end.Left + dx * distance, end.Top + dy * distance)) {
            Console.WriteLine("skip"); return;
        }
        try {
            Console.WriteLine("prepared");
            Console.Out.Flush();
            Stopwatch wait = Stopwatch.StartNew();
            while (!IsWindowVisible(handle) && wait.ElapsedMilliseconds < 220) Thread.Sleep(1);
            int previous = distance;
            for (int frame = 1; frame <= frames && IsWindowVisible(handle); frame++) {
                if (DwmFlush() != 0) Thread.Sleep(16);
                if (!IsWindowVisible(handle)) break;
                int remaining = (int)Math.Round(distance * (frames - frame) / (double)frames);
                if (remaining == previous) continue;
                if (!Move(handle, end.Left + dx * remaining, end.Top + dy * remaining)) break;
                Rect current;
                if (!GetWindowRect(handle, out current) || current.Right - current.Left != end.Right - end.Left ||
                    current.Bottom - current.Top != end.Bottom - end.Top) break;
                previous = remaining;
            }
        } finally {
            if (GetWindowThreadProcessId(handle, out pid) != 0 && pid == (uint)owner) Move(handle, end.Left, end.Top);
        }
        Console.WriteLine("done");
    }
    static string Backdrop(long value, int owner, bool live) {
        IntPtr handle = new IntPtr(value);
        uint pid;
        Rect rect;
        if (GetWindowThreadProcessId(handle, out pid) == 0 || pid != (uint)owner ||
            !GetWindowRect(handle, out rect)) return "";
        uint affinity;
        if (IsWindowVisible(handle) && (!live || !GetWindowDisplayAffinity(handle, out affinity) || affinity != 0x11)) return "";
        int width = rect.Right - rect.Left, height = rect.Bottom - rect.Top;
        if (width < 1 || height < 1 || (long)width * height > 18000000) return "";
        int downsample = live ? 8 : 4;
        try {
            using (var reduced = new Bitmap(Math.Max(1, width / downsample), Math.Max(1, height / downsample), PixelFormat.Format24bppRgb))
            using (var output = Graphics.FromImage(reduced))
            using (var bytes = new MemoryStream()) {
                if (live) {
                    IntPtr source = GetDC(IntPtr.Zero);
                    if (source == IntPtr.Zero) return "";
                    try {
                        IntPtr target = output.GetHdc();
                        try {
                            SetStretchBltMode(target, 4);
                            if (!StretchBlt(target, 0, 0, reduced.Width, reduced.Height, source, rect.Left, rect.Top, width, height, 0x00CC0020)) return "";
                        } finally { output.ReleaseHdc(target); }
                    } finally { ReleaseDC(IntPtr.Zero, source); }
                    int dark = 0;
                    for (int y = 1; y <= 7; y++) for (int x = 1; x <= 7; x++) {
                        Color sample = reduced.GetPixel(reduced.Width * x / 8, reduced.Height * y / 8);
                        if (sample.R < 5 && sample.G < 5 && sample.B < 5) dark++;
                    }
                    // Some Windows capture paths paint excluded windows black.
                    if (dark >= 40) return "";
                } else {
                    using (var bitmap = new Bitmap(width, height, PixelFormat.Format24bppRgb))
                    using (var graphics = Graphics.FromImage(bitmap)) {
                        DwmFlush();
                        graphics.CopyFromScreen(rect.Left, rect.Top, 0, 0, bitmap.Size, CopyPixelOperation.SourceCopy);
                        output.InterpolationMode = InterpolationMode.HighQualityBilinear;
                        output.DrawImage(bitmap, 0, 0, reduced.Width, reduced.Height);
                    }
                }
                reduced.Save(bytes, ImageFormat.Jpeg);
                return Convert.ToBase64String(bytes.ToArray());
            }
        } catch (Exception) { return ""; }
    }
    public static void Run(int owner) {
        SetThreadDpiAwarenessContext(new IntPtr(-4));
        Console.WriteLine("ready");
        Console.Out.Flush();
        string line;
        while ((line = Console.ReadLine()) != null) {
            string[] parts = line.Split(' ');
            long handle;
            int distance, frames;
            if (parts.Length == 2 && parts[0] == "white-border" && Int64.TryParse(parts[1], out handle)) {
                IntPtr window = new IntPtr(handle);
                uint pid;
                if (GetWindowThreadProcessId(window, out pid) != 0 && pid == (uint)owner) {
                    uint white = 0x00FFFFFF;
                    const int borderColor = 34; // DWMWA_BORDER_COLOR
                    DwmSetWindowAttribute(window, borderColor, ref white, sizeof(uint));
                }
                continue;
            }
            if (parts.Length == 3 && (parts[0] == "backdrop" || parts[0] == "live-backdrop") && Int64.TryParse(parts[2], out handle)) {
                Console.WriteLine("backdrop " + parts[1] + " " + Backdrop(handle, owner, parts[0] == "live-backdrop"));
                Console.Out.Flush();
                continue;
            }
            if (parts.Length != 4 || !Int64.TryParse(parts[0], out handle) ||
                !Int32.TryParse(parts[2], out distance) || !Int32.TryParse(parts[3], out frames)) {
                Console.WriteLine("skip");
            } else Slide(handle, owner, parts[1], distance, frames);
            Console.Out.Flush();
        }
    }
}
"@
[MuseqMotion]::Run($OwnerPid)
