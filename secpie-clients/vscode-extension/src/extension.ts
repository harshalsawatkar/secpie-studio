import * as path from "path";
import * as vscode from "vscode";
import { SecPieClient, SecPieFinding } from "./client";

function toSeverity(sev: SecPieFinding["severity"]): vscode.DiagnosticSeverity {
  switch (sev) {
    case "critical":
    case "high":
      return vscode.DiagnosticSeverity.Error;
    case "medium":
      return vscode.DiagnosticSeverity.Warning;
    default:
      return vscode.DiagnosticSeverity.Information;
  }
}

function getClient(): { client: SecPieClient; repoId: string } {
  const cfg = vscode.workspace.getConfiguration("secpie");
  const gatewayUrl = cfg.get<string>("gatewayUrl", "http://127.0.0.1:8080");
  const tokenFile = cfg.get<string>("tokenFile", "");
  const repoId = cfg.get<string>("repoId", "local");
  return { client: new SecPieClient(gatewayUrl, tokenFile), repoId };
}

function renderFindings(
  collection: vscode.DiagnosticCollection,
  findings: SecPieFinding[],
  rootPath: string,
): void {
  const grouped = new Map<string, vscode.Diagnostic[]>();
  for (const f of findings) {
    const abs = path.isAbsolute(f.file_path) ? f.file_path : path.join(rootPath, f.file_path);
    const lineIdx = Math.max(0, (f.line_start || 1) - 1);
    const range = new vscode.Range(lineIdx, 0, lineIdx, 200);
    const diag = new vscode.Diagnostic(range, `[${f.rule_id}] ${f.message}`, toSeverity(f.severity));
    diag.source = "SecPie";
    diag.code = f.rule_id;
    const list = grouped.get(abs) ?? [];
    list.push(diag);
    grouped.set(abs, list);
  }
  collection.clear();
  for (const [filePath, diags] of grouped.entries()) {
    collection.set(vscode.Uri.file(filePath), diags);
  }
}

function openAgentWebview(context: vscode.ExtensionContext): void {
  const panel = vscode.window.createWebviewPanel(
    "secpieAgentPanel",
    "SecPie Local Agents",
    vscode.ViewColumn.Beside,
    { enableScripts: true },
  );
  const nonce = String(Date.now());
  panel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <title>SecPie Local Agents</title>
</head>
<body style="font-family: system-ui; padding: 12px;">
  <h3>SecPie Local Agents <small>(127.0.0.1 Only)</small></h3>
  <select id="agent">
    <option value="frontend-expert">frontend-expert</option>
    <option value="ui-ux-agent">ui-ux-agent</option>
    <option value="backend-expert">backend-expert</option>
    <option value="architecture-agent">architecture-agent</option>
  </select>
  <textarea id="prompt" rows="4" style="width:100%; margin-top:8px;" placeholder="Ask a SecPie role agent..."></textarea>
  <button id="send" style="margin-top:6px;">Run Agent (Scrubbed)</button>
  <pre id="out" style="white-space: pre-wrap; margin-top:12px;"></pre>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.getElementById('send').addEventListener('click', () => {
      const agent_id = document.getElementById('agent').value;
      const text = document.getElementById('prompt').value;
      document.getElementById('out').textContent = 'Running locally...';
      vscode.postMessage({ type: 'run', agent_id, text });
    });
    window.addEventListener('message', (event) => {
      document.getElementById('out').textContent = JSON.stringify(event.data, null, 2);
    });
  </script>
</body>
</html>`;

  panel.webview.onDidReceiveMessage(
    async (msg: { type: string; agent_id: string; text: string }) => {
      if (msg.type !== "run") {
        return;
      }
      try {
        const { client, repoId } = getClient();
        const res = await client.request("POST", "/v1/agent/run", {
          agent_id: msg.agent_id,
          repo_id: repoId,
          messages: [{ role: "user", content: msg.text }],
        });
        await panel.webview.postMessage(res);
      } catch (err) {
        await panel.webview.postMessage({ error: String(err) });
      }
    },
    undefined,
    context.subscriptions,
  );
}

export function activate(context: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection("secpie");
  context.subscriptions.push(diagnostics);

  const runScan = async (targetRel?: string) => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
      return;
    }
    try {
      const { client, repoId } = getClient();
      const res = await client.request<{ report: { findings: SecPieFinding[] } }>(
        "POST",
        "/v1/scan",
        { repo_id: repoId, path: targetRel },
      );
      renderFindings(diagnostics, res.report.findings, folder.uri.fsPath);
      vscode.window.showInformationMessage(
        `SecPie scan complete: ${res.report.findings.length} finding(s).`,
      );
    } catch (err) {
      vscode.window.showErrorMessage(`SecPie scan failed: ${String(err)}`);
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("secpie.scanWorkspace", () => runScan(undefined)),
    vscode.commands.registerCommand("secpie.scanFile", () => {
      const editor = vscode.window.activeTextEditor;
      const folder = vscode.workspace.workspaceFolders?.[0];
      if (!editor || !folder) {
        return;
      }
      const rel = path.relative(folder.uri.fsPath, editor.document.uri.fsPath);
      return runScan(rel);
    }),
    vscode.commands.registerCommand("secpie.indexWorkspace", async () => {
      try {
        const { client, repoId } = getClient();
        const res = await client.request("POST", "/v1/index", { repo_id: repoId });
        vscode.window.showInformationMessage(`SecPie index updated: ${JSON.stringify(res)}`);
      } catch (err) {
        vscode.window.showErrorMessage(`SecPie index failed: ${String(err)}`);
      }
    }),
    vscode.commands.registerCommand("secpie.checkStatus", async () => {
      try {
        const { client } = getClient();
        const res = await client.request("GET", "/v1/status/inference");
        vscode.window.showInformationMessage(`SecPie status: ${JSON.stringify(res)}`);
      } catch (err) {
        vscode.window.showErrorMessage(`SecPie status failed: ${String(err)}`);
      }
    }),
    vscode.commands.registerCommand("secpie.openAgentPanel", () => openAgentWebview(context)),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      const autoScan = vscode.workspace.getConfiguration("secpie").get<boolean>("autoScanOnSave", true);
      const folder = vscode.workspace.workspaceFolders?.[0];
      if (!autoScan || !folder || !doc.uri.fsPath.startsWith(folder.uri.fsPath)) {
        return;
      }
      const rel = path.relative(folder.uri.fsPath, doc.uri.fsPath);
      void runScan(rel);
    }),
  );
}

export function deactivate(): void {}
