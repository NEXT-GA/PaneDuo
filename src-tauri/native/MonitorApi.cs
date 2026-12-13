using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class MonitorApi {
 public delegate bool EnumProc(IntPtr m, IntPtr h, IntPtr r, IntPtr d);
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct Physical { public IntPtr handle; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string description; }
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct Info { public int size; public int left,top,right,bottom, workLeft,workTop,workRight,workBottom; public uint flags; [MarshalAs(UnmanagedType.ByValTStr,SizeConst=32)] public string device; }
 [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr h,IntPtr r,EnumProc cb,IntPtr d);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr m,ref Info i);
 [DllImport("dxva2.dll")] static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr m,out uint n);
 [DllImport("dxva2.dll")] static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr m,uint n,[Out] Physical[] p);
 [DllImport("dxva2.dll")] public static extern bool DestroyPhysicalMonitor(IntPtr h);
 [DllImport("dxva2.dll")] static extern bool GetVCPFeatureAndVCPFeatureReply(IntPtr h,byte c,out uint t,out uint v,out uint max);
 [DllImport("dxva2.dll")] public static extern bool SetVCPFeature(IntPtr h,byte c,uint v);
 [DllImport("dxva2.dll")] static extern bool GetCapabilitiesStringLength(IntPtr h,out uint len);
 [DllImport("dxva2.dll",CharSet=CharSet.Ansi)] static extern bool CapabilitiesRequestAndCapabilitiesReply(IntPtr h,StringBuilder s,uint len);
 public class Display { public IntPtr Handle; public string Name; public string Device; public int Width,Height; public string Caps; }
 public static List<Display> Enumerate(){return Enumerate(true);} public static List<Display> Enumerate(bool readCapabilities){ var list=new List<Display>(); EnumDisplayMonitors(IntPtr.Zero,IntPtr.Zero,delegate(IntPtr m,IntPtr h,IntPtr r,IntPtr d){ uint n; var i=new Info(); i.size=Marshal.SizeOf(typeof(Info)); GetMonitorInfo(m,ref i); if(GetNumberOfPhysicalMonitorsFromHMONITOR(m,out n) && n>0 && n<16){var p=new Physical[n]; if(GetPhysicalMonitorsFromHMONITOR(m,n,p)) foreach(var x in p){uint len; string caps=""; if(readCapabilities && GetCapabilitiesStringLength(x.handle,out len) && len>0 && len<65536){var b=new StringBuilder((int)len); if(CapabilitiesRequestAndCapabilitiesReply(x.handle,b,len)) caps=b.ToString();} list.Add(new Display{Handle=x.handle,Name=x.description,Device=i.device,Width=i.right-i.left,Height=i.bottom-i.top,Caps=caps});}} return true;},IntPtr.Zero); return list; }
 public static string Read(IntPtr h, byte c){uint t,v,max; return GetVCPFeatureAndVCPFeatureReply(h,c,out t,out v,out max)?v+"/"+max:"unsupported";}
 public static string Capabilities(IntPtr handle) {
  uint length;
  if (!GetCapabilitiesStringLength(handle, out length) || length == 0 || length >= 65536) return "";
  var buffer = new StringBuilder((int)length);
  return CapabilitiesRequestAndCapabilitiesReply(handle, buffer, length) ? buffer.ToString() : "";
 }
}
