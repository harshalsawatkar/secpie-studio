import { useEffect, useState } from "preact/hooks";
import { Dashboard } from "./components/Dashboard";
import { LockIcon } from "./components/Icons";
import { SetupWizard } from "./components/SetupWizard";
import { getAppMeta } from "./lib/ipc";
import type { AppMeta, HardwareProfileId } from "./lib/types";

type AppView = "wizard" | "dashboard";

export function App() {
  const [view, setView] = useState<AppView>("dashboard");
  const [profile, setProfile] = useState<HardwareProfileId>("rtx3080");
  const [workspaceRoot, setWorkspaceRoot] = useState("h:\\SGH\\SecPie");
  const [meta, setMeta] = useState<AppMeta | null>(null);

  useEffect(() => {
    void getAppMeta().then((m) => {
      setMeta(m);
      setProfile(m.defaultProfile);
    });
  }, []);

  const handleWizardComplete = (nextProfile: HardwareProfileId, nextWorkspace: string) => {
    setProfile(nextProfile);
    setWorkspaceRoot(nextWorkspace);
    setView("dashboard");
  };

  return (
    <div className="studio-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">SP</div>
          <div>
            <div className="brand-title">SecPie Studio</div>
            <div className="brand-sub">
              v{meta?.version ?? "0.1.0"} &middot; {meta?.runtimeMode === "tauri" ? "Tauri v2" : "Offline Preview"}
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
        {view === "wizard" ? (
          <SetupWizard onComplete={handleWizardComplete} />
        ) : (
          <Dashboard profile={profile} workspaceRoot={workspaceRoot} />
        )}
      </main>

      <footer className="footer-bar">
        <span>SecPie Zero-Egress Platform &middot; Local-only Rust core + stock Zed</span>
        <span className="mono">
          workspace: {workspaceRoot} &middot; profile: {profile}
        </span>
      </footer>
    </div>
  );
}
