<#
.SYNOPSIS
    Exports a PostgreSQL custom-format backup of the Kirana Supabase database (R4.1).
.PARAMETER OutputDir
    Target folder OUTSIDE the repository to store the backup file.
.NOTES
    Never stores backups in the repo. Reads connection string from $env:KIRANA_DB_URL
    (or prompts securely without echoing it). Requires pg_dump on PATH.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$OutputDir
)

$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path (Split-Path -Parent $PSScriptRoot)).Path
$resolvedOut = [System.IO.Path]::GetFullPath($OutputDir)

if ($resolvedOut.StartsWith($repoRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
    Write-Error "Refusing to write backup inside repository ($repoRoot). Choose an external folder (e.g. USB drive or OneDrive backup folder)."
    exit 1
}

if (-not (Get-Command pg_dump -ErrorAction SilentlyContinue)) {
    Write-Error 'pg_dump not found on PATH. Install PostgreSQL client tools first.'
    exit 1
}

if (-not (Test-Path $resolvedOut)) {
    New-Item -ItemType Directory -Path $resolvedOut -Force | Out-Null
}

$dbUrl = $env:KIRANA_DB_URL
$fromPrompt = $false
if ([string]::IsNullOrWhiteSpace($dbUrl)) {
    $secure = Read-Host -AsSecureString 'Paste Supabase Postgres connection string (hidden)'
    $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        $dbUrl = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
    } finally {
        [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
    $fromPrompt = $true
}

if ([string]::IsNullOrWhiteSpace($dbUrl)) {
    Write-Error 'Database URL cannot be empty.'
    exit 1
}

$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$dumpFile = Join-Path $resolvedOut "kirana-backup-$timestamp.dump"

try {
    & pg_dump --format=custom --no-owner --no-acl --file="$dumpFile" "$dbUrl"
    if ($LASTEXITCODE -ne 0) {
        Write-Error "pg_dump failed with exit code $LASTEXITCODE."
        exit $LASTEXITCODE
    }
    $sizeKb = [Math]::Round((Get-Item $dumpFile).Length / 1KB, 1)
    Write-Host "Backup saved: $dumpFile ($sizeKb KB)" -ForegroundColor Green
} finally {
    if ($fromPrompt) {
        $dbUrl = $null
    }
}
