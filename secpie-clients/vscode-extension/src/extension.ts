import * as path from "path";
import * as vscode from "vscode";
import { CheckpointManager, DIFF_SCHEME, SecPieDiffProvider } from "./checkpointManager";
import { SessionStore } from "./sessionStore";
import { VIEW_ID, SecPieWebviewProvider } from "./webviewProvider";
import { scanTextOffline, scanWorkspaceOffline, type OfflineFinding } from "./workspaceTools";

function toDiagnosticSeverity(sev: OfflineFinding["severity"]): vscode.DiagnosticSeverity {
  if (sev === "critical" || sev === "high") return vscode.DiagnosticSeverity.Error;
  if (sev === "medium") return vscode.DiagnosticSeverity.Warning;
  return vscode.DiagnosticSeverity.Information;
}

function publishFindings(
  collection: vscode.DiagnosticCollection,
  rootPath: string,
  findings: OfflineFinding[],
  singleUri?: vscode.Uri,
): void {
  if (singleUri) {
    const diags = findings.map((f) => {
      const lineIdx = Math.max(0, f.line - 1);
      const d = new vscode.Diagnostic(
        new vscode.Range(lineIdx, 0, lineIdx, 200),
        `[${f.ruleId}] ${f.message}`,
        toDiagnosticSeverity(f.severity),
      );
      d.source = "SecPie Code";
      d.code = f.ruleId;
      return d;
    });
    collection.set(singleUri, diags);
    return;
  }

  const grouped = new Map<string, vscode.Diagnostic[]>();
  for (const f of findings) {
    const abs = path.isAbsolute(f.filePath) ? f.filePath : path.join(rootPath, f.filePath);
    const lineIdx = Math.max(0, f.line - 1);
    const d = new vscode.Diagnostic(
      new vscode.Range(lineIdx, 0, lineIdx, 200),
      `[${f.ruleId}] ${f.message}`,
      toDiagnosticSeverity(f.severity),
    );
    d.source = "SecPie Code";
    d.code = f.ruleId;
    const list = grouped.get(abs) ?? [];
    list.push(d);
    grouped.set(abs, list);
  }
  collection.clear();
  for (const [filePath, diags] of grouped.entries()) {
    collection.set(vscode.Uri.file(filePath), diags);
  }
}

function scanDocument(collection: vscode.DiagnosticCollection, doc: vscode.TextDocument): OfflineFinding[] {
  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "";
  const rel = root ? path.relative(root, doc.uri.fsPath).replace(/\\/g, "/") : path.basename(doc.uri.fsPath);
  const findings = scanTextOffline(rel, doc.getText());
  publishFindings(collection, root, findings, doc.uri);
  return findings;
}

export function activate(context: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection("secpie-code");
  const diffProvider = new SecPieDiffProvider();
  const checkpoints = new CheckpointManager(diffProvider);
  const sessions = new SessionStore(context.workspaceState);
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 95);
  statusBar.text = "SecPie Code";
  statusBar.tooltip = "Open SecPie Code (Local Ollama Agent)";
  statusBar.command = "secpie.focusChat";
  statusBar.show();

  const provider = new SecPieWebviewProvider(context, checkpoints, sessions, (text) => {
    statusBar.text = text;
  });

  context.subscriptions.push(
    diagnostics,
    diffProvider,
    statusBar,
    provider,
    vscode.workspace.registerTextDocumentContentProvider(DIFF_SCHEME, diffProvider),
    vscode.window.registerWebviewViewProvider(VIEW_ID, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand("secpie.focusChat", async () => {
      provider.setActiveView("chat");
      await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
    }),
    vscode.commands.registerCommand("secpie.openInEditorTab", () => provider.openInEditorTab()),
    vscode.commands.registerCommand("secpie.sendSelectionToChat", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      const sel = editor.document.getText(editor.selection).trim();
      const rel = vscode.workspace.asRelativePath(editor.document.uri);
      provider.addSelectionChip(`@${rel}`, sel || editor.document.getText().slice(0, 4000));
      await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
    }),
    vscode.commands.registerCommand("secpie.openSetup", async () => {
      provider.setActiveView("setup");
      await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
    }),
    vscode.commands.registerCommand("secpie.newSession", async () => {
      await provider.newSession();
      await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
    }),
    vscode.commands.registerCommand("secpie.cyclePermissionMode", () => provider.cyclePermissionMode()),
    vscode.commands.registerCommand("secpie.acceptAllEdits", () => provider.acceptAllEdits()),
    vscode.commands.registerCommand("secpie.rejectAllEdits", () => provider.rejectAllEdits()),
    vscode.commands.registerCommand("secpie.checkStatus", async () => {
      await provider.refreshHardwareAndOllama();
      void vscode.window.showInformationMessage("SecPie Code status refreshed.");
    }),
    vscode.commands.registerCommand("secpie.scanFile", () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      const findings = scanDocument(diagnostics, editor.document);
      void vscode.window.showInformationMessage(`SecPie offline scan: ${findings.length} finding(s).`);
    }),
    vscode.commands.registerCommand("secpie.scanWorkspace", () => {
      const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!root) return;
      const findings = scanWorkspaceOffline(root);
      publishFindings(diagnostics, root, findings);
      void vscode.window.showInformationMessage(`SecPie workspace scan: ${findings.length} finding(s).`);
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      const autoScan = vscode.workspace.getConfiguration("secpie").get<boolean>("autoScanOnSave", true);
      if (!autoScan) return;
      scanDocument(diagnostics, doc);
    }),
  );

  void provider.bootstrap();
}

export function deactivate(): void {}
