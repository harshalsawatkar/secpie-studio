# Security Policy

## Reporting a Vulnerability

Please **do not** open public issues for security vulnerabilities. Use **GitHub
Private Vulnerability Reporting** under the repository's **Security** tab.

We acknowledge valid reports within 48 hours and aim to release critical fixes
within 7 business days.

## Verifying Release Artifacts

Every tagged GitHub Release (`v*`) publishes:
- `SecPie.Studio_<version>_x64-setup.exe` (Windows NSIS installer, e.g. `SecPie.Studio_0.3.0_x64-setup.exe`) + `.sha256` checksum
- `secpie-windows-x64.zip` (portable CLI, agent YAML specs, baseline rules) + `.sha256`
- `secpie-studio-windows-x64.spdx.json` (Syft SPDX SBOM) + `.sha256`
- Free GitHub **SLSA Build Provenance** attestation (verify with `gh attestation verify`)

Example verification on Windows PowerShell:

```powershell
Get-FileHash .\SecPie.Studio_0.3.0_x64-setup.exe -Algorithm SHA256
gh attestation verify .\SecPie.Studio_0.3.0_x64-setup.exe --owner harshalsawatkar
```

## Security Design Guarantees

- **Zero external egress** by default (local inference & embeddings on `127.0.0.1` only, enforced by `validate_airgap_url` and Playwright zero-egress CI checks).
- **Per-window `canonical_jail` isolation** (`ws-<sha8>`) rejecting path traversal, UNC/`\\?\UNC\`, NTFS alternate data streams, and cross-workspace reads/writes.
- `#![forbid(unsafe_code)]` across all Rust crates except the isolated `secpie-sandbox` Win32 FFI boundary.
- Pre-flight PHI/PII/secret scrubbing (`secpie-scrub`) before every LLM prompt and memory write; zero secrets in WebView `localStorage`/`sessionStorage`.
- SHA-256 verification required before launching `.gguf` weights via `llama-server`, and strict tag/loopback validation for local Ollama (`127.0.0.1:11434`).
- Release builds are gated pre-publish by 4-layer testing (`cargo test`, Vitest, Playwright zero-egress UI E2E, and unmodified-binary `tauri-driver` native E2E) plus `cargo-deny`, Gitleaks, OSV-Scanner, and Opengrep.
