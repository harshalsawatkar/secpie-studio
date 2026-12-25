import { useState } from "preact/hooks";
import { computeHardwareCapacity } from "../../lib/modelCapacity";
import type { ToolInstallProbe } from "../../lib/toolsCatalog";
import type {
  AgentDescriptor,
  AuditAndProvenance,
  EvalScorecardResult,
  Finding,
  FixAttempt,
  HardwareReport,
  InspectorTabId,
  MemoryEntry,
  OllamaChatMessage,
  OllamaPullProgressEvent,
  OllamaStatus,
  RightSidebarTabId,
} from "../../lib/types";
import { AgentsTab } from "../tabs/AgentsTab";
import { AuditTab } from "../tabs/AuditTab";
import { EvalsTab } from "../tabs/EvalsTab";
import { FindingsTab } from "../tabs/FindingsTab";
import { MemoryLoopTab } from "../tabs/MemoryLoopTab";
import { ChatMessageList } from "./ChatMessageList";
import { ChecklistModelsPanel } from "./ChecklistModelsPanel";

export interface SecPieSidebarProps {
  isOpen: boolean;
  activeTab: RightSidebarTabId;
  inspectorTab: InspectorTabId;
  hardware: HardwareReport | null;
  ollamaStatus: OllamaStatus | null;
  workspaceRoot: string;
  activeFilePath: string | null;
  findings: Finding[];
  agents: AgentDescriptor[];
  memories: MemoryEntry[];
  attempts: FixAttempt[];
  auditData: AuditAndProvenance | null;
  evalResult: EvalScorecardResult | null;
  messages: OllamaChatMessage[];
  sending: boolean;
  selectedModel: string;
  pullProgress: OllamaPullProgressEvent | null;
  busyModelTag: string | null;
  ollamaProbe?: ToolInstallProbe;
  watchingOllama?: boolean;
  onChangeTab: (t: RightSidebarTabId) => void;
  onChangeInspectorTab: (t: InspectorTabId) => void;
  onSelectFinding: (f: Finding) => void;
  onSelectModel: (tag: string) => void;
  onStartOllama: () => void;
  onDownloadOllama?: () => void;
  onCheckOllamaInstall?: () => void;
  onRunOllamaInstaller?: () => void;
  onRefreshOllama: () => void;
  onPullModel: (tag: string) => void;
  onSendMessage: (prompt: string) => void;
  onClearChat: () => void;
  onInsertCode: (code: string) => void;
  onOpenFolder: () => void;
  onAnnounce: (msg: string) => void;
}

const INSPECTOR_TABS: { id: InspectorTabId; label: string }[] = [
  { id: "findings", label: "Findings" },
  { id: "agents", label: "Agents" },
  { id: "memory", label: "Memory" },
  { id: "audit", label: "Audit" },
  { id: "evals", label: "Evals" },
];

async function copyWingetCmd(onAnnounce: (msg: string) => void): Promise<void> {
  const cmd = "winget install Ollama.Ollama";
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(cmd);
      onAnnounce(`Copied: ${cmd}`);
      return;
    }
    onAnnounce(`Run in terminal: ${cmd}`);
  } catch (err) {
    onAnnounce(`Run in terminal: ${cmd} (${err instanceof Error ? err.message : "clipboard unavailable"})`);
  }
}

function EvalsInspectorView({ evalResult }: { evalResult: EvalScorecardResult | null }) {
  if (evalResult?.kind === "ready") return <EvalsTab evals={evalResult.scorecard} />;
  return (
    <div className="callout stack-sm" role="status" data-testid="evals-missing-info-card">
      <strong className="text-sm">Developer Evals Suite (Source Repository Only)</strong>
      <p className="muted text-xs">
        Your bundled offline scanner is active.{" "}
        {evalResult?.message ?? "Golden eval fixtures (evals/golden) are included in the source repository."}
      </p>
    </div>
  );
}

