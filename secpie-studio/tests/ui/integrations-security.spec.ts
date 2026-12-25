import { expect, test } from "@playwright/test";
import { assertZeroExternalEgress, getRecordedIpcCalls, installTauriMock } from "./tauriMock";

test.describe("Zero Egress, Security Inspector, Integrations & Multi-Window", () => {
  test("TC-15: enforces 0 bytes non-loopback egress and zero secrets in Web Storage", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, { setupCompleted: false });
    await page.goto("/");

    await expect(page.getByTestId("topbar-egress-pill")).toContainText("0 Bytes Egress");
    await page.getByTestId("setup-skip-btn").click();
    await page.getByTestId("btn-open-demo-sample").click();
    await page.getByTestId("file-tree-item-src/auth.ts").click();
    await page.keyboard.press("ControlOrMeta+s");
    await page.getByTestId("topbar-setup-btn").click();
    await page.getByTestId("btn-save-config").click();
    await page.keyboard.press("Escape");

    const storageEntries = await page.evaluate(() => {
      const dumped: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i) ?? "";
        dumped.push(`${k}=${window.localStorage.getItem(k) ?? ""}`);
      }
      for (let i = 0; i < window.sessionStorage.length; i += 1) {
        const k = window.sessionStorage.key(i) ?? "";
        dumped.push(`${k}=${window.sessionStorage.getItem(k) ?? ""}`);
      }
      return dumped.join("\n");
    });

    expect(storageEntries).not.toMatch(/llama\.api_key|sk-live-|BEGIN PRIVATE KEY|Bearer\s+[A-Za-z0-9._-]{10,}/i);
    checkEgress();
  });

  test("TC-16: Memory & Audit inspector tabs enforce FieldCipher, protected blocks, and SHA-256 digests", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, { setupCompleted: true });
    await page.goto("/");

    await page.getByTestId("right-tab-security").click();
    await page.getByTestId("inspector-tab-memory").click();
    await page.getByLabel("Filter memory kind").selectOption("VerifiedFix");
    await expect(page.getByTestId("memory-entry-card").first()).toContainText("FieldCipher");
    await expect(page.getByTestId("autofix-approve-btn-3")).toBeDisabled();

    await page.getByTestId("autofix-reject-btn-1").click();
    await expect(page.getByText("decision: rejected")).toHaveCount(2);

    await page.getByTestId("inspector-tab-audit").click();
    await expect(page.getByTestId("audit-event-row").first()).toContainText("9f86d081884c7d65...");
    await expect(page.getByTestId("provenance-row").first()).toContainText("src/ledger.rs");

    checkEgress();
  });

  test("TC-17: Evals missing fixtures show calm muted info card and optional toolchain guidance", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, {
      setupCompleted: true,
      evalStatus: "eval_fixtures_missing",
      missingTools: ["opengrep", "gitleaks", "osv-scanner", "llama-server", "zed"],
    });
    await page.goto("/");

    await expect(page.getByTestId("global-error-banner")).toHaveCount(0);
    await page.getByTestId("right-tab-security").click();
    await page.getByTestId("inspector-tab-evals").click();
    await expect(page.getByTestId("evals-missing-info-card")).toContainText(
      "Developer Evals Suite (Source Repository Only)",
    );

    await page.getByTestId("topbar-setup-btn").click();
    await expect(page.getByTestId("tool-card-gitleaks")).toContainText("Optional");
    await expect(page.getByTestId("tool-card-opengrep")).toContainText("Optional");
    await expect(page.getByTestId("tool-card-osv-scanner")).toContainText("Optional");
    await expect(page.getByTestId("tool-card-llama-server")).toContainText("Optional");
    await expect(page.getByTestId("tool-copy-cmd-gitleaks")).toBeVisible();

    checkEgress();
  });

  test("TC-19: Antigravity Plugin install and live MCP test transition status cleanly", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, {
      setupCompleted: false,
      antigravityInstalled: false,
      antigravityTestOk: true,
    });
    await page.goto("/");

    await expect(page.getByTestId("antigravity-status-badge")).toContainText("Not Installed");
    await page.getByTestId("antigravity-install-btn").click();
    await expect(page.getByTestId("antigravity-status-badge")).toContainText("Installed & Wired");

    await page.getByTestId("antigravity-test-btn").click();
    await expect(page.getByTestId("antigravity-test-output")).toContainText("Connected");
    await expect(page.getByTestId("antigravity-test-output")).toContainText("secpie_scan_path");

    checkEgress();
  });

  test("TC-22: Stock Zed missing shows graceful popover with copyable winget command", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, { setupCompleted: false, zedLaunchOk: false });
    await page.goto("/");

    await page.getByTestId("zed-wire-btn").click();
    await expect(page.getByText(/settings\.json\.bak/i)).toBeVisible();

    await page.getByTestId("setup-skip-btn").click();
    await page.getByTestId("topbar-open-zed-btn").click();

    await expect(page.getByTestId("zed-missing-popover")).toBeVisible();
    await expect(page.getByTestId("tool-copy-cmd-zed")).toBeVisible();
    await expect(page.getByTestId("global-error-banner")).toHaveCount(0);

    checkEgress();
  });

  test("TC-26: Workspace Switcher & Code/Factory mode toggle preserve dirty CodeMirror tab", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, {
      setupCompleted: true,
      lastWorkspaceRoot: "h:\\SGH\\SecPie\\demo-workspace",
    });
    await page.goto("/");

    await page.getByTestId("file-tree-item-src/auth.ts").click();
    const cmContent = page.getByTestId("codemirror-surface").locator(".cm-content");
    await cmContent.click();
    await page.keyboard.type("\n// keep across mode switch");
    await expect(page.getByTestId("editor-tab-dirty")).toBeVisible();

    await page.getByTestId("workspace-switcher-btn").click();
    const modal = page.getByTestId("recent-workspaces-modal");
    await expect(modal).toBeVisible();
    await expect(page.getByTestId("open-window-row-main")).toBeVisible();
    await expect(page.getByTestId("recent-workspace-row-0")).toBeVisible();
    await expect(page.getByTestId("recent-open-new-window-0")).toBeVisible();

    await page.getByTestId("recent-open-new-window-0").click();
    const calls = await getRecordedIpcCalls(page);
    expect(calls.some((c) => c.cmd === "open_workspace_window")).toBe(true);
    await expect(modal).toBeHidden();

    await page.getByTestId("workbench-mode-factory").click();
    await expect(page.getByTestId("workbench-mode-factory")).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("workbench-mode-code").click();

    await expect(page.getByTestId("editor-tab-dirty")).toBeVisible();
    await expect(cmContent).toContainText("// keep across mode switch");

    checkEgress();
  });
});
