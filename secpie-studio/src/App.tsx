import { useEffect, useState } from "preact/hooks";
import { Dashboard } from "./components/Dashboard";
import { AlertIcon, LockIcon } from "./components/Icons";
import { SetupWizard } from "./components/SetupWizard";
import { getAppMeta } from "./lib/ipc";
import type { AppMeta, HardwareProfileId } from "./lib/types";

type AppView = "wizard" | "dashboard";

export function App() {
  const [view, setView] = useState<AppView>("dashboard");
  const [profile, setProfile] = useState<HardwareProfileId>("rtx3080");
  const [profileLocked, setProfileLocked] = useState(false);
  const [workspaceRoot, setWorkspaceRoot] = useState("");
  const [meta, setMeta] = useState<AppMeta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getAppMeta()
      .then((m) => {
        if (!active) return;
        setMeta(m);
        setProfile(m.defaultProfile);
        if (typeof m.workspaceRoot === "string" && m.workspaceRoot.trim().length > 0) {
          setWorkspaceRoot((prev) => (prev.trim().length > 0 ? prev : m.workspaceRoot?.trim() ?? ""));
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        setMetaError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, []);

  const handleWizardComplete = (nextProfile: HardwareProfileId, nextWorkspace: string) => {
    setProfile(nextProfile);
    setProfileLocked(true);
    setWorkspaceRoot(nextWorkspace);
    setView("dashboard");
  };

  const handleHardwareDetected = (recommended: HardwareProfileId) => {
    if (!profileLocked) {
      setProfile(recommended);
    }
  };

  return (
    <div className="studio-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">SP</div>
          <div>
            <div className="brand-title">SecPie Studio</div>
            <div className="brand-sub">
              v{meta?.version ?? "0.2.2"} &middot; {meta?.runtimeMode === "tauri" ? "Tauri v2" : "Offline Preview"}
            </div>
          </div>
        </div>

        <div className="topbar-right">
          <span className="pill pill-emerald">
            <LockIcon size={12} /> 0 Bytes Egress
          </span>
          <button
            className={`btn btn-sm ${view === "wizard" ? "btn-cyan" : "btn-ghost"}`}
            onClick={() => setView("wizard")}
          >
            Setup Wizard
          </button>
          <button
            className={`btn btn-sm ${view === "dashboard" ? "btn-primary" : "btn-ghost"}`}
            onClick={() => setView("dashboard")}
          >
            Control Center
          </button>
        </div>
      </header>

      <main className="studio-main">
        {metaError && (
          <div
            className="callout row-between text-xs"
            role="alert"
            style={{
              marginBottom: "16px",
              borderColor: "rgba(239, 68, 68, 0.45)",
              background: "var(--red-soft)",
            }}
          >
            <span className="row text-red mono" style={{ gap: "8px" }}>
              <AlertIcon size={14} />
              <span>Failed loading app metadata: {metaError}</span>
            </span>
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              onClick={() => setMetaError(null)}
            >
              Dismiss
            </button>
          </div>
        )}
        {view === "wizard" ? (
          <SetupWizard onComplete={handleWizardComplete} />
        ) : (
          <Dashboard
            profile={profile}
            workspaceRoot={workspaceRoot}
            onHardwareDetected={handleHardwareDetected}
          />
        )}
      </main>

      <footer className="footer-bar">
        <span>SecPie Zero-Egress Platform &middot; Local-only Rust core + stock Zed</span>
        <span className="mono">
          workspace: {workspaceRoot || "(not configured)"} &middot; profile: {profile}
        </span>
      </footer>
    </div>
  );
}
