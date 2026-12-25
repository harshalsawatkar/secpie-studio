import type { ExtensionStateSnapshot } from "../types";

interface HeaderBarProps {
  activeView: ExtensionStateSnapshot["activeView"];
  ollamaRunning: boolean;
  ollamaInstalled: boolean;
  onChangeView: (view: ExtensionStateSnapshot["activeView"]) => void;
  onNewSession: () => void;
  onOpenInEditorTab: () => void;
}

export function HeaderBar(p: HeaderBarProps) {
  const dotClass = p.ollamaRunning ? "is-ok" : p.ollamaInstalled ? "is-warn" : "is-muted";
  const dotTitle = p.ollamaRunning ? "Ollama running locally" : p.ollamaInstalled ? "Ollama stopped" : "Ollama not installed";
  const tabs: { id: ExtensionStateSnapshot["activeView"]; label: string }[] = [
    { id: "chat", label: "Chat" },
    { id: "setup", label: "Setup" },
    { id: "history", label: "History" },
  ];

  return (
    <header className="ext-header" aria-label="SecPie Code Header">
      <div className="ext-header-left">
        <span className={`status-dot ${dotClass}`} title={dotTitle} aria-label={dotTitle} />
        <nav className="ext-tabs" role="tablist" aria-label="SecPie Code Views">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={p.activeView === tab.id}
              data-testid={`header-tab-${tab.id}`}
              className={`tab-btn ${p.activeView === tab.id ? "is-active" : ""}`}
              onClick={() => p.onChangeView(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </div>

      <div className="ext-header-right">
        <button
          type="button"
          className="btn btn-ghost btn-sm header-icon-btn"
          data-testid="btn-new-session"
          title="New Chat"
          aria-label="New Chat"
          onClick={p.onNewSession}
        >
          +
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm header-icon-btn"
          data-testid="btn-open-editor-tab"
          title="Open in Editor Tab"
          aria-label="Open in Editor Tab"
          onClick={p.onOpenInEditorTab}
        >
          ◫
        </button>
      </div>
    </header>
  );
}
