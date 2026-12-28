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
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr h,int id,uint flags,uint key);
  [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr h,int id);
  [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr hdc);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("gdi32.dll")] public static extern int SetStretchBltMode(IntPtr hdc, int mode);
  [DllImport("gdi32.dll")] public static extern bool SetBrushOrgEx(IntPtr hdc, int x, int y, IntPtr prev);
  [DllImport("gdi32.dll")] public static extern bool StretchBlt(IntPtr dest, int dx, int dy, int dw, int dh, IntPtr src, int sx, int sy, int sw, int sh, int rop);
  [DllImport("user32.dll")] static extern bool PeekMessage(out Message m,IntPtr h,uint a,uint b,uint remove);
  public static bool Pressed() { Message m; return PeekMessage(out m, IntPtr.Zero, 786, 786, 1); }
}
'@
  try { [void][SummaryWindow]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch { [void][SummaryWindow]::SetProcessDPIAware() }
  $null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
  $null = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
  $null = [Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if (!$engine) { throw 'Windows OCR language pack unavailable' }
  $ocrEngines = @($engine)
  $installedLangs = @($engine.RecognizerLanguage.LanguageTag)
  $primaryTag = $engine.RecognizerLanguage.LanguageTag.ToLowerInvariant()
  $preferredPrefixes = @('en','zh-hans','zh-hant','ja','ko','ru','fr','de','es','pt','it')
  if ($env:APEX_DUCK -eq '1') { $preferredPrefixes = @('en','zh-hans','zh-hant') }
  foreach ($lang in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
    if ($ocrEngines.Count -ge 4) { break }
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
  $jpegCodec = [Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
  $jpegParams = [Drawing.Imaging.EncoderParameters]::new(1)
  $jpegParams.Param[0] = [Drawing.Imaging.EncoderParameter]::new([Drawing.Imaging.Encoder]::Quality, [long]92)
  $jpegParamsMid = [Drawing.Imaging.EncoderParameters]::new(1)
  $jpegParamsMid.Param[0] = [Drawing.Imaging.EncoderParameter]::new([Drawing.Imaging.Encoder]::Quality, [long]82)
  $jpegParamsLow = [Drawing.Imaging.EncoderParameters]::new(1)
  $jpegParamsLow.Param[0] = [Drawing.Imaging.EncoderParameter]::new([Drawing.Imaging.Encoder]::Quality, [long]72)
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1
  function Wait-WinRT($op,$type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null,@($op))
    $task.GetAwaiter().GetResult()
  }

  # Multi-signal patterns calibrated against real Apex S20+ English & Chinese screens (including 4:3 stretched).
  $summaryHeadingPattern = 'MATCHSUMMARY|MATCHSUMM4RY|SUMMARV|MATOHSUMMARY|MAICHSUMMARY|对局总结|比赛总结|比赛摘要|对局摘要|小队排名|小隊排名|對局總結|比賽總結|SQUADPLACED|マッチサマリー|試合サマリー|部隊順位|매치요약|스쿼드순위|ИТОГИМАТЧА|МЕСТООТРЯДА|ЗАНЯТОЕМЕСТО|RÉSUMÉ|RESUMEDUMATCH|MATCHZUSAMMENFASSUNG|RESUMENDELAPARTIDA|RESUMODAPARTIDA|RIEPILOGOPARTITA'
  $summaryTabPattern = 'RANKED.*SUMMARY|LIVE.*SUMMARY|TRIOS.*SUMMARY|DUOS.*SUMMARY|PUBS.*SUMMARY|SPECTATE.*SUMMARY'
  $championPattern = 'CHAMPIONS|CHAMPION|冠军|冠軍|チャンピオン|챔피언|ЧЕМПИОНЫ|CAMPEONES|CAMPEÕES|CAMPIONI'
  $hardNonSummaryPattern = 'WAITINGFORPLAYERS|HALLOFCHAMPIONS|EXITTODESKTOP|NOWSELECTING|WAITINGFORTURN|SELECTLEGEND'
  $liveRejectPattern = 'SQUADELIMINAT|小队已被淘汰|队伍已被淘汰|你已被淘汰|部隊全滅|분대전멸|ОТРЯДУНИЧТОЖЕН|NEXTTEAMMATE|SPECTAT|观战中|観戦中|관전중|НАБЛЮДЕНИЕ|REQUEUED'
  $statPatterns = @(
    'DAMAGE|DAMA6E|DAMAGF|DAM4GE|伤害|傷害|与ダメージ|ダメージ|피해량|УРОН|DÉGÂTS|DEGATS|SCHADEN|DAÑO|DANO|DANNI',
    'SURVIVAL|SURV1VAL|SURVIVALTIME|生存|生存時間|생존|ВЫЖИВАНИЕ|SURVIE|ÜBERLEBENSZEIT|SUPERVIVENCIA|SOBREVIVÊNCIA|SOPRAVVIVENZA',
    'KILLS|击杀|擊殺|キル|킬|УБИЙСТВА|ÉLIMINATIONS|ELIMINACIONES|ABATES|UCCISIONI',
    'ASSISTS|A5SISTS|助攻|アシスト|어시스트|ПОМОЩИ|ASSISTANCES|ASISTENCIAS|ASSISTÊNCIAS',
    'KNOCKDOWNS|KNOCKD0WNS|KNOCKS|击倒|擊倒|ノックダウン|기절|НОКДАУНЫ',
    'REVIVES|RESPAWNS|复活|重生|復活',
    '\d{1,2}/\d{1,2}/\d{1,2}'
  )
  $packPattern = '打开下一个组合包|开启下一个组合包|打開下一個組合包|再开一个|OPENNEXTPACK|OPENNEXT|EQUIPALL|全部装备|全部裝備|传家宝碎片|傳家寶碎片|HEIRLOOMSHARDS|获得新物品|獲得新物品|NEWITEM|次のパックを開く|すべて装備|スーパーレジェンドシャード|新アイテム|다음팩열기|모두장착|가보파편|새아이템|ОТКРЫТЬСЛЕДУЮЩИЙНАБОР|ЭКИПИРОВАТЬВСЁ|ЭКИПИРОВАТЬВСЕ|ОСКОЛКИРЕЛИКВИИ|НОВЫЙПРЕДМЕТ|OUVRIRUNAUTREPACK|TOUTÉQUIPER|TOUTEQUIPER|NÄCHSTESPAKETÖFFNEN|ALLESAUSRÜSTEN|ABRIRSIGUIENTEPACK|EQUIPARTODO|ABRIRPRÓXIMOPACOTE|EQUIPARTUDO|APRIPROSSIMOPACCHETTO|EQUIPAGGIATUTTO'
  $deadPattern = '你已被淘汰|小队已被淘汰|队伍已被淘汰|你已被擊殺|小隊已被淘汰|擊殺回放|击杀回放|观战中|觀戰中|SQUADELIMINAT|ELIMINAT|KILLRECAP|SPECTAT|PLACED#?\d{1,2}|部隊排除|部隊全滅|観戦中|観戦|キルレポート|排除されました|분대전멸|분대가전멸|관전중|처치요약|제거되었습니다|ОТРЯДУНИЧТОЖЕН|УНИЧТОЖЕН|НАБЛЮДЕНИЕ|СВОДКАУБИЙСТВ|ВАСУБИЛИ|ESCOUADEÉLIMINÉE|ESCOUADEELIMINEE|ÉLIMINÉ|ELIMINÉ|SQUADELIMINIERT|ELIMINIERT|ESCUADRÓNELIMINADO|ESCUADRONELIMINADO|ELIMINADO|ESQUADRÃOELIMINADO|ESQUADRAOELIMINADO|SQUADRAELIMINATA|ELIMINATI'
  $deathRecapPattern = 'KILLRECAP|DAMAGETAKEN|DAMAGEDONE|击杀回放|擊殺回放|受到伤害|受到傷害|伤害明细|傷害明細|阵亡回放|淘汰详情|キルレポート|처치요약|СВОДКАУБИЙСТВ|SQUADELIMINAT|小队已被淘汰|队伍已被淘汰|你已被淘汰|部隊全滅|분대전멸|ОТРЯДУНИЧТОЖЕН'
  $lobbyPattern = '准备|準備|游玩|遊玩|大厅|大廳|组合包|組合包|商店|传奇|傳奇|配装|配裝|READY|PLAY|LOBBY|STORE|LEGENDS|LOADOUT|PACKS|準備完了|プレイ|ロビー|ストア|レジェンド|ロードアウト|パック|준비|플레이|로비|상점|레전드|로드아웃|팩|ГОТОВ|ИГРАТЬ|ЛОББИ|МАГАЗИН|ЛЕГЕНДЫ|СНАРЯЖЕНИЕ|НАБОРЫ|PRÊT|JOUER|BEREIT|SPIELEN|LISTO|JUGAR'
  $matchCodeRegex = '[a-fA-F0-9]{8}:\d+:\d+:\d+|\d+:\d+:\d+:[a-fA-F0-9]{8}'

  function Parse-OcrHit($result, $bmpW, $bmpH, $includeBoxes, $audioAnchored = $false) {
    $rawLines = @(foreach ($line in $result.Lines) { [string]$line.Text })
    $rawText = ($rawLines -join "`n")
    # Chinese Windows OCR misreads English capital glyphs as CJK lookalikes (seen in real 4:3 English captures).
    $normText = $rawText -replace '[丨｜∣]', 'I'
    $text = ($normText -replace '\s','').ToUpperInvariant() -replace '凵', 'U' -replace '匚', 'C' -replace '囗', 'O' -replace 'LJ', 'U' -replace 'RANKEO', 'RANKED' -replace 'ECTATE', 'SPECTATE'
    $hasHardNon = ($text -match $hardNonSummaryPattern)
    $hasLiveReject = ($text -match $liveRejectPattern)
    $hasSummaryHeading = ($text -match $summaryHeadingPattern)
    $hasSummaryTab = ($text -match $summaryTabPattern)
    $hasChampion = ($text -match $championPattern)
    $statHits = 0
    foreach ($sp in $statPatterns) {
      if ($text -match $sp) { $statHits++ }
    }
    $tripleCount = ([regex]::Matches($normText, '\b\d{1,2}\s*/\s*\d{1,2}\s*/\s*\d{1,2}\b')).Count
    $hasRank = ($text -match 'SQUADPLACED#?\d{1,2}|PLACED#?\d{1,2}|小[队隊]排名#?\d{1,2}|#\d{1,2}') -or ($hasChampion -and $statHits -ge 2)
    $hasId = ($normText -match '\bID\s*[:：]\s*(?:\d[ \t]*){15,22}') -or ($normText -match '(?<!\d)\d{17,22}(?!\d)')
    $codeMatch = [regex]::Match(($normText -replace '[ \t]*[:：][ \t]*', ':'), $matchCodeRegex)
    $matchCode = if ($codeMatch.Success) { $codeMatch.Value.ToLowerInvariant() } else { '' }

    # Language-agnostic geometric Match Summary detector (works across EN/ZH/JA/KO/RU/EU on a zh-Hans-CN-only PC):
    # Digits (K/A/K triples and MM:SS survival times) are recognized universally by any Windows OCR pack.
    $triplePts = @()
    $survivalCount = 0
    if ($bmpW -gt 0 -and $bmpH -gt 0) {
      foreach ($line in $result.Lines) {
        $rect = $null
        foreach ($word in $line.Words) { $rect = $word.BoundingRect; break }
        if ($null -eq $rect) { continue }
        $nx = [double]$rect.X / $bmpW
        $ny = [double]$rect.Y / $bmpH
        $lt = [string]$line.Text
        if ($ny -ge 0.18 -and $ny -le 0.78 -and ($lt -match '\b\d{1,2}\s*/\s*\d{1,2}\s*/\s*\d{1,2}\b')) {
          $triplePts += [PSCustomObject]@{ x = $nx; y = $ny }
        }
        if ($ny -ge 0.22 -and $ny -le 0.85 -and ($lt -match '\b\d{1,2}\s*:\s*[0-5]\d\b')) {
          $survivalCount++
        }
      }
    }
    $alignedTriples = 0
    foreach ($p in $triplePts) {
      $row = @($triplePts | Where-Object { [Math]::Abs($_.y - $p.y) -le 0.055 } | Sort-Object x)
      if ($row.Count -ge 2 -and ($row[$row.Count - 1].x - $row[0].x) -ge 0.12) {
        if ($row.Count -gt $alignedTriples) { $alignedTriples = $row.Count }
      }
    }
    $geoSummary = ($alignedTriples -ge 2) -and (
      ($survivalCount -ge 2) -or $hasRank -or $hasId -or [bool]$matchCode -or $audioAnchored -or ($statHits -ge 1)
    )

    # High-precision summary rule: reject LIVE/ELIMINATED/SELECT/REQUEUE false positives,
    # while catching real Match Summary in ANY Apex client language even if headings are mangled.
    $summary = (!$hasHardNon) -and (
      ($statHits -ge 3) -or
      ($statHits -ge 2 -and ($hasSummaryHeading -or $hasChampion -or $hasSummaryTab) -and !$hasLiveReject) -or
      ($tripleCount -ge 3 -and $statHits -ge 2) -or
      ($geoSummary -and !$hasLiveReject) -or
      ($audioAnchored -and ($geoSummary -or ($statHits -ge 2 -and ($hasSummaryHeading -or $hasChampion -or $hasSummaryTab -or $hasRank -or $tripleCount -ge 2))))
    )
    $pack = (!$summary) -and ($text -match $packPattern)
    $deadMatch = if (!$pack) { [regex]::Match($text, $deadPattern) } else { $null }
    $dead = [bool]($deadMatch -and $deadMatch.Success)
    $deadKeyword = if ($dead) { [string]$deadMatch.Value } else { '' }
    $deathRecap = $dead -and ($text -match $deathRecapPattern)
    $armBurst = (!$summary -and !$pack -and !$hasHardNon) -and ($dead -or $hasSummaryTab -or ($text -match 'REQUEUE'))
    $score = ($alignedTriples * 5) + ($tripleCount * 3) + ([Math]::Min(3, $survivalCount) * 2) + ($statHits * 2) + $(if ($hasSummaryHeading) { 3 } else { 0 }) + $(if ($hasRank) { 2 } else { 0 }) + $(if ($hasId) { 2 } else { 0 }) + $(if ($matchCode) { 3 } else { 0 })
    $rankMatch = [regex]::Match($text, '(?:SQUADPLACED|PLACED|小[队隊]排名|#)(\d{1,2})')
    $rankVal = if ($hasChampion) { '1' } elseif ($rankMatch.Success) { $rankMatch.Groups[1].Value } else { '' }
    $tripleSig = ((foreach ($m in [regex]::Matches($normText, '\b\d{1,2}\s*/\s*\d{1,2}\s*/\s*\d{1,2}\b')) { ($m.Value -replace '\s','') }) | Select-Object -First 3) -join ','
    $summarySig = if ($matchCode) { 'code:' + $matchCode } elseif ($tripleSig -or $rankVal) { 'sig:' + $rankVal + '|' + $tripleSig } else { '' }

    $boxes = @()
    if ($summary -or $includeBoxes) {
      $boxes = @(foreach ($line in $result.Lines) {
        foreach ($word in $line.Words) {
          $rect = $word.BoundingRect
          @{text=[string]$line.Text; x=([double]$rect.X / $bmpW); y=([double]$rect.Y / $bmpH)}
          break
        }
      })
    }
    return @{
      summary=$summary; pack=$pack; dead=$dead; deadKeyword=$deadKeyword; deathRecap=$deathRecap; armBurst=$armBurst;
      statHits=$statHits; tripleCount=$tripleCount; survivalCount=$survivalCount; alignedTriples=$alignedTriples;
      score=$score; matchCode=$matchCode; summarySig=$summarySig;
      boxes=$boxes; lines=$rawLines
    }
  }

  function Read-Summary($bmp,$unusedStream,$useAllLangs=$false,$format=[Drawing.Imaging.ImageFormat]::Bmp,$audioAnchored=$false) {
    $ms = $soft = $random = $null
    try {
      # Allocate a fresh MemoryStream per call because disposing AsRandomAccessStream closes the backing stream.
      $ms = [IO.MemoryStream]::new()
      $bmp.Save($ms,$format)
      $ms.Position = 0
      $random = [IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
      $decoder = Wait-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($random)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $soft = Wait-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      if ($duck) { $hud = [Collections.Generic.List[string]]::new() }
      $best = $null
      $idx = 0
      foreach ($eng in $ocrEngines) {
        if ($idx -gt 0 -and !$useAllLangs) { break }
        $result = Wait-WinRT ($eng.RecognizeAsync($soft)) ([Windows.Media.Ocr.OcrResult])
        if ($duck) {
          # Skip the upper-right kill feed. No images or OCR text are persisted.
          foreach ($line in $result.Lines) {
            $pos = $null
            foreach ($word in $line.Words) { $pos = $word.BoundingRect; break }
            if ($null -eq $pos) { continue }
            if ([double]$pos.X -lt $bmp.Width * 0.68 -or [double]$pos.Y -gt $bmp.Height * 0.55) {
              $hud.Add([string]$line.Text)
            }
          }
          continue
        }
        $parsed = Parse-OcrHit $result $bmp.Width $bmp.Height ([bool]$manual) $audioAnchored
        if ($null -eq $best -or $parsed.score -gt $best.score) { $best = $parsed }
        if ($parsed.summary -and $parsed.score -ge 18) {
          if (!$parsed.boxes.Count -and $manual) { $parsed.boxes = $best.boxes }
          return $parsed
        }
        if (!$parsed.summary -and $parsed.pack) {
          $best = $parsed
          break
        }
        $idx++
      }
      if ($duck) { return @{lines=$hud.ToArray()} }
      return $best
    } finally {
      if ($soft) { $soft.Dispose() }
      if ($random) { $random.Dispose() }
      if ($ms) { $ms.Dispose() }
    }
  }

  function Encode-JpegBase64($bmp) {
    $ms = [IO.MemoryStream]::new()
    try {
      if ($jpegCodec) {
        $bmp.Save($ms, $jpegCodec, $jpegParams)
        # Adaptive compression: keep 1080p/2K at Q92, step down on 4K/ultrawide if >4 MB to avoid 8 MB cap drops.
        if ($ms.Length -gt 4194304) {
          $ms.SetLength(0)
          $bmp.Save($ms, $jpegCodec, $jpegParamsMid)
        }
        if ($ms.Length -gt 7549747) {
          $ms.SetLength(0)
          $bmp.Save($ms, $jpegCodec, $jpegParamsLow)
        }
      } else {
        $bmp.Save($ms, [Drawing.Imaging.ImageFormat]::Jpeg)
      }
      return [Convert]::ToBase64String($ms.ToArray())
    } finally {
      $ms.Dispose()
    }
  }

  function Test-IsLitFrame($bmp) {
    $lit = 0
    $w = $bmp.Width; $h = $bmp.Height
    for ($i = 0; $i -lt 16; $i++) {
      for ($j = 0; $j -lt 9; $j++) {
        $p = $bmp.GetPixel([int](($i + 0.5) * $w / 16), [int](($j + 0.5) * $h / 9))
        if ($p.R -gt 18 -or $p.G -gt 18 -or $p.B -gt 18) { $lit++ }
        if ($lit -ge 6) { return $true }
      }
    }
    return $false
  }

  function Capture-FullFrame($hwnd, $left, $top, $width, $height) {
    $bmp = [Drawing.Bitmap]::new($width, $height)
    $g = [Drawing.Graphics]::FromImage($bmp)
    try {
      $g.CopyFromScreen($left, $top, 0, 0, $bmp.Size)
      if (!(Test-IsLitFrame $bmp)) {
        $hdc = $g.GetHdc()
        try { [void][SummaryWindow]::PrintWindow($hwnd, $hdc, 2) } finally { $g.ReleaseHdc($hdc) }
      }
      return $bmp
    } catch {
      $bmp.Dispose()
      throw
    } finally {
      $g.Dispose()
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
      # Positive synthetic Match Summary test
      $graphics.Clear([Drawing.Color]::White)
      $graphics.DrawString("MATCH SUMMARY`nSQUAD PLACED #2`nDAMAGE DEALT 1200`nSURVIVAL TIME 14:22`n2/1/3`nID: 01234567890123456789",$font,[Drawing.Brushes]::Black,35,20)
      $ocr = Read-Summary $bmp $stream $true
      if (!$ocr.summary -or $ocr.boxes.Count -lt 2) { throw 'Synthetic summary not detected' }
      foreach ($box in $ocr.boxes) {
        if (!$box.text -or $box.x -le 0 -or $box.x -ge 1 -or $box.y -le 0 -or $box.y -ge 1) {
          throw 'Invalid normalized OCR coordinates'
        }
      }
      # Negative synthetic SQUAD ELIMINATED / LIVE tab test (must arm burst & mark deathRecap, NOT trigger summary!)
      $graphics.Clear([Drawing.Color]::White)
      $graphics.DrawString("RANKED  LIVE  SUMMARY`nSQUAD ELIMINATED`nPLACED #19`nNEXT TEAMMATE",$font,[Drawing.Brushes]::Black,35,35)
      $neg = Read-Summary $bmp $stream $true
      if ($neg.summary) { throw 'False positive on SQUAD ELIMINATED LIVE screen' }
      if (!$neg.armBurst -or !$neg.deathRecap) { throw 'SQUAD ELIMINATED did not arm burst / deathRecap window' }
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
  $duck = ($env:APEX_DUCK -eq '1')
  $deathOnly = ($env:APEX_DEATH_ONLY -eq '1')
  $hotkey = $false
  if (!$deathOnly) {
    $hotkey = [SummaryWindow]::RegisterHotKey([IntPtr]::Zero,1,16384,120)
    if (!$hotkey -and $env:APEX_AUTO -eq '0') { throw 'F9 is already in use' }
  }
  Send-Result @{ready=$true;hotkey=$hotkey;deathOnly=$deathOnly;langs=$installedLangs}
  $next = [datetime]::MinValue
  $last = [datetime]::MinValue
  $lastMatchCode = ''
  $lastSummarySig = ''
  $lastSummaryScore = 0
  $lastSummaryHasCode = $false
  $lastPack = [datetime]::MinValue
  $lastPackSig = ''
  $lastDead = [datetime]::MinValue
  $lastDeadSig = ''
  $deathCapturedForMatch = $false
  $deathRecapUpgraded = $false
  $lastDeathCaptureAt = [datetime]::MinValue
  $lastCurrencyCheck = [datetime]::MinValue
  $lastCurrencySig = ''
  $burstUntil = [datetime]::MinValue
  $audioAnchorUntil = [datetime]::MinValue
  $audioAnchorArmedAt = [datetime]::MinValue
  $audioAnchorPending = $false
  $burstFlag = Join-Path $env:TEMP ("xsg_burst_" + $env:APEX_PARENT)
  if (!$duck -and (Test-Path $burstFlag)) { Remove-Item -Force $burstFlag -ErrorAction SilentlyContinue }
  $lastOwnerCheck = [datetime]::MinValue
  $lastOwnerPid = [uint32]0
  $lastOwnerApex = $false
  $guardBmp = $guardGraphics = $guardStream = $null
  $guardW = 0
  $guardH = 0
  $manual = $false
  try {
  while (!$parent.HasExited) {
    Start-Sleep -Milliseconds 80
    $manual = if ($deathOnly) { $false } else { [SummaryWindow]::Pressed() }
    $now = [datetime]::UtcNow
    if (!$duck -and (Test-Path $burstFlag)) {
      $flagSrc = ''
      try {
        $rawFlag = Get-Content -Raw -Encoding UTF8 $burstFlag -ErrorAction SilentlyContinue
        $flagSrc = ([string]$rawFlag).Trim().ToLowerInvariant()
      } catch {}
      Remove-Item -Force $burstFlag -ErrorAction SilentlyContinue
      if (!$flagSrc -or $flagSrc -eq 'audio' -or $flagSrc -eq '1') {
        # Squad Eliminated audio anchor: arm a 90s high-frequency window covering Kill Recap / spectating.
        $audioAnchorArmedAt = $now
        $audioAnchorUntil = $now.AddSeconds(90)
        $audioAnchorPending = $true
        $burstUntil = $audioAnchorUntil
      } else {
        $burstUntil = $now.AddSeconds(45)
      }
      $next = [datetime]::MinValue
    }
    if (!$manual -and ($env:APEX_AUTO -ne '1' -or $now -lt $next)) { continue }
    $inAudioAnchor = ($now -lt $audioAnchorUntil)
    if (!$inAudioAnchor -and $audioAnchorPending) { $audioAnchorPending = $false }
    $inBurst = ($now -lt $burstUntil) -or $inAudioAnchor
    # Idle: 1500ms; OCR Burst: 400ms; Audio Anchor Burst: 250ms to catch fast post-death Match Summary transitions.
    $next = if ($inAudioAnchor) { $now.AddMilliseconds(250) } elseif ($inBurst) { $now.AddMilliseconds(400) } else { $now.AddMilliseconds(1500) }
    if ($duck) { $next = $now.AddMilliseconds(500) }
    $window = [SummaryWindow]::GetForegroundWindow()
    [uint32]$owner = 0
    [void][SummaryWindow]::GetWindowThreadProcessId($window,[ref]$owner)
    if ($duck -or $owner -ne $lastOwnerPid -or ($now - $lastOwnerCheck).TotalSeconds -ge 2) {
      $lastOwnerPid = $owner
      $lastOwnerCheck = $now
      $name = (Get-Process -Id $owner -ErrorAction SilentlyContinue).ProcessName
      $lastOwnerApex = if ($duck) { $name -like 'r5apex*' } else { $name -in @('r5apex','r5apex_dx12') }
    }
    if (!$lastOwnerApex) {
      if ($duck) {
        $running = [bool](Get-Process -Name 'r5apex*' -ErrorAction SilentlyContinue)
        Send-Result @{exited=(!$running);lines=@()}
      }
      if ($manual) { Send-Result @{error='F9: Apex must be in foreground'} }
      continue
    }
    $r = New-Object SummaryWindow+Rect
    if (![SummaryWindow]::GetClientRect($window,[ref]$r) -or ![SummaryWindow]::ClientToScreen($window,[ref]$r)) { continue }
    if ($r.right -lt 640 -or $r.bottom -lt 360) { continue }

    # Stage 1: reused 1280px HALFTONE lossless BMP buffer for crisp English/Chinese small text.
    $needFull = $manual
    $gPack = $false
    $isSummaryUpgrade = $false
    $guardOcr = $null
    if (!$manual) {
      $tw = [Math]::Min(1280, $r.right)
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
        [void][SummaryWindow]::SetStretchBltMode($dstDc, 4)
        [void][SummaryWindow]::SetBrushOrgEx($dstDc, 0, 0, [IntPtr]::Zero)
        $copied = [SummaryWindow]::StretchBlt($dstDc, 0, 0, $guardW, $guardH, $srcDc, $r.left, $r.top, $r.right, $r.bottom, 0x00CC0020)
      } finally {
        if ($dstDc -ne [IntPtr]::Zero) { $guardGraphics.ReleaseHdc($dstDc) }
        if ($srcDc -ne [IntPtr]::Zero) { [void][SummaryWindow]::ReleaseDC([IntPtr]::Zero, $srcDc) }
      }
      # Stage 1 PrintWindow fallback for DWM/borderless multi-monitor black-frame edge cases.
      if (!$duck -and (!$copied -or !(Test-IsLitFrame $guardBmp))) {
        $pwBmp = $pwG = $null
        try {
          $pwBmp = [Drawing.Bitmap]::new($r.right, $r.bottom)
          $pwG = [Drawing.Graphics]::FromImage($pwBmp)
          $pwHdc = $pwG.GetHdc()
          try { [void][SummaryWindow]::PrintWindow($window, $pwHdc, 2) } finally { $pwG.ReleaseHdc($pwHdc) }
          if (Test-IsLitFrame $pwBmp) {
            $guardGraphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
            $guardGraphics.DrawImage($pwBmp, 0, 0, $guardW, $guardH)
            $copied = $true
          }
        } catch {} finally {
          if ($pwG) { $pwG.Dispose() }
          if ($pwBmp) { $pwBmp.Dispose() }
        }
      }
      if ([SummaryWindow]::GetForegroundWindow() -ne $window) { continue }
      if ($duck) {
        if (!$copied -or !(Test-IsLitFrame $guardBmp)) { Send-Result @{lines=@()}; continue }
        $hit = Read-Summary $guardBmp $guardStream $true
        Send-Result @{lines=$hit.lines}
        continue
      }
      if (!$copied -or !(Test-IsLitFrame $guardBmp)) { continue }
      $scanAllLangs = $inBurst -or ($ocrEngines.Count -le 2)
      $guardOcr = Read-Summary $guardBmp $guardStream $scanAllLangs ([Drawing.Imaging.ImageFormat]::Bmp) $inAudioAnchor
      $gSummary = $guardOcr.summary
      $gPack = $guardOcr.pack
      $gDead = $guardOcr.dead
      $gLobbyText = ($guardOcr.lines -join '') -replace '\s',''
      $gIsLobby = (!$gSummary -and !$gDead -and !$guardOcr.armBurst) -and ($gLobbyText -match $lobbyPattern)
      if ($gIsLobby) {
        $deathCapturedForMatch = $false
        $deathRecapUpgraded = $false
        $lastSummarySig = ''
        $lastSummaryScore = 0
        $lastSummaryHasCode = $false
      }
      if ($gIsLobby -and $audioAnchorPending -and ($last -lt $audioAnchorArmedAt) -and (($now - $audioAnchorArmedAt).TotalSeconds -ge 4)) {
        $audioAnchorPending = $false
        $audioAnchorUntil = [datetime]::MinValue
        Send-Result @{ anchorMissed = $true }
      }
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
      if ($guardOcr.armBurst -and !$gSummary -and !$gPack) {
        $burstUntil = $now.AddSeconds(45)
        $next = if ($inAudioAnchor) { $now.AddMilliseconds(250) } else { $now.AddMilliseconds(400) }
        if ($gDead) {
          $wantDeathInitial = (!$deathOnly) -and (!$deathCapturedForMatch) -and (($now - $lastDeathCaptureAt).TotalSeconds -ge 30)
          $wantDeathRecapUpgrade = (!$deathOnly) -and $deathCapturedForMatch -and (!$deathRecapUpgraded) -and $guardOcr.deathRecap -and (($now - $lastDeathCaptureAt).TotalSeconds -le 12)
          if ($wantDeathInitial -or $wantDeathRecapUpgrade) {
            # Wait briefly for death banner / Kill Recap animation to finish fading in.
            Start-Sleep -Milliseconds 350
            if ([SummaryWindow]::GetForegroundWindow() -eq $window) {
              $dBmp = $null
              try {
                $dBmp = Capture-FullFrame $window $r.left $r.top $r.right $r.bottom
                if (Test-IsLitFrame $dBmp) {
                  $dOcr = Read-Summary $dBmp $null $true ([Drawing.Imaging.ImageFormat]::Bmp) $inAudioAnchor
                  if ($dOcr.summary) {
                    # Fast player already entered Match Summary during stabilization — promote to Stage 2 summary capture!
                    $needFull = $true
                  } else {
                    $deathCapturedForMatch = $true
                    $lastDeathCaptureAt = $now
                    if ($dOcr.deathRecap -or $guardOcr.deathRecap) { $deathRecapUpgraded = $true }
                    $lastDead = $now
                    $dKey = if ($dOcr.deadKeyword) { $dOcr.deadKeyword } else { $guardOcr.deadKeyword }
                    $dSrc = if ($inAudioAnchor) { 'audio-anchor' } else { 'death-ocr' }
                    Send-Result @{
                      lines=$dOcr.lines; boxes=@(); retry=@();
                      image=(Encode-JpegBase64 $dBmp);
                      manual=$false; summary=$false; pack=$false; dead=$true;
                      captureKind='death'; captureSource=$dSrc; keyword=$dKey;
                      qualityScore=$dOcr.score; stabilized=$true; upgrade=$wantDeathRecapUpgrade;
                      audioAnchored=$inAudioAnchor
                    }
                  }
                }
              } catch {} finally {
                if ($dBmp) { $dBmp.Dispose() }
              }
            }
            if (!$needFull) { continue }
          } else {
            $deadSig = $guardOcr.deadKeyword + '|' + (($guardOcr.lines | Select-Object -First 4) -join '|')
            if ((($now - $lastDead).TotalSeconds -ge 12) -and ($deadSig -ne $lastDeadSig)) {
              $lastDead = $now
              $lastDeadSig = $deadSig
              Send-Result @{lines=$guardOcr.lines;boxes=@();retry=@();manual=$false;summary=$false;pack=$false;dead=$true;keyword=$guardOcr.deadKeyword}
            }
            continue
          }
        } else {
          continue
        }
      }
      if (!$needFull) {
        if ($deathOnly -and $gSummary) {
          if (($now - $last).TotalSeconds -ge 30) {
            $last = $now
            Send-Result @{lines=$guardOcr.lines;boxes=@();retry=@();manual=$false;summary=$true;pack=$false;dead=$true;keyword='对局总结页'}
          }
          continue
        }
        if (!$gSummary -and !$gPack) { continue }
        if ($deathOnly) { continue }
        if ($gSummary) {
          $isNewCode = ($guardOcr.matchCode -and $guardOcr.matchCode -ne $lastMatchCode)
          $sameMatch = ($guardOcr.matchCode -and $guardOcr.matchCode -eq $lastMatchCode) -or
            ($guardOcr.summarySig -and $guardOcr.summarySig -eq $lastSummarySig) -or
            (!$isNewCode -and (($now - $last).TotalSeconds -lt 30))
          $canUpgrade = $sameMatch -and (($now - $last).TotalSeconds -le 8) -and (
            ($guardOcr.score -gt ($lastSummaryScore + 2)) -or (!$lastSummaryHasCode -and [bool]$guardOcr.matchCode)
          )
          if ($sameMatch -and !$canUpgrade) { continue }
          $isSummaryUpgrade = $canUpgrade
        }
        if ($gPack) {
          $gPackSig = ($guardOcr.lines -join '|')
          if ((($now - $lastPack).TotalSeconds -lt 4) -or ($gPackSig -eq $lastPackSig)) { continue }
        }
        $needFull = $true
      }
    }
    if (!$needFull) { continue }

    # Stage 2: full-res capture with PrintWindow black-screen fallback & multi-signal best-frame stabilization.
    $bmp = $stream = $null
    try {
      if ([SummaryWindow]::GetForegroundWindow() -ne $window) { continue }
      $bmp = Capture-FullFrame $window $r.left $r.top $r.right $r.bottom
      if (!(Test-IsLitFrame $bmp)) {
        if ($manual) { Send-Result @{error='检测到黑屏（独占全屏拦截截图），请将 Apex 设为「无边框窗口」';blackScreen=$true} }
        continue
      }
      $stream = [IO.MemoryStream]::new()
      $ocr = Read-Summary $bmp $stream $true ([Drawing.Imaging.ImageFormat]::Bmp) $inAudioAnchor
      $stabilized = $false
      # Best-frame stabilization: wait 480ms for fade-in numbers (damage, survival, UID, matchCode) if frame looks incomplete.
      $needsStabilize = (!$manual -and $ocr.summary -and (
        ($ocr.score -lt 20) -or (!$ocr.matchCode) -or ($ocr.survivalCount -lt 2) -or ($ocr.statHits -lt 3)
      ))
      if ($needsStabilize) {
        Start-Sleep -Milliseconds 480
        if ([SummaryWindow]::GetForegroundWindow() -eq $window) {
          $bmp2 = $null
          try {
            $bmp2 = Capture-FullFrame $window $r.left $r.top $r.right $r.bottom
            if (Test-IsLitFrame $bmp2) {
              $ocr2 = Read-Summary $bmp2 $stream $true ([Drawing.Imaging.ImageFormat]::Bmp) $inAudioAnchor
              if ($ocr2.summary -and $ocr2.score -ge $ocr.score) {
                $bmp.Dispose()
                $bmp = $bmp2
                $bmp2 = $null
                $ocr = $ocr2
                $stabilized = $true
              }
            }
          } catch {} finally {
            if ($bmp2) { $bmp2.Dispose() }
          }
        }
      }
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
        Send-Result @{lines=$ocr.lines;boxes=@();retry=@();image=(Encode-JpegBase64 $bmp);manual=$manual;summary=$false;pack=$true;captureKind='pack'}
        continue
      }
      $isNewMatch = ($ocr.matchCode -and $ocr.matchCode -ne $lastMatchCode)
      $sameMatch2 = ($ocr.matchCode -and $ocr.matchCode -eq $lastMatchCode) -or
        ($ocr.summarySig -and $ocr.summarySig -eq $lastSummarySig) -or
        (!$isNewMatch -and (($now - $last).TotalSeconds -lt 30))
      $allowUpgrade2 = $isSummaryUpgrade -or (
        $sameMatch2 -and (($now - $last).TotalSeconds -le 8) -and (
          ($ocr.score -gt ($lastSummaryScore + 2)) -or (!$lastSummaryHasCode -and [bool]$ocr.matchCode)
        )
      )
      $repeat = $sameMatch2 -and !$allowUpgrade2
      $wasAudioAnchored = $false
      $captureSource = if ($manual) { 'manual-f9' } else { 'auto-summary' }
      if ($summary) {
        $wasAudioAnchored = $inAudioAnchor -or $audioAnchorPending
        if (!$manual) {
          $captureSource = if ($wasAudioAnchored) { 'audio-anchor' } elseif ($inBurst -or $deathCapturedForMatch) { 'death-burst' } else { 'auto-summary' }
        }
        $last = $now
        if ($ocr.matchCode) { $lastMatchCode = $ocr.matchCode }
        if ($ocr.summarySig) { $lastSummarySig = $ocr.summarySig }
        $lastSummaryScore = [Math]::Max($lastSummaryScore, [int]$ocr.score)
        if ($ocr.matchCode) { $lastSummaryHasCode = $true }
        $burstUntil = [datetime]::MinValue
        $audioAnchorUntil = [datetime]::MinValue
        $audioAnchorPending = $false
        $deathCapturedForMatch = $false
        $deathRecapUpgraded = $false
      }
      if (!$manual -and $repeat) { continue }
      $retry = @()
      if ($summary -and $bmp.Width -ne 1280) {
        $small = $smallG = $null
        try {
          $sh = [int](1280 * $bmp.Height / $bmp.Width)
          $small = [Drawing.Bitmap]::new(1280, $sh)
          $smallG = [Drawing.Graphics]::FromImage($small)
          $smallG.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
          $smallG.DrawImage($bmp, 0, 0, 1280, $sh)
          $retry = (Read-Summary $small $null $true ([Drawing.Imaging.ImageFormat]::Bmp) $wasAudioAnchored).boxes
        } catch { $retry = @() }
        finally {
          if ($smallG) { $smallG.Dispose() }
          if ($small) { $small.Dispose() }
        }
      }
      $captureKind = if ($summary) { 'summary' } elseif ($manual) { 'manual' } else { 'summary' }
      Send-Result @{
        lines=$ocr.lines; boxes=$ocr.boxes; retry=$retry;
        image=(Encode-JpegBase64 $bmp);
        manual=$manual; summary=$summary; dead=$dead; keyword=$ocr.deadKeyword;
        captureKind=$captureKind; captureSource=$captureSource;
        qualityScore=$ocr.score; stabilized=$stabilized; upgrade=$allowUpgrade2;
        audioAnchored=$wasAudioAnchored
      }
    } finally {
      if ($stream) { $stream.Dispose() }
      if ($bmp) { $bmp.Dispose() }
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
