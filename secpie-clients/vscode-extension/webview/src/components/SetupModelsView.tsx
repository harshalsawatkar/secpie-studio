import type {
  ExtensionStateSnapshot,
  ModelCompatibilityItem,
  ModelProfileMode,
  ReadinessCheckItem,
} from "../types";

interface SetupModelsViewProps {
  state: ExtensionStateSnapshot;
  onRefreshHardware: () => void;
  onRefreshOllama: () => void;
  onDownloadOllama: () => void;
  onCheckOllamaInstall: () => void;
  onRunOllamaInstaller: () => void;
  onStartOllama: () => void;
  onPullModel: (tag: string) => void;
  onSelectModels: (
    codingModel: string,
    reasoningModel: string,
    activeModel: string,
    approverModel?: string,
    visionModel?: string,
    embeddingModel?: string,
  ) => void;
  onSetModelProfile: (profile: ModelProfileMode) => void;
  onRebuildContextIndex: () => void;
  onOpenFolder: () => void;
}

function handleChecklistClick(item: ReadinessCheckItem, p: SetupModelsViewProps) {
  const cap = p.state.capacity;
  switch (item.actionKind) {
    case "download_ollama": p.onDownloadOllama(); break;
    case "run_installer": p.onRunOllamaInstaller(); break;
    case "start_ollama": p.onStartOllama(); break;
    case "pull_coding": if (cap) p.onPullModel(cap.recommendedCodingTag); break;
    case "pull_reasoning": if (cap) p.onPullModel(cap.recommendedReasoningTag); break;
    case "open_folder": p.onOpenFolder(); break;
    default: p.onRefreshOllama(); break;
  }
}

