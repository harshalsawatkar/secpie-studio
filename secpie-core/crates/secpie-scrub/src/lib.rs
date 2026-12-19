#![forbid(unsafe_code)]
//! Deterministic, ReDoS-proof pre-flight PHI, PII, and secret scrubber.
//!
//! Uses Rust's linear-time automata `regex` crate (no backtracking).

use regex::{Captures, Regex};
use secpie_types::ChatMessage;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::sync::OnceLock;

struct StaticRule {
    entity_type: &'static str,
    regex: Regex,
    replacement: &'static str,
}

fn static_rules() -> &'static [StaticRule] {
    static RULES: OnceLock<Vec<StaticRule>> = OnceLock::new();
    RULES.get_or_init(|| {
        vec![
            StaticRule {
                entity_type: "PRIVATE_KEY",
                regex: Regex::new(
                    r"(?s)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?-----END [A-Z0-9 ]*PRIVATE KEY-----",
                )
                .unwrap(),
                replacement: "[REDACTED_PRIVATE_KEY]",
            },
            StaticRule {
                entity_type: "AWS_ACCESS_KEY",
                regex: Regex::new(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b").unwrap(),
                replacement: "[REDACTED_AWS_KEY]",
            },
            StaticRule {
                entity_type: "GITHUB_TOKEN",
                regex: Regex::new(
                    r"\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b",
                )
                .unwrap(),
                replacement: "[REDACTED_GITHUB_TOKEN]",
            },
            StaticRule {
                entity_type: "STRIPE_KEY",
                regex: Regex::new(r"\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b").unwrap(),
                replacement: "[REDACTED_PAYMENT_KEY]",
            },
            StaticRule {
                entity_type: "JWT",
                regex: Regex::new(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b")
                    .unwrap(),
                replacement: "[REDACTED_JWT]",
            },
            StaticRule {
                entity_type: "GENERIC_SECRET",
                regex: Regex::new(
                    r#"(?i)\b(api_?key|secret_?key|access_?token|password|passwd)\s*[:=]\s*['"]?([A-Za-z0-9_\-./+=]{8,})['"]?"#,
                )
                .unwrap(),
                replacement: "${1}=[REDACTED_SECRET]",
            },
            StaticRule {
                entity_type: "PHI_SSN",
                // Note: Rust `regex` omits look-around; validate disallowed prefixes in callback helper.
                regex: Regex::new(r"\b\d{3}-\d{2}-\d{4}\b").unwrap(),
                replacement: "[REDACTED_SSN]",
            },
            StaticRule {
                entity_type: "PHI_MRN",
                regex: Regex::new(
                    r"(?i)\b(mrn|medical[_\s-]?record(?:[_\s-]?number)?)\s*[:=#]?\s*([A-Z0-9-]{6,14})\b",
                )
                .unwrap(),
                replacement: "${1}=[REDACTED_MRN]",
            },
            StaticRule {
                entity_type: "PCI_CVV",
                regex: Regex::new(r#"(?i)\b(cvv|cvc|security_code)\s*[:=]\s*['"]?\d{3,4}['"]?"#)
                    .unwrap(),
                replacement: "${1}=[REDACTED_CVV]",
            },
        ]
    })
}

fn pan_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\b(?:\d[ -]?){13,19}\b").unwrap())
}

fn is_valid_ssn(raw: &str) -> bool {
    let mut parts = raw.split('-');
    let (Some(a), Some(b), Some(c)) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    if a == "000" || a == "666" || a.starts_with('9') {
        return false;
    }
    b != "00" && c != "0000"
}

pub fn passes_luhn(digits: &str) -> bool {
    if !(13..=19).contains(&digits.len()) || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let mut total: u32 = 0;
    for (idx, b) in digits.bytes().rev().enumerate() {
        let mut val = (b - b'0') as u32;
        if idx % 2 == 1 {
            val *= 2;
            if val > 9 {
                val -= 9;
            }
        }
        total += val;
    }
    total.is_multiple_of(10)
}

#[derive(Debug, Clone)]
pub struct ScrubResult {
    pub text: String,
    pub counts: BTreeMap<String, usize>,
}

impl ScrubResult {
    pub fn total_redactions(&self) -> usize {
        self.counts.values().sum()
    }
}

pub fn scrub_text(input: &str) -> ScrubResult {
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut current = input.to_string();

    for rule in static_rules() {
        let mut hits = 0usize;
        if rule.entity_type == "PHI_SSN" {
            let replaced = rule.regex.replace_all(&current, |caps: &Captures<'_>| {
                let matched = &caps[0];
                if is_valid_ssn(matched) {
                    hits += 1;
                    rule.replacement.to_string()
                } else {
                    matched.to_string()
                }
            });
            if hits > 0 {
                current = replaced.into_owned();
                *counts.entry(rule.entity_type.to_string()).or_insert(0) += hits;
            }
        } else {
            let replaced = rule.regex.replace_all(&current, |caps: &Captures<'_>| {
                hits += 1;
                let mut out = String::new();
                caps.expand(rule.replacement, &mut out);
                out
            });
            if hits > 0 {
                current = replaced.into_owned();
                *counts.entry(rule.entity_type.to_string()).or_insert(0) += hits;
            }
        }
    }

    let mut pan_hits = 0usize;
    let pan_replaced = pan_regex().replace_all(&current, |caps: &Captures<'_>| {
        let raw = &caps[0];
        let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
        if passes_luhn(&digits) {
            pan_hits += 1;
            "[REDACTED_PAN]".to_string()
        } else {
            raw.to_string()
        }
    });
    if pan_hits > 0 {
        current = pan_replaced.into_owned();
        *counts.entry("PCI_PAN".to_string()).or_insert(0) += pan_hits;
    }

    ScrubResult {
        text: current,
        counts,
    }
}

