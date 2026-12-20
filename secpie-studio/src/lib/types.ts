export type HardwareProfileId = "rtx3080" | "laptop-cpu";

export type Severity = "critical" | "high" | "medium" | "low";

export type DashboardTabId =
  | "overview"
  | "agents"
  | "findings"
  | "evals"
  | "memory"
  | "audit";

export interface AppMeta {
  version: string;
  airgapMode: boolean;
  zeroEgressVerified: boolean;
  defaultProfile: HardwareProfileId;
  runtimeMode: "tauri" | "preview";
  workspaceRoot?: string;
}

export interface ToolStatus {
  name: string;
  installed: boolean;
  detail: string;
}

export interface HardwareReport {
  cpuThreads: number;
  totalRamGb: number;
  availableRamGb: number;
  gpuName: string | null;
  vramTotalGb: number;
  vramUsedGb: number;
  recommendedProfile: HardwareProfileId;
  tools: ToolStatus[];
}

export interface ModelVerificationItem {
  id: string;
  profile: string;
  role: string;
  filename: string;
  sourceSlug: string;
  license: string;
  quantization: string;
  approxSizeGb: number;
  recommendedCtx: number;
  expectedSha256: string;
  status: "verified" | "pending_download" | "placeholder_hash" | "mismatch";
}

export interface WizardConfigResult {
  profile: HardwareProfileId;
  workspaceRoot: string;
  highContext: boolean;
  envFilePath: string;
  apiKeyReady: boolean;
}

export interface ZedWireResult {
  wired: boolean;
  backupPath: string;
  settingsPath: string;
  antigravityPluginReady: boolean;
}

export interface Finding {
  finding_id: string;
  rule_id: string;
  rule_pack: string;
  source_engine: string;
  file_path: string;
  line_start: number;
  severity: Severity;
  message: string;
  excerpt: string | null;
  compliance_controls: string[];
}

export interface ScanReport {
  repo_id: string;
  scanned_files: number;
  packs: string[];
  engine_status: Record<string, string>;
  findings: Finding[];
}

export interface AgentDescriptor {
  id: string;
  version: string;
  displayName: string;
  modelTier: string;
  temperature: number;
  maxSteps: number;
  layers: string[];
  toolsAllowlist: string[];
  blockedTools: string[];
  postEditPacks: string[];
  bestPracticeRuleIds: string[];
  summary: string;
}

export interface EvalPillarScore {
  pillar: string;
  label: string;
  score: number;
  baseline: number;
  passed: boolean;
  detail: string;
  metricLabel: string;
  metricValue: string;
}

export interface EvalScorecard {
  overallScore: number;
  passed: boolean;
  timestamp: string;
  embeddingMode: string;
  scannerLatencyMs: number;
  regressions: string[];
  pillars: EvalPillarScore[];
}

export type MemoryKind = "Lesson" | "VerifiedFix" | "Convention" | "UserCorrection";

export interface MemoryEntry {
  entry_id: string;
  repo_id: string;
  agent_id: string;
  kind: MemoryKind;
  tags: string[];
  content: string;
  confidence: number;
  hits: number;
  created_at: string;
  expires_at: string | null;
  encryptedAtRest: boolean;
  scrubbedBeforeWrite: boolean;
}

export type FixDecision = "pending" | "approved" | "rejected";

export interface FixAttempt {
  iteration: number;
  maxIterations: number;
  failingRules: string[];
  memoryUsed: string[];
  proposedFile: string;
  status: "failed_rescan" | "fixed" | "blocked_protected";
  note: string;
  diffSummary: string;
  decision: FixDecision;
}

export interface AuditEvent {
  event_id: string;
  created_at: string;
  actor_user_id: string;
  sso_group: string;
  agent_id: string | null;
  model_profile_id: string;
  prompt_sha256: string | null;
  redacted_entities: Record<string, number>;
  human_override_reason: string | null;
  ci_platform: string | null;
  pr_ref: string | null;
}

export interface ProvenanceTag {
  tag_id: string;
  repo_id: string;
  commit_sha: string | null;
  pr_ref: string | null;
  file_path: string;
  line_ranges: [number, number][];
  agent_id: string;
  model_profile_id: string;
  rule_pack_version: string;
  actor_user_id: string;
  created_at: string;
}

export interface AuditAndProvenance {
  auditEvents: AuditEvent[];
  provenanceTags: ProvenanceTag[];
}