function OllamaActionBanner({ state, p }: { state: ExtensionStateSnapshot; p: SetupModelsViewProps }) {
  const installed = Boolean(state.ollamaStatus?.installed);
  const running = Boolean(state.ollamaStatus?.running);
  const installerReady = !installed && Boolean(state.ollamaProbe?.installerDownloaded);
  if (installed && running) return null;

  return (
    <div className="card" data-testid="ollama-setup-banner">
      <strong>{installed ? "Ollama is stopped" : installerReady ? "Installer found in Downloads" : "Install Ollama (Local AI Engine)"}</strong>
      <p className="muted text-xs">
        {installed
          ? "Start the local Ollama daemon on 127.0.0.1:11434 to run private coding sessions."
          : installerReady
            ? "Run OllamaSetup.exe to complete installation — SecPie Code will detect it automatically."
            : "Download Ollama directly to run local models with zero external egress."}
      </p>
      {!installed && state.watchingOllama && !installerReady && (
        <div className="watcher-row" data-testid="ollama-download-watcher" role="status">
          <span>Waiting for OllamaSetup.exe — checking automatically...</span>
          <button type="button" className="btn btn-ghost btn-sm" data-testid="btn-check-ollama-install" onClick={p.onCheckOllamaInstall}>Check Now</button>
        </div>
      )}
      <div className="row">
        {installed ? (
          <button type="button" className="btn btn-primary btn-sm" data-testid="btn-start-ollama" onClick={p.onStartOllama}>Start Ollama</button>
        ) : installerReady ? (
          <button type="button" className="btn btn-primary btn-sm" data-testid="btn-run-ollama-installer" onClick={p.onRunOllamaInstaller}>Run Installer</button>
        ) : (
          <button type="button" className="btn btn-primary btn-sm" data-testid="btn-download-ollama" onClick={p.onDownloadOllama}>Download Ollama</button>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={installed ? p.onRefreshOllama : p.onCheckOllamaInstall}>Re-check</button>
      </div>
    </div>
  );
}

function ProfileToggleBar({ profile, onChange }: { profile: ModelProfileMode; onChange: (next: ModelProfileMode) => void }) {
  return (
    <div className="profile-toggle" role="group" aria-label="Compliance Profile">
      <button
        type="button"
        data-testid="profile-mode-efficiency"
        className={`profile-btn ${profile === "efficiency" ? "is-active" : ""}`}
        aria-pressed={profile === "efficiency"}
        onClick={() => onChange("efficiency")}
      >
        Profile A: Efficiency
      </button>
      <button
        type="button"
        data-testid="profile-mode-non-chinese"
        className={`profile-btn ${profile === "non-chinese" ? "is-active" : ""}`}
        aria-pressed={profile === "non-chinese"}
        onClick={() => onChange("non-chinese")}
      >
        Profile B: Non-Chinese
      </button>
    </div>
  );
}

function ModelCompatRow({ model, canInstall, busy, activeModel, onPull, onSelect }: {
  model: ModelCompatibilityItem; canInstall: boolean; busy: boolean; activeModel: string; onPull: () => void; onSelect: () => void;
}) {
  const pillCls = model.fitLevel === "recommended" ? "pill-ok" : model.fitLevel === "fits_vram" ? "pill-accent" : model.fitLevel === "partial_offload" ? "pill-warn" : "pill-err";
  return (
    <div className="model-row" data-testid={`model-row-${model.tag}`}>
      <div className="model-meta">
        <div className="row">
          <strong className="text-xs">{model.displayName}</strong>
          <span className={`pill ${pillCls}`}>{model.fitLabel}</span>
          {model.profileGroup === "non-chinese" && <span className="pill">non-chinese</span>}
          {model.installed && <span className="pill pill-ok">Installed</span>}
        </div>
        <div className="muted text-xs mono">{model.tag} · {model.weightGb.toFixed(1)} GB · {model.role}</div>
        <div className="muted text-xs">{model.fitReason}</div>
      </div>
      {model.installed ? (
        <button type="button" className={`btn btn-sm ${activeModel === model.tag ? "btn-primary" : "btn-ghost"}`} onClick={onSelect}>
          {activeModel === model.tag ? "Active" : "Use"}
        </button>
      ) : (
        <button type="button" className="btn btn-ghost btn-sm" data-testid={`install-model-${model.tag}`} disabled={!canInstall} onClick={onPull}>
          {busy ? "Installing..." : "Install & Run"}
        </button>
      )}
    </div>
  );
}

function RoleModelSlotsCard({ state, onSelectModels }: { state: ExtensionStateSnapshot; onSelectModels: SetupModelsViewProps["onSelectModels"] }) {
  const installed = state.ollamaStatus?.installedModels ?? [];
  if (installed.length === 0) return null;
  const setSlot = (patch: Partial<{ coding: string; reasoning: string; active: string; approver: string; vision: string; embedding: string }>) => {
    onSelectModels(
      patch.coding ?? state.codingModel,
      patch.reasoning ?? state.reasoningModel,
      patch.active ?? state.activeModel,
      patch.approver ?? state.approverModel,
      patch.vision ?? state.visionModel,
      patch.embedding ?? state.embeddingModel,
    );
  };
  const rows: { label: string; value: string; optional?: boolean; testId: string; onPick: (v: string) => void }[] = [
    { label: "Coding", value: state.codingModel, testId: "slot-coding", onPick: (v) => setSlot({ coding: v, active: v }) },
    { label: "Reviewer", value: state.reasoningModel, testId: "slot-reviewer", onPick: (v) => setSlot({ reasoning: v }) },
    { label: "Approver", value: state.approverModel, optional: true, testId: "slot-approver", onPick: (v) => setSlot({ approver: v }) },
    { label: "Vision", value: state.visionModel, optional: true, testId: "slot-vision", onPick: (v) => setSlot({ vision: v }) },
    { label: "Embedding", value: state.embeddingModel, optional: true, testId: "slot-embedding", onPick: (v) => setSlot({ embedding: v }) },
  ];
  return (
    <section className="card">
      <strong className="text-xs">Role Model Slots</strong>
      <div className="stack">
        {rows.map((r) => (
          <label key={r.label} className="row-between text-xs">
            <span className="muted">{r.label}</span>
            <select className="select" data-testid={r.testId} value={r.value} onChange={(e) => r.onPick((e.currentTarget as HTMLSelectElement).value)}>
              {r.optional && <option value="">(None)</option>}
              {installed.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
            </select>
          </label>
        ))}
      </div>
    </section>
  );
}

function ContextIndexCard({ state, onRebuild }: { state: ExtensionStateSnapshot; onRebuild: () => void }) {
  const idx = state.contextIndex;
  return (
    <section className="card" data-testid="context-index-card">
      <div className="row-between">
        <strong className="text-xs">Hybrid Context &amp; ADR Index</strong>
        <button type="button" className="btn btn-ghost btn-sm" data-testid="btn-rebuild-index" onClick={onRebuild}>Reindex</button>
      </div>
      <div className="muted text-xs mono">
        {idx.indexedFiles} files · {idx.totalChunks} chunks · {idx.adrCount} ADRs · {idx.semanticEnabled ? "Semantic + BM25" : "BM25"}
      </div>
    </section>
  );
}

function ReadinessChecklistCard({ state, p }: { state: ExtensionStateSnapshot; p: SetupModelsViewProps }) {
  return (
    <section className="card" data-testid="readiness-checklist">
      <div className="row-between">
        <strong>Readiness Checklist</strong>
        <button type="button" className="btn btn-ghost btn-sm" onClick={p.onRefreshOllama}>Re-check</button>
      </div>
      {state.checklist.map((item) => (
        <div key={item.id} className="checklist-row">
          <span className={`status-dot ${item.done ? "is-ok" : "is-warn"}`} aria-hidden="true" />
          <div className="checklist-copy">
            <div className="text-xs"><strong>{item.label}</strong></div>
            <div className="muted text-xs">{item.detail}</div>
          </div>
          {!item.done && item.actionLabel && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => handleChecklistClick(item, p)}>
              {item.id === "ollama" && state.watchingOllama && !state.ollamaStatus?.installed ? "Checking..." : item.actionLabel}
            </button>
          )}
        </div>
      ))}
    </section>
  );
}

function CapacityCard({ state, onRefresh }: { state: ExtensionStateSnapshot; onRefresh: () => void }) {
  const cap = state.capacity;
  const vramPct = cap && cap.vramTotalGb > 0 ? Math.round((cap.usableVramGb / cap.vramTotalGb) * 100) : 0;
  const ramPct = cap && cap.totalRamGb > 0 ? Math.round((cap.usableRamGb / cap.totalRamGb) * 100) : 0;
  return (
    <section className="card" data-testid="capacity-card">
      <div className="row-between">
        <strong>{cap?.tierLabel ?? "Detecting hardware..."}</strong>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRefresh}>Refresh</button>
      </div>
      <div className="muted text-xs">{cap?.gpuLabel ?? "Probing GPU VRAM, CPU threads, and RAM"}</div>
      {cap && (
        <div className="stack">
          <div className="row-between text-xs">
            <span>{cap.hasDiscreteGpu ? "Usable VRAM budget" : "Usable system RAM"}</span>
            <strong>{cap.hasDiscreteGpu ? `${cap.usableVramGb.toFixed(1)} / ${cap.vramTotalGb.toFixed(1)} GB` : `${cap.usableRamGb.toFixed(1)} / ${cap.totalRamGb.toFixed(1)} GB`}</strong>
          </div>
          <div className="bar-track"><div className="bar-fill" style={{ width: `${cap.hasDiscreteGpu ? vramPct : ramPct}%` }} /></div>
          <div className="muted text-xs">{cap.maxModelLabel} · {cap.swapNote}</div>
        </div>
      )}
    </section>
  );
}

