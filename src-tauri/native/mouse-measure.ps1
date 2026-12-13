$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'WindowsDisplay.cs')))
$physical = @{}
Get-CimInstance -Namespace root\wmi -ClassName WmiMonitorBasicDisplayParams -ErrorAction SilentlyContinue |
  Where-Object { $_.Active -and $_.MaxHorizontalImageSize -gt 0 -and $_.MaxVerticalImageSize -gt 0 } |
  ForEach-Object { $physical[($_.InstanceName -replace '_\d+$','')] = $_ }
$result = foreach ($target in [WindowsDisplay]::Targets()) {
  try { $mode = [WindowsDisplay]::Current($target.Device) } catch { continue }
  $monitor = $null
  $elements = ($target.Path -replace '^\\\\\?\\','') -split '#'
  if ($elements.Length -ge 3) { $monitor = $physical[($elements[0..2] -join '\')] }
  $width = [int]$monitor.MaxHorizontalImageSize * 10
  $height = [int]$monitor.MaxVerticalImageSize * 10
  if (($mode.Rotation % 2) -eq 1) { $width,$height = $height,$width }
  @{ id = $target.Device; x = [WindowsDisplay]::Get($mode.Raw,76); y = [WindowsDisplay]::Get($mode.Raw,80); width = $mode.Width; height = $mode.Height; widthMm = $width; heightMm = $height }
}
ConvertTo-Json -InputObject @($result | Where-Object { $_ }) -Compress
