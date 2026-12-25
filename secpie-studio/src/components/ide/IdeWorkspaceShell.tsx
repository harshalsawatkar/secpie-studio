import { buildReadinessChecklist } from "../../lib/modelCapacity";
import type { ToolInstallProbe } from "../../lib/toolsCatalog";
import type {
  ActivityViewId,
  AgentDescriptor,
  AuditAndProvenance,
  EvalScorecardResult,
  FactoryModelSlots,
  Finding,
  FixAttempt,
  HardwareReport,
  InspectorTabId,
  MemoryEntry,
  OllamaChatMessage,
  OllamaPullProgressEvent,
  OllamaStatus,
  OpenEditorTab,
  ProfileSyncState,
  RightSidebarTabId,
  WorkbenchMode,
  WorkspaceSession,
  WorkspaceTreeEntry,
} from "../../lib/types";
import { AlertIcon, LockIcon } from "../Icons";
import { ActivityRail } from "./ActivityRail";
import { ActivityTopBar } from "./ActivityTopBar";
import { BottomProblemsDrawer } from "./BottomProblemsDrawer";
import { ChecklistModelsPanel } from "./ChecklistModelsPanel";
import { CodeEditorPane, type EditorInsertRequest, type EditorJumpRequest } from "./CodeEditorPane";
import { EditorTabBar } from "./EditorTabBar";
import { FactoryPreviewPane } from "./FactoryPreviewPane";
import { FileExplorer } from "./FileExplorer";
import { SecPieSidebar } from "./SecPieSidebar";

export interface IdeWorkspaceShellProps {
  version: string;
  airgapOk: boolean;
  hardware: HardwareReport | null;
  profileSync: ProfileSyncState;
  workspaceRoot: string;
  session: WorkspaceSession | null;
  workbenchMode: WorkbenchMode;
  zedMissingMsg: string | null;
  activityView: ActivityViewId;
  sidebarOpen: boolean;
  rightSidebarOpen: boolean;
  rightSidebarTab: RightSidebarTabId;
  bottomDrawerOpen: boolean;
  inspectorTab: InspectorTabId;
  treeEntries: WorkspaceTreeEntry[];
  openTabs: OpenEditorTab[];
  activeRelPath: string | null;
  jumpRequest: EditorJumpRequest | null;
  insertRequest: EditorInsertRequest | null;
  findings: Finding[];
  agents: AgentDescriptor[];
  memories: MemoryEntry[];
  attempts: FixAttempt[];
  auditData: AuditAndProvenance | null;
  evalResult: EvalScorecardResult | null;
  slots: FactoryModelSlots;
  ollamaStatus: OllamaStatus | null;
  chatMessages: OllamaChatMessage[];
  chatSending: boolean;
  selectedChatModel: string;
  pullProgress: OllamaPullProgressEvent | null;
  busyModelTag: string | null;
  ollamaProbe?: ToolInstallProbe;
  watchingOllama?: boolean;
  zedProbe?: ToolInstallProbe;
  watchingZed?: boolean;
  lastScanMs: number | null;
  secpieExeReady: boolean;
  globalError: string | null;
  onDismissError: () => void;
  onOpenSwitcher: () => void;
  onPickNewWindow: () => void;
  onQuickOpen: () => void;
  onChangeMode: (m: WorkbenchMode) => void;
  onSelectActivityView: (v: ActivityViewId) => void;
  onToggleRightSidebar: () => void;
  onChangeRightSidebarTab: (t: RightSidebarTabId) => void;
  onOpenSetup: () => void;
  onLaunchZed: () => void;
  onDismissZedPopover: () => void;
  onOpenFolder: () => void;
  onOpenDemoSample: () => void;
  onSelectFile: (rel: string, line?: number) => void;
  onCloseTab: (rel: string) => void;
  onChangeContent: (rel: string, c: string, ln: number, col: number) => void;
  onSaveFile: () => void;
  onToggleBottomDrawer: () => void;
  onChangeInspectorTab: (tab: InspectorTabId) => void;
  onStartOllama: () => void;
  onDownloadOllama?: () => void;
  onCheckOllamaInstall?: () => void;
  onRunOllamaInstaller?: () => void;
  onRefreshOllama: () => void;
  onDownloadZed: () => void;
  onRunZedInstaller: () => void;
  onPullModel: (tag: string) => void;
  onSelectChatModel: (tag: string) => void;
  onSendChatMessage: (prompt: string) => void;
  onClearChat: () => void;
  onInsertCode: (code: string) => void;
  onAnnounce: (msg: string) => void;
}

