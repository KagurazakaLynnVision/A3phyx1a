$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
function Send-Result($data) { [Console]::WriteLine(($data | ConvertTo-Json -Depth 5 -Compress)) }
try {
  Add-Type -AssemblyName System.Drawing,System.Runtime.WindowsRuntime
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SummaryWindow {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left,top,right,bottom; }
  [StructLayout(LayoutKind.Sequential)] struct Message { public IntPtr hwnd; public uint msg; public UIntPtr wp; public IntPtr lp; public uint time; public int x,y; public uint extra; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref Rect point);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr h,int id,uint flags,uint key);
  [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr h,int id);
  [DllImport("user32.dll")] static extern bool PeekMessage(out Message m,IntPtr h,uint a,uint b,uint remove);
  public static bool Pressed() { Message m; return PeekMessage(out m, IntPtr.Zero, 786, 786, 1); }
}
'@
  [void][SummaryWindow]::SetProcessDPIAware()
  $null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
  $null = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
  $null = [Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if (!$engine) { throw 'Windows OCR language pack unavailable' }
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1
  function Wait-WinRT($op,$type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null,@($op))
    $task.GetAwaiter().GetResult()
  }
  function Read-Summary($bmp,$stream) {
    $soft = $random = $null
    try {
      $bmp.Save($stream,[Drawing.Imaging.ImageFormat]::Jpeg)
      $stream.Position = 0
      $random = [IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($stream)
      $decoder = Wait-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($random)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $soft = Wait-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $result = Wait-WinRT ($engine.RecognizeAsync($soft)) ([Windows.Media.Ocr.OcrResult])
      $text = $result.Text -replace '\s',''
      $summary = $text -match 'MATCHSUMMARY|CHAMPIONS|冠军|冠軍|对局总结|比赛总结|比赛摘要|小队排名|小隊排名|对局摘要|SQUADPLACED' -and $text -match 'DAMAGE|SURVIVAL|ASSISTS|伤害|生存|助攻|傷害'
      $pack = (!$summary) -and ($text -match '打开下一个组合包|开启下一个组合包|打開下一個組合包|OPENNEXTPACK|EQUIPALL|全部装备|全部裝備|传家宝碎片|傳家寶碎片|HEIRLOOMSHARDS')
      $deadMatch = if (!$pack) { [regex]::Match($text, '你已被淘汰|小队已被淘汰|队伍已被淘汰|你已被擊殺|小隊已被淘汰|击杀回放|擊殺回放|SQUADELIMINATED|ELIMINATED|KILLRECAP|观战中|SPECTATING') } else { $null }
      $dead = [bool]($deadMatch -and $deadMatch.Success)
      $deadKeyword = if ($dead) { [string]$deadMatch.Value } else { '' }
      $boxes = @()
      if ($summary -or $manual) {
        # WinRT collections can surface as a single pipeline object in Windows PowerShell.
        $boxes = @(foreach ($line in $result.Lines) {
          foreach ($word in $line.Words) {
            $rect = $word.BoundingRect
            @{text=[string]$line.Text; x=([double]$rect.X / $bmp.Width); y=([double]$rect.Y / $bmp.Height)}
            break
          }
        })
      }
      return @{summary=$summary;pack=$pack;dead=$dead;deadKeyword=$deadKeyword;boxes=$boxes;lines=@(foreach ($line in $result.Lines) { [string]$line.Text })}
    } finally {
      if ($soft) { $soft.Dispose() }
      if ($random) { $random.Dispose() }
    }
  }
  if ($env:APEX_SUMMARY_TEST -eq '1') {
    if (![SummaryWindow]::RegisterHotKey([IntPtr]::Zero,1,16384,120)) { throw 'F9 unavailable' }
    if (![SummaryWindow]::UnregisterHotKey([IntPtr]::Zero,1)) { throw 'F9 release failed' }
    $bmp = [Drawing.Bitmap]::new(1200,450)
    $graphics = [Drawing.Graphics]::FromImage($bmp)
    $font = [Drawing.Font]::new('Arial',34)
    $stream = [IO.MemoryStream]::new()
    try {
      $graphics.Clear([Drawing.Color]::White)
      $graphics.DrawString("MATCH SUMMARY`nSQUAD PLACED #2`nDAMAGE DEALT`nID: 01234567890123456789",$font,[Drawing.Brushes]::Black,35,35)
      $ocr = Read-Summary $bmp $stream
      if (!$ocr.summary -or $ocr.boxes.Count -lt 2) { throw 'Synthetic summary not detected' }
      foreach ($box in $ocr.boxes) {
        if (!$box.text -or $box.x -le 0 -or $box.x -ge 1 -or $box.y -le 0 -or $box.y -ge 1) {
          throw 'Invalid normalized OCR coordinates'
        }
      }
      Write-Output 'SUMMARY_TEST_OK'
      return
    } finally {
      $font.Dispose()
      $graphics.Dispose()
      $bmp.Dispose()
      $stream.Dispose()
    }
  }
  $parent = Get-Process -Id ([int]$env:APEX_PARENT)
  $deathOnly = ($env:APEX_DEATH_ONLY -eq '1')
  $hotkey = $false
  if (!$deathOnly) {
    $hotkey = [SummaryWindow]::RegisterHotKey([IntPtr]::Zero,1,16384,120)
    if (!$hotkey -and $env:APEX_AUTO -eq '0') { throw 'F9 is already in use' }
  }
  Send-Result @{ready=$true;hotkey=$hotkey;deathOnly=$deathOnly}
  $next = [datetime]::MinValue
  $last = [datetime]::MinValue
  $lastPack = [datetime]::MinValue
  $lastPackSig = ''
  $lastDead = [datetime]::MinValue
  $lastDeadSig = ''
  while (!$parent.HasExited) {
    Start-Sleep -Milliseconds 100
    $manual = if ($deathOnly) { $false } else { [SummaryWindow]::Pressed() }
    if (!$manual -and ($env:APEX_AUTO -ne '1' -or [datetime]::UtcNow -lt $next)) { continue }
    $next = [datetime]::UtcNow.AddSeconds(2)
    $window = [SummaryWindow]::GetForegroundWindow()
    [uint32]$owner = 0
    [void][SummaryWindow]::GetWindowThreadProcessId($window,[ref]$owner)
    if ((Get-Process -Id $owner -ErrorAction SilentlyContinue).ProcessName -notin @('r5apex','r5apex_dx12')) {
      if ($manual) { Send-Result @{error='F9: Apex must be in foreground'} }
      continue
    }
    $r = New-Object SummaryWindow+Rect
    if (![SummaryWindow]::GetClientRect($window,[ref]$r) -or ![SummaryWindow]::ClientToScreen($window,[ref]$r)) { continue }
    if ($r.right -lt 640 -or $r.bottom -lt 360) { continue }
    $bmp = [Drawing.Bitmap]::new($r.right,$r.bottom)
    $graphics = [Drawing.Graphics]::FromImage($bmp)
    $stream = [IO.MemoryStream]::new()
    try {
      if ([SummaryWindow]::GetForegroundWindow() -ne $window) { continue }
      $graphics.CopyFromScreen($r.left,$r.top,0,0,$bmp.Size)
      if ([SummaryWindow]::GetForegroundWindow() -ne $window) { continue }
      $ocr = Read-Summary $bmp $stream
      $summary = $ocr.summary
      $pack = $ocr.pack
      $dead = $ocr.dead
      if (!$pack) { $lastPackSig = '' }
      if (!$dead) { $lastDeadSig = '' }
      if (!$manual -and !$summary -and !$pack -and !$dead) { continue }
      $now = [datetime]::UtcNow
      if ($dead -and !$summary -and !$pack -and !$manual) {
        $deadSig = $ocr.deadKeyword + '|' + (($ocr.lines | Select-Object -First 4) -join '|')
        if ((($now - $lastDead).TotalSeconds -lt 12) -or ($deadSig -eq $lastDeadSig)) { continue }
        $lastDead = $now
        $lastDeadSig = $deadSig
        Send-Result @{lines=$ocr.lines;boxes=@();retry=@();manual=$false;summary=$false;pack=$false;dead=$true;keyword=$ocr.deadKeyword}
        continue
      }
      if ($deathOnly -and $summary -and !$manual) {
        if (($now - $last).TotalSeconds -lt 30) { continue }
        $last = $now
        Send-Result @{lines=$ocr.lines;boxes=@();retry=@();manual=$false;summary=$true;pack=$false;dead=$true;keyword='对局总结页'}
        continue
      }
      if ($pack -and !$summary -and !$deathOnly) {
        $packSig = ($ocr.lines -join '|')
        $packRepeat = (($now - $lastPack).TotalSeconds -lt 4) -or ($packSig -eq $lastPackSig)
        if (!$manual -and $packRepeat) { continue }
        $lastPack = $now
        $lastPackSig = $packSig
        Send-Result @{lines=$ocr.lines;boxes=@();retry=@();image=[Convert]::ToBase64String($stream.ToArray());manual=$manual;summary=$false;pack=$true}
        continue
      }
      if ($deathOnly) { continue }
      $repeat = ($now-$last).TotalSeconds -lt 45
      if ($summary) { $last = $now }
      if (!$manual -and $repeat) { continue }
      # A second pass uses the same frame, never the desktop after the game loses focus.
      $retry = @()
      if ($summary -and $bmp.Width -ne 1280) {
        $small = $tempStream = $null
        try {
          $small = [Drawing.Bitmap]::new($bmp,1280,[int](1280*$bmp.Height/$bmp.Width))
          $tempStream = [IO.MemoryStream]::new()
          $retry = (Read-Summary $small $tempStream).boxes
        } catch { $retry = @() }
        finally {
          if ($small) { $small.Dispose() }
          if ($tempStream) { $tempStream.Dispose() }
        }
      }
      Send-Result @{lines=$ocr.lines;boxes=$ocr.boxes;retry=$retry;image=[Convert]::ToBase64String($stream.ToArray());manual=$manual;summary=$summary;dead=$dead;keyword=$ocr.deadKeyword}
    } finally {
      $stream.Dispose()
      $graphics.Dispose()
      $bmp.Dispose()
    }
  }
} catch {
  if ($env:APEX_SUMMARY_TEST -eq '1') {
    Write-Output ("::error::Summary test at line {0}: {1}" -f $_.InvocationInfo.ScriptLineNumber,$_.Exception.Message)
  }
  Send-Result @{error=$_.Exception.Message}
  exit 1
}
