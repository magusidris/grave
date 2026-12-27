# Menyalakan layanan infrastruktur proyek Pusara di mesin lokal (tanpa Docker):
# PostgreSQL 18 proyek (cluster .local/pgdata, port 55432), PgBouncer (6432), Redis (6379).
# Tidak menyentuh cluster PostgreSQL global di port 5432.
# API, worker, dan web dijalankan terpisah: bun run dev:api, dev:worker, dev:web.

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$local = Join-Path $root ".local"
$logs = Join-Path $local "logs"
$pgData = Join-Path $local "pgdata"
New-Item -ItemType Directory -Force -Path $logs | Out-Null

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

function Wait-Port([int]$Port, [string]$Label, [int]$Seconds = 20) {
  for ($i = 0; $i -lt ($Seconds * 2); $i++) {
    if (Test-PortOpen $Port) { return }
    Start-Sleep -Milliseconds 500
  }
  throw "$Label tidak siap di port $Port setelah $Seconds detik. Cek log di $logs."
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
if (-not $pgBin -or -not (Test-Path (Join-Path $pgBin "pg_ctl.exe"))) {
  throw "PostgreSQL 18 tidak ditemukan. Set PUSARA_PG_BIN ke folder bin PostgreSQL, mis. 'C:\Program Files\PostgreSQL\18\bin'."
}
if (-not (Test-Path (Join-Path $pgData "PG_VERSION"))) {
  throw "Cluster proyek .local\pgdata belum ada. Lihat README bagian menyiapkan database lokal."
}

if (Test-PortOpen 55432) {
  Write-Host "[pg] sudah berjalan di 127.0.0.1:55432"
} else {
  # Output diarahkan ke file, bukan pipeline: postgres mewarisi handle stdout dan pipe PowerShell tidak akan tertutup.
  $pgCtlOut = Join-Path $logs "pgctl.out.log"
  $pgCtlErr = Join-Path $logs "pgctl.err.log"
  $pgCtlArgs = "-D `"$pgData`" -o `"-p 55432 -c listen_addresses=127.0.0.1`" -l `"$(Join-Path $logs 'postgres.log')`" start"
  $pgCtlProc = Start-Process -FilePath (Join-Path $pgBin "pg_ctl.exe") -ArgumentList $pgCtlArgs -WindowStyle Hidden -RedirectStandardOutput $pgCtlOut -RedirectStandardError $pgCtlErr -PassThru
  if (-not $pgCtlProc.WaitForExit(30000)) { throw "pg_ctl start tidak selesai dalam 30 detik. Cek $logs\pgctl.err.log." }
  if ($pgCtlProc.ExitCode -ne 0) { throw "pg_ctl start gagal (kode $($pgCtlProc.ExitCode)). Cek $logs\pgctl.err.log dan $logs\postgres.log." }
  Wait-Port 55432 "PostgreSQL"
  Write-Host "[pg] berjalan di 127.0.0.1:55432 (cluster proyek .local\pgdata)"
}

# --- PgBouncer (transaction pooling) -----------------------------------------
$pgbouncer = Join-Path $local "bin\pgbouncer\pgbouncer-1.26.2-windows-x86_64\pgbouncer.exe"
$pgbouncerIni = Join-Path $root "infra\pgbouncer\pgbouncer.local.ini"
$pgbouncerPid = Join-Path $local "pgbouncer.pid"
if (Test-PortOpen 6432) {
  Write-Host "[pgbouncer] sudah berjalan di 127.0.0.1:6432"
} else {
  if (-not (Test-Path $pgbouncer)) { throw "pgbouncer.exe tidak ada di $pgbouncer. Ekstrak PgBouncer 1.26 ke folder tersebut." }
  if (Test-Path $pgbouncerPid) { Remove-Item $pgbouncerPid -Force -ErrorAction SilentlyContinue }
  Start-Process -FilePath $pgbouncer -ArgumentList "`"$pgbouncerIni`"" -WorkingDirectory $root -WindowStyle Hidden
  Wait-Port 6432 "PgBouncer"
  Write-Host "[pgbouncer] berjalan di 127.0.0.1:6432 (transaction pooling)"
}

# --- Redis -------------------------------------------------------------------
$redisBin = $env:PUSARA_REDIS_BIN
if (-not $redisBin) {
  $candidate = "F:\laragon\bin\redis\redis-x64-5.0.14.1\redis-server.exe"
  if (Test-Path $candidate) { $redisBin = $candidate }
  else {
    $redisCmd = Get-Command redis-server -ErrorAction SilentlyContinue
    if ($redisCmd) { $redisBin = $redisCmd.Source }
  }
}
$redisConf = Join-Path $local "redis\redis.conf"
$redisPid = Join-Path $local "pids\redis.pid"
if (Test-PortOpen 6379) {
  Write-Host "[redis] sudah berjalan di 127.0.0.1:6379"
} else {
  if (-not $redisBin -or -not (Test-Path $redisBin)) {
    throw "redis-server tidak ditemukan. Set PUSARA_REDIS_BIN ke redis-server.exe (mis. dari Laragon)."
  }
  if (-not (Test-Path $redisConf)) { throw "Konfigurasi Redis proyek tidak ada di $redisConf." }
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $redisPid) | Out-Null
  $proc = Start-Process -FilePath $redisBin -ArgumentList "`"$redisConf`"" -WorkingDirectory (Split-Path -Parent $redisConf) -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logs "redis.out.log") -RedirectStandardError (Join-Path $logs "redis.err.log") -PassThru
  Set-Content -Path $redisPid -Value $proc.Id -Encoding ascii
  Wait-Port 6379 "Redis"
  Write-Host "[redis] berjalan di 127.0.0.1:6379"
}

Write-Host ""
Write-Host "Infrastruktur siap. Langkah berikutnya (terminal terpisah):"
Write-Host "  bun run dev:api      # http://127.0.0.1:4788"
Write-Host "  bun run dev:worker   # sapuan billing tiap 15 menit"
Write-Host "  bun run dev:web      # http://localhost:5173"
