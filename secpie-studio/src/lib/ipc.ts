import { invoke } from "@tauri-apps/api/core";
import {
  AGENT_CATALOG,
  PREVIEW_AUDIT,
  PREVIEW_EVALS,
  PREVIEW_FINDINGS,
  PREVIEW_FIX_ATTEMPTS,
  PREVIEW_MEMORY,
  PREVIEW_MODELS,
  PREVIEW_SCAN_REPORT,
} from "./previewData";
import {
  getSimulatedHardware,
  getSimulatedOllamaStatus,
  readSimulatedFile,
  simulateCheckToolInstallStatus,
  simulateLaunchDownloadedInstaller,
  simulateOllamaChat,
  simulateOpenToolDownload,
  simulatePullModel,
  simulateRunSmokeScan,
  simulateScanContent,
  simulateStartOllama,
  writeSimulatedFile,
} from "./previewSimulator";
import type { ToolDownloadAction, ToolInstallProbe } from "./toolsCatalog";
import {
  PREVIEW_DEMO_ROOT,
  PREVIEW_PLUGIN_STATUS,
  PREVIEW_PLUGIN_TEST,
  PREVIEW_STUDIO_STATE,
  PREVIEW_TREE,
  PREVIEW_WINDOWS,
} from "./previewWorkspace";
import type {
  AgentDescriptor,
  AntigravityPluginInstallResult,
  AntigravityPluginStatus,
  AntigravityPluginTestResult,
  AppMeta,
  AuditAndProvenance,
  EvalScorecard,
  EvalScorecardResult,
  FactoryModelSlots,
  Finding,
  FixAttempt,
  HardwareProfileId,
  HardwareReport,
  LaunchZedResult,
  MemoryEntry,
  MemoryKind,
  ModelVerificationItem,
  OllamaChatResponse,
  OllamaChatRole,
  OllamaStatus,
  PullOllamaResult,
  SaveModelSlotsResult,
  StudioPrefsPayload,
  StudioState,
  TimedScanReport,
  WizardConfigResult,
  WorkspaceFileContent,
  WorkspaceSession,
  WorkspaceTree,
  WriteFileResult,
  ZedWireResult,
} from "./types";

interface RustSubcommandResult {
  available: boolean;
  status: string;
  maxIterations: number | null;
  message: string;
  data: unknown;
}

let previewStudioMemory: StudioState = { ...PREVIEW_STUDIO_STATE };

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function normalizeModelStatus(raw: string): ModelVerificationItem["status"] {
  if (raw === "ok" || raw === "verified") return "verified";
  if (raw === "mismatch" || raw === "error") return "mismatch";
  if (raw === "placeholder" || raw === "placeholder_hash") return "placeholder_hash";
  return "pending_download";
}

function normalizeMemoryKind(raw: string): MemoryKind {
  switch (raw.toLowerCase()) {
    case "verifiedfix":
    case "verified_fix":
      return "VerifiedFix";
    case "convention":
      return "Convention";
    case "usercorrection":
    case "user_correction":
      return "UserCorrection";
    default:
      return "Lesson";
  }
}

async function callTauri<T>(
  command: string,
  args: Record<string, unknown> | undefined,
  fallback: () => T,
): Promise<T> {
  if (!isTauriRuntime()) {
    return fallback();
  }
  return invoke<T>(command, args);
}

export function getAppMeta(): Promise<AppMeta> {
  return callTauri<AppMeta>("get_app_meta", undefined, () => ({
    version: "0.3.0",
    airgapMode: true,
    airgapUrlsValid: true,
    zeroEgressVerified: true,
    defaultProfile: "rtx3080",
    runtimeMode: "preview",
    envConfigured: previewStudioMemory.setupCompleted,
    secpieExeReady: true,
  }));
}

export function detectHardware(): Promise<HardwareReport> {
  return callTauri<HardwareReport>("detect_hardware", undefined, getSimulatedHardware);
}

