import { useRef } from "preact/hooks";
import type { WorkspaceSession } from "../../lib/types";
import { useModalFocusTrap } from "./useModalFocusTrap";

interface WorkspaceSwitcherModalProps {
  isOpen: boolean;
  currentRoot: string;
  openWindows: WorkspaceSession[];
  recentWorkspaces: string[];
  onSwitchCurrentWindow: (workspaceRoot: string) => void;
  onOpenNewWindow: (workspaceRoot: string) => void;
  onPickNewWindow: () => void;
  onFocusWindow: (session: WorkspaceSession) => void;
  onClose: () => void;
}

function OpenWindowsList({
  openWindows,
  onFocusWindow,
  onClose,
}: {
  openWindows: WorkspaceSession[];
  onFocusWindow: (session: WorkspaceSession) => void;
  onClose: () => void;
}) {
  return (
    <div className="stack-sm">
      {openWindows.map((win) => (
        <div
          key={win.windowLabel}
          className="callout row-between"
          data-testid={`open-window-row-${win.windowLabel}`}
        >
          <div className="stack-sm" style={{ gap: "2px" }}>
            <div className="row" style={{ gap: "8px" }}>
              <strong className="mono text-xs">{win.repoId}</strong>
              <span className="pill pill-cyan">{win.windowLabel}</span>
              {win.currentBranch && <span className="pill">{win.currentBranch}</span>}
            </div>
            <span className="muted text-xs mono">{win.workspaceRoot}</span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => { onFocusWindow(win); onClose(); }}
          >
            Focus Window
          </button>
        </div>
      ))}
    </div>
  );
}

function RecentWorkspacesList({
  currentRoot,
  recentWorkspaces,
  onSwitchCurrentWindow,
  onOpenNewWindow,
  onClose,
}: {
  currentRoot: string;
  recentWorkspaces: string[];
  onSwitchCurrentWindow: (workspaceRoot: string) => void;
  onOpenNewWindow: (workspaceRoot: string) => void;
  onClose: () => void;
}) {
  if (recentWorkspaces.length === 0) {
    return <div className="callout muted text-xs">No recent workspaces recorded yet.</div>;
  }
  return (
    <div className="stack-sm" style={{ maxHeight: "220px", overflowY: "auto" }}>
      {recentWorkspaces.map((wsPath, idx) => (
        <div
          key={wsPath}
          className="callout row-between"
          data-testid={`recent-workspace-row-${idx}`}
        >
          <div className="stack-sm" style={{ gap: "2px" }}>
            <span className="mono text-xs">{wsPath}</span>
            {wsPath === currentRoot && <span className="text-xs text-emerald">Active in this window</span>}
          </div>
          <div className="row" style={{ gap: "6px" }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => { onSwitchCurrentWindow(wsPath); onClose(); }}
            >
              Switch This Window
            </button>
            <button
              type="button"
              className="btn btn-cyan btn-sm"
              data-testid={`recent-open-new-window-${idx}`}
              onClick={() => { onOpenNewWindow(wsPath); onClose(); }}
            >
              Open in New Window
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function WorkspaceSwitcherModal(p: WorkspaceSwitcherModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useModalFocusTrap(p.isOpen, dialogRef, p.onClose, closeRef);

  if (!p.isOpen) return null;

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) p.onClose(); }}>
      <div
        ref={dialogRef}
        className="quick-open-card"
        style={{ width: "min(680px, 95vw)" }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="workspace-switcher-title"
        data-testid="recent-workspaces-modal"
        tabIndex={-1}
      >
        <div className="row-between">
          <div>
            <strong id="workspace-switcher-title" className="heading-md">
              Workspaces &amp; Isolated Windows
            </strong>
            <div className="muted text-xs">
              Each window runs its own path-jailed session with zero cross-repo leaks.
            </div>
          </div>
          <button ref={closeRef} className="btn btn-ghost btn-sm" type="button" onClick={p.onClose}>
            Close
          </button>
        </div>

        <div className="row-between">
          <span className="text-xs mono muted">OPEN WINDOWS ({p.openWindows.length})</span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => { p.onPickNewWindow(); p.onClose(); }}
          >
            Open Folder in New Window
          </button>
        </div>

        <OpenWindowsList openWindows={p.openWindows} onFocusWindow={p.onFocusWindow} onClose={p.onClose} />
        <span className="text-xs mono muted">RECENT WORKSPACES</span>
        <RecentWorkspacesList
          currentRoot={p.currentRoot}
          recentWorkspaces={p.recentWorkspaces}
          onSwitchCurrentWindow={p.onSwitchCurrentWindow}
          onOpenNewWindow={p.onOpenNewWindow}
          onClose={p.onClose}
        />
      </div>
    </div>
  );
}
