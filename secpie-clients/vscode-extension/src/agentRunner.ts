import * as fs from "fs";
import type { CheckpointManager } from "./checkpointManager";
import { OllamaClient, type OllamaApiMessage, type OllamaToolCall } from "./ollamaClient";
import type {
  ChatMessage,
  ChatMetrics,
  ContextChip,
  HardwareCapacity,
  PermissionMode,
  ToolCallRecord,
} from "./protocol";
import {
  AGENT_TOOL_SCHEMAS,
  canonicalJail,
  grepWorkspace,
  listWorkspaceFiles,
  loadProjectInstructions,
  readWorkspaceFile,
  runTerminalCommand,
  scanWorkspaceOffline,
  stripBidiChars,
} from "./workspaceTools";

export interface AgentRunnerCallbacks {
  getWorkspaceRoot: () => string;
  getBaseUrl: () => string;
  getNumCtx: () => number;
  getKeepAliveSwap: () => boolean;
  getCapacity: () => HardwareCapacity | null;
  getDiagnosticsText: () => string;
  isWorkspaceTrusted?: () => boolean;
  onStateChange: () => void;
  onStreamDelta: (messageId: string, delta: string, model: string) => void;
  onStreamEnd: (messageId: string, metrics?: ChatMetrics) => void;
  onNotice: (kind: "info" | "warning" | "error", text: string) => void;
  onMessagesUpdated: (messages: ChatMessage[]) => Promise<void>;
  onPermissionModeChanged: (mode: PermissionMode) => void;
  onOpenModelsView: () => void;
}

const WRITE_TOOLS = new Set(["edit_file", "create_file"]);
const CMD_TOOLS = new Set(["run_terminal_command"]);
const KNOWN_TOOLS = new Set(AGENT_TOOL_SCHEMAS.map((s) => s.function.name));

interface PendingApproval {
  resolve: (decision: "approve" | "reject") => void;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
}

function parseToolCallCandidate(raw: string): OllamaToolCall | null {
  try {
    const parsed = JSON.parse(raw) as {
      name?: unknown;
      tool?: unknown;
      arguments?: unknown;
      args?: unknown;
      parameters?: unknown;
    };
    const name = typeof parsed.name === "string" ? parsed.name : typeof parsed.tool === "string" ? parsed.tool : "";
    const rawArgs = parsed.arguments ?? parsed.args ?? parsed.parameters;
    if (KNOWN_TOOLS.has(name) && rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
      return { function: { name, arguments: rawArgs as Record<string, unknown> } };
    }
    return null;
  } catch {
    return null;
  }
}

function extractBalancedJsonObjects(text: string): string[] {
  const blocks: string[] = [];
  let depth = 0;
  let start = -1;
  let inStr = false;
  let esc = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === "{") { if (depth === 0) start = i; depth += 1; }
    else if (ch === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) { blocks.push(text.slice(start, i + 1)); start = -1; }
    }
  }
  return blocks;
}

function extractFallbackToolCalls(text: string): OllamaToolCall[] {
  const out: OllamaToolCall[] = [];
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null = fenceRe.exec(text);
  while (match !== null) {
    const parsed = parseToolCallCandidate(match[1] ?? "");
    if (parsed) out.push(parsed);
    match = fenceRe.exec(text);
  }
  if (out.length > 0) return out;
  const trimmed = text.trim();
  const direct = trimmed.startsWith("{") ? parseToolCallCandidate(trimmed) : null;
  if (direct) return [direct];
  for (const candidate of extractBalancedJsonObjects(text)) {
    const parsed = parseToolCallCandidate(candidate);
    if (parsed) out.push(parsed);
  }
  return out;
}

export class AgentRunner {
  private readonly approvals = new Map<string, PendingApproval>();
  private readonly sessionAllowed = new Set<string>();
  private abortCtrl: AbortController | null = null;
  private lastUsedModel: string | null = null;
  public streaming = false;

