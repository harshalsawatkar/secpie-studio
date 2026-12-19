# SecPie Mandatory Coding Best Practices (`best-practices` Pack)

All SecPie-authored code and reviewed diffs must satisfy these standards alongside the 4 security/architecture packs (`regulated-compliance`, `owasp-core`, `supply-chain-backdoor`, `modularization`).

## 1. Rust Standards
- **Zero production panics (`SECPIE-BP-001`):** Forbid `.unwrap()`, `.expect(`, `todo!(`, and `unimplemented!(` outside `#[cfg(test)]` modules or `tests/` directories.
- **Explicit error context:** Return `Result<T, E>` using `thiserror` domain errors, `?`, and `.map_err(...)` with actionable, secret-free context.
- **Memory safety:** Require `#![forbid(unsafe_code)]` in every crate except the isolated OS sandbox crate (`secpie-sandbox`).
- **Linear-time regexes:** Use Rust's `regex` crate (DFA/NFA linear-time guarantee) compiled once via `OnceLock`; never introduce backtracking regex engines.
- **Cohesive sizing (`SECPIE-BP-004`, `SECPIE-BP-005`):** Keep functions under 80 lines and source files under 500 lines (excluding `.json`, `.md`, and `.lock`).

## 2. TypeScript & Preact Standards
- **Strict typing (`SECPIE-BP-002`):** Enable `strict`, `noImplicitAny`, and `strictNullChecks`. Forbid `: any`, `as any`, `@ts-ignore`, and `@ts-nocheck`; narrow untrusted values with `unknown` and type guards.
- **No swallowed errors (`SECPIE-BP-006`):** Forbid empty `catch (...) {}` blocks; recover explicitly, propagate typed errors, or log redacted context.
- **DOM & storage hygiene:** Forbid raw `dangerouslySetInnerHTML` without a sanitized allowlist (`SECPIE-OWASP-002`). Never persist JWTs, tokens, PAN/CVV, or PHI/MRN in `localStorage` or `sessionStorage` (`SECPIE-PCI-002`).
- **Deterministic cleanup:** Always dispose timers (`clearTimeout`/`clearInterval`), `requestAnimationFrame` handles, WebGL buffers/programs/contexts, and DOM event listeners on unmount.
- **Cohesive sizing (`SECPIE-BP-004`, `SECPIE-BP-005`):** Keep components/functions under 80 lines and source modules under 500 lines.

## 3. Python Standards (External Scanned Repos Only)
SecPie core remains zero-Python; when scanning or patching external Python repositories:
- **No swallowed exceptions (`SECPIE-BP-003`):** Forbid bare `except:` and swallowed `except ...: pass` (inline or multiline). Catch specific exception types and handle or re-raise.
- **No dynamic execution (`SECPIE-SUP-002`):** Forbid `eval()` and `exec()` on untrusted, decoded, or obfuscated payloads.
- **Explicit types & resources:** Use typed function signatures (parameters and return types) and `with` context managers for files, sockets, locks, and database connections.

## 4. SQL, Security & Supply-Chain Hygiene
- **Parameterized queries (`SECPIE-OWASP-001`):** Forbid string-formatted or concatenated SQL queries.
- **Data masking & cryptography (`SECPIE-PCI-001`, `SECPIE-HIPAA-001`, `SECPIE-SEC-001`, `SECPIE-PCI-010`):** Scrub/mask secrets, PAN/CVV, SSNs, and PHI/MRN in logs, errors, traces, fixtures, and audit metadata; ban MD5/SHA-1 in favor of SHA-256/SHA-3.
- **Resilience:** Require idempotency keys, explicit timeouts, and circuit breakers on external financial or RPC calls.
- **Slopsquatting & backdoor guard (`SECPIE-SUP-001`, `SECPIE-SUP-003`, `SECPIE-SUP-004`):** Verify every new package with `secpie_check_package` before editing manifests, and reject hidden bidi/zero-width Unicode (`U+200B..U+200F`, `U+202A..U+202E`, `U+2060..U+2069`, `U+FEFF`, `U+E0000..U+E007F`).
- **Anti-tamper boundaries:** Agents and automated fix loops must never mutate `evals/golden/`, `rules/`, `deny.toml`, `crates/secpie-sandbox/`, or `models/models.manifest.json`.

## 5. Architecture & Testing
- **Clean layering (`SECPIE-ARCH-001`, `SECPIE-ARCH-002`, `SECPIE-ARCH-003`):** Enforce `Presentation -> Application/UseCase -> Domain -> Infrastructure`; block direct UI/API database driver imports, circular dependencies, and `>=40`-line copy-paste duplication.
- **Test coverage:** Add deterministic offline unit tests covering happy paths, failure/error paths, and security edge cases (boundary inputs, injection, tampering, and scrubbing).

## Rule ID Reference

| Rule ID | Severity | Check |
| --- | --- | --- |
| `SECPIE-BP-001` | Medium | Rust production `.unwrap()`, `.expect(`, `todo!(`, or `unimplemented!(` outside `#[cfg(test)]` / `tests/` |
| `SECPIE-BP-002` | Medium | TypeScript `: any`, `as any`, `@ts-ignore`, or `@ts-nocheck` |
| `SECPIE-BP-003` | Medium | Python bare `except:` or swallowed `except ...: pass` |
| `SECPIE-BP-004` | Low | Oversized function heuristic (`>80` lines between `fn`/`def`/`function` declarations) |
| `SECPIE-BP-005` | Low | Oversized source file (`>500` lines, skipping `.json`/`.md`/`.lock`) |
| `SECPIE-BP-006` | Medium | Empty `catch (...) {}` swallowed error block |
