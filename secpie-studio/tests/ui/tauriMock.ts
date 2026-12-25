import { expect, type Page } from "@playwright/test";
import {
  createMockFiles,
  MOCK_AUDIT,
  MOCK_FINDINGS,
  MOCK_MEMORY,
  MOCK_MODELS,
  type MockFileEntry,
} from "./tauriMockFixtures";

export interface MockCallRecord {
  cmd: string;
  args: Record<string, unknown>;
}

export interface MockScenarioOptions {
  setupCompleted?: boolean;
  lastWorkspaceRoot?: string | null;
  openTabs?: string[];
  activeTab?: string | null;
  profile?: "rtx3080" | "laptop-cpu";
  gpuName?: string | null;
  vramTotalGb?: number;
  vramUsedGb?: number;
  totalRamGb?: number;
  cpuThreads?: number;
  evalStatus?: "ok" | "eval_fixtures_missing" | "secpie_exe_not_built";
  zedLaunchOk?: boolean;
  antigravityInstalled?: boolean;
  antigravityTestOk?: boolean;
  ollamaInstalled?: boolean;
  ollamaRunning?: boolean;
  installedOllamaModels?: {
    name: string;
    sizeBytes: number;
    modifiedAt: string;
    digest: string;
  }[];
  missingTools?: string[];
}

export function assertZeroExternalEgress(page: Page): () => void {
  const violations: string[] = [];

  page.on("request", (req) => {
    const rawUrl = req.url();
    if (rawUrl.startsWith("data:") || rawUrl.startsWith("about:")) {
      return;
    }
    try {
      const parsed = new URL(rawUrl);
      const host = parsed.hostname.toLowerCase();
      if (host !== "127.0.0.1" && host !== "localhost") {
        violations.push(`${req.method()} ${rawUrl}`);
      }
    } catch {
      violations.push(`invalid-url:${rawUrl}`);
    }
  });

  return () => {
    expect(violations, `External network egress detected: ${violations.join(", ")}`).toEqual([]);
  };
}

export async function getRecordedIpcCalls(page: Page): Promise<MockCallRecord[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __SECPIE_TEST_CALLS__?: MockCallRecord[] };
    return w.__SECPIE_TEST_CALLS__ ?? [];
  });
}

