import type {
  AgentRoleId, AgentSpecSummary, ChatMessage, CheckpointSummary, ContextChip,
  ContextIndexSummary, ContextReviewItem, ExtensionStateSnapshot, HardwareCapacity, HardwareReport,
  HostToWebviewMessage, ImageAttachment, ModelCompatibilityItem, ModelFitLevel, ModelProfileMode,
  OllamaInstallProbe, OllamaModelInfo, OllamaStatus, PendingFileEdit, PermissionMode, PreviewScenario,
  ProvenanceSummary, PullProgress, ReadinessCheckItem, SessionSummary,
  ToolCallRecord, WebviewToHostMessage,
} from "./types";

type Listener = (msg: HostToWebviewMessage) => void;
const listeners = new Set<Listener>();
const timers = new Set<ReturnType<typeof setTimeout>>();

const CATALOG = [
  { tag: "qwen3:1.7b", displayName: "Qwen 3 1.7B", role: "coding" as const, profileGroup: "efficiency" as const, weightGb: 1.4, minMemoryGb: 4, recommendedCtx: 8192, quantization: "Q4_K_M", notes: "Ultra-fast local assistant." },
  { tag: "qwen2.5-coder:3b", displayName: "Qwen 2.5 Coder 3B", role: "coding" as const, profileGroup: "efficiency" as const, weightGb: 2.0, minMemoryGb: 5, recommendedCtx: 8192, quantization: "Q4_K_M", notes: "Lightweight coding model." },
  { tag: "qwen2.5-coder:7b", displayName: "Qwen 2.5 Coder 7B", role: "coding" as const, profileGroup: "efficiency" as const, weightGb: 4.7, minMemoryGb: 7, recommendedCtx: 8192, quantization: "Q4_K_M", notes: "Balanced local coding default." },
  { tag: "qwen3:8b", displayName: "Qwen 3 8B", role: "reasoning" as const, profileGroup: "efficiency" as const, weightGb: 5.2, minMemoryGb: 8, recommendedCtx: 8192, quantization: "Q4_K_M", notes: "General reasoning & planning." },
  { tag: "deepseek-r1:8b", displayName: "DeepSeek-R1 8B", role: "reasoning" as const, profileGroup: "efficiency" as const, weightGb: 4.9, minMemoryGb: 8, recommendedCtx: 8192, quantization: "Q4_K_M", notes: "Security audits & plans." },
  { tag: "qwen2.5-coder:14b", displayName: "Qwen 2.5 Coder 14B", role: "coding" as const, profileGroup: "efficiency" as const, weightGb: 9.0, minMemoryGb: 12, recommendedCtx: 16384, quantization: "Q4_K_M", notes: "High-accuracy refactors." },
  { tag: "deepseek-r1:14b", displayName: "DeepSeek-R1 14B", role: "reasoning" as const, profileGroup: "efficiency" as const, weightGb: 9.0, minMemoryGb: 12, recommendedCtx: 16384, quantization: "Q4_K_M", notes: "Deep reasoning." },
  { tag: "qwen2.5-coder:32b", displayName: "Qwen 2.5 Coder 32B", role: "coding" as const, profileGroup: "efficiency" as const, weightGb: 19.8, minMemoryGb: 24, recommendedCtx: 16384, quantization: "Q4_K_M", notes: "Workstation coding." },
  { tag: "gemma3:4b", displayName: "Gemma 3 4B Vision", role: "vision" as const, profileGroup: "both" as const, weightGb: 3.3, minMemoryGb: 4.5, recommendedCtx: 8192, quantization: "Q4_K_M", notes: "Compact multimodal vision." },
  { tag: "qwen2.5vl:7b", displayName: "Qwen 2.5 VL 7B", role: "vision" as const, profileGroup: "efficiency" as const, weightGb: 5.4, minMemoryGb: 7.2, recommendedCtx: 8192, quantization: "Q4_K_M", notes: "UI screenshot review." },
  { tag: "llama3.2-vision:11b", displayName: "Llama 3.2 Vision 11B", role: "vision" as const, profileGroup: "non-chinese" as const, weightGb: 7.9, minMemoryGb: 10.5, recommendedCtx: 8192, quantization: "Q4_K_M", notes: "Non-Chinese vision slot." },
  { tag: "llama3.2:3b", displayName: "Llama 3.2 3B", role: "coding" as const, profileGroup: "non-chinese" as const, weightGb: 2.0, minMemoryGb: 3.5, recommendedCtx: 8192, quantization: "Q4_K_M", notes: "Non-Chinese fast coding." },
  { tag: "gemma3:12b", displayName: "Gemma 3 12B", role: "reasoning" as const, profileGroup: "non-chinese" as const, weightGb: 8.1, minMemoryGb: 10.5, recommendedCtx: 8192, quantization: "Q4_K_M", notes: "Non-Chinese reviewer." },
  { tag: "devstral:24b", displayName: "Devstral 24B", role: "coding" as const, profileGroup: "non-chinese" as const, weightGb: 14.3, minMemoryGb: 16.5, recommendedCtx: 16384, quantization: "Q4_K_M", notes: "Non-Chinese agentic coding." },
  { tag: "nomic-embed-text", displayName: "Nomic Embed Text", role: "embedding" as const, profileGroup: "both" as const, weightGb: 0.3, minMemoryGb: 2, recommendedCtx: 8192, quantization: "F16", notes: "Local semantic embeddings." },
];