pub fn scrub_messages(messages: &[ChatMessage]) -> (Vec<ChatMessage>, BTreeMap<String, usize>) {
    let mut total: BTreeMap<String, usize> = BTreeMap::new();
    let mut out = Vec::with_capacity(messages.len());

    for msg in messages {
        let res = scrub_text(&msg.content);
        for (k, v) in res.counts {
            *total.entry(k).or_insert(0) += v;
        }
        out.push(ChatMessage {
            role: msg.role.clone(),
            content: res.text,
        });
    }
    (out, total)
}

pub fn hash_prompt(messages: &[ChatMessage]) -> String {
    let canonical = serde_json::to_string(messages).unwrap_or_default();
    let mut hasher = Sha256::new();
    hasher.update(canonical.as_bytes());
    hex::encode(hasher.finalize())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_pan_ssn_and_tokens() {
        let pat = format!("{}_{}", "ghp", "1234567890abcdefghijklmnopqrstuv");
        let input = format!("SSN 123-45-6789 token {pat} card 4532-0151-1283-0366 mrn: AB123456");
        let res = scrub_text(&input);
        assert!(!res.text.contains("123-45-6789"));
        assert!(!res.text.contains(&pat));
        assert!(!res.text.contains("4532-0151-1283-0366"));
        assert!(res.text.contains("[REDACTED_SSN]"));
        assert!(res.text.contains("[REDACTED_GITHUB_TOKEN]"));
        assert!(res.text.contains("[REDACTED_PAN]"));
        assert!(res.text.contains("[REDACTED_MRN]"));
        assert_eq!(res.counts.get("PHI_SSN"), Some(&1));
        assert_eq!(res.counts.get("GITHUB_TOKEN"), Some(&1));
        assert_eq!(res.counts.get("PCI_PAN"), Some(&1));
        assert_eq!(res.counts.get("PHI_MRN"), Some(&1));
    }

    #[test]
    fn skips_invalid_ssn_and_non_luhn_digits() {
        let input = "ref 000-12-3456 and id 1234567890123456";
        let res = scrub_text(input);
        assert_eq!(res.total_redactions(), 0);
        assert_eq!(res.text, input);
    }

    #[test]
    fn handles_redos_like_input_linearly() {
        let adversarial = format!("password={}", "a".repeat(20_000));
        let res = scrub_text(&adversarial);
        assert!(res.text.contains("[REDACTED_SECRET]"));
    }
}
