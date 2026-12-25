import { PREVIEW_HARDWARE, PREVIEW_SCAN_REPORT } from "./previewData";
import { PREVIEW_FILES, PREVIEW_OLLAMA_STATUS } from "./previewWorkspace";
import { getToolGuidance } from "./toolsCatalog";
import type { ToolDownloadAction, ToolInstallProbe } from "./toolsCatalog";
import type {
  Finding,
  HardwareReport,
  OllamaChatResponse,
  OllamaModelInfo,
  OllamaStatus,
  PullOllamaResult,
  TimedScanReport,
  WorkspaceFileContent,
  WriteFileResult,
} from "./types";

export type PreviewHardwarePreset = "rtx3080" | "laptop-cpu" | "workstation24";
export type PreviewOllamaPreset = "ready" | "no_models" | "stopped" | "not_installed";
export interface PreviewScenarioPreset {
  hardware: PreviewHardwarePreset;
  ollama: PreviewOllamaPreset;
}

const READY_MODELS: OllamaModelInfo[] = [
  { name: "qwen2.5-coder:7b", sizeBytes: 4_700_000_000, modifiedAt: "2026-12-20T10:00:00Z", digest: "sha256:aaa111" },
  { name: "deepseek-r1:8b", sizeBytes: 4_900_000_000, modifiedAt: "2026-12-20T10:05:00Z", digest: "sha256:bbb222" },
  { name: "qwen3:8b", sizeBytes: 5_100_000_000, modifiedAt: "2026-12-20T10:10:00Z", digest: "sha256:ccc333" },
  { name: "qwen3-embedding:0.6b", sizeBytes: 640_000_000, modifiedAt: "2026-12-20T10:12:00Z", digest: "sha256:ddd444" },
];

const SIM_RULES: Array<{
  test: (line: string) => boolean;
  ruleId: string;
  pack: string;
  severity: Finding["severity"];
  message: string;
  controls: string[];
}> = [
  {
    test: (l) => l.includes(".unwrap("),
    ruleId: "SECPIE-BP-001",
    pack: "best-practices",
    severity: "medium",
    message: "Production Rust code uses .unwrap(); propagate errors with ? or context.",
    controls: ["BP-RUST-ERR"],
  },
  {
    test: (l) => l.includes('format!("SELECT') || /SELECT\b[^;]*\+/.test(l),
    ruleId: "SECPIE-OWASP-001",
    pack: "owasp-core",
    severity: "critical",
    message: "Potential string-formatted or concatenated SQL query; use parameterized bindings.",
    controls: ["OWASP-A03", "PCI-DSS-6.2.4"],
  },
  {
    test: (l) => l.includes("eval("),
    ruleId: "SECPIE-OWASP-002",
    pack: "owasp-core",
    severity: "high",
    message: "Dynamic code execution via eval() is forbidden; use a safe parser.",
    controls: ["OWASP-A03"],
  },
  {
    test: (l) => /:\s*any\b/.test(l),
    ruleId: "SECPIE-BP-002",
    pack: "best-practices",
    severity: "medium",
    message: "TypeScript `any` weakens static type safety; prefer `unknown` with type guards.",
    controls: ["BP-TS-STRICT"],
  },
];

let scenario: PreviewScenarioPreset = { hardware: "rtx3080", ollama: "ready" };
let installedModels: OllamaModelInfo[] = READY_MODELS.map((m) => ({ ...m }));
let downloadedInstallers: Record<string, string> = {};
const installedOptionalTools = new Set<string>();
const pendingDownloadTimers: Record<string, ReturnType<typeof setTimeout>> = {};
const previewFiles: Record<string, WorkspaceFileContent> = Object.fromEntries(
  Object.entries(PREVIEW_FILES).map(([path, file]) => [path, { ...file }]),
);

const normTag = (tag: string) => tag.trim().toLowerCase().replace(/:latest$/, "");

function clearPendingDownloadTimers(): void {
  for (const key of Object.keys(pendingDownloadTimers)) {
    clearTimeout(pendingDownloadTimers[key]);
    delete pendingDownloadTimers[key];
  }
}

export function getPreviewScenario(): PreviewScenarioPreset {
  return { ...scenario };
}

export function setPreviewScenario(preset: PreviewScenarioPreset): PreviewScenarioPreset {
  scenario = { ...preset };
  installedModels = preset.ollama === "ready" ? READY_MODELS.map((m) => ({ ...m })) : [];
  if (preset.ollama === "not_installed") {
    clearPendingDownloadTimers();
    downloadedInstallers = {};
  }
  return getPreviewScenario();
}