const ALL_MENTIONS: ContextChip[] = [
  { id: "m-auth", kind: "file", label: "@src/auth.ts", value: "src/auth.ts" },
  { id: "m-ledger", kind: "file", label: "@src/ledger.rs", value: "src/ledger.rs" },
  { id: "m-config", kind: "file", label: "@src/config.json", value: "src/config.json" },
  { id: "m-sel", kind: "selection", label: "@selection", value: "Selected lines 18-32" },
  { id: "m-prob", kind: "problems", label: "@problems", value: "2 SECPIE diagnostics" },
  { id: "m-git", kind: "git", label: "@git", value: "git diff (1 modified file)" },
];

const LEDGER_ORIG = `pub fn settle(raw: &str) -> i64 {\n    let parsed: i64 = raw.trim().parse().unwrap();\n    let fee = parsed / 100;\n    parsed - fee\n}\n`;
const LEDGER_NEXT = `pub fn settle(raw: &str) -> Result<i64, String> {\n    let parsed: i64 = raw.trim().parse().map_err(|e| format!("invalid amount: {e}"))?;\n    if parsed < 0 { return Err("amount must be non-negative".to_string()); }\n    let fee = parsed / 100;\n    Ok(parsed - fee)\n}\n`;

const PREVIEW_AGENTS: AgentSpecSummary[] = [
  { id: "auto", displayName: "Auto", description: "General local coding agent", layers: ["*"], blockedTools: [], postEditPacks: ["owasp-core", "best-practices"], source: "builtin" },
  { id: "frontend-expert", displayName: "Frontend Expert", description: "UI components, state & E2E tests", layers: ["ui", "components", "hooks"], blockedTools: ["run_terminal_command"], postEditPacks: ["owasp-core", "regulated-compliance", "supply-chain-backdoor", "modularization", "best-practices"], source: "builtin" },
  { id: "ui-ux-agent", displayName: "UI/UX Agent", description: "Design tokens, accessibility & styles", layers: ["design-system", "tokens", "styles"], blockedTools: ["run_terminal_command"], postEditPacks: ["regulated-compliance", "modularization", "best-practices"], source: "builtin" },
  { id: "backend-expert", displayName: "Backend Expert", description: "APIs, SQL & domain services", layers: ["api", "services", "domain"], blockedTools: ["run_terminal_command"], postEditPacks: ["owasp-core", "regulated-compliance", "supply-chain-backdoor", "modularization", "best-practices"], source: "builtin" },
  { id: "architecture-agent", displayName: "Architecture Agent", description: "ADRs & layer boundaries (read-only)", layers: ["*"], blockedTools: ["run_terminal_command", "edit_file", "create_file"], postEditPacks: ["modularization", "supply-chain-backdoor", "best-practices"], source: "builtin" },
];

let activeAgentId: AgentRoleId = "auto";
let contextReviewItems: ContextReviewItem[] = [
  { id: "ctx-ledger", kind: "file", label: "src/ledger.rs", relPath: "src/ledger.rs", tokensEst: 180, included: true, redactedCount: 0 },
  { id: "ctx-adr", kind: "adr", label: "docs/adr-001-parameterized-sql.md", relPath: "docs/adr-001-parameterized-sql.md", tokensEst: 240, included: true, redactedCount: 0 },
  { id: "ctx-rules", kind: "rules", label: "SECPIE.md", relPath: "SECPIE.md", tokensEst: 150, included: true, redactedCount: 0 },
];
let provenanceState: ProvenanceSummary = {
  totalEntries: 1, totalRedactions: 0, totalFindingsCaught: 1,
  recentEntries: [{
    timestamp: nowIso(), agentId: "backend-expert", modelTag: "qwen2.5-coder:7b",
    intent: "advisory_readonly", promptSha256: "a3f91b2c88d04e71", redactedCount: 0,
    filesModified: [], findingCount: 1,
  }],
};

