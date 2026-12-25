import type {
  HardwareCapacitySummary,
  HardwareReport,
  ModelCompatibilityItem,
  ModelFitLevel,
  OllamaModelCatalogEntry,
  OllamaModelInfo,
  OllamaStatus,
  ReadinessCheckItem,
} from "./types";

export const OLLAMA_MODEL_CATALOG: OllamaModelCatalogEntry[] = [
  { tag: "qwen3:1.7b", displayName: "Qwen 3 1.7B", role: "reasoning", weightGb: 1.4, minMemoryGb: 3.0, recommendedCtx: 8192, quantization: "Q4_K_M", notes: "Fast lightweight reasoning for CPU laptops and tight VRAM." },
  { tag: "qwen2.5-coder:3b", displayName: "Qwen 2.5 Coder 3B", role: "coding", weightGb: 1.9, minMemoryGb: 3.5, recommendedCtx: 8192, quantization: "Q4_K_M", notes: "Compact coding assistant for CPU / shared memory machines." },
  { tag: "qwen2.5-coder:7b", displayName: "Qwen 2.5 Coder 7B", role: "coding", weightGb: 4.7, minMemoryGb: 6.5, recommendedCtx: 16384, quantization: "Q4_K_M", notes: "Sweet-spot local coding model for 8-12 GB discrete GPUs." },
  { tag: "qwen3:8b", displayName: "Qwen 3 8B", role: "reasoning", weightGb: 5.2, minMemoryGb: 7.2, recommendedCtx: 16384, quantization: "Q4_K_M", notes: "Balanced reasoning and review model in 8 GB+ VRAM." },
  { tag: "deepseek-r1:8b", displayName: "DeepSeek R1 8B", role: "reasoning", weightGb: 4.9, minMemoryGb: 6.8, recommendedCtx: 16384, quantization: "Q4_K_M", notes: "Step-by-step security reviewer for 8-12 GB GPUs." },
  { tag: "qwen2.5-coder:14b", displayName: "Qwen 2.5 Coder 14B", role: "coding", weightGb: 9.0, minMemoryGb: 11.5, recommendedCtx: 16384, quantization: "Q4_K_M", notes: "High-accuracy local coding model for 16 GB+ VRAM." },
  { tag: "deepseek-r1:14b", displayName: "DeepSeek R1 14B", role: "reasoning", weightGb: 9.0, minMemoryGb: 11.5, recommendedCtx: 16384, quantization: "Q4_K_M", notes: "Deep analytical security reviewer for 16 GB+ VRAM." },
  { tag: "qwen2.5-coder:32b", displayName: "Qwen 2.5 Coder 32B", role: "coding", weightGb: 19.8, minMemoryGb: 22.0, recommendedCtx: 16384, quantization: "Q4_K_M", notes: "Flagship local coding model requiring 24 GB+ VRAM." },
  { tag: "nomic-embed-text", displayName: "Nomic Embed Text", role: "embedding", weightGb: 0.3, minMemoryGb: 1.0, recommendedCtx: 8192, quantization: "F16", notes: "Tiny local embedding model for code search and memory." },
];

const FIT_ORDER: Record<ModelFitLevel, number> = {
  recommended: 0,
  fits_vram: 1,
  partial_offload: 2,
  too_large: 3,
};

function normalizeTag(raw: string): string {
  const lower = raw.trim().toLowerCase();
  return lower.endsWith(":latest") ? lower.slice(0, -7) : lower;
}

