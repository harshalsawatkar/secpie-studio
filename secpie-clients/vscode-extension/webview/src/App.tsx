import { useEffect, useState } from "preact/hooks";
import { isBrowserPreview, postToHost, setPreviewScenario, subscribeHostMessages } from "./bridge";
import { DiffPreviewModal } from "./components/DiffPreviewModal";
import { HeaderBar } from "./components/HeaderBar";
import { MessageTimeline } from "./components/MessageTimeline";
import { PendingChangesBar } from "./components/PendingChangesBar";
import { PreviewToolbar } from "./components/PreviewToolbar";
import { PromptComposer } from "./components/PromptComposer";
import { SetupModelsView } from "./components/SetupModelsView";
import type { ContextChip, ExtensionStateSnapshot, HostToWebviewMessage, PendingFileEdit, PreviewScenario } from "./types";

const INITIAL_STATE: ExtensionStateSnapshot = {
  hardware: null, capacity: null, models: [], checklist: [], ollamaStatus: null, ollamaProbe: null,
  watchingOllama: false, workspaceName: "workspace", workspaceRoot: "", permissionMode: "ask",
  codingModel: "", reasoningModel: "", activeModel: "", messages: [], streaming: false,
  pendingEdits: [], checkpoints: [], sessions: [], activeSessionId: "default",
  contextTokensUsed: 0, contextTokensMax: 8192, contextChips: [], pullProgress: null,
  busyModelTag: null, activeView: "chat", workspaceTrusted: true,
  activeAgentId: "auto", agents: [],
  contextReview: { items: [], totalTokensEst: 0, totalRedactions: 0, activeAgentId: "auto" },
  provenance: { totalEntries: 0, totalRedactions: 0, totalFindingsCaught: 0, recentEntries: [] },
  modelProfile: "efficiency", approverModel: "", visionModel: "", embeddingModel: "",
  contextIndex: { indexedFiles: 0, totalChunks: 0, adrCount: 0, semanticEnabled: false, embeddingModel: null, updatedAt: null },
};

function HistoryView({ state, onLoad, onDelete, onRewind }: {
  state: ExtensionStateSnapshot; onLoad: (id: string) => void; onDelete: (id: string) => void; onRewind: (id: string) => void;
}) {
  return (
    <div className="setup-panel" data-testid="history-view">
      <section className="card">
        <strong className="text-xs">Sessions ({state.sessions.length})</strong>
        {state.sessions.length === 0 ? <p className="muted text-xs">No saved sessions yet.</p> : state.sessions.map((s) => (
          <div key={s.id} className="checklist-row">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onLoad(s.id)}>
              <span><strong>{s.title}</strong></span>
              <span className="muted text-xs">{s.messageCount} msgs · {s.model || "local"}</span>
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onDelete(s.id)}>Delete</button>
          </div>
        ))}
      </section>
      <section className="card" data-testid="provenance-card">
        <div className="row-between">
          <strong className="text-xs">AI Provenance &amp; Audit</strong>
          <button type="button" className="btn btn-ghost btn-sm" data-testid="btn-export-audit" onClick={() => postToHost({ type: "exportAudit" })}>
            Export Audit
          </button>
        </div>
        <div className="provenance-stats">
          <span className="pill">{state.provenance.totalEntries} turns</span>
          <span className={`pill ${state.provenance.totalRedactions > 0 ? "pill-warn" : ""}`}>{state.provenance.totalRedactions} redacted</span>
          <span className="pill">{state.provenance.totalFindingsCaught} findings caught</span>
        </div>
        {state.provenance.recentEntries.length === 0 ? (
          <p className="muted text-xs">Local SHA-256 provenance entries appear after each turn.</p>
        ) : state.provenance.recentEntries.slice(0, 6).map((entry, idx) => (
          <div key={`${entry.promptSha256}-${idx}`} className="provenance-row mono text-xs">
            <span>{entry.agentId} · {entry.promptSha256.slice(0, 8)}</span>
            <span className="muted">{entry.redactedCount} redacted</span>
          </div>
        ))}
      </section>
      <section className="card">
        <strong className="text-xs">Checkpoints ({state.checkpoints.length})</strong>
        {state.checkpoints.length === 0 ? <p className="muted text-xs">Checkpoints appear automatically before file edits.</p> : state.checkpoints.map((cp) => (
          <div key={cp.id} className="checklist-row">
            <div className="checklist-copy">
              <div className="text-xs"><strong>{cp.label}</strong></div>
              <div className="muted text-xs mono">{cp.filesChanged.join(", ") || "No files"}</div>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onRewind(cp.id)}>Rewind</button>
          </div>
        ))}
      </section>
    </div>
  );
}

