# Launches the verified Apex per-process WASAPI loopback worker (Windows build >= 20348).
# Strictly no fallback to desktop mix or microphone. Stops immediately on STOP stdin,
# parent process exit, or Apex process exit.
param(
    [Parameter(Mandatory = $true)][uint32]$TargetPid,
    [Parameter(Mandatory = $true)][int]$ParentPid,
    [Parameter(Mandatory = $true)][int]$WindowsBuild
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

$code = [ApexProcessLoopback]::Run($TargetPid, $ParentPid, $WindowsBuild)
exit $code
