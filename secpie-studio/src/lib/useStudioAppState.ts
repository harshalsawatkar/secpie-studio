import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useCallback, useEffect } from "preact/hooks";
import {
  isTauriRuntime,
  listOpenWindows,
  listWorkspaceTree,
  runSmokeScan,
  saveStudioState,
} from "./ipc";
import { computeHardwareCapacity } from "./modelCapacity";
import { PREVIEW_STUDIO_STATE } from "./previewWorkspace";
import type {
  AgentDescriptor,
  AntigravityPluginInstallResult,
  AntigravityPluginStatus,
  AntigravityPluginTestResult,
  AppMeta,
  AuditAndProvenance,
  EvalScorecardResult,
  FactoryModelSlots,
  Finding,
  FixAttempt,
  HardwareProfileId,
  HardwareReport,
  InspectorTabId,
  MemoryEntry,
  ModelVerificationItem,
  OllamaPullProgressEvent,
  OllamaStatus,
  StudioState,
  WorkbenchMode,
  WizardConfigResult,
  WorkspaceSession,
  WorkspaceTreeEntry,
  ZedWireResult,
} from "./types";
import { fetchInitialStudioData } from "./useStudioBootstrap";

export interface OllamaChatChunkPayload {
  model: string;
  delta: string;
  done: boolean;
}

export function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export const DEFAULT_SLOTS: FactoryModelSlots = PREVIEW_STUDIO_STATE.modelSlots!;

export interface StudioBootData {
  meta: AppMeta | null;
  hardware: HardwareReport | null;
  studioState: StudioState | null;
  manualProfile: HardwareProfileId | null;
  highContext: boolean;
  workspaceRoot: string;
  session: WorkspaceSession | null;
  openWindows: WorkspaceSession[];
  treeEntries: WorkspaceTreeEntry[];
  workbenchMode: WorkbenchMode;
  sidebarOpen: boolean;
  bottomDrawerOpen: boolean;
  inspectorTab: InspectorTabId;
  setupOpen: boolean;
  quickOpenOpen: boolean;
  switcherOpen: boolean;
  findings: Finding[];
  agents: AgentDescriptor[];
  memories: MemoryEntry[];
  attempts: FixAttempt[];
  auditData: AuditAndProvenance | null;
  evalResult: EvalScorecardResult | null;
  lastScanMs: number | null;
  models: ModelVerificationItem[];
  ollamaStatus: OllamaStatus | null;
  slots: FactoryModelSlots;
  pluginStatus: AntigravityPluginStatus | null;
  pluginInstallResult: AntigravityPluginInstallResult | null;
  pluginTestResult: AntigravityPluginTestResult | null;
  zedResult: ZedWireResult | null;
  zedMissingMsg: string | null;
  savedConfig: WizardConfigResult | null;
  overlayLoading: boolean;
  globalError: string | null;
  announcement: string;
}

export function useStudioBootstrapEffect(params: {
  setMeta: (v: AppMeta | null) => void;
  setGlobalError: (v: string | null) => void;
  setStudioState: (v: StudioState | null) => void;
  setSidebarOpen: (v: boolean) => void;
  setBottomDrawerOpen: (v: boolean) => void;
  setInspectorTab: (v: InspectorTabId) => void;
  setHighContext: (v: boolean) => void;
  setSlots: (v: FactoryModelSlots) => void;
  setManualProfile: (v: HardwareProfileId | null) => void;
  setHardware: (v: HardwareReport | null) => void;
  setAgents: (v: AgentDescriptor[]) => void;
  setFindings: (v: Finding[]) => void;
  setEvalResult: (v: EvalScorecardResult | null) => void;
  setMemories: (v: MemoryEntry[]) => void;
  setAttempts: (v: FixAttempt[]) => void;
  setAuditData: (v: AuditAndProvenance | null) => void;
  setModels: (v: ModelVerificationItem[]) => void;
  setPluginStatus: (v: AntigravityPluginStatus | null) => void;
  setOllamaStatus: (v: OllamaStatus | null) => void;
  setSession: (v: WorkspaceSession | null) => void;
  setOpenWindows: (v: WorkspaceSession[]) => void;
  setSetupOpen: (v: boolean) => void;
  userDismissedSetupRef: { current: boolean };
  setAnnouncement: (v: string) => void;
  loadWorkspace: (root: string) => Promise<void>;
}) {
  useEffect(() => {
    let active = true;
    void fetchInitialStudioData().then((d) => {
      if (!active) return;
      const appMeta = d.meta.status === "fulfilled" ? d.meta.value : null;
      const saved = d.studioState.status === "fulfilled" ? d.studioState.value : null;
      if (d.meta.status === "fulfilled") params.setMeta(d.meta.value);
      else params.setGlobalError(`Metadata failed: ${errMsg(d.meta.reason)}`);
      if (saved) {
        params.setStudioState(saved);
        params.setSidebarOpen(saved.sidebarOpen);
        params.setBottomDrawerOpen(saved.bottomDrawerOpen);
        params.setInspectorTab(saved.inspectorTab);
        params.setHighContext(saved.highContext);
        if (saved.modelSlots) params.setSlots(saved.modelSlots);
        if (saved.profileSource === "manual") params.setManualProfile(saved.selectedProfile);
      }
      if (d.hardware.status === "fulfilled") params.setHardware(d.hardware.value);
      if (d.agents.status === "fulfilled") params.setAgents(d.agents.value);
      if (d.findings.status === "fulfilled") params.setFindings(d.findings.value);
      if (d.evalResult.status === "fulfilled") params.setEvalResult(d.evalResult.value);
      if (d.memories.status === "fulfilled") params.setMemories(d.memories.value);
      if (d.attempts.status === "fulfilled") params.setAttempts(d.attempts.value);
      if (d.auditData.status === "fulfilled") params.setAuditData(d.auditData.value);
      if (d.models.status === "fulfilled") params.setModels(d.models.value);
      if (d.pluginStatus.status === "fulfilled") params.setPluginStatus(d.pluginStatus.value);
      if (d.ollamaStatus.status === "fulfilled") params.setOllamaStatus(d.ollamaStatus.value);
      if (d.windowSession.status === "fulfilled" && d.windowSession.value) params.setSession(d.windowSession.value);
      if (d.openWindows.status === "fulfilled") params.setOpenWindows(d.openWindows.value);
      if (!appMeta?.envConfigured && !saved?.setupCompleted && !params.userDismissedSetupRef.current) {
        params.setSetupOpen(true);
      }
      const initRoot =
        (d.windowSession.status === "fulfilled" && d.windowSession.value?.workspaceRoot) ||
        saved?.lastWorkspaceRoot ||
        appMeta?.workspaceRoot ||
        "";
      if (initRoot) {
        void params.loadWorkspace(initRoot).catch((err: unknown) =>
          params.setAnnouncement(`Workspace load skipped: ${errMsg(err)}`),
        );
      }
    });
    return () => { active = false; };
  }, []);
}

