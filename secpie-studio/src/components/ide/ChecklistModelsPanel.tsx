import {
  buildReadinessChecklist,
  computeHardwareCapacity,
  evaluateModelCompatibility,
} from "../../lib/modelCapacity";
import type { ToolInstallProbe } from "../../lib/toolsCatalog";
import type {
  HardwareReport,
  ModelCompatibilityItem,
  ModelFitLevel,
  OllamaPullProgressEvent,
  OllamaStatus,
  ReadinessCheckItem,
} from "../../lib/types";

interface ChecklistModelsPanelProps {
  hardware: HardwareReport | null;
  ollamaStatus: OllamaStatus | null;
  workspaceRoot: string;
  selectedModel: string;
  pullProgress: OllamaPullProgressEvent | null;
  busyModelTag: string | null;
  compact?: boolean;
  ollamaProbe?: ToolInstallProbe;
  watchingOllama?: boolean;
  onStartOllama: () => void;
  onDownloadOllama?: () => void;
  onCheckOllamaInstall?: () => void;
  onRunOllamaInstaller?: () => void;
  onRefreshOllama: () => void;
  onPullModel: (tag: string) => void;
  onSelectModel: (tag: string) => void;
  onOpenFolder: () => void;
  onAnnounce: (msg: string) => void;
}

const FIT_PILL: Record<ModelFitLevel, string> = {
  recommended: "pill pill-emerald",
  fits_vram: "pill pill-cyan",
  partial_offload: "pill pill-amber",
  too_large: "pill pill-red",
};

async function copyInstallCommand(onAnnounce: (msg: string) => void): Promise<void> {
  const cmd = "winget install Ollama.Ollama";
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(cmd);
      onAnnounce(`Copied command: ${cmd}`);
      return;
    }
    onAnnounce(`Run in terminal: ${cmd}`);
  } catch (err) {
    onAnnounce(`Run in terminal: ${cmd} (${err instanceof Error ? err.message : "clipboard unavailable"})`);
  }
}

function runAction(item: ReadinessCheckItem, codingTag: string, reasoningTag: string, p: ChecklistModelsPanelProps) {
  if (item.actionKind === "start_ollama") p.onStartOllama();
  else if (item.actionKind === "download_ollama") p.onDownloadOllama?.();
  else if (item.actionKind === "copy_ollama_install") void copyInstallCommand(p.onAnnounce);
  else if (item.actionKind === "pull_coding") p.onPullModel(codingTag);
  else if (item.actionKind === "pull_reasoning") p.onPullModel(reasoningTag);
  else if (item.actionKind === "open_folder") p.onOpenFolder();
  else if (item.actionKind === "refresh") p.onRefreshOllama();
}

function MemoryBar(props: { label: string; usedLabel: string; pct: number; barClass: string }) {
  const width = `${Math.max(0, Math.min(100, Math.round(props.pct)))}%`;
  return (
    <div className="bar-row">
      <div className="bar-head"><span>{props.label}</span><strong>{props.usedLabel}</strong></div>
      <div className="bar-track"><div className={`bar-fill ${props.barClass}`} style={{ width }} /></div>
    </div>
  );
}

function ModelCompatRow(props: {
  model: ModelCompatibilityItem;
  compact?: boolean;
  selected: boolean;
  busy: boolean;
  canInstall: boolean;
  onSelect: () => void;
  onInstall: () => void;
}) {
  const { model } = props;
  return (
    <div className="model-compat-row">
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="row" style={{ gap: "6px" }}>
          <strong className="text-xs">{model.displayName}</strong>
          <span className={FIT_PILL[model.fitLevel]}>{model.fitLabel}</span>
          {model.installed && <span className="pill pill-emerald">Installed</span>}
        </div>
        <div className="text-xs muted mono">{model.tag} · {model.weightGb.toFixed(1)} GB · {model.role}</div>
        {!props.compact && <div className="text-xs muted">{model.fitReason}</div>}
      </div>
      {model.installed ? (
        <button type="button" className={`btn btn-sm ${props.selected ? "btn-primary" : "btn-ghost"}`} data-testid={`compat-select-btn-${model.tag}`} onClick={props.onSelect}>
          {props.selected ? "Active" : "Select"}
        </button>
      ) : (
        <button type="button" className="btn btn-ghost btn-sm" data-testid={`compat-install-btn-${model.tag}`} disabled={!props.canInstall} onClick={props.onInstall}>
          {props.busy ? "Installing..." : "Install & Run"}
        </button>
      )}
    </div>
  );
}

