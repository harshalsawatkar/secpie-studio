import type { Finding, InspectorTabId, ProfileSyncState } from "../../lib/types";
import { AlertIcon } from "../Icons";
import { ActivityTopBar } from "./ActivityTopBar";
import { BottomProblemsDrawer } from "./BottomProblemsDrawer";
import { CodeEditorPane, type EditorJumpRequest } from "./CodeEditorPane";
import { EditorTabBar } from "./EditorTabBar";
import { FactoryPreviewPane } from "./FactoryPreviewPane";
import { FileExplorer } from "./FileExplorer";
import { RightInspector } from "./RightInspector";
import type {
  AgentDescriptor,
  AuditAndProvenance,
  EvalScorecardResult,
  FactoryModelSlots,
  FixAttempt,
  HardwareReport,
  MemoryEntry,
  OpenEditorTab,
  WorkbenchMode,
  WorkspaceSession,
  WorkspaceTreeEntry,
} from "../../lib/types";

export interface IdeWorkspaceShellProps {
  version: string;
  airgapOk: boolean;
  hardware: HardwareReport | null;
  profileSync: ProfileSyncState;
  workspaceRoot: string;
  session: WorkspaceSession | null;
  workbenchMode: WorkbenchMode;
  zedMissingMsg: string | null;
  sidebarOpen: boolean;
  bottomDrawerOpen: boolean;
  inspectorTab: InspectorTabId;
  treeEntries: WorkspaceTreeEntry[];
  openTabs: OpenEditorTab[];
  activeRelPath: string | null;
  jumpRequest: EditorJumpRequest | null;
  findings: Finding[];
  agents: AgentDescriptor[];
  memories: MemoryEntry[];
  attempts: FixAttempt[];
  auditData: AuditAndProvenance | null;
  evalResult: EvalScorecardResult | null;
  slots: FactoryModelSlots;
  lastScanMs: number | null;
  secpieExeReady: boolean;
  globalError: string | null;
  onDismissError: () => void;
  onOpenSwitcher: () => void;
  onPickNewWindow: () => void;
  onQuickOpen: () => void;
  onChangeMode: (m: WorkbenchMode) => void;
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
  onAnnounce: (msg: string) => void;
}

export function IdeWorkspaceShell(p: IdeWorkspaceShellProps) {
  const activeTabObj = p.openTabs.find((t) => t.relPath === p.activeRelPath) ?? null;
  const openRelPaths = p.openTabs.map((t) => t.relPath);
  const scanStatus =
    p.lastScanMs !== null
      ? `Last scan: ${p.lastScanMs} ms`
      : p.secpieExeReady
        ? "Scanner ready · Ctrl+S to scan"
        : "Bundled scanner standby";

  return (
    <div id="studio-shell-root" className="ide-root" data-testid="studio-editor-shell">
      <ActivityTopBar
        version={p.version}
        airgapVerified={p.airgapOk}
        hardware={p.hardware}
        profileSync={p.profileSync}
        workspaceRoot={p.workspaceRoot}
        session={p.session}
        workbenchMode={p.workbenchMode}
        zedMissingMessage={p.zedMissingMsg}
        onOpenWorkspaceSwitcher={p.onOpenSwitcher}
        onPickNewWindow={p.onPickNewWindow}
        onQuickOpen={p.onQuickOpen}
        onChangeWorkbenchMode={p.onChangeMode}
        onOpenSetupHardware={p.onOpenSetup}
        onLaunchZed={p.onLaunchZed}
        onDismissZedPopover={p.onDismissZedPopover}
        onRecheckZed={p.onLaunchZed}
        onOpenSetup={p.onOpenSetup}
        onAnnounce={p.onAnnounce}
      />
      <div
        className="ide-workspace"
        style={{
          "--sidebar-w": p.sidebarOpen ? "250px" : "0px",
          "--drawer-h": p.bottomDrawerOpen ? "190px" : "0px",
        } as Record<string, string>}
      >
        <FileExplorer
          collapsed={!p.sidebarOpen}
          workspaceRoot={p.workspaceRoot}
          entries={p.treeEntries}
          activeRelPath={p.activeRelPath}
          onOpenFolder={p.onOpenFolder}
          onOpenDemoSample={p.onOpenDemoSample}
          onSelectFile={(rel) => p.onSelectFile(rel)}
        />
        <IdeCenterColumn p={p} openRelPaths={openRelPaths} activeTabObj={activeTabObj} />
        <RightInspector
          activeTab={p.inspectorTab}
          profileSync={p.profileSync}
          findings={p.findings}
          agents={p.agents}
          memories={p.memories}
          attempts={p.attempts}
          auditData={p.auditData}
          evalResult={p.evalResult}
          onChangeTab={p.onChangeInspectorTab}
          onSelectFinding={(f) => p.onSelectFile(f.file_path, f.line_start)}
        />
      </div>
      <IdeStatusFooter
        findingCount={p.findings.length}
        scanStatus={scanStatus}
        activeTabObj={activeTabObj}
        activeProfile={p.profileSync.activeProfile}
        onToggleBottomDrawer={p.onToggleBottomDrawer}
      />
    </div>
  );
}

