export type HardwareProfileId = "rtx3080" | "laptop-cpu";

export type Severity = "critical" | "high" | "medium" | "low";

export type InspectorTabId =
  | "findings"
  | "agents"
  | "memory"
  | "audit"
  | "evals";

export type DashboardTabId = "overview" | InspectorTabId;

export type WorkbenchMode = "code" | "factory";

export type ProfileSyncSource = "probing" | "auto" | "saved" | "manual_override";

export interface ProfileSyncState {
  activeProfile: HardwareProfileId;
  recommendedProfile: HardwareProfileId;
  source: ProfileSyncSource;
  inferenceMode: "gpu" | "cpu";
  highContext: boolean;
}

export interface AppMeta {
  appName?: string;
  version: string;
  airgapMode: boolean;
  airgapUrlsValid?: boolean;
  zeroEgressVerified: boolean;
  defaultProfile: HardwareProfileId;
  activeProfile?: string;
  highContext?: boolean;
  runtimeMode: "tauri" | "preview";
  workspaceRoot?: string;
  repoRoot?: string;
  dbExists?: boolean;
  envConfigured?: boolean;
  secpieExeReady?: boolean;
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
  gpuUtilizationPct?: number | null;
  gpuTemperatureC?: number | null;
  gpuSource?: string;
  recommendedProfile: HardwareProfileId;
  tools: ToolStatus[];
  secpieExeReady?: boolean;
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

export interface LaunchZedResult {
  launched: boolean;
  message: string;
  executable?: string;
  workspacePath?: string;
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
  durationMs?: number;
}

export interface TimedScanReport {
  report: ScanReport;
  durationMs: number;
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

export type EvalScorecardResult =
  | { kind: "ready"; scorecard: EvalScorecard }
  | {
      kind: "fixtures_missing" | "binary_missing" | "error";
      status: string;
      message: string;
    };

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

export interface WorkspaceTreeEntry {
  relPath: string;
  name: string;
  isDir: boolean;
  depth?: number;
  sizeBytes: number;
  language: string;
}

export interface WorkspaceTree {
  root: string;
  repoId?: string;
  entries: WorkspaceTreeEntry[];
  truncated: boolean;
}

export interface WorkspaceFileContent {
  relPath: string;
  content: string;
  sha256: string;
  language: string;
  sizeBytes: number;
}

export interface WriteFileResult {
  sha256: string;
  bytesWritten: number;
  scanReport: ScanReport;
  scanDurationMs: number;
}

export interface OpenEditorTab {
  relPath: string;
  content: string;
  savedContent: string;
  sha256: string;
  language: string;
  dirty: boolean;
  cursorLine: number;
  cursorCol: number;
}

export type ModelRuntimeKind = "ollama" | "llama-server" | "vllm";

export type VramSwapPolicy = "sequentialSwap" | "concurrentResident" | "cpuOnly";

export interface OllamaModelInfo {
  name: string;
  sizeBytes: number;
  modifiedAt: string;
  digest: string;
  family?: string | null;
  parameterSize?: string | null;
  quantizationLevel?: string | null;
}

export interface OllamaLoadedModel {
  name: string;
  sizeBytes?: number;
  sizeVramBytes: number;
  expiresAt: string;
}

export interface OllamaStatus {
  installed: boolean;
  binaryPath: string | null;
  running: boolean;
  baseUrl: string;
  version: string | null;
  installedModels: OllamaModelInfo[];
  loadedModels: OllamaLoadedModel[];
  error: string | null;
}

export interface FactoryModelSlots {
  runtime: ModelRuntimeKind;
  baseUrl: string;
  codingModel: string;
  reviewerModel: string;
  approverModel: string;
  embeddingModel: string;
  allowSameModelOverride: boolean;
  swapPolicy: VramSwapPolicy;
  numCtx: number;
}

export interface SaveModelSlotsResult {
  slots: FactoryModelSlots;
  swapPolicy: VramSwapPolicy;
  approverSeparation: string;
  envFilePath: string;
}

export interface PullOllamaResult {
  ok: boolean;
  modelTag: string;
  status: string;
}

export interface StudioPrefsPayload {
  setupCompleted: boolean;
  lastWorkspaceRoot: string | null;
  recentWorkspaces: string[];
  selectedProfile: HardwareProfileId | null;
  highContext: boolean;
  openTabs: string[];
  activeTab: string | null;
  modelSlots?: FactoryModelSlots | null;
}

export interface StudioState {
  setupCompleted: boolean;
  lastWorkspaceRoot: string | null;
  recentWorkspaces: string[];
  openTabs: string[];
  activeTab: string | null;
  sidebarOpen: boolean;
  inspectorTab: InspectorTabId;
  bottomDrawerOpen: boolean;
  profileSource: "auto" | "manual";
  selectedProfile: HardwareProfileId;
  highContext: boolean;
  modelSlots?: FactoryModelSlots;
}

export interface WorkspaceSession {
  windowLabel: string;
  workspaceRoot: string;
  repoId: string;
  gitRoot: string | null;
  currentBranch: string | null;
  openedAt: string;
}

export interface AntigravityPluginStatus {
  installed: boolean;
  wired: boolean;
  pluginDir: string;
  pluginVersion?: string | null;
  configuredCommand: string | null;
  commandExists: boolean;
  staleCommand: boolean;
  disabledInConfig?: boolean;
  bundledAvailable?: boolean;
  resolvedExePath?: string | null;
  statusMessage: string;
}

export interface AntigravityPluginInstallResult {
  installed: boolean;
  pluginDir: string;
  mcpConfigPath: string;
  commandPath: string;
  workspaceRoot?: string;
  apiKeyReady?: boolean;
  message: string;
}

export interface AntigravityPluginTestResult {
  ok: boolean;
  serverName: string | null;
  serverVersion: string | null;
  toolCount: number;
  tools: string[];
  latencyMs: number;
  error: string | null;
}

export interface NoticeItem {
  id: string;
  kind: "info" | "success" | "warning" | "error";
  message: string;
}

export type ActivityViewId = "explorer" | "models" | "security";

export type RightSidebarTabId = "chat" | "checklist" | "security";

export type ModelFitLevel = "recommended" | "fits_vram" | "partial_offload" | "too_large";

export interface OllamaModelCatalogEntry {
  tag: string;
  displayName: string;
  role: "coding" | "reasoning" | "embedding";
  weightGb: number;
  minMemoryGb: number;
  recommendedCtx: number;
  quantization: string;
  notes: string;
}

export interface ModelCompatibilityItem extends OllamaModelCatalogEntry {
  installed: boolean;
  fitLevel: ModelFitLevel;
  fitLabel: string;
  estimatedMemoryGb: number;
  fitReason: string;
}

export interface HardwareCapacitySummary {
  hasDiscreteGpu: boolean;
  gpuLabel: string;
  vramTotalGb: number;
  usableVramGb: number;
  totalRamGb: number;
  usableRamGb: number;
  cpuThreads: number;
  tierLabel: string;
  maxModelLabel: string;
  recommendedCodingTag: string;
  recommendedReasoningTag: string;
  swapNote: string;
}

export interface ReadinessCheckItem {
  id: "hardware" | "ollama" | "coding_model" | "reasoning_model" | "workspace";
  label: string;
  done: boolean;
  detail: string;
  actionLabel?: string;
  actionKind?:
    | "download_ollama"
    | "start_ollama"
    | "copy_ollama_install"
    | "pull_coding"
    | "pull_reasoning"
    | "open_folder"
    | "refresh";
}

export type OllamaChatRole = "system" | "user" | "assistant";

export interface OllamaChatMessage {
  id: string;
  role: OllamaChatRole;
  content: string;
  model?: string;
  createdAt: string;
  metrics?: OllamaChatMetrics;
}

export interface OllamaChatMetrics {
  ttftMs: number;
  tokensPerSec: number;
  promptTokens: number;
  completionTokens: number;
  loadDurationMs: number;
}

export interface OllamaChatResponse {
  model: string;
  content: string;
  metrics: OllamaChatMetrics;
}

export interface OllamaPullProgressEvent {
  modelTag: string;
  status: string;
  completedBytes: number;
  totalBytes: number;
  percent: number;
  done: boolean;
}
