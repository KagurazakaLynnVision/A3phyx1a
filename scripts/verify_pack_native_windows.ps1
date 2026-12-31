# Windows-only, zero-capture CI gate for pack native helpers.
# Strictly compile-only (Windows PowerShell Desktop Add-Type, matching production
# crate::mic::audio_ps_command) and AST parse-only for PowerShell scripts.
# NEVER executes audio capture, camera, game window capture, pack opening,
# real device probes, or OCR models.
param(
    [string]$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path,
    [switch]$SelfTestFailureDetection
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Assert-Condition {
    param(
        [Parameter(Mandatory = $true)][bool]$Condition,
        [Parameter(Mandatory = $true)][string]$Message
    )
    if (-not $Condition) {
        throw $Message
    }
}

function Parse-PowerShellUtf8 {
    param(
        [Parameter(Mandatory = $true)][string]$Content,
        [Parameter(Mandatory = $true)][string]$Label
    )
    $tokens = $null
    $parseErrors = $null
    $ast = [System.Management.Automation.Language.Parser]::ParseInput(
        $Content,
        [ref]$tokens,
        [ref]$parseErrors
    )
    $errList = @($parseErrors)
    if ($errList.Count -gt 0) {
        $details = ($errList | ForEach-Object {
            "$($_.Extent.StartLineNumber):$($_.Extent.StartColumnNumber) $($_.Message)"
        }) -join '; '
        throw "PowerShell syntax error(s) in ${Label}: $details"
    }
    Assert-Condition ($null -ne $ast) "Parser returned null AST for $Label."
    return $ast
}

function Test-PsScriptFileSyntax {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [Parameter(Mandatory = $true)][string[]]$RequiredParams
    )
    Assert-Condition (Test-Path -LiteralPath $FilePath -PathType Leaf) "Missing PowerShell script: $FilePath"
    $content = [System.IO.File]::ReadAllText($FilePath, [System.Text.Encoding]::UTF8)
    $ast = Parse-PowerShellUtf8 -Content $content -Label $FilePath
    Assert-Condition ($null -ne $ast.ParamBlock) "Missing param(...) block in $FilePath"
    $declared = @($ast.ParamBlock.Parameters | ForEach-Object { $_.Name.VariablePath.UserPath })
    foreach ($req in $RequiredParams) {
        Assert-Condition ($declared -contains $req) "Missing required parameter `$$req in $FilePath (found: $($declared -join ', '))"
    }
    return @{
        Ast     = $ast
        Content = $content
    }
}

function Extract-AddTypeDefinitionFromAst {
    param([Parameter(Mandatory = $true)][System.Management.Automation.Language.Ast]$Ast)
    $addTypeCmds = @($Ast.FindAll({
        param($node)
        $node -is [System.Management.Automation.Language.CommandAst] -and $node.GetCommandName() -eq 'Add-Type'
    }, $true))
    foreach ($cmd in $addTypeCmds) {
        $elements = @($cmd.CommandElements)
        for ($i = 0; $i -lt ($elements.Count - 1); $i++) {
            $el = $elements[$i]
            if ($el -is [System.Management.Automation.Language.CommandParameterAst] -and $el.ParameterName -eq 'TypeDefinition') {
                $valNode = $elements[$i + 1]
                if ($valNode -is [System.Management.Automation.Language.StringConstantExpressionAst]) {
                    return $valNode.Value
                }
                if ($valNode -is [System.Management.Automation.Language.ExpandableStringExpressionAst]) {
                    Assert-Condition (@($valNode.NestedExpressions).Count -eq 0) 'Unexpected dynamic interpolation inside Add-Type -TypeDefinition here-string.'
                    return $valNode.Value
                }
            }
        }
    }
    throw 'Could not locate Add-Type -TypeDefinition literal in pack_window_capture.ps1 AST.'
}