function IdeCenterColumn({
  p,
  openRelPaths,
  activeTabObj,
}: {
  p: IdeWorkspaceShellProps;
  openRelPaths: string[];
  activeTabObj: OpenEditorTab | null;
}) {
  return (
    <main className="ide-center">
      <EditorTabBar
        tabs={p.openTabs}
        activeRelPath={p.activeRelPath}
        onSelectTab={(rel) => p.onSelectFile(rel)}
        onCloseTab={p.onCloseTab}
      />
      {p.globalError && (
        <div
          className="callout row-between text-xs"
          role="alert"
          data-testid="global-error-banner"
          style={{ margin: "8px", borderColor: "rgba(239, 68, 68, 0.45)", background: "var(--red-soft)" }}
        >
          <span className="row text-red mono" style={{ gap: "8px" }}>
            <AlertIcon size={14} />
            <span>{p.globalError}</span>
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={p.onDismissError}>
            Dismiss
          </button>
        </div>
      )}
      <div className={p.workbenchMode === "code" ? "ide-editor-host" : "is-hidden-pane"}>
        <CodeEditorPane
          activeTab={activeTabObj}
          openRelPaths={openRelPaths}
          findings={p.findings}
          jumpRequest={p.jumpRequest}
          onChangeContent={p.onChangeContent}
          onSaveFile={p.onSaveFile}
          onOpenFolder={p.onOpenFolder}
          onOpenDemoSample={p.onOpenDemoSample}
        />
      </div>
      {p.workbenchMode === "factory" && (
        <FactoryPreviewPane
          slots={p.slots}
          onOpenModelsSetup={p.onOpenSetup}
          onSwitchToCode={() => p.onChangeMode("code")}
        />
      )}
      <BottomProblemsDrawer
        open={p.bottomDrawerOpen}
        findings={p.findings}
        onToggle={p.onToggleBottomDrawer}
        onSelectProblem={(f) => p.onSelectFile(f.file_path, f.line_start)}
      />
    </main>
  );
}

function IdeStatusFooter({
  findingCount,
  scanStatus,
  activeTabObj,
  activeProfile,
  onToggleBottomDrawer,
}: {
  findingCount: number;
  scanStatus: string;
  activeTabObj: OpenEditorTab | null;
  activeProfile: string;
  onToggleBottomDrawer: () => void;
}) {
  return (
    <footer className="ide-statusbar">
      <div className="row" style={{ gap: "12px" }}>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ padding: "1px 8px", fontSize: "0.72rem" }}
          onClick={onToggleBottomDrawer}
        >
          Problems ({findingCount})
        </button>
        <span className="mono" data-testid="status-scan-latency">
          {scanStatus}
        </span>
      </div>
      <div className="row mono" style={{ gap: "12px" }}>
        {activeTabObj && (
          <span>
            Ln {activeTabObj.cursorLine}, Col {activeTabObj.cursorCol} · {activeTabObj.language}
          </span>
        )}
        <span>profile: {activeProfile}</span>
      </div>
    </footer>
  );
}
