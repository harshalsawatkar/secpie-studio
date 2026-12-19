# Contributing to SecPie Studio

Thanks for helping build a fast, lightweight, zero-egress local AI coding IDE.

## Pull Request Checklist

1. **Sign off every commit (DCO):** `git commit -s -m "feat: ..."`
2. **Respect license hygiene:** No CodeQL, no Semgrep Registry Rules, no OpenSSL C bindings, no Python inside `secpie-core/` or `secpie-studio/`.
3. **Follow mandatory coding standards (`secpie-core/rules/coding-best-practices.md`):**
   - Keep `#![forbid(unsafe_code)]` on every crate except `secpie-sandbox`.
   - Zero `.unwrap()`, `.expect()`, `todo!()`, or `unimplemented!()` outside `#[cfg(test)]` / `tests/`.
   - Strict TypeScript: zero `any`, `@ts-ignore`, `dangerouslySetInnerHTML`, or browser storage for secrets/PHI.
   - Zero hidden bidirectional or zero-width Unicode characters (`SECPIE-SUP-001`).
   - Keep functions cohesive (<=80 lines) and source files <=500 lines where practical.
4. **Never commit raw secrets, tokens, PAN/CVV, SSNs, or MRNs** in fixtures, tests, or logs.
5. **Run verification before opening a PR:**
   ```powershell
   .\scripts\verify-local.ps1
   ```
   All pull requests must pass `cargo fmt`, `cargo clippy -D warnings`, `cargo test`, `secpie eval --baseline`, `gitleaks`, `opengrep`, `osv-scanner`, `cargo-deny`, and `CodeRabbit` review.

## Anti-Tamper Note

Changes modifying `evals/golden/`, `rules/`, `deny.toml`, `crates/secpie-sandbox/`, or `models/models.manifest.json` require extra maintainer security review.
