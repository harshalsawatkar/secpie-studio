import type { ActivityViewId } from "../../lib/types";

interface ActivityRailProps {
  activeView: ActivityViewId;
  sidebarOpen: boolean;
  pendingChecks: number;
  findingCount: number;
  onSelectView: (v: ActivityViewId) => void;
  onOpenSetup: () => void;
}

function RailSvg({ children }: { children: preact.ComponentChildren }) {
  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function ActivityRail(p: ActivityRailProps) {
  const isSelected = (view: ActivityViewId) => p.sidebarOpen && p.activeView === view;

  return (
    <nav className="ide-activity-rail" aria-label="Activity Bar" data-testid="activity-rail">
      <div style={{ display: "grid", gap: "4px", width: "100%", justifyItems: "center" }}>
        <button
          type="button"
          className={`rail-btn ${isSelected("explorer") ? "is-active" : ""}`}
          data-testid="rail-btn-explorer"
          title="Explorer"
          aria-label="Explorer"
          aria-pressed={isSelected("explorer")}
          onClick={() => p.onSelectView("explorer")}
        >
          <RailSvg>
            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
          </RailSvg>
        </button>

        <button
          type="button"
          className={`rail-btn ${isSelected("models") ? "is-active" : ""}`}
          data-testid="rail-btn-models"
          title="Hardware & Models"
          aria-label="Hardware and Models"
          aria-pressed={isSelected("models")}
          onClick={() => p.onSelectView("models")}
        >
          <RailSvg>
            <rect x="4" y="4" width="16" height="16" rx="2" />
            <path d="M9 9h6v6H9z" />
            <path d="M9 2v2M15 2v2M9 20v2M15 20v2M2 9h2M2 15h2M20 9h2M20 15h2" />
          </RailSvg>
          {p.pendingChecks > 0 && (
            <span className="rail-badge" aria-label={`${p.pendingChecks} pending checks`}>
              {p.pendingChecks}
            </span>
          )}
        </button>

        <button
          type="button"
          className={`rail-btn ${isSelected("security") ? "is-active" : ""}`}
          data-testid="rail-btn-security"
          title="Security & Findings"
          aria-label="Security and Findings"
          aria-pressed={isSelected("security")}
          onClick={() => p.onSelectView("security")}
        >
          <RailSvg>
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <path d="m9 12 2 2 4-4" />
          </RailSvg>
          {p.findingCount > 0 && (
            <span className="rail-badge" aria-label={`${p.findingCount} findings`}>
              {p.findingCount > 99 ? "99+" : p.findingCount}
            </span>
          )}
        </button>
      </div>

      <div style={{ marginTop: "auto", display: "grid", width: "100%", justifyItems: "center" }}>
        <button
          type="button"
          className="rail-btn"
          data-testid="rail-btn-settings"
          title="Settings (Ctrl+,)"
          aria-label="Open Settings"
          onClick={p.onOpenSetup}
        >
          <RailSvg>
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.09a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </RailSvg>
        </button>
      </div>
    </nav>
  );
}
