function FormatClipboardImageSize($width,$height) {
 '{0} {1} {2}' -f $width,([char]0x00D7),$height
}

function Invoke-ClipboardHistory($Mode,$request) {
 $markdownFormats = @('text/markdown','text/x-markdown','Markdown','Web Custom Format text/markdown')
 if (!('ClipboardHistoryNative' -as [type])) { Add-Type -Path (Join-Path $PSScriptRoot 'ClipboardHistoryNative.cs') }
 $root = Join-Path $DataRoot 'ClipboardHistory'
 $catalog = Join-Path $root 'index.json'
 $items = @()
 if (Test-Path -LiteralPath $catalog) {
  $stored = ConvertFrom-Json -InputObject (Get-Content -LiteralPath $catalog -Raw -Encoding UTF8)
  $items = @($stored | Where-Object { $_.id -match '^[a-f0-9-]{36}$' })
 }
 function ImagePath($entry) { Join-Path $root ($entry.id + '.png') }
 function Rows {
  $query = [string]$request.query
  @($items | ForEach-Object {
   $title = [string]$_.title
   if ($_.kind -eq 'image' -and $title -match '^\s*(\d+)\D+(\d+)\s*$') {
    $title = FormatClipboardImageSize $Matches[1] $Matches[2]
   }
   if (!$query -or $title.IndexOf($query,[StringComparison]::OrdinalIgnoreCase) -ge 0 -or
       ([string]$_.app).IndexOf($query,[StringComparison]::OrdinalIgnoreCase) -ge 0) {
    if ($title.Length -gt 1200) { $title = $title.Substring(0,1200) }
    @{id=$_.id; kind=$_.kind; title=$title; copiedAt=$_.copiedAt; pinned=[bool]$_.pinned; app=$_.app}
   }
  })
 }
 function Persist($next,$old) {
  [void][IO.Directory]::CreateDirectory($root)
  SaveJson $catalog @($next)
  $kept = [Collections.Generic.HashSet[string]]::new()
  foreach ($entry in $next) { [void]$kept.Add($entry.id) }
  foreach ($entry in $old) {
   if ($entry.kind -eq 'image' -and !$kept.Contains($entry.id)) {
    Remove-Item -LiteralPath (ImagePath $entry) -ErrorAction SilentlyContinue
   }
  }
 }
 function LimitHistory($history) {
  $limit = [Math]::Max(20,[Math]::Min(500,[int]$request.limit))
  $unpinned = 0
  $history | Where-Object { if ($_.pinned) { $true } else { (++$unpinned) -le $limit } }
 }
 if ($Mode -eq 'ClipboardList') { Output @(Rows); return }
 if ($Mode -in @('ClipboardStageImages','ClipboardStage')) {
  if ($Mode -eq 'ClipboardStage') {
   $single = $items | Where-Object id -eq $request.id | Select-Object -First 1
   if (!$single) { throw 'Clipboard entry missing' }
   if ($single.kind -ne 'image') { Output @{text=$single.text}; return }
  }
  $folder = Join-Path $DataRoot 'Transfers'
  $transferCatalog = Join-Path $folder 'index.json'
  $transfers = @()
  if (Test-Path -LiteralPath $transferCatalog) {
   $storedTransfers = ConvertFrom-Json (Get-Content -LiteralPath $transferCatalog -Raw -Encoding UTF8)
   $transfers = @($storedTransfers | Where-Object { $_.id })
  }
  $known = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  foreach ($entry in $transfers) { [void]$known.Add($entry.id) }
  $added = @()
  $copied = [Collections.Generic.List[string]]::new()
  $failed = 0
  $skipped = 0
  try {
   foreach ($entry in $items) {
    if ($entry.kind -ne 'image') { continue }
    if ($single -and $entry.id -ne $single.id) { continue }
    if (!$known.Add($entry.id)) { $skipped++; continue }
    [void][IO.Directory]::CreateDirectory($folder)
    $destination = Join-Path $folder ($entry.id + '.png')
    try {
     [IO.File]::Copy((ImagePath $entry), $destination, $true)
     $copied.Add($destination)
     $title = '{0}{1} {2}' -f ([char]0x56FE),([char]0x7247),$entry.title
     $added += @{id=$entry.id;kind='image';title=$title;value='';addedAt=$entry.copiedAt}
    } catch { $failed++ }
   }
   if ($added.Count) { SaveJson $transferCatalog (@($added) + @($transfers)) }
  } catch {
   foreach ($path in $copied) { Remove-Item -LiteralPath $path -ErrorAction SilentlyContinue }
   throw
  }
  if ($single -and $failed) { throw 'Unable to send clipboard image' }
  Output @{added=$added.Count;skipped=$skipped;failed=$failed}; return
 }
 if ($Mode -eq 'ClipboardClear') { if ($items.Count) { Persist @() $items }; Output @(); return }
 if ($Mode -eq 'ClipboardTrim') {
  $next = @(LimitHistory $items)
  if ($next.Count -ne $items.Count) { Persist $next $items }
  Output $true; return
 }
 if ($Mode -eq 'ClipboardCapture') {
  $sequence = [ClipboardHistoryNative]::GetClipboardSequenceNumber()
  if ($sequence -ne [uint32]$request.sequence -or [ClipboardHistoryNative]::IsPrivate()) { Output $null; return }
  $owner = [ClipboardHistoryNative]::Source()
  if (!$owner -or $owner -in @('1password','keepass','keepassxc','bitwarden','lastpass','dashlane','enpass','credentialuibroker') -or
      $owner -in @($request.ignoredApps) -or $owner -like 'paneduo-tauri*') { Output $null; return }
  $data = [Windows.Forms.Clipboard]::GetDataObject()
  if (!$data) { Output $null; return }
  $id = [guid]::NewGuid().ToString()
  $entry = @{id=$id; pinned=$false; app=$owner; copiedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()}
  $imageTemp = $null
  try {
  $plainText = if ($data.GetDataPresent([Windows.Forms.DataFormats]::UnicodeText)) {
   [string]$data.GetData([Windows.Forms.DataFormats]::UnicodeText)
  }
  $markdown = @()
  $markdownText = $null
  foreach ($name in $markdownFormats) {
   $bytes = [ClipboardHistoryNative]::ReadMarkdown($name)
   if (!$bytes) { continue }
   $decoded = [ClipboardHistoryNative]::DecodeMarkdown($bytes)
   if ([string]::IsNullOrWhiteSpace($decoded)) { continue }
   $markdown += @{format=$name; data=[Convert]::ToBase64String($bytes)}
   if (!$markdownText) { $markdownText = $decoded }
  }
  if ($plainText -or $markdownText) {
   $entry.text = if ($markdownText) { $markdownText } else { $plainText }
   if ($markdown.Count) { $entry.markdown = $markdown }
   if ([string]::IsNullOrWhiteSpace($entry.text) -or $entry.text.Length -gt 250000) { Output $null; return }
   $address = $null
   $entry.kind = if ([Uri]::TryCreate($entry.text.Trim(),[UriKind]::Absolute,[ref]$address) -and
      $address.Scheme -in @('http','https') -and $address.Host -and $entry.text.Trim() -notmatch '\s') { 'link' } else { 'text' }
   $entry.title = $entry.text
   $formats = @{html=[Windows.Forms.DataFormats]::Html;rtf=[Windows.Forms.DataFormats]::Rtf}
   foreach ($format in $formats.Keys) {
    if ($data.GetDataPresent($formats[$format],$false)) {
     $rich = [string]$data.GetData($formats[$format],$false)
     if ($rich.Length -le 500000) { $entry[$format] = $rich }
    }
   }
   $fingerprintParts = @($entry.text,$entry.html,$entry.rtf)
   if ($markdown.Count) { $fingerprintParts += @($markdown | ForEach-Object { $_.format + ':' + $_.data }) }
   $fingerprint = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $fingerprintParts -Compress))
  } elseif ([Windows.Forms.Clipboard]::ContainsImage()) {
   $image = [Windows.Forms.Clipboard]::GetImage()
   if (!$image) { Output $null; return }
   try {
    if ([long]$image.Width * $image.Height -gt 64000000) { Output $null; return }
    $entry.kind = 'image'; $entry.title = FormatClipboardImageSize $image.Width $image.Height
    [void][IO.Directory]::CreateDirectory($root)
    $imageTemp = Join-Path $root ($id + '.tmp')
    $image.Save($imageTemp,[Drawing.Imaging.ImageFormat]::Png)
   } finally { $image.Dispose() }
  } else { Output $null; return }
  if ($sequence -ne [ClipboardHistoryNative]::GetClipboardSequenceNumber() -or [ClipboardHistoryNative]::IsPrivate()) { Output $null; return }
  $sha = [Security.Cryptography.SHA256]::Create()
  $stream = $null
  try {
   if ($imageTemp) {
    $stream = [IO.File]::OpenRead($imageTemp)
    $hash = $sha.ComputeHash($stream)
   } else { $hash = $sha.ComputeHash($fingerprint) }
   $entry.hash = [Convert]::ToBase64String($hash)
  } finally {
   if ($stream) { $stream.Dispose() }
   $sha.Dispose()
  }
  $prior = $items | Where-Object { $_.kind -eq $entry.kind -and $_.hash -eq $entry.hash } | Select-Object -First 1
  $created = $false
  if ($prior) {
   $entry.id = $prior.id
   $entry.pinned = $prior.pinned
  }
  if ($imageTemp -and !(Test-Path -LiteralPath (ImagePath $entry))) {
   [IO.File]::Move($imageTemp,(ImagePath $entry))
   $created = $true
  }
  $next = @($entry) + @($items | Where-Object { $_.id -ne $entry.id })
  $next = @(LimitHistory $next)
  try { Persist $next $items } catch {
   if ($created) { Remove-Item -LiteralPath (ImagePath $entry) -ErrorAction SilentlyContinue }
   throw
  }
  Output $true; return
  } finally {
   if ($imageTemp) { Remove-Item -LiteralPath $imageTemp -ErrorAction SilentlyContinue }
  }
 }
 $item = $items | Where-Object id -eq $request.id | Select-Object -First 1
 if (!$item) { throw 'Clipboard entry missing' }
 if ($Mode -eq 'ClipboardPin') { $item.pinned = [bool]$request.pinned; Persist $items $items; Output $true; return }
 if ($Mode -eq 'ClipboardRemove') { Persist @($items | Where-Object id -ne $item.id) $items; Output $true; return }
 if ($Mode -eq 'ClipboardReveal') {
  if ($item.kind -ne 'image') { throw 'No file for this clipboard entry' }
  Output (ImagePath $item); return
 }
 if ($Mode -eq 'ClipboardPreview') {
  if ($item.kind -ne 'image') { Output ''; return }
  $image = [Drawing.Image]::FromFile((ImagePath $item))
  try {
   $scale = [Math]::Min(1.0,[Math]::Min(144.0/$image.Width,96.0/$image.Height))
   $thumbnail = $image.GetThumbnailImage([Math]::Max(1,[int]($image.Width*$scale)),[Math]::Max(1,[int]($image.Height*$scale)),$null,[IntPtr]::Zero)
   try { Output (ImageData $thumbnail) } finally { $thumbnail.Dispose() }
  } finally { $image.Dispose() }
  return
 }
 if ($Mode -eq 'ClipboardRestore') {
  # This marker prevents a restored item from being captured again.
  $data = [Windows.Forms.DataObject]::new()
  $marker = [IO.MemoryStream]::new([byte[]]@(1,0,0,0))
  $bitmap = $null
  $markdownStreams = [Collections.Generic.List[IO.MemoryStream]]::new()
  try {
   $data.SetData('ExcludeClipboardContentFromMonitorProcessing',$false,$marker)
   if ($item.kind -eq 'image') {
    $bitmap = [Drawing.Bitmap]::new((ImagePath $item))
    $data.SetImage($bitmap)
   } else {
    $data.SetText([string]$item.text,[Windows.Forms.TextDataFormat]::UnicodeText)
    if (!$request.plain) {
     if ($item.html) { $data.SetText([string]$item.html,[Windows.Forms.TextDataFormat]::Html) }
     if ($item.rtf) { $data.SetText([string]$item.rtf,[Windows.Forms.TextDataFormat]::Rtf) }
     foreach ($payload in $item.markdown) {
      if ($payload.format -notin $markdownFormats -or !$payload.data -or $payload.data.Length -gt 666668) { continue }
      try { $bytes = [Convert]::FromBase64String([string]$payload.data) } catch { continue }
      $stream = [IO.MemoryStream]::new($bytes)
      $markdownStreams.Add($stream)
      $data.SetData([string]$payload.format,$false,$stream)
     }
    }
   }
   [Windows.Forms.Clipboard]::SetDataObject($data,$true,3,40)
  } finally {
   if ($bitmap) { $bitmap.Dispose() }
   foreach ($stream in $markdownStreams) { $stream.Dispose() }
   $marker.Dispose()
  }
  Output ([ClipboardHistoryNative]::GetClipboardSequenceNumber()); return
 }
 throw 'Unknown clipboard operation'
}