export function computeHardwareCapacity(hardware: HardwareReport | null): HardwareCapacitySummary {
  const vramTotalGb = hardware?.vramTotalGb ?? 0;
  const totalRamGb = hardware?.totalRamGb ?? 0;
  const cpuThreads = hardware?.cpuThreads ?? 0;
  const hasDiscreteGpu = Boolean(hardware?.gpuName && vramTotalGb >= 4);
  const usableVramGb = vramTotalGb >= 4 ? Math.max(0, Number((vramTotalGb - 1.5).toFixed(1))) : 0;
  const usableRamGb = totalRamGb > 0 ? Math.max(2, Number((totalRamGb - 4).toFixed(1))) : 0;
  const gpuLabel = hasDiscreteGpu
    ? `${hardware?.gpuName ?? "Discrete GPU"} (${vramTotalGb.toFixed(0)} GB VRAM)`
    : `CPU Only (${cpuThreads > 0 ? `${cpuThreads} threads` : "Probing"} · ${totalRamGb.toFixed(0)} GB RAM)`;

  const base = { hasDiscreteGpu, gpuLabel, vramTotalGb, usableVramGb, totalRamGb, usableRamGb, cpuThreads };
  if (vramTotalGb >= 20) {
    return {
      ...base,
      tierLabel: "24 GB+ Workstation",
      maxModelLabel: "Up to 32B Q4 (16K ctx)",
      recommendedCodingTag: "qwen2.5-coder:14b",
      recommendedReasoningTag: "deepseek-r1:14b",
      swapNote: "Fits 14B models with headroom for 16K context or 32B Q4 with tight context.",
    };
  }
  if (vramTotalGb >= 12) {
    return {
      ...base,
      tierLabel: "16 GB GPU Workstation",
      maxModelLabel: "Up to 14B Q4 in VRAM (16K ctx)",
      recommendedCodingTag: "qwen2.5-coder:14b",
      recommendedReasoningTag: "deepseek-r1:14b",
      swapNote: "Auto Stage Swap (keep_alive: 0) keeps one 14B model resident in VRAM.",
    };
  }
  if (vramTotalGb >= 8) {
    return {
      ...base,
      tierLabel: `${Math.floor(vramTotalGb)} GB RTX GPU`,
      maxModelLabel: "Up to 9B Q4 in VRAM (16K ctx)",
      recommendedCodingTag: "qwen2.5-coder:7b",
      recommendedReasoningTag: "deepseek-r1:8b",
      swapNote: "Auto Stage Swap (keep_alive: 0) keeps one 7B–8B model in VRAM at a time.",
    };
  }
  const lowRam = totalRamGb > 0 && totalRamGb < 12;
  return {
    ...base,
    tierLabel: "CPU / Shared Memory",
    maxModelLabel: lowRam ? "Up to 1.7B Q4 on CPU (8K ctx)" : "Up to 4B Q4 on CPU (8K ctx)",
    recommendedCodingTag: lowRam ? "qwen3:1.7b" : "qwen2.5-coder:3b",
    recommendedReasoningTag: "qwen3:1.7b",
    swapNote: "CPU mode uses system RAM; keep one small model loaded for responsive replies.",
  };
}

function classifyFit(
  entry: OllamaModelCatalogEntry,
  cap: HardwareCapacitySummary,
): { fitLevel: ModelFitLevel; fitLabel: string; fitReason: string } {
  const est = entry.minMemoryGb;
  if (entry.tag === cap.recommendedCodingTag || entry.tag === cap.recommendedReasoningTag) {
    const budget = cap.hasDiscreteGpu ? `${cap.usableVramGb} GB usable VRAM` : `${cap.usableRamGb} GB usable RAM`;
    return { fitLevel: "recommended", fitLabel: "Recommended", fitReason: `Best ${entry.role} fit for ${budget}.` };
  }
  if (cap.hasDiscreteGpu && est <= cap.usableVramGb) {
    return { fitLevel: "fits_vram", fitLabel: "Fits VRAM", fitReason: `Needs ~${est.toFixed(1)} GB inside ${cap.usableVramGb} GB usable VRAM.` };
  }
  if (cap.hasDiscreteGpu) {
    const maxOffload = Math.min(cap.usableVramGb + cap.usableRamGb * 0.65, cap.usableVramGb * 2 + 2);
    return est <= maxOffload
      ? { fitLevel: "partial_offload", fitLabel: "Partial Offload", fitReason: `Exceeds ${cap.usableVramGb} GB VRAM; spills layers to system RAM.` }
      : { fitLevel: "too_large", fitLabel: "Too Large", fitReason: `Requires ~${est.toFixed(1)} GB; exceeds practical VRAM + RAM headroom.` };
  }
  return est <= cap.usableRamGb * 0.75
    ? { fitLevel: "partial_offload", fitLabel: "Partial Offload", fitReason: `Runs on CPU and RAM (~${est.toFixed(1)} GB of ${cap.usableRamGb} GB usable).` }
    : { fitLevel: "too_large", fitLabel: "Too Large", fitReason: `Requires ~${est.toFixed(1)} GB; exceeds safe CPU RAM headroom (${cap.usableRamGb} GB).` };
}

