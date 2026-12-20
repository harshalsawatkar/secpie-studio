# SecPie Studio — Local Zero-Egress AI IDE (Open-Source Edition)

**SecPie Studio** is a lightweight, zero-Python, zero-egress local AI coding workspace built in **Rust + Tauri v2 + `llama-server`**, designed to run smoothly on consumer GPUs (like an **RTX 3080 10 GB VRAM**) or CPU-only laptops alongside **stock Zed** (and an optional thin VSCodium/VS Code extension).

## Download

Grab the latest Windows installer directly from [GitHub Releases](https://github.com/harshalsawatkar/secpie-studio/releases/latest):
- **`SecPie.Studio_0.2.3_x64-setup.exe`** — all-in-one NSIS Setup Wizard & Control Center (bundles `secpie.exe`, 4 agent specs, 5 rule packs, `models.manifest.json` & Zed ACP config; future tags follow `SecPie.Studio_<version>_x64-setup.exe`)
- **`secpie-windows-x64.zip`** — portable `secpie.exe` CLI, 4 agent specs, baseline rules
- Verify downloads using the attached `.sha256` files, SPDX SBOM, and `gh attestation verify`.

> **Windows SmartScreen note:** Current beta releases are unsigned (pending OSS code signing). Click **More info → Run anyway** only after verifying the `.sha256` checksum and SLSA attestation from the release page:
> ```powershell
> Get-FileHash .\SecPie.Studio_0.2.3_x64-setup.exe -Algorithm SHA256
> gh attestation verify .\SecPie.Studio_0.2.3_x64-setup.exe --owner harshalsawatkar
> ```

## Hardware Sizing (Honest Local Benchmarks)

| Profile | Target Hardware | Model (`Apache-2.0` Q4_K_M) | Context | Est. RAM / VRAM |
|---|---|---|---|---|
| `local-rtx3080` | RTX 3080 (10 GB VRAM, 16 GB RAM) | `Qwen3.5-9B` + CPU `Qwen3-Embedding-0.6B` | `16K` (`32K` optional) | ~1 GB RAM / ~7.4–8.4 GB VRAM |
| `local-cpu` | CPU-only laptop (16 GB RAM) | `Qwen3.5-4B` + CPU `Qwen3-Embedding-0.6B` | `8K` | ~4–5.5 GB RAM |

> 4-bit quantized 9B models deliver fast private iteration and strong tool calling on 10 GB VRAM, though they do not match frontier cloud models on massive cross-repo rewrites.

## Highlights

- **Zero Python Core:** Single Rust binary (`secpie.exe`, ~10–25 MB RSS idle) with `#![forbid(unsafe_code)]` outside `secpie-sandbox`.
- **Hardened Local Security:** Pre-flight Luhn PAN/PHI/secret scrubber, hidden-Unicode rules-file backdoor detection, offline slopsquatting guard, AES-256-GCM DPAPI-sealed SQLite store, append-only audit triggers, Windows Job Objects, DNS-rebinding & CSRF guards.
- **4 Declarative Agents:** `frontend-expert`, `ui-ux-agent`, `backend-expert`, and `architecture-agent` over stdio MCP/ACP (works with stock Zed and Antigravity).
- **4-Pillar Golden Evals & Bounded Self-Fix Loop:** `secpie eval --baseline` plus anti-tamper `max_iterations=3` memory-backed autofix staging.

## Community (Open Source) vs. Enterprise

| Capability | SecPie Studio (`Apache-2.0`) | SecPie Enterprise |
|---|---|---|
| Single-user Setup Wizard, Zed ACP/MCP, Control Center | Included | Included |
| Local `llama-server` / optional Ollama | Included | Included + Multi-GPU `vLLM` HA |
| SQLite + FTS5 + cosine + AES-256-GCM | Local single-user | `PostgreSQL + pgvector` + Repo ACLs |
| Community Security, Backdoor & `SECPIE-BP-*` packs | Included | Full PCI-DSS 4.0, HIPAA, RBI, EU DORA evidence packs |
| Local CLI scan & eval | Included | Org-wide GHES, GitLab SM, Bitbucket DC & Jenkins gates |
| Identity & Compliance | Local loopback | OIDC/SAML/SCIM SSO, RBAC, SOC 2 / ISO 42001 templates |

## Build From Source

```powershell
.\scripts\bootstrap-local.ps1 -Profile rtx3080 -InstallApps
.\scripts\verify-local.ps1

cd secpie-studio
npm install
npx tauri icon ..\secpie-plugin\assets\logo.svg
npm run tauri build
```

## License

Apache License 2.0 (see `LICENSE` and `NOTICE`). Contributions require DCO sign-off (`git commit -s`).
