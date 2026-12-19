pub struct CheckoutRequest {
    pub order_reference: String,
    pub idempotency_header: String,
    pub amount_minor_units: u64,
    pub request_timeout_ms: u64,
}

pub struct CheckoutAccepted {
    pub order_reference: String,
    pub status: &'static str,
}

pub fn submit_checkout_order(req: &CheckoutRequest) -> Result<CheckoutAccepted, &'static str> {
    if req.idempotency_header.trim().is_empty() {
        return Err("missing idempotency_header for checkout submission");
    }
    if req.request_timeout_ms == 0 || req.request_timeout_ms > 30_000 {
        return Err("request_timeout outside approved bounds");
    }
    if req.amount_minor_units == 0 {
        return Err("checkout amount must be positive");
    }
    Ok(CheckoutAccepted {
        order_reference: req.order_reference.clone(),
        status: "accepted",
    })
}
