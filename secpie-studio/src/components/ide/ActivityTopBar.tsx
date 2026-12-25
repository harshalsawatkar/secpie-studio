import { useState } from "preact/hooks";
import { formatHardwarePillLabel } from "../../lib/profileSync";
import type { ToolInstallProbe } from "../../lib/toolsCatalog";
import type { HardwareReport, ProfileSyncState, WorkbenchMode, WorkspaceSession } from "../../lib/types";
import { CpuIcon, LaunchIcon, ShieldIcon } from "../Icons";

interface ActivityTopBarProps {
  version: string;
  hardware: HardwareReport | null;
  profileSync: ProfileSyncState;
  workspaceRoot: string;
  session: WorkspaceSession | null;
  workbenchMode: WorkbenchMode;
  rightSidebarOpen: boolean;
  zedMissingMessage: string | null;
  zedProbe?: ToolInstallProbe;
  watchingZed?: boolean;
  onOpenWorkspaceSwitcher: () => void;
  onPickNewWindow: () => void;
  onQuickOpen: () => void;
  onChangeWorkbenchMode: (mode: WorkbenchMode) => void;
  onToggleRightSidebar: () => void;
  onOpenSetupHardware: () => void;
  onLaunchZed: () => void;
  onDownloadZed: () => void;
  onRunZedInstaller: () => void;
  onDismissZedPopover: () => void;
  onRecheckZed: () => void;
  onOpenSetup: () => void;
  onAnnounce: (msg: string) => void;
}

function ZedMissingPopover(props: {
  zedProbe?: ToolInstallProbe;
  watchingZed?: boolean;
  onDownloadZed: () => void;
  onRunZedInstaller: () => void;
  onDismiss: () => void;
  onRecheck: () => void;
  onAnnounce: (msg: string) => void;
}) {
  const [copiedZed, setCopiedZed] = useState(false);
  const handleCopyZedCmd = async () => {
    const cmd = "winget install ZedIndustries.Zed";
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedZed(true);
      props.onAnnounce("Copied command for zed");
      window.setTimeout(() => setCopiedZed(false), 2000);
    } catch {
      props.onAnnounce(`Copy manually: ${cmd}`);
    }
  };
  const found = Boolean(props.zedProbe?.installerDownloaded);
  return (
    <div className="anchored-popover" role="dialog" aria-label="Stock Zed Installation Guidance" data-testid="zed-missing-popover">
      <div className="row-between">
        <strong className="text-sm">Stock Zed Not Found (Optional)</strong>
        <button type="button" className="btn btn-ghost btn-sm" onClick={props.onDismiss}>Close</button>
      </div>
      <p className="muted text-xs">
        {found ? "Zed installer found in Downloads. Run it to finish setup." : props.watchingZed ? "Waiting for Zed installer — checking automatically..." : "Edit files right here in SecPie Studio, or download stock Zed directly."}
      </p>
      <div className="row" style={{ gap: "6px" }}>
        {found ? (
          <button type="button" className="btn btn-primary btn-sm" data-testid="btn-run-zed-installer" onClick={props.onRunZedInstaller}>Run Installer</button>
        ) : (
          <button type="button" className="btn btn-primary btn-sm" data-testid="btn-download-zed" onClick={props.onDownloadZed}>Download Zed</button>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={props.onRecheck}>Re-check</button>
        <button type="button" className="btn btn-ghost btn-sm" data-testid="tool-copy-cmd-zed" onClick={() => void handleCopyZedCmd()} title="Copy CLI command">
          {copiedZed ? "Copied" : "CLI"}
        </button>
      </div>
    </div>
  );
}

function WorkbenchModeSwitch({ mode, onChange }: { mode: WorkbenchMode; onChange: (m: WorkbenchMode) => void }) {
  return (
    <div className="mode-switch" role="tablist" aria-label="Workbench Mode">
      <button
        type="button"
        role="tab"
        aria-selected={mode === "code"}
        data-testid="workbench-mode-code"
        className={`mode-switch-btn ${mode === "code" ? "is-active" : ""}`}
        onClick={() => onChange("code")}
      >
        Code
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mode === "factory"}
        data-testid="workbench-mode-factory"
        className={`mode-switch-btn ${mode === "factory" ? "is-active" : ""}`}
        onClick={() => onChange("factory")}
      >
        Factory
      </button>
    </div>
  );
}

