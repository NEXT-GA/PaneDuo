param($Request)
$ErrorActionPreference = 'Stop'

$colors = @($Request.colors | ForEach-Object { ([string]$_).ToUpperInvariant() })
if (!$colors.Count -or $colors.Count -gt 96 -or @($colors | Where-Object { $_ -notmatch '^#[0-9A-F]{6}$' }).Count) {
 throw 'ILLUSTRATOR_INVALID_PALETTE'
}
$name = ([string]$Request.name -replace '[\x00-\x1f\x7f]',' ').Trim()
if (!$name) { $name = 'PaneDuo' }
if ($name.Length -gt 100) { $name = $name.Substring(0,100) }
$prefix = [string]$Request.prefix
if ($prefix -cnotmatch '^[a-z][a-z0-9-]{0,39}$') { $prefix = 'palette' }

$illustrator = $null
try {
 try { $illustrator = [Runtime.InteropServices.Marshal]::GetActiveObject('Illustrator.Application') }
 catch {
  try { $illustrator = New-Object -ComObject Illustrator.Application }
  catch { throw 'ILLUSTRATOR_UNAVAILABLE' }
 }
 $json = ConvertTo-Json -InputObject @{name=$name;prefix=$prefix;colors=$colors} -Compress
 # Escape non-ASCII so ExtendScript can safely evaluate Unicode names as string literals.
 $json = [regex]::Replace($json,'[^\x20-\x7e]',{
  param($hit)
  '\u{0:x4}' -f [int][char]$hit.Value[0]
 })
 $script = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'illustrator-palette.jsx'))
 $result = [string]$illustrator.DoJavaScript($script.Trim() + '(' + $json + ');')
 $count, $groupName = $result -split "`t",2
 if ($count -ne [string]$colors.Count -or !$groupName) { throw 'ILLUSTRATOR_IMPORT_FAILED' }
 return @{count=[int]$count;groupName=$groupName}
} finally {
 if ($illustrator) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($illustrator) }
}
