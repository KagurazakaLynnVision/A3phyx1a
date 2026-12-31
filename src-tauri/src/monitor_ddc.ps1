# Read-only QA from the repo root (Windows PowerShell 5.1, no Tauri needed):
# powershell.exe -NoProfile -NonInteractive -File .\src-tauri\src\monitor_ddc.ps1
# No raw instance or serial numbers in the output. Codes 16 and 18 are decimal.
# When pending is true, original is an unconfirmed backup. Only the desktop
# app can keep or discard it. This probe never resolves interrupted writes.
[CmdletBinding()]
param([switch]$ChildProbe)
$ErrorActionPreference = 'Stop'
if ($ChildProbe) {
    Add-Type -Path (Join-Path $PSScriptRoot 'monitor_ddc.cs') -ReferencedAssemblies System.dll,System.Core.dll,System.Management.dll
    $result = [M10s.Worker]::Probe()
    ConvertTo-Json -InputObject $result -Depth 4
    exit 0
}

# Isolate even a blocked native call. Inherit the console for JSON and errors.
$start = New-Object System.Diagnostics.ProcessStartInfo
$start.FileName = Join-Path $PSHOME 'powershell.exe'
$start.UseShellExecute = $false
$start.Arguments = '-NoProfile -NonInteractive -File "' + $PSCommandPath + '" -ChildProbe'
$process = [System.Diagnostics.Process]::Start($start)
try {
    if (-not $process.WaitForExit(20000)) {
        $process.Kill()
        throw 'M10S read-only probe timed out.'
    }
    if ($process.ExitCode -ne 0) { throw 'M10S read-only probe failed.' }
} finally {
    $process.Dispose()
}
