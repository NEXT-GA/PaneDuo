using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

public static class ClipboardHistoryNative
{
    [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] private static extern IntPtr GetClipboardOwner();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern uint RegisterClipboardFormat(string name);
    [DllImport("user32.dll")] private static extern bool IsClipboardFormatAvailable(uint format);
    [DllImport("user32.dll")] private static extern bool OpenClipboard(IntPtr window);
    [DllImport("user32.dll")] private static extern bool CloseClipboard();
    [DllImport("user32.dll")] private static extern IntPtr GetClipboardData(uint format);
    [DllImport("kernel32.dll")] private static extern IntPtr GlobalLock(IntPtr handle);
    [DllImport("kernel32.dll")] private static extern UIntPtr GlobalSize(IntPtr handle);
    [DllImport("kernel32.dll")] private static extern bool GlobalUnlock(IntPtr handle);

    public static string Source()
    {
        var owner = GetClipboardOwner();
        if (owner == IntPtr.Zero) return null;
        uint pid;
        GetWindowThreadProcessId(owner, out pid);
        if (pid == 0) return null;
        try { using (var process = Process.GetProcessById((int)pid)) return process.ProcessName; }
        catch (ArgumentException) { return null; }
    }

    public static bool IsPrivate()
    {
        var exclude = RegisterClipboardFormat("ExcludeClipboardContentFromMonitorProcessing");
        var include = RegisterClipboardFormat("CanIncludeInClipboardHistory");
        if (exclude == 0 || include == 0 || IsClipboardFormatAvailable(exclude)) return true;
        if (!IsClipboardFormatAvailable(include)) return false;
        if (!OpenClipboard(IntPtr.Zero)) return true;
        try
        {
            var handle = GetClipboardData(include);
            if (handle == IntPtr.Zero || GlobalSize(handle).ToUInt64() < sizeof(int)) return true;
            var bytes = GlobalLock(handle);
            if (bytes == IntPtr.Zero) return true;
            try { return Marshal.ReadInt32(bytes) == 0; }
            finally { GlobalUnlock(handle); }
        }
        finally { CloseClipboard(); }
    }

    public static byte[] ReadMarkdown(string name)
    {
        var format = RegisterClipboardFormat(name);
        if (format == 0 || !IsClipboardFormatAvailable(format) || !OpenClipboard(IntPtr.Zero)) return null;
        try
        {
            var handle = GetClipboardData(format);
            if (handle == IntPtr.Zero) return null;
            var size = GlobalSize(handle).ToUInt64();
            if (size == 0 || size > 500000) return null;
            var pointer = GlobalLock(handle);
            if (pointer == IntPtr.Zero) return null;
            try
            {
                var bytes = new byte[(int)size];
                Marshal.Copy(pointer, bytes, 0, bytes.Length);
                return bytes;
            }
            finally { GlobalUnlock(handle); }
        }
        finally { CloseClipboard(); }
    }

    public static string DecodeMarkdown(byte[] bytes)
    {
        try
        {
            var text = new System.Text.UTF8Encoding(false, true).GetString(bytes).TrimStart('\uFEFF');
            int end = text.IndexOf('\0');
            return end < 0 ? text : text.Substring(0, end);
        }
        catch (System.Text.DecoderFallbackException) { return null; }
    }
}
