import { fireEvent, render, screen } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { ModelsRuntimeSection } from "../../src/components/overlays/ModelsRuntimeSection";
import type { FactoryModelSlots, HardwareReport, OllamaStatus } from "../../src/lib/types";

const RTX_HARDWARE: HardwareReport = {
  cpuThreads: 20,
  totalRamGb: 16,
  availableRamGb: 12,
  gpuName: "NVIDIA GeForce RTX 3080",
  vramTotalGb: 10.0,
  vramUsedGb: 1.5,
  recommendedProfile: "rtx3080",
  tools: [],
};

const OLLAMA_STATUS: OllamaStatus = {
  installed: true,
  binaryPath: "C:\\Program Files\\Ollama\\ollama.exe",
  running: true,
  baseUrl: "http://127.0.0.1:11434",
  version: "0.6.8",
  installedModels: [
    { name: "qwen2.5-coder:7b", sizeBytes: 4_700_000_000, modifiedAt: "2026-12-20T10:00:00Z", digest: "sha256:a" },
    { name: "deepseek-r1:8b", sizeBytes: 4_900_000_000, modifiedAt: "2026-12-20T10:00:00Z", digest: "sha256:b" },
    { name: "qwen3:8b", sizeBytes: 5_100_000_000, modifiedAt: "2026-12-20T10:00:00Z", digest: "sha256:c" },
  ],
  loadedModels: [],
  error: null,
};

const BASE_SLOTS: FactoryModelSlots = {
  runtime: "ollama",
  baseUrl: "http://127.0.0.1:11434",
  codingModel: "qwen2.5-coder:7b",
  reviewerModel: "deepseek-r1:8b",
  approverModel: "qwen3:8b",
  embeddingModel: "qwen3-embedding:0.6b",
  allowSameModelOverride: false,
  swapPolicy: "sequentialSwap",
  numCtx: 16384,
};

describe("Ollama Loopback & 3-Slot Configurator (TC-28)", () => {
  it("TC-28: enforces loopback URLs, shows RTX 3080 Auto Stage Swap badge, and warns when Approver matches Coding", () => {
    const onChangeSlots = vi.fn();
    const onPullModel = vi.fn();

    const { rerender } = render(
      <ModelsRuntimeSection
        selectedProfile="rtx3080"
        highContext={false}
        hardware={RTX_HARDWARE}
        models={[]}
        ollamaStatus={OLLAMA_STATUS}
        slots={BASE_SLOTS}
        savedConfig={null}
        loading={false}
        onToggleHighContext={vi.fn()}
        onChangeSlots={onChangeSlots}
        onRefreshOllama={vi.fn()}
        onPullModel={onPullModel}
        onSaveConfig={vi.fn()}
      />,
    );

    expect(screen.getByTestId("vram-fit-indicator")).toHaveTextContent(
      "10 GB RTX 3080 — Auto Stage Swap (keep_alive: 0)",
    );
    expect(screen.queryByTestId("ollama-url-error")).toBeNull();
    expect(screen.queryByTestId("approver-distinct-warning")).toBeNull();
    expect(onPullModel).not.toHaveBeenCalled();

    const urlInput = screen.getByLabelText("Loopback Ollama Base URL");
    fireEvent.input(urlInput, { target: { value: "http://192.168.1.50:11434" } });
    expect(screen.getByTestId("ollama-url-error")).toBeInTheDocument();
    expect(screen.getByTestId("btn-save-config")).toBeDisabled();

    fireEvent.input(urlInput, { target: { value: "http://127.0.0.1:11434" } });
    expect(screen.queryByTestId("ollama-url-error")).toBeNull();
    expect(screen.getByTestId("btn-save-config")).toBeEnabled();

    rerender(
      <ModelsRuntimeSection
        selectedProfile="rtx3080"
        highContext={false}
        hardware={RTX_HARDWARE}
        models={[]}
        ollamaStatus={OLLAMA_STATUS}
        slots={{ ...BASE_SLOTS, approverModel: "qwen2.5-coder:7b" }}
        savedConfig={null}
        loading={false}
        onToggleHighContext={vi.fn()}
        onChangeSlots={onChangeSlots}
        onRefreshOllama={vi.fn()}
        onPullModel={onPullModel}
        onSaveConfig={vi.fn()}
      />,
    );

    expect(screen.getByTestId("approver-distinct-warning")).toHaveTextContent(
      "Distinct model from Builder recommended",
    );

    fireEvent.click(screen.getByTestId("model-pull-btn-coding"));
    expect(onPullModel).toHaveBeenCalledWith("coding", "qwen2.5-coder:7b");
  });
});