let scenario: PreviewScenario = { hardware: "rtx3080", ollama: "ready" };
let installedModels: OllamaModelInfo[] = defaultModels();
let installerDownloaded = false;
let watchingOllama = false;
let activeView: "chat" | "setup" | "history" = "chat";
let permissionMode: PermissionMode = "ask";
let modelProfile: ModelProfileMode = "efficiency";
let codingModel = "qwen2.5-coder:7b";
let reasoningModel = "deepseek-r1:8b";
let approverModel = "qwen3:8b";
let visionModel = "gemma3:4b";
let embeddingModel = "nomic-embed-text";
let activeModel = "qwen2.5-coder:7b";
let contextIndex: ContextIndexSummary = { indexedFiles: 12, totalChunks: 34, adrCount: 1, semanticEnabled: true, embeddingModel: "nomic-embed-text", updatedAt: nowIso() };
let streaming = false;
let pullProgress: PullProgress | null = null;
let busyModelTag: string | null = null;
let activeSessionId = "sess-1";
let pendingEdits: PendingFileEdit[] = [];
let checkpoints: CheckpointSummary[] = [];
let contextChips: ContextChip[] = [ALL_MENTIONS[1]];
let sessions: SessionSummary[] = [{ id: "sess-1", title: "SecPie Code Session", updatedAt: nowIso(), messageCount: 1, model: activeModel }];
let messages: ChatMessage[] = [{
  id: "msg-welcome", role: "assistant", model: activeModel, timestamp: nowIso(),
  content: "Ready in **SecPie Code** (local Ollama preview). Try `/plan`, `/security`, `/review`, or ask me to refactor `@src/ledger.rs`.",
}];
const sessionApprovedTools = new Set<string>();
const storedSessions = new Map<string, ChatMessage[]>();

function nowIso(): string { return new Date().toISOString(); }
function uid(prefix: string): string { return `${prefix}-${Math.random().toString(36).slice(2, 8)}`; }
function emit(msg: HostToWebviewMessage): void { listeners.forEach((cb) => cb(msg)); }
function later(ms: number, fn: () => void): void { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); }
function clearTimers(): void { timers.forEach((id) => clearTimeout(id)); timers.clear(); }

function defaultModels(): OllamaModelInfo[] {
  return ["qwen2.5-coder:7b", "deepseek-r1:8b", "qwen3:8b", "nomic-embed-text"].map((name) => ({
    name, sizeBytes: 4_700_000_000, digest: "sha256:preview", modifiedAt: nowIso(),
  }));
}

function getHardware(): HardwareReport {
  if (scenario.hardware === "laptop-cpu") return { cpuThreads: 12, totalRamGb: 16, availableRamGb: 7.2, gpuName: null, vramTotalGb: 0, vramUsedGb: 0, recommendedProfile: "laptop-cpu" };
  if (scenario.hardware === "workstation24") return { cpuThreads: 24, totalRamGb: 32, availableRamGb: 22.4, gpuName: "NVIDIA GeForce RTX 4090", vramTotalGb: 24, vramUsedGb: 2.1, recommendedProfile: "rtx3080" };
  return { cpuThreads: 20, totalRamGb: 16, availableRamGb: 6.8, gpuName: "NVIDIA GeForce RTX 3080", vramTotalGb: 10, vramUsedGb: 1.4, recommendedProfile: "rtx3080" };
}

function computeCapacity(hw: HardwareReport, profile: ModelProfileMode): HardwareCapacity {
  const usableVramGb = hw.vramTotalGb >= 4 ? Math.max(0, Number((hw.vramTotalGb - 1.5).toFixed(1))) : 0;
  const usableRamGb = Math.max(2, Number((hw.totalRamGb - 4).toFixed(1)));
  const nonCn = profile === "non-chinese";
  if (hw.vramTotalGb >= 20) return { hasDiscreteGpu: true, gpuLabel: hw.gpuName ?? "GPU", vramTotalGb: hw.vramTotalGb, usableVramGb, totalRamGb: hw.totalRamGb, usableRamGb, cpuThreads: hw.cpuThreads, tierLabel: "24 GB+ Workstation", maxModelLabel: "Up to 32B Q4 (16K ctx)", recommendedCodingTag: nonCn ? "devstral:24b" : "qwen2.5-coder:14b", recommendedReasoningTag: nonCn ? "gemma3:12b" : "deepseek-r1:14b", recommendedVisionTag: nonCn ? "llama3.2-vision:11b" : "qwen2.5vl:7b", recommendedEmbeddingTag: "nomic-embed-text", swapNote: "Dual models stay fast with minimal swapping." };
  if (hw.vramTotalGb >= 8) return { hasDiscreteGpu: true, gpuLabel: hw.gpuName ?? "GPU", vramTotalGb: hw.vramTotalGb, usableVramGb, totalRamGb: hw.totalRamGb, usableRamGb, cpuThreads: hw.cpuThreads, tierLabel: "8-12 GB Dedicated GPU", maxModelLabel: "Up to 8B full VRAM / 14B partial", recommendedCodingTag: nonCn ? "llama3.2:3b" : "qwen2.5-coder:7b", recommendedReasoningTag: nonCn ? "gemma3:12b" : "deepseek-r1:8b", recommendedVisionTag: nonCn ? "gemma3:4b" : "qwen2.5vl:7b", recommendedEmbeddingTag: "nomic-embed-text", swapNote: "Auto-unloads inactive model with keep_alive: 0." };
  return { hasDiscreteGpu: false, gpuLabel: "CPU Only", vramTotalGb: 0, usableVramGb: 0, totalRamGb: hw.totalRamGb, usableRamGb, cpuThreads: hw.cpuThreads, tierLabel: "CPU Laptop Mode", maxModelLabel: "Up to 3B-7B Q4 (8K ctx)", recommendedCodingTag: nonCn ? "llama3.2:3b" : "qwen2.5-coder:3b", recommendedReasoningTag: nonCn ? "gemma3:4b" : "qwen3:1.7b", recommendedVisionTag: "gemma3:4b", recommendedEmbeddingTag: "nomic-embed-text", swapNote: "RAM-bound inference; prefer compact models." };
}