export function evaluateModelCompatibility(
  hardware: HardwareReport | null,
  installedModels: OllamaModelInfo[],
): ModelCompatibilityItem[] {
  const cap = computeHardwareCapacity(hardware);
  const installedSet = new Set(installedModels.map((m) => normalizeTag(m.name)));
  return OLLAMA_MODEL_CATALOG.map((entry) => ({
    ...entry,
    ...classifyFit(entry, cap),
    installed: installedSet.has(normalizeTag(entry.tag)),
    estimatedMemoryGb: entry.minMemoryGb,
  })).sort((a, b) => FIT_ORDER[a.fitLevel] - FIT_ORDER[b.fitLevel] || a.weightGb - b.weightGb);
}

export function buildReadinessChecklist(params: {
  hardware: HardwareReport | null;
  ollamaStatus: OllamaStatus | null;
  workspaceRoot: string;
}): ReadinessCheckItem[] {
  const cap = computeHardwareCapacity(params.hardware);
  const installed = (params.ollamaStatus?.installedModels ?? []).map((m) => normalizeTag(m.name));
  const hasRole = (role: "coding" | "reasoning", rec: string, extra: string[]) =>
    installed.some(
      (n) =>
        n === normalizeTag(rec) ||
        extra.some((k) => n.includes(k)) ||
        OLLAMA_MODEL_CATALOG.some((c) => c.role === role && normalizeTag(c.tag) === n),
    );
  const hasCoding = hasRole("coding", cap.recommendedCodingTag, ["coder"]);
  const hasReasoning = hasRole("reasoning", cap.recommendedReasoningTag, ["deepseek-r1", "qwen3"]);
  const running = Boolean(params.ollamaStatus?.running);
  const ollamaInstalled = Boolean(params.ollamaStatus?.installed);
  const hasWorkspace = params.workspaceRoot.trim().length > 0;
  const ver = params.ollamaStatus?.version ? ` (v${params.ollamaStatus.version})` : "";

  return [
    {
      id: "hardware",
      label: "Hardware detected",
      done: params.hardware !== null,
      detail: params.hardware ? `${cap.tierLabel} · ${cap.maxModelLabel}` : "Probing GPU VRAM, CPU threads, and RAM...",
      actionLabel: params.hardware ? undefined : "Refresh",
      actionKind: params.hardware ? undefined : "refresh",
    },
    {
      id: "ollama",
      label: "Ollama running locally",
      done: running,
      detail: running
        ? `Running on ${params.ollamaStatus?.baseUrl ?? "http://127.0.0.1:11434"}${ver}`
        : ollamaInstalled
          ? "Ollama is installed but stopped on 127.0.0.1:11434."
          : "Ollama is not installed. Run: winget install Ollama.Ollama",
      actionLabel: running ? undefined : ollamaInstalled ? "Start Ollama" : "Copy install command",
      actionKind: running ? undefined : ollamaInstalled ? "start_ollama" : "copy_ollama_install",
    },
    {
      id: "coding_model",
      label: "Coding model installed",
      done: hasCoding,
      detail: hasCoding ? "Ready for local code editing and generation." : `Recommended: ${cap.recommendedCodingTag}`,
      actionLabel: hasCoding ? undefined : `Install ${cap.recommendedCodingTag}`,
      actionKind: hasCoding ? undefined : "pull_coding",
    },
    {
      id: "reasoning_model",
      label: "Reasoning model installed",
      done: hasReasoning,
      detail: hasReasoning ? "Ready for local security review and planning." : `Recommended: ${cap.recommendedReasoningTag}`,
      actionLabel: hasReasoning ? undefined : `Install ${cap.recommendedReasoningTag}`,
      actionKind: hasReasoning ? undefined : "pull_reasoning",
    },
    {
      id: "workspace",
      label: "Workspace folder open",
      done: hasWorkspace,
      detail: hasWorkspace ? params.workspaceRoot : "Open a folder or the demo security sample.",
      actionLabel: hasWorkspace ? undefined : "Open Folder",
      actionKind: hasWorkspace ? undefined : "open_folder",
    },
  ];
}
