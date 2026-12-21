# SecPie Studio — Local Zero-Egress AI IDE (Open-Source Edition)

**SecPie Studio** is an ultra-lightweight, zero-Python, zero-egress **Editor-First CodeMirror 6 IDE** built in **Rust + Tauri v2 + `llama-server` / local Ollama**, designed to run smoothly on consumer GPUs (like an **RTX 3080 10 GB VRAM**) or CPU-only laptops alongside **Antigravity**, **stock Zed**, and an optional thin VSCodium/VS Code extension.

## Download

Grab the latest Windows installer directly from [GitHub Releases](https://github.com/harshalsawatkar/secpie-studio/releases/latest):
- **`SecPie.Studio_0.3.0_x64-setup.exe`** — all-in-one NSIS Editor-First installer (bundles `secpie.exe`, `secpie-plugin`, 4 agent specs, 5 rule packs, `models.manifest.json` & Zed ACP config; future tags follow `SecPie.Studio_<version>_x64-setup.exe`)
- **`secpie-windows-x64.zip`** — portable `secpie.exe` CLI, 4 agent specs, baseline rules
- Verify downloads using the attached `.sha256` files, SPDX SBOM, and `gh attestation verify`.

> **Windows SmartScreen note:** Current beta releases are unsigned (pending OSS code signing). Click **More info -> Run anyway** only after verifying the `.sha256` checksum and SLSA attestation from the release page:
> ```powershell
> Get-FileHash .\SecPie.Studio_0.3.0_x64-setup.exe -Algorithm SHA256
> gh attestation verify .\SecPie.Studio_0.3.0_x64-setup.exe --owner harshalsawatkar
> ```

## Hardware Sizing (Honest Local Benchmarks)

| Profile | Target Hardware | Model (`Apache-2.0` Q4_K_M) | Context | Est. RAM / VRAM |
|---|---|---|---|---|
| `local-rtx3080` | RTX 3080 (10 GB VRAM, 16 GB RAM) | `Qwen3.5-9B` + CPU `Qwen3-Embedding-0.6B` | `16K` (`32K` optional) | ~1 GB RAM / ~7.4-8.4 GB VRAM |
| `local-cpu` | CPU-only laptop (16 GB RAM) | `Qwen3.5-4B` + CPU `Qwen3-Embedding-0.6B` | `8K` | ~4-5.5 GB RAM |

> Native Windows DXGI + `nvidia-smi` multi-tier probing detects 10 GB RTX 3080 VRAM accurately (`<5 ms`), and Ollama 3-slot pairing uses sequential **Auto Stage Swap (`keep_alive: 0`)** on 10 GB GPUs.

## Highlights (`v0.3.0`)

- **Editor-First CodeMirror 6 IDE:** Opens straight into your workspace with multi-tab buffers, `Ctrl+P` Quick Open, inline `SECPIE-*` diagnostics, and a non-destructive `Ctrl+,` Setup & Preferences overlay.
- **Explicit Multi-Window Isolation:** Open each repository in its own dedicated Tauri v2 window (`ws-<sha8>`) with path-jailed isolation and zero cross-repo leakage.
- **1-Click Antigravity Plugin & Stock Zed ACP:** Install/repair the bundled Antigravity plugin (`secpie-plugin`) and verify live stdio MCP (`initialize` + `tools/list`), or backup and wire stock Zed with guided install.
- **Ollama Loopback & 3-Slot Configurator:** Strict `127.0.0.1:11434` loopback validation, local model discovery (`/api/tags`, `/api/ps`), and distinct Coding / Reviewer / Approver role pairing.
- **Zero Python Core & Hardened Security:** Single Rust binary (`secpie.exe`) with `#![forbid(unsafe_code)]` outside `secpie-sandbox`, pre-flight PHI/PII/secret scrubbing, hidden-Unicode (`SECPIE-SUP-001`) guard, AES-256-GCM DPAPI SQLite store, and append-only audit triggers.
- **4-Layer Automated Test Pyramid:** Rust unit & integration (`cargo test`), Preact component tests (`Vitest`), zero-egress browser UI E2E (`Playwright`), and real native binary E2E (`tauri-driver` + `WebdriverIO`).

## Community (Open Source) vs. Enterprise

| Capability | SecPie Studio (`Apache-2.0`) | SecPie Enterprise |
|---|---|---|
| Editor-First IDE, Multi-Window Isolation, Antigravity & Zed ACP | Included | Included |
| Local `llama-server` & Loopback Ollama 3-Slot Config | Included | Included + Multi-GPU `vLLM` HA |
| SQLite + FTS5 + cosine + AES-256-GCM | Local single-user | `PostgreSQL + pgvector` + Repo ACLs |
| Community Security, Backdoor & `SECPIE-BP-*` packs | Included | Full PCI-DSS 4.0, HIPAA, RBI, EU DORA evidence packs |
| Local CLI scan & eval | Included | Org-wide GHES, GitLab SM, Bitbucket DC & Jenkins gates |
| Identity & Compliance | Local loopback | OIDC/SAML/SCIM SSO, RBAC, SOC 2 / ISO 42001 templates |

## Build & Test From Source

```powershell
.\scripts\bootstrap-local.ps1 -Profile rtx3080 -InstallApps
.\scripts\verify-local.ps1

cd secpie-studio
npm install
npm run test:unit
$env:PLAYWRIGHT_CHANNEL = "msedge"; npm run test:ui
npx tauri icon ..\secpie-plugin\assets\logo.svg
npm run tauri build
```

## License

Apache License 2.0 (see `LICENSE` and `NOTICE`). Contributions require DCO sign-off (`git commit -s`).
