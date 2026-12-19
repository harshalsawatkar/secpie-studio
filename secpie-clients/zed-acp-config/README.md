# Stock Zed Configuration (Primary Local SecPie IDE)

Unforked **Zed** (native Rust + GPUI, ~250–350 MB RAM, no Node.js extension host) is the primary local SecPie IDE. It launches `secpie.exe` over **stdio** for both MCP tools and ACP agents—exposing **zero open TCP ports** for IDE↔Core communication.

## Setup
1. Run `.\scripts\bootstrap-local.ps1 -Profile rtx3080 -InstallApps` (or `-Profile laptop-cpu`).
2. Merge [settings.json](settings.json) into `%APPDATA%\Zed\settings.json`.
3. Stay **signed out** of Zed Cloud so all prompts stay strictly local.
4. Set `SECPIE_MODEL_PROFILE` to `local-cpu` on CPU-only machines (or update `env` per agent).
5. To use Zed's direct `llama-server` chat picker alongside ACP agents, set `OPENAI_API_KEY` to the contents of `secpie-core\data\llama.api_key`.

## Windows 11 Privacy Note
Windows 11 includes OS-level developer-tool diagnostics (`MissionControlAggregator.dll`). To minimize OS telemetry:
- Open **Windows Settings → Privacy & security → Diagnostics & feedback**.
- Set diagnostic data to **Required** (turn off optional diagnostic data).

## Verification
- Open Zed's Agent Panel → confirm **SecPie Frontend**, **SecPie UI/UX**, **SecPie Backend**, and **SecPie Architecture** appear.
- Verify `telemetry.diagnostics` and `telemetry.metrics` are both `false`.
- Disconnect Wi-Fi/Ethernet and confirm scanning, indexing, and agent chat continue offline.