export function SetupModelsView(p: SetupModelsViewProps) {
  const { state } = p;
  const installed = state.ollamaStatus?.installedModels ?? [];
  const running = Boolean(state.ollamaStatus?.running);
  const pct = state.pullProgress ? Math.max(0, Math.min(100, Math.round(state.pullProgress.percent))) : 0;

  return (
    <div className="setup-panel" data-testid="setup-models-view">
      <ProfileToggleBar profile={state.modelProfile} onChange={p.onSetModelProfile} />
      <CapacityCard state={state} onRefresh={p.onRefreshHardware} />
      <OllamaActionBanner state={state} p={p} />
      <ReadinessChecklistCard state={state} p={p} />
      {(state.pullProgress || state.busyModelTag) && (
        <section className="card" data-testid="model-pull-progress" role="status">
          <div className="row-between text-xs">
            <strong className="mono">{state.pullProgress?.modelTag ?? state.busyModelTag}</strong>
            <span className="muted">{state.pullProgress?.status ?? "Downloading..."} ({pct}%)</span>
          </div>
          <div className="bar-track"><div className="bar-fill bar-ok" style={{ width: `${pct}%` }} /></div>
        </section>
      )}
      <RoleModelSlotsCard state={state} onSelectModels={p.onSelectModels} />
      <ContextIndexCard state={state} onRebuild={p.onRebuildContextIndex} />
      <section className="card" data-testid="model-compat-list">
        <strong className="text-xs">Model Compatibility ({installed.length} installed)</strong>
        {state.models.map((m) => (
          <ModelCompatRow
            key={m.tag} model={m} canInstall={running && !state.busyModelTag}
            busy={state.busyModelTag === m.tag} activeModel={state.activeModel}
            onPull={() => p.onPullModel(m.tag)}
            onSelect={() => p.onSelectModels(state.codingModel, state.reasoningModel, m.tag)}
          />
        ))}
      </section>
    </div>
  );
}