function handleHostMessage(
  msg: HostToWebviewMessage,
  setState: (fn: (prev: ExtensionStateSnapshot) => ExtensionStateSnapshot) => void,
  setMentions: (items: ContextChip[]) => void,
  setDiffEdit: (edit: PendingFileEdit | null) => void,
  setNotice: (n: { kind: "info" | "warning" | "error"; text: string } | null) => void,
) {
  switch (msg.type) {
    case "stateSnapshot": setState(() => msg.state); break;
    case "streamDelta":
      setState((prev) => ({
        ...prev, streaming: true,
        messages: prev.messages.some((m) => m.id === msg.messageId)
          ? prev.messages.map((m) => (m.id === msg.messageId ? { ...m, content: m.content + msg.delta } : m))
          : [...prev.messages, { id: msg.messageId, role: "assistant", content: msg.delta, model: msg.model, timestamp: new Date().toISOString() }],
      }));
      break;
    case "streamEnd":
      setState((prev) => ({
        ...prev, streaming: false,
        messages: prev.messages.map((m) => (m.id === msg.messageId && msg.metrics ? { ...m, metrics: msg.metrics } : m)),
      }));
      break;
    case "pullProgress": setState((prev) => ({ ...prev, pullProgress: msg.progress })); break;
    case "mentionResults": setMentions(msg.items); break;
    case "diffPreview": setDiffEdit(msg.edit); break;
    case "notice": setNotice({ kind: msg.kind, text: msg.text }); break;
  }
}

function ChatPane({ state, mentions }: { state: ExtensionStateSnapshot; mentions: ContextChip[] }) {
  return (
    <>
      <MessageTimeline
        messages={state.messages} streaming={state.streaming}
        onApproveTool={(callId, remember) => postToHost({ type: "approveToolCall", callId, remember })}
        onRejectTool={(callId) => postToHost({ type: "rejectToolCall", callId })}
        onApprovePlan={(messageId) => postToHost({ type: "approvePlan", messageId })}
        onRewind={(checkpointId) => postToHost({ type: "rewindToCheckpoint", checkpointId, restoreFiles: true })}
        onInsertCode={(code) => postToHost({ type: "insertCode", code })}
        onFork={(messageId) => postToHost({ type: "forkFromMessage", messageId })}
      />
      <PendingChangesBar
        edits={state.pendingEdits}
        onOpenDiff={(relPath) => postToHost({ type: "openDiff", relPath })}
        onKeepFile={(relPath) => postToHost({ type: "keepFile", relPath })}
        onRevertFile={(relPath) => postToHost({ type: "revertFile", relPath })}
        onAcceptAll={() => postToHost({ type: "acceptAllEdits" })}
        onRejectAll={() => postToHost({ type: "rejectAllEdits" })}
      />
      <PromptComposer
        permissionMode={state.permissionMode}
        activeAgentId={state.activeAgentId}
        contextReview={state.contextReview}
        installedModels={state.ollamaStatus?.installedModels ?? []}
        activeModel={state.activeModel} streaming={state.streaming}
        contextChips={state.contextChips} mentionResults={mentions}
        contextTokensUsed={state.contextTokensUsed} contextTokensMax={state.contextTokensMax}
        onChangeMode={(mode) => postToHost({ type: "setPermissionMode", mode })}
        onChangeAgent={(agentId) => postToHost({ type: "selectAgent", agentId })}
        onToggleContextItem={(itemId, included) => postToHost({ type: "toggleContextItem", itemId, included })}
        onImportRules={() => postToHost({ type: "importRules" })}
        onChangeModel={(tag) => postToHost({ type: "selectModels", codingModel: tag, reasoningModel: state.reasoningModel || tag, activeModel: tag })}
        onSend={(text, chips, images) => postToHost({ type: "sendMessage", text, chips, images })}
        onStop={() => postToHost({ type: "stopGeneration" })}
        onRunSlash={(command, args) => postToHost({ type: "runSlashCommand", command, args })}
        onSearchMentions={(query) => postToHost({ type: "searchMentions", query })}
        onRemoveChip={(id) => postToHost({ type: "removeContextChip", id })}
      />
    </>
  );
}

