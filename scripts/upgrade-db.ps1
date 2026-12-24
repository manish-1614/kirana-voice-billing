<#
.SYNOPSIS
    Applies supabase/upgrade-from-01.sql to the database, then reports whether it worked.
.NOTES
    Owner only. Take a backup first (scripts/backup.ps1). The script runs in one
    transaction: on any error nothing changes. Reads the connection string from
    $env:KIRANA_DB_URL or prompts for it without echoing it.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$sqlFile = Join-Path (Split-Path -Parent $PSScriptRoot) 'supabase\upgrade-from-01.sql'

$psql = (Get-Command psql -ErrorAction SilentlyContinue).Source
if (-not $psql) {
    $psql = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\psql.exe' -ErrorAction SilentlyContinue |
        Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $psql) {
    Write-Host 'psql not found. Install the PostgreSQL client tools first.' -ForegroundColor Red
    exit 1
}

$dbUrl = $env:KIRANA_DB_URL
if ([string]::IsNullOrWhiteSpace($dbUrl)) {
    $secure = Read-Host -AsSecureString 'Paste Supabase Postgres connection string (hidden)'
    $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $dbUrl = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) }
    finally { [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}
if ([string]::IsNullOrWhiteSpace($dbUrl)) {
    Write-Host 'Connection string is empty. Nothing was changed.' -ForegroundColor Red
    exit 1
}

$env:PGCLIENTENCODING = 'UTF8'
$env:PGOPTIONS = '-c client_min_messages=warning'

& $psql "$dbUrl" --no-psqlrc --quiet --set ON_ERROR_STOP=1 --file "$sqlFile"
$applied = $LASTEXITCODE -eq 0

$check = "select 'upgraded=' || (to_regprocedure('public.merge_catalog_items(uuid,uuid,uuid)') is not null) || '  public_access_removed=' || (not exists(select 1 from pg_policies where schemaname='public' and policyname ilike '%anon%')) || '  items=' || (select count(*) from items) || '  bills=' || (select count(*) from sessions)"
& $psql "$dbUrl" --no-psqlrc --tuples-only --no-align --command $check
$dbUrl = $null

if ($applied) {
    Write-Host 'UPGRADE APPLIED' -ForegroundColor Green
} else {
    Write-Host 'UPGRADE FAILED - nothing was changed. The error is shown above.' -ForegroundColor Red
    exit 1
}
