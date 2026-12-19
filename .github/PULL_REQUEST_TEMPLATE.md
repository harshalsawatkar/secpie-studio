## Summary

<!-- What does this PR change and why? -->

## Verification Checklist

- [ ] Commits include DCO sign-off (`git commit -s`)
- [ ] Zero Python added in `secpie-core/` or `secpie-studio/`
- [ ] Zero CodeQL, Semgrep Registry Rules, or OpenSSL C bindings introduced
- [ ] `#![forbid(unsafe_code)]` preserved outside `secpie-sandbox`
- [ ] Zero `.unwrap()` / `.expect()` / `todo!` in prod Rust (`SECPIE-BP-001`) and zero `any` / `@ts-ignore` / `dangerouslySetInnerHTML` in TS (`SECPIE-BP-002`)
- [ ] Zero secrets, tokens, real PII/PHI, or hidden/bidi Unicode chars (`SECPIE-SUP-001`)
- [ ] `.\scripts\verify-local.ps1` and `secpie eval --baseline` pass locally