export function saveWizardConfig(
  profile: HardwareProfileId,
  workspaceRoot: string,
  highContext: boolean,
): Promise<WizardConfigResult> {
  return callTauri<WizardConfigResult>(
    "save_wizard_config",
    { profile, workspaceRoot, highContext },
    () => ({
      profile,
      workspaceRoot: workspaceRoot || PREVIEW_DEMO_ROOT,
      highContext,
      envFilePath: "secpie-core/.env.local",
      apiKeyReady: true,
    }),
  );
}

export async function verifyModels(): Promise<ModelVerificationItem[]> {
  const rows = await callTauri<Array<Omit<ModelVerificationItem, "status"> & { status: string }>>(
    "verify_models",
    undefined,
    () => PREVIEW_MODELS,
  );
  return rows.map((row) => ({ ...row, status: normalizeModelStatus(row.status) }));
}

export function wireZedConfig(): Promise<ZedWireResult> {
  return callTauri<ZedWireResult>("wire_zed_config", undefined, () => ({
    wired: true,
    backupPath: "%APPDATA%\\Zed\\settings.json.secpie.bak",
    settingsPath: "%APPDATA%\\Zed\\settings.json",
    antigravityPluginReady: true,
  }));
}

export function launchZed(workspacePath: string): Promise<LaunchZedResult> {
  return callTauri<LaunchZedResult>("launch_zed", { workspacePath }, () => ({
    launched: false,
    message: "Zed executable ('zed') was not found in PATH. Install with: winget install ZedIndustries.Zed",
  }));
}

export function runSmokeScan(workspaceRoot: string): Promise<TimedScanReport> {
  return callTauri<TimedScanReport>("run_smoke_scan", { workspaceRoot }, () =>
    simulateRunSmokeScan(workspaceRoot),
  );
}

export function listFindings(): Promise<Finding[]> {
  return callTauri<Finding[]>("list_findings", undefined, () => PREVIEW_FINDINGS);
}

export function listAgents(): Promise<AgentDescriptor[]> {
  return Promise.resolve(AGENT_CATALOG);
}

export async function getEvalScorecard(): Promise<EvalScorecardResult> {
  if (!isTauriRuntime()) {
    return { kind: "ready", scorecard: PREVIEW_EVALS };
  }
  const res = await invoke<RustSubcommandResult>("run_eval_scorecard");
  if (res.status === "ok" && res.data && typeof res.data === "object") {
    const candidate = res.data as Partial<EvalScorecard>;
    if (Array.isArray(candidate.pillars) && typeof candidate.overallScore === "number") {
      return { kind: "ready", scorecard: { ...PREVIEW_EVALS, ...candidate } };
    }
  }
  if (res.status === "eval_fixtures_missing") {
    return { kind: "fixtures_missing", status: res.status, message: res.message };
  }
  if (res.status === "secpie_exe_not_built") {
    return { kind: "binary_missing", status: res.status, message: res.message };
  }
  return {
    kind: "error",
    status: res.status,
    message: res.message || `Eval scorecard unavailable (${res.status})`,
  };
}

export async function listMemory(): Promise<MemoryEntry[]> {
  const rows = await callTauri<Array<Omit<MemoryEntry, "kind"> & { kind: string }>>(
    "list_memory",
    undefined,
    () => PREVIEW_MEMORY,
  );
  return rows.map((row) => ({ ...row, kind: normalizeMemoryKind(row.kind) }));
}

export function listFixAttempts(): Promise<FixAttempt[]> {
  return Promise.resolve(PREVIEW_FIX_ATTEMPTS);
}

export function listAuditAndProvenance(): Promise<AuditAndProvenance> {
  return callTauri<AuditAndProvenance>("list_audit_and_provenance", undefined, () => PREVIEW_AUDIT);
}

export function pickWorkspaceFolder(): Promise<string | null> {
  return callTauri<string | null>("pick_workspace_folder", undefined, () => PREVIEW_DEMO_ROOT);
}

export function openDemoWorkspace(): Promise<string> {
  return callTauri<string>("open_demo_workspace", undefined, () => PREVIEW_DEMO_ROOT);
}