function PullProgressCallout({ pullProgress, busyModelTag }: { pullProgress: OllamaPullProgressEvent | null; busyModelTag: string | null }) {
  if ((!pullProgress || pullProgress.done) && !busyModelTag) return null;
  const pct = Math.max(0, Math.min(100, Math.round(pullProgress?.percent ?? 0)));
  return (
    <div className="callout stack-sm" data-testid="ollama-pull-progress" role="status" style={{ padding: "10px 12px" }}>
      <div className="row-between text-xs">
        <strong className="mono">{pullProgress?.modelTag ?? busyModelTag}</strong>
        <span className="muted">{pullProgress?.status ?? "Downloading model..."} ({pct}%)</span>
      </div>
      <div className="bar-track"><div className="bar-fill bar-emerald" style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

export function ChecklistModelsPanel(p: ChecklistModelsPanelProps) {
  const cap = computeHardwareCapacity(p.hardware);
  const installed = p.ollamaStatus?.installedModels ?? [];
  const compat = evaluateModelCompatibility(p.hardware, installed);
  const checklist = buildReadinessChecklist({ hardware: p.hardware, ollamaStatus: p.ollamaStatus, workspaceRoot: p.workspaceRoot });
  const vramPct = cap.vramTotalGb > 0 ? (cap.usableVramGb / cap.vramTotalGb) * 100 : 0;
  const ramPct = cap.totalRamGb > 0 ? (cap.usableRamGb / cap.totalRamGb) * 100 : 0;
  const visible = p.compact ? compat.slice(0, 6) : compat;
  const running = Boolean(p.ollamaStatus?.running);

  return (
    <div className={p.compact ? "stack-sm" : "stack"} style={{ padding: p.compact ? "0" : "10px" }}>
      <section
        className="capacity-meter stack-sm"
        data-testid="hardware-capacity-summary"
        style={{ padding: "10px 12px", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: "8px" }}
      >
        <div className="row-between">
          <strong className="text-sm">{cap.tierLabel}</strong>
          <span className="pill">{cap.maxModelLabel}</span>
        </div>
        <div className="text-xs muted">{cap.gpuLabel}</div>
        {cap.hasDiscreteGpu
          ? <MemoryBar label="Usable VRAM budget" usedLabel={`${cap.usableVramGb.toFixed(1)} / ${cap.vramTotalGb.toFixed(1)} GB`} pct={vramPct} barClass="bar-cyan" />
          : <MemoryBar label="Usable System RAM" usedLabel={`${cap.usableRamGb.toFixed(1)} / ${cap.totalRamGb.toFixed(1)} GB`} pct={ramPct} barClass="bar-amber" />}
        <div className="text-xs muted">{cap.swapNote}</div>
      </section>

      <section className="stack-sm" data-testid="readiness-checklist">
        <div className="row-between">
          <strong className="text-xs muted" style={{ textTransform: "uppercase" }}>Readiness Checklist</strong>
          <button type="button" className="btn btn-ghost btn-sm" onClick={p.onRefreshOllama}>Refresh</button>
        </div>
        {checklist.map((item) => {
          const pullBusy = Boolean(p.busyModelTag) && (item.actionKind === "pull_coding" || item.actionKind === "pull_reasoning");
          return (
            <div key={item.id} className="checklist-row">
              <span className={`status-dot ${item.done ? "is-ok" : "is-warn"}`} aria-hidden="true" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="text-xs" style={{ fontWeight: 600, color: "var(--text)" }}>{item.label}</div>
                <div className="text-xs muted" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{item.detail}</div>
              </div>
              {!item.done && item.id === "ollama" && !p.ollamaStatus?.installed && p.ollamaProbe?.installerDownloaded && p.onRunOllamaInstaller ? (
                <button type="button" className="btn btn-primary btn-sm" style={{ flexShrink: 0 }} data-testid="checklist-run-ollama-installer" onClick={p.onRunOllamaInstaller}>
                  Run Installer
                </button>
              ) : !item.done && item.actionLabel && (
                <button type="button" className="btn btn-ghost btn-sm" style={{ flexShrink: 0 }} disabled={pullBusy} onClick={() => runAction(item, cap.recommendedCodingTag, cap.recommendedReasoningTag, p)}>
                  {item.id === "ollama" && p.watchingOllama && !p.ollamaStatus?.installed ? "Checking..." : item.actionLabel}
                </button>
              )}
            </div>
          );
        })}
      </section>

      <PullProgressCallout pullProgress={p.pullProgress} busyModelTag={p.busyModelTag} />

      <section className="stack-sm" data-testid="model-compatibility-list">
        <strong className="text-xs muted" style={{ textTransform: "uppercase" }}>Model Compatibility ({installed.length} installed)</strong>
        {visible.map((model) => (
          <ModelCompatRow
            key={model.tag}
            model={model}
            compact={p.compact}
            selected={p.selectedModel === model.tag}
            busy={p.busyModelTag === model.tag}
            canInstall={running && !p.busyModelTag}
            onSelect={() => p.onSelectModel(model.tag)}
            onInstall={() => p.onPullModel(model.tag)}
          />
        ))}
      </section>
    </div>
  );
}
