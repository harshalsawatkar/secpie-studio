# Optional Thin VS Code / VSCodium Extension

Use **stock Zed** (`../zed-acp-config/`) as the primary lightweight IDE (~250–350 MB RAM, no Node.js extension host). This extension exists purely as an optional secondary client for workflows that require VS Code or VSCodium.

- Contains **zero proprietary rules, scanners, triage logic, or model weights**.
- Strictly enforces loopback-only (`127.0.0.1` / `localhost` / `::1`) connections.
- Sends the CSPRNG session bearer token read from `secpie.tokenFile`.
- Uses a strict Content-Security-Policy with per-panel nonce inside the webview.

## Build
```powershell
cd h:\SGH\SecPie\secpie-clients\vscode-extension
npm install
npm run compile
```
Press `F5` in VS Code / VSCodium to launch an Extension Development Host.
