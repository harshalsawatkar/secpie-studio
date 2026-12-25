import { execFile } from "child_process";
import * as fs from "fs";
import * as path from "path";

export interface OfflineFinding {
  ruleId: string;
  pack: string;
  severity: "critical" | "high" | "medium" | "low";
  filePath: string;
  line: number;
  message: string;
  excerpt: string;
}

export interface DiffStats {
  additions: number;
  deletions: number;
}

export interface OllamaToolSchema {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, { type: string; description: string }>;
      required: string[];
    };
  };
}

const BIDI_REGEX = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\u{E0000}-\u{E007F}]/gu;
const SKIP_DIRS = new Set(["node_modules", ".git", "out", "dist", "target", ".next", "test-results", ".venv", "venv", "__pycache__", "coverage", ".cache"]);
const SECRET_FILE_RE = /(?:^|\/)(?:\.env(?:\.(?!example$|sample$)[^/]+)?|id_rsa|id_ed25519|.*\.pem|.*\.key|.*\.dpapi)$/i;
const MAX_OUTPUT_CHARS = 12_000;

function isSensitiveRelPath(relPath: string): boolean {
  return SECRET_FILE_RE.test(relPath.replace(/\\/g, "/"));
}

export const AGENT_TOOL_SCHEMAS: OllamaToolSchema[] = [
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a UTF-8 text file inside the workspace.",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "Relative file path in workspace." } },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description: "Replace an exact target snippet inside an existing workspace file.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path." },
          target: { type: "string", description: "Exact existing text to replace." },
          replacement: { type: "string", description: "New text to substitute." },
        },
        required: ["path", "target", "replacement"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_file",
      description: "Create or overwrite a text file inside the workspace.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path." },
          content: { type: "string", description: "Full UTF-8 file contents." },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_files",
      description: "List workspace files (skips node_modules, .git, out, dist, target).",
      parameters: {
        type: "object",
        properties: { subdir: { type: "string", description: "Optional relative subdirectory." } },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "grep_search",
      description: "Search text across workspace files (literal substring match).",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search string." },
          subdir: { type: "string", description: "Optional relative subdirectory." },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_terminal_command",
      description: "Run a bounded shell command inside the workspace root (30s timeout).",
      parameters: {
        type: "object",
        properties: { command: { type: "string", description: "Command line to execute." } },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_diagnostics",
      description: "Return active VS Code errors and warnings in the workspace.",
      parameters: { type: "object", properties: {}, required: [] },
    },
  },
  {
    type: "function",
    function: {
      name: "secpie_security_scan",
      description: "Run the offline SecPie static rule scanner on a file or workspace.",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "Optional relative file or directory." } },
        required: [],
      },
    },
  },
];

export function stripBidiChars(text: string): string {
  return text.replace(BIDI_REGEX, "");
}

export function scrubSecrets(text: string): string {
  return text
    .replace(/\b(sk_live_|sk_test_|sk-|ghp_|gho_|AKIA|AIza)[A-Za-z0-9_-]{12,}\b/g, "[REDACTED_SECRET]")
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]");
}