function normTag(tag: string): string { return tag.endsWith(":latest") ? tag.slice(0, -7) : tag; }

function evaluateModels(cap: HardwareCapacity): ModelCompatibilityItem[] {
  const installedSet = new Set(installedModels.map((m) => normTag(m.name)));
  return CATALOG.map((entry) => {
    const installed = installedSet.has(normTag(entry.tag));
    const est = Number((entry.weightGb * 1.15).toFixed(1));
    let fitLevel: ModelFitLevel = "too_large";
    let fitLabel = "Too Large";
    let fitReason = `Requires ~${entry.minMemoryGb} GB memory.`;
    if (entry.tag === cap.recommendedCodingTag || entry.tag === cap.recommendedReasoningTag || entry.tag === cap.recommendedVisionTag) {
      fitLevel = "recommended"; fitLabel = "Recommended"; fitReason = `Optimal match for ${cap.tierLabel}.`;
    } else if (cap.usableVramGb >= est) {
      fitLevel = "fits_vram"; fitLabel = "Fits VRAM"; fitReason = `Fits inside ${cap.usableVramGb} GB usable VRAM.`;
    } else if (cap.usableRamGb >= entry.minMemoryGb) {
      fitLevel = "partial_offload"; fitLabel = "Partial Offload"; fitReason = `Runs with CPU RAM offload (${cap.usableRamGb} GB usable).`;
    }
    return { ...entry, installed, fitLevel, fitLabel, estimatedMemoryGb: est, fitReason };
  });
}

function getOllamaStatus(): OllamaStatus {
  const installed = scenario.ollama !== "not_installed";
  const running = scenario.ollama === "ready" || scenario.ollama === "no_models";
  return {
    installed, binaryPath: installed ? "C:\\Users\\Dev\\AppData\\Local\\Programs\\Ollama\\ollama.exe" : null,
    running, baseUrl: "http://127.0.0.1:11434", version: running ? "0.6.4" : null,
    installedModels: running ? installedModels : [],
    loadedModels: running && installedModels.length > 0 ? [{ name: activeModel, sizeVramBytes: 4_700_000_000, expiresAt: nowIso() }] : [],
    error: !installed ? "Ollama is not installed." : !running ? "Ollama service is stopped." : null,
  };
}

function getProbe(): OllamaInstallProbe {
  const installed = scenario.ollama !== "not_installed";
  const running = scenario.ollama === "ready" || scenario.ollama === "no_models";
  const statusLabel = running ? "Installed & Running" : installed ? "Installed (Stopped)" : installerDownloaded ? "Installer Downloaded" : "Not Downloaded";
  return { installed, binaryPath: installed ? "C:\\Ollama\\ollama.exe" : null, installerDownloaded, installerPath: installerDownloaded ? "C:\\Users\\Dev\\Downloads\\OllamaSetup.exe" : null, running, statusLabel };
}

