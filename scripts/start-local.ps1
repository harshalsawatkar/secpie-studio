param(
    [ValidateSet("rtx3080", "laptop-cpu")]
    [string]$Profile = "rtx3080",
    [switch]$HighContext,
    [switch]$UseOllama,
    [switch]$EnableHttp,
    [int]$Port = 8080
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$CoreDir = Join-Path $RepoRoot "secpie-core"
$DataDir = Join-Path $CoreDir "data"
$ModelsDir = Join-Path $CoreDir "models"
$ApiKeyPath = Join-Path $DataDir "llama.api_key"
$SecPieExe = Join-Path $CoreDir "target\release\secpie.exe"

if (-not (Test-Path $SecPieExe)) {
    throw "secpie.exe not found at $SecPieExe. Run .\scripts\bootstrap-local.ps1 -Profile $Profile first."
}
if (-not (Test-Path $ApiKeyPath)) {
    throw "Missing CSPRNG API key at $ApiKeyPath. Run .\scripts\bootstrap-local.ps1 first."
}

$SessionToken = (Get-Content -Path $ApiKeyPath -Raw).Trim()

$env:SECPIE_ENV = "local"
$env:SECPIE_AIRGAP_MODE = "true"
$env:SECPIE_API_KEY_FILE = $ApiKeyPath
$env:SECPIE_SESSION_TOKEN = $SessionToken
$env:SECPIE_SQLITE_PATH = Join-Path $DataDir "secpie_local.db"
$env:SECPIE_WORKSPACE_ROOT = $RepoRoot
$env:SECPIE_AGENTS_DIR = Join-Path $CoreDir "agents"
$env:SECPIE_RULES_DIR = Join-Path $CoreDir "rules"
$env:SECPIE_MODELS_DIR = $ModelsDir
$env:SECPIE_PIPE_NAME = "secpie-local"

if ($UseOllama) {
    $env:SECPIE_MODEL_PROFILE = if ($Profile -eq "rtx3080") { "ollama-rtx3080" } else { "ollama-cpu" }
    $env:SECPIE_INFERENCE_URL = "http://127.0.0.1:11434/v1"
    $env:SECPIE_EMBEDDING_URL = "http://127.0.0.1:11434"
    Write-Host "Using optional Ollama backend at 127.0.0.1:11434 ($($env:SECPIE_MODEL_PROFILE))." -ForegroundColor Yellow
} else {
    $env:SECPIE_MODEL_PROFILE = if ($Profile -eq "rtx3080") { "local-rtx3080" } else { "local-cpu" }
    $env:SECPIE_INFERENCE_URL = "http://127.0.0.1:8081/v1"
    $env:SECPIE_EMBEDDING_URL = "http://127.0.0.1:8082/v1"

    $llama = Get-Command llama-server -ErrorAction SilentlyContinue
    if (-not $llama) {
        throw "llama-server not found in PATH. Run bootstrap-local.ps1 -InstallApps or pass -UseOllama."
    }

    $manifest = Join-Path $ModelsDir "models.manifest.json"
    & $SecPieExe verify-models --manifest $manifest --models-dir $ModelsDir
    if ($LASTEXITCODE -ne 0) {
        throw "Model SHA-256 verification failed. Aborting launch for security."
    }

    if ($Profile -eq "rtx3080") {
        $modelFile = Join-Path $ModelsDir "Qwen3.5-9B-Q4_K_M.gguf"
        $ngl = "99"
        $ctx = if ($HighContext) { "32768" } else { "16384" }
        $ctk = "q8_0"
        $ctv = if ($HighContext) { "q4_0" } else { "q8_0" }
    } else {
        $modelFile = Join-Path $ModelsDir "Qwen3.5-4B-Q4_K_M.gguf"
        $ngl = "0"
        $ctx = "8192"
        $ctk = "q8_0"
        $ctv = "q8_0"
    }

    $embedFile = Join-Path $ModelsDir "Qwen3-Embedding-0.6B-Q8_0.gguf"
    if (Test-Path $modelFile) {
        $chatArgs = @(
            "--model", $modelFile,
            "--host", "127.0.0.1",
            "--port", "8081",
            "--ctx-size", $ctx,
            "--gpu-layers", $ngl,
            "--parallel", "1",
            "--flash-attn", "on",
            "--cache-type-k", $ctk,
            "--cache-type-v", $ctv,
            "--api-key-file", $ApiKeyPath
        )
        Start-Process -FilePath $llama.Source -ArgumentList $chatArgs -WindowStyle Minimized
        Write-Host "[OK] Launched llama-server chat ($Profile, ctx=$ctx, K=$ctk, V=$ctv, ngl=$ngl) on 127.0.0.1:8081" -ForegroundColor Green
    } else {
        Write-Host "[WARN] Model file missing: $modelFile" -ForegroundColor Yellow
    }

    if (Test-Path $embedFile) {
        $embedArgs = @(
            "--model", $embedFile,
            "--embeddings",
            "--host", "127.0.0.1",
            "--port", "8082",
            "--ctx-size", "8192",
            "--gpu-layers", "0",
            "--api-key-file", $ApiKeyPath
        )
        Start-Process -FilePath $llama.Source -ArgumentList $embedArgs -WindowStyle Minimized
        Write-Host "[OK] Launched llama-server embeddings (CPU, -ngl 0) on 127.0.0.1:8082" -ForegroundColor Green
    }
}

& $SecPieExe status

if ($EnableHttp) {
    Write-Host "`nStarting SecPie Policy Gateway on http://127.0.0.1:$Port (bearer + Host/Origin guards active)..." -ForegroundColor Cyan
    & $SecPieExe serve --host 127.0.0.1 --port $Port
} else {
    Write-Host "`nStarting SecPie in pipe-only mode (zero open TCP ports). Stock Zed connects via stdio MCP/ACP." -ForegroundColor Cyan
    & $SecPieExe serve --pipe-only
}
