import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { AgentRunner } from "./agentRunner";
import { CheckpointManager } from "./checkpointManager";
import {
  buildReadinessChecklist,
  computeHardwareCapacity,
  detectHardware,
  evaluateModelCompatibility,
} from "./hardwareProbe";
import { OllamaClient } from "./ollamaClient";
import type {
  ChatMessage,
  ContextChip,
  ExtensionStateSnapshot,
  HardwareReport,
  HostToWebviewMessage,
  OllamaInstallProbe,
  OllamaStatus,
  PermissionMode,
  PullProgress,
  WebviewToHostMessage,
} from "./protocol";
import { SessionStore, type StoredSession } from "./sessionStore";
import { checkOllamaInstallProbe, launchOllamaInstaller, openOllamaDownload } from "./toolInstaller";
import { listWorkspaceFiles } from "./workspaceTools";

export const VIEW_ID = "secpie.chatView";

export class SecPieWebviewProvider implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | null = null;
  private editorPanel: vscode.WebviewPanel | null = null;
  private hardware: HardwareReport | null = null;
  private ollamaStatus: OllamaStatus | null = null;
  private ollamaProbe: OllamaInstallProbe | null = null;
  private watchingOllama = false;
  private watchTimer: NodeJS.Timeout | null = null;
  private permissionMode: PermissionMode = "ask";
  private codingModel = "";
  private reasoningModel = "";
  private activeModel = "";
  private activeView: "chat" | "setup" | "history" = "chat";
  private contextChips: ContextChip[] = [];
  private pullProgress: PullProgress | null = null;
  private busyModelTag: string | null = null;
  private currentSession: StoredSession;
  private readonly runner: AgentRunner;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly checkpoints: CheckpointManager,
    private readonly sessions: SessionStore,
    private readonly onStatusBarUpdate: (text: string) => void,
  ) {
    const cfg = vscode.workspace.getConfiguration("secpie");
    this.permissionMode = cfg.get<PermissionMode>("initialPermissionMode", "ask");
    this.codingModel = cfg.get<string>("codingModel", "");
    this.reasoningModel = cfg.get<string>("reasoningModel", "");
    this.activeModel = this.codingModel;
    this.currentSession = { id: `sess-init`, title: "New session", updatedAt: new Date().toISOString(), model: "", messages: [] };
    this.runner = new AgentRunner(this.checkpoints, {
      getWorkspaceRoot: () => this.getWorkspaceRoot(),
      getBaseUrl: () => vscode.workspace.getConfiguration("secpie").get<string>("ollamaUrl", "http://127.0.0.1:11434"),
      getNumCtx: () => vscode.workspace.getConfiguration("secpie").get<number>("numCtx", 8192),
      getKeepAliveSwap: () => vscode.workspace.getConfiguration("secpie").get<boolean>("keepAliveSwap", true),
      getCapacity: () => (this.hardware ? computeHardwareCapacity(this.hardware) : null),
      getDiagnosticsText: () => this.collectDiagnosticsText(),
      isWorkspaceTrusted: () => vscode.workspace.isTrusted,
      onStateChange: () => this.broadcastState(),
      onStreamDelta: (messageId, delta, model) => this.post({ type: "streamDelta", messageId, delta, model }),
      onStreamEnd: (messageId, metrics) => this.post({ type: "streamEnd", messageId, metrics }),
      onNotice: (kind, text) => this.post({ type: "notice", kind, text }),
      onMessagesUpdated: async (msgs) => {
        this.currentSession.messages = msgs;
        this.currentSession.model = this.activeModel;
        this.currentSession = await this.sessions.saveSession(this.currentSession);
        this.broadcastState();
      },
      onPermissionModeChanged: (mode) => { this.permissionMode = mode; this.broadcastState(); },
      onOpenModelsView: () => { this.activeView = "setup"; this.broadcastState(); },
    });
  }

  private getWorkspaceRoot(): string { return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? ""; }
  private getBaseUrl(): string { return vscode.workspace.getConfiguration("secpie").get<string>("ollamaUrl", "http://127.0.0.1:11434"); }

  private collectDiagnosticsText(): string {
    const diags = vscode.languages.getDiagnostics();
    const lines: string[] = [];
    for (const [uri, list] of diags) {
      for (const d of list.slice(0, 10)) {
        if (lines.length >= 40) return lines.join("\n");
        lines.push(`${vscode.workspace.asRelativePath(uri)}:${d.range.start.line + 1} ${d.message}`);
      }
    }
    return lines.join("\n");
  }

  public resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, "out", "webview")] };
    view.webview.html = this.buildHtml(view.webview);
    view.webview.onDidReceiveMessage((msg: WebviewToHostMessage) => { void this.handleMessage(msg); }, undefined, this.context.subscriptions);
    view.onDidDispose(() => { this.view = null; }, undefined, this.context.subscriptions);
  }

  public openInEditorTab(): void {
    if (this.editorPanel) { this.editorPanel.reveal(vscode.ViewColumn.Beside); return; }
    const panel = vscode.window.createWebviewPanel("secpie.editorTab", "SecPie Code", vscode.ViewColumn.Beside, {
      enableScripts: true, retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, "out", "webview")],
    });
    panel.webview.html = this.buildHtml(panel.webview);
    panel.webview.onDidReceiveMessage((msg: WebviewToHostMessage) => { void this.handleMessage(msg); }, undefined, this.context.subscriptions);
    panel.onDidDispose(() => { this.editorPanel = null; }, undefined, this.context.subscriptions);
    this.editorPanel = panel;
  }

  private buildHtml(webview: vscode.Webview): string {
    const webRoot = vscode.Uri.joinPath(this.context.extensionUri, "out", "webview");
    const indexPath = path.join(webRoot.fsPath, "index.html");
    const nonce = crypto.randomBytes(16).toString("base64");
    const csp = `default-src 'none'; script-src 'nonce-${nonce}' ${webview.cspSource}; style-src 'unsafe-inline' ${webview.cspSource}; img-src ${webview.cspSource} data:; font-src ${webview.cspSource};`;
    if (!fs.existsSync(indexPath)) {
      return `<!DOCTYPE html><html><body style="background:#141416;color:#ededf0;font-family:sans-serif;padding:16px">SecPie Code webview not built. Run <code>npm run compile</code>.</body></html>`;
    }
    const raw = fs.readFileSync(indexPath, "utf8");
    const rewritten = raw
      .replace(/\s+crossorigin(?:="[^"]*")?/gi, "")
      .replace(/(src|href)="\.\/([^"]+)"/g, (_m, attr: string, rel: string) => `${attr}="${webview.asWebviewUri(vscode.Uri.joinPath(webRoot, rel)).toString()}"`)
      .replace(/<script\b(?![^>]*nonce=)/g, `<script nonce="${nonce}"`)
      .replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${csp}" />`);
    return rewritten;
  }

  private post(msg: HostToWebviewMessage): void {
    void this.view?.webview.postMessage(msg);
    void this.editorPanel?.webview.postMessage(msg);
  }

  private buildSnapshot(): ExtensionStateSnapshot {
    const root = this.getWorkspaceRoot();
    const capacity = this.hardware ? computeHardwareCapacity(this.hardware) : null;
    const installed = this.ollamaStatus?.installedModels ?? [];
    const models = evaluateModelCompatibility(this.hardware, installed);
    const checklist = buildReadinessChecklist({ hardware: this.hardware, ollamaStatus: this.ollamaStatus, workspaceRoot: root, ollamaProbe: this.ollamaProbe });
    const textChars = this.currentSession.messages.reduce((sum, m) => sum + m.content.length, 0);
    return {
      hardware: this.hardware, capacity, models, checklist, ollamaStatus: this.ollamaStatus, ollamaProbe: this.ollamaProbe,
      watchingOllama: this.watchingOllama, workspaceName: root ? path.basename(root) : "No Folder", workspaceRoot: root,
      permissionMode: this.permissionMode, codingModel: this.codingModel, reasoningModel: this.reasoningModel, activeModel: this.activeModel,
      messages: this.currentSession.messages, streaming: this.runner.streaming, pendingEdits: this.checkpoints.listPendingEdits(),
      checkpoints: this.checkpoints.listCheckpoints(), sessions: this.sessions.listSessions(), activeSessionId: this.currentSession.id,
      contextTokensUsed: Math.round(textChars / 4), contextTokensMax: vscode.workspace.getConfiguration("secpie").get<number>("numCtx", 8192),
      contextChips: this.contextChips, pullProgress: this.pullProgress, busyModelTag: this.busyModelTag, activeView: this.activeView,
    };
  }

  public broadcastState(): void {
    const snap = this.buildSnapshot();
    const label = snap.ollamaStatus?.running ? (snap.activeModel || "Ollama Ready") : snap.ollamaStatus?.installed ? "Ollama Stopped" : "Setup Needed";
    this.onStatusBarUpdate(`SecPie Code · ${label}`);
    this.post({ type: "stateSnapshot", state: snap });
  }

  public async bootstrap(): Promise<void> {
    const existing = this.sessions.listSessions()[0];
    if (existing) {
      const loaded = this.sessions.getSession(existing.id);
      if (loaded) this.currentSession = loaded;
    } else {
      this.currentSession = await this.sessions.createSession(this.activeModel);
    }
    await this.refreshHardwareAndOllama();
  }

  public async refreshHardwareAndOllama(): Promise<void> {
    try { this.hardware = await detectHardware(); } catch (err) { this.post({ type: "notice", kind: "warning", text: `Hardware probe: ${String(err)}` }); }
    await this.refreshOllama();
  }

  public async refreshOllama(): Promise<void> {
    const base = this.getBaseUrl();
    try {
      this.ollamaStatus = await OllamaClient.getOllamaStatus(base);
      this.ollamaProbe = await checkOllamaInstallProbe(base);
      this.autoSelectModels();
      if (this.ollamaProbe.installed && this.watchingOllama) this.stopInstallWatcher();
    } catch (err) {
      this.post({ type: "notice", kind: "warning", text: `Ollama check failed: ${String(err)}` });
    }
    this.broadcastState();
  }

  private autoSelectModels(): void {
    const installed = this.ollamaStatus?.installedModels.map((m) => m.name) ?? [];
    if (installed.length === 0) return;
    const cap = this.hardware ? computeHardwareCapacity(this.hardware) : null;
    if (!this.codingModel || !installed.includes(this.codingModel)) {
      this.codingModel = (cap && installed.find((m) => m.startsWith(cap.recommendedCodingTag))) ?? installed[0];
    }
    if (!this.reasoningModel || !installed.includes(this.reasoningModel)) {
      this.reasoningModel = (cap && installed.find((m) => m.startsWith(cap.recommendedReasoningTag))) ?? this.codingModel;
    }
    if (!this.activeModel || !installed.includes(this.activeModel)) this.activeModel = this.codingModel;
  }

  private startInstallWatcher(): void {
    if (this.watchTimer) return;
    this.watchingOllama = true;
    this.broadcastState();
    this.watchTimer = setInterval(() => {
      void this.refreshOllama().then(() => {
        if (this.ollamaProbe?.installed) this.post({ type: "notice", kind: "info", text: "Ollama detected on your system." });
      });
    }, 2500);
  }

  private stopInstallWatcher(): void {
    if (this.watchTimer) { clearInterval(this.watchTimer); this.watchTimer = null; }
    this.watchingOllama = false;
  }

  public addSelectionChip(label: string, value: string): void {
    const id = `chip-${Date.now()}`;
    this.contextChips = [...this.contextChips.filter((c) => c.kind !== "selection"), { id, kind: "selection", label, value }];
    this.activeView = "chat";
    this.broadcastState();
  }

  public cyclePermissionMode(): void {
    const order: PermissionMode[] = ["ask", "auto-edit", "plan", "bypass"];
    this.permissionMode = order[(order.indexOf(this.permissionMode) + 1) % order.length];
    this.broadcastState();
  }

  public acceptAllEdits(): void { this.checkpoints.acceptAll(); this.broadcastState(); }
  public rejectAllEdits(): void { this.checkpoints.rejectAll(this.getWorkspaceRoot()); this.broadcastState(); }
  public setActiveView(view: "chat" | "setup" | "history"): void { this.activeView = view; this.broadcastState(); }
  public async newSession(): Promise<void> { this.currentSession = await this.sessions.createSession(this.activeModel); this.checkpoints.clearAll(); this.activeView = "chat"; this.broadcastState(); }

  private searchMentions(query: string): void {
    const q = query.trim().toLowerCase();
    const fixed: ContextChip[] = [
      { id: "m-sel", kind: "selection", label: "@selection", value: vscode.window.activeTextEditor?.document.getText(vscode.window.activeTextEditor.selection) ?? "" },
      { id: "m-prob", kind: "problems", label: "@problems", value: this.collectDiagnosticsText() },
      { id: "m-git", kind: "git", label: "@git", value: "Workspace git context" },
    ];
    const root = this.getWorkspaceRoot();
    const files = root ? listWorkspaceFiles(root, "", 80).map((f) => ({ id: `m-${f}`, kind: "file" as const, label: `@${f}`, value: f })) : [];
    const items = [...fixed, ...files].filter((i) => !q || i.label.toLowerCase().includes(q)).slice(0, 15);
    this.post({ type: "mentionResults", items });
  }

  private async handleMessage(msg: WebviewToHostMessage): Promise<void> {
    const root = this.getWorkspaceRoot();
    switch (msg.type) {
      case "ready": if (!this.hardware) await this.bootstrap(); else this.broadcastState(); break;
      case "refreshHardware": await this.refreshHardwareAndOllama(); break;
      case "refreshOllama": await this.refreshOllama(); break;
      case "downloadOllama":
        await openOllamaDownload(async (url) => Boolean(await vscode.env.openExternal(vscode.Uri.parse(url))));
        this.startInstallWatcher();
        break;
      case "checkOllamaInstall": await this.refreshOllama(); break;
      case "runOllamaInstaller":
        try { await launchOllamaInstaller(); this.startInstallWatcher(); } catch (err) { this.post({ type: "notice", kind: "error", text: String(err) }); }
        break;
      case "startOllama":
        try { this.ollamaStatus = await OllamaClient.startOllamaDaemon(this.getBaseUrl()); this.autoSelectModels(); this.broadcastState(); } catch (err) { this.post({ type: "notice", kind: "error", text: String(err) }); }
        break;
      case "pullModel":
        this.busyModelTag = msg.tag; this.broadcastState();
        try {
          await OllamaClient.pullModel(this.getBaseUrl(), msg.tag, (p) => { this.pullProgress = p; this.post({ type: "pullProgress", progress: p }); });
          this.pullProgress = null; await this.refreshOllama();
        } catch (err) { this.post({ type: "notice", kind: "error", text: String(err) }); }
        finally { this.busyModelTag = null; this.broadcastState(); }
        break;
      case "selectModels": this.codingModel = msg.codingModel; this.reasoningModel = msg.reasoningModel; this.activeModel = msg.activeModel; this.broadcastState(); break;
      case "setPermissionMode": this.permissionMode = msg.mode; this.broadcastState(); break;
      case "sendMessage": {
        const trimmed = msg.text.trim();
        if (trimmed.startsWith("/")) {
          const spaceIdx = trimmed.indexOf(" ");
          const cmd = spaceIdx >= 0 ? trimmed.slice(0, spaceIdx) : trimmed;
          const args = spaceIdx >= 0 ? trimmed.slice(spaceIdx + 1) : "";
          const handled = await this.runner.handleSlashCommand(cmd, args, this.currentSession.messages, this.permissionMode, { codingModel: this.codingModel, reasoningModel: this.reasoningModel, activeModel: this.activeModel }, msg.chips);
          if (handled) break;
        }
        await this.runner.runPrompt(msg.text, this.currentSession.messages, this.permissionMode, { codingModel: this.codingModel, reasoningModel: this.reasoningModel, activeModel: this.activeModel }, msg.chips);
        break;
      }
      case "stopGeneration": this.runner.stop(); break;
      case "approveToolCall": {
        const tc = this.currentSession.messages.flatMap((m) => m.toolCalls ?? []).find((t) => t.id === msg.callId);
        this.runner.resolveApproval(msg.callId, "approve", Boolean(msg.remember), tc?.name); break;
      }
      case "rejectToolCall": this.runner.resolveApproval(msg.callId, "reject"); break;
      case "approvePlan": {
        const plan = this.currentSession.messages.find((m) => m.id === msg.messageId);
        if (plan) { plan.planApproved = true; await this.runner.runPrompt("Execute the approved plan carefully.", this.currentSession.messages, "auto-edit", { codingModel: this.codingModel, reasoningModel: this.reasoningModel, activeModel: this.activeModel }, this.contextChips); }
        break;
      }
      case "openDiff": { await this.checkpoints.openDiff(root, msg.relPath); break; }
      case "keepFile": this.checkpoints.keepFile(msg.relPath); this.broadcastState(); break;
      case "revertFile": this.checkpoints.revertFile(root, msg.relPath); this.broadcastState(); break;
      case "acceptAllEdits": this.acceptAllEdits(); break;
      case "rejectAllEdits": this.rejectAllEdits(); break;
      case "rewindToCheckpoint":
        this.checkpoints.rewindToCheckpoint(root, msg.checkpointId, msg.restoreFiles);
        this.broadcastState(); break;
      case "newSession": await this.newSession(); break;
      case "loadSession": { const s = this.sessions.getSession(msg.sessionId); if (s) { this.currentSession = s; this.activeView = "chat"; this.broadcastState(); } break; }
      case "deleteSession": await this.sessions.deleteSession(msg.sessionId); this.broadcastState(); break;
      case "forkFromMessage": { const f = await this.sessions.forkFromMessage(this.currentSession.id, msg.messageId); if (f) { this.currentSession = f; this.broadcastState(); } break; }
      case "searchMentions": this.searchMentions(msg.query); break;
      case "removeContextChip": this.contextChips = this.contextChips.filter((c) => c.id !== msg.id); this.broadcastState(); break;
      case "openInEditorTab": this.openInEditorTab(); break;
      case "openFolder": await vscode.commands.executeCommand("vscode.openFolder"); break;
      case "setActiveView": this.activeView = msg.view; this.broadcastState(); break;
      case "insertCode": {
        const ed = vscode.window.activeTextEditor;
        if (ed) await ed.edit((b) => b.insert(ed.selection.active, msg.code));
        break;
      }
      case "runSlashCommand":
        await this.runner.handleSlashCommand(msg.command, msg.args, this.currentSession.messages, this.permissionMode, { codingModel: this.codingModel, reasoningModel: this.reasoningModel, activeModel: this.activeModel }, this.contextChips);
        break;
    }
  }

  public dispose(): void { this.stopInstallWatcher(); this.runner.stop(); }
}

export type { ChatMessage };
