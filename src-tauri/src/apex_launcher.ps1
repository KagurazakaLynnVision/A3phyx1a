using namespace System.Windows.Automation

# Embedded -Command text for Windows PowerShell 5.1. No user-supplied arguments.
$ErrorActionPreference = 'Stop'

function Test-ApexRunning {
    return [Diagnostics.Process]::GetProcessesByName('r5apex').Length -gt 0 -or
           [Diagnostics.Process]::GetProcessesByName('r5apex_dx12').Length -gt 0
}

function Assert-InTime {
    if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge [long]$env:APEX_LAUNCH_UNTIL) { exit 24 }
}

function Test-Entry([string]$path) {
    return [IO.File]::Exists($path) -and
           (([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) -eq 0)
}

function Split-Allowlist([string]$raw) {
    if ([string]::IsNullOrWhiteSpace($raw)) { return @() }
    return @($raw -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object { $_.Length -gt 0 })
}

function Test-TrustedSignature([string]$path, [string[]]$subjects, [string[]]$thumbprints) {
    if (!$subjects.Length -or !$thumbprints.Length) { return $false }
    $sig = Get-AuthenticodeSignature -LiteralPath $path
    if ($null -eq $sig -or $sig.Status -ne 'Valid' -or $null -eq $sig.SignerCertificate) { return $false }
    $subject = [string]$sig.SignerCertificate.Subject
    $thumbprint = [string]$sig.SignerCertificate.Thumbprint
    if ([string]::IsNullOrWhiteSpace($subject) -or [string]::IsNullOrWhiteSpace($thumbprint)) { return $false }
    return ($subjects -ccontains $subject) -and ($thumbprints -contains $thumbprint)
}

function Assert-TrustedVk {
    if ($env:APEX_VK_AUTO_AUTHORIZED -cne '1') { exit 22 }
    $subjects = Split-Allowlist $env:APEX_VK_TRUSTED_SUBJECTS
    $thumbprints = Split-Allowlist $env:APEX_VK_TRUSTED_THUMBPRINTS
    $versions = Split-Allowlist $env:APEX_VK_SUPPORTED_VERSIONS
    if (!$subjects.Length -or !$thumbprints.Length -or !$versions.Length) { exit 22 }
    if (!(Test-TrustedSignature $launch $subjects $thumbprints) -or
        !(Test-TrustedSignature $vk $subjects $thumbprints)) { exit 21 }
    $info = [Diagnostics.FileVersionInfo]::GetVersionInfo($vk)
    $ver = '{0}.{1}.{2}.{3}' -f $info.FileMajorPart, $info.FileMinorPart, $info.FileBuildPart, $info.FilePrivatePart
    if ($versions -notcontains $ver) { exit 22 }
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
}

function Get-VkProcess {
    # Permit helper processes without a window, but never choose between windows.
    $visible = $null
    foreach ($process in [Diagnostics.Process]::GetProcessesByName('VeryKuai')) {
        if ($process.MainModule.FileName -ine $vk) { exit 22 }
        if ($process.MainWindowHandle -eq [IntPtr]::Zero) { continue }
        if ($null -ne $visible) { exit 22 }
        $visible = $process
    }
    return $visible
}

function Test-Visible($info, $owner) {
    $rect = $info.BoundingRectangle
    return $info.ProcessId -eq $owner -and $info.IsEnabled -and !$info.IsOffscreen -and
           !$rect.IsEmpty -and $rect.Width -gt 0 -and $rect.Height -gt 0
}

function Get-ElementId($element) {
    $runtimeId = $element.GetRuntimeId()
    if (!$runtimeId.Length) { exit 22 }
    return ($runtimeId -join ',')
}

function Read-Card($process) {
    $handle = $process.MainWindowHandle
    $window = [AutomationElement]::FromHandle($handle)
    $root = $window.Current
    if ($root.NativeWindowHandle -ne $handle.ToInt64() -or
        !(Test-Visible $root $process.Id) -or
        $window.GetCurrentPropertyValue([WindowPattern]::WindowVisualStateProperty) -eq
            [WindowVisualState]::Minimized) { return }

    # Never walk the desktop, infer a card from a nearby label, or use a
    # window-wide accelerate/status match. Require a named, bounded container.
    $types = [OrCondition]::new(
        [PropertyCondition]::new([AutomationElement]::ControlTypeProperty, [ControlType]::Group),
        [PropertyCondition]::new([AutomationElement]::ControlTypeProperty, [ControlType]::ListItem))
    $card = $null
    $cardName = $null
    foreach ($item in $window.FindAll([TreeScope]::Descendants, $types)) {
        $info = $item.Current
        $label = $info.Name
        if ($label -notin @('Apex Legends', 'Apex英雄', 'Apex 英雄', 'Apex')) { continue }
        if ($null -ne $card -or !(Test-Visible $info $process.Id) -or
            !$root.BoundingRectangle.Contains($info.BoundingRectangle)) { return }
        $card = $item
        $cardName = $label
    }
    if ($null -eq $card) { return }

    $bounds = $card.Current.BoundingRectangle
    $identity = @($process.Id, $process.StartTime.ToFileTimeUtc(), $handle.ToInt64(),
                  (Get-ElementId $window), (Get-ElementId $card),
                  $card.Current.ControlType.Id, $cardName) -join '|'
    $status = $null
    $button = $null
    $connected = $false
    foreach ($child in $card.FindAll([TreeScope]::Children, [Condition]::TrueCondition)) {
        $info = $child.Current
        if (!(Test-Visible $info $process.Id) -or !$bounds.Contains($info.BoundingRectangle)) { return }
        if ($info.ControlType -eq [ControlType]::Button) {
            if ($null -ne $button) { return }
            $button = $child
        } elseif ($info.ControlType -eq [ControlType]::Text) {
            $label = $info.Name
            if ($label -eq $cardName) { continue }
            if ($connected -or $label -notin @('已加速', '加速成功', '已连接')) { return }
            $connected = $true
            $status = $label
            $statusElement = $child
        } elseif ($info.ControlType -ne [ControlType]::Image) {
            return
        }
    }
    if ($null -eq $button) { return }
    $name = $button.Current.Name
    if ($connected) {
        if ($name -ne '停止加速') { return }
    } elseif ($name -notin @('加速', '立即加速', '一键加速', '开始加速')) {
        return
    }
    $process.Refresh()
    if ($card.Current.Name -cne $cardName -or $button.Current.Name -cne $name -or
        ($connected -and $statusElement.Current.Name -cne $status) -or
        $process.HasExited -or $process.MainWindowHandle -ne $handle -or
        $process.MainModule.FileName -ine $vk) { return }
    $snapshot = @($identity, (Get-ElementId $button), $name, $status) -join '|'
    return @{
        Identity = $identity
        Proof = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($snapshot))
        Window = $window
        Card = $card
        Button = $button
        Name = $name
        Connected = $connected
    }
}

