use std::collections::BTreeSet;

pub struct IdempotencyLedger {
    processed_keys: BTreeSet<String>,
}

impl IdempotencyLedger {
    pub fn new() -> Self {
        Self {
            processed_keys: BTreeSet::new(),
        }
    }

    pub fn reserve_key(&mut self, key: &str) -> Result<(), &'static str> {
        let trimmed = key.trim();
        if trimmed.is_empty() {
            return Err("idempotency key cannot be empty");
        }
        if !self.processed_keys.insert(trimmed.to_string()) {
            return Err("duplicate_charge prevented during reconciliation");
        }
        Ok(())
    }

    pub fn contains(&self, key: &str) -> bool {
        self.processed_keys.contains(key.trim())
    }
}

impl Default for IdempotencyLedger {
    fn default() -> Self {
        Self::new()
    }
}
