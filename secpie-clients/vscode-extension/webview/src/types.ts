export type PermissionMode = "ask" | "auto-edit" | "plan" | "bypass";

export type ModelProfileMode = "efficiency" | "non-chinese";

export interface ImageAttachment {
  id: string;
  name: string;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  base64: string;
  bytes: number;
}

export interface ContextIndexSummary {
  indexedFiles: number;
  totalChunks: number;
  adrCount: number;
  semanticEnabled: boolean;
  embeddingModel: string | null;
  updatedAt: string | null;
}

export type AgentRoleId = "auto" | "frontend-expert" | "ui-ux-agent" | "backend-expert" | "architecture-agent";

export interface AgentSpecSummary {
  id: AgentRoleId;
  displayName: string;
  description: string;
  layers: string[];
  blockedTools: string[];
  postEditPacks: string[];
  source: "builtin" | "workspace";
}

export interface ContextReviewItem {
  id: string;
  kind: "file" | "adr" | "selection" | "rules";
  label: string;
  relPath: string;
  tokensEst: number;
  included: boolean;
  redactedCount: number;
}

export interface ContextReviewState {
  items: ContextReviewItem[];
  totalTokensEst: number;
  totalRedactions: number;
  activeAgentId: AgentRoleId;
}

export interface ProvenanceEntrySummary {
  timestamp: string;
  agentId: AgentRoleId;
  modelTag: string;
  intent: string;
  promptSha256: string;
  redactedCount: number;
  filesModified: string[];
  findingCount: number;
}

export interface ProvenanceSummary {
  totalEntries: number;
  totalRedactions: number;
  totalFindingsCaught: number;
  recentEntries: ProvenanceEntrySummary[];
}

export type ModelFitLevel = "recommended" | "fits_vram" | "partial_offload" | "too_large";

export interface HardwareReport {
  cpuThreads: number;
  totalRamGb: number;
  availableRamGb: number;
  gpuName: string | null;
  vramTotalGb: number;
  vramUsedGb: number;
  recommendedProfile: "rtx3080" | "laptop-cpu";
}

export interface HardwareCapacity {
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
  recommendedVisionTag: string;
  recommendedEmbeddingTag: string;
  swapNote: string;
}

export interface OllamaModelInfo {
  name: string;
  sizeBytes: number;
  digest: string;
  modifiedAt: string;
  parameterSize?: string;
  quantizationLevel?: string;
}

export interface ModelCompatibilityItem {
  tag: string;
  displayName: string;
  role: "coding" | "reasoning" | "vision" | "embedding";
  profileGroup: "efficiency" | "non-chinese" | "both";
  weightGb: number;
  minMemoryGb: number;
  recommendedCtx: number;
  quantization: string;
  notes: string;
  installed: boolean;
  fitLevel: ModelFitLevel;
  fitLabel: string;
  estimatedMemoryGb: number;
  fitReason: string;
}

export interface OllamaStatus {
  installed: boolean;
  binaryPath: string | null;
  running: boolean;
  baseUrl: string;
  version: string | null;
  installedModels: OllamaModelInfo[];
  loadedModels: { name: string; sizeVramBytes: number; expiresAt: string }[];
  error: string | null;
}

export interface OllamaInstallProbe {
  installed: boolean;
  binaryPath: string | null;
  installerDownloaded: boolean;
  installerPath: string | null;
  running: boolean;
  statusLabel: string;
}

export interface ReadinessCheckItem {
  id: "hardware" | "ollama" | "coding_model" | "reasoning_model" | "workspace";
  label: string;
  done: boolean;
  detail: string;
  actionLabel?: string;
  actionKind?:
    | "download_ollama"
    | "run_installer"
    | "start_ollama"
    | "pull_coding"
    | "pull_reasoning"
    | "open_folder"
    | "refresh";
}

export type ToolCallState = "pending_approval" | "running" | "done" | "error" | "rejected";

export interface ToolCallRecord {
  id: string;
  name: string;
  args: Record<string, unknown>;
  state: ToolCallState;
  output?: string;
  diffSummary?: string;
  filePath?: string;
  approved?: boolean;
  durationMs?: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  model?: string;
  timestamp: string;
  toolCalls?: ToolCallRecord[];
  checkpointId?: string;
  isPlan?: boolean;
  planApproved?: boolean;
  agentId?: AgentRoleId;
  redactedCount?: number;
  imageNames?: string[];
  metrics?: {
    ttftMs: number;
    tokensPerSec: number;
    promptTokens: number;
    completionTokens: number;
  };
}

export interface PendingFileEdit {
  relPath: string;
  additions: number;
  deletions: number;
  originalContent: string;
  proposedContent: string;
  status: "pending" | "kept" | "reverted";
}

export interface CheckpointSummary {
  id: string;
  label: string;
  timestamp: string;
  messageId: string;
  filesChanged: string[];
}