function buildChecklist(hw: HardwareReport, cap: HardwareCapacity, st: OllamaStatus, probe: OllamaInstallProbe): ReadinessCheckItem[] {
  const hasCoding = st.installedModels.some((m) => normTag(m.name) === normTag(codingModel));
  const hasReason = st.installedModels.some((m) => normTag(m.name) === normTag(reasoningModel));
  return [
    { id: "hardware", label: "Hardware Detected", done: true, detail: `${cap.gpuLabel} · ${hw.totalRamGb} GB RAM (${hw.cpuThreads} threads)` },
    {
      id: "ollama", label: "Local Ollama Runtime", done: st.installed && st.running,
      detail: st.running ? `Running at ${st.baseUrl}` : st.installed ? "Installed but stopped" : probe.installerDownloaded ? "OllamaSetup.exe found in Downloads" : "Not installed yet",
      actionLabel: st.running ? undefined : st.installed ? "Start Ollama" : probe.installerDownloaded ? "Run Installer" : "Download Ollama",
      actionKind: st.running ? undefined : st.installed ? "start_ollama" : probe.installerDownloaded ? "run_installer" : "download_ollama",
    },
    { id: "coding_model", label: "Coding Model", done: hasCoding, detail: hasCoding ? codingModel : `Recommended: ${cap.recommendedCodingTag}`, actionLabel: hasCoding ? undefined : "Install Coding", actionKind: hasCoding ? undefined : "pull_coding" },
    { id: "reasoning_model", label: "Reasoning Model", done: hasReason, detail: hasReason ? reasoningModel : `Recommended: ${cap.recommendedReasoningTag}`, actionLabel: hasReason ? undefined : "Install Reasoning", actionKind: hasReason ? undefined : "pull_reasoning" },
    { id: "workspace", label: "Workspace Ready", done: true, detail: "secpie-demo (local sandbox)" },
  ];
}

function buildSnapshot(): ExtensionStateSnapshot {
  const hardware = getHardware();
  const capacity = computeCapacity(hardware, modelProfile);
  const ollamaStatus = getOllamaStatus();
  const ollamaProbe = getProbe();
  return {
    hardware, capacity, models: evaluateModels(capacity), checklist: buildChecklist(hardware, capacity, ollamaStatus, ollamaProbe),
    ollamaStatus, ollamaProbe, watchingOllama, workspaceName: "secpie-demo", workspaceRoot: "H:\\Projects\\secpie-demo",
    permissionMode, codingModel, reasoningModel, activeModel, messages: [...messages], streaming,
    pendingEdits: [...pendingEdits], checkpoints: [...checkpoints], sessions: [...sessions], activeSessionId,
    contextTokensUsed: 1240 + messages.length * 190, contextTokensMax: 8192, contextChips: [...contextChips],
    pullProgress, busyModelTag, activeView, workspaceTrusted: true,
    activeAgentId, agents: PREVIEW_AGENTS,
    contextReview: {
      items: [...contextReviewItems],
      totalTokensEst: contextReviewItems.filter((i) => i.included).reduce((sum, i) => sum + i.tokensEst, 0),
      totalRedactions: contextReviewItems.reduce((sum, i) => sum + i.redactedCount, 0),
      activeAgentId,
    },
    provenance: { ...provenanceState, recentEntries: [...provenanceState.recentEntries] },
    modelProfile, approverModel, visionModel, embeddingModel, contextIndex: { ...contextIndex },
  };
}

function pushSnapshot(): void { emit({ type: "stateSnapshot", state: buildSnapshot() }); }
function saveCurrentSession(): void {
  storedSessions.set(activeSessionId, [...messages]);
  sessions = sessions.map((s) => s.id === activeSessionId ? { ...s, messageCount: messages.length, updatedAt: nowIso(), model: activeModel } : s);
}

function streamReply(msgId: string, fullText: string, model: string, onDone?: () => void): void {
  streaming = true;
  pushSnapshot();
  const chunks = fullText.match(/.{1,42}/gs) ?? [fullText];
  let idx = 0;
  const tick = (): void => {
    if (!streaming || idx >= chunks.length) {
      streaming = false;
      const metrics = { ttftMs: 118, tokensPerSec: 44.2, promptTokens: 210, completionTokens: Math.max(24, Math.round(fullText.length / 4)) };
      messages = messages.map((m) => m.id === msgId ? { ...m, content: fullText, metrics } : m);
      emit({ type: "streamEnd", messageId: msgId, metrics });
      onDone?.();
      saveCurrentSession();
      pushSnapshot();
      return;
    }
    const delta = chunks[idx++];
    messages = messages.map((m) => m.id === msgId ? { ...m, content: m.content + delta } : m);
    emit({ type: "streamDelta", messageId: msgId, delta, model });
    later(35, tick);
  };
  later(30, tick);
}

function proposeLedgerEdit(msgId: string): void {
  const callId = uid("call");
  const autoApprove = permissionMode === "auto-edit" || permissionMode === "bypass" || sessionApprovedTools.has("edit_file");
  const call: ToolCallRecord = {
    id: callId, name: "edit_file", filePath: "src/ledger.rs", diffSummary: "+4 -2",
    args: { path: "src/ledger.rs", summary: "Replace .unwrap() with explicit Result error handling" },
    state: autoApprove ? "done" : "pending_approval", approved: autoApprove,
    output: autoApprove ? "Applied edit (+4 -2) to src/ledger.rs" : undefined,
  };
  messages = messages.map((m) => m.id === msgId ? { ...m, toolCalls: [...(m.toolCalls ?? []), call] } : m);
  if (autoApprove) applySimulatedEdit(msgId);
  pushSnapshot();
}

