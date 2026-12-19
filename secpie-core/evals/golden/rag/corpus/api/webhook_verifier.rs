pub struct WebhookEnvelope<'a> {
    pub payload: &'a [u8],
    pub header_signature: &'a str,
    pub received_unix_secs: i64,
    pub event_unix_secs: i64,
}

pub fn verify_webhook_signature(
    envelope: &WebhookEnvelope<'_>,
    expected_signature: &str,
    replay_window_secs: i64,
) -> Result<(), &'static str> {
    let timestamp_skew = (envelope.received_unix_secs - envelope.event_unix_secs).abs();
    if timestamp_skew > replay_window_secs {
        return Err("webhook timestamp outside replay window");
    }
    if envelope.header_signature.len() != expected_signature.len() {
        return Err("webhook signature length mismatch");
    }
    let mut diff: u8 = 0;
    for (a, b) in envelope
        .header_signature
        .bytes()
        .zip(expected_signature.bytes())
    {
        diff |= a ^ b;
    }
    if diff != 0 {
        return Err("constant_time signature verification failed");
    }
    Ok(())
}
