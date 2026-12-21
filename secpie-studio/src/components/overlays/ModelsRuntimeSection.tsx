import { useState } from "preact/hooks";
import { isLoopbackUrl } from "../../lib/toolsCatalog";
import type {
  FactoryModelSlots,
  HardwareProfileId,
  HardwareReport,
  ModelVerificationItem,
  OllamaStatus,
  VramSwapPolicy,
  WizardConfigResult,
} from "../../lib/types";
import { AlertIcon, CheckIcon } from "../Icons";

interface ModelsRuntimeSectionProps {
  selectedProfile: HardwareProfileId;
  highContext: boolean;
  hardware: HardwareReport | null;
  models: ModelVerificationItem[];
  ollamaStatus: OllamaStatus | null;
  slots: FactoryModelSlots;
  savedConfig: WizardConfigResult | null;
  loading: boolean;
  onToggleHighContext: () => void;
  onChangeSlots: (next: FactoryModelSlots) => void;
  onRefreshOllama: (baseUrl: string) => void;
  onPullModel: (slot: "coding" | "reviewer" | "approver", tag: string) => void;
  onSaveConfig: () => void;
}

function computeVramFitLabel(hardware: HardwareReport | null): {
  label: string;
  policy: VramSwapPolicy;
  pillClass: string;
} {
  if (!hardware?.gpuName || hardware.vramTotalGb < 8) {
    return { label: "CPU Sequential Mode (Quantized 4B/1.5B)", policy: "cpuOnly", pillClass: "" };
  }
  if (hardware.vramTotalGb >= 16) {
    return { label: "Dual-Resident (Warm Parallel Slots)", policy: "concurrentResident", pillClass: "pill-emerald" };
  }
  return { label: "10 GB RTX 3080 — Auto Stage Swap (keep_alive: 0)", policy: "sequentialSwap", pillClass: "pill-cyan" };
}