function applySimulatedEdit(msgId: string): void {
  const cpId = uid("cp");
  checkpoints = [{ id: cpId, label: "Before edit src/ledger.rs", timestamp: nowIso(), messageId: msgId, filesChanged: ["src/ledger.rs"] }, ...checkpoints];
  pendingEdits = [{ relPath: "src/ledger.rs", additions: 4, deletions: 2, originalContent: LEDGER_ORIG, proposedContent: LEDGER_NEXT, status: "pending" }, ...pendingEdits.filter((e) => e.relPath !== "src/ledger.rs")];
  messages = messages.map((m) => m.id === msgId ? { ...m, checkpointId: cpId } : m);
}

function handleSendMessage(rawText: string, images?: ImageAttachment[]): void {
  const text = rawText.trim();
  if (!text) return;
  if (text.startsWith("/")) {
    const [cmd, ...rest] = text.split(/\s+/);
    handleSlash(cmd, rest.join(" "));
    return;
  }
  const hasImages = Boolean(images && images.length > 0);
  const userMsg: ChatMessage = { id: uid("u"), role: "user", content: text, timestamp: nowIso(), imageNames: hasImages ? images?.map((i) => i.name) : undefined };
  const asstId = uid("a");
  const isPlan = permissionMode === "plan";
  const model = hasImages ? (visionModel || "gemma3:4b") : isPlan ? reasoningModel : activeModel;
  const readCall: ToolCallRecord = {
    id: uid("read"), name: "read_file", filePath: "src/ledger.rs", state: "done",
    args: { path: "src/ledger.rs" }, durationMs: 2, output: "Read 5 lines from src/ledger.rs",
  };
  messages = [...messages, userMsg, {
    id: asstId, role: "assistant", model, agentId: activeAgentId, content: "", timestamp: nowIso(), isPlan, planApproved: false,
    toolCalls: [readCall],
  }];
  if (isPlan) {
    streamReply(asstId, "### Execution Plan\n1. Read `src/ledger.rs` and confirm the `.unwrap()` panic site (`SECPIE-BP-001`).\n2. Return `Result<i64, String>` with non-negative validation.\n3. Run offline `SECPIE-*` scan to verify zero findings.\n\nClick **Approve & Execute** to apply this plan.", model);
    return;
  }
  const reply = `### Root Cause\nI inspected \`src/ledger.rs\` and found an unsafe \`.unwrap()\` on line 2 (\`SECPIE-BP-001\`).\n\n### Suggested Fix\n- Parse input with \`map_err\` instead of panicking.\n- Reject negative amounts before calculating fees.\n\n\`\`\`rust\npub fn settle(raw: &str) -> Result<i64, String> {\n    let parsed: i64 = raw.trim().parse().map_err(|e| format!("invalid amount: {e}"))?;\n    if parsed < 0 { return Err("amount must be non-negative".to_string()); }\n    Ok(parsed - parsed / 100)\n}\n\`\`\`\n\nProposed edit for \`src/ledger.rs\` (+4 -2).`;
  streamReply(asstId, reply, model, () => proposeLedgerEdit(asstId));
}

function handleSlash(cmd: string, args: string): void {
  if (cmd === "/clear") { messages = []; pendingEdits = []; pushSnapshot(); return; }
  if (cmd === "/models") { activeView = "setup"; pushSnapshot(); return; }
  if (cmd === "/plan") { permissionMode = "plan"; handleSendMessage(args || "Refactor src/ledger.rs safely"); return; }
  if (cmd === "/edit") { permissionMode = "auto-edit"; handleSendMessage(args || "Replace unwrap in src/ledger.rs"); return; }
  if (cmd === "/ask") { permissionMode = "ask"; pushSnapshot(); return; }
  if (cmd === "/compact") {
    messages = [{ id: uid("s"), role: "system", content: "Conversation compacted to preserve local context window.", timestamp: nowIso() }, ...messages.slice(-2)];
    pushSnapshot();
    return;
  }
  if (cmd === "/rewind") {
    if (checkpoints[0]) handleRewind(checkpoints[0].id, true);
    return;
  }
  const asstId = uid("a");
  const model = cmd === "/review" || cmd === "/security" ? reasoningModel : activeModel;
  const text = cmd === "/security"
    ? "Offline `SECPIE-*` scan completed:\n- **SECPIE-BP-001** `src/ledger.rs:2` — avoid `.unwrap()` in production code.\n- **SECPIE-OWASP-001** `src/auth.ts:14` — verify parameterized SQL query."
    : cmd === "/review"
      ? "Code review summary for `src/ledger.rs`:\n- Validate negative amounts before computing fees.\n- Replace `.unwrap()` with contextual `Result` errors."
      : "Created `SECPIE.md` project instructions (0 external egress, strict TS, no Rust `.unwrap()`).";
  messages = [...messages, { id: uid("u"), role: "user", content: `${cmd} ${args}`.trim(), timestamp: nowIso() }, { id: asstId, role: "assistant", model, content: "", timestamp: nowIso() }];
  streamReply(asstId, text, model);
}

