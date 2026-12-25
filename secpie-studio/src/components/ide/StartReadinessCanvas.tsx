import type { ToolInstallProbe } from "../../lib/toolsCatalog";
import type {
  HardwareReport,
  OllamaPullProgressEvent,
  OllamaStatus,
} from "../../lib/types";
import { ChecklistModelsPanel } from "./ChecklistModelsPanel";

export interface StartReadinessCanvasProps {
  hardware: HardwareReport | null;
  ollamaStatus: OllamaStatus | null;
  workspaceRoot: string;
  selectedModel: string;
  pullProgress: OllamaPullProgressEvent | null;
  busyModelTag: string | null;
  ollamaProbe?: ToolInstallProbe;
  watchingOllama?: boolean;
  onOpenFolder: () => void;
  onOpenNewWindow?: () => void;
  onOpenDemo: () => void;
  onStartOllama: () => void;
  onDownloadOllama?: () => void;
  onCheckOllamaInstall?: () => void;
  onRunOllamaInstaller?: () => void;
  onRefreshOllama: () => void;
  onPullModel: (tag: string) => void;
  onSelectModel: (tag: string) => void;
  onAnnounce: (msg: string) => void;
}

export function StartReadinessCanvas(p: StartReadinessCanvasProps) {
  return (
    <div className="start-canvas" data-testid="start-readiness-canvas">
      <div className="stack-sm">
        <div className="row" style={{ gap: "10px" }}>
          <span
            aria-hidden="true"
            style={{
              width: "28px",
              height: "28px",
              borderRadius: "6px",
              display: "inline-grid",
              placeItems: "center",
              background: "var(--primary-bg)",
              color: "var(--primary-text)",
              fontWeight: 800,
              fontSize: "0.75rem",
            }}
          >
            SP
          </span>
          <div>
            <h1 className="heading-lg" style={{ fontSize: "1.35rem" }}>
              SecPie Studio
            </h1>
            <p className="muted text-xs mono">
              Minimal local code editor powered by Ollama (127.0.0.1:11434 · 0 bytes egress)
            </p>
          </div>
        </div>
      </div>

      <div className="row" style={{ gap: "8px" }}>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          data-testid="start-btn-open-folder"
          onClick={p.onOpenFolder}
        >
          Open Folder (Ctrl+O)
        </button>
        {p.onOpenNewWindow && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            data-testid="start-btn-new-window"
            onClick={p.onOpenNewWindow}
          >
            New Window
          </button>
        )}
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          data-testid="start-btn-demo"
          onClick={p.onOpenDemo}
        >
          Open Demo Security Sample
        </button>
      </div>

      <div className="start-grid">
        <ChecklistModelsPanel
          hardware={p.hardware}
          ollamaStatus={p.ollamaStatus}
          workspaceRoot={p.workspaceRoot}
          selectedModel={p.selectedModel}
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
          onSelectModel={p.onSelectModel}
          onOpenFolder={p.onOpenFolder}
          onAnnounce={p.onAnnounce}
        />
      </div>
    </div>
  );
}
