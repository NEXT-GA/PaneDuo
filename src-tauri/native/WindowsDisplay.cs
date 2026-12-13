using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class WindowsDisplay {
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool EnumDisplaySettingsEx(string device,int index,[In,Out] byte[] mode,uint flags);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int ChangeDisplaySettingsEx(string device,[In,Out] byte[] mode,IntPtr hwnd,uint flags,IntPtr param);
 [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags,out uint paths,out uint modes);
 [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags,ref uint paths,[Out] byte[] path,ref uint modes,[Out] byte[] mode,IntPtr topology);
 [DllImport("user32.dll")] static extern int SetDisplayConfig(uint paths,byte[] path,uint modes,byte[] mode,uint flags);
 [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo([In,Out] byte[] info);
 [DllImport("user32.dll")] static extern int DisplayConfigSetDeviceInfo([In] byte[] info);
 public static int Get(byte[] b,int offset){return BitConverter.ToInt32(b,offset);}
 public static void Put(byte[] b,int offset,int v){Array.Copy(BitConverter.GetBytes(v),0,b,offset,4);}
 public static bool SyncPositions(int[][] positions, bool validateOnly) {
  const uint activePaths = 2, useSupplied = 0x20, validate = 0x40, apply = 0x80, save = 0x200;
  for (int attempt = 0; attempt < 3; attempt++) {
   uint pathCount, modeCount;
   int error = GetDisplayConfigBufferSizes(activePaths, out pathCount, out modeCount);
   if (error != 0) throw new Exception("无法读取 Windows 屏幕排列（" + error + "）");
   var paths = new byte[pathCount * 72];
   var modes = new byte[modeCount * 64];
   error = QueryDisplayConfig(activePaths, ref pathCount, paths, ref modeCount, modes, IntPtr.Zero);
   if (error == 122) continue;
   if (error != 0) throw new Exception("无法读取 Windows 屏幕排列（" + error + "）");
   if (pathCount != positions.Length) throw new Exception("显示器连接已变化或正在使用复制模式");
   var updates = new Dictionary<int, int[]>();
   for (int i = 0; i < pathCount; i++) {
    int index = Get(paths, i * 72 + 12);
    if (index < 0 || index >= modeCount) throw new Exception("无法识别 Windows 显示源");
    int mode = index * 64;
    if (Get(modes, mode) != 1 || updates.ContainsKey(mode)) throw new Exception("仅支持 Windows 扩展显示模式");
    int x = Get(modes, mode + 28), y = Get(modes, mode + 32);
    int width = Get(modes, mode + 16), height = Get(modes, mode + 20);
    int rotation = Get(paths, i * 72 + 40);
    // DisplayConfig source mode dimensions are unrotated on some drivers.
    var position = Array.Find(positions, p => p[0] == x && p[1] == y && p[2] == width && p[3] == height);
    if (position == null && (rotation == 2 || rotation == 4))
     position = Array.Find(positions, p => p[0] == x && p[1] == y && p[2] == height && p[3] == width);
    if (position == null) throw new Exception("显示器位置或分辨率已变化，请重试");
    updates.Add(mode, position);
   }
   bool changed = false;
   foreach (var pair in updates) {
    var p = pair.Value;
    if (p[0] != p[4] || p[1] != p[5]) changed = true;
    Put(modes, pair.Key + 28, p[4]);
    Put(modes, pair.Key + 32, p[5]);
   }
   if (!changed && !validateOnly) return false;
   error = SetDisplayConfig(pathCount, paths, modeCount, modes, useSupplied | validate);
   if (error == 0 && !validateOnly) error = SetDisplayConfig(pathCount, paths, modeCount, modes, useSupplied | apply | save);
   if (error != 0) throw new Exception("Windows 无法应用该屏幕排列（" + error + "）");
   return changed;
  }
  throw new Exception("显示器连接正在变化，请重试");
 }
 public class Mode { public byte[] Raw; public int Width {get{return Get(Raw,172);}} public int Height {get{return Get(Raw,176);}} public int Hz {get{return Get(Raw,184);}} public int Rotation {get{return Get(Raw,84);}} public string Resolution {get{return Width+" × "+Height;}} }
 static byte[] Blank(){byte[] b=new byte[220];b[68]=220;return b;}
 public static Mode Current(string device){var b=Blank();if(!EnumDisplaySettingsEx(device,-1,b,0))throw new Exception("无法读取当前显示模式");return new Mode{Raw=b};}
 public static List<Mode> Modes(string device){var list=new List<Mode>();for(int i=0;i<2048;i++){var b=Blank();if(!EnumDisplaySettingsEx(device,i,b,0))break;if(Get(b,168)==32 && Get(b,172)>0 && Get(b,176)>0)list.Add(new Mode{Raw=b});}return list;}
 public static int Apply(string device,byte[] mode,bool test){return ChangeDisplaySettingsEx(device,mode,IntPtr.Zero,test?2u:0u,IntPtr.Zero);}
 public static int Commit(string device,byte[] mode){return ChangeDisplaySettingsEx(device,mode,IntPtr.Zero,1u,IntPtr.Zero);}
 public static byte[] Rotated(Mode current,int rotation){var b=(byte[])current.Raw.Clone();if((current.Rotation%2)!=(rotation%2)){Put(b,172,current.Height);Put(b,176,current.Width);}Put(b,84,rotation);Put(b,72,Get(b,72)|0x80|0x80000|0x100000);return b;}
 public class Target { public string Device,Name,Path; public byte[] Adapter; public int Id; public bool HdrSupported,HdrOn,NewHdr; public int HdrError; }
 static byte[] Header(int type,int size,byte[] adapter,int id){var b=new byte[size];Put(b,0,type);Put(b,4,size);Array.Copy(adapter,0,b,8,8);Put(b,16,id);return b;}
 public static List<Target> Targets(){for(int attempt=0;attempt<3;attempt++){uint pc,mc;int error=GetDisplayConfigBufferSizes(2,out pc,out mc);if(error!=0)throw new Exception("显示拓扑读取失败："+error);var paths=new byte[pc*72];var modes=new byte[mc*64];error=QueryDisplayConfig(2,ref pc,paths,ref mc,modes,IntPtr.Zero);if(error==122)continue;if(error!=0)throw new Exception("显示拓扑读取失败："+error);var result=new List<Target>();for(int i=0;i<pc;i++){int off=i*72;var sourceAdapter=new byte[8];Array.Copy(paths,off,sourceAdapter,0,8);var source=Header(1,84,sourceAdapter,Get(paths,off+8));if(DisplayConfigGetDeviceInfo(source)!=0)continue;var adapter=new byte[8];Array.Copy(paths,off+20,adapter,0,8);var target=new Target{Adapter=adapter,Id=Get(paths,off+28),Device=Encoding.Unicode.GetString(source,20,64).TrimEnd('\0')};var name=Header(2,420,adapter,target.Id);if(DisplayConfigGetDeviceInfo(name)==0){target.Name=Encoding.Unicode.GetString(name,36,128).TrimEnd('\0');target.Path=Encoding.Unicode.GetString(name,164,256).TrimEnd('\0');}ReadHdr(target);result.Add(target);}return result;}throw new Exception("显示器连接正在变化，请重试");}
 public static void ReadHdr(Target t){var b=Header(15,36,t.Adapter,t.Id);int e=DisplayConfigGetDeviceInfo(b);t.NewHdr=e==0;if(e==0){int flags=Get(b,20);t.HdrSupported=(flags&16)!=0 && (flags&8)==0;t.HdrOn=(flags&32)!=0;}else{b=Header(9,32,t.Adapter,t.Id);e=DisplayConfigGetDeviceInfo(b);if(e==0){int flags=Get(b,20);t.HdrSupported=(flags&1)!=0 && (flags&12)==0;t.HdrOn=(flags&2)!=0;}}t.HdrError=e;}
 public static int SetHdr(Target t,bool enabled){var b=Header(t.NewHdr?16:10,24,t.Adapter,t.Id);Put(b,20,enabled?1:0);return DisplayConfigSetDeviceInfo(b);}
}
