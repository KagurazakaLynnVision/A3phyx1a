# The parent holds stdin open while ducked. EOF (including a parent crash) restores too.
$path = $env:APEX_DUCK_BACKUP
$ratio = [int]$env:APEX_DUCK_PERCENT
$chime = $env:APEX_DUCK_CHIME -eq '1'

function Play-Cue([bool]$down) {
  if (!$chime) { return }
  try {
    $wav = [ApexSession]::Chime($down)
    $player = [System.Media.SoundPlayer]::new($wav)
    $player.PlaySync()
  } catch {
    # The cue is optional, audio recovery is not.
  } finally {
    if ($player) { $player.Dispose() }
    if ($wav) { $wav.Dispose() }
  }
}

function Restore-Sessions($saved, $sessions) {
  $failed = $false
  foreach ($row in $saved) {
    $session = $sessions | Where-Object { $_.Instance -ceq $row.Instance -and $_.Pid -eq $row.Pid } | Select-Object -First 1
    if ($row.Muted) { continue }
    if (!$session) {
      # Disconnected endpoint: keep the journal if the owning game still exists.
      if ([ApexSession]::IsApex($row.Pid)) { $failed = $true }
      continue
    }
    try { $session.Restore([single]$row.Level) } catch { $failed = $true }
  }
  if ($failed) { throw 'Apex restore incomplete' }
  [IO.File]::Delete($path)
}

# A second app instance must not recover an active worker's journal.
$lock = [IO.File]::Open("$path.lock", [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
try {
  if ($ratio -eq 0) {
    if ([IO.File]::Exists($path)) {
      $saved = @([IO.File]::ReadAllText($path) | ConvertFrom-Json)
      if (!$saved.Count) { throw 'Invalid audio backup' }
      Restore-Sessions $saved ([ApexSession]::Find($true))
      Play-Cue $false
    }
    return
  }

  if ($ratio -lt 5 -or $ratio -gt 50) { throw 'Invalid volume percentage' }
  $sessions = [ApexSession]::Find($false)
  if (!$sessions.Count) { [Console]::WriteLine('EMPTY'); return }
  $saved = @($sessions | Select-Object Pid,Instance,Level,Muted)
  $tmp = "$path.$PID.tmp"
  try {
    $bytes = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $saved -Compress))
    $file = [IO.File]::Create($tmp)
    try {
      $file.Write($bytes, 0, $bytes.Length)
      $file.Flush($true)
    } finally { $file.Dispose() }
    # Same directory, no replace. Do not duck if another journal exists.
    [IO.File]::Move($tmp, $path)
  } finally {
    if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) }
  }
  try {
    foreach ($session in $sessions) { $session.Apply([single]($session.Level * $ratio / 100)) }
    [Console]::WriteLine('DUCKED')
    Play-Cue $true
    $answer = [Console]::ReadLine()
    if ($null -ne $answer) { $chime = $answer -eq '1' }
  } finally {
    Restore-Sessions $saved $sessions
    Play-Cue $false
  }
} finally { $lock.Dispose() }