function Assert-PublicStaticMethod {
    param(
        [Parameter(Mandatory = $true)][type]$TargetType,
        [Parameter(Mandatory = $true)][string]$MethodName,
        [Parameter(Mandatory = $true)][type[]]$ParameterTypes,
        [Parameter(Mandatory = $true)][type]$ReturnType
    )
    $flags = [System.Reflection.BindingFlags]::Public -bor [System.Reflection.BindingFlags]::Static
    $method = $TargetType.GetMethod($MethodName, $flags, $null, $ParameterTypes, $null)
    Assert-Condition ($null -ne $method) "Missing public static method $($TargetType.FullName).$MethodName with expected parameter types."
    Assert-Condition ($method.ReturnType -eq $ReturnType) "Unexpected return type for $($TargetType.FullName).${MethodName}: got $($method.ReturnType.FullName), expected $($ReturnType.FullName)."
}

try {
    # 1. Enforce Windows PowerShell Desktop edition (powershell.exe / .NET Framework 4.x),
    #    matching production crate::mic::audio_ps_command and pack_capture.rs.
    $psEdition = if ($PSVersionTable.ContainsKey('PSEdition')) { [string]$PSVersionTable['PSEdition'] } else { 'Desktop' }
    Assert-Condition ($psEdition -eq 'Desktop') (
        "Must run under Windows PowerShell Desktop edition (powershell.exe), got PSEdition='$psEdition' Version='$($PSVersionTable.PSVersion)'."
    )

    $audioCsPath = Join-Path $RepoRoot 'src-tauri\src\pack_process_audio.cs'
    $audioPsPath = Join-Path $RepoRoot 'src-tauri\src\pack_process_audio.ps1'
    $windowPsPath = Join-Path $RepoRoot 'src-tauri\src\pack_window_capture.ps1'

    # 2. Syntax-parse both PowerShell scripts without executing them.
    $audioPs = Test-PsScriptFileSyntax -FilePath $audioPsPath -RequiredParams @('TargetPid', 'ParentPid', 'WindowsBuild')
    Assert-Condition ($audioPs.Content -match '\[ApexProcessLoopback\]::Run\(\$TargetPid,\s*\$ParentPid,\s*\$WindowsBuild\)') (
        'pack_process_audio.ps1 must invoke [ApexProcessLoopback]::Run($TargetPid, $ParentPid, $WindowsBuild).'
    )

    $windowPs = Test-PsScriptFileSyntax -FilePath $windowPsPath -RequiredParams @('TargetPid', 'TargetHwnd')
    Assert-Condition ($windowPs.Content -notmatch 'CopyFromScreen') 'pack_window_capture.ps1 must never fall back to CopyFromScreen.'
    Assert-Condition ($windowPs.Content -match 'PrintWindow') 'pack_window_capture.ps1 must reference PrintWindow.'
    Assert-Condition ($windowPs.Content -match 'IsHungAppWindow') 'pack_window_capture.ps1 must guard against hung windows.'

    # 3. Validate pack_process_audio.cs against production audio_ps_command wrapper & Add-Type compilation.
    Assert-Condition (Test-Path -LiteralPath $audioCsPath -PathType Leaf) "Missing C# helper: $audioCsPath"
    $audioCs = [System.IO.File]::ReadAllText($audioCsPath, [System.Text.Encoding]::UTF8)
    Assert-Condition ($audioCs -notmatch 'GetDefaultAudioEndpoint') 'pack_process_audio.cs must never fall back to GetDefaultAudioEndpoint.'
    Assert-Condition ($audioCs -match 'VAD\\\\Process_Loopback') 'pack_process_audio.cs must bind to VAD\\Process_Loopback.'
    Assert-Condition ($audioCs -match 'AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK') 'pack_process_audio.cs must use AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK.'

    # Verify exact production single-quoted here-string wrapper from src-tauri/src/mic.rs parses cleanly.
    $prodWrapper = "`$OutputEncoding=[System.Text.Encoding]::UTF8; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; `$ErrorActionPreference='Stop'; Add-Type -TypeDefinition @'`n$audioCs`n'@; [ApexProcessLoopback].FullName"
    [void](Parse-PowerShellUtf8 -Content $prodWrapper -Label 'mic::audio_ps_command(pack_process_audio.cs)')

    # Compile-only via Windows PowerShell Add-Type with default references (identical to production).
    $audioTypes = @(Add-Type -TypeDefinition $audioCs -PassThru -ErrorAction Stop)
    $loopbackType = @($audioTypes | Where-Object { $_.FullName -eq 'ApexProcessLoopback' }) | Select-Object -First 1
    Assert-Condition ($null -ne $loopbackType) 'Compiled type ApexProcessLoopback was not produced by Add-Type.'
    Assert-PublicStaticMethod -TargetType $loopbackType -MethodName 'Run' -ParameterTypes @([uint32], [int], [int]) -ReturnType ([int])
    Assert-PublicStaticMethod -TargetType $loopbackType -MethodName 'IsVerifiedApexPid' -ParameterTypes @([uint32]) -ReturnType ([bool])

    # 4. Compile-only check of inline ApexWindowOnlyCapture C# extracted from pack_window_capture.ps1 AST.
    $inlineWindowCs = Extract-AddTypeDefinitionFromAst -Ast $windowPs.Ast
    $windowTypes = @(Add-Type -TypeDefinition $inlineWindowCs -PassThru -ErrorAction Stop)
    $windowType = @($windowTypes | Where-Object { $_.FullName -eq 'ApexWindowOnlyCapture' }) | Select-Object -First 1
    Assert-Condition ($null -ne $windowType) 'Compiled type ApexWindowOnlyCapture was not produced by Add-Type.'
    foreach ($winMethod in @('GetForegroundWindow', 'GetWindowThreadProcessId', 'IsWindow', 'IsIconic', 'IsHungAppWindow', 'GetWindowRect', 'PrintWindow')) {
        $found = @($windowType.GetMethods([System.Reflection.BindingFlags]::Public -bor [System.Reflection.BindingFlags]::Static) | Where-Object { $_.Name -eq $winMethod })
        Assert-Condition ($found.Count -gt 0) "Missing P/Invoke method ApexWindowOnlyCapture.$winMethod."
    }
    # Assembly-load check only (no Bitmap/Graphics instantiation, no screen/window capture).
    Add-Type -AssemblyName System.Drawing -ErrorAction Stop

    # 5. Executable failure-detection self-tests (in-memory only, zero side effects).
    if ($SelfTestFailureDetection) {
        $brokenCsCaught = $false
        try {
            [void](Add-Type -TypeDefinition 'public static class XsgNegativeCompileProbe { public static int Broken( { return ; } }' -ErrorAction Stop)
        } catch {
            $brokenCsCaught = $true
        }
        Assert-Condition $brokenCsCaught 'Failure-detection self-test failed: broken C# unexpectedly passed Add-Type.'

        $negTokens = $null
        $negErrors = $null
        [void][System.Management.Automation.Language.Parser]::ParseInput('param([int]$Broken =', [ref]$negTokens, [ref]$negErrors)
        Assert-Condition (@($negErrors).Count -gt 0) 'Failure-detection self-test failed: broken PowerShell syntax produced zero parse errors.'

        $negHereTokens = $null
        $negHereErrors = $null
        [void][System.Management.Automation.Language.Parser]::ParseInput("Add-Type -TypeDefinition @'`n'@`n'@", [ref]$negHereTokens, [ref]$negHereErrors)
        Assert-Condition (@($negHereErrors).Count -gt 0) 'Failure-detection self-test failed: broken here-string produced zero parse errors.'
    }

    Write-Output ("PASS: Windows PowerShell {0} ({1}) native gate verified (pack_process_audio.cs + ApexWindowOnlyCapture compiled via Add-Type; pack_process_audio.ps1 & pack_window_capture.ps1 AST-parsed; capture/device/model untouched; selfTest={2})." -f $PSVersionTable.PSVersion, $psEdition, [bool]$SelfTestFailureDetection)
    exit 0
} catch {
    [Console]::Error.WriteLine("FAIL: $($_.Exception.Message)")
    exit 1
}