function SecuritySummarySidebar({ p }: { p: IdeWorkspaceShellProps }) {
  const counts = {
    critical: p.findings.filter((f) => f.severity === "critical").length,
    high: p.findings.filter((f) => f.severity === "high").length,
    medium: p.findings.filter((f) => f.severity === "medium").length,
    low: p.findings.filter((f) => f.severity === "low").length,
  };
  return (
    <aside className={`ide-sidebar ${!p.sidebarOpen ? "is-collapsed" : ""}`} aria-label="Security Summary" data-testid="sidebar-security">
      <div className="ide-sidebar-head">
        <span className="text-xs mono muted">SECURITY</span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => p.onChangeRightSidebarTab("security")}>
          Inspect
        </button>
      </div>
      <div className="stack-sm" style={{ padding: "10px", overflow: "auto" }}>
        <div className="grid-2 text-xs mono" style={{ gap: "6px" }}>
          <div className="callout">Critical: {counts.critical}</div>
          <div className="callout">High: {counts.high}</div>
          <div className="callout">Medium: {counts.medium}</div>
          <div className="callout">Low: {counts.low}</div>
        </div>
        {p.findings.slice(0, 8).map((f) => (
          <button key={f.finding_id} type="button" className="tree-row text-xs" onClick={() => p.onSelectFile(f.file_path, f.line_start)} title={f.message}>
            <span className="mono">{f.rule_id}</span>
            <span className="muted">{f.severity}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}

function LeftSidebarSlot({ p }: { p: IdeWorkspaceShellProps }) {
  if (p.activityView === "explorer") {
    return (
      <FileExplorer
        collapsed={!p.sidebarOpen}
        workspaceRoot={p.workspaceRoot}
        entries={p.treeEntries}
        activeRelPath={p.activeRelPath}
        onOpenFolder={p.onOpenFolder}
        onOpenDemoSample={p.onOpenDemoSample}
        onSelectFile={(rel) => p.onSelectFile(rel)}
      />
    );
  }
  if (p.activityView === "models") {
    return (
      <aside className={`ide-sidebar ${!p.sidebarOpen ? "is-collapsed" : ""}`} aria-label="Hardware and Ollama Models" data-testid="sidebar-models">
        <div className="ide-sidebar-head"><span className="text-xs mono muted">MODELS & CAPACITY</span></div>
        <div style={{ overflow: "auto", padding: "10px" }}>
          <ChecklistModelsPanel
            hardware={p.hardware}
            ollamaStatus={p.ollamaStatus}
            workspaceRoot={p.workspaceRoot}
            selectedModel={p.selectedChatModel}
            pullProgress={p.pullProgress}
            busyModelTag={p.busyModelTag}
            ollamaProbe={p.ollamaProbe}
            watchingOllama={p.watchingOllama}
            compact
            onStartOllama={p.onStartOllama}
            onDownloadOllama={p.onDownloadOllama}
            onCheckOllamaInstall={p.onCheckOllamaInstall}
            onRunOllamaInstaller={p.onRunOllamaInstaller}
            onRefreshOllama={p.onRefreshOllama}
            onPullModel={p.onPullModel}
            onSelectModel={p.onSelectChatModel}
            onOpenFolder={p.onOpenFolder}
            onAnnounce={p.onAnnounce}
          />
        </div>
      </aside>
    );
  }
  return <SecuritySummarySidebar p={p} />;
}

function IdeCenterColumn({ p, openRelPaths, activeTabObj }: { p: IdeWorkspaceShellProps; openRelPaths: string[]; activeTabObj: OpenEditorTab | null }) {
  return (
    <main className="ide-center">
      <EditorTabBar tabs={p.openTabs} activeRelPath={p.activeRelPath} onSelectTab={(rel) => p.onSelectFile(rel)} onCloseTab={p.onCloseTab} />
      {p.globalError && (
        <div className="callout row-between text-xs" role="alert" data-testid="global-error-banner" style={{ margin: "8px", borderColor: "var(--err)", background: "var(--err-soft)" }}>
          <span className="row mono" style={{ gap: "8px", color: "var(--err)" }}><AlertIcon size={14} /><span>{p.globalError}</span></span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={p.onDismissError}>Dismiss</button>
        </div>
      )}
      <div className={p.workbenchMode === "code" ? "ide-editor-host" : "is-hidden-pane"}>
        <CodeEditorPane
          activeTab={activeTabObj} openRelPaths={openRelPaths} findings={p.findings}
          jumpRequest={p.jumpRequest} insertRequest={p.insertRequest}
          hardware={p.hardware} ollamaStatus={p.ollamaStatus} workspaceRoot={p.workspaceRoot}
          selectedModel={p.selectedChatModel} pullProgress={p.pullProgress} busyModelTag={p.busyModelTag}
          ollamaProbe={p.ollamaProbe} watchingOllama={p.watchingOllama}
          onChangeContent={p.onChangeContent} onSaveFile={p.onSaveFile} onOpenFolder={p.onOpenFolder}
          onOpenNewWindow={p.onPickNewWindow} onOpenDemoSample={p.onOpenDemoSample}
          onStartOllama={p.onStartOllama} onDownloadOllama={p.onDownloadOllama}
          onCheckOllamaInstall={p.onCheckOllamaInstall} onRunOllamaInstaller={p.onRunOllamaInstaller}
          onRefreshOllama={p.onRefreshOllama}
          onPullModel={p.onPullModel} onSelectModel={p.onSelectChatModel} onAnnounce={p.onAnnounce}
        />
      </div>
      {p.workbenchMode === "factory" && (
        <FactoryPreviewPane slots={p.slots} onOpenModelsSetup={p.onOpenSetup} onSwitchToCode={() => p.onChangeMode("code")} />
      )}
      <BottomProblemsDrawer open={p.bottomDrawerOpen} findings={p.findings} onToggle={p.onToggleBottomDrawer} onSelectProblem={(f) => p.onSelectFile(f.file_path, f.line_start)} />
    </main>
  );
}

function RightSidebarSlot({ p }: { p: IdeWorkspaceShellProps }) {
  return (
    <SecPieSidebar
      isOpen={p.rightSidebarOpen} activeTab={p.rightSidebarTab} inspectorTab={p.inspectorTab}
      hardware={p.hardware} ollamaStatus={p.ollamaStatus} workspaceRoot={p.workspaceRoot}
      activeFilePath={p.activeRelPath} findings={p.findings} agents={p.agents}
      memories={p.memories} attempts={p.attempts} auditData={p.auditData} evalResult={p.evalResult}
      messages={p.chatMessages} sending={p.chatSending} selectedModel={p.selectedChatModel}
      pullProgress={p.pullProgress} busyModelTag={p.busyModelTag}
      ollamaProbe={p.ollamaProbe} watchingOllama={p.watchingOllama}
      onChangeTab={p.onChangeRightSidebarTab} onChangeInspectorTab={p.onChangeInspectorTab}
      onSelectFinding={(f) => p.onSelectFile(f.file_path, f.line_start)} onSelectModel={p.onSelectChatModel}
      onStartOllama={p.onStartOllama} onDownloadOllama={p.onDownloadOllama}
      onCheckOllamaInstall={p.onCheckOllamaInstall} onRunOllamaInstaller={p.onRunOllamaInstaller}
      onRefreshOllama={p.onRefreshOllama} onPullModel={p.onPullModel}
      onSendMessage={p.onSendChatMessage} onClearChat={p.onClearChat} onInsertCode={p.onInsertCode}
      onOpenFolder={p.onOpenFolder} onAnnounce={p.onAnnounce}
    />
  );
}

function IdeStatusFooter(props: {
  airgapOk: boolean; findingCount: number; scanStatus: string;
  selectedModel: string; activeTabObj: OpenEditorTab | null; activeProfile: string; onToggleBottomDrawer: () => void;
}) {
  return (
    <footer className="ide-statusbar">
      <div className="row" style={{ gap: "10px" }}>
        <span className="pill" data-testid="topbar-egress-pill" style={{ padding: "0 6px", fontSize: "0.7rem" }}>
          <LockIcon size={10} /> {props.airgapOk ? "0 Bytes Egress" : "Check Air-Gap"}
        </span>
        <button type="button" className="btn btn-ghost btn-sm" style={{ padding: "1px 8px", fontSize: "0.72rem" }} onClick={props.onToggleBottomDrawer}>
          Problems ({props.findingCount})
        </button>
        <span className="mono" data-testid="status-scan-latency">{props.scanStatus}</span>
      </div>
      <div className="row mono" style={{ gap: "12px" }}>
        <span>{props.selectedModel || "no model"}</span>
        {props.activeTabObj && <span>Ln {props.activeTabObj.cursorLine}, Col {props.activeTabObj.cursorCol} · {props.activeTabObj.language}</span>}
        <span>profile: {props.activeProfile}</span>
      </div>
    </footer>
  );
}

export function IdeWorkspaceShell(p: IdeWorkspaceShellProps) {
  const activeTabObj = p.openTabs.find((t) => t.relPath === p.activeRelPath) ?? null;
  const openRelPaths = p.openTabs.map((t) => t.relPath);
  const pendingChecks = buildReadinessChecklist({ hardware: p.hardware, ollamaStatus: p.ollamaStatus, workspaceRoot: p.workspaceRoot }).filter((i) => !i.done).length;
  const scanStatus = p.lastScanMs !== null ? `Last scan: ${p.lastScanMs} ms` : p.secpieExeReady ? "Scanner ready · Ctrl+S to scan" : "Bundled scanner standby";
  const gridVars = {
    "--sidebar-w": p.sidebarOpen ? "250px" : "0px",
    "--right-sidebar-w": p.rightSidebarOpen ? "360px" : "0px",
    "--drawer-h": p.bottomDrawerOpen ? "190px" : "0px",
  } as Record<string, string>;

  return (
    <div id="studio-shell-root" className="ide-root" data-testid="studio-editor-shell">
      <ActivityTopBar
        version={p.version} hardware={p.hardware} profileSync={p.profileSync}
        workspaceRoot={p.workspaceRoot} session={p.session} workbenchMode={p.workbenchMode}
        rightSidebarOpen={p.rightSidebarOpen} zedMissingMessage={p.zedMissingMsg}
        onOpenWorkspaceSwitcher={p.onOpenSwitcher} onPickNewWindow={p.onPickNewWindow} onQuickOpen={p.onQuickOpen}
        onChangeWorkbenchMode={p.onChangeMode} onToggleRightSidebar={p.onToggleRightSidebar}
        onOpenSetupHardware={p.onOpenSetup} onLaunchZed={p.onLaunchZed}
        onDownloadZed={p.onDownloadZed} onRunZedInstaller={p.onRunZedInstaller}
        zedProbe={p.zedProbe} watchingZed={p.watchingZed}
        onDismissZedPopover={p.onDismissZedPopover}
        onRecheckZed={p.onLaunchZed} onOpenSetup={p.onOpenSetup} onAnnounce={p.onAnnounce}
      />
      <div className="ide-workspace" style={gridVars}>
        <ActivityRail
          activeView={p.activityView} sidebarOpen={p.sidebarOpen}
          pendingChecks={pendingChecks} findingCount={p.findings.length}
          onSelectView={p.onSelectActivityView} onOpenSetup={p.onOpenSetup}
        />
        <LeftSidebarSlot p={p} />
        <IdeCenterColumn p={p} openRelPaths={openRelPaths} activeTabObj={activeTabObj} />
        <RightSidebarSlot p={p} />
      </div>
      <IdeStatusFooter
        airgapOk={p.airgapOk} findingCount={p.findings.length} scanStatus={scanStatus}
        selectedModel={p.selectedChatModel} activeTabObj={activeTabObj}
        activeProfile={p.profileSync.activeProfile} onToggleBottomDrawer={p.onToggleBottomDrawer}
      />
    </div>
  );
}