export function listWorkspaceTree(
  workspaceRoot?: string,
  maxDepth = 8,
  maxEntries = 3000,
): Promise<WorkspaceTree> {
  return callTauri<WorkspaceTree>(
    "list_workspace_tree",
    { workspaceRoot, maxDepth, maxEntries },
    () => ({ ...PREVIEW_TREE, root: workspaceRoot || PREVIEW_DEMO_ROOT }),
  );
}

export function readWorkspaceFile(
  relPath: string,
  workspaceRoot?: string,
): Promise<WorkspaceFileContent> {
  return callTauri<WorkspaceFileContent>(
    "read_workspace_file",
    { workspaceRoot, relPath },
    () => readSimulatedFile(relPath),
  );
}

export function writeWorkspaceFile(
  relPath: string,
  content: string,
  workspaceRoot?: string,
  expectedSha256?: string,
): Promise<WriteFileResult> {
  return callTauri<WriteFileResult>(
    "write_workspace_file",
    { workspaceRoot, relPath, content, expectedSha256 },
    () => writeSimulatedFile(relPath, content),
  );
}

export function scanSingleFile(
  relPath: string,
  contentOverride?: string,
  workspaceRoot?: string,
): Promise<TimedScanReport> {
  return callTauri<TimedScanReport>(
    "scan_single_file",
    { workspaceRoot, relPath, contentOverride },
    () => {
      const content = contentOverride ?? readSimulatedFile(relPath).content;
      return {
        report: {
          ...PREVIEW_SCAN_REPORT,
          scanned_files: 1,
          findings: simulateScanContent(relPath, content),
        },
        durationMs: 34,
      };
    },
  );
}

export async function getStudioState(): Promise<StudioState> {
  const raw = await callTauri<StudioPrefsPayload>(
    "get_studio_state",
    undefined,
    () => previewStudioMemory,
  );
  const selectedProfile: HardwareProfileId =
    raw.selectedProfile === "laptop-cpu" ? "laptop-cpu" : "rtx3080";
  return {
    ...PREVIEW_STUDIO_STATE,
    setupCompleted: Boolean(raw.setupCompleted),
    lastWorkspaceRoot: raw.lastWorkspaceRoot ?? null,
    recentWorkspaces: Array.isArray(raw.recentWorkspaces) ? raw.recentWorkspaces : [],
    openTabs: Array.isArray(raw.openTabs) ? raw.openTabs : [],
    activeTab: raw.activeTab ?? null,
    selectedProfile,
    profileSource: raw.selectedProfile ? "manual" : "auto",
    highContext: Boolean(raw.highContext),
    modelSlots: raw.modelSlots ?? PREVIEW_STUDIO_STATE.modelSlots,
  };
}

export async function saveStudioState(state: StudioState): Promise<StudioState> {
  const prefs: StudioPrefsPayload = {
    setupCompleted: state.setupCompleted,
    lastWorkspaceRoot: state.lastWorkspaceRoot,
    recentWorkspaces: state.recentWorkspaces,
    selectedProfile: state.profileSource === "manual" ? state.selectedProfile : null,
    highContext: state.highContext,
    openTabs: state.openTabs,
    activeTab: state.activeTab,
    modelSlots: state.modelSlots ?? null,
  };
  await callTauri<StudioPrefsPayload>("save_studio_state", { prefs }, () => {
    previewStudioMemory = { ...state };
    return prefs;
  });
  return state;
}

export function openWorkspaceWindow(workspaceRoot: string): Promise<WorkspaceSession> {
  return callTauri<WorkspaceSession>("open_workspace_window", { workspaceRoot }, () => ({
    windowLabel: "ws-preview1",
    workspaceRoot,
    repoId: workspaceRoot.split(/[\\/]/).pop() || "workspace",
    gitRoot: workspaceRoot,
    currentBranch: "main",
    openedAt: new Date().toISOString(),
  }));
}

export function pickAndOpenWorkspaceWindow(): Promise<WorkspaceSession | null> {
  return callTauri<WorkspaceSession | null>(
    "pick_and_open_workspace_window",
    undefined,
    () => PREVIEW_WINDOWS[0] ?? null,
  );
}

export function listOpenWindows(): Promise<WorkspaceSession[]> {
  return callTauri<WorkspaceSession[]>("list_open_windows", undefined, () => PREVIEW_WINDOWS);
}

