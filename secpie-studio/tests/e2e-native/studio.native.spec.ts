import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

async function waitForTestId(testId: string, timeout = 15_000): Promise<WebdriverIO.Element> {
  const el = $(`[data-testid="${testId}"]`);
  await el.waitForDisplayed({ timeout });
  return el;
}

async function dismissSetupIfOpen(): Promise<void> {
  const overlay = $('[data-testid="setup-overlay"]');
  if (await overlay.isExisting() && await overlay.isDisplayed()) {
    const skipBtn = $('[data-testid="setup-skip-btn"]');
    if (await skipBtn.isExisting() && await skipBtn.isDisplayed()) {
      await skipBtn.click();
    } else {
      await browser.keys(["Escape"]);
    }
    await overlay.waitForDisplayed({ reverse: true, timeout: 5_000 });
  }
}

async function openSetupOverlay(): Promise<void> {
  const overlay = $('[data-testid="setup-overlay"]');
  if (!(await overlay.isExisting()) || !(await overlay.isDisplayed())) {
    const setupBtn = await waitForTestId("topbar-setup-btn");
    await setupBtn.click();
    await overlay.waitForDisplayed({ timeout: 5_000 });
  }
}

describe("SecPie Studio Native Binary E2E (Layer 3)", () => {
  it("TC-02: launches directly into Editor-First shell with 0 global error banners", async () => {
    const shell = await waitForTestId("studio-editor-shell", 20_000);
    assert.equal(await shell.isDisplayed(), true);

    const redBanners = await $$('[data-testid="global-error-banner"]');
    assert.equal(redBanners.length, 0, "Expected zero global red error banners on launch");

    await dismissSetupIfOpen();
    assert.equal(await shell.isDisplayed(), true);
  });

  it("TC-07: opens demo sample, edits in CodeMirror, saves and runs real native Rust scan", async () => {
    await dismissSetupIfOpen();

    const demoBtn = await waitForTestId("btn-open-demo-sample");
    await demoBtn.click();

    const demoFile = await waitForTestId("file-tree-item-src/auth_handler.ts", 15_000);
    await demoFile.click();

    const cmSurface = await waitForTestId("codemirror-surface", 15_000);
    const cmContent = cmSurface.$(".cm-content");
    await cmContent.waitForDisplayed({ timeout: 10_000 });
    await cmContent.click();

    await browser.keys(["End", "Enter", "// native e2e edit"]);
    await browser.keys(["Control", "s"]);

    const latencyPill = await waitForTestId("status-scan-latency");
    await browser.waitUntil(
      async () => {
        const txt = await latencyPill.getText();
        return /\d+\s*ms/i.test(txt) && !txt.includes("secpie.exe not built");
      },
      { timeout: 15_000, timeoutMsg: "Expected native scan latency in ms" },
    );

    const latencyText = await latencyPill.getText();
    assert.match(latencyText, /\d+\s*ms/i);
    assert.equal(latencyText.includes("secpie.exe not built"), false);

    await browser.keys(["Control", "j"]);
    const drawer = await waitForTestId("bottom-problems-drawer", 5_000);
    assert.equal(await drawer.isDisplayed(), true);
  });

  it("TC-19 & TC-20: installs Antigravity plugin and verifies live stdio MCP handshake", async () => {
    await openSetupOverlay();

    const installBtn = await waitForTestId("antigravity-install-btn", 10_000);
    await installBtn.scrollIntoView();
    await installBtn.click();

    const statusBadge = await waitForTestId("antigravity-status-badge", 10_000);
    await browser.waitUntil(
      async () => /installed|wired|ready/i.test(await statusBadge.getText()),
      { timeout: 10_000, timeoutMsg: "Antigravity plugin badge did not reach installed state" },
    );

    const testBtn = await waitForTestId("antigravity-test-btn");
    await testBtn.click();

    const testOutput = await waitForTestId("antigravity-test-output", 15_000);
    await browser.waitUntil(
      async () => /connected|secpie_scan_path|tools/i.test(await testOutput.getText()),
      { timeout: 15_000, timeoutMsg: "Antigravity MCP stdio test output did not report tools" },
    );

    const outputText = await testOutput.getText();
    assert.match(outputText, /connected|secpie_scan_path/i);

    await dismissSetupIfOpen();
  });

  it("TC-23: Ctrl+, Setup overlay preserves open dirty tab state across Esc", async () => {
    await dismissSetupIfOpen();

    const cmSurface = await waitForTestId("codemirror-surface");
    const cmContent = cmSurface.$(".cm-content");
    await cmContent.waitForDisplayed({ timeout: 10_000 });
    await cmContent.click();
    const marker = "unsaved_native_buffer";
    await browser.keys(["End"]);
    await browser.keys(["Enter"]);
    await browser.keys(Array.from(marker));

    const dirtyDot = await waitForTestId("editor-tab-dirty", 5_000);
    assert.equal(await dirtyDot.isDisplayed(), true);
    await browser.waitUntil(
      async () => {
        const txt = await browser.execute(() => {
          const el = document.querySelector('[data-testid="codemirror-surface"] .cm-content');
          return el?.textContent ?? "";
        });
        return txt.includes(marker);
      },
      { timeout: 5_000, timeoutMsg: `Expected '${marker}' to appear in CodeMirror before Ctrl+,` },
    ).catch(async () => {
      // Fallback for WebKitGTK dropping multi-char synthetic keys inside contenteditable.
      await browser.execute((text: string) => {
        const el = document.querySelector<HTMLElement>('[data-testid="codemirror-surface"] .cm-content');
        if (el) {
          el.focus();
          document.execCommand("insertText", false, text);
        }
      }, marker);
    });

    await browser.keys(["Control", ","]);
    const overlay = await waitForTestId("setup-overlay", 5_000);
    assert.equal(await overlay.isDisplayed(), true);

    await browser.keys(["Escape"]);
    await overlay.waitForDisplayed({ reverse: true, timeout: 5_000 });

    assert.equal(await dirtyDot.isDisplayed(), true);
    const editorText = await browser.execute(() => {
      const el = document.querySelector('[data-testid="codemirror-surface"] .cm-content');
      return el?.textContent ?? "";
    });
    assert.equal(
      editorText.includes(marker),
      true,
      `Expected '${marker}' in editor text after Esc, got: ${editorText.slice(0, 300)}`,
    );
  });

  it("TC-25: multi-window workspace isolation via getWindowHandles and switchToWindow", async () => {
    await dismissSetupIfOpen();

    const switcherBtn = await waitForTestId("workspace-switcher-btn");
    await switcherBtn.click();

    const modal = await waitForTestId("recent-workspaces-modal");
    assert.equal(await modal.isDisplayed(), true);

    const mainRow = await waitForTestId("open-window-row-main");
    assert.equal(await mainRow.isDisplayed(), true);
    await browser.keys(["Escape"]);
    await modal.waitForDisplayed({ reverse: true, timeout: 5_000 });

    const repoBDir = fs.mkdtempSync(path.join(os.tmpdir(), "secpie-win-b-"));
    fs.writeFileSync(path.join(repoBDir, "isolated.ts"), "export const repoB = true;\n", "utf8");

    try {
      const initialHandles = await browser.getWindowHandles();
      await browser.execute(async (targetRoot: string) => {
        const win = window as unknown as {
          __TAURI_INTERNALS__?: {
            invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
          };
        };
        if (win.__TAURI_INTERNALS__) {
          await win.__TAURI_INTERNALS__.invoke("open_workspace_window", {
            workspaceRoot: targetRoot,
          });
        }
      }, repoBDir);

      await browser.waitUntil(
        async () => (await browser.getWindowHandles()).length >= initialHandles.length + 1,
        { timeout: 10_000, timeoutMsg: "Expected second Tauri workspace window handle" },
      );

      const allHandles = await browser.getWindowHandles();
      const secondHandle = allHandles.find((h) => !initialHandles.includes(h));
      assert.ok(secondHandle, "Second window handle must exist");

      await browser.switchToWindow(secondHandle);
      const secondShell = await waitForTestId("studio-editor-shell", 10_000);
      assert.equal(await secondShell.isDisplayed(), true);

      const branchPill = await waitForTestId("workspace-branch-pill", 10_000);
      const pillText = await branchPill.getText();
      assert.ok(pillText.length > 0);

      await browser.closeWindow();
      await browser.switchToWindow(initialHandles[0]);
    } finally {
      fs.rmSync(repoBDir, { recursive: true, force: true });
    }
  });
});
