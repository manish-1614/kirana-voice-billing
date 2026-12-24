<#
.SYNOPSIS
    Single-command local bring-up helper for Kirana Voice Billing Android development.
.PARAMETER Mode
    Offline (default): runs server in in-memory mode with placeholder keys and SHOP_PIN = -Pin (no prompt).
    Real: confirms with the operator, then runs with .env.local (real Gemini key + live Supabase).
.PARAMETER Pin
    Test SHOP_PIN used in Offline mode (default: 4821). Never printed.
.PARAMETER Device
    Optional adb device serial (required when more than one device/emulator is connected, or you will be prompted).
#>
[CmdletBinding()]
param(
    [ValidateSet('Offline', 'Real')]
    [string]$Mode = 'Offline',

    [string]$Pin = '4821',

    [string]$Device = ''
)

$ErrorActionPreference = 'Stop'

if ($Mode -eq 'Real') {
    Write-Host 'WARNING: Real mode uses the real Gemini key and live Supabase.' -ForegroundColor Yellow
    $confirm = Read-Host 'Continue? (y/N)'
    if ($confirm -notin @('y', 'Y')) {
        Write-Host 'Aborted.'
        exit 0
    }
}

$adb = Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'
if (-not (Test-Path $adb)) {
    Write-Error "adb not found at $adb. Install Android SDK Platform-Tools first."
    exit 1
}

$devicesOutput = & $adb devices
if ($LASTEXITCODE -ne 0) {
    Write-Error 'Failed to query adb devices.'
    exit 1
}

$connected = @(
    $devicesOutput |
        Where-Object { $_ -match '^(\S+)\s+device$' } |
        ForEach-Object { ($_ -split '\s+')[0] }
)
if ($connected.Count -eq 0) {
    Write-Error 'No Android emulator or device attached (adb devices returned none). Start an emulator or connect a device first.'
    exit 1
}

$targetSerial = $Device
if (-not $targetSerial) {
    if ($connected.Count -eq 1) {
        $targetSerial = $connected[0]
    } else {
        Write-Host 'Multiple Android devices detected:' -ForegroundColor Yellow
        for ($i = 0; $i -lt $connected.Count; $i++) {
            Write-Host "  [$($i + 1)] $($connected[$i])"
        }
        $choice = Read-Host "Choose device number (1-$($connected.Count))"
        $idx = 0
        if (-not [int]::TryParse($choice, [ref]$idx) -or $idx -lt 1 -or $idx -gt $connected.Count) {
            Write-Error 'Invalid device selection.'
            exit 1
        }
        $targetSerial = $connected[$idx - 1]
    }
} elseif ($connected -notcontains $targetSerial) {
    Write-Error "Device '$targetSerial' is not connected. Connected devices: $($connected -join ', ')"
    exit 1
}

& $adb -s $targetSerial reverse tcp:3000 tcp:3000 | Out-Null
if ($LASTEXITCODE -ne 0) {
    Write-Error "adb -s $targetSerial reverse tcp:3000 tcp:3000 failed."
    exit 1
}
Write-Host "adb reverse tcp:3000 tcp:3000 active on $targetSerial."

$repoRoot = Split-Path -Parent $PSScriptRoot
$savedEnv = @{}
$offlineVars = @{
    'GEMINI_API_KEY'                = 'your-gemini-api-key'
    'SUPABASE_URL'                  = 'https://your-project-ref.supabase.co'
    'NEXT_PUBLIC_SUPABASE_URL'      = 'https://your-project-ref.supabase.co'
    'NEXT_PUBLIC_SUPABASE_ANON_KEY' = 'your-anon-key'
    'SUPABASE_SERVICE_ROLE_KEY'     = 'your-service-role-key'
    'SHOP_PIN'                      = $Pin
}

$pollerRunspace = $null
$pollerPs = $null
$pollerHandle = $null

try {
    if ($Mode -eq 'Offline') {
        foreach ($key in $offlineVars.Keys) {
            $savedEnv[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
            [Environment]::SetEnvironmentVariable($key, $offlineVars[$key], 'Process')
        }
    } elseif ($PSBoundParameters.ContainsKey('Pin')) {
        $savedEnv['SHOP_PIN'] = [Environment]::GetEnvironmentVariable('SHOP_PIN', 'Process')
        [Environment]::SetEnvironmentVariable('SHOP_PIN', $Pin, 'Process')
    }

    # Poll /api/health in the background and print status to the current console
    $pollerRunspace = [runspacefactory]::CreateRunspace()
    $pollerRunspace.Open()
    $pollerPs = [powershell]::Create()
    $pollerPs.Runspace = $pollerRunspace
    [void]$pollerPs.AddScript({
        $healthy = $false
        $deadline = (Get-Date).AddSeconds(60)
        while ((Get-Date) -lt $deadline) {
            try {
                $resp = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/api/health' -UseBasicParsing -TimeoutSec 2
                if ($resp.StatusCode -eq 200 -and $resp.Content -match '"healthy"') {
                    [Console]::WriteLine("`nServer healthy — open the app`n")
                    $healthy = $true
                    break
                }
            } catch {
                # Server still starting
            }
            Start-Sleep -Seconds 1
        }
        if (-not $healthy) {
            [Console]::Error.WriteLine("`nERROR: Server did not become healthy within 60 s.`n")
        }
    })
    $pollerHandle = $pollerPs.BeginInvoke()

    Push-Location $repoRoot
    try {
        & pnpm dev
    } finally {
        Pop-Location
    }
} finally {
    if ($pollerPs -ne $null) {
        try { $pollerPs.Stop() } catch {}
        try { $pollerPs.Dispose() } catch {}
    }
    if ($pollerRunspace -ne $null) {
        try { $pollerRunspace.Close() } catch {}
        try { $pollerRunspace.Dispose() } catch {}
    }
    foreach ($key in $savedEnv.Keys) {
        [Environment]::SetEnvironmentVariable($key, $savedEnv[$key], 'Process')
    }
}