function SetupPane({ state }: { state: ExtensionStateSnapshot }) {
  return (
    <SetupModelsView
      state={state}
      onRefreshHardware={() => postToHost({ type: "refreshHardware" })}
      onRefreshOllama={() => postToHost({ type: "refreshOllama" })}
      onDownloadOllama={() => postToHost({ type: "downloadOllama" })}
      onCheckOllamaInstall={() => postToHost({ type: "checkOllamaInstall" })}
      onRunOllamaInstaller={() => postToHost({ type: "runOllamaInstaller" })}
      onStartOllama={() => postToHost({ type: "startOllama" })}
      onPullModel={(tag) => postToHost({ type: "pullModel", tag })}
      onSelectModels={(codingModel, reasoningModel, activeModel, approverModel, visionModel, embeddingModel) =>
        postToHost({ type: "selectModels", codingModel, reasoningModel, activeModel, approverModel, visionModel, embeddingModel })
      }
      onSetModelProfile={(profile) => postToHost({ type: "setModelProfile", profile })}
      onRebuildContextIndex={() => postToHost({ type: "rebuildContextIndex" })}
      onOpenFolder={() => postToHost({ type: "openFolder" })}
    />
  );
}

export function App() {
  const [state, setState] = useState<ExtensionStateSnapshot>(INITIAL_STATE);
  const [mentions, setMentions] = useState<ContextChip[]>([]);
  const [diffEdit, setDiffEdit] = useState<PendingFileEdit | null>(null);
  const [notice, setNotice] = useState<{ kind: "info" | "warning" | "error"; text: string } | null>(null);
  const [scenario, setScenario] = useState<PreviewScenario>({ hardware: "rtx3080", ollama: "ready" });
  const preview = isBrowserPreview();

  useEffect(() => {
    const unsub = subscribeHostMessages((msg) => handleHostMessage(msg, setState, setMentions, setDiffEdit, setNotice));
    postToHost({ type: "ready" });
    return unsub;
  }, []);

  const changeScenario = (next: PreviewScenario) => { setScenario(next); setPreviewScenario(next); };
  const shell = (
    <div className="ext-shell" data-testid="secpie-ext-shell">
      <HeaderBar
        activeView={state.activeView} ollamaRunning={Boolean(state.ollamaStatus?.running)}
        ollamaInstalled={Boolean(state.ollamaStatus?.installed)}
        onChangeView={(view) => postToHost({ type: "setActiveView", view })}
        onNewSession={() => postToHost({ type: "newSession" })}
        onOpenInEditorTab={() => postToHost({ type: "openInEditorTab" })}
      />
      {notice && (
        <div className={`ext-notice notice-${notice.kind}`} role="status" data-testid="ext-notice">
          <span className="notice-text">{notice.text}</span>
          <div className="notice-actions">
            {!state.workspaceTrusted && (notice.kind === "warning" || /restricted\s*mode/i.test(notice.text)) && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                data-testid="btn-trust-workspace"
                onClick={() => postToHost({ type: "trustWorkspace" })}
              >
                Trust Workspace
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNotice(null)}>Dismiss</button>
          </div>
        </div>
      )}
      {state.activeView === "chat" && <ChatPane state={state} mentions={mentions} />}
      {state.activeView === "setup" && <SetupPane state={state} />}
      {state.activeView === "history" && (
        <HistoryView
          state={state}
          onLoad={(sessionId) => postToHost({ type: "loadSession", sessionId })}
          onDelete={(sessionId) => postToHost({ type: "deleteSession", sessionId })}
          onRewind={(checkpointId) => postToHost({ type: "rewindToCheckpoint", checkpointId, restoreFiles: true })}
        />
      )}
      <DiffPreviewModal edit={diffEdit} onKeep={(relPath) => postToHost({ type: "keepFile", relPath })} onRevert={(relPath) => postToHost({ type: "revertFile", relPath })} onClose={() => setDiffEdit(null)} />
    </div>
  );

  if (!preview) return shell;
  return (
    <div className="preview-frame">
      <PreviewToolbar scenario={scenario} onChangeScenario={changeScenario} />
      <div className="preview-body">{shell}</div>
    </div>
  );
}
