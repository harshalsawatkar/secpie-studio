import { describe, expect, it } from "vitest";
import {
  buildReadinessChecklist,
  computeHardwareCapacity,
  evaluateModelCompatibility,
} from "../../src/lib/modelCapacity";
import type { HardwareReport, OllamaModelInfo, OllamaStatus } from "../../src/lib/types";

const RTX_3080: HardwareReport = {
  cpuThreads: 20,
  totalRamGb: 32,
  availableRamGb: 24,
  gpuName: "NVIDIA GeForce RTX 3080",
  vramTotalGb: 10,
  vramUsedGb: 1.4,
  recommendedProfile: "rtx3080",
  tools: [],
};

const CPU_LAPTOP_16GB: HardwareReport = {
  cpuThreads: 12,
  totalRamGb: 16,
  availableRamGb: 10,
  gpuName: null,
  vramTotalGb: 0,
  vramUsedGb: 0,
  recommendedProfile: "laptop-cpu",
  tools: [],
};

const WORKSTATION_24GB: HardwareReport = {
  cpuThreads: 32,
  totalRamGb: 64,
  availableRamGb: 48,
  gpuName: "NVIDIA GeForce RTX 4090",
  vramTotalGb: 24,
  vramUsedGb: 1.2,
  recommendedProfile: "rtx3080",
  tools: [],
};

function makeModel(name: string): OllamaModelInfo {
  return {
    name,
    sizeBytes: 4_700_000_000,
    modifiedAt: "2026-12-25T10:00:00Z",
    digest: "sha256:test",
  };
}

function makeStatus(overrides: Partial<OllamaStatus>): OllamaStatus {
  return {
    installed: true,
    binaryPath: "C:\\Program Files\\Ollama\\ollama.exe",
    running: true,
    baseUrl: "http://127.0.0.1:11434",
    version: "0.6.8",
    installedModels: [],
    loadedModels: [],
    error: null,
    ...overrides,
  };
}

describe("computeHardwareCapacity", () => {
  it("computes RTX 3080 10 GB capacity and Auto Stage Swap guidance", () => {
    const cap = computeHardwareCapacity(RTX_3080);
    expect(cap.hasDiscreteGpu).toBe(true);
    expect(cap.usableVramGb).toBe(8.5);
    expect(cap.tierLabel).toBe("10 GB RTX GPU");
    expect(cap.recommendedCodingTag).toBe("qwen2.5-coder:7b");
    expect(cap.recommendedReasoningTag).toBe("deepseek-r1:8b");
    expect(cap.swapNote).toContain("keep_alive: 0");
  });

  it("computes 16 GB CPU laptop capacity with small recommended models", () => {
    const cap = computeHardwareCapacity(CPU_LAPTOP_16GB);
    expect(cap.hasDiscreteGpu).toBe(false);
    expect(cap.usableVramGb).toBe(0);
    expect(cap.usableRamGb).toBe(12);
    expect(cap.tierLabel).toBe("CPU / Shared Memory");
    expect(cap.recommendedCodingTag).toBe("qwen2.5-coder:3b");
    expect(cap.recommendedReasoningTag).toBe("qwen3:1.7b");
  });

  it("computes 24 GB GPU workstation capacity recommending 14B models", () => {
    const cap = computeHardwareCapacity(WORKSTATION_24GB);
    expect(cap.hasDiscreteGpu).toBe(true);
    expect(cap.usableVramGb).toBe(22.5);
    expect(cap.tierLabel).toBe("24 GB+ Workstation");
    expect(cap.maxModelLabel).toContain("32B");
    expect(cap.recommendedCodingTag).toBe("qwen2.5-coder:14b");
    expect(cap.recommendedReasoningTag).toBe("deepseek-r1:14b");
  });

  it("handles null hardware gracefully while probing", () => {
    const cap = computeHardwareCapacity(null);
    expect(cap.hasDiscreteGpu).toBe(false);
    expect(cap.tierLabel).toBe("CPU / Shared Memory");
  });
});

describe("evaluateModelCompatibility", () => {
  it("classifies models and normalizes :latest tags on RTX 3080", () => {
    const list = evaluateModelCompatibility(RTX_3080, [makeModel("nomic-embed-text:latest")]);
    const coder7b = list.find((m) => m.tag === "qwen2.5-coder:7b");
    const coder32b = list.find((m) => m.tag === "qwen2.5-coder:32b");
    const embed = list.find((m) => m.tag === "nomic-embed-text");
    expect(coder7b?.fitLevel).toBe("recommended");
    expect(coder32b?.fitLevel).toBe("too_large");
    expect(embed?.installed).toBe(true);
    expect(embed?.fitLevel).toBe("fits_vram");
  });

  it("marks 32B model as fitting on 24 GB workstation and too large on CPU laptop", () => {
    const wsList = evaluateModelCompatibility(WORKSTATION_24GB, []);
    const cpuList = evaluateModelCompatibility(CPU_LAPTOP_16GB, []);
    expect(wsList.find((m) => m.tag === "qwen2.5-coder:32b")?.fitLevel).toBe("fits_vram");
    expect(cpuList.find((m) => m.tag === "qwen2.5-coder:32b")?.fitLevel).toBe("too_large");
    expect(cpuList.find((m) => m.tag === "qwen2.5-coder:3b")?.fitLevel).toBe("recommended");
  });
});

describe("buildReadinessChecklist", () => {
  it("flags stopped Ollama and missing models with actionable steps", () => {
    const items = buildReadinessChecklist({
      hardware: RTX_3080,
      ollamaStatus: makeStatus({ running: false, installedModels: [] }),
      workspaceRoot: "",
    });
    expect(items).toHaveLength(5);
    expect(items.find((i) => i.id === "hardware")?.done).toBe(true);
    expect(items.find((i) => i.id === "ollama")?.actionKind).toBe("start_ollama");
    expect(items.find((i) => i.id === "coding_model")?.done).toBe(false);
    expect(items.find((i) => i.id === "reasoning_model")?.done).toBe(false);
    expect(items.find((i) => i.id === "workspace")?.done).toBe(false);
  });

  it("sets download_ollama action when Ollama is not installed", () => {
    const items = buildReadinessChecklist({
      hardware: RTX_3080,
      ollamaStatus: makeStatus({ installed: false, running: false, installedModels: [] }),
      workspaceRoot: "",
    });
    const ollamaItem = items.find((i) => i.id === "ollama");
    expect(ollamaItem?.done).toBe(false);
    expect(ollamaItem?.actionKind).toBe("download_ollama");
    expect(ollamaItem?.actionLabel).toBe("Download Ollama");
  });

  it("marks all 5 checks done when Ollama, models, and workspace are ready", () => {
    const items = buildReadinessChecklist({
      hardware: WORKSTATION_24GB,
      ollamaStatus: makeStatus({
        installedModels: [makeModel("qwen2.5-coder:14b"), makeModel("deepseek-r1:14b")],
      }),
      workspaceRoot: "h:\\SGH\\SecPie",
    });
    expect(items.every((item) => item.done)).toBe(true);
  });
});
