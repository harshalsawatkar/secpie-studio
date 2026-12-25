import { expect, test, type Page } from "@playwright/test";

function assertZeroExternalEgress(page: Page): () => void {
  const violations: string[] = [];
  page.on("request", (req) => {
    const raw = req.url();
    if (raw.startsWith("data:") || raw.startsWith("about:")) return;
    try {
      const host = new URL(raw).hostname.toLowerCase();
      if (host !== "127.0.0.1" && host !== "localhost") {
        violations.push(`${req.method()} ${raw}`);
      }
    } catch {
      violations.push(`invalid:${raw}`);
    }
  });
  return () => {
    expect(violations, `External egress detected: ${violations.join(", ")}`).toEqual([]);
  };
}

test.describe("SecPie Code VS Code Extension Webview", () => {
  test("EXT-01: Setup & Capacity switches hardware presets with zero neon gradients", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await page.goto("/");

    await expect(page.getByTestId("preview-toolbar")).toBeVisible();
    await page.getByTestId("header-tab-setup").click();

    await expect(page.getByTestId("capacity-card")).toContainText("RTX 3080");
    await expect(page.getByTestId("readiness-checklist")).toBeVisible();
    await expect(page.getByTestId("model-compat-list")).toBeVisible();

    await page.getByTestId("preview-hardware-select").selectOption("laptop-cpu");
    await expect(page.getByTestId("capacity-card")).toContainText("CPU");

    await page.getByTestId("preview-hardware-select").selectOption("workstation24");
    await expect(page.getByTestId("capacity-card")).toContainText("24 GB");

    const bgImages = await page.evaluate(() => ({
      body: window.getComputedStyle(document.body).backgroundImage,
      shell: window.getComputedStyle(document.querySelector(".ext-shell")!).backgroundImage,
      header: window.getComputedStyle(document.querySelector(".ext-header")!).backgroundImage,
    }));
    expect(bgImages.body).toBe("none");
    expect(bgImages.shell).toBe("none");
    expect(bgImages.header).toBe("none");

    checkEgress();
  });

  test("EXT-02: Direct Ollama download auto-detects installer, runs installer, and pulls recommended model", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await page.goto("/");

    await page.getByTestId("preview-ollama-select").selectOption("not_installed");
    await page.getByTestId("header-tab-setup").click();

    await expect(page.getByTestId("btn-download-ollama")).toBeVisible();
    await page.getByTestId("btn-download-ollama").click();

    await expect(page.getByTestId("btn-run-ollama-installer")).toBeVisible({ timeout: 5000 });
    await page.getByTestId("btn-run-ollama-installer").click();

    await expect(page.getByTestId("btn-start-ollama").or(page.getByTestId("install-model-qwen2.5-coder:7b"))).toBeVisible();
    if (await page.getByTestId("btn-start-ollama").isVisible()) {
      await page.getByTestId("btn-start-ollama").click();
    }

    await page.getByTestId("install-model-qwen2.5-coder:7b").click();
    await expect(page.getByTestId("model-row-qwen2.5-coder:7b")).toContainText("Installed", { timeout: 6000 });

    checkEgress();
  });

  test("EXT-03: /plan -> Approve & Execute -> Ask-mode tool approval -> Pending diff -> Accept All", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await page.goto("/");

    const input = page.getByTestId("composer-input");
    await input.fill("/plan Harden SQL query in src/ledger.rs");
    await page.getByTestId("btn-send").click();

    await expect(page.getByTestId("plan-approve-btn")).toBeVisible();
    await page.getByTestId("plan-approve-btn").click();

    await expect(page.getByTestId("tool-approve-btn")).toBeVisible();
    await page.getByTestId("tool-approve-btn").click();

    await expect(page.getByTestId("pending-changes-bar")).toBeVisible();
    await page.getByTestId("pending-diff-btn-0").click();
    await expect(page.getByTestId("diff-preview-modal")).toBeVisible();
    await page.getByTestId("diff-close-btn").click();

    await page.getByTestId("btn-accept-all").click();
    await expect(page.getByTestId("pending-changes-bar")).toHaveCount(0);

    checkEgress();
  });

  test("EXT-04: @-mentions, / slash menu, permission cycling, and zero external egress", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await page.goto("/");

    const input = page.getByTestId("composer-input");
    await input.fill("/");
    await expect(page.getByTestId("slash-menu")).toBeVisible();
    await page.getByTestId("slash-item-security").click();
    await expect(input).toHaveValue("/security ");

    await input.fill("Check @src");
    await expect(page.getByTestId("mention-menu")).toBeVisible();
    await page.getByTestId("mention-menu").locator("button").first().click();

    await expect(page.getByTestId("permission-mode-btn")).toContainText("Ask");
    await page.getByTestId("permission-mode-btn").click();
    await expect(page.getByTestId("permission-mode-btn")).toContainText("Auto-Edit");
    await page.getByTestId("permission-mode-btn").click();
    await expect(page.getByTestId("permission-mode-btn")).toContainText("Plan");

    checkEgress();
  });
});
