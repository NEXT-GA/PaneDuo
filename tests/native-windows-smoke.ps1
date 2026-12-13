# Exercises only disposable test windows; existing application windows are never moved.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -WarningAction SilentlyContinue -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
public sealed class MuseqTestForm : System.Windows.Forms.Form {
  protected override bool ShowWithoutActivation { get { return true; } }
}
'@
$helper = Join-Path $PSScriptRoot '..\electron\native\windows.ps1'
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$form = New-Object MuseqTestForm
$form.Text = 'MUSEQ native verification ' + [Guid]::NewGuid().ToString()
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point(100, 100)
$form.Size = New-Object System.Drawing.Size(420, 240)
$form.ShowInTaskbar = $false
$second = New-Object MuseqTestForm
$second.Text = $form.Text + ' second'
$second.StartPosition = 'Manual'
$second.Location = New-Object System.Drawing.Point(630, 100)
$second.Size = New-Object System.Drawing.Size(420, 240)
$second.ShowInTaskbar = $false
try {
  $form.Show()
  $second.Show()
  $second.WindowState = 'Minimized'
  [System.Windows.Forms.Application]::DoEvents()
  $captured = & $powershell -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $helper -Mode Capture | ConvertFrom-Json
  $target = @($captured | Where-Object { $_.title -eq $form.Text })
  if ($target.Count -ne 1) { throw 'Test window was not captured exactly once.' }
  $other = @($captured | Where-Object { $_.title -eq $second.Text })
  if ($other.Count -ne 1) { throw 'Second test window was not captured exactly once.' }
  if ($target[0].minimized -ne $false -or $other[0].minimized -ne $true) { throw 'Minimized state was not captured correctly.' }
  $request = @(
    @{ handle = $target[0].handle; bounds = @{ x = 180; y = 180; width = 480; height = 300 }; maximized = $false },
    @{ handle = $other[0].handle; bounds = @{ x = 700; y = 240; width = 430; height = 272 }; maximized = $false }
  )
  $payload = ConvertTo-Json -InputObject $request -Depth 4 -Compress
  # Match Electron's UTF-8 stdin transport, avoiding PowerShell's native pipeline encoding.
  $startInfo = New-Object System.Diagnostics.ProcessStartInfo
  $startInfo.FileName = $powershell
  $startInfo.Arguments = '-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $helper + '" -Mode Restore'
  $startInfo.UseShellExecute = $false
  $startInfo.CreateNoWindow = $true
  $startInfo.WindowStyle = 'Hidden'
  $startInfo.RedirectStandardInput = $true
  $startInfo.RedirectStandardOutput = $true
  $startInfo.RedirectStandardError = $true
  $child = [System.Diagnostics.Process]::Start($startInfo)
  $child.StandardInput.Write($payload)
  $child.StandardInput.Close()
  $rawResult = $child.StandardOutput.ReadToEnd()
  $nativeErrors = $child.StandardError.ReadToEnd()
  $child.WaitForExit()
  if ($child.ExitCode -ne 0) { throw $nativeErrors }
  $child.Dispose()
  $result = $rawResult | ConvertFrom-Json
  if ($result.Count -ne 2 -or -not $result[0].restored -or -not $result[1].restored) { throw 'Native window placement failed.' }
  [System.Windows.Forms.Application]::DoEvents()
  Start-Sleep -Milliseconds 100
  [System.Windows.Forms.Application]::DoEvents()
  $after = & $powershell -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $helper -Mode Capture | ConvertFrom-Json
  $moved = @($after | Where-Object { $_.handle -eq $target[0].handle })[0]
  if ($moved.bounds.x -ne 180 -or $moved.bounds.y -ne 180 -or $moved.bounds.width -ne 480 -or $moved.bounds.height -ne 300) {
    throw ('Unexpected restored bounds: ' + ($moved.bounds | ConvertTo-Json -Compress))
  }
  $movedSecond = @($after | Where-Object { $_.handle -eq $other[0].handle })[0]
  if ($movedSecond.minimized -ne $false) { throw 'A saved window that was later minimized should become visible again.' }
  # Mixed-DPI Windows can round the reported extended frame by one pixel.
  if (-not $movedSecond -or [Math]::Abs($movedSecond.bounds.x - 700) -gt 1 -or [Math]::Abs($movedSecond.bounds.y - 240) -gt 1 -or [Math]::Abs($movedSecond.bounds.width - 430) -gt 1 -or [Math]::Abs($movedSecond.bounds.height - 272) -gt 1) {
    throw ('Unexpected second restored bounds: ' + ($movedSecond.bounds | ConvertTo-Json -Compress))
  }
  Write-Output 'PASS: Both disposable windows restored to their respective physical bounds in one batch.'
} finally {
  $second.Close()
  $second.Dispose()
  $form.Close()
  $form.Dispose()
}