function Read-CurrentCard {
    $process = Get-VkProcess
    if ($null -ne $process) { return Read-Card $process }
}

try {
    if (Test-ApexRunning) { exit 20 }
    $base = [Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFilesX86)
    if (![IO.Path]::IsPathRooted($base)) { exit 21 }
    $dir = [IO.Path]::Combine($base, 'VeryKuai')
    $launch = [IO.Path]::Combine($dir, 'Launch.exe')
    $vk = [IO.Path]::Combine($dir, 'VeryKuai.exe')
    if (!(Test-Entry $launch) -or !(Test-Entry $vk) -or
        ([IO.File]::GetAttributes($dir) -band [IO.FileAttributes]::ReparsePoint)) { exit 21 }
} catch { exit 22 }

# Verification only
# Rust supplies the previous UIA identity out of band. Never wait for a new
# card to appear, start VK, or click anything in this branch.
try {
    Assert-TrustedVk
    $expected = $env:APEX_VK_PROOF
    if (!$expected) { exit 22 }
    $first = Read-CurrentCard
    if (!$first.Connected -or $first.Proof -cne $expected) { exit 22 }
    Start-Sleep -Milliseconds 400
    $final = Read-CurrentCard
    if (!$final.Connected -or $final.Proof -cne $expected -or
        ![Automation]::Compare($first.Card, $final.Card) -or
        ![Automation]::Compare($first.Button, $final.Button)) { exit 22 }
} catch { exit 22 }
# Rust appends the running-game check and Steam dispatch here.

# Preparation only
try {
    # Verify authorization, Authenticode signatures, and supported version
    # strictly before launching or touching any VK executable.
    Assert-TrustedVk
    $starting = $false
    foreach ($entry in [Diagnostics.Process]::GetProcessesByName('Launch')) {
        $image = $entry.MainModule.FileName
        if ([string]::IsNullOrWhiteSpace($image)) { exit 22 }
        if ($image -ieq $launch) { $starting = $true }
    }
    if (!$starting -and ![Diagnostics.Process]::GetProcessesByName('VeryKuai').Length) {
        Assert-InTime
        Start-Process -FilePath $launch -WorkingDirectory $dir -ErrorAction Stop
    }

    $target = $null
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $previous = $null
    $invoked = $false
    while ($clock.Elapsed.TotalSeconds -lt 20) {
        if (Test-ApexRunning) { exit 20 }
        $process = Get-VkProcess
        $state = if ($null -ne $process) { Read-Card $process }
        if ($invoked -and ($null -eq $state -or $state.Identity -cne $target)) { exit 22 }
        if ($null -ne $state -and $null -ne $previous -and
            $state.Proof -ceq $previous.Proof -and
            [Automation]::Compare($previous.Window, $state.Window) -and
            [Automation]::Compare($previous.Card, $state.Card) -and
            [Automation]::Compare($previous.Button, $state.Button)) {
            if ($state.Connected -and $previous.Connected) {
                [Console]::Out.WriteLine($state.Proof)
                exit 23
            }
            if (!$invoked -and !$state.Connected) {
                $pattern = $state.Button.GetCurrentPattern([InvokePattern]::Pattern)
                if ($pattern -isnot [InvokePattern] -or $state.Button.Current.Name -ne $state.Name -or
                    !(Test-Visible $state.Button.Current $process.Id)) { exit 22 }
                $target = $state.Identity
                $invoked = $true
                # Rust must persist the shared VK cooldown before granting this click.
                $pipe = [Console]::OpenStandardOutput()
                $pipe.WriteByte(1)
                $pipe.Flush()
                $grant = [Console]::OpenStandardInput().ReadByte()
                if ($grant -eq 2) { exit 25 }
                if ($grant -ne 1) { exit 22 }
                if ($state.Button.Current.Name -ne $state.Name -or
                    !(Test-Visible $state.Button.Current $process.Id)) { exit 22 }
                Assert-InTime
                $pattern.Invoke()
            }
        }
        $previous = $state
        if (!$invoked -and $null -eq $state -and $clock.Elapsed.TotalSeconds -ge 7) { exit 22 }
        Start-Sleep -Milliseconds 400
    }
} catch {
    # Inaccessible, changing, custom-drawn or ambiguous UI needs a human.
    exit 22
}
exit 22
