# SecPie Studio

Ultra-lightweight, zero-egress Tauri v2 desktop application providing a 5-step **Setup Wizard** and **Control Center** for the local SecPie Rust platform. Code editing runs in stock **Zed**, launched securely through allowlisted IPC commands.

## Architecture Principles

- **Minimal Footprint**: Preact + Vite + TypeScript + inline WebGL2 GLSL shader (`ShieldCanvas`). Zero Three.js, zero heavy UI frameworks, zero external CDN/font requests, and zero telemetry.
- **GPU-Respectful Rendering**: `ShieldCanvas` auto-pauses `requestAnimationFrame` when the window is hidden, when local LLM inference is active (`inferenceActive` / `paused`), or when `prefers-reduced-motion: reduce` is enabled, freeing RTX 3080 VRAM and compute. Includes a pure CSS/SVG 3D fallback when WebGL2 is unavailable.
- **Zero-Egress Security**: Strict TypeScript (`noImplicitAny`, `strictNullChecks`), zero `any`, zero `@ts-ignore`, zero `dangerouslySetInnerHTML`, and zero tokens/PHI stored in browser storage.
- **Offline Preview Mode**: When opened via `npm run dev` outside the Tauri runtime, `src/lib/ipc.ts` falls back cleanly to synthetic, non-PII preview data.

## Scripts

```bash
npm run dev        # Start Vite dev server on http://localhost:1420
npm run typecheck  # Strict TypeScript check
npm run build      # Typecheck + production bundle to dist/
npm run tauri dev  # Launch inside Tauri v2 shell (requires Rust + Cargo)
```

## Layout

- `src/styles/theme.css` — Dark emerald/cyan design tokens, glassmorphism, 3D tilt cards, ring meters, and reduced-motion fallbacks.
- `src/lib/types.ts` — Strictly typed IPC & domain models aligned with `secpie-types`.
- `src/lib/ipc.ts` — Typed `@tauri-apps/api/core` `invoke` wrapper with safe preview fallback.
- `src/components/ShieldCanvas.tsx` — Custom inline WebGL2 GLSL holographic shield with pause + SVG fallback.
- `src/components/TiltCard.tsx` — Accessible pointer-tracked perspective 3D card.
- `src/components/SetupWizard.tsx` — 5-step onboarding wizard.
- `src/components/Dashboard.tsx` — Control Center (Overview, Agents, Findings, Evals, Memory & Self-Fix Loop, Audit & Provenance).
