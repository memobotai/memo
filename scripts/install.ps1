$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = "SilentlyContinue"

$MemoRoot = Join-Path $HOME ".memo"
$MemoApp = Join-Path $MemoRoot "app"
$MemoBin = Join-Path $MemoRoot "bin"
$MemoCommand = Join-Path $MemoBin "memo.cmd"
$Repository = "https://github.com/memobotai/memo.git"
$MemoReleasesUrl = if ($env:MEMO_RELEASES_URL) { $env:MEMO_RELEASES_URL } else { "https://github.com/memobotai/memo/releases/latest/download" }
$MemoArch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
$MemoDesktopBundle = "Memo-win32-$MemoArch"
$MemoDesktopAsset = "memo-desktop-win32-$MemoArch.zip"

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  throw "Git is required. Install Git, then run this installer again."
}

if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
  Write-Host "Installing uv..."
  Invoke-RestMethod https://astral.sh/uv/install.ps1 | Invoke-Expression
  $env:Path = "$HOME\.local\bin;$env:Path"
}

if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
  Write-Host "Installing pnpm..."
  Invoke-WebRequest https://get.pnpm.io/install.ps1 -UseBasicParsing | Invoke-Expression
  $env:PNPM_HOME = Join-Path $env:LOCALAPPDATA "pnpm"
  $env:Path = "$env:PNPM_HOME;$env:Path"
}

New-Item -ItemType Directory -Force $MemoRoot, $MemoBin | Out-Null

Write-Host "Downloading Memo desktop..."
$MemoDesktopArchive = Join-Path $env:TEMP "memo-desktop-$PID.zip"
try {
  Invoke-WebRequest -UseBasicParsing -Uri "$MemoReleasesUrl/$MemoDesktopAsset" -OutFile $MemoDesktopArchive
  $MemoDesktopPath = Join-Path $MemoBin $MemoDesktopBundle
  if (Test-Path $MemoDesktopPath) {
    Remove-Item -LiteralPath $MemoDesktopPath -Recurse -Force
  }
  Expand-Archive -LiteralPath $MemoDesktopArchive -DestinationPath $MemoBin -Force
  if (-not (Test-Path (Join-Path $MemoDesktopPath "Memo.exe"))) {
    throw "Could not install the Memo desktop app from GitHub."
  }
} finally {
  Remove-Item -LiteralPath $MemoDesktopArchive -Force -ErrorAction SilentlyContinue
}

if (Test-Path (Join-Path $MemoApp ".git")) {
  git -C $MemoApp fetch --tags origin
  git -C $MemoApp pull --ff-only
} elseif (Test-Path $MemoApp) {
  throw "$MemoApp exists but is not a Git checkout. Move it aside and retry."
} else {
  git clone $Repository $MemoApp
}

Push-Location $MemoApp
try {
  uv sync --locked
  pnpm install --frozen-lockfile
  # Build TUI and sandbox dependencies
  cd apps\tui
  pnpm install --frozen-lockfile
  cd ..\sandbox
  pnpm install --frozen-lockfile
  cd ..
} finally {
  Pop-Location
}

@"
@echo off
setlocal
set "MEMO_APP=$MemoApp"
if /I "%~1"=="desktop" (
  shift
  node "%MEMO_APP%\scripts\launch-desktop.mjs" %*
  exit /b
)
if /I "%~1"=="uninstall" (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%MEMO_APP%\scripts\uninstall.ps1"
  exit /b
)
cd /d "%MEMO_APP%"
uv run memo %*
"@ | Set-Content -LiteralPath $MemoCommand -Encoding ascii

$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
$UserEntries = @($UserPath -split ";" | Where-Object { $_ })
if ($UserEntries -notcontains $MemoBin) {
  [Environment]::SetEnvironmentVariable("Path", ((@($UserEntries) + $MemoBin) -join ";"), "User")
}
if (($env:Path -split ";") -notcontains $MemoBin) {
  $env:Path = "$MemoBin;$env:Path"
}

& (Join-Path $MemoApp "scripts\install-start-menu.ps1") `
  -Executable $MemoCommand `
  -WorkingDirectory $MemoApp `
  -Arguments "desktop" `
  -Icon (Join-Path $MemoApp "apps\desktop\assets\memo-icon.ico") `
  -UninstallScript (Join-Path $MemoApp "scripts\uninstall.ps1") `
  -DisplayVersion ((Get-Content (Join-Path $MemoApp "package.json") -Raw | ConvertFrom-Json).version)

$ServiceChoice = $env:MEMO_ENABLE_GATEWAY_SERVICE
if ([string]::IsNullOrWhiteSpace($ServiceChoice)) {
  $ServiceChoice = Read-Host "Start the Memo gateway automatically when you sign in? [y/N]"
}
if ($ServiceChoice -match "^(1|y|yes)$") {
  uv run memo gateway service enable
  if ($LASTEXITCODE -ne 0) {
    throw "Could not enable the Memo gateway auto-start task."
  }
} else {
  Write-Host "Gateway auto-start was not enabled. Run 'memo gateway service enable' later."
}

Write-Host "Memo installed in $MemoApp and added to PATH."
Write-Host "Memo is available in the Start menu and as 'memo' in a new terminal."
Write-Host "The Start menu shortcut (or 'memo desktop') opens the installed desktop app."
