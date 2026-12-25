import { useState } from "preact/hooks";
import type { ChatMessage, ToolCallRecord } from "../types";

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

interface ContentPart {
  kind: "text" | "code";
  lang: string;
  body: string;
}

function splitMarkdownCode(content: string): ContentPart[] {
  const parts: ContentPart[] = [];
  const regex = /```([\w+-]*)\n([\s\S]*?)```/g;
  let last = 0;
  let match: RegExpExecArray | null = regex.exec(content);
  while (match !== null) {
    if (match.index > last) parts.push({ kind: "text", lang: "", body: content.slice(last, match.index) });
    parts.push({ kind: "code", lang: match[1] || "text", body: match[2] });
    last = match.index + match[0].length;
    match = regex.exec(content);
  }
  if (last < content.length) parts.push({ kind: "text", lang: "", body: content.slice(last) });
  return parts;
}

function CodeBlockCard({ lang, body, onInsert }: { lang: string; body: string; onInsert: (code: string) => void }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(body).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <div className="code-block">
      <div className="code-block-head">
        <span className="mono text-xs muted">{lang}</span>
        <div className="code-block-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onInsert(body)}>Insert</button>
        </div>
      </div>
      <pre className="mono">{body}</pre>
    </div>
  );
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
          <span className="muted text-xs">{call.filePath ?? ""}</span>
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
  return (
    <div className={`tool-card tool-state-${call.state}`}>
      <button type="button" className="tool-card-toggle" onClick={() => setOpen((v) => !v)}>
        <span className={`status-dot ${call.state === "done" ? "is-ok" : call.state === "error" || call.state === "rejected" ? "is-err" : "is-warn"}`} />
        <span className="mono text-xs">{call.name}</span>
        {call.filePath && <span className="muted text-xs mono">{call.filePath}</span>}
        <span className="muted text-xs" style={{ marginLeft: "auto" }}>{call.state}{call.durationMs !== undefined ? ` · ${call.durationMs}ms` : ""}</span>
      </button>
      {open && (
        <div className="tool-card-body mono text-xs">
          {call.output ? <pre>{call.output}</pre> : <pre>{JSON.stringify(call.args, null, 2)}</pre>}
        </div>
      )}
    </div>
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
      {p.messages.map((msg) => {
        const parts = splitMarkdownCode(msg.content);
        return (
          <article key={msg.id} className={msg.role === "user" ? "msg-user" : msg.role === "system" ? "msg-system" : "msg-assistant"}>
            <div className="msg-head">
              <strong className="text-xs">{msg.role === "user" ? "You" : msg.role === "system" ? "System" : msg.model ?? "SecPie Code"}</strong>
              <div className="msg-actions">
                {msg.checkpointId && (
                  <button type="button" className="btn btn-ghost btn-sm" data-testid={`rewind-btn-${msg.checkpointId}`} onClick={() => p.onRewind(msg.checkpointId!)}>
                    Rewind
                  </button>
                )}
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => p.onFork(msg.id)}>Fork</button>
              </div>
            </div>

            {parts.map((part, idx) =>
              part.kind === "code" ? (
                <CodeBlockCard key={idx} lang={part.lang} body={part.body} onInsert={p.onInsertCode} />
              ) : (
                <p key={idx} className="msg-text">{part.body}</p>
              ),
            )}

            {msg.toolCalls?.map((call) => (
              <ToolCallCard key={call.id} call={call} onApprove={p.onApproveTool} onReject={p.onRejectTool} />
            ))}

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
      })}
      {p.streaming && <div className="muted text-xs mono" style={{ padding: "4px 8px" }}>Generating locally...</div>}
    </div>
  );
}