  constructor(
    private readonly checkpoints: CheckpointManager,
    private readonly cb: AgentRunnerCallbacks,
  ) {}

  public stop(): void {
    this.abortCtrl?.abort();
    this.abortCtrl = null;
    for (const [id, gate] of this.approvals.entries()) {
      gate.resolve("reject");
      this.approvals.delete(id);
    }
    this.streaming = false;
    this.cb.onStateChange();
  }

  public resolveApproval(callId: string, decision: "approve" | "reject", remember = false, toolName?: string): boolean {
    if (decision === "approve" && remember && toolName) {
      this.sessionAllowed.add(toolName);
    }
    const gate = this.approvals.get(callId);
    if (!gate) return false;
    this.approvals.delete(callId);
    gate.resolve(decision);
    return true;
  }

  private requiresApproval(toolName: string, mode: PermissionMode): boolean {
    if (mode === "bypass" || this.sessionAllowed.has(toolName)) return false;
    if (mode === "plan") return WRITE_TOOLS.has(toolName) || CMD_TOOLS.has(toolName);
    if (mode === "auto-edit") return CMD_TOOLS.has(toolName);
    return WRITE_TOOLS.has(toolName) || CMD_TOOLS.has(toolName);
  }

  private waitForApproval(callId: string): Promise<"approve" | "reject"> {
    return new Promise((resolve) => {
      this.approvals.set(callId, { resolve });
    });
  }