function PullProgressBar({ pullProgress, busyModelTag }: { pullProgress: OllamaPullProgressEvent | null; busyModelTag: string | null }) {
  if ((!pullProgress || pullProgress.done) && !busyModelTag) return null;
  const pct = Math.max(0, Math.min(100, Math.round(pullProgress?.percent ?? 0)));
  return (
    <div className="callout stack-sm" data-testid="ollama-pull-progress" role="status">
      <div className="row-between text-xs">
        <strong className="mono">{pullProgress?.modelTag ?? busyModelTag}</strong>
        <span className="muted">{pullProgress?.status ?? "Downloading..."} ({pct}%)</span>
      </div>
      <div className="bar-track">
        <div className="bar-fill bar-emerald" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function OllamaSetupCard(p: SecPieSidebarProps) {
  const installed = Boolean(p.ollamaStatus?.installed);
  const installerReady = !installed && Boolean(p.ollamaProbe?.installerDownloaded);
  return (
    <div className="callout stack-sm" data-testid="sidebar-ollama-setup-card" style={{ padding: "12px", background: "var(--surface)" }}>
      <strong className="text-sm">{installed ? "Ollama is stopped" : installerReady ? "Installer found in Downloads" : "Ollama is not installed"}</strong>
      <p className="text-xs muted">
        {installed
          ? "Start the local Ollama daemon on 127.0.0.1:11434 to run private code chat."
          : installerReady
            ? "Run OllamaSetup.exe to complete local installation."
            : "Download Ollama directly to enable zero-egress local coding chat."}
      </p>
      {!installed && p.watchingOllama && !installerReady && (
        <div className="row-between text-xs muted" data-testid="ollama-download-watcher" role="status">
          <span>Waiting for OllamaSetup.exe — checking your system automatically...</span>
          {p.onCheckOllamaInstall && (
            <button type="button" className="btn btn-ghost btn-sm" data-testid="btn-check-ollama-install" onClick={p.onCheckOllamaInstall}>
              Check Now
            </button>
          )}
        </div>
      )}
      <div className="row" style={{ gap: "6px", flexWrap: "wrap" }}>
        {installed ? (
          <button type="button" className="btn btn-primary btn-sm" data-testid="btn-start-ollama" onClick={p.onStartOllama}>
            Start Ollama
          </button>
        ) : installerReady ? (
          <button type="button" className="btn btn-primary btn-sm" data-testid="btn-run-ollama-installer" onClick={() => p.onRunOllamaInstaller?.()}>
            Run Installer
          </button>
        ) : (
          <button type="button" className="btn btn-primary btn-sm" data-testid="btn-download-ollama" onClick={() => p.onDownloadOllama?.()}>
            Download Ollama
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={installed ? p.onRefreshOllama : () => (p.onCheckOllamaInstall ? p.onCheckOllamaInstall() : p.onRefreshOllama())}>
          Re-check
        </button>
        {!installed && (
          <button type="button" className="btn btn-ghost btn-sm" data-testid="btn-copy-ollama-cmd" onClick={() => void copyWingetCmd(p.onAnnounce)} title="Copy winget install Ollama.Ollama">
            CLI
          </button>
        )}
      </div>
    </div>
  );
}

function InstallModelsCard(p: SecPieSidebarProps) {
  const cap = computeHardwareCapacity(p.hardware);
  const recommended = [cap.recommendedCodingTag, cap.recommendedReasoningTag];
  return (
    <div className="callout stack-sm" data-testid="sidebar-install-models-card" style={{ padding: "12px", background: "var(--surface)" }}>
      <strong className="text-sm">Install your recommended local models</strong>
      <p className="text-xs muted">Detected {cap.tierLabel} ({cap.maxModelLabel}). Install with one click:</p>
      {recommended.map((tag, idx) => (
        <div key={`${tag}-${idx}`} className="row-between">
          <span className="mono text-xs">{tag}</span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            data-testid={`sidebar-pull-model-${idx}`}
            disabled={Boolean(p.busyModelTag)}
            onClick={() => p.onPullModel(tag)}
          >
            {p.busyModelTag === tag ? "Installing..." : "Install & Run"}
          </button>
        </div>
      ))}
      <PullProgressBar pullProgress={p.pullProgress} busyModelTag={p.busyModelTag} />
    </div>
  );
}

function ChatModelSelectRow(p: {
  installed: { name: string }[];
  ollamaReady: boolean;
  selectedModel: string;
  onSelectModel: (tag: string) => void;
  onRefreshOllama: () => void;
}) {
  return (
    <div className="row" style={{ gap: "6px" }}>
      <select
        className="select"
        style={{ flex: 1, padding: "5px 8px", fontSize: "0.75rem" }}
        data-testid="sidebar-model-select"
        aria-label="Select local Ollama model"
        value={p.selectedModel}
        disabled={!p.ollamaReady || p.installed.length === 0}
        onChange={(e) => p.onSelectModel((e.currentTarget as HTMLSelectElement).value)}
      >
        {p.installed.length === 0
          ? <option value="">No local models installed</option>
          : p.installed.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
      </select>
      <button type="button" className="btn btn-ghost btn-sm" style={{ padding: "4px 8px", fontSize: "0.72rem" }} onClick={p.onRefreshOllama}>
        Refresh
      </button>
    </div>
  );
}

function ChatTabView(p: SecPieSidebarProps) {
  const [draft, setDraft] = useState("");
  const installed = p.ollamaStatus?.installedModels ?? [];
  const ollamaReady = Boolean(p.ollamaStatus?.installed) && Boolean(p.ollamaStatus?.running);
  const fileLabel = p.activeFilePath ? p.activeFilePath.split(/[\\/]/).pop() ?? p.activeFilePath : null;
  const submit = () => {
    const trimmed = draft.trim();
    if (!trimmed || p.sending || !ollamaReady || installed.length === 0) return;
    p.onSendMessage(trimmed);
    setDraft("");
  };

  return (
    <div className="stack-sm" style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <ChatModelSelectRow installed={installed} ollamaReady={ollamaReady} selectedModel={p.selectedModel} onSelectModel={p.onSelectModel} onRefreshOllama={p.onRefreshOllama} />
      {!ollamaReady ? <OllamaSetupCard {...p} /> : installed.length === 0 ? <InstallModelsCard {...p} /> : (
        <>
          <div className="chat-context-row">
            {fileLabel && <span className="chat-chip">Active file: {fileLabel}</span>}
            <span className="chat-chip">Findings: {p.findings.length}</span>
          </div>
          <div className="row" style={{ gap: "4px", flexWrap: "wrap" }}>
            <button type="button" className="chat-chip" disabled={p.sending} onClick={() => p.onSendMessage("Review the active file for bugs and security risks.")}>Review Active File</button>
            <button type="button" className="chat-chip" disabled={p.sending || p.findings.length === 0} onClick={() => p.onSendMessage("Propose concrete fixes for the current SecPie findings.")}>Fix Findings</button>
            <button type="button" className="chat-chip" disabled={p.sending} onClick={() => p.onSendMessage("Explain what the active file does concisely.")}>Explain File</button>
          </div>
          <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
            <ChatMessageList messages={p.messages} sending={p.sending} hasActiveTab={Boolean(p.activeFilePath)} onInsertCode={p.onInsertCode} onAnnounce={p.onAnnounce} />
          </div>
          <PullProgressBar pullProgress={p.pullProgress} busyModelTag={p.busyModelTag} />
          <div className="chat-composer">
            <textarea
              className="chat-textarea"
              rows={2}
              placeholder="Ask Ollama about this workspace... (Enter to send)"
              data-testid="secpie-chat-input"
              value={draft}
              onInput={(e) => setDraft((e.currentTarget as HTMLTextAreaElement).value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <div className="row-between" style={{ marginTop: "6px" }}>
              <span className="text-xs muted mono">127.0.0.1:11434</span>
              <button type="button" className="btn btn-primary btn-sm" data-testid="secpie-chat-send" disabled={p.sending || !draft.trim()} onClick={submit}>
                {p.sending ? "Sending..." : "Send"}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function SecPieSidebar(p: SecPieSidebarProps) {
  if (!p.isOpen) return null;
  const tabs: { id: RightSidebarTabId; label: string }[] = [
    { id: "chat", label: "Chat" },
    { id: "checklist", label: "Checklist" },
    { id: "security", label: "Security" },
  ];

  return (
    <aside className="secpie-sidebar" aria-label="SecPie AI Sidebar" data-testid="secpie-ai-sidebar">
      <div className="secpie-sidebar-head">
        <strong className="text-xs" style={{ letterSpacing: "0.02em", textTransform: "uppercase" }}>SecPie AI</strong>
        {p.activeTab === "chat" && p.messages.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" style={{ padding: "2px 8px", fontSize: "0.7rem" }} onClick={p.onClearChat}>Clear</button>
        )}
      </div>

      <div className="secpie-sidebar-tabs" role="tablist" aria-label="SecPie Sidebar Tabs">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={p.activeTab === tab.id}
            data-testid={`right-tab-${tab.id}`}
            className={`tab-pill ${p.activeTab === tab.id ? "active" : ""}`}
            style={{ padding: "4px 10px", fontSize: "0.75rem" }}
            onClick={() => p.onChangeTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="secpie-sidebar-body">
        {p.activeTab === "chat" && <ChatTabView {...p} />}
        {p.activeTab === "checklist" && (
          <ChecklistModelsPanel
            hardware={p.hardware}
            ollamaStatus={p.ollamaStatus}
            workspaceRoot={p.workspaceRoot}
            selectedModel={p.selectedModel}
            pullProgress={p.pullProgress}
            busyModelTag={p.busyModelTag}
            ollamaProbe={p.ollamaProbe}
            watchingOllama={p.watchingOllama}
            onStartOllama={p.onStartOllama}
            onDownloadOllama={p.onDownloadOllama}
            onCheckOllamaInstall={p.onCheckOllamaInstall}
            onRunOllamaInstaller={p.onRunOllamaInstaller}
            onRefreshOllama={p.onRefreshOllama}
            onPullModel={p.onPullModel}
            onSelectModel={p.onSelectModel}
            onOpenFolder={p.onOpenFolder}
            onAnnounce={p.onAnnounce}
          />
        )}
        {p.activeTab === "security" && (
          <div className="stack-sm">
            <div className="row" style={{ gap: "4px", flexWrap: "wrap" }} role="tablist" aria-label="Inspector Tabs">
              {INSPECTOR_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={p.inspectorTab === tab.id}
                  data-testid={`inspector-tab-${tab.id}`}
                  className={`tab-pill ${p.inspectorTab === tab.id ? "active" : ""}`}
                  style={{ padding: "4px 8px", fontSize: "0.72rem" }}
                  onClick={() => p.onChangeInspectorTab(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {p.inspectorTab === "findings" && <FindingsTab findings={p.findings} onSelectFinding={p.onSelectFinding} />}
            {p.inspectorTab === "agents" && <AgentsTab agents={p.agents} />}
            {p.inspectorTab === "memory" && <MemoryLoopTab memories={p.memories} attempts={p.attempts} />}
            {p.inspectorTab === "audit" && p.auditData && <AuditTab data={p.auditData} />}
            {p.inspectorTab === "evals" && <EvalsInspectorView evalResult={p.evalResult} />}
          </div>
        )}
      </div>
    </aside>
  );
}
