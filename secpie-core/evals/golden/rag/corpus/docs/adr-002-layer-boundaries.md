# ADR-002 Clean Layer Boundaries

## Status
Approved

## Decision
Services follow a strict clean layer hierarchy: Presentation -> Application -> Domain -> Infrastructure.

- Presentation (`ui/`) and HTTP handlers (`api/`) must never import database drivers directly.
- Domain modules (`domain/`) remain pure and free of network, storage, or UI framework dependencies.
- Infrastructure adapters implement domain traits and handle encrypted persistence.
