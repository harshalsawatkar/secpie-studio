# SecPie Code — Local Ollama VS Code Extension

**SecPie Code** is a minimal, zero-egress coding and security agent for Visual Studio Code inspired by Claude Code and powered strictly by your local Ollama runtime (`http://127.0.0.1:11434`).

- Zero external API keys or cloud egress
- Hardware-aware GPU/VRAM capacity detection and model compatibility matrix
- Direct official Ollama download with automatic Downloads-folder installer detection
- 4 permission modes (`Ask`, `Auto-Edit`, `Plan`, `Bypass`) with inline tool approvals
- Pre-edit snapshots, unified VS Code diffs, `Keep`/`Revert`/`Accept All`, and per-message `Rewind`
- Built-in offline static security rules (`SECPIE-SUP-001`, `SECPIE-OWASP-001`, `SECPIE-OWASP-002`, `SECPIE-BP-001`, `SECPIE-BP-002`)

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Shift+L` / `Cmd+Shift+L` | Focus SecPie Code chat |
| `Alt+K` | Send active editor selection to chat |
| `Ctrl+Shift+M` | Cycle permission mode |
| `Shift+Tab` (in composer) | Cycle permission mode (`Ask` -> `Auto-Edit` -> `Plan` -> `Bypass`) |
| `Esc` (while streaming) | Stop local generation |

## Slash Commands

`/plan`, `/edit`, `/ask`, `/review`, `/security`, `/init`, `/compact`, `/models`, `/rewind`, `/clear`

## Permission Modes

- **Ask**: Prompts inline before file writes and terminal commands.
- **Auto-Edit**: Applies file edits automatically; prompts before terminal commands.
- **Plan**: Read-only exploration emitting an explicit **Approve & Execute** plan card.
- **Bypass**: Auto-approves all tools (use only inside isolated sandboxes).

## Build & Install `.vsix` Locally

```bash
cd secpie-clients/vscode-extension
npm install
npm run compile
npm run test:unit
npm run package
code --install-extension secpie-code-0.4.0.vsix
```
