import { useState } from "preact/hooks";
import type { ChatMessage, ToolCallRecord } from "../types";
import { MarkdownView } from "./MarkdownView";

interface MessageTimelineProps {
  messages: ChatMessage[];
  streaming: boolean;
  onApproveTool: (callId: string, remember?: boolean) => void;
  onRejectTool: (callId: string) => void;
  onApprovePlan: (messageId: string) => void;
  onRewind: (checkpointId: string) => void;
  onInsertCode: (code: string) => void;
  onFork: (messageId: string) => void;
}

function ToolCallCard({
  call,
  onApprove,
  onReject,
}: {
  call: ToolCallRecord;
  onApprove: (callId: string, remember?: boolean) => void;
  onReject: (callId: string) => void;
}) {
  const [open, setOpen] = useState(call.state === "pending_approval");
  if (call.state === "pending_approval") {
    return (
      <div className="approval-card" data-testid={`tool-approval-${call.id}`}>
        <div className="tool-card-head">
          <strong className="mono text-xs">Approve tool: {call.name}</strong>
          <span className="muted text-xs mono">{call.filePath ?? ""}</span>
        </div>
        {call.diffSummary && <div className="muted text-xs mono">{call.diffSummary}</div>}
        <pre className="tool-args mono">{JSON.stringify(call.args, null, 2)}</pre>
        <div className="approval-actions">
          <button type="button" className="btn btn-primary btn-sm" data-testid="tool-approve-btn" onClick={() => onApprove(call.id, false)}>
            Approve
          </button>
          <button type="button" className="btn btn-ghost btn-sm" data-testid="tool-approve-session-btn" onClick={() => onApprove(call.id, true)}>
            Approve for Session
          </button>
          <button type="button" className="btn btn-ghost btn-sm" data-testid="tool-reject-btn" onClick={() => onReject(call.id)}>
            Reject
          </button>
        </div>
      </div>
    );
  }

  const dotClass = call.state === "done" ? "is-ok" : call.state === "error" || call.state === "rejected" ? "is-err" : "is-warn";
  const label = call.name === "read_file" ? "Read" : call.name;
  return (
    <div className={`tool-card tool-state-${call.state}`}>
      <button type="button" className="tool-card-toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="tool-chevron" aria-hidden="true">{open ? "▾" : "▸"}</span>
        <span className={`status-dot ${dotClass}`} />
        <span className="mono text-xs tool-name">{label}</span>
        {call.filePath && <span className="muted text-xs mono tool-path">{call.filePath}</span>}
        <span className="muted text-xs tool-status">
          {call.state}{call.durationMs !== undefined ? ` · ${call.durationMs}ms` : ""}
        </span>
      </button>
      {open && (
        <div className="tool-card-body mono text-xs">
          <pre>{call.output ?? JSON.stringify(call.args, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}

function MessageCard({ msg, p }: { msg: ChatMessage; p: MessageTimelineProps }) {
  const [copied, setCopied] = useState(false);
  const copyMsg = () => {
    void navigator.clipboard?.writeText(msg.content).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  };
  const roleLabel = msg.role === "user" ? "You" : msg.role === "system" ? "System" : msg.model ?? "SecPie Code";
  const cls = msg.role === "user" ? "msg-user" : msg.role === "system" ? "msg-system" : "msg-assistant";

  return (
    <article className={cls}>
      <div className="msg-head">
        <span className="msg-author-group">
          <strong className="text-xs msg-author">{roleLabel}</strong>
          {msg.role === "assistant" && msg.agentId && msg.agentId !== "auto" && (
            <span className="pill" data-testid="msg-agent-pill">{msg.agentId}</span>
          )}
          {msg.role === "user" && msg.redactedCount !== undefined && msg.redactedCount > 0 && (
            <span className="pill pill-warn" data-testid="msg-redacted-pill">{msg.redactedCount} redacted</span>
          )}
          {msg.role === "user" && msg.imageNames?.map((name, i) => (
            <span key={`${name}-${i}`} className="pill mono" data-testid="msg-image-pill">[img] {name}</span>
          ))}
        </span>
        <div className="msg-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={copyMsg} title="Copy message">
            {copied ? "Copied" : "Copy"}
          </button>
          {msg.checkpointId && (
            <button type="button" className="btn btn-ghost btn-sm" data-testid={`rewind-btn-${msg.checkpointId}`} onClick={() => p.onRewind(msg.checkpointId!)}>
              Rewind
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => p.onFork(msg.id)}>Fork</button>
        </div>
      </div>

      {msg.toolCalls && msg.toolCalls.length > 0 && (
        <div className="tool-list">
          {msg.toolCalls.map((call) => (
            <ToolCallCard key={call.id} call={call} onApprove={p.onApproveTool} onReject={p.onRejectTool} />
          ))}
        </div>
      )}

      {msg.content && <MarkdownView content={msg.content} onInsertCode={p.onInsertCode} />}

      {msg.isPlan && !msg.planApproved && (
        <div className="plan-cta">
          <button type="button" className="btn btn-primary btn-sm" data-testid="plan-approve-btn" onClick={() => p.onApprovePlan(msg.id)}>
            Approve &amp; Execute
          </button>
        </div>
      )}

      {msg.metrics && (
        <div className="msg-metrics mono muted text-xs">
          {msg.metrics.tokensPerSec.toFixed(1)} tok/s · TTFT {msg.metrics.ttftMs} ms · {msg.metrics.promptTokens + msg.metrics.completionTokens} tok
        </div>
      )}
    </article>
  );
}

export function MessageTimeline(p: MessageTimelineProps) {
  if (p.messages.length === 0) {
    return (
      <div className="timeline timeline-empty" data-testid="message-timeline">
        <div className="empty-card">
          <strong>SecPie Code — Local Ollama Agent</strong>
          <p className="muted text-xs">
            Ask questions, use <code>/plan</code> for read-only planning, type <code>@</code> to attach files, or run <code>/security</code> to scan offline.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="timeline" data-testid="message-timeline">
      {p.messages.map((msg) => <MessageCard key={msg.id} msg={msg} p={p} />)}
      {p.streaming && <div className="muted text-xs mono" style={{ padding: "4px 8px" }}>Generating locally...</div>}
    </div>
  );
}
