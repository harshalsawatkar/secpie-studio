# SecPie Rule Packs (Clean-Room Authored)

All rules in this directory are authored by SecPie under clean commercial licensing:
- **Zero CodeQL** queries.
- **Zero Semgrep Registry Rules** (Semgrep Rules License v1.0 forbids competing commercial use).
- Optional external **Opengrep (`LGPL-2.1`)**, **Gitleaks (`MIT`)**, and **OSV-Scanner (`Apache-2.0`)** run strictly as isolated subprocesses inside Windows Job Objects.

## 4 Consolidated P0 Packs
1. `regulated-compliance` — PCI-DSS 4.0 & HIPAA §164.312 (`SECPIE-PCI-*`, `SECPIE-HIPAA-*`, `SECPIE-SEC-*`)
2. `owasp-core` — OWASP Top 10 API & Web (`SECPIE-OWASP-*`)
3. `supply-chain-backdoor` — Slopsquatting Guard & Hidden Unicode / Obfuscated Backdoors (`SECPIE-SUP-*`)
4. `modularization` — Layering Hierarchy, Cyclic Imports & Duplication (`SECPIE-ARCH-*`)
