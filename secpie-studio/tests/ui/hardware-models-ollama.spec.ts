import { expect, test } from "@playwright/test";
import { assertZeroExternalEgress, getRecordedIpcCalls, installTauriMock } from "./tauriMock";

test.describe("Hardware Profile Sync, Models & Ollama Runtime", () => {
  test("TC-04: RTX 3080 10 GB VRAM syncs across top bar and Hardware card", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, { setupCompleted: false, profile: "rtx3080" });
    await page.goto("/");

    await expect(page.getByTestId("topbar-hardware-pill")).toContainText("RTX 3080");
    await expect(page.getByTestId("topbar-hardware-pill")).toContainText("10 GB");
    await expect(page.getByTestId("topbar-hardware-pill")).toContainText("local-rtx3080");

    await expect(page.getByTestId("hardware-gpu-name")).toContainText("NVIDIA GeForce RTX 3080");
    await expect(page.getByTestId("hardware-vram-display")).toContainText("10.0 GB");
    await expect(page.getByTestId("hardware-vram-display")).not.toContainText("0.0 / 0.0 GB");
    await expect(page.getByTestId("profile-card-rtx3080")).toContainText("Recommended");
    await expect(page.getByTestId("profile-card-rtx3080")).toContainText("Active");

    checkEgress();
  });

  test("TC-09: Models section renders all 4 verification statuses and saves High-Context config", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, { setupCompleted: false, profile: "rtx3080" });
    await page.goto("/");

    await expect(page.getByTestId("model-row-qwen3.5-9b-q4")).toContainText("verified");
    await expect(page.getByTestId("model-row-qwen3.5-4b-q4")).toContainText("pending download");
    await expect(page.getByTestId("model-row-qwen3-embed-0.6b")).toContainText("placeholder hash");
    await expect(page.getByTestId("model-row-corrupted-test-gguf")).toContainText("mismatch");

    await page.getByTestId("toggle-high-context").click();
    await page.getByTestId("btn-save-config").click();

    const calls = await getRecordedIpcCalls(page);
    const saveCall = calls.find((c) => c.cmd === "save_wizard_config");
    expect(saveCall).toBeDefined();
    expect(saveCall?.args.highContext).toBe(true);

    checkEgress();
  });

  test("TC-10: CPU-only host hides broken VRAM bar and warns on manual GPU profile override", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, {
      setupCompleted: false,
      profile: "laptop-cpu",
      gpuName: null,
      vramTotalGb: 0,
      vramUsedGb: 0,
    });
    await page.goto("/");

    await expect(page.getByTestId("topbar-hardware-pill")).toContainText("CPU");
    await expect(page.getByTestId("topbar-hardware-pill")).toContainText("local-cpu");
    await expect(page.getByTestId("hardware-vram-display")).toContainText("CPU Inference Mode");
    await expect(page.getByTestId("hardware-vram-display")).not.toContainText("0.0 / 0.0 GB");
    await expect(page.getByTestId("profile-card-laptop-cpu")).toContainText("Recommended");
    await expect(page.getByTestId("profile-card-laptop-cpu")).toContainText("Active");
    await expect(page.getByTestId("profile-override-warning")).toHaveCount(0);

    await page.getByTestId("profile-card-rtx3080").click();
    await expect(page.getByTestId("profile-override-warning")).toContainText("Manual Override");

    checkEgress();
  });

  test("TC-11: minimal solid-color theme has zero neon gradients and renders Hardware Capacity & Model Compatibility checklist", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, {
      setupCompleted: true,
      profile: "rtx3080",
      gpuName: "NVIDIA GeForce RTX 3080",
      vramTotalGb: 10.0,
    });
    await page.goto("/");

    await expect(page.getByTestId("shield-canvas")).toHaveCount(0);
    await expect(page.getByTestId("start-readiness-canvas")).toBeVisible();
    await expect(page.getByTestId("hardware-capacity-summary")).toContainText("RTX 3080");
    await expect(page.getByTestId("readiness-checklist")).toBeVisible();
    await expect(page.getByTestId("model-compatibility-list")).toBeVisible();

    const styleAudit = await page.evaluate(() => {
      const bodyStyle = window.getComputedStyle(document.body);
      const topbar = document.querySelector(".ide-topbar");
      const topbarStyle = topbar ? window.getComputedStyle(topbar) : null;
      return {
        bodyBgImage: bodyStyle.backgroundImage,
        topbarBgImage: topbarStyle?.backgroundImage ?? "none",
      };
    });
    expect(styleAudit.bodyBgImage).toBe("none");
    expect(styleAudit.topbarBgImage).toBe("none");

    checkEgress();
  });

  test("TC-29: SecPie Ollama Sidebar guides Ollama start, model installation, and local code chat with editor insert", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, {
      setupCompleted: true,
      profile: "rtx3080",
      ollamaRunning: false,
      installedOllamaModels: [],
      lastWorkspaceRoot: "h:\\SGH\\SecPie\\demo-workspace",
    });
    await page.goto("/");

    await expect(page.getByTestId("secpie-ai-sidebar")).toBeVisible();
    await expect(page.getByTestId("sidebar-ollama-setup-card")).toBeVisible();

    await page.getByTestId("btn-start-ollama").click();
    await expect(page.getByTestId("sidebar-install-models-card")).toBeVisible();

    await page.getByTestId("sidebar-pull-model-0").click();
    await expect(page.getByTestId("secpie-chat-input")).toBeVisible();
    await expect(page.getByTestId("sidebar-model-select")).toBeVisible();

    await page.getByTestId("file-tree-item-src/auth.ts").click();
    await expect(page.getByTestId("editor-tab-src/auth.ts")).toBeVisible();

    await page.getByTestId("secpie-chat-input").fill("Add a non-empty token helper");
    await page.getByTestId("secpie-chat-send").click();
    await expect(page.getByTestId("chat-insert-code-btn")).toBeVisible();

    await page.getByTestId("chat-insert-code-btn").click();
    await expect(page.getByTestId("editor-tab-dirty")).toBeVisible();
    await expect(
      page.getByTestId("codemirror-surface").locator(".cm-content"),
    ).toContainText("isNonEmptyToken");

    const calls = await getRecordedIpcCalls(page);
    expect(calls.some((c) => c.cmd === "start_ollama_daemon")).toBe(true);
    expect(calls.some((c) => c.cmd === "pull_ollama_model")).toBe(true);
    expect(calls.some((c) => c.cmd === "ollama_chat")).toBe(true);

    checkEgress();
  });

  test("TC-28: Ollama rejects non-loopback URLs, warns on matching Approver, and shows 10 GB Auto Stage Swap", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, { setupCompleted: false, profile: "rtx3080" });
    await page.goto("/");

    await expect(page.getByTestId("vram-fit-indicator")).toContainText(
      "10 GB RTX 3080 — Auto Stage Swap (keep_alive: 0)",
    );
    await expect(page.getByTestId("ollama-url-error")).toHaveCount(0);
    await expect(page.getByTestId("approver-distinct-warning")).toHaveCount(0);

    const urlInput = page.getByLabel("Loopback Ollama Base URL");
    await urlInput.fill("http://192.168.1.50:11434");
    await expect(page.getByTestId("ollama-url-error")).toBeVisible();
    await expect(page.getByTestId("btn-save-config")).toBeDisabled();

    await urlInput.fill("http://127.0.0.1:11434");
    await expect(page.getByTestId("ollama-url-error")).toHaveCount(0);
    await expect(page.getByTestId("btn-save-config")).toBeEnabled();

    await page.getByTestId("model-slot-approver").selectOption("qwen2.5-coder:7b");
    await expect(page.getByTestId("approver-distinct-warning")).toContainText(
      "Distinct model from Builder recommended",
    );

    const callsBeforePull = await getRecordedIpcCalls(page);
    expect(callsBeforePull.some((c) => c.cmd === "pull_ollama_model")).toBe(false);

    await page.getByTestId("model-pull-btn-coding").click();
    const callsAfterPull = await getRecordedIpcCalls(page);
    expect(callsAfterPull.some((c) => c.cmd === "pull_ollama_model")).toBe(true);

    checkEgress();
  });

  test("TC-30: Direct Ollama download button auto-detects downloaded installer, runs installer, and transitions to ready", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, {
      setupCompleted: true,
      profile: "rtx3080",
      ollamaInstalled: false,
      ollamaRunning: false,
      installedOllamaModels: [],
      lastWorkspaceRoot: "h:\\SGH\\SecPie\\demo-workspace",
    });
    await page.goto("/");

    await expect(page.getByTestId("sidebar-ollama-setup-card")).toBeVisible();
    await expect(page.getByTestId("btn-download-ollama")).toBeVisible();

    await page.getByTestId("btn-download-ollama").click();
    await expect(page.getByTestId("btn-run-ollama-installer")).toBeVisible();

    const callsAfterDownload = await getRecordedIpcCalls(page);
    expect(callsAfterDownload.some((c) => c.cmd === "open_tool_download")).toBe(true);

    await page.getByTestId("btn-run-ollama-installer").click();
    await expect(page.getByTestId("sidebar-install-models-card")).toBeVisible();

    const callsAfterLaunch = await getRecordedIpcCalls(page);
    expect(callsAfterLaunch.some((c) => c.cmd === "launch_downloaded_installer")).toBe(true);

    checkEgress();
  });
});
