import { useMemo, useRef, useState } from "preact/hooks";
import type { EditorInsertRequest } from "./components/ide/CodeEditorPane";
import { IdeWorkspaceShell } from "./components/ide/IdeWorkspaceShell";
import { PreviewModeBar } from "./components/ide/PreviewModeBar";
import { QuickOpenModal } from "./components/overlays/QuickOpenModal";
import { SetupPreferencesModal } from "./components/overlays/SetupPreferencesModal";
import { WorkspaceSwitcherModal } from "./components/overlays/WorkspaceSwitcherModal";
import { detectHardware, getOllamaStatus, isTauriRuntime, openWorkspaceWindow } from "./lib/ipc";
import { useToolInstallWatcher } from "./lib/useToolInstallWatcher";
import {
  getPreviewScenario,
  getSimulatedHardware,
  getSimulatedOllamaStatus,
  setPreviewScenario,
  type PreviewScenarioPreset,
} from "./lib/previewSimulator";
import { deriveProfileSyncState } from "./lib/profileSync";
import type {
  ActivityViewId,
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
  OllamaChatMessage,
  OllamaPullProgressEvent,
  OllamaStatus,
  RightSidebarTabId,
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
  useModelAutoSyncEffect,
  useOllamaEventsEffect,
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
  const [activityView, setActivityView] = useState<ActivityViewId>("explorer");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [rightSidebarOpen, setRightSidebarOpen] = useState(true);
  const [rightSidebarTab, setRightSidebarTab] = useState<RightSidebarTabId>("chat");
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
  const [chatMessages, setChatMessages] = useState<OllamaChatMessage[]>([]);
  const [chatSending, setChatSending] = useState(false);
  const [selectedChatModel, setSelectedChatModel] = useState("");
  const [pullProgress, setPullProgress] = useState<OllamaPullProgressEvent | null>(null);
  const [busyModelTag, setBusyModelTag] = useState<string | null>(null);
  const [insertRequest, setInsertRequest] = useState<EditorInsertRequest | null>(null);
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
    activityView, setActivityView, sidebarOpen, setSidebarOpen,
    rightSidebarOpen, setRightSidebarOpen, rightSidebarTab, setRightSidebarTab,
    bottomDrawerOpen, setBottomDrawerOpen, inspectorTab, setInspectorTab,
    setupOpen, setSetupOpen, quickOpenOpen, setQuickOpenOpen, switcherOpen, setSwitcherOpen,
    findings, setFindings, agents, setAgents, memories, setMemories,
    attempts, setAttempts, auditData, setAuditData, evalResult, setEvalResult,
    lastScanMs, setLastScanMs, models, setModels, ollamaStatus, setOllamaStatus,
    chatMessages, setChatMessages, chatSending, setChatSending,
    selectedChatModel, setSelectedChatModel, pullProgress, setPullProgress,
    busyModelTag, setBusyModelTag, insertRequest, setInsertRequest, slots, setSlots,
    pluginStatus, setPluginStatus, pluginInstallResult, setPluginInstallResult,
    pluginTestResult, setPluginTestResult, zedResult, setZedResult, zedMissingMsg, setZedMissingMsg,
    savedConfig, setSavedConfig, overlayLoading, setOverlayLoading,
    globalError, setGlobalError, announcement, setAnnouncement,
  };
}

function useStudioEventStream(s: ReturnType<typeof useAppCoreState>, streamingMsgIdRef: { current: string | null }) {
  useModelAutoSyncEffect(s);
  useOllamaEventsEffect({
    onPullProgress: (ev) => s.setPullProgress(ev.done ? null : ev),
    onChatChunk: (chunk) => {
      const id = streamingMsgIdRef.current;
      if (!id || !chunk.delta) return;
      s.setChatMessages((prev) =>
        prev.some((m) => m.id === id)
          ? prev.map((m) => (m.id === id ? { ...m, content: m.content + chunk.delta } : m))
          : [...prev, { id, role: "assistant", content: chunk.delta, model: chunk.model, createdAt: new Date().toISOString() }],
      );
    },
  });
}

