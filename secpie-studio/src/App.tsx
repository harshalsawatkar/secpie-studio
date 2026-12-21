import { useMemo, useRef, useState } from "preact/hooks";
import { IdeWorkspaceShell } from "./components/ide/IdeWorkspaceShell";
import { QuickOpenModal } from "./components/overlays/QuickOpenModal";
import { SetupPreferencesModal } from "./components/overlays/SetupPreferencesModal";
import { WorkspaceSwitcherModal } from "./components/overlays/WorkspaceSwitcherModal";
import { openWorkspaceWindow } from "./lib/ipc";
import { deriveProfileSyncState } from "./lib/profileSync";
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
} from "./lib/types";
import { useEditorTabs } from "./lib/useEditorTabs";
import { useGlobalShortcuts } from "./lib/useGlobalShortcuts";
import { useStudioActions } from "./lib/useStudioActions";
import {
  DEFAULT_SLOTS,
  useStudioBootstrapEffect,
  useStudioPersister,
  useWorkspaceLoader,
} from "./lib/useStudioAppState";

function useAppCoreState() {
  const [meta, setMeta] = useState<AppMeta | null>(null);
  const [hardware, setHardware] = useState<HardwareReport | null>(null);
  const [studioState, setStudioState] = useState<StudioState | null>(null);
  const [manualProfile, setManualProfile] = useState<HardwareProfileId | null>(null);
  const [highContext, setHighContext] = useState(false);
  const [workspaceRoot, setWorkspaceRoot] = useState("");
  const [session, setSession] = useState<WorkspaceSession | null>(null);
  const [openWindows, setOpenWindows] = useState<WorkspaceSession[]>([]);
  const [treeEntries, setTreeEntries] = useState<WorkspaceTreeEntry[]>([]);
  const [workbenchMode, setWorkbenchMode] = useState<WorkbenchMode>("code");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [bottomDrawerOpen, setBottomDrawerOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTabId>("findings");
  const [setupOpen, setSetupOpen] = useState(false);
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [agents, setAgents] = useState<AgentDescriptor[]>([]);
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [attempts, setAttempts] = useState<FixAttempt[]>([]);
  const [auditData, setAuditData] = useState<AuditAndProvenance | null>(null);
  const [evalResult, setEvalResult] = useState<EvalScorecardResult | null>(null);
  const [lastScanMs, setLastScanMs] = useState<number | null>(null);
  const [models, setModels] = useState<ModelVerificationItem[]>([]);
  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus | null>(null);
  const [slots, setSlots] = useState<FactoryModelSlots>(DEFAULT_SLOTS);
  const [pluginStatus, setPluginStatus] = useState<AntigravityPluginStatus | null>(null);
  const [pluginInstallResult, setPluginInstallResult] = useState<AntigravityPluginInstallResult | null>(null);
  const [pluginTestResult, setPluginTestResult] = useState<AntigravityPluginTestResult | null>(null);
  const [zedResult, setZedResult] = useState<ZedWireResult | null>(null);
  const [zedMissingMsg, setZedMissingMsg] = useState<string | null>(null);
  const [savedConfig, setSavedConfig] = useState<WizardConfigResult | null>(null);
  const [overlayLoading, setOverlayLoading] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  return {
    meta, setMeta, hardware, setHardware, studioState, setStudioState,
    manualProfile, setManualProfile, highContext, setHighContext,
    workspaceRoot, setWorkspaceRoot, session, setSession, openWindows, setOpenWindows,
    treeEntries, setTreeEntries, workbenchMode, setWorkbenchMode,
    sidebarOpen, setSidebarOpen, bottomDrawerOpen, setBottomDrawerOpen,
    inspectorTab, setInspectorTab, setupOpen, setSetupOpen,
    quickOpenOpen, setQuickOpenOpen, switcherOpen, setSwitcherOpen,
    findings, setFindings, agents, setAgents, memories, setMemories,
    attempts, setAttempts, auditData, setAuditData, evalResult, setEvalResult,
    lastScanMs, setLastScanMs, models, setModels, ollamaStatus, setOllamaStatus,
    slots, setSlots, pluginStatus, setPluginStatus,
    pluginInstallResult, setPluginInstallResult, pluginTestResult, setPluginTestResult,
    zedResult, setZedResult, zedMissingMsg, setZedMissingMsg,
    savedConfig, setSavedConfig, overlayLoading, setOverlayLoading,
    globalError, setGlobalError, announcement, setAnnouncement,
  };
}

export function App() {
  const s = useAppCoreState();
  const userDismissedSetupRef = useRef(false);
  const profileSync = useMemo(
    () => deriveProfileSyncState(s.hardware, s.studioState, s.manualProfile, s.highContext),
    [s.hardware, s.studioState, s.manualProfile, s.highContext],
  );
  const persistState = useStudioPersister(s.setStudioState, s.setAnnouncement);
  const loadWorkspace = useWorkspaceLoader(
    s.setWorkspaceRoot, s.setTreeEntries, s.setFindings, s.setLastScanMs, s.setOpenWindows,
  );
  useStudioBootstrapEffect({ ...s, userDismissedSetupRef, loadWorkspace });

  const tabs = useEditorTabs({
    workspaceRoot: s.workspaceRoot, findings: s.findings, setFindings: s.setFindings,
    setLastScanMs: s.setLastScanMs, setWorkbenchMode: s.setWorkbenchMode,
    setGlobalError: s.setGlobalError, setAnnouncement: s.setAnnouncement,
  });
  const act = useStudioActions({
    ...s, activeProfile: profileSync.activeProfile, recentWorkspaces: s.studioState?.recentWorkspaces ?? [],
    loadWorkspace, persistState,
  });

  useGlobalShortcuts({
    onOpenFolder: () => void act.openFolder(), onSaveActiveFile: () => void tabs.saveActiveFile(),
    onQuickOpen: () => s.setQuickOpenOpen(true), onToggleSetup: () => s.setSetupOpen((v) => !v),
    onToggleSidebar: () => s.setSidebarOpen((v) => { persistState({ sidebarOpen: !v }); return !v; }),
    onToggleBottomDrawer: () => s.setBottomDrawerOpen((v) => { persistState({ bottomDrawerOpen: !v }); return !v; }),
    onCloseActiveTab: () => { if (tabs.activeRelPath) tabs.closeTab(tabs.activeRelPath); },
    onOpenWorkspaceSwitcher: () => s.setSwitcherOpen(true),
  });

  return (
    <>
      <IdeWorkspaceShell
        version={s.meta?.version ?? "0.3.0"} airgapOk={Boolean(s.meta?.zeroEgressVerified ?? true)}
        hardware={s.hardware} profileSync={profileSync} workspaceRoot={s.workspaceRoot} session={s.session}
        workbenchMode={s.workbenchMode} zedMissingMsg={s.zedMissingMsg} sidebarOpen={s.sidebarOpen}
        bottomDrawerOpen={s.bottomDrawerOpen} inspectorTab={s.inspectorTab} treeEntries={s.treeEntries}
        openTabs={tabs.openTabs} activeRelPath={tabs.activeRelPath} jumpRequest={tabs.jumpRequest}
        findings={s.findings} agents={s.agents} memories={s.memories} attempts={s.attempts}
        auditData={s.auditData} evalResult={s.evalResult} slots={s.slots} lastScanMs={s.lastScanMs}
        secpieExeReady={s.meta?.secpieExeReady !== false} globalError={s.globalError}
        onDismissError={() => s.setGlobalError(null)} onOpenSwitcher={() => s.setSwitcherOpen(true)}
        onPickNewWindow={act.pickNewWindow} onQuickOpen={() => s.setQuickOpenOpen(true)}
        onChangeMode={s.setWorkbenchMode} onOpenSetup={() => s.setSetupOpen(true)}
        onLaunchZed={() => void act.launchStockZed()} onDismissZedPopover={() => s.setZedMissingMsg(null)}
        onOpenFolder={() => void act.openFolder()} onOpenDemoSample={() => void act.openDemoSample()}
        onSelectFile={(rel, line) => void tabs.openFileTab(rel, line)} onCloseTab={tabs.closeTab}
        onChangeContent={tabs.changeTabContent} onSaveFile={() => void tabs.saveActiveFile()}
        onToggleBottomDrawer={() => s.setBottomDrawerOpen((v) => !v)}
        onChangeInspectorTab={(t) => { s.setInspectorTab(t); persistState({ inspectorTab: t }); }}
        onAnnounce={s.setAnnouncement}
      />
      <SetupPreferencesModal
        isOpen={s.setupOpen} hardware={s.hardware} profileSync={profileSync} models={s.models}
        ollamaStatus={s.ollamaStatus} slots={s.slots} pluginStatus={s.pluginStatus}
        pluginInstallResult={s.pluginInstallResult} pluginTestResult={s.pluginTestResult}
        zedResult={s.zedResult} savedConfig={s.savedConfig} loading={s.overlayLoading}
        onSkip={() => { userDismissedSetupRef.current = true; s.setSetupOpen(false); persistState({ setupCompleted: true }); }}
        onClose={() => { userDismissedSetupRef.current = true; s.setSetupOpen(false); }} onRefreshHardware={act.refreshHardware}
        onSelectProfile={(p) => { s.setManualProfile(p); persistState({ profileSource: "manual", selectedProfile: p }); }}
        onToggleHighContext={() => s.setHighContext((v) => !v)} onChangeSlots={s.setSlots}
        onRefreshOllama={act.refreshOllama} onPullModel={act.pullModel}
        onSaveConfig={() => void act.saveOverlayConfig()} onInstallPlugin={act.installPlugin}
        onTestPlugin={act.testPlugin} onWireZed={act.wireZed} onAnnounce={s.setAnnouncement}
      />
      <QuickOpenModal isOpen={s.quickOpenOpen} entries={s.treeEntries} onSelectFile={(rel) => void tabs.openFileTab(rel)} onClose={() => s.setQuickOpenOpen(false)} />
      <WorkspaceSwitcherModal
        isOpen={s.switcherOpen} currentRoot={s.workspaceRoot} openWindows={s.openWindows}
        recentWorkspaces={s.studioState?.recentWorkspaces ?? []}
        onSwitchCurrentWindow={(ws) => void loadWorkspace(ws)} onOpenNewWindow={act.openNewWindow}
        onPickNewWindow={act.pickNewWindow} onFocusWindow={(win) => void openWorkspaceWindow(win.workspaceRoot)}
        onClose={() => s.setSwitcherOpen(false)}
      />
      <div className="sr-only" aria-live="polite">{s.announcement}</div>
    </>
  );
}
