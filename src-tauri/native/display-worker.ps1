param([ValidateSet('monitors','night')][string]$Channel)
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

if ($Channel -eq 'night') { Add-Type -Path (Join-Path $PSScriptRoot 'NightLight.cs') }
else {
  Add-Type -Path (Join-Path $PSScriptRoot 'MonitorApi.cs')
  Add-Type -Path (Join-Path $PSScriptRoot 'WindowsDisplay.cs')
}

$script:handles = @()
$script:entries = @()
function Clear-Monitors {
  foreach ($monitor in $script:handles) { [void][MonitorApi]::DestroyPhysicalMonitor($monitor.Handle) }
  $script:handles = @()
  $script:entries = @()
}

function Update-Monitors {
  Clear-Monitors
  $script:handles = [MonitorApi]::Enumerate($false)
  $targets = @()
  try { $targets = [WindowsDisplay]::Targets() } catch {}
  $occurrences = @{}
  foreach ($monitor in $script:handles) {
    $key = $monitor.Device + '|' + $monitor.Name
    $index = [int]$occurrences[$key]
    $occurrences[$key] = $index + 1
    $matching = @($targets | Where-Object { $_.Device -eq $monitor.Device })
    $target = if ($matching.Count -eq 1) { $matching[0] }
    $hz = $null
    try { $hz = [WindowsDisplay]::Current($monitor.Device).Hz } catch {}
    $status = @{
      id = $key + '|' + $index
      name = if ($target -and $target.Name) { $target.Name } else { $monitor.Name }
      width = $monitor.Width; height = $monitor.Height; hz = $hz
      hdr = if ($target -and $target.HdrSupported -and $target.HdrError -eq 0) { [bool]$target.HdrOn } else { $null }
    }
    $caps = @{}
    foreach ($field in $codes.Keys) {
      $read = [MonitorApi]::Read($monitor.Handle, $codes[$field])
      $status[$field] = $null
      if ($read -match '^(\d+)/(\d+)$' -and [int]$Matches[2] -gt 0) {
        $caps[$field] = [int]$Matches[2]
        $actual = [int]$Matches[1]
        $status[$field] = if ($field -eq 'temperature') { $actual } else { [int][Math]::Round(100.0 * $actual / $caps[$field]) }
      }
    }
    $script:entries += @{ status = $status; caps = $caps; monitor = $monitor; target = $target }
  }
}

$codes = @{ brightness=0x10; contrast=0x12; temperature=0x14; red=0x16; green=0x18; blue=0x1A }
function Set-Monitors($request) {
  if (!$script:entries.Count) { Update-Monitors }
  $results = @()
  foreach ($entry in $script:entries) {
    if ($request.id -ne '*' -and $entry.status.id -cne $request.id) { continue }
    $status = $entry.status
    $handle = $entry.monitor.Handle
    $field = [string]$request.field
    $failed = $false
    if ($field -eq 'hdr') {
      $target = $entry.target
      $failed = $null -eq $status.hdr -or [WindowsDisplay]::SetHdr($target, [bool]$request.enabled) -ne 0
      if (!$failed) {
        [WindowsDisplay]::ReadHdr($target)
        $failed = $target.HdrError -ne 0 -or $target.HdrOn -ne [bool]$request.enabled
        if ($target.HdrError -eq 0) { $status.hdr = [bool]$target.HdrOn }
      }
    } elseif ($entry.caps.ContainsKey($field)) {
      $max = $entry.caps[$field]
      $value = if ($field -eq 'temperature') { [uint32]$request.preset } else {
        [uint32][Math]::Round([double]$request.percent * $max / 100)
      }
      if ($field -in @('red','green','blue') -and $null -ne $status.temperature -and $status.temperature -ne 11) {
        $failed = ![MonitorApi]::SetVCPFeature($handle, 0x14, 11)
        if (!$failed) { $status.temperature = 11; Start-Sleep -Milliseconds 150 }
      }
      if (!$failed) { $failed = ![MonitorApi]::SetVCPFeature($handle, $codes[$field], $value) }
      if (!$failed) {
        $status[$field] = if ($field -eq 'temperature') { $value } else { [int][Math]::Round(100.0 * $value / $max) }
      }
    } elseif ($request.id -ne '*') { $failed = $true }
    $result = $status.Clone()
    $result.failed = $failed
    $results += $result
  }
  if (!$results.Count) { throw 'Display no longer connected' }
  return ,$results
}

