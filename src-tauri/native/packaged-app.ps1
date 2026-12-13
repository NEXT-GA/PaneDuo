function Resolve-PackagedAppTarget([string]$path, [switch]$Executable) {
  # WindowsApps directories include the installed version and architecture.
  # Resolve the registered package by name and publisher, then match the
  # executable inside that package to its declared application ID.
  $normalized = $path.Replace('/', '\')
  $packagePath = '^[a-z]:\\(?:[^\\]+\\)*WindowsApps\\(?<name>[a-z0-9.-]+)_[0-9]+(?:\.[0-9]+){3}_(?:x64|x86|arm64|arm|neutral)_[a-z0-9.~-]*_(?<publisher>[a-z0-9]+)\\(?<exe>.+\.exe)$'
  if ($normalized -notmatch $packagePath) { return $path }

  $name = $Matches.name
  $family = $name + '_' + $Matches.publisher
  $relativeExe = $Matches.exe
  if ($relativeExe -match '(^|\\)\.{1,2}(\\|$)|:') { throw 'Invalid packaged app executable path.' }

  $package = Get-AppxPackage -Name $name | Where-Object PackageFamilyName -eq $family |
    Sort-Object Version -Descending | Select-Object -First 1
  if (!$package -or !$package.InstallLocation) {
    if (Test-Path -LiteralPath $path -PathType Leaf) { return $path }
    throw "Windows app package is not installed for this user ($family)."
  }

  $currentPath = Join-Path $package.InstallLocation $relativeExe
  if (!$Executable) {
    $manifest = Get-AppxPackageManifest -Package $package
    $entries = @($manifest.Package.Applications.Application | Where-Object {
      $_.Id -and $_.Executable -and ([string]$_.Executable).Replace('/', '\') -eq $relativeExe
    })
    if ($entries.Count -eq 1) { return 'shell:AppsFolder\' + $family + '!' + $entries[0].Id }
  }

  # Preserve explicit command-line/elevation settings and packaged desktop
  # helpers that have no separate Start entry, using their current executable.
  if (Test-Path -LiteralPath $currentPath -PathType Leaf) { return $currentPath }
  throw "The installed Windows app package no longer contains $relativeExe."
}
