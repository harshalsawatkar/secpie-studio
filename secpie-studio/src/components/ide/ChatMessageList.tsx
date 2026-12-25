import type { OllamaChatMessage } from "../../lib/types";

interface ChatMessageListProps {
  messages: OllamaChatMessage[];
  sending: boolean;
  hasActiveTab: boolean;
  onInsertCode: (code: string) => void;
  onAnnounce: (msg: string) => void;
}

type MessageSegment =
  | { kind: "text"; text: string }
  | { kind: "code"; lang: string; code: string };

function splitCodeBlocks(content: string): MessageSegment[] {
  const segments: MessageSegment[] = [];
  const pattern = /```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = pattern.exec(content);

  while (match !== null) {
    if (match.index > lastIndex) {
      const text = content.slice(lastIndex, match.index).trim();
      if (text) {
        segments.push({ kind: "text", text });
      }
    }
    segments.push({
      kind: "code",
      lang: match[1]?.trim() || "text",
      code: match[2] ?? "",
    });
    lastIndex = match.index + match[0].length;
    match = pattern.exec(content);
  }

  const tail = content.slice(lastIndex).trim();
  if (tail) {
    segments.push({ kind: "text", text: tail });
  }
  return segments;
}

async function copyCodeBlock(code: string, onAnnounce: (msg: string) => void): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(code);
      onAnnounce("Code snippet copied to clipboard.");
      return;
    }
    onAnnounce("Clipboard API unavailable in this environment.");
  } catch (err) {
    const reason = err instanceof Error ? err.message : "clipboard error";
    onAnnounce(`Failed to copy code: ${reason}`);
  }
}

export function ChatMessageList(p: ChatMessageListProps) {
  if (p.messages.length === 0 && !p.sending) {
    return (
      <div className="callout text-xs muted" style={{ padding: "12px" }}>
        Ask about your active file, review findings, or generate code locally via Ollama.
      </div>
    );
  }

  return (
    <div className="chat-thread" role="log" aria-live="polite" data-testid="chat-message-list">
      {p.messages.map((msg) => {
        const isUser = msg.role === "user";
        const segments = isUser ? [{ kind: "text" as const, text: msg.content }] : splitCodeBlocks(msg.content);

        return (
          <article
            key={msg.id}
            className={`chat-msg ${isUser ? "chat-msg-user" : "chat-msg-assistant"}`}
            data-testid={`chat-msg-${msg.role}`}
          >
            <div className="row-between text-xs muted" style={{ marginBottom: "4px" }}>
              <strong style={{ color: "var(--text)" }}>
                {isUser ? "You" : msg.model ?? "Assistant"}
              </strong>
              <span>{msg.createdAt}</span>
            </div>

            <div className="stack-sm">
              {segments.map((seg, idx) =>
                seg.kind === "text" ? (
                  <p
                    key={`${msg.id}-t-${idx}`}
                    className="text-xs"
                    style={{ whiteSpace: "pre-wrap", lineHeight: 1.5 }}
                  >
                    {seg.text}
                  </p>
                ) : (
                  <div key={`${msg.id}-c-${idx}`} className="chat-code-block">
                    <div className="chat-code-head">
                      <span className="mono text-xs muted">{seg.lang}</span>
                      <div className="row" style={{ gap: "4px" }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: "2px 6px", fontSize: "0.7rem" }}
                          onClick={() => void copyCodeBlock(seg.code, p.onAnnounce)}
                        >
                          Copy
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: "2px 6px", fontSize: "0.7rem" }}
                          data-testid="chat-insert-code-btn"
                          disabled={!p.hasActiveTab}
                          title={p.hasActiveTab ? "Insert code into active editor" : "Open a file first"}
                          onClick={() => p.onInsertCode(seg.code)}
                        >
                          Insert into Editor
                        </button>
                      </div>
                    </div>
                    <pre className="mono text-xs" style={{ margin: 0, padding: "8px 10px", overflowX: "auto" }}>
                      <code>{seg.code}</code>
                    </pre>
                  </div>
                ),
              )}
            </div>

            {!isUser && msg.metrics && (
              <div
                className="text-xs muted mono"
                style={{ marginTop: "6px", borderTop: "1px solid var(--border)", paddingTop: "4px" }}
              >
                {msg.metrics.tokensPerSec.toFixed(1)} tok/s · {Math.round(msg.metrics.ttftMs)} ms TTFT
              </div>
            )}
          </article>
        );
      })}

      {p.sending && (
        <div className="chat-msg chat-msg-assistant text-xs muted" role="status">
          Thinking locally via Ollama...
        </div>
      )}
    </div>
  );
}
