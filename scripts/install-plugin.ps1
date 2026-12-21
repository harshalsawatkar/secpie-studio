$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$PluginRoot = Join-Path $env:USERPROFILE ".gemini\config\plugins"
$DestDir = Join-Path $PluginRoot "secpie"

$StudioPluginRes = Join-Path $env:LOCALAPPDATA "SecPie Studio\resources\secpie-plugin"
$SrcDir = Join-Path $RepoRoot "secpie-plugin"
if (-not (Test-Path (Join-Path $SrcDir "plugin.json")) -and (Test-Path (Join-Path $StudioPluginRes "plugin.json"))) {
    $SrcDir = $StudioPluginRes
}

if (-not (Test-Path (Join-Path $SrcDir "plugin.json"))) {
    throw "Missing plugin manifest at $SrcDir\plugin.json"
}

# Validate JSON parses cleanly before installing
$manifest = Get-Content -Path (Join-Path $SrcDir "plugin.json") -Raw | ConvertFrom-Json
if ($manifest.name -ne "secpie") {
    throw "Expected plugin name 'secpie', got '$($manifest.name)'"
}

# Check for name collisions in other plugin directories
if (Test-Path $PluginRoot) {
    foreach ($dir in (Get-ChildItem -Path $PluginRoot -Directory)) {
        if ($dir.Name -eq "secpie") { continue }
        $otherJson = Join-Path $dir.FullName "plugin.json"
        if (Test-Path $otherJson) {
            $other = Get-Content -Path $otherJson -Raw | ConvertFrom-Json
            if ($other.name -eq $manifest.name) {
                throw "Plugin name collision: '$($manifest.name)' already claimed by $($dir.FullName)"
            }
        }
    }
}

# Resolve real secpie.exe and core directories (dev build or NSIS installed bundle)
$StudioCoreRes = Join-Path $env:LOCALAPPDATA "SecPie Studio\resources\secpie-core"
$DevCoreDir = Join-Path $RepoRoot "secpie-core"
$DevExe = Join-Path $DevCoreDir "target\release\secpie.exe"
$BundledExe = Join-Path $StudioCoreRes "secpie.exe"

if (Test-Path $DevExe) {
    $SecpieExe = (Resolve-Path $DevExe).Path
    $CoreDir = (Resolve-Path $DevCoreDir).Path
    $WorkspaceRoot = (Resolve-Path $RepoRoot).Path
    $DataDir = Join-Path $CoreDir "data"
} elseif (Test-Path $BundledExe) {
    $SecpieExe = (Resolve-Path $BundledExe).Path
    $CoreDir = (Resolve-Path $StudioCoreRes).Path
    $WorkspaceRoot = $env:USERPROFILE
    $DataDir = Join-Path $env:LOCALAPPDATA "SecPieStudio\data"
} else {
    throw "Could not find secpie.exe at '$DevExe' or '$BundledExe'. Build secpie-core or install SecPie Studio first."
}

$AgentsDir = Join-Path $CoreDir "agents"
$RulesDir = Join-Path $CoreDir "rules"
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

$ApiKeyFile = Join-Path $DataDir "llama.api_key"
if (-not (Test-Path $ApiKeyFile)) {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
    } finally {
        $rng.Dispose()
    }
    $hex = -join ($bytes | ForEach-Object { $_.ToString("x2") })
    [System.IO.File]::WriteAllText($ApiKeyFile, $hex, [System.Text.Encoding]::ASCII)
}

$SqlitePath = Join-Path $DataDir "secpie_local.db"

New-Item -ItemType Directory -Force -Path $DestDir | Out-Null
Get-ChildItem -Path $DestDir -Force | Remove-Item -Recurse -Force
Copy-Item -Path (Join-Path $SrcDir "*") -Destination $DestDir -Recurse -Force

# Dynamically rewrite installed mcp_config.json with real local paths
$mcpPath = Join-Path $DestDir "mcp_config.json"
$mcpConfig = [ordered]@{
    mcpServers = [ordered]@{
        "secpie-local" = [ordered]@{
            command = $SecpieExe
            args = @("mcp")
            env = [ordered]@{
                SECPIE_ENV = "local"
                SECPIE_AIRGAP_MODE = "true"
                SECPIE_WORKSPACE_ROOT = $WorkspaceRoot
                SECPIE_AGENTS_DIR = $AgentsDir
                SECPIE_RULES_DIR = $RulesDir
                SECPIE_SQLITE_PATH = $SqlitePath
                SECPIE_API_KEY_FILE = $ApiKeyFile
            }
        }
    }
}
$mcpJson = $mcpConfig | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText($mcpPath, ($mcpJson + "`n"), [System.Text.Encoding]::UTF8)

# Validate mcp_config.json parses cleanly
Get-Content -Path $mcpPath -Raw | ConvertFrom-Json | Out-Null

Write-Host "[OK] Installed SecPie plugin to $DestDir" -ForegroundColor Green
Write-Host "Resolved secpie.exe: $SecpieExe" -ForegroundColor Cyan
Write-Host "Manage in Antigravity: customization://secpie" -ForegroundColor Cyan
