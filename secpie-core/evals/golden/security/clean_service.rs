#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuoteSummary {
    pub reference_id: String,
    pub subtotal_cents: u64,
    pub tax_cents: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum QuoteError {
    EmptyReference,
    Overflow,
}

pub fn compute_total_cents(summary: &QuoteSummary) -> Result<u64, QuoteError> {
    if summary.reference_id.trim().is_empty() {
        return Err(QuoteError::EmptyReference);
    }
    summary
        .subtotal_cents
        .checked_add(summary.tax_cents)
        .ok_or(QuoteError::Overflow)
}

pub fn format_receipt_label(summary: &QuoteSummary) -> Result<String, QuoteError> {
    let total = compute_total_cents(summary)?;
    let dollars = total / 100;
    let cents = total % 100;
    Ok(format!("{}: ${dollars}.{cents:02}", summary.reference_id))
}