export interface SessionSummary {
  id: string;
  title: string;
  updatedAt: string;
  messageCount: number;
  model: string;
}

export interface ContextChip {
  id: string;
  kind: "file" | "selection" | "problems" | "git";
  label: string;
  value: string;
}

export interface PullProgress {
  modelTag: string;
  status: string;
  percent: number;
  done: boolean;
}

export interface SlashCommandDef {
  command: string;
  label: string;
  description: string;
}

export interface ExtensionStateSnapshot {
  hardware: HardwareReport | null;
  capacity: HardwareCapacity | null;
  models: ModelCompatibilityItem[];
  checklist: ReadinessCheckItem[];
  ollamaStatus: OllamaStatus | null;
  ollamaProbe: OllamaInstallProbe | null;
  watchingOllama: boolean;
  workspaceName: string;
  workspaceRoot: string;
  permissionMode: PermissionMode;
  codingModel: string;
  reasoningModel: string;
  activeModel: string;
  messages: ChatMessage[];
  streaming: boolean;
  pendingEdits: PendingFileEdit[];
  checkpoints: CheckpointSummary[];
  sessions: SessionSummary[];
  activeSessionId: string;
  contextTokensUsed: number;
  contextTokensMax: number;
  contextChips: ContextChip[];
  pullProgress: PullProgress | null;
  busyModelTag: string | null;
  activeView: "chat" | "setup" | "history";
  workspaceTrusted: boolean;
  activeAgentId: AgentRoleId;
  agents: AgentSpecSummary[];
  contextReview: ContextReviewState;
  provenance: ProvenanceSummary;
  modelProfile: ModelProfileMode;
  approverModel: string;
  visionModel: string;
  embeddingModel: string;
  contextIndex: ContextIndexSummary;
}

export type WebviewToHostMessage =
  | { type: "ready" }
  | { type: "refreshHardware" }
  | { type: "refreshOllama" }
  | { type: "downloadOllama" }
  | { type: "checkOllamaInstall" }
  | { type: "runOllamaInstaller" }
  | { type: "startOllama" }
  | { type: "pullModel"; tag: string }
  | {
      type: "selectModels";
      codingModel: string;
      reasoningModel: string;
      activeModel: string;
      approverModel?: string;
      visionModel?: string;
      embeddingModel?: string;
    }
  | { type: "setPermissionMode"; mode: PermissionMode }
  | { type: "sendMessage"; text: string; chips: ContextChip[]; images?: ImageAttachment[] }
  | { type: "stopGeneration" }
  | { type: "approveToolCall"; callId: string; remember?: boolean }
  | { type: "rejectToolCall"; callId: string }
  | { type: "approvePlan"; messageId: string }
  | { type: "openDiff"; relPath: string }
  | { type: "keepFile"; relPath: string }
  | { type: "revertFile"; relPath: string }
  | { type: "acceptAllEdits" }
  | { type: "rejectAllEdits" }
  | { type: "rewindToCheckpoint"; checkpointId: string; restoreFiles: boolean }
  | { type: "newSession" }
  | { type: "loadSession"; sessionId: string }
  | { type: "deleteSession"; sessionId: string }
  | { type: "forkFromMessage"; messageId: string }
  | { type: "searchMentions"; query: string }
  | { type: "removeContextChip"; id: string }
  | { type: "openInEditorTab" }
  | { type: "openFolder" }
  | { type: "setActiveView"; view: "chat" | "setup" | "history" }
  | { type: "insertCode"; code: string }
  | { type: "runSlashCommand"; command: string; args: string }
  | { type: "trustWorkspace" }
  | { type: "selectAgent"; agentId: AgentRoleId }
  | { type: "toggleContextItem"; itemId: string; included: boolean }
  | { type: "importRules" }
  | { type: "exportAudit" }
  | { type: "setModelProfile"; profile: ModelProfileMode }
  | { type: "rebuildContextIndex" };

export type HostToWebviewMessage =
  | { type: "stateSnapshot"; state: ExtensionStateSnapshot }
  | { type: "streamDelta"; messageId: string; delta: string; model: string }
  | { type: "streamEnd"; messageId: string; metrics?: ChatMessage["metrics"] }
  | { type: "pullProgress"; progress: PullProgress | null }
  | { type: "mentionResults"; items: ContextChip[] }
  | { type: "diffPreview"; edit: PendingFileEdit }
  | { type: "notice"; kind: "info" | "warning" | "error"; text: string };

export type PreviewHardwarePreset = "rtx3080" | "laptop-cpu" | "workstation24";
export type PreviewOllamaPreset = "ready" | "no_models" | "stopped" | "not_installed";

export interface PreviewScenario {
  hardware: PreviewHardwarePreset;
  ollama: PreviewOllamaPreset;
}