export function useOllamaEventsEffect(params: {
  onPullProgress: (ev: OllamaPullProgressEvent) => void;
  onChatChunk: (chunk: OllamaChatChunkPayload) => void;
}) {
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    const unlisteners: UnlistenFn[] = [];
    const register = async () => {
      try {
        const uPull = await listen<OllamaPullProgressEvent>("ollama:pull-progress", (e) => {
          if (!disposed) params.onPullProgress(e.payload);
        });
        if (disposed) uPull();
        else unlisteners.push(uPull);
        const uChunk = await listen<OllamaChatChunkPayload>("ollama:chat-chunk", (e) => {
          if (!disposed) params.onChatChunk(e.payload);
        });
        if (disposed) uChunk();
        else unlisteners.push(uChunk);
      } catch {
        return;
      }
    };
    void register();
    return () => {
      disposed = true;
      for (const unlisten of unlisteners) unlisten();
    };
  }, []);
}

export function useModelAutoSyncEffect(params: {
  hardware: HardwareReport | null;
  ollamaStatus: OllamaStatus | null;
  selectedChatModel: string;
  setSelectedChatModel: (tag: string) => void;
}) {
  useEffect(() => {
    const installed = params.ollamaStatus?.installedModels ?? [];
    if (installed.length === 0) {
      if (params.selectedChatModel) params.setSelectedChatModel("");
      return;
    }
    const norm = (t: string) => t.trim().toLowerCase().replace(/:latest$/, "");
    const currentNorm = norm(params.selectedChatModel);
    if (currentNorm && installed.some((m) => norm(m.name) === currentNorm)) return;
    const rec = norm(computeHardwareCapacity(params.hardware).recommendedCodingTag);
    const preferred = installed.find((m) => norm(m.name) === rec) ?? installed[0];
    if (preferred) params.setSelectedChatModel(preferred.name);
  }, [params.ollamaStatus?.installedModels, params.hardware, params.selectedChatModel]);
}

export function useWorkspaceLoader(
  setWorkspaceRoot: (v: string) => void,
  setTreeEntries: (v: WorkspaceTreeEntry[]) => void,
  setFindings: (v: Finding[]) => void,
  setLastScanMs: (fn: (prev: number | null) => number | null) => void,
  setOpenWindows: (v: WorkspaceSession[]) => void,
) {
  return useCallback(async (rootPath: string) => {
    setWorkspaceRoot(rootPath);
    const tree = await listWorkspaceTree(rootPath);
    setTreeEntries(tree.entries);
    const timed = await runSmokeScan(rootPath);
    setFindings(timed.report.findings);
    setLastScanMs((prev) => (typeof timed.durationMs === "number" ? timed.durationMs : prev ?? 32));
    setOpenWindows(await listOpenWindows());
  }, [setWorkspaceRoot, setTreeEntries, setFindings, setLastScanMs, setOpenWindows]);
}

export function useStudioPersister(
  setStudioState: (fn: (prev: StudioState | null) => StudioState) => void,
  setAnnouncement: (msg: string) => void,
) {
  return useCallback((patch: Partial<StudioState>) => {
    setStudioState((prev) => {
      const next: StudioState = { ...(prev ?? PREVIEW_STUDIO_STATE), ...patch };
      void saveStudioState(next).catch((err: unknown) => {
        setAnnouncement(`Failed saving preferences: ${errMsg(err)}`);
      });
      return next;
    });
  }, [setStudioState, setAnnouncement]);
}
