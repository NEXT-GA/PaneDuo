param([int]$OwnerPid)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class PaneDuoColorPicker {
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr hwnd);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr hwnd, IntPtr dc);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern bool GetPhysicalCursorPos(out Point point);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point point, uint flags);
    [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int kind, out uint x, out uint y);
    [DllImport("gdi32.dll")] static extern uint GetPixel(IntPtr dc, int x, int y);
    [DllImport("dwmapi.dll")] static extern int DwmFlush();
    delegate IntPtr MouseHook(int code, IntPtr message, IntPtr data);
    [DllImport("user32.dll", SetLastError=true)] static extern IntPtr SetWindowsHookEx(int id, MouseHook hook, IntPtr module, uint threadId);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr data);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
    [StructLayout(LayoutKind.Sequential)] struct IconInfo {
        public int IsIcon, HotspotX, HotspotY;
        public IntPtr Mask, Color;
    }
    [DllImport("user32.dll", SetLastError=true)] static extern IntPtr CreateIconIndirect(ref IconInfo info);
    [DllImport("user32.dll")] static extern bool DestroyCursor(IntPtr cursor);
    [DllImport("user32.dll", SetLastError=true)] static extern bool SetSystemCursor(IntPtr cursor, uint id);
    [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action, uint param, IntPtr value, uint flags);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr handle);

    static IntPtr CreatePipetteCursor() {
        using (var image = new Bitmap(32, 32, System.Drawing.Imaging.PixelFormat.Format32bppArgb))
        using (var mask = new Bitmap(32, 32, System.Drawing.Imaging.PixelFormat.Format1bppIndexed)) {
            using (var graphics = Graphics.FromImage(image))
            using (var outline = new Pen(Color.Black, 4F))
            using (var highlight = new Pen(Color.White, 2F)) {
                graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                outline.LineJoin = highlight.LineJoin = System.Drawing.Drawing2D.LineJoin.Round;
                var pipette = new Point[] {
                    new Point(4, 27), new Point(5, 20), new Point(15, 10), new Point(13, 8),
                    new Point(16, 5), new Point(18, 7), new Point(22, 3), new Point(28, 9),
                    new Point(24, 13), new Point(26, 15), new Point(23, 18),
                    new Point(21, 16), new Point(11, 26)
                };
                graphics.FillPolygon(Brushes.Black, pipette);
                graphics.DrawPolygon(outline, pipette);
                graphics.DrawPolygon(highlight, pipette);
            }
            var info = new IconInfo { HotspotX = 4, HotspotY = 27 };
            try {
                info.Color = image.GetHbitmap(Color.Transparent);
                info.Mask = mask.GetHbitmap();
                return CreateIconIndirect(ref info);
            } finally {
                if (info.Color != IntPtr.Zero) DeleteObject(info.Color);
                if (info.Mask != IntPtr.Zero) DeleteObject(info.Mask);
            }
        }
    }

    static void UsePipetteCursor(ref bool changed) {
        uint[] cursorIds = { 32512, 32513, 32514, 32515, 32516, 32642, 32643, 32644,
            32645, 32646, 32648, 32649, 32650, 32651 };
        foreach (uint id in cursorIds) {
            var cursor = CreatePipetteCursor();
            if (cursor == IntPtr.Zero) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            if (!SetSystemCursor(cursor, id)) {
                DestroyCursor(cursor);
                continue;
            }
            changed = true;
        }
    }

    sealed class HexBadge : Form {
        const TextFormatFlags TextStyle = TextFormatFlags.NoPadding | TextFormatFlags.SingleLine | TextFormatFlags.VerticalCenter;
        string text = "#000000";
        Font badgeFont;
        IntPtr monitor;
        float scale = 1;
        int textWidth;
        Color swatch = Color.Black;
        public HexBadge() {
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = true;
            BackColor = Color.FromArgb(27, 28, 32);
            AutoScaleMode = AutoScaleMode.None;
        }
        protected override void WndProc(ref Message message) {
            if (message.Msg == 0x84) { message.Result = new IntPtr(-1); return; }
            base.WndProc(ref message);
        }
        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams {
            get {
                var cp = base.CreateParams;
                cp.ExStyle |= 0x08000000 | 0x00000020 | 0x00000080; // No activation, click-through, tool window.
                return cp;
            }
        }
        public void UpdateAt(Point point, uint pixel) {
            var area = Screen.FromPoint(point).Bounds;
            string hex = FormatHex(pixel);
            if (text != hex) {
                text = hex;
                swatch = Color.FromArgb((int)(pixel & 255), (int)((pixel >> 8) & 255), (int)((pixel >> 16) & 255));
                Invalidate();
            }
            IntPtr next = MonitorFromPoint(point, 2);
            if (badgeFont == null || monitor != next) {
                monitor = next;
                uint dpiX, dpiY;
                scale = GetDpiForMonitor(monitor, 0, out dpiX, out dpiY) == 0 ? dpiX / 96F : 1F;
                if (badgeFont != null) badgeFont.Dispose();
                badgeFont = new Font("Consolas", 16F * scale, FontStyle.Bold, GraphicsUnit.Pixel);
                textWidth = TextRenderer.MeasureText("#FFFFFF", badgeFont, Size.Empty, TextStyle).Width + Px(4);
            }
            var size = new Size(Px(32) + textWidth + Px(10), Px(32));
            int x = point.X + Px(20) + size.Width <= area.Right ? point.X + Px(20) : point.X - size.Width - Px(15);
            int y = point.Y + Px(20) + size.Height <= area.Bottom ? point.Y + Px(20) : point.Y - size.Height - Px(15);
            x = Math.Max(area.Left, Math.Min(x, area.Right - size.Width));
            y = Math.Max(area.Top, Math.Min(y, area.Bottom - size.Height));
            var target = new Rectangle(x,y,size.Width,size.Height);
            if (Bounds != target) {
                Bounds = target;
                Invalidate();
            }
            if (!Visible) Show();
        }
        protected override void OnPaint(PaintEventArgs e) {
            base.OnPaint(e);
            var sample = new Rectangle(Px(9), Px(8), Px(16), Px(16));
            using (var fill = new SolidBrush(swatch)) e.Graphics.FillRectangle(fill, sample);
            e.Graphics.DrawRectangle(Pens.Gray, sample);
            if (badgeFont != null) TextRenderer.DrawText(e.Graphics, text, badgeFont,
                new Rectangle(Px(32), 0, textWidth, ClientSize.Height), Color.White, TextStyle);
        }
        int Px(int value) { return (int)Math.Round(value * scale); }
        protected override void Dispose(bool disposing) {
            if (disposing && badgeFont != null) badgeFont.Dispose();
            base.Dispose(disposing);
        }
    }

    static uint PixelAt(Point point) {
        IntPtr dc = GetDC(IntPtr.Zero);
        if (dc == IntPtr.Zero) return 0xFFFFFFFF;
        try { return GetPixel(dc, point.X, point.Y); }
        finally { ReleaseDC(IntPtr.Zero, dc); }
    }

    static string FormatHex(uint pixel) {
        return String.Format("#{0:X2}{1:X2}{2:X2}", pixel & 255, (pixel >> 8) & 255, (pixel >> 16) & 255);
    }

    public static string Pick(int ownerPid) {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); SetThreadDpiAwarenessContext(new IntPtr(-4)); }
        catch (EntryPointNotFoundException) { }
        string color = null;
        using (var owner = Process.GetProcessById(ownerPid))
        using (var keepAlive = new Timer { Interval = 100 })
        using (var live = new Timer { Interval = 33 })
        using (var badge = new HexBadge()) {
            bool finishing = false;
            Point previewPoint = Point.Empty;
            uint previewPixel = 0xFFFFFFFF;
            Func<Point, uint> readPixel = point => {
                if (badge.Visible && badge.Bounds.Contains(point)) {
                    badge.Hide();
                    DwmFlush();
                }
                return PixelAt(point);
            };
            Action cancel = () => {
                live.Stop();
                badge.Hide();
                Application.ExitThread();
            };
            keepAlive.Tick += (sender, args) => {
                if (owner.HasExited || (GetAsyncKeyState(27) & 0x8000) != 0) cancel();
            };
            live.Tick += (sender, args) => {
                Point cursor;
                if (!GetPhysicalCursorPos(out cursor)) return;
                uint value = readPixel(cursor);
                if (value == 0xFFFFFFFF) return;
                badge.UpdateAt(cursor, value);
                previewPoint = cursor;
                previewPixel = value;
            };
            // Consume picker clicks without putting a dimming surface over the sampled desktop.
            var handle = badge.Handle;
            MouseHook hook = (code, message, data) => {
                int kind = message.ToInt32();
                if (code < 0 || kind < 0x201 || kind > 0x205 || kind == 0x203)
                    return CallNextHookEx(IntPtr.Zero, code, message, data);
                if (!finishing && (kind == 0x202 || kind == 0x205)) {
                    finishing = true;
                    live.Stop();
                    var point = new Point(Marshal.ReadInt32(data), Marshal.ReadInt32(data, 4));
                    badge.BeginInvoke((Action)delegate {
                        if (kind == 0x202) {
                            uint value = point == previewPoint && previewPixel != 0xFFFFFFFF
                                ? previewPixel : readPixel(point);
                            if (value != 0xFFFFFFFF) color = FormatHex(value);
                        }
                        cancel();
                    });
                }
                return new IntPtr(1);
            };
            IntPtr registration = SetWindowsHookEx(14, hook, GetModuleHandle(null), 0);
            if (registration == IntPtr.Zero) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            bool cursorsChanged = false;
            try {
                UsePipetteCursor(ref cursorsChanged);
                keepAlive.Start();
                live.Start();
                Application.Run();
            } finally {
                if (cursorsChanged) SystemParametersInfo(0x0057, 0, IntPtr.Zero, 0); // SPI_SETCURSORS
                UnhookWindowsHookEx(registration);
                GC.KeepAlive(hook);
            }
        }
        return color;
    }
}
'@
$color = [PaneDuoColorPicker]::Pick($OwnerPid)
if ($null -eq $color) { 'null' } else { ConvertTo-Json -InputObject $color -Compress }
