# SecPie Antigravity Plugin

Source-controlled Antigravity plugin exposing SecPie's 4 role agents, zero-egress security & layering rules, local setup skill, and native Rust MCP server (`secpie.exe mcp`).

Install or update into `%USERPROFILE%\.gemini\config\plugins\secpie` with:

```powershell
.\scripts\install-plugin.ps1
```

> **Note:** The `secpie-local` MCP server requires building `secpie-core\target\release\secpie.exe` first via `.\scripts\bootstrap-local.ps1`.
