param([ValidateSet('image','video','scroll','ocr','test')][string]$Action)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Threading;

public class PaneCapture : Form {
    [DllImport("user32.dll")] static extern void keybd_event(byte key,byte scan,uint flags,UIntPtr extra);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    public static void Snip(bool video) {
        byte key=(byte)(video?82:83);
        foreach(byte k in new byte[]{91,16,key}) keybd_event(k,0,0,UIntPtr.Zero);
        foreach(byte k in new byte[]{key,16,91}) keybd_event(k,0,2,UIntPtr.Zero);
    }
    Point origin;
    Rectangle box;
    PaneCapture(){
        FormBorderStyle=FormBorderStyle.None;StartPosition=FormStartPosition.Manual;
        Bounds=SystemInformation.VirtualScreen;TopMost=true;ShowInTaskbar=false;
        BackColor=Color.Black;Opacity=.32;Cursor=Cursors.Cross;DoubleBuffered=true;
        Shown+=(s,e)=>{Bounds=SystemInformation.VirtualScreen;Activate();};
        KeyDown+=(s,e)=>{if(e.KeyCode==Keys.Escape)Close();};
        MouseDown+=(s,e)=>{if(e.Button!=MouseButtons.Left){Close();return;}origin=e.Location;Capture=true;};
        MouseMove+=(s,e)=>{if(e.Button!=MouseButtons.Left)return;
            box=new Rectangle(Math.Min(e.X,origin.X),Math.Min(e.Y,origin.Y),Math.Abs(e.X-origin.X),Math.Abs(e.Y-origin.Y));Invalidate();};
        Paint+=(s,e)=>{e.Graphics.FillRectangle(Brushes.SkyBlue,box);e.Graphics.DrawRectangle(Pens.White,box);};
        MouseUp+=(s,e)=>{if(box.Width>=12&&box.Height>=12){box.Offset(Left,Top);DialogResult=DialogResult.OK;}Close();};
    }
    static Bitmap Frame(Rectangle r){
        var b=new Bitmap(r.Width,r.Height);
        using(var g=Graphics.FromImage(b))g.CopyFromScreen(r.Location,Point.Empty,r.Size);
        return b;
    }
    // Match the overlap on multiple scan lines, ignoring the scrollbar.
    public static int Shift(Bitmap a,Bitmap b){
        int h=a.Height,w=a.Width,best=Int32.MaxValue,shift=-1;
        for(int d=0;d<h*4/5;d++){
            int errors=0;
            for(int i=1;i<=24 && errors<best;i++){
                int y=(h-d)*i/25;
                for(int j=1;j<=16;j++){
                    int x=w*j/17;
                    if(a.GetPixel(x,y+d)!=b.GetPixel(x,y))errors++;
                }
            }
            if(errors<best){best=errors;shift=d;if(best==0)break;}
        }
        return best<=25?shift:-1;
    }
    public static Bitmap Run(bool scroll){
        SetThreadDpiAwarenessContext(new IntPtr(-4));
        Rectangle r;
        using(var picker=new PaneCapture()){
            if(picker.ShowDialog()!=DialogResult.OK)return null;
            r=picker.box;
        }
        Thread.Sleep(220);
        if((long)r.Width*r.Height>32000000)throw new Exception("Area too large");
        var last=Frame(r);
        if(!scroll)return last;
        var tiles=new List<Bitmap>();
        tiles.Add((Bitmap)last.Clone());
        int height=r.Height;
        var end=DateTime.UtcNow.AddMinutes(2);
        try{
            while(true){
                if(DateTime.UtcNow>=end)return null;
                bool finish=false;
                for(int i=0;i<10;i++){
                    Thread.Sleep(15);
                    if(GetAsyncKeyState(27)<0)return null;
                    if(GetAsyncKeyState(119)<0){finish=true;break;}
                }
                var next=Frame(r);
                int dy=Shift(last,next);
                if(dy>0){
                    if(height+dy>30000 || (long)(height+dy)*r.Width>32000000){next.Dispose();throw new Exception("Capture too long");}
                    tiles.Add(next.Clone(new Rectangle(0,r.Height-dy,r.Width,dy),next.PixelFormat));
                    height+=dy;last.Dispose();last=next;
                }else next.Dispose();
                if(finish)break;
            }
            var result=new Bitmap(r.Width,height);
            using(var g=Graphics.FromImage(result)){
                int y=0;foreach(var tile in tiles){g.DrawImageUnscaled(tile,0,y);y+=tile.Height;}
            }
            return result;
        }finally{last.Dispose();foreach(var tile in tiles)tile.Dispose();}
    }
}
'@
if ($Action -eq 'test') {
    $a=New-Object Drawing.Bitmap(100,200)
    $b=New-Object Drawing.Bitmap(100,200)
    for ($i=0;$i -lt 200;$i++){
        for($j=0;$j -lt 100;$j++){
            $a.SetPixel($j,$i,[Drawing.Color]::FromArgb($i,0,0))
            $b.SetPixel($j,$i,[Drawing.Color]::FromArgb(($i+39),0,0))
        }
    }
    if([PaneCapture]::Shift($a,$b) -ne 39 -or [PaneCapture]::Shift($a,$a) -ne 0){throw 'Alignment failed'}
    $a.Dispose();$b.Dispose()
    'alignment ok'
}
if($Action -in 'image','video'){[PaneCapture]::Snip($Action -eq 'video');return}
if($Action -ne 'test'){
    $bitmap=[PaneCapture]::Run($Action -eq 'scroll')
    if(!$bitmap){return}
    if($Action -eq 'scroll'){
        try{[Windows.Forms.Clipboard]::SetImage($bitmap);'copied'}finally{$bitmap.Dispose()}
        return
    }
}else{$bitmap=New-Object Drawing.Bitmap(320,80)}
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.SoftwareBitmap,Windows.Foundation,ContentType=WindowsRuntime]
$async=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {$_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'} | Select-Object -First 1
function Wait-CaptureResult($op,[type]$class){
    $task=$async.MakeGenericMethod($class).Invoke($null,@($op))
    $task.GetAwaiter().GetResult()
}
$engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
$stream=New-Object IO.MemoryStream
$bitmap.Save($stream,[Drawing.Imaging.ImageFormat]::Png)
$bitmap.Dispose()
$stream.Position=0
$random=[System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($stream)
$decoder=Wait-CaptureResult ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($random)) ([Windows.Graphics.Imaging.BitmapDecoder])
$soft=Wait-CaptureResult ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$result=Wait-CaptureResult ($engine.RecognizeAsync($soft)) ([Windows.Media.Ocr.OcrResult])
if($Action -eq 'test'){'ocr ok';return}
$text=($result.Lines | ForEach-Object {$_.Text}) -join [Environment]::NewLine
if($text){[Windows.Forms.Clipboard]::SetText($text);'copied'}else{'empty'}