export async function installTauriMock(page: Page, opts: MockScenarioOptions = {}): Promise<void> {
  const files = createMockFiles();
  const payload = {
    options: opts,
    files,
    findings: MOCK_FINDINGS,
    models: MOCK_MODELS,
    memory: MOCK_MEMORY,
    audit: MOCK_AUDIT,
  };

  await page.addInitScript((init) => {
    const options = init.options;
    const filesMap: Record<string, MockFileEntry> = init.files;
    const findings = init.findings;
    const calls: MockCallRecord[] = [];
    const profile = options.profile ?? "rtx3080";
    const isCpu = profile === "laptop-cpu";
    const gpuName =
      options.gpuName !== undefined
        ? options.gpuName
        : isCpu
          ? null
          : "NVIDIA GeForce RTX 3080";
    const vramTotalGb = options.vramTotalGb ?? (isCpu ? 0 : 10.0);
    const vramUsedGb = options.vramUsedGb ?? (isCpu ? 0 : 1.4);
    const totalRamGb = options.totalRamGb ?? 16.0;
    const cpuThreads = options.cpuThreads ?? 20;
    const missingSet = new Set(
      options.missingTools ?? ["opengrep", "gitleaks", "osv-scanner", "llama-server", "zed"],
    );

    let studioState = {
      setupCompleted: options.setupCompleted ?? false,
      lastWorkspaceRoot: options.lastWorkspaceRoot ?? null,
      recentWorkspaces: ["h:\\SGH\\SecPie", "h:\\SGH\\SecPie\\demo-workspace"],
      openTabs: options.openTabs ?? [],
      activeTab: options.activeTab ?? null,
      sidebarOpen: true,
      inspectorTab: "findings",
      bottomDrawerOpen: false,
      profileSource: "auto" as "auto" | "manual",
      selectedProfile: null as "rtx3080" | "laptop-cpu" | null,
      highContext: false,
      modelSlots: {
        runtime: "ollama",
        baseUrl: "http://127.0.0.1:11434",
        codingModel: "qwen2.5-coder:7b",
        reviewerModel: "deepseek-r1:8b",
        approverModel: "qwen3:8b",
        embeddingModel: "qwen3-embedding:0.6b",
        allowSameModelOverride: false,
        swapPolicy: isCpu ? "cpuOnly" : "sequentialSwap",
        numCtx: isCpu ? 8192 : 16384,
      },
    };

    let pluginInstalled = options.antigravityInstalled ?? false;
    let ollamaInstalled = options.ollamaInstalled ?? true;
    let ollamaInstallerDownloaded = false;
    let ollamaRunning = ollamaInstalled && (options.ollamaRunning ?? true);
    const installedOllamaModels = options.installedOllamaModels
      ? options.installedOllamaModels.map((m) => ({ ...m }))
      : [
          { name: "qwen2.5-coder:7b", sizeBytes: 4_700_000_000, modifiedAt: "2026-12-20T10:00:00Z", digest: "sha256:aaa" },
          { name: "deepseek-r1:8b", sizeBytes: 4_900_000_000, modifiedAt: "2026-12-20T10:00:00Z", digest: "sha256:bbb" },
          { name: "qwen3:8b", sizeBytes: 5_100_000_000, modifiedAt: "2026-12-20T10:00:00Z", digest: "sha256:ccc" },
        ];
    const buildOllamaStatus = (baseUrl: string) => ({
      installed: ollamaInstalled, binaryPath: ollamaInstalled ? "C:\\Program Files\\Ollama\\ollama.exe" : null,
      running: ollamaRunning, baseUrl, version: ollamaRunning ? "0.6.8" : null,
      installedModels: ollamaRunning ? installedOllamaModels : [],
      loadedModels: ollamaRunning && installedOllamaModels.length > 0
        ? [{ name: installedOllamaModels[0].name, sizeBytes: 5_600_000_000, sizeVramBytes: 5_600_000_000, expiresAt: "2026-12-21T18:10:00Z" }]
        : [],
      error: !ollamaInstalled ? "Ollama is not installed" : ollamaRunning ? null : "Connection refused (127.0.0.1:11434)",
    });
    const windowsList = [
      {
        windowLabel: "main",
        workspaceRoot: studioState.lastWorkspaceRoot ?? "h:\\SGH\\SecPie\\demo-workspace",
        repoId: "demo-workspace",
        gitRoot: "h:\\SGH\\SecPie\\demo-workspace",
        currentBranch: "main",
        openedAt: "2026-12-21T18:00:00Z",
      },
    ];

    const w = window as unknown as {
      __SECPIE_TEST_CALLS__: MockCallRecord[];
      __TAURI_INTERNALS__: {
        invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
        transformCallback: () => number;
        unregisterCallback: () => void;
      };
    };

    w.__SECPIE_TEST_CALLS__ = calls;
    w.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      unregisterCallback: () => {},
      invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
        calls.push({ cmd, args });

        switch (cmd) {
          case "get_app_meta":
            return {
              version: "0.3.0",
              airgapMode: true,
              airgapUrlsValid: true,
              zeroEgressVerified: true,
              defaultProfile: profile,
              runtimeMode: "tauri",
              workspaceRoot: studioState.lastWorkspaceRoot ?? undefined,
              envConfigured: studioState.setupCompleted,
              secpieExeReady: true,
            };
          case "detect_hardware":
            return {
              cpuThreads,
              totalRamGb,
              availableRamGb: Math.max(4, totalRamGb - 4.2),
              gpuName,
              vramTotalGb,
              vramUsedGb,
              recommendedProfile: profile,
              secpieExeReady: true,
              tools: ["zed", "llama-server", "ollama", "opengrep", "gitleaks", "osv-scanner"].map(
                (name) => ({
                  name,
                  installed: name === "ollama" ? true : !missingSet.has(name),
                  detail: name === "ollama" ? "C:\\Program Files\\Ollama\\ollama.exe" : "optional",
                }),
              ),
            };
          case "get_studio_state":
            return studioState;
          case "save_studio_state": {
            const next = (args.prefs ?? args.state) as typeof studioState | undefined;
            if (next) {
              studioState = {
                ...studioState,
                ...next,
                selectedProfile: next.selectedProfile ?? null,
              };
            }
            return studioState;
          }
          case "save_wizard_config": {
            const nextProfile = (args.profile as "rtx3080" | "laptop-cpu") ?? profile;
            const highContext = Boolean(args.highContext);
            const wsRoot = String(args.workspaceRoot ?? "h:\\SGH\\SecPie\\demo-workspace");
            studioState = {
              ...studioState,
              setupCompleted: true,
              selectedProfile: nextProfile,
              highContext,
              lastWorkspaceRoot: wsRoot,
            };
            return {
              profile: nextProfile,
              workspaceRoot: wsRoot,
              highContext,
              envFilePath: "secpie-core/.env.local",
              apiKeyReady: true,
            };
          }
          case "verify_models":
            return init.models;
          case "open_demo_workspace":
          case "pick_workspace_folder":
            studioState = { ...studioState, lastWorkspaceRoot: "h:\\SGH\\SecPie\\demo-workspace" };
            return "h:\\SGH\\SecPie\\demo-workspace";
          case "list_workspace_tree":
            return {
              root: String(args.workspaceRoot ?? "h:\\SGH\\SecPie\\demo-workspace"),
              truncated: false,
              entries: [
                { relPath: "src", name: "src", isDir: true, sizeBytes: 0, language: "dir" },
                ...Object.values(filesMap).map((f) => ({
                  relPath: f.relPath,
                  name: f.relPath.split("/").pop() ?? f.relPath,
                  isDir: false,
                  sizeBytes: f.sizeBytes,
                  language: f.language,
                })),
              ],
            };
          case "read_workspace_file": {
            const relPath = String(args.relPath ?? "");
            if (!filesMap[relPath]) throw new Error(`Missing mock file: ${relPath}`);
            return filesMap[relPath];
          }
          case "write_workspace_file": {
            const relPath = String(args.relPath ?? "");
            const content = String(args.content ?? "");
            filesMap[relPath] = {
              relPath,
              content,
              sha256: `sha-${content.length}`,
              language: filesMap[relPath]?.language ?? "typescript",
              sizeBytes: content.length,
            };
            return {
              sha256: `sha-${content.length}`,
              bytesWritten: content.length,
              scanDurationMs: 38,
              scanReport: {
                repo_id: "demo-workspace",
                scanned_files: 1,
                packs: ["owasp-core", "supply-chain-rules", "best-practices"],
                engine_status: { "secpie-scanner": "ok" },
                findings,
                durationMs: 38,
              },
            };
          }
          case "scan_single_file":
            return {
              durationMs: 38,
              report: {
                repo_id: "demo-workspace",
                scanned_files: 1,
                packs: ["owasp-core", "supply-chain-rules", "best-practices"],
                engine_status: { "secpie-scanner": "ok" },
                findings,
                durationMs: 38,
              },
            };
          case "run_smoke_scan":
            return {
              report: {
                repo_id: String(args.workspaceRoot ?? "demo-workspace"),
                scanned_files: Object.keys(filesMap).length,
                packs: ["owasp-core", "supply-chain-rules", "best-practices"],
                engine_status: { "secpie-scanner": "ok" },
                findings,
              },
              durationMs: 38,
            };
          case "list_findings":
            return findings;
          case "run_eval_scorecard":
            return options.evalStatus === "eval_fixtures_missing"
              ? {
                  available: false,
                  status: "eval_fixtures_missing",
                  maxIterations: null,
                  message: "Golden eval fixtures (evals/golden) are only included in source clones.",
                  data: null,
                }
              : {
                  available: true,
                  status: "ok",
                  maxIterations: 3,
                  message: "ok",
                  data: {
                    overallScore: 0.94,
                    passed: true,
                    timestamp: "2026-12-21T18:00:00Z",
                    embeddingMode: "CPU Qwen3-Embedding-0.6B",
                    scannerLatencyMs: 38,
                    regressions: [],
                    pillars: [],
                  },
                };
          case "list_memory":
            return init.memory;
          case "list_audit_and_provenance":
            return init.audit;
          case "wire_zed_config":
            return { wired: true, backupPath: "%APPDATA%\\Zed\\settings.json.bak-20261221", settingsPath: "%APPDATA%\\Zed\\settings.json", antigravityPluginReady: true };
          case "launch_zed":
            return options.zedLaunchOk
              ? { launched: true, message: "Stock Zed launched.", executable: "zed.exe" }
              : { launched: false, message: "Zed executable ('zed') was not found in PATH." };
          case "get_antigravity_plugin_status":
            return {
              installed: pluginInstalled, wired: pluginInstalled,
              pluginDir: "C:\\Users\\dev\\.gemini\\config\\plugins\\secpie", pluginVersion: "0.3.0",
              configuredCommand: pluginInstalled ? "C:\\Users\\dev\\AppData\\Local\\SecPie Studio\\resources\\secpie-core\\secpie.exe" : null,
              commandExists: pluginInstalled, staleCommand: false, disabledInConfig: false, bundledAvailable: true,
              resolvedExePath: "C:\\Users\\dev\\AppData\\Local\\SecPie Studio\\resources\\secpie-core\\secpie.exe",
              statusMessage: pluginInstalled ? "Installed & Wired" : "Not installed yet",
            };
          case "install_antigravity_plugin":
            pluginInstalled = true;
            return {
              installed: true, pluginDir: "C:\\Users\\dev\\.gemini\\config\\plugins\\secpie",
              mcpConfigPath: "C:\\Users\\dev\\.gemini\\config\\plugins\\secpie\\mcp_config.json",
              commandPath: "C:\\Users\\dev\\AppData\\Local\\SecPie Studio\\resources\\secpie-core\\secpie.exe",
              message: "Installed & Wired",
            };
          case "test_antigravity_plugin":
            return options.antigravityTestOk === false
              ? { ok: false, serverName: null, serverVersion: null, toolCount: 0, tools: [], latencyMs: 12, error: "secpie.exe missing; click Repair Plugin" }
              : { ok: true, serverName: "secpie-mcp", serverVersion: "0.3.0", toolCount: 2, tools: ["secpie_scan_path", "secpie_check_package"], latencyMs: 19, error: null };
          case "get_ollama_status":
            return buildOllamaStatus(String(args.baseUrl ?? "http://127.0.0.1:11434"));
          case "start_ollama_daemon":
            if (!ollamaInstalled) throw new Error("Ollama is not installed.");
            ollamaRunning = true;
            return buildOllamaStatus(String(args.baseUrl ?? "http://127.0.0.1:11434"));
          case "open_tool_download": {
            const toolName = String(args.toolName ?? "");
            if (toolName === "ollama") ollamaInstallerDownloaded = true;
            return { toolName, url: `https://example.local/${toolName}`, opened: true, message: `Opened download for ${toolName}` };
          }
          case "check_tool_install_status": {
            const toolName = String(args.toolName ?? "");
            if (toolName === "ollama") {
              return {
                toolName, installed: ollamaInstalled,
                binaryPath: ollamaInstalled ? "C:\\Program Files\\Ollama\\ollama.exe" : null,
                installerDownloaded: ollamaInstallerDownloaded,
                installerPath: ollamaInstallerDownloaded ? "C:\\Users\\dev\\Downloads\\OllamaSetup.exe" : null,
                running: ollamaRunning,
                statusLabel: ollamaInstalled ? (ollamaRunning ? "Installed & Running" : "Installed (Stopped)") : ollamaInstallerDownloaded ? "Installer Downloaded" : "Not Downloaded",
              };
            }
            return { toolName, installed: !missingSet.has(toolName), binaryPath: null, installerDownloaded: false, installerPath: null, running: false, statusLabel: missingSet.has(toolName) ? "Not Downloaded" : "Installed" };
          }
          case "launch_downloaded_installer": {
            const toolName = String(args.toolName ?? "");
            if (toolName === "ollama") { ollamaInstalled = true; ollamaInstallerDownloaded = false; ollamaRunning = true; }
            return `Launched installer for ${toolName}`;
          }
          case "pull_ollama_model": {
            const pulledTag = String(args.modelTag ?? "");
            if (pulledTag && !installedOllamaModels.some((m) => m.name === pulledTag)) {
              installedOllamaModels.push({ name: pulledTag, sizeBytes: 4_700_000_000, modifiedAt: "2026-12-25T18:00:00Z", digest: "sha256:pulled" });
            }
            return { ok: true, modelTag: pulledTag, status: "success" };
          }
          case "ollama_chat": {
            const req = (args.request ?? {}) as { model?: string };
            return {
              model: req.model || installedOllamaModels[0]?.name || "qwen2.5-coder:7b",
              content: "Here is a minimal local guard snippet for the active file:\n\n```ts\nexport function isNonEmptyToken(raw: string): boolean {\n  return raw.trim().length > 0;\n}\n```",
              metrics: { ttftMs: 142, tokensPerSec: 41.2, promptTokens: 64, completionTokens: 48, loadDurationMs: 190 },
            };
          }
          case "unload_ollama_model":
            return null;
          case "save_model_slots": {
            const nextSlots = args.slots as typeof studioState.modelSlots;
            studioState = { ...studioState, modelSlots: nextSlots };
            return {
              slots: nextSlots,
              swapPolicy: nextSlots.swapPolicy,
              approverSeparation: nextSlots.approverModel !== nextSlots.codingModel ? "distinct" : "prompt_only",
              envFilePath: "secpie-core/.env.local",
            };
          }
          case "list_open_windows":
            return windowsList;
          case "get_window_session":
            return windowsList[0];
          case "open_workspace_window":
          case "pick_and_open_workspace_window": {
            const wsRoot = String(args.workspaceRoot ?? "h:\\SGH\\SecPie");
            const nextWin = {
              windowLabel: "ws-a1b2c3d4",
              workspaceRoot: wsRoot,
              repoId: wsRoot.split(/[\\/]/).pop() ?? "repo",
              gitRoot: wsRoot,
              currentBranch: "main",
              openedAt: "2026-12-21T18:05:00Z",
            };
            if (!windowsList.some((item) => item.windowLabel === nextWin.windowLabel)) {
              windowsList.push(nextWin);
            }
            return nextWin;
          }
          default:
            return null;
        }
      },
    };
  }, payload);
}