function OllamaSlotPickers({
  slots,
  knownTags,
  urlValid,
  loading,
  policy,
  onChangeSlots,
  onPullModel,
}: {
  slots: FactoryModelSlots;
  knownTags: string[];
  urlValid: boolean;
  loading: boolean;
  policy: VramSwapPolicy;
  onChangeSlots: (next: FactoryModelSlots) => void;
  onPullModel: (slot: "coding" | "reviewer" | "approver", tag: string) => void;
}) {
  const slotDefs = [
    { slot: "coding" as const, label: "Coding / Builder", key: "codingModel" as const },
    { slot: "reviewer" as const, label: "Reviewer Reasoning", key: "reviewerModel" as const },
    { slot: "approver" as const, label: "Approver Reasoning", key: "approverModel" as const },
  ];
  return (
    <div className="grid-3">
      {slotDefs.map((item) => (
        <div key={item.slot} className="stack-sm">
          <label className="text-xs muted">
            <span>{item.label}</span>
            <select
              className="select mono text-xs"
              style={{ width: "100%", marginTop: "4px" }}
              data-testid={`model-slot-${item.slot}`}
              value={slots[item.key]}
              onChange={(e) =>
                onChangeSlots({
                  ...slots,
                  [item.key]: (e.currentTarget as HTMLSelectElement).value,
                  swapPolicy: policy,
                })
              }
            >
              {knownTags.map((tag) => (
                <option key={tag} value={tag}>{tag}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            data-testid={`model-pull-btn-${item.slot}`}
            disabled={!urlValid || loading}
            onClick={() => onPullModel(item.slot, slots[item.key])}
          >
            Pull {slots[item.key]}
          </button>
        </div>
      ))}
    </div>
  );
}

function OllamaBannerRow({
  ollamaStatus,
  urlInput,
  urlValid,
  loading,
  onRefreshOllama,
}: {
  ollamaStatus: OllamaStatus | null;
  urlInput: string;
  urlValid: boolean;
  loading: boolean;
  onRefreshOllama: (url: string) => void;
}) {
  return (
    <div className="row-between" data-testid="ollama-status-banner">
      <div className="row" style={{ gap: "8px" }}>
        <span className={`pill ${ollamaStatus?.running ? "pill-emerald" : "pill-amber"}`}>
          {ollamaStatus?.running ? <CheckIcon size={11} /> : <AlertIcon size={11} />}
          {ollamaStatus?.running
            ? `Running v${ollamaStatus.version ?? "local"} · ${ollamaStatus.installedModels.length} models`
            : ollamaStatus?.installed
              ? "Installed · Not running"
              : "Not installed · Optional"}
        </span>
        <span className="text-xs mono muted">
          {urlValid ? `${urlInput} · Loopback Verified` : "Air-Gap Guard Active"}
        </span>
      </div>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        data-testid="ollama-refresh-btn"
        disabled={!urlValid || loading}
        onClick={() => onRefreshOllama(urlInput)}
      >
        Refresh Models
      </button>
    </div>
  );
}

function OllamaRuntimePanel(p: {
  ollamaStatus: OllamaStatus | null;
  slots: FactoryModelSlots;
  urlInput: string;
  urlValid: boolean;
  loading: boolean;
  policy: VramSwapPolicy;
  onUrlChange: (url: string) => void;
  onRefreshOllama: (url: string) => void;
  onChangeSlots: (next: FactoryModelSlots) => void;
  onPullModel: (slot: "coding" | "reviewer" | "approver", tag: string) => void;
}) {
  const knownTags = Array.from(
    new Set([
      ...(p.ollamaStatus?.installedModels.map((m) => m.name) ?? []),
      "qwen2.5-coder:7b", "deepseek-r1:8b", "qwen3:8b", "qwen3.5:9b", "qwen2.5-coder:3b",
    ]),
  );
  const sameApprover =
    p.slots.approverModel.trim().length > 0 &&
    p.slots.approverModel.trim() === p.slots.codingModel.trim();

  return (
    <div className="callout stack-sm">
      <OllamaBannerRow
        ollamaStatus={p.ollamaStatus}
        urlInput={p.urlInput}
        urlValid={p.urlValid}
        loading={p.loading}
        onRefreshOllama={p.onRefreshOllama}
      />
      <div className="row">
        <input
          className="input mono text-xs"
          style={{ flex: "1" }}
          type="url"
          aria-label="Loopback Ollama Base URL"
          value={p.urlInput}
          onInput={(e) => p.onUrlChange((e.currentTarget as HTMLInputElement).value)}
        />
      </div>
      {!p.urlValid && (
        <div className="callout callout-amber text-xs" role="alert" data-testid="ollama-url-error">
          Air-Gap Guard rejected non-loopback URL. Use <code>http://127.0.0.1:11434</code> or{" "}
          <code>http://localhost:11434</code>.
        </div>
      )}
      <OllamaSlotPickers
        slots={p.slots}
        knownTags={knownTags}
        urlValid={p.urlValid}
        loading={p.loading}
        policy={p.policy}
        onChangeSlots={p.onChangeSlots}
        onPullModel={p.onPullModel}
      />
      {sameApprover && (
        <div className="callout callout-amber row-between text-xs" data-testid="approver-distinct-warning">
          <span>
            <strong>Distinct model from Builder recommended:</strong> Approver matches Coding slot (
            <code>{p.slots.codingModel}</code>).
          </span>
          <label className="row text-xs" style={{ gap: "6px" }}>
            <input
              type="checkbox"
              checked={p.slots.allowSameModelOverride}
              onChange={(e) =>
                p.onChangeSlots({
                  ...p.slots,
                  allowSameModelOverride: (e.currentTarget as HTMLInputElement).checked,
                })
              }
            />
            Allow prompt-only separation
          </label>
        </div>
      )}
    </div>
  );
}

function ModelManifestGrid({ models }: { models: ModelVerificationItem[] }) {
  return (
    <div className="grid-3">
      {models.map((m) => (
        <div key={m.id} className="callout stack-sm" data-testid={`model-row-${m.id}`}>
          <div className="row-between">
            <span className="pill pill-cyan">{m.quantization}</span>
            <span className={`pill ${m.status === "verified" ? "pill-emerald" : m.status === "mismatch" ? "pill-red" : "pill-amber"}`}>
              {m.status.replace("_", " ")}
            </span>
          </div>
          <strong className="mono text-xs">{m.filename}</strong>
          <span className="muted text-xs">
            {m.role} · {m.approxSizeGb} GB · {m.license}
          </span>
        </div>
      ))}
    </div>
  );
}

function RuntimeSelectorBar({
  slots,
  vramFit,
  onChangeSlots,
}: {
  slots: FactoryModelSlots;
  vramFit: { label: string; policy: VramSwapPolicy; pillClass: string };
  onChangeSlots: (next: FactoryModelSlots) => void;
}) {
  return (
    <div className="row-between callout">
      <div className="row" role="radiogroup" aria-label="Inference Runtime" data-testid="runtime-selector">
        <button
          type="button"
          role="radio"
          aria-checked={slots.runtime === "ollama"}
          data-testid="runtime-option-ollama"
          className={`btn btn-sm ${slots.runtime === "ollama" ? "btn-cyan" : "btn-ghost"}`}
          onClick={() => onChangeSlots({ ...slots, runtime: "ollama", swapPolicy: vramFit.policy })}
        >
          Ollama (127.0.0.1:11434)
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={slots.runtime === "llama-server"}
          data-testid="runtime-option-llama"
          className={`btn btn-sm ${slots.runtime === "llama-server" ? "btn-cyan" : "btn-ghost"}`}
          onClick={() => onChangeSlots({ ...slots, runtime: "llama-server", swapPolicy: vramFit.policy })}
        >
          llama-server (GGUF Loopback)
        </button>
      </div>
      <span className={`pill ${vramFit.pillClass}`} data-testid="vram-fit-indicator">{vramFit.label}</span>
    </div>
  );
}

export function ModelsRuntimeSection(p: ModelsRuntimeSectionProps) {
  const [urlInput, setUrlInput] = useState(p.slots.baseUrl);
  const urlValid = isLoopbackUrl(urlInput);
  const vramFit = computeVramFitLabel(p.hardware);

  const handleUrlChange = (nextUrl: string) => {
    setUrlInput(nextUrl);
    if (isLoopbackUrl(nextUrl)) p.onChangeSlots({ ...p.slots, baseUrl: nextUrl.trim() });
  };

  return (
    <div className="stack" data-testid="setup-section-models">
      <div className="row-between">
        <div>
          <h3 className="heading-md">Local Models &amp; Ollama 3-Slot Runtime</h3>
          <p className="muted text-xs">
            Strict loopback inference (<code>127.0.0.1</code> / <code>localhost</code> only) with role-separated model slots.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          data-testid="btn-save-config"
          disabled={p.loading || !urlValid}
          onClick={p.onSaveConfig}
        >
          {p.savedConfig ? "Config Saved" : "Save Config"}
        </button>
      </div>
      <RuntimeSelectorBar slots={p.slots} vramFit={vramFit} onChangeSlots={p.onChangeSlots} />
      {p.slots.runtime === "ollama" && (
        <OllamaRuntimePanel
          ollamaStatus={p.ollamaStatus}
          slots={p.slots}
          urlInput={urlInput}
          urlValid={urlValid}
          loading={p.loading}
          policy={vramFit.policy}
          onUrlChange={handleUrlChange}
          onRefreshOllama={p.onRefreshOllama}
          onChangeSlots={p.onChangeSlots}
          onPullModel={p.onPullModel}
        />
      )}
      <div className="callout row-between">
        <div>
          <strong>High-Context KV Cache ({p.selectedProfile === "rtx3080" ? "32K" : "16K"})</strong>
          <div className="muted text-xs">Uses Q8_0 KV quantization to protect local VRAM budget.</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={p.highContext}
          data-testid="toggle-high-context"
          className={`btn btn-sm ${p.highContext ? "btn-primary" : "btn-ghost"}`}
          onClick={p.onToggleHighContext}
        >
          {p.highContext ? "Enabled (High Context)" : "Standard Context"}
        </button>
      </div>
      <ModelManifestGrid models={p.models} />
      {p.savedConfig && (
        <div className="callout callout-emerald text-xs mono">
          Saved {p.savedConfig.envFilePath} · profile={p.savedConfig.profile} · apiKeyReady:{" "}
          {String(p.savedConfig.apiKeyReady)}
        </div>
      )}
    </div>
  );
}
