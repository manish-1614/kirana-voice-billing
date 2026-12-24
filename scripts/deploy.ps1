<#
.SYNOPSIS
    Prepares and executes a single-instance Cloud Run deployment for Kirana Voice Billing (R5.1).
.DESCRIPTION
    - Always maps secrets from Google Secret Manager (never passes secret values on the command line).
    - Keeps --max-instances=1 (in-memory pending confirmations and WebSocket session map).
    - Supports -DryRun (default $false) to print exact commands without deploying, and -RollbackRevision for instant rollback.
.NOTES
    Do NOT run without owner [H] approval (Q5.2 / Q5.4).
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$ProjectId,

    [string]$Service = 'kirana-server',
    [string]$Region = 'asia-south1',
    [string]$Repository = 'kirana',
    [string]$Tag = (Get-Date -Format 'yyyyMMdd-HHmmss'),
    [int]$MinInstances = 0,
    [string]$Memory = '512Mi',
    [string]$Cpu = '1',
    [string]$RollbackRevision = '',
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

function Invoke-Step {
    param([string]$Label, [string[]]$ArgsList)
    Write-Host "`n[$Label] gcloud $($ArgsList -join ' ')" -ForegroundColor Cyan
    if ($DryRun) {
        Write-Host '  (DryRun: skipped)' -ForegroundColor Yellow
        return
    }
    & gcloud @ArgsList
    if ($LASTEXITCODE -ne 0) {
        Write-Error "$Label failed with exit code $LASTEXITCODE."
        exit $LASTEXITCODE
    }
}

if (-not $DryRun -and -not (Get-Command gcloud -ErrorAction SilentlyContinue)) {
    Write-Error 'gcloud CLI not found on PATH. Install Google Cloud SDK first.'
    exit 1
}

if ($RollbackRevision) {
    Invoke-Step 'Rollback traffic' @(
        'run', 'services', 'update-traffic', $Service,
        '--project', $ProjectId,
        '--region', $Region,
        '--to-revisions', "$RollbackRevision=100"
    )
    Write-Host "`nRolled back $Service to $RollbackRevision." -ForegroundColor Green
    exit 0
}

$image = "$Region-docker.pkg.dev/$ProjectId/$Repository/$($Service):$Tag"

# 1. Build & push via Cloud Build
Invoke-Step 'Build image' @(
    'builds', 'submit',
    '--project', $ProjectId,
    '--region', $Region,
    '--tag', $image
)

# 2. Deploy single-instance Cloud Run service using Secret Manager ONLY
$secrets = @(
    'SHOP_PIN=SHOP_PIN:latest',
    'GEMINI_API_KEY=GEMINI_API_KEY:latest',
    'SUPABASE_URL=SUPABASE_URL:latest',
    'SUPABASE_SERVICE_ROLE_KEY=SUPABASE_SERVICE_ROLE_KEY:latest',
    'NEXT_PUBLIC_SUPABASE_URL=NEXT_PUBLIC_SUPABASE_URL:latest',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY=NEXT_PUBLIC_SUPABASE_ANON_KEY:latest'
) -join ','

Invoke-Step 'Deploy Cloud Run' @(
    'run', 'deploy', $Service,
    '--project', $ProjectId,
    '--image', $image,
    '--region', $Region,
    '--platform', 'managed',
    '--allow-unauthenticated',
    '--min-instances', "$MinInstances",
    '--max-instances', '1',
    '--concurrency', '80',
    '--cpu', $Cpu,
    '--memory', $Memory,
    '--timeout', '3600',
    '--set-env-vars', 'NODE_ENV=production',
    '--set-secrets', $secrets
)

if (-not $DryRun) {
    $url = (& gcloud run services describe $Service --project $ProjectId --region $Region --format='value(status.url)').Trim()
    Write-Host "`nDeployed: $url" -ForegroundColor Green
    Write-Host "Health check: curl.exe -s `"$url/api/health`""
    Write-Host "Clean up old images in Artifact Registry periodically (keep last 3 tagged releases)."
}