export function getSimulatedHardware(): HardwareReport {
  const tools = PREVIEW_HARDWARE.tools.map((t) => {
    if (t.name === "ollama") {
      const installed = scenario.ollama !== "not_installed";
      return { ...t, installed, detail: installed ? t.detail : "Not installed in preview scenario" };
    }
    if (installedOptionalTools.has(t.name)) {
      return { ...t, installed: true, detail: `Installed (${t.name}.exe simulated)` };
    }
    return { ...t };
  });
  if (scenario.hardware === "laptop-cpu") {
    return {
      cpuThreads: 12, totalRamGb: 16, availableRamGb: 8.8, gpuName: null,
      vramTotalGb: 0, vramUsedGb: 0, recommendedProfile: "laptop-cpu", tools,
    };
  }
  if (scenario.hardware === "workstation24") {
    return {
      cpuThreads: 24, totalRamGb: 32, availableRamGb: 22.4, gpuName: "NVIDIA GeForce RTX 4090",
      vramTotalGb: 24, vramUsedGb: 2.1, recommendedProfile: "rtx3080", tools,
    };
  }
  return {
    cpuThreads: 20, totalRamGb: 16, availableRamGb: 9.2, gpuName: "NVIDIA GeForce RTX 3080",
    vramTotalGb: 10, vramUsedGb: 1.4, recommendedProfile: "rtx3080", tools,
  };
}

export function getSimulatedOllamaStatus(baseUrl?: string): OllamaStatus {
  const installed = scenario.ollama !== "not_installed";
  const running = scenario.ollama === "ready" || scenario.ollama === "no_models";
  const models = running ? installedModels.map((m) => ({ ...m })) : [];
  const loadedModels = running && models.length > 0
    ? [{
        name: models[0].name,
        sizeBytes: 5_600_000_000,
        sizeVramBytes: scenario.hardware === "laptop-cpu" ? 0 : 5_600_000_000,
        expiresAt: "2026-12-26T18:10:00Z",
      }]
    : [];
  const error = !installed
    ? "Ollama is not installed."
    : !running
      ? "Ollama daemon is stopped."
      : null;
  return {
    installed,
    binaryPath: installed ? PREVIEW_OLLAMA_STATUS.binaryPath : null,
    running,
    baseUrl: baseUrl || PREVIEW_OLLAMA_STATUS.baseUrl,
    version: running ? PREVIEW_OLLAMA_STATUS.version : null,
    installedModels: models,
    loadedModels,
    error,
  };
}

export function simulateStartOllama(baseUrl?: string): OllamaStatus {
  if (scenario.ollama === "not_installed") {
    throw new Error("Ollama is not installed in this preview scenario.");
  }
  scenario = { ...scenario, ollama: installedModels.length > 0 ? "ready" : "no_models" };
  return getSimulatedOllamaStatus(baseUrl);
}

export async function simulatePullModel(modelTag: string): Promise<PullOllamaResult> {
  await new Promise((resolve) => setTimeout(resolve, 400));
  const norm = normTag(modelTag);
  if (!installedModels.some((m) => normTag(m.name) === norm)) {
    installedModels = [
      ...installedModels,
      { name: modelTag, sizeBytes: 4_700_000_000, modifiedAt: new Date().toISOString(), digest: "sha256:sim" },
    ];
  }
  if (scenario.ollama === "no_models") scenario = { ...scenario, ollama: "ready" };
  return { ok: true, modelTag, status: "success" };
}

export function readSimulatedFile(relPath: string): WorkspaceFileContent {
  const hit = previewFiles[relPath];
  if (!hit) throw new Error(`Preview file not found: ${relPath}`);
  return { ...hit };
}

export function writeSimulatedFile(relPath: string, content: string): WriteFileResult {
  const sha256 = `preview-${content.length}`;
  previewFiles[relPath] = {
    relPath, content, sha256,
    language: previewFiles[relPath]?.language ?? "text",
    sizeBytes: content.length,
  };
  return {
    sha256,
    bytesWritten: content.length,
    scanReport: { ...PREVIEW_SCAN_REPORT, scanned_files: 1, findings: simulateScanContent(relPath, content) },
    scanDurationMs: 34,
  };
}

export function simulateRunSmokeScan(workspaceRoot?: string): TimedScanReport {
  const findings = Object.values(previewFiles).flatMap((f) => simulateScanContent(f.relPath, f.content));
  return {
    report: {
      ...PREVIEW_SCAN_REPORT,
      repo_id: workspaceRoot || PREVIEW_SCAN_REPORT.repo_id,
      scanned_files: Object.keys(previewFiles).length,
      findings,
    },
    durationMs: 34,
  };
}

export function simulateScanContent(relPath: string, content: string): Finding[] {
  const findings: Finding[] = [];
  content.split(/\r?\n/).forEach((line, idx) => {
    for (const rule of SIM_RULES) {
      if (rule.test(line)) {
        findings.push({
          finding_id: `sim-${relPath}-${idx + 1}-${rule.ruleId}`,
          rule_id: rule.ruleId,
          rule_pack: rule.pack,
          source_engine: "secpie-preview-sim",
          file_path: relPath,
          line_start: idx + 1,
          severity: rule.severity,
          message: rule.message,
          excerpt: line.trim(),
          compliance_controls: rule.controls,
        });
      }
    }
  });
  return findings;
}

