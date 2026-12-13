param([string[]]$Paths, [string[]]$Names, [string]$LayerName = 'PaneDuo References')
$ErrorActionPreference = 'Stop'
if (-not ('PhotoshopReferenceBoard' -as [type])) {
 Add-Type -Path (Join-Path $PSScriptRoot 'PhotoshopReferenceBoard.cs') -ReferencedAssemblies System.Drawing
}

function Find-PhotoshopExecutable {
 $process = Get-Process -Name Photoshop -ErrorAction SilentlyContinue | Where-Object Path | Select-Object -First 1
 if ($process) { return $process.Path }
 try {
  $class = (Get-Item -LiteralPath 'Registry::HKEY_CLASSES_ROOT\Photoshop.Application\CLSID').GetValue('')
  $server = (Get-Item -LiteralPath "Registry::HKEY_CLASSES_ROOT\CLSID\$class\LocalServer32").GetValue('')
  return ([regex]::Match($server,'^\s*"?(.+?\.exe)(?:"|\s|$)', 'IgnoreCase')).Groups[1].Value
 } catch { return '' }
}

$folder = Join-Path ([IO.Path]::GetTempPath()) ('PaneDuo-Photoshop-' + [guid]::NewGuid().ToString('N'))
$board = Join-Path $folder 'References.psd'
$scriptFile = Join-Path $folder 'Import.jsx'
$resultFile = Join-Path $folder 'Result.txt'
$photoshop = $null
try {
 [void][IO.Directory]::CreateDirectory($folder)
 $size = [PhotoshopReferenceBoard]::Write($board, $Paths, $Names)
 $quotedFile = ConvertTo-Json -InputObject $board -Compress
 $quotedName = ConvertTo-Json -InputObject $LayerName -Compress
 $program = @"
(function () {
 var target = app.documents.length ? app.activeDocument : null;
 var dialogs = app.displayDialogs;
 var sheet = null;
 var group = null;
 app.displayDialogs = DialogModes.NO;
 try {
   sheet = app.open(new File($quotedFile));
   if (!target || target.width.as('px') < $($size[0]) || target.height.as('px') < $($size[1])) {
     // A duplicate has no file association. Photoshop asks where to save it.
     sheet.duplicate($quotedName);
     return 'document';
   }
   app.activeDocument = target;
   group = target.layerSets.add();
   group.name = $quotedName;
   var dx = Math.floor((target.width.as('px') - $($size[0])) / 2);
   var dy = Math.floor((target.height.as('px') - $($size[1])) / 2);
   for (var i = sheet.artLayers.length - 1; i >= 0; i--) {
     app.activeDocument = sheet;
     var original = sheet.artLayers[i];
     var sourceBounds = original.bounds;
     var layer = original.duplicate(group, ElementPlacement.INSIDE);
     app.activeDocument = target;
     var bounds = layer.bounds;
     if (sourceBounds[2].as('px') > sourceBounds[0].as('px') && sourceBounds[3].as('px') > sourceBounds[1].as('px')) {
       layer.translate(UnitValue(sourceBounds[0].as('px') + dx - bounds[0].as('px'), 'px'),
                       UnitValue(sourceBounds[1].as('px') + dy - bounds[1].as('px'), 'px'));
     }
   }
   target.activeLayer = group;
   return 'layers';
 } catch (error) {
   if (group) {
     app.activeDocument = target;
     group.remove();
   }
   throw error;
 } finally {
   try {
     if (sheet) sheet.close(SaveOptions.DONOTSAVECHANGES);
   } finally {
     app.displayDialogs = dialogs;
   }
 }
})()
"@

 try { $photoshop = [Runtime.InteropServices.Marshal]::GetActiveObject('Photoshop.Application') } catch {}
 $canRunScript = $false
 if ($photoshop) {
  try { $canRunScript = [string]$photoshop.DoJavaScript("'PaneDuo'") -eq 'PaneDuo' } catch {}
 }
 if ($canRunScript) {
  $result = [string]$photoshop.DoJavaScript($program)
 } else {
  # Use the JSX launcher when COM automation is unavailable.
  $executable = Find-PhotoshopExecutable
  if (!$executable -or !(Test-Path -LiteralPath $executable -PathType Leaf)) { throw 'PHOTOSHOP_UNAVAILABLE' }
  $quotedResult = ConvertTo-Json -InputObject $resultFile -Compress
  $launcher = @"
(function () {
 var result;
 try { result = $program; }
 catch (error) { result = 'error'; }
 var receipt = new File($quotedResult);
 receipt.encoding = 'UTF-8';
 if (receipt.open('w')) { receipt.write(result); receipt.close(); }
})();
"@
  [IO.File]::WriteAllText($scriptFile, $launcher, [Text.UTF8Encoding]::new($true))
  Start-Process -FilePath $executable -ArgumentList ('-r "' + $scriptFile + '"') | Out-Null
  $deadline = [DateTime]::UtcNow.AddSeconds(75)
  do {
   Start-Sleep -Milliseconds 150
   try { $result = [IO.File]::ReadAllText($resultFile).Trim() } catch { $result = '' }
  } until ($result -or [DateTime]::UtcNow -ge $deadline)
  if (!$result) { throw 'PHOTOSHOP_IMPORT_TIMEOUT' }
 }
 if ($result -notin 'document','layers') { throw 'PHOTOSHOP_IMPORT_FAILED' }
 return @{count=$Paths.Count; openedAsDocument=$result -eq 'document'}
} finally {
 foreach ($file in $board,$scriptFile,$resultFile) { Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue }
 Remove-Item -LiteralPath $folder -ErrorAction SilentlyContinue
 if ($photoshop) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($photoshop) }
}
