export interface MockFileEntry {
  relPath: string;
  content: string;
  sha256: string;
  language: string;
  sizeBytes: number;
}

export function createMockFiles(): Record<string, MockFileEntry> {
  return {
    "src/auth.ts": {
      relPath: "src/auth.ts",
      sha256: "sha-auth",
      language: "typescript",
      sizeBytes: 180,
      content:
        'export function verifyToken(raw: string): boolean {\n  return raw.startsWith("secpie-");\n}\n',
    },
    "src/ledger.rs": {
      relPath: "src/ledger.rs",
      sha256: "sha-ledger",
      language: "rust",
      sizeBytes: 240,
      content:
        "pub fn query(id: &str) -> String {\n  format!(\"SELECT * FROM t WHERE id = '{}'\", id)\n}\n",
    },
    "src/middleware.ts": {
      relPath: "src/middleware.ts",
      sha256: "sha-mw",
      language: "typescript",
      sizeBytes: 120,
      content: "export const guard = (): boolean => true;\n",
    },
    "src/routes.ts": {
      relPath: "src/routes.ts",
      sha256: "sha-routes",
      language: "typescript",
      sizeBytes: 120,
      content: 'export const routes = ["/health"];\n',
    },
    "src/config.json": {
      relPath: "src/config.json",
      sha256: "sha-config",
      language: "json",
      sizeBytes: 90,
      content: '{\n  "airgapMode": true\n}\n',
    },
  };
}

export const MOCK_FINDINGS = [
  {
    finding_id: "f-crit-1",
    rule_id: "SECPIE-SUP-001",
    rule_pack: "supply-chain-rules",
    source_engine: "secpie-scanner",
    file_path: "src/auth.ts",
    line_start: 2,
    severity: "critical",
    message: "Hidden bidi/zero-width Unicode character detected in source comment.",
    excerpt: "// hidden bidi marker",
    compliance_controls: ["SLSA-1.0", "NIST-SSDF"],
  },
  {
    finding_id: "f-high-1",
    rule_id: "SECPIE-OWASP-001",
    rule_pack: "owasp-core",
    source_engine: "secpie-scanner",
    file_path: "src/ledger.rs",
    line_start: 2,
    severity: "high",
    message: "Dynamic SQL string formatting detected; use parameterized query.",
    excerpt: "format!(\"SELECT * FROM t WHERE id = '{}'\", id)",
    compliance_controls: ["PCI-DSS-6.2.4", "OWASP-A03"],
  },
  {
    finding_id: "f-med-1",
    rule_id: "SECPIE-BP-002",
    rule_pack: "best-practices",
    source_engine: "secpie-scanner",
    file_path: "src/middleware.ts",
    line_start: 1,
    severity: "medium",
    message: "Avoid explicit any type annotation.",
    excerpt: "export const guard = ...",
    compliance_controls: ["SECPIE-BP-002"],
  },
];

export const MOCK_MODELS = [
  {
    id: "qwen3.5-9b-q4",
    profile: "local-rtx3080",
    role: "coding",
    filename: "Qwen3.5-9B-Q4_K_M.gguf",
    sourceSlug: "Qwen/Qwen3.5-9B-GGUF",
    license: "Apache-2.0",
    quantization: "Q4_K_M",
    approxSizeGb: 5.8,
    recommendedCtx: 16384,
    expectedSha256: "abc123",
    status: "verified",
  },
  {
    id: "qwen3.5-4b-q4",
    profile: "local-cpu",
    role: "coding",
    filename: "Qwen3.5-4B-Q4_K_M.gguf",
    sourceSlug: "Qwen/Qwen3.5-4B-GGUF",
    license: "Apache-2.0",
    quantization: "Q4_K_M",
    approxSizeGb: 2.7,
    recommendedCtx: 8192,
    expectedSha256: "def456",
    status: "pending_download",
  },
  {
    id: "qwen3-embed-0.6b",
    profile: "shared",
    role: "embedding",
    filename: "Qwen3-Embedding-0.6B-Q8_0.gguf",
    sourceSlug: "Qwen/Qwen3-Embedding-0.6B-GGUF",
    license: "Apache-2.0",
    quantization: "Q8_0",
    approxSizeGb: 0.64,
    recommendedCtx: 8192,
    expectedSha256: "placeholder",
    status: "placeholder_hash",
  },
  {
    id: "corrupted-test-gguf",
    profile: "local-rtx3080",
    role: "reviewer",
    filename: "Corrupted-Sample.gguf",
    sourceSlug: "local/corrupted",
    license: "Apache-2.0",
    quantization: "Q4_K_M",
    approxSizeGb: 1.2,
    recommendedCtx: 8192,
    expectedSha256: "deadbeef",
    status: "mismatch",
  },
];

export const MOCK_MEMORY = [
  {
    entry_id: "mem-1",
    repo_id: "demo-workspace",
    agent_id: "backend-expert",
    kind: "VerifiedFix",
    tags: ["sql", "parameterized"],
    content: "Use sqlx bound parameters instead of format!() in invoice queries.",
    confidence: 0.96,
    hits: 4,
    created_at: "2026-12-21T12:00:00Z",
    expires_at: null,
    encryptedAtRest: true,
    scrubbedBeforeWrite: true,
  },
  {
    entry_id: "mem-2",
    repo_id: "demo-workspace",
    agent_id: "frontend-expert",
    kind: "Convention",
    tags: ["ui", "a11y"],
    content: "Keep interactive dialogs role=dialog with Esc focus restoration.",
    confidence: 0.92,
    hits: 2,
    created_at: "2026-12-21T13:00:00Z",
    expires_at: null,
    encryptedAtRest: true,
    scrubbedBeforeWrite: true,
  },
];

export const MOCK_AUDIT = {
  auditEvents: [
    {
      event_id: "evt-1",
      created_at: "2026-12-21T17:45:00Z",
      actor_user_id: "local-dev",
      sso_group: "community",
      agent_id: "backend-expert",
      model_profile_id: "local-rtx3080",
      prompt_sha256: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      redacted_entities: { api_key: 1, pan: 1 },
      human_override_reason: null,
      ci_platform: null,
      pr_ref: null,
    },
  ],
  provenanceTags: [
    {
      tag_id: "prov-1",
      repo_id: "demo-workspace",
      commit_sha: null,
      pr_ref: null,
      file_path: "src/ledger.rs",
      line_ranges: [[1, 6]],
      agent_id: "backend-expert",
      model_profile_id: "local-rtx3080",
      rule_pack_version: "0.3.0",
      actor_user_id: "local-dev",
      created_at: "2026-12-21T17:46:00Z",
    },
  ],
};