function StudioModals(props: {
  s: ReturnType<typeof useAppCoreState>;
  profileSync: ReturnType<typeof deriveProfileSyncState>;
  act: ReturnType<typeof useStudioActions>;
  tabs: ReturnType<typeof useEditorTabs>;
  watcher: ReturnType<typeof useToolInstallWatcher>;
  loadWorkspace: (ws: string) => Promise<void>;
  persistState: (patch: Partial<StudioState>) => void;
  userDismissedSetupRef: { current: boolean };
}) {
  const { s, act, tabs, watcher } = props;
  return (
    <>
      <SetupPreferencesModal
        isOpen={s.setupOpen} hardware={s.hardware} profileSync={props.profileSync} models={s.models}
        ollamaStatus={s.ollamaStatus} slots={s.slots} pluginStatus={s.pluginStatus}
        pluginInstallResult={s.pluginInstallResult} pluginTestResult={s.pluginTestResult}
        zedResult={s.zedResult} savedConfig={s.savedConfig} loading={s.overlayLoading}
        toolProbes={watcher.probes} watchingTools={watcher.watchingTools}
        onDownloadTool={(tool) => void watcher.downloadTool(tool)}
        onCheckTool={(tool) => void watcher.checkToolNow(tool)}
        onRunToolInstaller={(tool) => void watcher.runInstaller(tool)}
        onSkip={() => { props.userDismissedSetupRef.current = true; s.setSetupOpen(false); props.persistState({ setupCompleted: true }); }}
        onClose={() => { props.userDismissedSetupRef.current = true; s.setSetupOpen(false); }} onRefreshHardware={act.refreshHardware}
        onSelectProfile={(p) => { s.setManualProfile(p); props.persistState({ profileSource: "manual", selectedProfile: p }); }}
        onToggleHighContext={() => s.setHighContext((v) => !v)} onChangeSlots={s.setSlots}
        onRefreshOllama={act.refreshOllama} onPullModel={act.pullModel}
        onSaveConfig={() => void act.saveOverlayConfig()} onInstallPlugin={act.installPlugin}
        onTestPlugin={act.testPlugin} onWireZed={act.wireZed} onAnnounce={s.setAnnouncement}
      />
      <QuickOpenModal isOpen={s.quickOpenOpen} entries={s.treeEntries} onSelectFile={(rel) => void tabs.openFileTab(rel)} onClose={() => s.setQuickOpenOpen(false)} />
      <WorkspaceSwitcherModal
        isOpen={s.switcherOpen} currentRoot={s.workspaceRoot} openWindows={s.openWindows}
        recentWorkspaces={s.studioState?.recentWorkspaces ?? []}
        onSwitchCurrentWindow={(ws) => void props.loadWorkspace(ws)} onOpenNewWindow={act.openNewWindow}
        onPickNewWindow={act.pickNewWindow} onFocusWindow={(win) => void openWorkspaceWindow(win.workspaceRoot)}
        onClose={() => s.setSwitcherOpen(false)}
      />
    </>
  );
}