export function getWindowSession(): Promise<WorkspaceSession | null> {
  return callTauri<WorkspaceSession | null>(
    "get_window_session",
    undefined,
    () => PREVIEW_WINDOWS[0] ?? null,
  );
}

export function getAntigravityPluginStatus(): Promise<AntigravityPluginStatus> {
  return callTauri<AntigravityPluginStatus>(
    "get_antigravity_plugin_status",
    undefined,
    () => PREVIEW_PLUGIN_STATUS,
  );
}

export function installAntigravityPlugin(
  workspaceRoot?: string,
): Promise<AntigravityPluginInstallResult> {
  return callTauri<AntigravityPluginInstallResult>(
    "install_antigravity_plugin",
    { workspaceRoot },
    () => ({
      installed: true,
      pluginDir: "%USERPROFILE%\\.gemini\\config\\plugins\\secpie",
      mcpConfigPath: "%USERPROFILE%\\.gemini\\config\\plugins\\secpie\\mcp_config.json",
      commandPath: "%LOCALAPPDATA%\\SecPie Studio\\resources\\secpie-core\\secpie.exe",
      message: "Installed & wired Antigravity plugin.",
    }),
  );
}

export function testAntigravityPlugin(): Promise<AntigravityPluginTestResult> {
  return callTauri<AntigravityPluginTestResult>(
    "test_antigravity_plugin",
    undefined,
    () => PREVIEW_PLUGIN_TEST,
  );
}

export function getOllamaStatus(baseUrl?: string): Promise<OllamaStatus> {
  return callTauri<OllamaStatus>("get_ollama_status", { baseUrl }, () =>
    getSimulatedOllamaStatus(baseUrl),
  );
}

export function pullOllamaModel(baseUrl: string, modelTag: string): Promise<PullOllamaResult> {
  if (!isTauriRuntime()) {
    return simulatePullModel(modelTag);
  }
  return invoke<PullOllamaResult>("pull_ollama_model", { baseUrl, modelTag });
}

export function unloadOllamaModel(baseUrl: string, modelTag: string): Promise<void> {
  return callTauri<void>("unload_ollama_model", { baseUrl, modelTag }, () => undefined);
}

export function saveModelSlots(slots: FactoryModelSlots): Promise<SaveModelSlotsResult> {
  return callTauri<SaveModelSlotsResult>("save_model_slots", { slots }, () => {
    previewStudioMemory = { ...previewStudioMemory, modelSlots: slots };
    return {
      slots,
      swapPolicy: slots.swapPolicy,
      approverSeparation:
        slots.approverModel === slots.codingModel ? "prompt_only" : "distinct_model",
      envFilePath: "secpie-core/.env.local",
    };
  });
}

export function startOllamaDaemon(baseUrl?: string): Promise<OllamaStatus> {
  return callTauri<OllamaStatus>("start_ollama_daemon", { baseUrl }, () =>
    simulateStartOllama(baseUrl),
  );
}

export function ollamaChat(req: {
  baseUrl?: string;
  model: string;
  messages: { role: OllamaChatRole; content: string }[];
  numCtx?: number;
  keepAlive?: string;
}): Promise<OllamaChatResponse> {
  return callTauri<OllamaChatResponse>("ollama_chat", { request: req }, () =>
    simulateOllamaChat(req.model, req.messages),
  );
}

export function openToolDownload(toolName: string): Promise<ToolDownloadAction> {
  return callTauri<ToolDownloadAction>("open_tool_download", { toolName }, () =>
    simulateOpenToolDownload(toolName),
  );
}

export function checkToolInstallStatus(toolName: string): Promise<ToolInstallProbe> {
  return callTauri<ToolInstallProbe>("check_tool_install_status", { toolName }, () =>
    simulateCheckToolInstallStatus(toolName),
  );
}

export function launchDownloadedInstaller(toolName: string): Promise<string> {
  return callTauri<string>("launch_downloaded_installer", { toolName }, () =>
    simulateLaunchDownloadedInstaller(toolName),
  );
}
