pub struct ConsentRequest<'a> {
    pub audit_purpose: &'a str,
    pub requested_scope: &'a str,
    pub approved_scopes: &'a [&'a str],
    pub retention_days: u32,
}

pub fn evaluate_share_scope(req: &ConsentRequest<'_>) -> Result<bool, &'static str> {
    if req.audit_purpose.trim().is_empty() {
        return Err("audit_purpose is mandatory for consent checks");
    }
    if req.retention_days == 0 || req.retention_days > 365 {
        return Err("retention_days violates minimum retention policy");
    }
    let allowed = req
        .approved_scopes
        .iter()
        .any(|scope| *scope == req.requested_scope);
    Ok(allowed)
}
