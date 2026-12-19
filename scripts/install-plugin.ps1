$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$SrcDir = Join-Path $RepoRoot "secpie-plugin"
$PluginRoot = Join-Path $env:USERPROFILE ".gemini\config\plugins"
$DestDir = Join-Path $PluginRoot "secpie"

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

New-Item -ItemType Directory -Force -Path $DestDir | Out-Null
Get-ChildItem -Path $DestDir -Force | Remove-Item -Recurse -Force
Copy-Item -Path (Join-Path $SrcDir "*") -Destination $DestDir -Recurse -Force

# Validate mcp_config.json parses cleanly
$mcpPath = Join-Path $DestDir "mcp_config.json"
if (Test-Path $mcpPath) {
    Get-Content -Path $mcpPath -Raw | ConvertFrom-Json | Out-Null
}

Write-Host "[OK] Installed SecPie plugin to $DestDir" -ForegroundColor Green
Write-Host "Manage in Antigravity: customization://secpie" -ForegroundColor Cyan
