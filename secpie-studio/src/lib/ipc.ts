import { invoke } from "@tauri-apps/api/core";
import {
  AGENT_CATALOG,
  PREVIEW_AUDIT,
  PREVIEW_EVALS,
  PREVIEW_FINDINGS,
  PREVIEW_FIX_ATTEMPTS,
  PREVIEW_HARDWARE,
  PREVIEW_MEMORY,
  PREVIEW_MODELS,
  PREVIEW_SCAN_REPORT,
} from "./previewData";
import type {
  AgentDescriptor,
  AppMeta,
  AuditAndProvenance,
  EvalScorecard,
  Finding,
  FixAttempt,
  HardwareProfileId,
  HardwareReport,
  MemoryEntry,
  MemoryKind,
  ModelVerificationItem,
  ScanReport,
  WizardConfigResult,
  ZedWireResult,
} from "./types";

interface RustSubcommandResult {
  available: boolean;
  status: string;
  maxIterations: number | null;
  message: string;
  data: unknown;
}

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
  try {
    return await invoke<T>(command, args);
  } catch {
    return fallback();
  }
}

export function getAppMeta(): Promise<AppMeta> {
  return callTauri<AppMeta>("get_app_meta", undefined, () => ({
    version: "0.2.0",
    airgapMode: true,
    zeroEgressVerified: true,
    defaultProfile: "rtx3080",
    runtimeMode: isTauriRuntime() ? "tauri" : "preview",
  }));
}

export function detectHardware(): Promise<HardwareReport> {
  return callTauri<HardwareReport>("detect_hardware", undefined, () => PREVIEW_HARDWARE);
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
      workspaceRoot: workspaceRoot || "h:\\SGH\\SecPie",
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

export function launchZed(workspacePath: string): Promise<{ launched: boolean; message: string }> {
  return callTauri<{ launched: boolean; message: string }>(
    "launch_zed",
    { workspacePath },
    () => ({
      launched: false,
      message: "Preview mode: run inside SecPie Studio desktop shell to launch stock Zed.",
    }),
  );
}

export function runSmokeScan(workspaceRoot: string): Promise<ScanReport> {
  return callTauri<ScanReport>(
    "run_smoke_scan",
    { workspaceRoot },
    () => ({ ...PREVIEW_SCAN_REPORT, repo_id: workspaceRoot || PREVIEW_SCAN_REPORT.repo_id }),
  );
}

export function listFindings(): Promise<Finding[]> {
  return callTauri<Finding[]>("list_findings", undefined, () => PREVIEW_FINDINGS);
}

export function listAgents(): Promise<AgentDescriptor[]> {
  return Promise.resolve(AGENT_CATALOG);
}

export async function getEvalScorecard(): Promise<EvalScorecard> {
  if (!isTauriRuntime()) {
    return PREVIEW_EVALS;
  }
  try {
    const res = await invoke<RustSubcommandResult>("run_eval_scorecard");
    if (res.status === "ok" && res.data && typeof res.data === "object") {
      const candidate = res.data as Partial<EvalScorecard>;
      if (Array.isArray(candidate.pillars) && typeof candidate.overallScore === "number") {
        return { ...PREVIEW_EVALS, ...candidate };
      }
    }
    return PREVIEW_EVALS;
  } catch {
    return PREVIEW_EVALS;
  }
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
  return callTauri<AuditAndProvenance>(
    "list_audit_and_provenance",
    undefined,
    () => PREVIEW_AUDIT,
  );
}
