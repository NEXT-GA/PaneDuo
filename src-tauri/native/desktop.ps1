param([string]$Mode,[string]$DataRoot,[string]$Exe)
$ErrorActionPreference='Stop'
[Console]::InputEncoding=New-Object Text.UTF8Encoding($false)
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$transferWorker=$Mode -eq 'TransferWorker'
if (!$transferWorker) { $request=ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd()) }
$thumbnailCache=@{}
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
function Output($value) { if($transferWorker){$value=@{value=$value}};[Console]::WriteLine((ConvertTo-Json -InputObject $value -Depth 16 -Compress)) }
function SaveJson($path,$value) { $temp=$path+'.tmp'; [IO.File]::WriteAllText($temp,(ConvertTo-Json -InputObject $value -Depth 16 -Compress),(New-Object Text.UTF8Encoding($false))); Move-Item -LiteralPath $temp -Destination $path -Force }
function ImageData($image) { $ms=New-Object IO.MemoryStream; try {$image.Save($ms,[Drawing.Imaging.ImageFormat]::Png); return 'data:image/png;base64,'+[Convert]::ToBase64String($ms.ToArray())} finally {$ms.Dispose()} }
function OpenPath($file) {
 if (!$file -or $file -match '[\x00-\x1f]') {throw 'Invalid path'}
 if ($file -match '(?i)[\\/]WindowsApps[\\/]') {
  . (Join-Path $PSScriptRoot 'packaged-app.ps1')
  $file = Resolve-PackagedAppTarget $file
 }
 if ($file -like 'shell:AppsFolder\*') {Start-Process explorer.exe -ArgumentList $file -WindowStyle Hidden | Out-Null}
 else {Start-Process -FilePath $file | Out-Null}
}
if ($Mode -eq 'Appearance') { $dark=$false;try{$dark=(Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize').AppsUseLightTheme -eq 0}catch{};Output @{dark=$dark;language=[Globalization.CultureInfo]::CurrentUICulture.Name};return }
if ($Mode -eq 'Open') {OpenPath ([string]$request.path);Output '';return}
if ($Mode -eq 'IllustratorPalette') {Output (& (Join-Path $PSScriptRoot 'illustrator-palette.ps1') $request);return}
if ($Mode -eq 'Startup') {
 $key='HKCU:\Software\Microsoft\Windows\CurrentVersion\Run';$name='PaneDuoTauri'
 if ($null -ne $request.enabled) {if($request.enabled){New-ItemProperty $key -Name $name -Value ('"'+$Exe+'" --startup') -PropertyType String -Force | Out-Null}else{Remove-ItemProperty $key -Name $name -ErrorAction SilentlyContinue}}
 Output ([bool](Get-ItemProperty $key -Name $name -ErrorAction SilentlyContinue));return
}
if ($Mode -eq 'Shortcut') {
 if ($request.id -notmatch '^[a-zA-Z0-9_-]{1,160}$') {throw 'Invalid workspace id'}
 $name=([string]$request.name -replace '[<>:"/\\|?*\x00-\x1f]','_').TrimEnd('.',' ')
 $target=Join-Path ([Environment]::GetFolderPath('Desktop')) ('PaneDuo - '+$name+'.lnk')
 $link=(New-Object -ComObject WScript.Shell).CreateShortcut($target);$link.TargetPath=$Exe;$link.Arguments='--workspace='+$request.id;$link.Save();Output $null;return
}
if ($Mode -eq 'Applications') {
 $result=@{};$roots=@((Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),(Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs'))
 foreach($root in $roots){Get-ChildItem -LiteralPath $root -Recurse -File -ErrorAction SilentlyContinue | Where-Object {$_.Extension -in '.lnk','.exe' -and $_.BaseName -notmatch '^(uninstall|remove|卸载)'} | ForEach-Object {$result[$_.BaseName]=@{name=$_.BaseName;path=$_.FullName}}}
 Get-StartApps | Where-Object {$_.AppID -match '^[a-z0-9.-]+_[a-z0-9]+![a-z0-9.-]+$'} | ForEach-Object {$result[$_.Name]=@{name=$_.Name;path='shell:AppsFolder\'+$_.AppID}}
 Output @($result.Values | Sort-Object {$_.name});return
}
if ($Mode -eq 'Icon') {
 $file=[string]$request.path
 if ($file -like 'shell:AppsFolder\*') {$family,$appId=$file.Substring(17).Split('!');$pkg=Get-AppxPackage | Where-Object PackageFamilyName -eq $family | Select-Object -First 1;if($pkg){$manifest=Get-AppxPackageManifest -Package $pkg;$entry=$manifest.Package.Applications.Application | Where-Object Id -eq $appId | Select-Object -First 1;$file=Join-Path $pkg.InstallLocation $entry.Executable}}
 if ($file -like '*.lnk') {$file=(New-Object -ComObject WScript.Shell).CreateShortcut($file).TargetPath}
 try{$icon=[Drawing.Icon]::ExtractAssociatedIcon($file);$bitmap=$icon.ToBitmap();try{Output (ImageData $bitmap)}finally{$bitmap.Dispose();$icon.Dispose()}}catch{Output ''};return
}
if ($Mode -eq 'Backdrop') {
 $b=$request;$bmp=New-Object Drawing.Bitmap([int]$b.width,[int]$b.height);$g=[Drawing.Graphics]::FromImage($bmp)
 try{$g.CopyFromScreen([int]$b.x,[int]$b.y,0,0,$bmp.Size);Output (ImageData $bmp)}finally{$g.Dispose();$bmp.Dispose()};return
}
function Invoke-Transfer($Mode,$request) {
if ($Mode -like 'Clipboard*') {
 . (Join-Path $PSScriptRoot 'clipboard-history.ps1')
 Invoke-ClipboardHistory $Mode $request
 return
}
$folder=Join-Path $DataRoot 'Transfers';[IO.Directory]::CreateDirectory($folder)|Out-Null;$catalog=Join-Path $folder 'index.json'
$items=@();if(Test-Path -LiteralPath $catalog){$stored=ConvertFrom-Json -InputObject (Get-Content -LiteralPath $catalog -Raw -Encoding UTF8);$items=@($stored | Where-Object { $_ -and $_.id })}
function Asset($item) {if($item.kind -eq 'file'){return [string]$item.value};if($item.kind -eq 'image' -and $item.id -match '^[a-f0-9-]{36}$'){return Join-Path $folder ($item.id+'.png')};throw 'No file for this item'}
function IsTransferImage($entry) {
 return $entry.kind -eq 'image' -or ($entry.kind -eq 'file' -and $entry.value -match '\.(png|jpe?g|gif|bmp|tiff?)$')
}
if ($Mode -eq 'TransferList'){Output $items;return}
if ($Mode -eq 'TransferClear') {
 if ($items.Count) {
  SaveJson $catalog @()
  foreach ($entry in $items) {
   if ($entry.kind -eq 'image' -and $entry.id -match '^[a-f0-9-]{36}$') {
    Remove-Item -LiteralPath (Asset $entry) -ErrorAction SilentlyContinue
   }
  }
 }
 Output @();return
}
if ($Mode -eq 'TransferPaste') {
 if([Windows.Forms.Clipboard]::ContainsFileDropList()){$request=@{paths=@([Windows.Forms.Clipboard]::GetFileDropList())}}
 elseif([Windows.Forms.Clipboard]::ContainsImage()){$image=[Windows.Forms.Clipboard]::GetImage();try{$data=ImageData $image;$request=@{imageBase64=$data.Substring(22)}}finally{$image.Dispose()}}
 elseif([Windows.Forms.Clipboard]::ContainsText()){$request=@{text=[Windows.Forms.Clipboard]::GetText()}}
 else{throw 'Clipboard has no files, images or text'}
 $Mode='TransferAdd'
}
if ($Mode -eq 'TransferAdd') {
 $added=@();$now=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
 $known=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase);foreach($entry in $items){if($entry.kind -eq 'file'){[void]$known.Add([string]$entry.value)}}
 foreach($path in @($request.paths) | Select-Object -First 128){if(!$path -or ![IO.Path]::IsPathRooted($path) -or !(Test-Path -LiteralPath $path) -or !$known.Add($path)){continue};$added+=@{id=[Guid]::NewGuid().ToString();kind='file';title=[IO.Path]::GetFileName($path);value=$path;addedAt=$now}}
 if($request.text -and !$added.Count){$text=[string]$request.text;if($text.Length -gt 250000){$text=$text.Substring(0,250000)};if(!@($items|Where-Object {$_.kind -eq 'text' -and $_.value -eq $text}).Count){$title=($text.Trim() -split '\r?\n')[0];if($title.Length -gt 100){$title=$title.Substring(0,100)};$added+=@{id=[Guid]::NewGuid().ToString();kind='text';title=$title;value=$text;addedAt=$now}}}
 if($request.imageBase64){$bytes=[Convert]::FromBase64String($request.imageBase64);if($bytes.Length -gt 24MB){throw 'Image exceeds 24 MB'};$stream=New-Object IO.MemoryStream(,$bytes);$image=[Drawing.Image]::FromStream($stream);$id=[Guid]::NewGuid().ToString();try{$image.Save((Join-Path $folder ($id+'.png')),[Drawing.Imaging.ImageFormat]::Png)}finally{$image.Dispose();$stream.Dispose()};$added+=@{id=$id;kind='image';title='图片 '+(Get-Date -Format HH:mm:ss);value='';addedAt=$now}}
 $next=@($added)+@($items);if($added.Count){SaveJson $catalog $next};Output $next;return
}
if($Mode -eq 'TransferExportImages'){
 $destination=[string]$request.directory
 if(![IO.Path]::IsPathRooted($destination) -or !(Test-Path -LiteralPath $destination -PathType Container)){throw 'INVALID_EXPORT_DIRECTORY'}
 $exported=0; $failed=0; $unnamed=0
 foreach($entry in $items){
  if(!(IsTransferImage $entry)){continue}
  $temporary=Join-Path $destination ('.paneduo-export-'+[guid]::NewGuid().ToString('N')+'.tmp')
  try {
   $source=Asset $entry
   $extension=[IO.Path]::GetExtension($source)
   $stem=[IO.Path]::GetFileNameWithoutExtension($source)
   if($entry.kind -eq 'image'){
    $unnamed++
    $date=[DateTimeOffset]::FromUnixTimeMilliseconds([long]$entry.addedAt).LocalDateTime.ToString('yyyyMMdd_HHmmss')
    $stem='PaneDuo_{0}_{1:00}' -f $date,$unnamed
   }
   [IO.File]::Copy($source,$temporary,$false)
   for($suffix=0; ; $suffix++){
    $name=if($suffix){$stem+'_'+$suffix+$extension}else{$stem+$extension}
    $target=Join-Path $destination $name
    try { [IO.File]::Move($temporary,$target); break }
    catch [IO.IOException] { if(!(Test-Path -LiteralPath $target)){throw} }
   }
   $exported++
  } catch { $failed++ }
  finally { Remove-Item -LiteralPath $temporary -ErrorAction SilentlyContinue }
 }
 Output @{exported=$exported;failed=$failed};return
}
if($Mode -eq 'TransferPhotoshop'){
 $ids=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
 foreach($id in @($request.ids)){[void]$ids.Add([string]$id)}
 $references=@(foreach($entry in $items){if($ids.Contains([string]$entry.id) -and $entry.kind -in @('image','file')){
   $path=Asset $entry
   if($path -match '\.(png|jpe?g|gif|bmp|tiff?)$'){
    $name=if($entry.kind -eq 'file'){[IO.Path]::GetFileNameWithoutExtension($path)}else{[string]$entry.title}
    @{path=$path;name=$name}
   }
 }})
 if(!$references.Count){throw 'NO_REFERENCE_IMAGES'}
 if($references.Count -gt 64){throw 'TOO_MANY_REFERENCE_IMAGES'}
 $output=& (Join-Path $PSScriptRoot 'photoshop-reference.ps1') -Paths @($references | ForEach-Object {$_.path}) -Names @($references | ForEach-Object {$_.name}) -LayerName ([string]$request.layerName)
 Output $output;return
}
$item=$items | Where-Object id -eq $request.id | Select-Object -First 1
if(!$item -and $Mode -eq 'TransferRemove'){Output $items;return}
if(!$item){throw 'Transfer item no longer exists'}
if($Mode -eq 'TransferPinSource'){
 if(!(IsTransferImage $item)){throw 'NOT_A_TRANSFER_IMAGE'}
 $file=Asset $item
 if((Get-Item -LiteralPath $file).Length -gt 32MB){throw 'TRANSFER_PIN_TOO_LARGE'}
 $image=[Drawing.Image]::FromFile($file)
 try {
  if([long]$image.Width*$image.Height -gt 48MB -or [Math]::Max($image.Width,$image.Height) -gt 16384){throw 'TRANSFER_PIN_TOO_LARGE'}
  $payload=@{path=$file;name=[string]$item.title;width=$image.Width;height=$image.Height}
  if($file -match '\.tiff?$'){
   $bitmap=[Drawing.Bitmap]::new($image)
   try { $payload.data=ImageData $bitmap } finally { $bitmap.Dispose() }
  }
  Output $payload;return
 } finally { $image.Dispose() }
}
if($Mode -eq 'TransferRemove'){$next=@($items | Where-Object id -ne $request.id);SaveJson $catalog $next;if($item.kind -eq 'image'){Remove-Item -LiteralPath (Asset $item) -ErrorAction SilentlyContinue};Output $next;return}
if($Mode -eq 'TransferCopy'){
 if($item.kind -eq 'text'){[Windows.Forms.Clipboard]::SetText($item.value)}elseif($item.kind -eq 'image'){$image=[Drawing.Image]::FromFile((Asset $item));try{[Windows.Forms.Clipboard]::SetImage($image)}finally{$image.Dispose()}}else{$files=New-Object Collections.Specialized.StringCollection;[void]$files.Add((Asset $item));[Windows.Forms.Clipboard]::SetFileDropList($files)};Output $null;return
}
if($Mode -eq 'TransferOpen'){if($item.kind -eq 'text'){[Windows.Forms.Clipboard]::SetText($item.value)}else{OpenPath (Asset $item)};Output '';return}
if($Mode -eq 'TransferReveal'){Output (Asset $item);return}
if($Mode -eq 'TransferPreview'){
 $file=Asset $item;if($file -notmatch '\.(png|jpg|jpeg|gif|bmp)$'){Output '';return}
 $stamp=Get-Item -LiteralPath $file -ErrorAction SilentlyContinue
 if(!$stamp){Output '';return}
 $key=$file+'|'+$stamp.Length+'|'+$stamp.LastWriteTimeUtc.Ticks
 if($thumbnailCache.ContainsKey($key)){Output $thumbnailCache[$key];return}
 $image=[Drawing.Image]::FromFile($file);try{$ratio=[Math]::Min(180.0/$image.Width,120.0/$image.Height);$thumb=$image.GetThumbnailImage([Math]::Max(1,[int]($image.Width*$ratio)),[Math]::Max(1,[int]($image.Height*$ratio)),$null,[IntPtr]::Zero);try{$preview=ImageData $thumb;if($thumbnailCache.Count -ge 96){$thumbnailCache.Clear()};$thumbnailCache[$key]=$preview;Output $preview}finally{$thumb.Dispose()}}finally{$image.Dispose()};return
}
throw 'Unknown desktop operation'
}
if (!$transferWorker) { Invoke-Transfer $Mode $request;return }
[Console]::WriteLine('ready')
while ($null -ne ($line=[Console]::ReadLine())) {
 try {$packet=ConvertFrom-Json -InputObject $line;Invoke-Transfer $packet.method $packet.input}
 catch {[Console]::WriteLine((ConvertTo-Json -InputObject @{error=$_.Exception.Message} -Compress))}
}
