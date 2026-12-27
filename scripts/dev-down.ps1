# Mematikan layanan infrastruktur proyek Pusara yang dinyalakan scripts/dev-up.ps1.
# Hanya menyentuh cluster PostgreSQL proyek (.local/pgdata) dan proses di port proyek.

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$local = Join-Path $root ".local"

function Test-PortOpen([int]$Port) {
  try {
    $client = [System.Net.Sockets.TcpClient]::new()
    $client.Connect("127.0.0.1", $Port)
    $client.Close()
    return $true
  } catch {
    return $false
  }
}

# --- PgBouncer ---------------------------------------------------------------
$pgbouncerPid = Join-Path $local "pgbouncer.pid"
if (Test-Path $pgbouncerPid) {
  $raw = (Get-Content $pgbouncerPid -Raw -ErrorAction SilentlyContinue)
  if ($raw -and $raw.Trim() -match '^\d+$') {
    $proc = Get-Process -Id ([int]$raw.Trim()) -ErrorAction SilentlyContinue
    if ($proc -and $proc.ProcessName -like "pgbouncer*") {
      Stop-Process -Id $proc.Id -Force
      Write-Host "[pgbouncer] dihentikan (PID $($proc.Id))"
    }
  }
  Remove-Item $pgbouncerPid -Force -ErrorAction SilentlyContinue
}
if (Test-PortOpen 6432) {
  Get-Process -Name "pgbouncer" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Write-Host "[pgbouncer] proses tersisa dihentikan"
}

# --- Redis -------------------------------------------------------------------
$redisPid = Join-Path $local "pids\redis.pid"
if (Test-Path $redisPid) {
  $raw = (Get-Content $redisPid -Raw -ErrorAction SilentlyContinue)
  if ($raw -and $raw.Trim() -match '^\d+$') {
    $proc = Get-Process -Id ([int]$raw.Trim()) -ErrorAction SilentlyContinue
    if ($proc -and $proc.ProcessName -like "redis*") {
      Stop-Process -Id $proc.Id -Force
      Write-Host "[redis] dihentikan (PID $($proc.Id))"
    }
  }
  Remove-Item $redisPid -Force -ErrorAction SilentlyContinue
} elseif (Test-PortOpen 6379) {
  $redisCli = $env:PUSARA_REDIS_CLI
  if (-not $redisCli) {
    $candidate = "F:\laragon\bin\redis\redis-x64-5.0.14.1\redis-cli.exe"
    if (Test-Path $candidate) { $redisCli = $candidate }
    else {
      $cmd = Get-Command redis-cli -ErrorAction SilentlyContinue
      if ($cmd) { $redisCli = $cmd.Source }
    }
  }
  if ($redisCli -and (Test-Path $redisCli)) {
    & $redisCli -h 127.0.0.1 -p 6379 shutdown nosave 2>$null | Out-Null
    Start-Sleep -Milliseconds 500
    Write-Host "[redis] dihentikan lewat redis-cli (port 6379)"
  } else {
    Write-Warning "[redis] masih berjalan di port 6379 dan redis-cli tidak ditemukan; matikan manual bila perlu."
  }
}

# --- PostgreSQL proyek -------------------------------------------------------
$pgBin = $env:PUSARA_PG_BIN
if (-not $pgBin) {
  $candidate = "F:\Program Files\PostgreSQL\18\bin"
  if (Test-Path (Join-Path $candidate "pg_ctl.exe")) { $pgBin = $candidate }
  else {
    $pgCtl = Get-Command pg_ctl -ErrorAction SilentlyContinue
    if ($pgCtl) { $pgBin = Split-Path -Parent $pgCtl.Source }
  }
}
$pgData = Join-Path $local "pgdata"
if ((Test-Path (Join-Path $pgData "postmaster.pid")) -and $pgBin) {
  & (Join-Path $pgBin "pg_ctl.exe") -D $pgData stop -m fast | Out-Null
  if ($LASTEXITCODE -eq 0) { Write-Host "[pg] cluster proyek .local\pgdata dihentikan" }
  else { Write-Warning "[pg] pg_ctl stop mengembalikan kode $LASTEXITCODE" }
} else {
  Write-Host "[pg] cluster proyek sudah tidak berjalan"
}