export function simulateOllamaChat(
  model: string,
  messages: { role: string; content: string }[],
): OllamaChatResponse {
  const sysMsg = messages.find((m) => m.role === "system")?.content ?? "";
  const activeFile = sysMsg.match(/Active file \(([^)]+)\)/)?.[1] ?? null;
  const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content.trim() ?? "";
  const promptPreview = lastUser.length > 90 ? `${lastUser.slice(0, 87)}...` : lastUser;
  const tokensPerSec = scenario.hardware === "workstation24" ? 84.2 : scenario.hardware === "rtx3080" ? 42.5 : 14.8;
  const snippet = activeFile?.endsWith(".rs")
    ? "```rust\npub fn parse_amount(raw: &str) -> Result<u64, String> {\n    raw.parse::<u64>().map_err(|e| format!(\"invalid amount: {e}\"))\n}\n```"
    : "```ts\nexport function validateNonEmpty(value: string, field: string): string {\n  const trimmed = value.trim();\n  if (!trimmed) throw new Error(`${field} must not be empty`);\n  return trimmed;\n}\n```";
  return {
    model,
    content: [
      `Simulated reply${activeFile ? ` for \`${activeFile}\`` : ""} addressing "${promptPreview || "your request"}" (cloud preview, zero egress):`,
      "",
      snippet,
      "",
      "Use Copy or Insert into Editor to test live preview editing and rescanning.",
    ].join("\n"),
    metrics: { ttftMs: 128, tokensPerSec, promptTokens: 48, completionTokens: 76, loadDurationMs: 180 },
  };
}

const SIM_INSTALLER_NAMES: Record<string, string> = {
  ollama: "OllamaSetup.exe",
  zed: "Zed-Setup.exe",
  cargo: "rustup-init.exe",
  "llama-server": "llama-bin-win-x64.zip",
  opengrep: "opengrep-windows-x64.zip",
  gitleaks: "gitleaks-windows-x64.zip",
  "osv-scanner": "osv-scanner-windows-amd64.exe",
};

export function simulateOpenToolDownload(toolName: string): ToolDownloadAction {
  const guidance = getToolGuidance(toolName);
  let opened = false;
  if (typeof window !== "undefined" && typeof window.open === "function") {
    try {
      window.open(guidance.downloadUrl, "_blank", "noopener,noreferrer");
      opened = true;
    } catch {
      opened = false;
    }
  }
  if (pendingDownloadTimers[toolName]) {
    clearTimeout(pendingDownloadTimers[toolName]);
  }
  const fileName = SIM_INSTALLER_NAMES[toolName] ?? `${toolName}-installer.exe`;
  pendingDownloadTimers[toolName] = setTimeout(() => {
    downloadedInstallers[toolName] = `C:\\Users\\Demo\\Downloads\\${fileName}`;
    delete pendingDownloadTimers[toolName];
  }, 1200);
  return {
    toolName,
    url: guidance.downloadUrl,
    opened,
    message: opened
      ? `Opened ${guidance.downloadLabel}. Watching Downloads for ${fileName}...`
      : `Download link ready: ${guidance.downloadUrl}`,
  };
}

export function simulateCheckToolInstallStatus(toolName: string): ToolInstallProbe {
  const installerPath = downloadedInstallers[toolName] ?? null;
  if (toolName === "ollama") {
    const installed = scenario.ollama !== "not_installed";
    const running = scenario.ollama === "ready" || scenario.ollama === "no_models";
    const statusLabel = running
      ? "Installed & Running"
      : installed
        ? "Installed (Stopped)"
        : installerPath
          ? "Installer Downloaded"
          : "Not Downloaded";
    return {
      toolName,
      installed,
      binaryPath: installed ? PREVIEW_OLLAMA_STATUS.binaryPath : null,
      installerDownloaded: Boolean(installerPath),
      installerPath,
      running,
      statusLabel,
    };
  }
  const baseTool = PREVIEW_HARDWARE.tools.find((t) => t.name === toolName);
  const installed = Boolean(baseTool?.installed) || installedOptionalTools.has(toolName);
  return {
    toolName,
    installed,
    binaryPath: installed ? `C:\\Program Files\\${toolName}\\${toolName}.exe` : null,
    installerDownloaded: Boolean(installerPath),
    installerPath,
    running: false,
    statusLabel: installed ? "Installed" : installerPath ? "Installer Downloaded" : "Not Downloaded",
  };
}

export function simulateLaunchDownloadedInstaller(toolName: string): string {
  if (toolName === "ollama") {
    scenario = { ...scenario, ollama: installedModels.length > 0 ? "ready" : "no_models" };
    delete downloadedInstallers.ollama;
    return "Launched OllamaSetup.exe (simulated install complete).";
  }
  installedOptionalTools.add(toolName);
  delete downloadedInstallers[toolName];
  return `Launched ${SIM_INSTALLER_NAMES[toolName] ?? toolName} (simulated install complete).`;
}
