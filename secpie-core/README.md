# SecPie Core (Zero-Python Rust Workspace)

Hardened, ultra-lightweight, zero-egress backend for **SecPie** built as a single native Rust binary (`secpie.exe`, ~10–25 MB RSS idle) with `#![forbid(unsafe_code)]` across every crate except the isolated `secpie-sandbox` Win32 FFI boundary.

## Architecture Crates
- `secpie-types` — shared config, dual local (`llama-server` / optional Ollama) & enterprise (`vLLM`) profiles, SARIF 2.1.0 serializer
- `secpie-sandbox` — **only crate with Win32 FFI**: canonical path jail, user-SID Named Pipe DACL, Windows Job Objects, DPAPI key sealing
- `secpie-scrub` — ReDoS-proof linear-time `regex` + Luhn PAN/CVV/SSN/MRN/secret scrubber & SHA-256 prompt digest
- `secpie-store` — bundled SQLite + FTS5 + float32 cosine RRF + pure-Rust AES-256-GCM field encryption + append-only `audit_events` triggers
- `secpie-scanner` — 4 consolidated P0 packs (`regulated-compliance`, `owasp-core`, `supply-chain-backdoor`, `modularization`) + `tree-sitter` AST + isolated optional `opengrep` / `gitleaks` / `osv-scanner` subprocesses
- `secpie-indexer` — `tree-sitter` cAST structural chunker + incremental SHA-256 indexing + ADR loader
- `secpie-llm` — air-gap-validated `rustls` OpenAI-compatible client (`llama-server` primary + optional Ollama + vLLM) + `.gguf` SHA-256 verification
- `secpie-agent` — declarative YAML role loop loading `agents/*.yaml` with allowlists, scrubbed tool outputs, diff-only writes, and `post_edit_hooks`
- `secpie-gateway` — `axum` Policy Gateway with DNS-rebinding `Host` guard, CSRF `Origin` rejection, constant-time CSPRNG Bearer auth, and fail-closed RBAC in `pilot`/`prod`
- `secpie-protocols` — zero-extra-dependency stdio JSON-RPC 2.0 MCP server & ACP bridge
- `secpie-cli` — `secpie.exe` (`serve`, `mcp`, `acp`, `scan`, `index`, `verify-models`, `status`)

## Quick Start (After `bootstrap-local.ps1 -InstallApps`)
```powershell
cd h:\SGH\SecPie\secpie-core
cargo test --workspace
cargo build --release --bin secpie
.\target\release\secpie.exe scan --path .
.\target\release\secpie.exe status
```

## Enterprise Edition
Multi-user `PostgreSQL + pgvector`, `vLLM` HA clusters, SSO/RBAC, and regulated compliance evidence packs live in the separate **SecPie Enterprise** repository.
