param(
    [ValidateSet("rtx3080", "laptop-cpu")]
    [string]$Profile = "rtx3080",
    [switch]$HighContext,
    [switch]$InstallApps,
    [switch]$SkipBuild,
    [switch]$SkipModelVerify
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$CoreDir = Join-Path $RepoRoot "secpie-core"
$DataDir = Join-Path $CoreDir "data"
$ModelsDir = Join-Path $CoreDir "models"

Write-Host "=== SecPie Local Bootstrap (Profile: $Profile) ===" -ForegroundColor Cyan

# Ensure local data & models folders exist
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
New-Item -ItemType Directory -Force -Path $ModelsDir | Out-Null

# Tool discovery
$tools = @("rustc", "cargo", "cl", "zed", "llama-server", "nvidia-smi", "opengrep", "gitleaks", "osv-scanner", "ollama", "codium", "code")
$status = @{}
foreach ($t in $tools) {
    $cmd = Get-Command $t -ErrorAction SilentlyContinue
    if ($cmd) {
        $status[$t] = $cmd.Source
        Write-Host ("[OK]      {0,-14} -> {1}" -f $t, $cmd.Source) -ForegroundColor Green
    } else {
        $status[$t] = $null
        Write-Host ("[MISSING] {0}" -f $t) -ForegroundColor Yellow
    }
}

if ($InstallApps) {
    Write-Host "`n--- Installing missing core tools via winget ---" -ForegroundColor Cyan
    if (-not $status["cargo"]) {
        winget install --id Rustlang.Rustup -e --accept-source-agreements --accept-package-agreements
        if ($LASTEXITCODE -ne 0) { throw "winget failed installing Rustlang.Rustup" }
    }
    if (-not $status["cl"]) {
        Write-Host "Installing Visual Studio 2022 Build Tools (Desktop C++ workload needed for bundled SQLite & tree-sitter)..." -ForegroundColor Yellow
        winget install --id Microsoft.VisualStudio.2022.BuildTools -e --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended" --accept-source-agreements --accept-package-agreements
        if ($LASTEXITCODE -ne 0) { throw "winget failed installing VS Build Tools" }
    }
    if (-not $status["zed"]) {
        winget install --id ZedIndustries.Zed -e --accept-source-agreements --accept-package-agreements
        if ($LASTEXITCODE -ne 0) { throw "winget failed installing Zed" }
    }
    if (-not $status["llama-server"]) {
        Write-Host "Installing llama.cpp release binary (CUDA for rtx3080, CPU/Vulkan for laptop-cpu)..." -ForegroundColor Yellow
        winget install --id ggml.llamacpp -e --accept-source-agreements --accept-package-agreements
        if ($LASTEXITCODE -ne 0) {
            Write-Host "Note: If ggml.llamacpp is unavailable via winget, download the CUDA/CPU build manually from https://github.com/ggml-org/llama.cpp/releases" -ForegroundColor Yellow
        }
    }
} else {
    Write-Host "`nTip: Re-run with -InstallApps to install missing Rust, C++ Build Tools, Zed, and llama.cpp." -ForegroundColor DarkGray
}

# Generate locked-down CSPRNG API key file for llama-server / optional HTTP gateway
$ApiKeyPath = Join-Path $DataDir "llama.api_key"
if (-not (Test-Path $ApiKeyPath)) {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $rng.Dispose()
    $token = ([System.BitConverter]::ToString($bytes)).Replace("-", "").ToLower()
    Set-Content -Path $ApiKeyPath -Value $token -NoNewline -Encoding Ascii
    icacls $ApiKeyPath /inheritance:r /grant:r "$($env:USERNAME):(R,W)" | Out-Null
    Write-Host "[OK] Created current-user-only CSPRNG API key at $ApiKeyPath" -ForegroundColor Green
}

# Write .env.local matching the selected profile
$modelProfile = if ($Profile -eq "rtx3080") { "local-rtx3080" } else { "local-cpu" }
$envLines = @(
    "SECPIE_ENV=local"
    "SECPIE_AIRGAP_MODE=true"
    "SECPIE_MODEL_PROFILE=$modelProfile"
    "SECPIE_INFERENCE_URL=http://127.0.0.1:8081/v1"
    "SECPIE_EMBEDDING_URL=http://127.0.0.1:8082/v1"
    "SECPIE_API_KEY_FILE=$($ApiKeyPath -replace '\\', '/')"
    "SECPIE_SQLITE_PATH=$((Join-Path $DataDir 'secpie_local.db') -replace '\\', '/')"
    "SECPIE_WORKSPACE_ROOT=$($RepoRoot -replace '\\', '/')"
    "SECPIE_AGENTS_DIR=$((Join-Path $CoreDir 'agents') -replace '\\', '/')"
    "SECPIE_RULES_DIR=$((Join-Path $CoreDir 'rules') -replace '\\', '/')"
    "SECPIE_MODELS_DIR=$($ModelsDir -replace '\\', '/')"
    "SECPIE_PIPE_NAME=secpie-local"
)
if ($HighContext) {
    $envLines += "SECPIE_HIGH_CONTEXT=true"
}
$EnvLocalPath = Join-Path $CoreDir ".env.local"
Set-Content -Path $EnvLocalPath -Value $envLines -Encoding Utf8
Write-Host "[OK] Wrote $EnvLocalPath" -ForegroundColor Green

# Build release binary when cargo is available
if (-not $SkipBuild -and (Get-Command cargo -ErrorAction SilentlyContinue)) {
    Push-Location $CoreDir
    try {
        Write-Host "`n--- Building secpie.exe (release) ---" -ForegroundColor Cyan
        cargo build --release --bin secpie
        if ($LASTEXITCODE -ne 0) { throw "cargo build failed" }
        Write-Host "[OK] Built $(Join-Path $CoreDir 'target\release\secpie.exe')" -ForegroundColor Green
    } finally {
        Pop-Location
    }
} elseif (-not $SkipBuild) {
    Write-Host "[SKIP] cargo not yet installed; build secpie.exe after installing Rust + VS C++ Build Tools." -ForegroundColor Yellow
}

# Verify SHA-256 digests of downloaded .gguf weights
$SecPieExe = Join-Path $CoreDir "target\release\secpie.exe"
$ManifestPath = Join-Path $ModelsDir "models.manifest.json"
if (-not $SkipModelVerify -and (Test-Path $SecPieExe) -and (Test-Path $ManifestPath)) {
    Write-Host "`n--- Verifying GGUF SHA-256 manifest ---" -ForegroundColor Cyan
    & $SecPieExe verify-models --manifest $ManifestPath --models-dir $ModelsDir
} else {
    Write-Host "`nDownload your Apache-2.0 GGUF files listed in $ManifestPath into $ModelsDir, then populate their sha256 digests." -ForegroundColor DarkGray
}
