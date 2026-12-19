# ADR-001 Parameterized SQL Queries

## Status
Approved

## Decision
All repository queries must use parameterized query placeholders (`?1`, `$1`) bound separately from SQL command text. Dynamic string concatenation or interpolated formatting of untrusted identifiers into SQL statements is strictly prohibited.

## Rationale
Parameterized statements prevent injection vulnerabilities and simplify automated security review across services.