function isInsideRoot(rootReal: string, candidate: string): boolean {
  const rel = path.relative(rootReal, candidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function realpathSafe(p: string): string {
  try {
    return typeof fs.realpathSync.native === "function" ? fs.realpathSync.native(p) : fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

export function canonicalJail(root: string, target: string): string {
  const raw = target.trim();
  if (!raw) throw new Error("Path must not be empty");
  if (raw.includes("\0")) throw new Error("Path contains null byte");
  if (/^\\\\/.test(raw) || /^\/\//.test(raw) || /^\\\\\?\\unc\\/i.test(raw)) {
    throw new Error(`UNC paths are blocked: ${raw}`);
  }
  const withoutDrive = /^[A-Za-z]:[\\/]/.test(raw) ? raw.slice(2) : raw;
  if (withoutDrive.includes(":")) {
    throw new Error(`Alternate data stream or colon blocked in path: ${raw}`);
  }

  const rootReal = realpathSafe(root);
  const resolved = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(rootReal, raw);
  if (!isInsideRoot(rootReal, resolved)) {
    throw new Error(`Path escapes workspace root: ${raw}`);
  }

  let probe = resolved;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  const ancestorReal = realpathSafe(probe);
  if (!isInsideRoot(rootReal, ancestorReal)) {
    throw new Error(`Symlink escapes workspace root: ${raw}`);
  }
  return resolved;
}

export function computeLineDiffStats(original: string, proposed: string): DiffStats {
  const a = original.length === 0 ? [] : original.split(/\r?\n/);
  const b = proposed.length === 0 ? [] : proposed.split(/\r?\n/);
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) {
    suffix += 1;
  }
  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const counts = new Map<string, number>();
  for (const line of midA) counts.set(line, (counts.get(line) ?? 0) + 1);
  let common = 0;
  for (const line of midB) {
    const left = counts.get(line) ?? 0;
    if (left > 0) {
      common += 1;
      counts.set(line, left - 1);
    }
  }
  return { additions: midB.length - common, deletions: midA.length - common };
}

const OFFLINE_RULES: Array<{
  ruleId: string;
  pack: string;
  severity: OfflineFinding["severity"];
  message: string;
  match: (line: string, filePath: string) => boolean;
}> = [
  { ruleId: "SECPIE-SUP-001", pack: "supply-chain", severity: "critical", message: "Hidden or bidi Unicode control character detected.", match: (l) => BIDI_REGEX.test(l) },
  { ruleId: "SECPIE-OWASP-001", pack: "owasp-core", severity: "critical", message: "Possible SQL string concatenation/formatting; use parameterized queries.", match: (l) => /format!\(\s*"SELECT\b/i.test(l) || /\bSELECT\b[^;]*\+/.test(l) },
  { ruleId: "SECPIE-OWASP-002", pack: "owasp-core", severity: "high", message: "Dangerous dynamic execution or raw HTML injection detected.", match: (l) => /\beval\s*\(/.test(l) || l.includes("dangerouslySetInnerHTML") },
  { ruleId: "SECPIE-BP-001", pack: "best-practices", severity: "medium", message: "Rust .unwrap() detected; propagate errors explicitly.", match: (l, f) => f.endsWith(".rs") && l.includes(".unwrap(") },
  { ruleId: "SECPIE-BP-002", pack: "best-practices", severity: "medium", message: "TypeScript safety bypass (: any, as any, or @ts-ignore) detected.", match: (l, f) => /\.(ts|tsx)$/.test(f) && (/:\s*any\b|\bas\s+any\b|@ts-ignore/.test(l)) },
];

export function scanTextOffline(filePath: string, content: string): OfflineFinding[] {
  const findings: OfflineFinding[] = [];
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    for (const rule of OFFLINE_RULES) {
      BIDI_REGEX.lastIndex = 0;
      if (rule.match(line, filePath)) {
        findings.push({
          ruleId: rule.ruleId, pack: rule.pack, severity: rule.severity,
          filePath, line: i + 1, message: rule.message, excerpt: stripBidiChars(line).trim().slice(0, 160),
        });
      }
    }
  }
  return findings;
}

export function listWorkspaceFiles(root: string, subdir = "", maxFiles = 250): string[] {
  const startDir = subdir ? canonicalJail(root, subdir) : realpathSafe(root);
  const rootReal = realpathSafe(root);
  const results: string[] = [];
  const walk = (dir: string) => {
    if (results.length >= maxFiles || !fs.existsSync(dir)) return;
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (results.length >= maxFiles) return;
      if (entry.isSymbolicLink() || SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const rel = path.relative(rootReal, full).replace(/\\/g, "/");
        if (!isSensitiveRelPath(rel)) results.push(rel);
      }
    }
  };
  walk(startDir);
  return results.sort();
}

export function readWorkspaceFile(root: string, relPath: string): string {
  if (isSensitiveRelPath(relPath)) {
    throw new Error(`Reading sensitive credential file is blocked: ${relPath}`);
  }
  const full = canonicalJail(root, relPath);
  const text = fs.readFileSync(full, "utf8");
  return text.length > MAX_OUTPUT_CHARS ? `${text.slice(0, MAX_OUTPUT_CHARS)}\n...[truncated]` : text;
}

export function grepWorkspace(root: string, query: string, subdir = "", maxHits = 40): string[] {
  const needle = query.trim();
  if (!needle) return [];
  const hits: string[] = [];
  for (const rel of listWorkspaceFiles(root, subdir, 180)) {
    if (hits.length >= maxHits) break;
    let text = "";
    try { text = fs.readFileSync(canonicalJail(root, rel), "utf8"); } catch { continue; }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length && hits.length < maxHits; i += 1) {
      if (lines[i]?.includes(needle)) hits.push(`${rel}:${i + 1}: ${stripBidiChars(lines[i] ?? "").trim().slice(0, 140)}`);
    }
  }
  return hits;
}

export function scanWorkspaceOffline(root: string, target?: string): OfflineFinding[] {
  const files = target
    ? (() => {
        const full = canonicalJail(root, target);
        return fs.existsSync(full) && fs.statSync(full).isFile() ? [target.replace(/\\/g, "/")] : listWorkspaceFiles(root, target, 120);
      })()
    : listWorkspaceFiles(root, "", 120);
  const findings: OfflineFinding[] = [];
  for (const rel of files) {
    try {
      const content = fs.readFileSync(canonicalJail(root, rel), "utf8");
      findings.push(...scanTextOffline(rel, content));
    } catch {
      continue;
    }
  }
  return findings;
}

export function loadProjectInstructions(root: string): string {
  const parts: string[] = [];
  for (const name of ["SECPIE.md", "CLAUDE.md", "AGENTS.md"]) {
    try {
      const full = canonicalJail(root, name);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        const clean = stripBidiChars(fs.readFileSync(full, "utf8")).slice(0, 8000).trim();
        if (clean) parts.push(`## ${name}\n${clean}`);
      }
    } catch {
      continue;
    }
  }
  return parts.join("\n\n");
}

export function runTerminalCommand(root: string, command: string): Promise<{ ok: boolean; output: string }> {
  const cmd = command.trim();
  if (!cmd) return Promise.resolve({ ok: false, output: "Command must not be empty." });
  const shell = process.platform === "win32" ? "cmd.exe" : "sh";
  const args = process.platform === "win32" ? ["/d", "/s", "/c", cmd] : ["-c", cmd];
  return new Promise((resolve) => {
    execFile(shell, args, { cwd: root, timeout: 30_000, maxBuffer: 512 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      const combined = scrubSecrets(`${stdout ?? ""}${stderr ? `\n${stderr}` : ""}`).trim().slice(0, MAX_OUTPUT_CHARS);
      resolve({ ok: !err, output: combined || (err ? err.message : "(no output)") });
    });
  });
}
