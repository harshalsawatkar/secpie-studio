import { expect, test } from "@playwright/test";
import { assertZeroExternalEgress, getRecordedIpcCalls, installTauriMock } from "./tauriMock";

test.describe("Editor-First Shell, CodeMirror 6 & Accessibility", () => {
  test("TC-01: launches directly into Code Editor with skippable Setup overlay and zero red banners", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, { setupCompleted: false, evalStatus: "eval_fixtures_missing" });
    await page.goto("/");

    await expect(page.getByTestId("studio-editor-shell")).toBeVisible();
    await expect(page.getByTestId("setup-overlay")).toBeVisible();
    await expect(page.getByTestId("global-error-banner")).toHaveCount(0);

    await page.getByTestId("setup-skip-btn").click();
    await expect(page.getByTestId("setup-overlay")).toBeHidden();
    await expect(page.getByTestId("studio-editor-shell")).toBeVisible();

    await page.keyboard.press("ControlOrMeta+,");
    await expect(page.getByTestId("setup-overlay")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("setup-overlay")).toBeHidden();

    checkEgress();
  });

  test("TC-05: opens demo sample, edits in CodeMirror, saves with Ctrl+S and renders scan latency", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, { setupCompleted: true });
    await page.goto("/");

    await page.getByTestId("btn-open-demo-sample").click();
    await expect(page.getByTestId("file-tree-item-src/auth.ts")).toBeVisible();
    await expect(page.getByTestId("file-tree-item-src/ledger.rs")).toBeVisible();

    await page.getByTestId("file-tree-item-src/auth.ts").click();
    await page.getByTestId("file-tree-item-src/ledger.rs").click();
    await expect(page.getByTestId("editor-tab-src/auth.ts")).toBeVisible();
    await expect(page.getByTestId("editor-tab-src/ledger.rs")).toBeVisible();

    const cmContent = page.getByTestId("codemirror-surface").locator(".cm-content");
    await cmContent.click();
    await page.keyboard.type("\n// verified local edit");
    await expect(page.getByTestId("editor-tab-dirty")).toBeVisible();

    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.getByTestId("editor-tab-dirty")).toHaveCount(0);
    await expect(page.getByTestId("status-scan-latency")).toContainText("38 ms");
    await expect(page.getByTestId("status-scan-latency")).not.toContainText("secpie.exe not built");

    const calls = await getRecordedIpcCalls(page);
    expect(calls.some((c) => c.cmd === "write_workspace_file")).toBe(true);
    expect(calls.some((c) => c.cmd === "scan_single_file")).toBe(true);

    checkEgress();
  });

  test("TC-06: Ctrl+P Quick Open filters workspace files and opens selected tab", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, {
      setupCompleted: true,
      lastWorkspaceRoot: "h:\\SGH\\SecPie\\demo-workspace",
    });
    await page.goto("/");

    await expect(page.getByTestId("file-tree-item-src/auth.ts")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+p");
    await expect(page.getByTestId("quick-open-modal")).toBeVisible();

    const input = page.getByTestId("quick-open-input");
    await input.fill("auth");
    await expect(page.getByTestId("quick-open-item-src/auth.ts")).toBeVisible();
    await input.press("Enter");

    await expect(page.getByTestId("quick-open-modal")).toBeHidden();
    await expect(page.getByTestId("editor-tab-src/auth.ts")).toBeVisible();
    await expect(page.getByTestId("codemirror-surface")).toBeVisible();

    checkEgress();
  });

  test("TC-13: filters Critical findings, jumps to line, and renders diagnostic gutter & tooltip", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, {
      setupCompleted: true,
      lastWorkspaceRoot: "h:\\SGH\\SecPie\\demo-workspace",
    });
    await page.goto("/");

    await page.getByTestId("right-tab-security").click();
    await page.getByTestId("findings-filter-severity").selectOption("critical");
    await page.getByTestId("findings-filter-query").fill("SECPIE-SUP-001");

    const matchingRow = page.locator("tbody tr", { hasText: "SECPIE-SUP-001" });
    await expect(matchingRow).toHaveCount(1);
    await matchingRow.click();

    await expect(page.getByTestId("editor-tab-src/auth.ts")).toBeVisible();
    await expect(page.getByTestId("editor-diagnostic-gutter")).toBeVisible();
    const gutterMarker = page
      .getByTestId("editor-diagnostic-gutter")
      .locator(".cm-lint-marker")
      .first();
    await expect(gutterMarker).toBeVisible();
    await gutterMarker.hover();
    await expect(page.locator(".cm-tooltip-lint")).toContainText("SECPIE-SUP-001");

    await page.keyboard.press("ControlOrMeta+j");
    await expect(page.getByTestId("bottom-problems-drawer")).toBeVisible();
    await expect(page.getByTestId("problem-row-SECPIE-SUP-001-2")).toBeVisible();

    checkEgress();
  });

  test("TC-23: returning user Ctrl+, overlay updates top bar and preserves dirty editor buffer", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, {
      setupCompleted: true,
      lastWorkspaceRoot: "h:\\SGH\\SecPie\\demo-workspace",
    });
    await page.goto("/");

    await expect(page.getByTestId("setup-overlay")).toBeHidden();
    await page.getByTestId("file-tree-item-src/auth.ts").click();
    await page.getByTestId("file-tree-item-src/ledger.rs").click();

    const cmContent = page.getByTestId("codemirror-surface").locator(".cm-content");
    await cmContent.click();
    await page.keyboard.type("\n// unsaved edit");
    await expect(page.getByTestId("editor-tab-dirty")).toBeVisible();

    await page.keyboard.press("ControlOrMeta+,");
    await expect(page.getByTestId("setup-overlay")).toBeVisible();

    await page.getByTestId("profile-card-laptop-cpu").click();
    await page.getByTestId("toggle-high-context").click();
    await page.getByTestId("btn-save-config").click();

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("setup-overlay")).toBeHidden();

    await expect(page.getByTestId("topbar-hardware-pill")).toContainText("local-cpu");
    await expect(page.getByTestId("editor-tab-src/auth.ts")).toBeVisible();
    await expect(page.getByTestId("editor-tab-src/ledger.rs")).toBeVisible();
    await expect(page.getByTestId("editor-tab-dirty")).toBeVisible();
    await expect(cmContent).toContainText("// unsaved edit");

    checkEgress();
  });

  test("TC-24: Setup modal enforces WCAG 2.1 AA focus trap, Esc restore, and Ctrl+B sidebar toggle", async ({ page }) => {
    const checkEgress = assertZeroExternalEgress(page);
    await installTauriMock(page, { setupCompleted: true });
    await page.goto("/");

    const setupBtn = page.getByTestId("topbar-setup-btn");
    await setupBtn.focus();
    await setupBtn.click();

    const dialog = page.getByTestId("setup-overlay");
    await expect(dialog).toHaveAttribute("role", "dialog");
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    await expect(page.getByTestId("setup-close-btn")).toBeFocused();

    await page.keyboard.press("Shift+Tab");
    const focusedInside = await page.evaluate(() => {
      const dlg = document.querySelector('[data-testid="setup-overlay"]');
      return Boolean(dlg && document.activeElement && dlg.contains(document.activeElement));
    });
    expect(focusedInside).toBe(true);

    await page.keyboard.press("Tab");
    const stillInside = await page.evaluate(() => {
      const dlg = document.querySelector('[data-testid="setup-overlay"]');
      return Boolean(dlg && document.activeElement && dlg.contains(document.activeElement));
    });
    expect(stillInside).toBe(true);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(setupBtn).toBeFocused();

    await expect(page.getByTestId("sidebar-explorer")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+b");
    await expect(page.getByTestId("sidebar-explorer")).toBeHidden();
    await page.keyboard.press("ControlOrMeta+b");
    await expect(page.getByTestId("sidebar-explorer")).toBeVisible();

    checkEgress();
  });
});
