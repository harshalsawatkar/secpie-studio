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

  test("TC-11: ShieldCanvas auto-pauses on laptop-cpu and prefers-reduced-motion", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installTauriMock(page, {
      setupCompleted: true,
      profile: "laptop-cpu",
      gpuName: null,
      vramTotalGb: 0,
    });
    await page.goto("/");

    await expect(page.getByTestId("shield-canvas")).toContainText(/Shader Paused|Reduced Motion/i);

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
});
