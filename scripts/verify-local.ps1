$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$CoreDir = Join-Path $RepoRoot "secpie-core"
$StudioDir = Join-Path $RepoRoot "secpie-studio"
$ScriptsDir = $PSScriptRoot
$Failures = 0

Write-Host "=== SecPie Local Verification Suite ===" -ForegroundColor Cyan

# 1. PowerShell 5.1 syntax check for all scripts
foreach ($ps in (Get-ChildItem -Path $ScriptsDir -Filter "*.ps1")) {
    $tokens = $null
    $errors = $null
    [System.Management.Automation.Language.Parser]::ParseFile($ps.FullName, [ref]$tokens, [ref]$errors) | Out-Null
    if ($errors.Count -gt 0) {
        Write-Host "[FAIL] PS parse errors in $($ps.Name): $($errors -join '; ')" -ForegroundColor Red
        $Failures++
    } else {
        Write-Host "[OK]   PS 5.1 syntax: $($ps.Name)" -ForegroundColor Green
    }
}

# 2. JSON manifest, eval fixture & Tauri config validation
$jsonFiles = @(
    (Join-Path $CoreDir "models\models.manifest.json"),
    (Join-Path $CoreDir "rules\known_packages.local.json"),
    (Join-Path $CoreDir "evals\golden\baseline.json"),
    (Join-Path $CoreDir "evals\golden\agents\tasks.json"),
    (Join-Path $CoreDir "evals\golden\rag\queries.json"),
    (Join-Path $RepoRoot "secpie-clients\zed-acp-config\settings.json"),
    (Join-Path $RepoRoot "secpie-clients\vscode-extension\package.json"),
    (Join-Path $RepoRoot "secpie-clients\vscode-extension\tsconfig.json"),
    (Join-Path $RepoRoot "secpie-plugin\plugin.json"),
    (Join-Path $RepoRoot "secpie-plugin\mcp_config.json"),
    (Join-Path $StudioDir "package.json"),
    (Join-Path $StudioDir "tsconfig.json"),
    (Join-Path $StudioDir "src-tauri\tauri.conf.json"),
    (Join-Path $StudioDir "src-tauri\capabilities\default.json")
)
foreach ($jf in $jsonFiles) {
    try {
        Get-Content -Path $jf -Raw | ConvertFrom-Json | Out-Null
        Write-Host "[OK]   JSON valid: $jf" -ForegroundColor Green
    } catch {
        Write-Host "[FAIL] JSON invalid: $jf - $($_.Exception.Message)" -ForegroundColor Red
        $Failures++
    }
}

# 3. Rust workspace checks (when cargo is installed)
if (Get-Command cargo -ErrorAction SilentlyContinue) {
    Push-Location $CoreDir
    try {
        cargo test --workspace
        if ($LASTEXITCODE -ne 0) { $Failures++ }
        cargo clippy --workspace --all-targets -- -D warnings
        if ($LASTEXITCODE -ne 0) { $Failures++ }
        $SecPieExe = Join-Path $CoreDir "target\release\secpie.exe"
        if (Test-Path $SecPieExe) {
            & $SecPieExe eval --core-root $CoreDir --baseline (Join-Path $CoreDir "evals\golden\baseline.json")
            if ($LASTEXITCODE -ne 0) { $Failures++ }
        }
    } finally {
        Pop-Location
    }
} else {
    Write-Host "[SKIP] cargo not installed - run .\scripts\bootstrap-local.ps1 -InstallApps to compile, test, and run secpie eval." -ForegroundColor Yellow
}

# 4. Optional SecPie Studio frontend build (when node_modules exist)
if ((Test-Path (Join-Path $StudioDir "node_modules")) -and (Get-Command npm -ErrorAction SilentlyContinue)) {
    Push-Location $StudioDir
    try {
        npm run build
        if ($LASTEXITCODE -ne 0) { $Failures++ }
    } finally {
        Pop-Location
    }
} else {
    Write-Host "[SKIP] SecPie Studio node_modules not installed." -ForegroundColor DarkGray
}

# 5. Optional VS Code extension TypeScript build check (when node_modules exist)
$extDir = Join-Path $RepoRoot "secpie-clients\vscode-extension"
if ((Test-Path (Join-Path $extDir "node_modules")) -and (Get-Command npm -ErrorAction SilentlyContinue)) {
    Push-Location $extDir
    try {
        npm run compile
        if ($LASTEXITCODE -ne 0) { $Failures++ }
    } finally {
        Pop-Location
    }
} else {
    Write-Host "[SKIP] Optional VS Code extension node_modules not installed." -ForegroundColor DarkGray
}

if ($Failures -gt 0) {
    Write-Host "`nVerification completed with $Failures failure(s)." -ForegroundColor Red
    exit 1
}
Write-Host "`nAll available offline checks passed." -ForegroundColor Green
