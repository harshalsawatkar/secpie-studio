import { describe, expect, it } from "vitest";
import {
  buildReadinessChecklist,
  computeHardwareCapacity,
  evaluateModelCompatibility,
} from "../../src/hardwareProbe";
import type { HardwareReport, OllamaModelInfo, OllamaStatus } from "../../src/protocol";

const RTX_3080: HardwareReport = {
  cpuThreads: 20,
  totalRamGb: 32,
  availableRamGb: 24,
  gpuName: "NVIDIA GeForce RTX 3080",
  vramTotalGb: 10,
  vramUsedGb: 1.4,
  recommendedProfile: "rtx3080",
};

const CPU_LAPTOP: HardwareReport = {
  cpuThreads: 12,
  totalRamGb: 16,
  availableRamGb: 9,
  gpuName: null,
  vramTotalGb: 0,
  vramUsedGb: 0,
  recommendedProfile: "laptop-cpu",
};

const GPU_24GB: HardwareReport = {
  cpuThreads: 32,
  totalRamGb: 64,
  availableRamGb: 48,
  gpuName: "NVIDIA GeForce RTX 4090",
  vramTotalGb: 24,
  vramUsedGb: 1.5,
  recommendedProfile: "rtx3080",
};

function model(name: string): OllamaModelInfo {
  return { name, sizeBytes: 4_700_000_000, digest: "sha256:test", modifiedAt: "2026-12-25T12:00:00Z" };
}

function status(overrides: Partial<OllamaStatus>): OllamaStatus {
  return {
    installed: true,
    binaryPath: "ollama",
    running: true,
    baseUrl: "http://127.0.0.1:11434",
    version: "0.6.8",
    installedModels: [],
    loadedModels: [],
    error: null,
    ...overrides,
  };
}

describe("hardwareProbe capacity & compatibility", () => {
  it("computes RTX 3080 10 GB capacity", () => {
    const cap = computeHardwareCapacity(RTX_3080);
    expect(cap.hasDiscreteGpu).toBe(true);
    expect(cap.usableVramGb).toBe(8.5);
    expect(cap.recommendedCodingTag).toBe("qwen2.5-coder:7b");
    expect(cap.recommendedReasoningTag).toBe("deepseek-r1:8b");
  });

  it("computes 16 GB CPU laptop capacity", () => {
    const cap = computeHardwareCapacity(CPU_LAPTOP);
    expect(cap.hasDiscreteGpu).toBe(false);
    expect(cap.usableVramGb).toBe(0);
    expect(cap.usableRamGb).toBe(12);
    expect(cap.recommendedCodingTag).toBe("qwen2.5-coder:3b");
    expect(cap.recommendedReasoningTag).toBe("qwen3:1.7b");
  });

  it("computes 24 GB GPU workstation capacity", () => {
    const cap = computeHardwareCapacity(GPU_24GB);
    expect(cap.hasDiscreteGpu).toBe(true);
    expect(cap.usableVramGb).toBe(22.5);
    expect(cap.recommendedCodingTag).toBe("qwen2.5-coder:14b");
    expect(cap.recommendedReasoningTag).toBe("deepseek-r1:14b");
  });

  it("normalizes :latest tags in compatibility matrix", () => {
    const list = evaluateModelCompatibility(RTX_3080, [model("nomic-embed-text:latest")]);
    const embed = list.find((m) => m.tag === "nomic-embed-text");
    expect(embed?.installed).toBe(true);
    expect(embed?.fitLevel).toBe("fits_vram");
    expect(list.find((m) => m.tag === "qwen2.5-coder:32b")?.fitLevel).toBe("too_large");
  });

  it("sets download_ollama action when Ollama is not installed", () => {
    const items = buildReadinessChecklist({
      hardware: RTX_3080,
      ollamaStatus: status({ installed: false, running: false }),
      workspaceRoot: "",
    });
    const ollamaItem = items.find((i) => i.id === "ollama");
    expect(ollamaItem?.done).toBe(false);
    expect(ollamaItem?.actionKind).toBe("download_ollama");
    expect(ollamaItem?.actionLabel).toBe("Download Ollama");
  });

  it("sets run_installer action when installer is downloaded", () => {
    const items = buildReadinessChecklist({
      hardware: RTX_3080,
      ollamaStatus: status({ installed: false, running: false }),
      ollamaProbe: { installed: false, binaryPath: null, installerDownloaded: true, installerPath: "C:\\Downloads\\OllamaSetup.exe", running: false, statusLabel: "Installer Downloaded" },
      workspaceRoot: "/repo",
    });
    expect(items.find((i) => i.id === "ollama")?.actionKind).toBe("run_installer");
  });
});