function handlePull(tag: string): void {
  busyModelTag = tag;
  const steps = [25, 65, 100];
  steps.forEach((pct, i) => later((i + 1) * 180, () => {
    const done = pct === 100;
    pullProgress = { modelTag: tag, status: done ? "success" : `Pulling ${tag}...`, percent: pct, done };
    emit({ type: "pullProgress", progress: pullProgress });
    if (done) {
      if (!installedModels.some((m) => normTag(m.name) === normTag(tag))) {
        installedModels = [...installedModels, { name: tag, sizeBytes: 4_700_000_000, digest: "sha256:sim", modifiedAt: nowIso() }];
      }
      scenario = { ...scenario, ollama: "ready" };
      activeModel = tag;
      busyModelTag = null;
      later(250, () => { pullProgress = null; emit({ type: "pullProgress", progress: null }); pushSnapshot(); });
    }
    pushSnapshot();
  }));
}

function handleRewind(checkpointId: string, restoreFiles: boolean): void {
  const cp = checkpoints.find((c) => c.id === checkpointId);
  if (!cp) return;
  const idx = messages.findIndex((m) => m.id === cp.messageId);
  if (idx >= 0) messages = messages.slice(0, idx + 1);
  if (restoreFiles) pendingEdits = [];
  pushSnapshot();
}

export function subscribePreview(cb: Listener): () => void { listeners.add(cb); return () => { listeners.delete(cb); }; }

export function setPreviewScenarioState(preset: PreviewScenario): void {
  clearTimers();
  scenario = { ...preset };
  watchingOllama = false;
  installerDownloaded = false;
  busyModelTag = null;
  pullProgress = null;
  installedModels = preset.ollama === "ready" ? defaultModels() : [];
  pushSnapshot();
}

function handleMetaMessage(msg: WebviewToHostMessage): boolean {
  switch (msg.type) {
    case "newSession": {
      saveCurrentSession();
      const id = uid("sess");
      activeSessionId = id; messages = []; pendingEdits = [];
      sessions = [{ id, title: `Session ${sessions.length + 1}`, updatedAt: nowIso(), messageCount: 0, model: activeModel }, ...sessions];
      pushSnapshot(); return true;
    }
    case "loadSession":
      saveCurrentSession(); activeSessionId = msg.sessionId; messages = [...(storedSessions.get(msg.sessionId) ?? [])]; activeView = "chat"; pushSnapshot(); return true;
    case "deleteSession":
      sessions = sessions.filter((s) => s.id !== msg.sessionId); storedSessions.delete(msg.sessionId); pushSnapshot(); return true;
    case "forkFromMessage": {
      const idx = messages.findIndex((m) => m.id === msg.messageId);
      const id = uid("sess");
      storedSessions.set(id, messages.slice(0, idx >= 0 ? idx + 1 : messages.length));
      sessions = [{ id, title: "Forked Session", updatedAt: nowIso(), messageCount: idx + 1, model: activeModel }, ...sessions];
      pushSnapshot(); return true;
    }
    case "searchMentions": {
      const q = msg.query.trim().toLowerCase();
      emit({ type: "mentionResults", items: ALL_MENTIONS.filter((c) => !q || c.label.toLowerCase().includes(q) || c.value.toLowerCase().includes(q)) });
      return true;
    }
    case "selectAgent": activeAgentId = msg.agentId; pushSnapshot(); return true;
    case "toggleContextItem":
      contextReviewItems = contextReviewItems.map((i) => i.id === msg.itemId ? { ...i, included: msg.included } : i);
      pushSnapshot(); return true;
    case "importRules":
      emit({ type: "notice", kind: "info", text: "Preview: consolidated rules into .secpie/SECPIE.md (0 hidden Unicode stripped)." });
      return true;
    case "exportAudit":
      emit({ type: "notice", kind: "info", text: `Audit summary: ${provenanceState.totalEntries} turns, ${provenanceState.totalRedactions} redacted, ${provenanceState.totalFindingsCaught} findings caught.` });
      return true;
    case "setModelProfile": modelProfile = msg.profile; pushSnapshot(); return true;
    case "rebuildContextIndex":
      contextIndex = { ...contextIndex, indexedFiles: contextIndex.indexedFiles + 1, totalChunks: contextIndex.totalChunks + 3, updatedAt: nowIso() };
      emit({ type: "notice", kind: "info", text: `Reindexed ${contextIndex.indexedFiles} files (${contextIndex.totalChunks} chunks, ${contextIndex.adrCount} ADRs).` });
      pushSnapshot(); return true;
    default: return false;
  }
}