$script:preview = $null
function Set-SolarBrightness($request) {
  if ($script:preview) { return ,@() }
  # A display can wake or renegotiate its connection without changing its ID.
  # Reopen the physical handles instead of reusing cached DDC capabilities.
  Update-Monitors
  $results = @()
  foreach ($target in $request.targets) {
    $entry = $script:entries | Where-Object { $_.status.id -ceq $target.id } | Select-Object -First 1
    if (!$entry -or !$entry.caps.ContainsKey('brightness')) { continue }
    if ($entry.target -and $entry.target.HdrSupported) {
      [WindowsDisplay]::ReadHdr($entry.target)
      if ($entry.target.HdrError -ne 0 -or $entry.target.HdrOn) { continue }
    }
    $actual = [MonitorApi]::Read($entry.monitor.Handle, 0x10)
    if ($actual -notmatch '^(\d+)/(\d+)$' -or [int]$Matches[2] -lt 1) { continue }
    $raw = [int]$Matches[1]
    $max = [int]$Matches[2]
    $want = [Math]::Max(5.0,[Math]::Min(100.0,[double]$target.percent))
    $targetRaw = [int][Math]::Round($want * $max / 100)
    # Preserve the 2% rate limit where possible, while allowing one hardware step on coarse scales.
    $maxStep = [Math]::Max(1,[int][Math]::Floor($max * .02))
    $delta = [Math]::Max(-$maxStep,[Math]::Min($maxStep,$targetRaw - $raw))
    if ($delta -eq 0) {
      $brightness = [int][Math]::Round(100.0 * $raw / $max)
      if ($entry.status.brightness -ne $brightness) {
        $entry.status.brightness = $brightness
        $results += $entry.status.Clone()
      }
      continue
    }
    $next = $raw + $delta
    if ([MonitorApi]::SetVCPFeature($entry.monitor.Handle,0x10,[uint32]$next)) {
      $entry.status.brightness = [int][Math]::Round(100.0 * $next / $max)
      $results += $entry.status.Clone()
    }
  }
  return ,$results
}
function Get-InputSources($entry) {
  if (!$entry.ContainsKey('sources')) {
    $caps = [MonitorApi]::Capabilities($entry.monitor.Handle)
    $sources = @()
    if ($caps -match '(?i)(?:^|[\s(])60\s*\(([^()]*)\)') {
      $sources = @($Matches[1] -split '\s+' | Where-Object { $_ -match '^[0-9a-f]{2}$' } | ForEach-Object { [Convert]::ToInt32($_, 16) } | Select-Object -Unique)
    } elseif ($entry.status.name -match 'Mi Monitor') { $sources = @(15,16,17,18) }
    $entry.sources = $sources
  }
  return ,@($entry.sources)
}

function Get-Advanced($entry) {
  $device = $entry.monitor.Device
  $current = [WindowsDisplay]::Current($device)
  $modes = @([WindowsDisplay]::Modes($device) | Where-Object { $_.Rotation -eq $current.Rotation })
  if (!$modes.Count) { $modes = @([WindowsDisplay]::Modes($device) | Where-Object { ($_.Rotation % 2) -eq ($current.Rotation % 2) }) }
  $input = [MonitorApi]::Read($entry.monitor.Handle, 0x60)
  $source = if ($input -match '^(\d+)/') { [int]$Matches[1] } else { $null }
  return @{
    current = @{ width=$current.Width; height=$current.Height; hz=$current.Hz; rotation=$current.Rotation }
    modes = @($modes | Select-Object Width,Height,Hz -Unique | ForEach-Object { @{width=$_.Width;height=$_.Height;hz=$_.Hz} })
    input = $source
    sources = if ($null -ne $source) { ,(Get-InputSources $entry) } else { ,@() }
  }
}

