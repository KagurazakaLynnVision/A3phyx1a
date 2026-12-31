# Windows-only HWND-bound Apex window frame capture helper (Stage B).
# Strictly captures ONLY the verified Apex game HWND via PrintWindow(PW_RENDERFULLCONTENT).
# NEVER falls back to full-desktop screen capture, NEVER reads game memory,
# NEVER injects or simulates input, and NEVER uploads frames.
param(
    [Parameter(Mandatory = $true)][int]$TargetPid,
    [Parameter(Mandatory = $true)][long]$TargetHwnd
)

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class ApexWindowOnlyCapture {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsHungAppWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
}
"@

Add-Type -AssemblyName System.Drawing

$hwnd = [IntPtr]$TargetHwnd
if (-not [ApexWindowOnlyCapture]::IsWindow($hwnd)) {
    [Console]::Error.WriteLine("WINDOW_INVALID")
    exit 2
}

$actualPid = [uint32]0
[void][ApexWindowOnlyCapture]::GetWindowThreadProcessId($hwnd, [ref]$actualPid)
if ([int]$actualPid -ne $TargetPid) {
    [Console]::Error.WriteLine("PID_MISMATCH")
    exit 3
}

$fg = [ApexWindowOnlyCapture]::GetForegroundWindow()
if ($fg -ne $hwnd) {
    [Console]::Error.WriteLine("NOT_FOREGROUND")
    exit 4
}

if ([ApexWindowOnlyCapture]::IsIconic($hwnd)) {
    [Console]::Error.WriteLine("WINDOW_MINIMIZED")
    exit 5
}

if ([ApexWindowOnlyCapture]::IsHungAppWindow($hwnd)) {
    [Console]::Error.WriteLine("WINDOW_HUNG")
    exit 11
}

$rect = New-Object ApexWindowOnlyCapture+RECT
if (-not [ApexWindowOnlyCapture]::GetWindowRect($hwnd, [ref]$rect)) {
    [Console]::Error.WriteLine("RECT_UNAVAILABLE")
    exit 6
}

$w = $rect.Right - $rect.Left
$h = $rect.Bottom - $rect.Top
if ($w -lt 320 -or $h -lt 240) {
    [Console]::Error.WriteLine("WINDOW_TOO_SMALL")
    exit 7
}

$bmp = [System.Drawing.Bitmap]::new($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
try {
    $hdc = $g.GetHdc()
    try {
        # PW_RENDERFULLCONTENT (0x00000002): captures ONLY the target HWND's DWM content.
        $ok = [ApexWindowOnlyCapture]::PrintWindow($hwnd, $hdc, 2)
    } finally {
        $g.ReleaseHdc($hdc)
    }
    if (-not $ok) {
        [Console]::Error.WriteLine("PRINTWINDOW_FAILED")
        exit 8
    }

    # Reject completely black frames (same 64x36 grid probe as screenshot.rs).
    $lit = 0
    for ($i = 0; $i -lt 64; $i++) {
        for ($j = 0; $j -lt 36; $j++) {
            $p = $bmp.GetPixel([math]::Floor(($i + 0.5) * $w / 64), [math]::Floor(($j + 0.5) * $h / 36))
            if ($p.R -gt 20 -or $p.G -gt 20 -or $p.B -gt 20) { $lit++ }
        }
    }
    if ($lit -lt 116) {
        [Console]::Error.WriteLine("BLACK_FRAME")
        exit 9
    }

    $ms = [System.IO.MemoryStream]::new()
    try {
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        if ($ms.Length -gt 8388608) {
            [Console]::Error.WriteLine("FRAME_TOO_LARGE")
            exit 10
        }
        $stdout = [Console]::OpenStandardOutput()
        $ms.WriteTo($stdout)
        $stdout.Flush()
    } finally {
        $ms.Dispose()
    }
} finally {
    $g.Dispose()
    $bmp.Dispose()
}