export function handlePreviewMessage(msg: WebviewToHostMessage): void {
  if (handleMetaMessage(msg)) return;
  switch (msg.type) {
    case "ready": case "refreshHardware": case "refreshOllama": case "checkOllamaInstall": pushSnapshot(); return;
    case "setActiveView": activeView = msg.view; pushSnapshot(); return;
    case "setPermissionMode": permissionMode = msg.mode; pushSnapshot(); return;
    case "selectModels":
      codingModel = msg.codingModel; reasoningModel = msg.reasoningModel; activeModel = msg.activeModel;
      if (msg.approverModel !== undefined) approverModel = msg.approverModel;
      if (msg.visionModel !== undefined) visionModel = msg.visionModel;
      if (msg.embeddingModel !== undefined) embeddingModel = msg.embeddingModel;
      pushSnapshot(); return;
    case "downloadOllama":
      watchingOllama = true; pushSnapshot();
      later(1200, () => { installerDownloaded = true; watchingOllama = false; pushSnapshot(); });
      return;
    case "runOllamaInstaller":
      installerDownloaded = false; watchingOllama = false; scenario = { ...scenario, ollama: installedModels.length > 0 ? "ready" : "no_models" }; pushSnapshot(); return;
    case "startOllama":
      if (scenario.ollama !== "not_installed") scenario = { ...scenario, ollama: installedModels.length > 0 ? "ready" : "no_models" };
      pushSnapshot(); return;
    case "pullModel": handlePull(msg.tag); return;
    case "sendMessage": handleSendMessage(msg.text, msg.images); return;
    case "runSlashCommand": handleSlash(msg.command, msg.args); return;
    case "stopGeneration": streaming = false; pushSnapshot(); return;
    case "approvePlan":
      messages = messages.map((m) => m.id === msg.messageId ? { ...m, planApproved: true } : m);
      proposeLedgerEdit(msg.messageId); return;
    case "approveToolCall": {
      if (msg.remember) sessionApprovedTools.add("edit_file");
      let targetMsgId = "";
      messages = messages.map((m) => {
        if (!m.toolCalls?.some((c) => c.id === msg.callId)) return m;
        targetMsgId = m.id;
        return { ...m, toolCalls: m.toolCalls.map((c) => c.id === msg.callId ? { ...c, state: "done", approved: true, output: "Applied edit (+4 -2) to src/ledger.rs" } : c) };
      });
      if (targetMsgId) applySimulatedEdit(targetMsgId);
      pushSnapshot(); return;
    }
    case "rejectToolCall":
      messages = messages.map((m) => ({ ...m, toolCalls: m.toolCalls?.map((c) => c.id === msg.callId ? { ...c, state: "rejected", approved: false, output: "Rejected by user." } : c) }));
      pushSnapshot(); return;
    case "openDiff": {
      const edit = pendingEdits.find((e) => e.relPath === msg.relPath);
      if (edit) emit({ type: "diffPreview", edit });
      return;
    }
    case "keepFile": pendingEdits = pendingEdits.map((e) => e.relPath === msg.relPath ? { ...e, status: "kept" } : e); pushSnapshot(); return;
    case "revertFile": pendingEdits = pendingEdits.map((e) => e.relPath === msg.relPath ? { ...e, status: "reverted" } : e); pushSnapshot(); return;
    case "acceptAllEdits": pendingEdits = pendingEdits.map((e) => ({ ...e, status: "kept" })); pushSnapshot(); return;
    case "rejectAllEdits": pendingEdits = []; pushSnapshot(); return;
    case "rewindToCheckpoint": handleRewind(msg.checkpointId, msg.restoreFiles); return;
    case "removeContextChip": contextChips = contextChips.filter((c) => c.id !== msg.id); pushSnapshot(); return;
    case "insertCode": emit({ type: "notice", kind: "info", text: "Preview mode: snippet copied/ready to insert in VS Code." }); return;
    case "openInEditorTab": case "openFolder": emit({ type: "notice", kind: "info", text: "Available inside the VS Code desktop extension." }); return;
    case "trustWorkspace": emit({ type: "notice", kind: "info", text: "Preview mode: workspace is already trusted." }); return;
  }
}