  private async selectAndSwapModel(targetModel: string): Promise<void> {
    const cap = this.cb.getCapacity();
    const shouldSwap = this.cb.getKeepAliveSwap() && (!cap || cap.usableVramGb < 14);
    if (shouldSwap && this.lastUsedModel && this.lastUsedModel !== targetModel) {
      try {
        await OllamaClient.unloadModel(this.cb.getBaseUrl(), this.lastUsedModel);
      } catch (err) {
        this.cb.onNotice("warning", `Model unload skipped: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    this.lastUsedModel = targetModel;
  }

  private buildSystemPrompt(mode: PermissionMode, chips: ContextChip[]): string {
    const root = this.cb.getWorkspaceRoot();
    const instructions = root ? loadProjectInstructions(root) : "";
    const chipBlock = chips.map((c) => `### Context: ${c.label}\n${stripBidiChars(c.value).slice(0, 4000)}`).join("\n\n");
    return [
      `You are SecPie Code, a local-only coding agent running strictly on Ollama (127.0.0.1:11434, 0 bytes egress).`,
      `Workspace root: ${root || "(none)"}. Current permission mode: ${mode}.`,
      mode === "plan"
        ? "Plan mode: do NOT modify files. Inspect the workspace with read-only tools and present a clear step-by-step plan."
        : "Use the provided tools carefully. Keep edits minimal, safe, and free of security vulnerabilities. All tool paths are relative to the workspace root (use \"\" for root, never repeat the root folder name).",
      instructions,
      chipBlock,
    ].filter(Boolean).join("\n\n");
  }

  private snapshotForTool(root: string, name: string, args: Record<string, unknown>, snapshots: Record<string, string | null>): void {
    if (!WRITE_TOOLS.has(name) || typeof args.path !== "string") return;
    const rel = args.path.replace(/\\/g, "/");
    if (rel in snapshots) return;
    try {
      const full = canonicalJail(root, rel);
      snapshots[rel] = fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
    } catch {
      snapshots[rel] = null;
    }
  }

  private async executeTool(
    root: string,
    call: OllamaToolCall,
    snapshots: Record<string, string | null>,
  ): Promise<{ output: string; diffSummary?: string; filePath?: string }> {
    const name = call.function.name;
    const args = call.function.arguments;
    if (!root) return { output: "No workspace folder is open." };
    this.snapshotForTool(root, name, args, snapshots);

    switch (name) {
      case "read_file":
        return { output: readWorkspaceFile(root, String(args.path ?? "")), filePath: String(args.path ?? "") };
      case "list_files":
        return { output: listWorkspaceFiles(root, String(args.subdir ?? "")).join("\n") || "(empty)" };
      case "grep_search":
        return { output: grepWorkspace(root, String(args.query ?? ""), String(args.subdir ?? "")).join("\n") || "(no matches)" };
      case "get_diagnostics":
        return { output: this.cb.getDiagnosticsText() || "No diagnostics." };
      case "secpie_security_scan": {
        const target = typeof args.path === "string" && args.path.trim() ? args.path.trim() : undefined;
        const hits = scanWorkspaceOffline(root, target);
        return { output: hits.length === 0 ? "0 findings." : hits.map((h) => `[${h.severity}] ${h.ruleId} ${h.filePath}:${h.line} ${h.message}`).join("\n") };
      }
      case "run_terminal_command": {
        const res = await runTerminalCommand(root, String(args.command ?? ""));
        return { output: res.output };
      }
      case "create_file": {
        const rel = String(args.path ?? "");
        const full = canonicalJail(root, rel);
        const orig = fs.existsSync(full) ? fs.readFileSync(full, "utf8") : "";
        const edit = this.checkpoints.recordProposedEdit(root, rel, orig, String(args.content ?? ""));
        return { output: `Created/updated ${edit.relPath} (+${edit.additions} -${edit.deletions}).`, diffSummary: `+${edit.additions} -${edit.deletions}`, filePath: edit.relPath };
      }
      case "edit_file": {
        const rel = String(args.path ?? "");
        const full = canonicalJail(root, rel);
        const orig = fs.readFileSync(full, "utf8");
        const target = String(args.target ?? "");
        if (!target || !orig.includes(target)) return { output: `Target snippet not found in ${rel}.` };
        const proposed = orig.replace(target, String(args.replacement ?? ""));
        const edit = this.checkpoints.recordProposedEdit(root, rel, orig, proposed);
        return { output: `Edited ${edit.relPath} (+${edit.additions} -${edit.deletions}).`, diffSummary: `+${edit.additions} -${edit.deletions}`, filePath: edit.relPath };
      }
      default:
        return { output: `Unknown tool: ${name}` };
    }
  }

  public async handleSlashCommand(
    command: string,
    args: string,
    messages: ChatMessage[],
    mode: PermissionMode,
    models: { codingModel: string; reasoningModel: string; activeModel: string },
    chips: ContextChip[],
  ): Promise<boolean> {
    const cmd = command.toLowerCase();
    if (cmd === "/plan") { this.cb.onPermissionModeChanged("plan"); if (args.trim()) await this.runPrompt(args.trim(), messages, "plan", models, chips, true); return true; }
    if (cmd === "/edit") { this.cb.onPermissionModeChanged("auto-edit"); if (args.trim()) await this.runPrompt(args.trim(), messages, "auto-edit", models, chips, false); return true; }
    if (cmd === "/ask") { this.cb.onPermissionModeChanged("ask"); if (args.trim()) await this.runPrompt(args.trim(), messages, "ask", models, chips, false); return true; }
    if (cmd === "/clear") { this.checkpoints.clearAll(); await this.cb.onMessagesUpdated([]); return true; }
    if (cmd === "/models") { this.cb.onOpenModelsView(); return true; }
    if (cmd === "/rewind") {
      const lastCp = this.checkpoints.listCheckpoints().slice(-1)[0];
      if (!lastCp) { this.cb.onNotice("info", "No checkpoints available to rewind."); return true; }
      this.checkpoints.rewindToCheckpoint(this.cb.getWorkspaceRoot(), lastCp.id, true);
      this.cb.onNotice("info", `Rewound to checkpoint: ${lastCp.label}`);
      return true;
    }
    if (cmd === "/init") {
      const root = this.cb.getWorkspaceRoot();
      if (!root) { this.cb.onNotice("warning", "Open a folder before running /init."); return true; }
      const md = `# SECPIE.md\n\n## Project Guidelines\n- Local-only Ollama inference (127.0.0.1:11434).\n- Zero external egress and strict input validation.\n- Keep files concise and free of secrets or bidi Unicode.\n`;
      const full = canonicalJail(root, "SECPIE.md");
      const orig = fs.existsSync(full) ? fs.readFileSync(full, "utf8") : "";
      this.checkpoints.recordProposedEdit(root, "SECPIE.md", orig, md);
      this.cb.onNotice("info", "Generated SECPIE.md (review in Pending Changes).");
      this.cb.onStateChange();
      return true;
    }
    if (cmd === "/compact") {
      const kept = messages.slice(-4);
      const summary: ChatMessage = {
        id: makeId("sys"), role: "system", timestamp: new Date().toISOString(),
        content: `Compacted ${Math.max(0, messages.length - kept.length)} earlier message(s) to preserve context window.`,
      };
      await this.cb.onMessagesUpdated([summary, ...kept]);
      return true;
    }
    if (cmd === "/review") {
      await this.runPrompt(args.trim() || "Review active context and recent changes for bugs and maintainability.", messages, mode, models, chips, true);
      return true;
    }
    if (cmd === "/security") {
      await this.runPrompt(args.trim() || "Run secpie_security_scan and summarize all security findings with fixes.", messages, mode, models, chips, true);
      return true;
    }
    return false;
  }

  public async runPrompt(
    prompt: string,
    messages: ChatMessage[],
    mode: PermissionMode,
    models: { codingModel: string; reasoningModel: string; activeModel: string },
    chips: ContextChip[],
    preferReasoning = false,
  ): Promise<void> {
    if (this.streaming) return;
    const chosenModel = (mode === "plan" || preferReasoning ? models.reasoningModel : models.codingModel) || models.activeModel;
    if (!chosenModel) { this.cb.onNotice("warning", "Select or install an Ollama model first."); return; }

    this.streaming = true;
    this.abortCtrl = new AbortController();
    const userMsg: ChatMessage = { id: makeId("usr"), role: "user", content: prompt, timestamp: new Date().toISOString() };
    const assistantMsg: ChatMessage = {
      id: makeId("ast"), role: "assistant", content: "", model: chosenModel,
      timestamp: new Date().toISOString(), toolCalls: [], isPlan: mode === "plan", planApproved: false,
    };
    const nextHistory = [...messages, userMsg, assistantMsg];
    await this.cb.onMessagesUpdated(nextHistory);
    this.cb.onStateChange();

    const apiMsgs: OllamaApiMessage[] = [
      { role: "system", content: this.buildSystemPrompt(mode, chips) },
      ...messages.slice(-16).filter((m) => m.role !== "system").map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: prompt },
    ];
    const tools = mode === "plan"
      ? AGENT_TOOL_SCHEMAS.filter((t) => !WRITE_TOOLS.has(t.function.name) && !CMD_TOOLS.has(t.function.name))
      : AGENT_TOOL_SCHEMAS;
    const snapshots: Record<string, string | null> = {};
    const root = this.cb.getWorkspaceRoot();
    let finalMetrics: ChatMetrics | undefined;
    try {
      await this.selectAndSwapModel(chosenModel);
      finalMetrics = await this.executeLoop(root, chosenModel, mode, apiMsgs, tools, assistantMsg, snapshots);
      if (Object.keys(snapshots).length > 0) {
        assistantMsg.checkpointId = this.checkpoints.createCheckpoint(prompt.slice(0, 48), assistantMsg.id, snapshots).id;
      }
      assistantMsg.metrics = finalMetrics;
    } catch (err) {
      if (!this.abortCtrl?.signal.aborted) {
        const msg = err instanceof Error ? err.message : String(err);
        this.cb.onNotice("error", msg);
        if (!assistantMsg.content) assistantMsg.content = `Error: ${msg}`;
      }
    } finally {
      this.streaming = false;
      this.abortCtrl = null;
      this.cb.onStreamEnd(assistantMsg.id, finalMetrics);
      await this.cb.onMessagesUpdated(nextHistory);
      this.cb.onStateChange();
    }
  }

  private async callStreamWithToolFallback(
    chosenModel: string,
    apiMsgs: OllamaApiMessage[],
    tools: typeof AGENT_TOOL_SCHEMAS,
    assistantMsg: ChatMessage,
  ) {
    const baseOpts = {
      baseUrl: this.cb.getBaseUrl(),
      model: chosenModel,
      messages: apiMsgs,
      numCtx: this.cb.getNumCtx(),
      signal: this.abortCtrl?.signal,
      onDelta: (delta: string) => { assistantMsg.content += delta; this.cb.onStreamDelta(assistantMsg.id, delta, chosenModel); },
    };
    try {
      return await OllamaClient.streamChat({
        ...baseOpts,
        tools: tools.length > 0 ? (tools as unknown as Record<string, unknown>[]) : undefined,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/does not support tools/i.test(msg)) throw err;
      this.cb.onNotice("info", `${chosenModel} does not support native tools; using JSON fallback.`);
      return OllamaClient.streamChat(baseOpts);
    }
  }

  private async executeLoop(
    root: string,
    chosenModel: string,
    mode: PermissionMode,
    apiMsgs: OllamaApiMessage[],
    tools: typeof AGENT_TOOL_SCHEMAS,
    assistantMsg: ChatMessage,
    snapshots: Record<string, string | null>,
  ): Promise<ChatMetrics | undefined> {
    let finalMetrics: ChatMetrics | undefined;
    for (let step = 0; step < 8 && !this.abortCtrl?.signal.aborted; step += 1) {
      const res = await this.callStreamWithToolFallback(chosenModel, apiMsgs, tools, assistantMsg);
      finalMetrics = res.metrics;
      const calls = res.toolCalls.length > 0 ? res.toolCalls : extractFallbackToolCalls(res.content);
      if (calls.length === 0) break;
      apiMsgs.push({ role: "assistant", content: res.content, tool_calls: calls });
      for (const call of calls) {
        const rec: ToolCallRecord = { id: makeId("tc"), name: call.function.name, args: call.function.arguments, state: "running" };
        assistantMsg.toolCalls = [...(assistantMsg.toolCalls ?? []), rec];
        const trusted = this.cb.isWorkspaceTrusted ? this.cb.isWorkspaceTrusted() : true;
        if (!trusted && (WRITE_TOOLS.has(rec.name) || CMD_TOOLS.has(rec.name))) {
          rec.state = "rejected";
          rec.output = "Blocked in Restricted Mode. Trust this workspace in VS Code to allow file edits or terminal commands.";
          this.cb.onNotice("warning", rec.output);
          apiMsgs.push({ role: "tool", content: rec.output });
          this.cb.onStateChange();
          continue;
        }
        if (this.requiresApproval(rec.name, mode)) {
          if (mode === "plan") { rec.state = "rejected"; rec.output = "Blocked in Plan mode (read-only)."; this.cb.onStateChange(); continue; }
          rec.state = "pending_approval";
          const approvalPromise = this.waitForApproval(rec.id);
          this.cb.onStateChange();
          const decision = await approvalPromise;
          if (decision === "reject") { rec.state = "rejected"; rec.approved = false; rec.output = "Rejected by user."; apiMsgs.push({ role: "tool", content: rec.output }); this.cb.onStateChange(); continue; }
          rec.approved = true; rec.state = "running";
        }
        const t0 = Date.now();
        try {
          const out = await this.executeTool(root, call, snapshots);
          rec.state = "done"; rec.output = out.output; rec.diffSummary = out.diffSummary; rec.filePath = out.filePath;
          apiMsgs.push({ role: "tool", content: out.output });
        } catch (err) {
          rec.state = "error"; rec.output = err instanceof Error ? err.message : String(err);
          apiMsgs.push({ role: "tool", content: `ERROR: ${rec.output}` });
        }
        rec.durationMs = Date.now() - t0;
        this.cb.onStateChange();
      }
    }
    return finalMetrics;
  }
}
