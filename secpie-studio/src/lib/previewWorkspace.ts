import type {
  AntigravityPluginStatus,
  AntigravityPluginTestResult,
  OllamaStatus,
  StudioState,
  WorkspaceFileContent,
  WorkspaceSession,
  WorkspaceTree,
} from "./types";

export const PREVIEW_DEMO_ROOT = "h:\\SGH\\SecPie\\demo-workspace";

export const PREVIEW_STUDIO_STATE: StudioState = {
  setupCompleted: false,
  lastWorkspaceRoot: null,
  recentWorkspaces: [
    "h:\\SGH\\SecPie",
    "h:\\SGH\\SecPie\\demo-workspace",
  ],
  openTabs: [],
  activeTab: null,
  sidebarOpen: true,
  inspectorTab: "findings",
  bottomDrawerOpen: false,
  profileSource: "auto",
  selectedProfile: "rtx3080",
  highContext: false,
  modelSlots: {
    runtime: "ollama",
    baseUrl: "http://127.0.0.1:11434",
    codingModel: "qwen2.5-coder:7b",
    reviewerModel: "deepseek-r1:8b",
    approverModel: "qwen3:8b",
    embeddingModel: "qwen3-embedding:0.6b",
    allowSameModelOverride: false,
    swapPolicy: "sequentialSwap",
    numCtx: 16384,
  },
};

export const PREVIEW_TREE: WorkspaceTree = {
  root: PREVIEW_DEMO_ROOT,
  truncated: false,
  entries: [
    { relPath: "src", name: "src", isDir: true, sizeBytes: 0, language: "dir" },
    { relPath: "src/auth.ts", name: "auth.ts", isDir: false, sizeBytes: 612, language: "typescript" },
    { relPath: "src/ledger.rs", name: "ledger.rs", isDir: false, sizeBytes: 540, language: "rust" },
    { relPath: "src/config.json", name: "config.json", isDir: false, sizeBytes: 224, language: "json" },
    { relPath: ".secpie", name: ".secpie", isDir: true, sizeBytes: 0, language: "dir" },
    { relPath: ".secpie/specs", name: "specs", isDir: true, sizeBytes: 0, language: "dir" },
    { relPath: ".secpie/specs/sample.md", name: "sample.md", isDir: false, sizeBytes: 310, language: "markdown" },
  ],
};

export const PREVIEW_FILES: Record<string, WorkspaceFileContent> = {
  "src/auth.ts": {
    relPath: "src/auth.ts",
    sha256: "demo-sha-auth-ts",
    language: "typescript",
    sizeBytes: 612,
    content: [
      "// Demo security sample (scrubbed synthetic fixture)",
      "export interface SessionToken {",
      "  actorId: string;",
      "  issuedAt: string;",
      "}",
      "",
      "export function verifyToken(raw: string): SessionToken {",
      "  if (!raw.startsWith(\"secpie-\")) {",
      "    throw new Error(\"Invalid session token prefix\");",
      "  }",
      "  return { actorId: \"local-dev\", issuedAt: \"2026-12-21T00:00:00Z\" };",
      "}",
      "",
    ].join("\n"),
  },
  "src/ledger.rs": {
    relPath: "src/ledger.rs",
    sha256: "demo-sha-ledger-rs",
    language: "rust",
    sizeBytes: 540,
    content: [
      "// Synthetic billing ledger sample",
      "pub fn build_invoice_query(invoice_id: &str) -> String {",
      "    // SECPIE-OWASP-001 synthetic trigger:",
      "    format!(\"SELECT * FROM invoices WHERE id = '{}'\", invoice_id)",
      "}",
      "",
      "pub fn parse_amount(raw: &str) -> u64 {",
      "    // SECPIE-BP-001 synthetic trigger:",
      "    raw.parse::<u64>().unwrap()",
      "}",
      "",
    ].join("\n"),
  },
  "src/config.json": {
    relPath: "src/config.json",
    sha256: "demo-sha-config-json",
    language: "json",
    sizeBytes: 224,
    content: JSON.stringify(
      {
        airgapMode: true,
        inferenceUrl: "http://127.0.0.1:11434",
        packs: ["owasp-core", "regulated-compliance", "best-practices"],
      },
      null,
      2,
    ),
  },
  ".secpie/specs/sample.md": {
    relPath: ".secpie/specs/sample.md",
    sha256: "demo-sha-sample-md",
    language: "markdown",
    sizeBytes: 310,
    content: [
      "---",
      "spec_id: sample-001",
      "title: Parameterize invoice lookup",
      "status: draft",
      "max_iterations: 3",
      "---",
      "",
      "# Scope",
      "Replace formatted SQL in `src/ledger.rs` with bound parameters.",
      "",
    ].join("\n"),
  },
};

export const PREVIEW_WINDOWS: WorkspaceSession[] = [
  {
    windowLabel: "main",
    workspaceRoot: PREVIEW_DEMO_ROOT,
    repoId: "demo-workspace",
    gitRoot: PREVIEW_DEMO_ROOT,
    currentBranch: "main",
    openedAt: "2026-12-21T18:00:00Z",
  },
];

export const PREVIEW_PLUGIN_STATUS: AntigravityPluginStatus = {
  installed: false,
  wired: false,
  pluginDir: "%USERPROFILE%\\.gemini\\config\\plugins\\secpie",
  pluginVersion: "0.3.0",
  configuredCommand: null,
  commandExists: false,
  staleCommand: false,
  disabledInConfig: false,
  bundledAvailable: true,
  resolvedExePath: "%LOCALAPPDATA%\\SecPie Studio\\resources\\secpie-core\\secpie.exe",
  statusMessage: "Click Install / Repair to wire bundled secpie.exe into Antigravity.",
};

export const PREVIEW_PLUGIN_TEST: AntigravityPluginTestResult = {
  ok: true,
  serverName: "secpie-mcp",
  serverVersion: "0.3.0",
  toolCount: 4,
  tools: ["secpie_scan_path", "secpie_check_package", "secpie_scrub_text", "secpie_list_rules"],
  latencyMs: 24,
  error: null,
};

export const PREVIEW_OLLAMA_STATUS: OllamaStatus = {
  installed: true,
  binaryPath: "C:\\Program Files\\Ollama\\ollama.exe",
  running: true,
  baseUrl: "http://127.0.0.1:11434",
  version: "0.6.8",
  installedModels: [
    { name: "qwen2.5-coder:7b", sizeBytes: 4_700_000_000, modifiedAt: "2026-12-20T10:00:00Z", digest: "sha256:aaa111" },
    { name: "deepseek-r1:8b", sizeBytes: 4_900_000_000, modifiedAt: "2026-12-20T10:05:00Z", digest: "sha256:bbb222" },
    { name: "qwen3:8b", sizeBytes: 5_100_000_000, modifiedAt: "2026-12-20T10:10:00Z", digest: "sha256:ccc333" },
    { name: "qwen3-embedding:0.6b", sizeBytes: 640_000_000, modifiedAt: "2026-12-20T10:12:00Z", digest: "sha256:ddd444" },
  ],
  loadedModels: [
    { name: "qwen2.5-coder:7b", sizeBytes: 5_600_000_000, sizeVramBytes: 5_600_000_000, expiresAt: "2026-12-21T18:10:00Z" },
  ],
  error: null,
};