export function App() {
  const s = useAppCoreState();
  const isPreview = !isTauriRuntime();
  const [previewScenario, setPreviewScenarioState] = useState<PreviewScenarioPreset>(() =>
    getPreviewScenario(),
  );
  const userDismissedSetupRef = useRef(false);
  const streamingMsgIdRef = useRef<string | null>(null);
  const insertSeqRef = useRef(0);
  const profileSync = useMemo(() => deriveProfileSyncState(s.hardware, s.studioState, s.manualProfile, s.highContext), [s.hardware, s.studioState, s.manualProfile, s.highContext]);
  const persistState = useStudioPersister(s.setStudioState, s.setAnnouncement);
  const loadWorkspace = useWorkspaceLoader(s.setWorkspaceRoot, s.setTreeEntries, s.setFindings, s.setLastScanMs, s.setOpenWindows);
  useStudioBootstrapEffect({ ...s, userDismissedSetupRef, loadWorkspace });
  useStudioEventStream(s, streamingMsgIdRef);

  const watcher = useToolInstallWatcher({
    onToolDetected: (toolName) => {
      void getOllamaStatus(s.slots.baseUrl).then(s.setOllamaStatus);
      void detectHardware().then(s.setHardware);
      s.setAnnouncement(`${toolName} detected on your system.`);
    },
    onAnnounce: s.setAnnouncement,
  });

  const handlePreviewScenarioChange = (next: PreviewScenarioPreset) => {
    const applied = setPreviewScenario(next);
    setPreviewScenarioState(applied);
    s.setHardware(getSimulatedHardware());
    const nextStatus = getSimulatedOllamaStatus(s.slots.baseUrl);
    s.setOllamaStatus(nextStatus);
    const installed = nextStatus.installedModels;
    if (installed.length === 0) {
      s.setSelectedChatModel("");
    } else if (!installed.some((m) => m.name === s.selectedChatModel)) {
      s.setSelectedChatModel(installed[0].name);
    }
  };

  const tabs = useEditorTabs({
    workspaceRoot: s.workspaceRoot, findings: s.findings, setFindings: s.setFindings,
    setLastScanMs: s.setLastScanMs, setWorkbenchMode: s.setWorkbenchMode,
    setGlobalError: s.setGlobalError, setAnnouncement: s.setAnnouncement,
  });
  const activeTabObj = tabs.openTabs.find((t) => t.relPath === tabs.activeRelPath) ?? null;
  const act = useStudioActions({
    ...s, activeTab: activeTabObj, changeTabContent: tabs.changeTabContent,
    onRequestEditorInsert: (relPath, content) => { insertSeqRef.current += 1; s.setInsertRequest({ relPath, content, seq: insertSeqRef.current }); },
    activeProfile: profileSync.activeProfile, recentWorkspaces: s.studioState?.recentWorkspaces ?? [],
    loadWorkspace, persistState, streamingMsgIdRef,
  });

  useGlobalShortcuts({
    onOpenFolder: () => void act.openFolder(), onSaveActiveFile: () => void tabs.saveActiveFile(),
    onQuickOpen: () => s.setQuickOpenOpen(true), onToggleSetup: () => s.setSetupOpen((v) => !v),
    onToggleSidebar: () => s.setSidebarOpen((v) => { persistState({ sidebarOpen: !v }); return !v; }),
    onToggleBottomDrawer: () => s.setBottomDrawerOpen((v) => { persistState({ bottomDrawerOpen: !v }); return !v; }),
    onCloseActiveTab: () => { if (tabs.activeRelPath) tabs.closeTab(tabs.activeRelPath); },
    onOpenWorkspaceSwitcher: () => s.setSwitcherOpen(true),
  });

  const onSelectActivityView = (v: ActivityViewId) => {
    const open = !(s.sidebarOpen && s.activityView === v);
    if (open) s.setActivityView(v);
    s.setSidebarOpen(open);
    persistState({ sidebarOpen: open });
  };

  const shellNode = (
    <IdeWorkspaceShell
      version={s.meta?.version ?? "0.3.0"} airgapOk={Boolean(s.meta?.zeroEgressVerified ?? true)}
      hardware={s.hardware} profileSync={profileSync} workspaceRoot={s.workspaceRoot} session={s.session}
      workbenchMode={s.workbenchMode} zedMissingMsg={s.zedMissingMsg} activityView={s.activityView}
      sidebarOpen={s.sidebarOpen} rightSidebarOpen={s.rightSidebarOpen} rightSidebarTab={s.rightSidebarTab}
      bottomDrawerOpen={s.bottomDrawerOpen} inspectorTab={s.inspectorTab} treeEntries={s.treeEntries}
      openTabs={tabs.openTabs} activeRelPath={tabs.activeRelPath} jumpRequest={tabs.jumpRequest} insertRequest={s.insertRequest}
      findings={s.findings} agents={s.agents} memories={s.memories} attempts={s.attempts}
      auditData={s.auditData} evalResult={s.evalResult} slots={s.slots} ollamaStatus={s.ollamaStatus}
      chatMessages={s.chatMessages} chatSending={s.chatSending} selectedChatModel={s.selectedChatModel}
      pullProgress={s.pullProgress} busyModelTag={s.busyModelTag} lastScanMs={s.lastScanMs}
      ollamaProbe={watcher.probes.ollama} watchingOllama={watcher.watchingTools.includes("ollama")}
      zedProbe={watcher.probes.zed} watchingZed={watcher.watchingTools.includes("zed")}
      secpieExeReady={s.meta?.secpieExeReady !== false} globalError={s.globalError}
      onDismissError={() => s.setGlobalError(null)} onOpenSwitcher={() => s.setSwitcherOpen(true)}
      onPickNewWindow={act.pickNewWindow} onQuickOpen={() => s.setQuickOpenOpen(true)}
      onChangeMode={s.setWorkbenchMode} onSelectActivityView={onSelectActivityView}
      onToggleRightSidebar={() => s.setRightSidebarOpen((v) => !v)} onChangeRightSidebarTab={s.setRightSidebarTab}
      onOpenSetup={() => s.setSetupOpen(true)} onLaunchZed={() => void act.launchStockZed()}
      onDismissZedPopover={() => s.setZedMissingMsg(null)} onOpenFolder={() => void act.openFolder()}
      onOpenDemoSample={() => void act.openDemoSample()} onSelectFile={(rel, line) => void tabs.openFileTab(rel, line)}
      onCloseTab={tabs.closeTab} onChangeContent={tabs.changeTabContent} onSaveFile={() => void tabs.saveActiveFile()}
      onToggleBottomDrawer={() => s.setBottomDrawerOpen((v) => !v)}
      onChangeInspectorTab={(t) => { s.setInspectorTab(t); persistState({ inspectorTab: t }); }}
      onStartOllama={() => void act.startOllama()}
      onDownloadOllama={() => void watcher.downloadTool("ollama")}
      onCheckOllamaInstall={() => void watcher.checkToolNow("ollama")}
      onRunOllamaInstaller={() => void watcher.runInstaller("ollama")}
      onRefreshOllama={() => void act.refreshOllamaStatus()}
      onDownloadZed={() => void watcher.downloadTool("zed")}
      onRunZedInstaller={() => void watcher.runInstaller("zed")}
      onPullModel={(tag) => void act.pullAndSelectModel(tag)} onSelectChatModel={s.setSelectedChatModel}
      onSendChatMessage={(msg) => void act.sendChatMessage(msg)} onClearChat={act.clearChat}
      onInsertCode={act.insertCodeIntoEditor} onAnnounce={s.setAnnouncement}
    />
  );

  return (
    <>
      {isPreview ? (
        <div style={{ display: "flex", flexDirection: "column", height: "100vh", overflow: "hidden" }}>
          <PreviewModeBar scenario={previewScenario} onChangeScenario={handlePreviewScenarioChange} />
          <div className="preview-ide-slot" style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
            {shellNode}
          </div>
        </div>
      ) : (
        shellNode
      )}
      <StudioModals s={s} profileSync={profileSync} act={act} tabs={tabs} watcher={watcher} loadWorkspace={loadWorkspace} persistState={persistState} userDismissedSetupRef={userDismissedSetupRef} />
      <div className="sr-only" aria-live="polite">{s.announcement}</div>
    </>
  );
}
