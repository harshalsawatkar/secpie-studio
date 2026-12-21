import { useCallback, useEffect } from "preact/hooks";
import {
  listOpenWindows,
  listWorkspaceTree,
  runSmokeScan,
  saveStudioState,
} from "./ipc";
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
  OllamaStatus,
  StudioState,
  WorkbenchMode,
  WizardConfigResult,
  WorkspaceSession,
  WorkspaceTreeEntry,
  ZedWireResult,
} from "./types";
import { fetchInitialStudioData } from "./useStudioBootstrap";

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
