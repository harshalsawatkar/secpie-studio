---
name: secpie-local-setup
description: Guide for bootstrapping, running, tuning, and verifying the local zero-Python Rust SecPie IDE stack with llama-server and stock Zed on RTX 3080 (10 GB VRAM) or CPU-only laptops.
---

# SecPie Local Setup & Operations

Use this skill when checking, starting, or troubleshooting the local SecPie stack in `h:\SGH\SecPie`.

## Profiles
- **`rtx3080` (`local-rtx3080`):** RTX 3080 (10 GB VRAM / 16 GB RAM / i7 12th gen). Runs `Qwen3.5-9B-Q4_K_M.gguf` on GPU (`-ngl 99`, `--flash-attn on`, `--parallel 1`, default `k=q8_0 / v=q8_0` at `16384` ctx; pass `-HighContext` for `k=q8_0 / v=q4_0` at `32768` ctx) and `Qwen3-Embedding-0.6B-Q8_0.gguf` on CPU (`-ngl 0`).
- **`laptop-cpu` (`local-cpu`):** CPU-only 16 GB RAM fallback. Runs `Qwen3.5-4B-Q4_K_M.gguf` (`-ngl 0`, `8192` ctx) + `Qwen3-Embedding-0.6B-Q8_0.gguf`.

## Commands (Windows PowerShell 5.1)
1. **Bootstrap & build `secpie.exe`:**
   ```powershell
   .\scripts\bootstrap-local.ps1 -Profile rtx3080 -InstallApps
   ```
   *(Omit `-InstallApps` to only check prerequisites and print manual `winget` commands.)*
2. **Verify `.gguf` SHA-256 digests:**
   ```powershell
   .\secpie-core\target\release\secpie.exe verify-models --manifest .\secpie-core\models\models.manifest.json --models-dir .\secpie-core\models
   ```
3. **Start local inference + gateway:**
   ```powershell
   .\scripts\start-local.ps1 -Profile rtx3080
   ```
   *(Pass `-EnableHttp` only if using the optional VSCodium/VS Code extension; stock Zed runs zero-port over stdio.)*
4. **Verify workspace health:**
   ```powershell
   .\scripts\verify-local.ps1
   ```
5. **Re-install/update plugin mirror:**
   ```powershell
   .\scripts\install-plugin.ps1
   ```

## Troubleshooting
- **Slow generation on RTX 3080:** Check `nvidia-smi` for VRAM >9.5 GB (CPU spillover). Drop `-HighContext` back to `16384` ctx or verify `Qwen3-Embedding-0.6B` is running with `-ngl 0`.
- **MCP server disconnected before first build:** `secpie-local` expects `h:\SGH\SecPie\secpie-core\target\release\secpie.exe`. Run `bootstrap-local.ps1` once Rust + C++ Build Tools are installed.