function TopBarLeftGroup(props: {
  repoName: string;
  branch: string;
  onOpenWorkspaceSwitcher: () => void;
  onPickNewWindow: () => void;
}) {
  return (
    <div className="ide-topbar-group">
      <div className="ide-brand-mark" aria-hidden="true">SP</div>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        data-testid="workspace-switcher-btn"
        onClick={props.onOpenWorkspaceSwitcher}
        title="Switch workspace or manage open windows"
      >
        <span className="mono">{props.repoName}</span>
        <span className="pill" data-testid="workspace-branch-pill">{props.branch}</span>
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        data-testid="open-workspace-new-window-btn"
        onClick={props.onPickNewWindow}
        title="Open Folder in New Window (Ctrl+Shift+N)"
      >
        + Window
      </button>
    </div>
  );
}

function TopBarRightGroup(props: {
  hwLabel: string;
  workbenchMode: WorkbenchMode;
  rightSidebarOpen: boolean;
  zedMissingMessage: string | null;
  zedProbe?: ToolInstallProbe;
  watchingZed?: boolean;
  onChangeWorkbenchMode: (mode: WorkbenchMode) => void;
  onToggleRightSidebar: () => void;
  onOpenSetupHardware: () => void;
  onLaunchZed: () => void;
  onDownloadZed: () => void;
  onRunZedInstaller: () => void;
  onDismissZedPopover: () => void;
  onRecheckZed: () => void;
  onOpenSetup: () => void;
  onAnnounce: (msg: string) => void;
}) {
  return (
    <div className="ide-topbar-group">
      <button type="button" className="pill" data-testid="topbar-hardware-pill" style={{ cursor: "pointer" }} onClick={props.onOpenSetupHardware}>
        <CpuIcon size={12} /> {props.hwLabel}
      </button>
      <WorkbenchModeSwitch mode={props.workbenchMode} onChange={props.onChangeWorkbenchMode} />
      <div className="popover-anchor">
        <button type="button" className="btn btn-ghost btn-sm" data-testid="topbar-open-zed-btn" onClick={props.onLaunchZed}>
          <LaunchIcon size={12} /> Zed
        </button>
        {props.zedMissingMessage && (
          <ZedMissingPopover zedProbe={props.zedProbe} watchingZed={props.watchingZed} onDownloadZed={props.onDownloadZed} onRunZedInstaller={props.onRunZedInstaller} onDismiss={props.onDismissZedPopover} onRecheck={props.onRecheckZed} onAnnounce={props.onAnnounce} />
        )}
      </div>
      <button type="button" className="btn btn-ghost btn-sm" data-testid="topbar-setup-btn" onClick={props.onOpenSetup} title="Setup & Preferences (Ctrl+,)">
        <ShieldIcon size={12} /> Setup
      </button>
      <button
        type="button"
        className={`btn btn-ghost btn-sm ${props.rightSidebarOpen ? "is-active" : ""}`}
        data-testid="topbar-toggle-ai-btn"
        aria-pressed={props.rightSidebarOpen}
        onClick={props.onToggleRightSidebar}
        title="Toggle SecPie Sidebar"
      >
        AI
      </button>
    </div>
  );
}

export function ActivityTopBar(props: ActivityTopBarProps) {
  const repoName = props.session?.repoId || props.workspaceRoot.split(/[\\/]/).filter(Boolean).pop() || "No Workspace";
  const branch = props.session?.currentBranch || "local";
  const hwLabel = formatHardwarePillLabel(props.hardware, props.profileSync);

  return (
    <header className="ide-topbar" aria-label={`SecPie Studio v${props.version} Top Bar`}>
      <TopBarLeftGroup
        repoName={repoName}
        branch={branch}
        onOpenWorkspaceSwitcher={props.onOpenWorkspaceSwitcher}
        onPickNewWindow={props.onPickNewWindow}
      />
      <button type="button" className="ide-cmd-trigger" onClick={props.onQuickOpen} title="Quick Open (Ctrl+P)">
        <span>Search files...</span>
        <span className="mono text-xs">Ctrl+P</span>
      </button>
      <TopBarRightGroup
        hwLabel={hwLabel}
        workbenchMode={props.workbenchMode}
        rightSidebarOpen={props.rightSidebarOpen}
        zedMissingMessage={props.zedMissingMessage}
        onChangeWorkbenchMode={props.onChangeWorkbenchMode}
        onToggleRightSidebar={props.onToggleRightSidebar}
        onOpenSetupHardware={props.onOpenSetupHardware}
        onLaunchZed={props.onLaunchZed}
        onDownloadZed={props.onDownloadZed}
        onRunZedInstaller={props.onRunZedInstaller}
        zedProbe={props.zedProbe}
        watchingZed={props.watchingZed}
        onDismissZedPopover={props.onDismissZedPopover}
        onRecheckZed={props.onRecheckZed}
        onOpenSetup={props.onOpenSetup}
        onAnnounce={props.onAnnounce}
      />
    </header>
  );
}
