# Security Evaluation Fixtures

This directory contains **only clean control fixtures** used by `secpie-eval` to measure false-positive rates across SecPie's scanner packs.

## Safety Policy
- Zero raw secrets, tokens, or private keys on disk.
- Zero real or synthetic PII/PHI (no PAN, SSN, or MRN values) on disk.
- Zero raw invisible or bidirectional Unicode control characters on disk.
- All vulnerable red-team test inputs (including `SECPIE-SUP-001` bidi escape sequences and synthetic regulated identifiers) are constructed safely in memory inside `crates/secpie-eval/src/lib.rs` using Rust escape sequences.
