<#
.SYNOPSIS
  Repeatable PostgreSQL backup for UpwardScoreboard on Windows (Docker Compose).
.EXAMPLE
  .\scripts\backup-db.ps1
  .\scripts\backup-db.ps1 -OutDir "D:\UpwardBackups" -Keep 30
#>
param(
  [string]$OutDir = ".\backups",
  [int]$Keep = 30,
  [string]$DbService = "db",
  [string]$DbUser = $(if ($env:POSTGRES_USER) { $env:POSTGRES_USER } else { "scoreboard" }),
  [string]$DbName = $(if ($env:POSTGRES_DB) { $env:POSTGRES_DB } else { "scoreboard" })
)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$sqlFile = Join-Path $OutDir "upward-scoreboard-$stamp.sql"
$zipFile = Join-Path $OutDir "upward-scoreboard-$stamp.zip"

Write-Host "Dumping PostgreSQL from docker compose service '$DbService' ($DbName)..."
docker compose exec -T $DbService pg_dump -U $DbUser --no-owner --no-privileges $DbName | Out-File -FilePath $sqlFile -Encoding utf8

if (-not (Test-Path $sqlFile) -or (Get-Item $sqlFile).Length -eq 0) {
  Remove-Item -Force -ErrorAction SilentlyContinue $sqlFile
  throw "Backup failed: SQL dump was empty."
}

Compress-Archive -Path $sqlFile -DestinationPath $zipFile -Force
Remove-Item -Force $sqlFile

$sizeKb = [Math]::Round((Get-Item $zipFile).Length / 1KB, 1)
Write-Host "Backup complete: $zipFile ($sizeKb KB)"

Get-ChildItem -Path $OutDir -Filter "upward-scoreboard-*.zip" |
  Sort-Object LastWriteTime -Descending |
  Select-Object -Skip $Keep |
  Remove-Item -Force -ErrorAction SilentlyContinue
