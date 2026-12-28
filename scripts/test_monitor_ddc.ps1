# Windows PowerShell 5.1 offline tests. No hardware, Hub, WMI, real backups or Tauri.
# powershell.exe -NoProfile -NonInteractive -File .\scripts\test_monitor_ddc.ps1
$ErrorActionPreference = 'Stop'
$worker = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot '..\src-tauri\src\monitor_ddc.cs')
$tests = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'test_monitor_ddc.cs')
Add-Type -TypeDefinition ($worker + [Environment]::NewLine + $tests) -ReferencedAssemblies System.dll,System.Core.dll,System.Management.dll
[M10s.Offline]::Main()
