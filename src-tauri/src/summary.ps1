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
  [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr hdc);
  [DllImport("gdi32.dll")] public static extern int SetStretchBltMode(IntPtr hdc, int mode);
  [DllImport("gdi32.dll")] public static extern bool StretchBlt(IntPtr dest, int dx, int dy, int dw, int dh, IntPtr src, int sx, int sy, int sw, int sh, int rop);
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
  $ocrEngines = @($engine)
  $installedLangs = @($engine.RecognizerLanguage.LanguageTag)
  $primaryTag = $engine.RecognizerLanguage.LanguageTag.ToLowerInvariant()
  $preferredPrefixes = @('ja','ko','ru','en','zh-hans','zh-hant','fr','de','es','pt','it')
  foreach ($lang in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
    if ($ocrEngines.Count -ge 3) { break }
    $tag = $lang.LanguageTag.ToLowerInvariant()
    if ($tag -eq $primaryTag) { continue }
    $wanted = $false
    foreach ($pref in $preferredPrefixes) {
      if ($tag.StartsWith($pref) -and !$primaryTag.StartsWith($pref)) { $wanted = $true; break }
    }
    if (!$wanted) { continue }
    try {
      $alt = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
      if ($alt) {
        $ocrEngines += $alt
        $installedLangs += $lang.LanguageTag
      }
    } catch {}
  }
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1
  function Wait-WinRT($op,$type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null,@($op))
    $task.GetAwaiter().GetResult()
  }
  $summaryPattern = 'MATCHSUMMARY|CHAMPIONS|SQUADPLACED|对局总结|比赛总结|比赛摘要|对局摘要|小队排名|小隊排名|對局總結|比賽總結|冠军|冠軍|マッチサマリー|試合サマリー|チャンピオン|部隊順位|매치요약|챔피언|스쿼드순위|ИТОГИМАТЧА|ЧЕМПИОНЫ|МЕСТООТРЯДА|ЗАНЯТОЕМЕСТО|RÉSUMÉ|RESUMEDUMATCH|MATCHZUSAMMENFASSUNG|RESUMENDELAPARTIDA|RESUMODAPARTIDA|RIEPILOGOPARTITA|CAMPEONES|CAMPEÕES|CAMPIONI'
  $summaryStatPattern = 'DAMAGE|SURVIVAL|ASSISTS|伤害|生存|助攻|傷害|与ダメージ|ダメージ|生存時間|アシスト|가한피해량|피해량|생존시간|생존|어시스트|УРОН|ВЫЖИВАНИЕ|ПОМОЩИ|DÉGÂTS|DEGATS|SCHADEN|DAÑO|DANO|DANNI'
  $packPattern = '打开下一个组合包|开启下一个组合包|打開下一個組合包|再开一个|OPENNEXTPACK|OPENNEXT|EQUIPALL|全部装备|全部裝備|传家宝碎片|傳家寶碎片|HEIRLOOMSHARDS|获得新物品|獲得新物品|NEWITEM|次のパックを開く|すべて装備|スーパーレジェンドシャード|新アイテム|다음팩열기|모두장착|가보파편|새아이템|ОТКРЫТЬСЛЕДУЮЩИЙНАБОР|ЭКИПИРОВАТЬВСЁ|ЭКИПИРОВАТЬВСЕ|ОСКОЛКИРЕЛИКВИИ|НОВЫЙПРЕДМЕТ|OUVRIRUNAUTREPACK|TOUTÉQUIPER|TOUTEQUIPER|NÄCHSTESPAKETÖFFNEN|ALLESAUSRÜSTEN|ABRIRSIGUIENTEPACK|EQUIPARTODO|ABRIRPRÓXIMOPACOTE|EQUIPARTUDO|APRIPROSSIMOPACCHETTO|EQUIPAGGIATUTTO'
  $deadPattern = '你已被淘汰|小队已被淘汰|队伍已被淘汰|你已被擊殺|小隊已被淘汰|擊殺回放|击杀回放|观战中|觀戰中|SQUADELIMINATED|ELIMINATED|KILLRECAP|SPECTATING|部隊排除|部隊全滅|観戦中|観戦|キルレポート|排除されました|분대전멸|분대가전멸|관전중|처치요약|제거되었습니다|ОТРЯДУНИЧТОЖЕН|УНИЧТОЖЕН|НАБЛЮДЕНИЕ|СВОДКАУБИЙСТВ|ВАСУБИЛИ|ESCOUADEÉLIMINÉE|ESCOUADEELIMINEE|ÉLIMINÉ|ELIMINÉ|SQUADELIMINIERT|ELIMINIERT|ESCUADRÓNELIMINADO|ESCUADRONELIMINADO|ELIMINADO|ESQUADRÃOELIMINADO|ESQUADRAOELIMINADO|SQUADRAELIMINATA|ELIMINATI'
  $lobbyPattern = '准备|準備|游玩|遊玩|大厅|大廳|组合包|組合包|商店|传奇|傳奇|配装|配裝|READY|PLAY|LOBBY|STORE|LEGENDS|LOADOUT|PACKS|準備完了|プレイ|ロビー|ストア|レジェンド|ロードアウト|パック|준비|플레이|로비|상점|레전드|로드아웃|팩|ГОТОВ|ИГРАТЬ|ЛОББИ|МАГАЗИН|ЛЕГЕНДЫ|СНАРЯЖЕНИЕ|НАБОРЫ|PRÊT|JOUER|BEREIT|SPIELEN|LISTO|JUGAR'
  function Parse-OcrHit($result, $bmpW, $bmpH, $includeBoxes) {
    $text = $result.Text -replace '\s',''
    $summary = ($text -match $summaryPattern) -and ($text -match $summaryStatPattern)
    $pack = (!$summary) -and ($text -match $packPattern)
    $deadMatch = if (!$pack) { [regex]::Match($text, $deadPattern) } else { $null }
    $dead = [bool]($deadMatch -and $deadMatch.Success)
    $deadKeyword = if ($dead) { [string]$deadMatch.Value } else { '' }
    $boxes = @()
    if ($summary -or $includeBoxes) {
      # WinRT collections can surface as a single pipeline object in Windows PowerShell.
      $boxes = @(foreach ($line in $result.Lines) {
        foreach ($word in $line.Words) {
          $rect = $word.BoundingRect
          @{text=[string]$line.Text; x=([double]$rect.X / $bmpW); y=([double]$rect.Y / $bmpH)}
          break
        }
      })
    }
    return @{summary=$summary;pack=$pack;dead=$dead;deadKeyword=$deadKeyword;boxes=$boxes;lines=@(foreach ($line in $result.Lines) { [string]$line.Text })}
  }
  function Read-Summary($bmp,$stream,$useAllLangs=$false) {
    $soft = $random = $null
    try {
      $stream.SetLength(0)
      $stream.Position = 0
      $bmp.Save($stream,[Drawing.Imaging.ImageFormat]::Jpeg)
      $stream.Position = 0
      $random = [IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($stream)
      $decoder = Wait-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($random)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $soft = Wait-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $first = $null
      $idx = 0
      foreach ($eng in $ocrEngines) {
        if ($idx -gt 0 -and !$useAllLangs) { break }
        $result = Wait-WinRT ($eng.RecognizeAsync($soft)) ([Windows.Media.Ocr.OcrResult])
        $parsed = Parse-OcrHit $result $bmp.Width $bmp.Height ([bool]$manual)
        if ($null -eq $first) { $first = $parsed }
        if ($parsed.summary -or $parsed.pack -or $parsed.dead) {
          if (!$parsed.boxes.Count -and $manual) { $parsed.boxes = $first.boxes }
          return $parsed
        }
        $idx++
      }
      return $first
    } finally {
      if ($soft) { $soft.Dispose() }
      if ($random) { $random.Dispose() }
    }
  }
  function Read-CurrencyStrip($left,$top,$width,$height) {
    $crop = $soft = $random = $cs = $g = $null
    try {
      $cx = [int]($width * 0.60)
      $cy = [int]($height * 0.015)
      $cw = [Math]::Max(120, [int]($width * 0.39))
      $ch = [Math]::Max(40, [int]($height * 0.115))
      if ($cx + $cw -gt $width) { $cw = $width - $cx }
      if ($cy + $ch -gt $height) { $ch = $height - $cy }
      $crop = [Drawing.Bitmap]::new($cw, $ch)
      $g = [Drawing.Graphics]::FromImage($crop)
      $g.CopyFromScreen($left + $cx, $top + $cy, 0, 0, $crop.Size)
      $cs = [IO.MemoryStream]::new()
      $crop.Save($cs, [Drawing.Imaging.ImageFormat]::Png)
      $cs.Position = 0
      $random = [IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($cs)
      $decoder = Wait-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($random)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $soft = Wait-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $result = Wait-WinRT ($engine.RecognizeAsync($soft)) ([Windows.Media.Ocr.OcrResult])
      $tokens = @()
      foreach ($line in $result.Lines) {
        foreach ($word in $line.Words) {
          $txt = ([string]$word.Text).Trim()
          if ($txt -match '^[\d,，\.]+$') {
            $tokens += [PSCustomObject]@{ x = [double]$word.BoundingRect.X; endX = ([double]$word.BoundingRect.X + [double]$word.BoundingRect.Width); t = $txt }
          }
        }
      }
      # Merge comma-split numbers like "2," + "465" -> "2465" using horizontal gap
      $merged = @()
      foreach ($tk in ($tokens | Sort-Object x)) {
        if ($merged.Count -gt 0) {
          $last = $merged[$merged.Count - 1]
          $gap = $tk.x - $last.endX
          if ($gap -lt ($width * 0.014)) {
            $last.t = $last.t + $tk.t
            $last.endX = [Math]::Max($last.endX, $tk.endX)
            continue
          }
        }
        $merged += [PSCustomObject]@{ x = $tk.x; endX = $tk.endX; t = $tk.t }
      }
      $vals = @()
      foreach ($m in $merged) {
        $clean = $m.t -replace '[,，\.\s]',''
        if ($clean -match '^\d{1,8}$') { $vals += [int64]$clean }
      }
      if ($vals.Count -lt 3 -or $vals.Count -gt 5) { return $null }
      # Ignore unrealistic OCR artifacts for crafting metals / coins if all zeros
      if ($vals[0] -eq 0 -and $vals[1] -eq 0 -and $vals[2] -eq 0) { return $null }
      $exotics = if ($vals.Count -ge 4) { $vals[3] } else { $null }
      return @{ metals = $vals[0]; tokens = $vals[1]; coins = $vals[2]; exotics = $exotics }
    } catch {
      return $null
    } finally {
      if ($soft) { $soft.Dispose() }
      if ($random) { $random.Dispose() }
      if ($cs) { $cs.Dispose() }
      if ($g) { $g.Dispose() }
      if ($crop) { $crop.Dispose() }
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
      $ocr = Read-Summary $bmp $stream $true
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
  Send-Result @{ready=$true;hotkey=$hotkey;deathOnly=$deathOnly;langs=$installedLangs}
  $next = [datetime]::MinValue
  $last = [datetime]::MinValue
  $lastPack = [datetime]::MinValue
  $lastPackSig = ''
  $lastDead = [datetime]::MinValue
  $lastDeadSig = ''
  $lastCurrencyCheck = [datetime]::MinValue
  $lastCurrencySig = ''
  $burstUntil = [datetime]::MinValue
  $burstFlag = Join-Path $env:TEMP ("xsg_burst_" + $env:APEX_PARENT)
  if (Test-Path $burstFlag) { Remove-Item -Force $burstFlag -ErrorAction SilentlyContinue }
  $lastOwnerCheck = [datetime]::MinValue
  $lastOwnerPid = [uint32]0
  $lastOwnerApex = $false
  $guardBmp = $guardGraphics = $guardStream = $null
  $guardW = 0
  $guardH = 0
  $guardPollIndex = 0
  try {
  while (!$parent.HasExited) {
    Start-Sleep -Milliseconds 100
    $manual = if ($deathOnly) { $false } else { [SummaryWindow]::Pressed() }
    $now = [datetime]::UtcNow
    # External trigger (e.g. elimination audio fingerprint) wakes Stage 1 immediately for an 18s burst window.
    if (Test-Path $burstFlag) {
      Remove-Item -Force $burstFlag -ErrorAction SilentlyContinue
      $burstUntil = $now.AddSeconds(18)
      $next = [datetime]::MinValue
    }
    if (!$manual -and ($env:APEX_AUTO -ne '1' -or $now -lt $next)) { continue }
    # Idle guard polls every 3.5s; post-elimination burst window polls every 2.0s to catch Match Summary.
    $inBurst = ($now -lt $burstUntil)
    $next = if ($inBurst) { $now.AddSeconds(2) } else { $now.AddMilliseconds(3500) }
    $window = [SummaryWindow]::GetForegroundWindow()
    [uint32]$owner = 0
    [void][SummaryWindow]::GetWindowThreadProcessId($window,[ref]$owner)
    if ($owner -ne $lastOwnerPid -or ($now - $lastOwnerCheck).TotalSeconds -ge 2) {
      $lastOwnerPid = $owner
      $lastOwnerCheck = $now
      $lastOwnerApex = (Get-Process -Id $owner -ErrorAction SilentlyContinue).ProcessName -in @('r5apex','r5apex_dx12')
    }
    if (!$lastOwnerApex) {
      if ($manual) { Send-Result @{error='F9: Apex must be in foreground'} }
      continue
    }
    $r = New-Object SummaryWindow+Rect
    if (![SummaryWindow]::GetClientRect($window,[ref]$r) -or ![SummaryWindow]::ClientToScreen($window,[ref]$r)) { continue }
    if ($r.right -lt 640 -or $r.bottom -lt 360) { continue }

    # Stage 1 (low-memory guard): StretchBlt straight into a single reused 960px-wide bitmap (~2 MB vs ~15 MB).
    $needFull = $manual
    $guardOcr = $null
    if (!$manual) {
      $tw = [Math]::Min(960, $r.right)
      $th = [Math]::Max(360, [int]($tw * $r.bottom / $r.right))
      if (!$guardBmp -or $guardW -ne $tw -or $guardH -ne $th) {
        if ($guardGraphics) { $guardGraphics.Dispose() }
        if ($guardBmp) { $guardBmp.Dispose() }
        if (!$guardStream) { $guardStream = [IO.MemoryStream]::new() }
        $guardW = $tw; $guardH = $th
        $guardBmp = [Drawing.Bitmap]::new($guardW, $guardH)
        $guardGraphics = [Drawing.Graphics]::FromImage($guardBmp)
      }
      $srcDc = [SummaryWindow]::GetDC([IntPtr]::Zero)
      $dstDc = [IntPtr]::Zero
      try {
        $dstDc = $guardGraphics.GetHdc()
        [void][SummaryWindow]::SetStretchBltMode($dstDc, 3)
        [void][SummaryWindow]::StretchBlt($dstDc, 0, 0, $guardW, $guardH, $srcDc, $r.left, $r.top, $r.right, $r.bottom, 0x00CC0020)
      } finally {
        if ($dstDc -ne [IntPtr]::Zero) { $guardGraphics.ReleaseHdc($dstDc) }
        if ($srcDc -ne [IntPtr]::Zero) { [void][SummaryWindow]::ReleaseDC([IntPtr]::Zero, $srcDc) }
      }
      if ([SummaryWindow]::GetForegroundWindow() -ne $window) { continue }
      $guardPollIndex++
      # Try additional installed OCR language packs on burst polls and every 2nd idle poll (near-zero CPU impact).
      $scanAllLangs = $inBurst -or (($guardPollIndex % 2) -eq 0)
      $guardOcr = Read-Summary $guardBmp $guardStream $scanAllLangs
      $gSummary = $guardOcr.summary
      $gPack = $guardOcr.pack
      $gDead = $guardOcr.dead
      $gLobbyText = ($guardOcr.lines -join '') -replace '\s',''
      $gIsLobby = (!$gSummary -and !$gDead) -and ($gLobbyText -match $lobbyPattern)
      if (($gIsLobby -or $gPack) -and (($now - $lastCurrencyCheck).TotalSeconds -ge 6 -or $gPack)) {
        $lastCurrencyCheck = $now
        $cur = Read-CurrencyStrip $r.left $r.top $r.right $r.bottom
        if ($cur) {
          $curSig = "$($cur.metals)|$($cur.tokens)|$($cur.coins)|$($cur.exotics)"
          if ($curSig -ne $lastCurrencySig -or $gPack) {
            $lastCurrencySig = $curSig
            $src = if ($gPack) { 'pack' } else { 'lobby' }
            Send-Result @{ currency = $true; metals = $cur.metals; tokens = $cur.tokens; coins = $cur.coins; exotics = $cur.exotics; source = $src; manual = $false }
          }
        }
      }
      if (!$gPack) { $lastPackSig = '' }
      if (!$gDead) { $lastDeadSig = '' }
      if ($gDead -and !$gSummary -and !$gPack) {
        # Start targeted post-elimination burst window so Match Summary is captured promptly.
        $burstUntil = $now.AddSeconds(16)
        $deadSig = $guardOcr.deadKeyword + '|' + (($guardOcr.lines | Select-Object -First 4) -join '|')
        if ((($now - $lastDead).TotalSeconds -ge 12) -and ($deadSig -ne $lastDeadSig)) {
          $lastDead = $now
          $lastDeadSig = $deadSig
          Send-Result @{lines=$guardOcr.lines;boxes=@();retry=@();manual=$false;summary=$false;pack=$false;dead=$true;keyword=$guardOcr.deadKeyword}
        }
        continue
      }
      if ($deathOnly -and $gSummary) {
        if (($now - $last).TotalSeconds -ge 30) {
          $last = $now
          Send-Result @{lines=$guardOcr.lines;boxes=@();retry=@();manual=$false;summary=$true;pack=$false;dead=$true;keyword='对局总结页'}
        }
        continue
      }
      if (!$gSummary -and !$gPack) { continue }
      if ($deathOnly) { continue }
      if ($gSummary -and (($now - $last).TotalSeconds -lt 45)) { continue }
      if ($gPack) {
        $gPackSig = ($guardOcr.lines -join '|')
        if ((($now - $lastPack).TotalSeconds -lt 4) -or ($gPackSig -eq $lastPackSig)) { continue }
      }
      $needFull = $true
    }
    if (!$needFull) { continue }

    # Stage 2 (triggered full capture): allocate full-res bitmap ONLY for F9, Match Summary, or Pack Opening.
    $bmp = [Drawing.Bitmap]::new($r.right,$r.bottom)
    $graphics = [Drawing.Graphics]::FromImage($bmp)
    $stream = [IO.MemoryStream]::new()
    try {
      if ([SummaryWindow]::GetForegroundWindow() -ne $window) { continue }
      $graphics.CopyFromScreen($r.left,$r.top,0,0,$bmp.Size)
      if ([SummaryWindow]::GetForegroundWindow() -ne $window) { continue }
      $ocr = Read-Summary $bmp $stream $true
      $summary = $ocr.summary
      $pack = $ocr.pack -or (!$summary -and $gPack)
      $dead = $ocr.dead
      if (!$manual -and !$summary -and !$pack) { continue }
      if ($pack -and !$summary) {
        $packSig = ($ocr.lines -join '|')
        $packRepeat = (($now - $lastPack).TotalSeconds -lt 4) -or ($packSig -eq $lastPackSig)
        if (!$manual -and $packRepeat) { continue }
        $lastPack = $now
        $lastPackSig = $packSig
        Send-Result @{lines=$ocr.lines;boxes=@();retry=@();image=[Convert]::ToBase64String($stream.ToArray());manual=$manual;summary=$false;pack=$true}
        continue
      }
      $repeat = ($now-$last).TotalSeconds -lt 45
      if ($summary) { $last = $now; $burstUntil = [datetime]::MinValue }
      if (!$manual -and $repeat) { continue }
      # A second pass uses the same frame, never the desktop after the game loses focus.
      $retry = @()
      if ($summary -and $bmp.Width -ne 1280) {
        $small = $tempStream = $null
        try {
          $small = [Drawing.Bitmap]::new($bmp,1280,[int](1280*$bmp.Height/$bmp.Width))
          $tempStream = [IO.MemoryStream]::new()
          $retry = (Read-Summary $small $tempStream $true).boxes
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
  } finally {
    if ($guardGraphics) { $guardGraphics.Dispose() }
    if ($guardBmp) { $guardBmp.Dispose() }
    if ($guardStream) { $guardStream.Dispose() }
  }
} catch {
  if ($env:APEX_SUMMARY_TEST -eq '1') {
    Write-Output ("::error::Summary test at line {0}: {1}" -f $_.InvocationInfo.ScriptLineNumber,$_.Exception.Message)
  }
  Send-Result @{error=$_.Exception.Message}
  exit 1
}
