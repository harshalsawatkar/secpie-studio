import { useState } from "preact/hooks";
import { formatHardwarePillLabel } from "../../lib/profileSync";
import type {
  HardwareReport,
  ProfileSyncState,
  WorkbenchMode,
  WorkspaceSession,
} from "../../lib/types";
import { CpuIcon, LaunchIcon, LockIcon, ShieldIcon } from "../Icons";

interface ActivityTopBarProps {
  version: string;
  airgapVerified: boolean;
  hardware: HardwareReport | null;
  profileSync: ProfileSyncState;
  workspaceRoot: string;
  session: WorkspaceSession | null;
  workbenchMode: WorkbenchMode;
  zedMissingMessage: string | null;
  onOpenWorkspaceSwitcher: () => void;
  onPickNewWindow: () => void;
  onQuickOpen: () => void;
  onChangeWorkbenchMode: (mode: WorkbenchMode) => void;
  onOpenSetupHardware: () => void;
  onLaunchZed: () => void;
  onDismissZedPopover: () => void;
  onRecheckZed: () => void;
  onOpenSetup: () => void;
  onAnnounce: (msg: string) => void;
}

function ZedMissingPopover({
  onDismiss,
  onRecheck,
  onAnnounce,
}: {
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
      onAnnounce("Copied command for zed");
      window.setTimeout(() => setCopiedZed(false), 2000);
    } catch {
      onAnnounce(`Copy manually: ${cmd}`);
    }
  };

  return (
    <div
      className="anchored-popover"
      role="dialog"
      aria-label="Stock Zed Installation Guidance"
      data-testid="zed-missing-popover"
    >
      <div className="row-between">
        <strong className="text-sm">Stock Zed Not Found (Optional)</strong>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>
          Close
        </button>
      </div>
      <p className="muted text-xs">
        Edit files right here in SecPie Studio, or install stock Zed locally:
      </p>
      <code className="callout text-xs">winget install ZedIndustries.Zed</code>
      <div className="row-between">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          data-testid="tool-copy-cmd-zed"
          onClick={() => void handleCopyZedCmd()}
        >
          {copiedZed ? "Copied!" : "Copy winget command"}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRecheck}>
          Re-check
        </button>
      </div>
    </div>
  );
}

function TopBarLeftGroup({
  version,
  repoName,
  branch,
  onOpenWorkspaceSwitcher,
  onPickNewWindow,
  onQuickOpen,
}: {
  version: string;
  repoName: string;
  branch: string;
  onOpenWorkspaceSwitcher: () => void;
  onPickNewWindow: () => void;
  onQuickOpen: () => void;
}) {
  return (
    <div className="ide-topbar-group">
      <div className="ide-brand-mark" aria-hidden="true">SP</div>
      <strong className="text-sm">SecPie Studio</strong>
      <span className="text-xs mono muted">v{version}</span>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        data-testid="workspace-switcher-btn"
        onClick={onOpenWorkspaceSwitcher}
        title="Switch workspace or manage open windows"
      >
        <span className="mono">{repoName}</span>
        <span className="pill pill-cyan" data-testid="workspace-branch-pill">{branch}</span>
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        data-testid="open-workspace-new-window-btn"
        onClick={onPickNewWindow}
        title="Open Folder in New Window (Ctrl+Shift+N)"
      >
        + Window
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={onQuickOpen} title="Quick Open (Ctrl+P)">
        Ctrl+P
      </button>
    </div>
  );
}

function TopBarRightGroup(props: {
  airgapVerified: boolean;
  hwLabel: string;
  zedMissingMessage: string | null;
  onOpenSetupHardware: () => void;
  onLaunchZed: () => void;
  onDismissZedPopover: () => void;
  onRecheckZed: () => void;
  onOpenSetup: () => void;
  onAnnounce: (msg: string) => void;
}) {
  return (
    <div className="ide-topbar-group">
      <button
        type="button"
        className="pill pill-cyan"
        data-testid="topbar-hardware-pill"
        style={{ cursor: "pointer" }}
        onClick={props.onOpenSetupHardware}
      >
        <CpuIcon size={12} /> {props.hwLabel}
      </button>
      <span
        className={`pill ${props.airgapVerified ? "pill-emerald" : "pill-amber"}`}
        data-testid="topbar-egress-pill"
      >
        <LockIcon size={12} /> {props.airgapVerified ? "0 Bytes Egress" : "Check Air-Gap"}
      </span>
      <div className="popover-anchor">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          data-testid="topbar-open-zed-btn"
          onClick={props.onLaunchZed}
        >
          <LaunchIcon size={13} /> Open in Zed
        </button>
        {props.zedMissingMessage && (
          <ZedMissingPopover
            onDismiss={props.onDismissZedPopover}
            onRecheck={props.onRecheckZed}
            onAnnounce={props.onAnnounce}
          />
        )}
      </div>
      <button
        type="button"
        className="btn btn-cyan btn-sm"
        data-testid="topbar-setup-btn"
        onClick={props.onOpenSetup}
        title="Setup & Preferences (Ctrl+,)"
      >
        <ShieldIcon size={13} /> Setup
      </button>
    </div>
  );
}

export function ActivityTopBar(props: ActivityTopBarProps) {
  const repoName =
    props.session?.repoId ||
    props.workspaceRoot.split(/[\\/]/).filter(Boolean).pop() ||
    "No Workspace";
  const branch = props.session?.currentBranch || "local";
  const hwLabel = formatHardwarePillLabel(props.hardware, props.profileSync);

  return (
    <header className="ide-topbar" aria-label="SecPie Studio Top Activity Bar">
      <TopBarLeftGroup
        version={props.version}
        repoName={repoName}
        branch={branch}
        onOpenWorkspaceSwitcher={props.onOpenWorkspaceSwitcher}
        onPickNewWindow={props.onPickNewWindow}
        onQuickOpen={props.onQuickOpen}
      />

      <div className="mode-switch" role="tablist" aria-label="Workbench Mode">
        <button
          type="button"
          role="tab"
          aria-selected={props.workbenchMode === "code"}
          data-testid="workbench-mode-code"
          className={`mode-switch-btn ${props.workbenchMode === "code" ? "is-active" : ""}`}
          onClick={() => props.onChangeWorkbenchMode("code")}
        >
          Code
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={props.workbenchMode === "factory"}
          data-testid="workbench-mode-factory"
          className={`mode-switch-btn ${props.workbenchMode === "factory" ? "is-active" : ""}`}
          onClick={() => props.onChangeWorkbenchMode("factory")}
        >
          Factory
        </button>
      </div>

      <TopBarRightGroup
        airgapVerified={props.airgapVerified}
        hwLabel={hwLabel}
        zedMissingMessage={props.zedMissingMessage}
        onOpenSetupHardware={props.onOpenSetupHardware}
        onLaunchZed={props.onLaunchZed}
        onDismissZedPopover={props.onDismissZedPopover}
        onRecheckZed={props.onRecheckZed}
        onOpenSetup={props.onOpenSetup}
        onAnnounce={props.onAnnounce}
      />
    </header>
  );
}