function Set-Advanced($request) {
  if ($request.action -eq 'finish') {
    if (!$script:preview) { return $false }
    $preview = $script:preview
    if ($request.keep -and [WindowsDisplay]::Commit($preview.device, $preview.next) -eq 0) {
      $script:preview = $null
      return $true
    }
    $code = [WindowsDisplay]::Apply($preview.device, $preview.before, $false)
    if ($code -ne 0) { throw "Unable to restore display mode ($code)" }
    $script:preview = $null
    if ($request.keep) { throw 'Unable to save display mode' }
    return $false
  }
  if (!$script:entries.Count) { Update-Monitors }
  $entry = $script:entries | Where-Object { $_.status.id -ceq $request.id } | Select-Object -First 1
  if (!$entry) { throw 'Display no longer connected' }
  if ($request.action -eq 'read') { return Get-Advanced $entry }
  if ($script:preview) { throw 'Display change already pending' }
  if ($request.action -eq 'input') {
    if ((Get-InputSources $entry) -notcontains [int]$request.source -or
        ![MonitorApi]::SetVCPFeature($entry.monitor.Handle, 0x60, [uint32]$request.source)) { throw 'Unable to select input' }
    return $true
  }
  $device = $entry.monitor.Device
  $current = [WindowsDisplay]::Current($device)
  if ($request.action -eq 'rotation') {
    $next = [WindowsDisplay]::Rotated($current, [int]$request.rotation)
  } else {
    $match = [WindowsDisplay]::Modes($device) | Where-Object {
      $_.Width -eq $request.width -and $_.Height -eq $request.height -and $_.Hz -eq $request.hz -and
      ($_.Rotation % 2) -eq ($current.Rotation % 2)
    } | Sort-Object @{Expression={ [int]($_.Rotation -ne $current.Rotation) }} | Select-Object -First 1
    if (!$match) { throw 'Display mode not supported' }
    $next = $match.Raw.Clone()
    [WindowsDisplay]::Put($next, 76, [WindowsDisplay]::Get($current.Raw, 76))
    [WindowsDisplay]::Put($next, 80, [WindowsDisplay]::Get($current.Raw, 80))
    [WindowsDisplay]::Put($next, 84, $current.Rotation)
    [WindowsDisplay]::Put($next, 72, ([WindowsDisplay]::Get($next, 72) -bor 0x5800A0))
  }
  $test = [WindowsDisplay]::Apply($device, $next, $true)
  if ($test -ne 0) { throw "Display mode not supported ($test)" }
  $script:preview = @{ device=$device; before=$current.Raw; next=$next }
  $code = [WindowsDisplay]::Apply($device, $next, $false)
  if ($code -ne 0) {
    [void][WindowsDisplay]::Apply($device, $current.Raw, $false)
    $script:preview = $null
    throw "Unable to apply display mode ($code)"
  }
  return $true
}

try {
  [Console]::WriteLine('ready')
  while ($null -ne ($line = [Console]::ReadLine())) {
    try {
      $command = ConvertFrom-Json -InputObject $line
      $value = if ($Channel -eq 'night') {
        if ($null -ne $command.enabled) { [NightLight]::Set([bool]$command.enabled) }
        $state = [NightLight]::Read()
        @{ enabled = if ($state.Usable) { $state.On } else { $null } }
      } elseif ($command.positions) {
        if ($script:preview) { throw '请先完成正在进行的显示模式调整' }
        $rows = [int[][]]::new($command.positions.Count)
        for ($i = 0; $i -lt $rows.Length; $i++) {
          $entry = $command.positions[$i]
          $rows[$i] = [int[]]@($entry.current.x, $entry.current.y, $entry.current.width, $entry.current.height, $entry.x, $entry.y)
        }
        [WindowsDisplay]::SyncPositions($rows, $false)
      } elseif ($command.advanced) { Set-Advanced $command.advanced }
      elseif ($command.change) { Set-Monitors $command.change }
      elseif ($command.solar) { Set-SolarBrightness $command.solar }
      else {
        Update-Monitors
        ,@($script:entries | ForEach-Object { $_.status })
      }
      $response = @{ value = $value }
    } catch { $response = @{ error = $_.Exception.Message } }
    [Console]::WriteLine((ConvertTo-Json -InputObject $response -Compress -Depth 5))
  }
} finally {
  if ($script:preview) { [void][WindowsDisplay]::Apply($script:preview.device, $script:preview.before, $false) }
  if ($Channel -eq 'monitors') { Clear-Monitors }
}
