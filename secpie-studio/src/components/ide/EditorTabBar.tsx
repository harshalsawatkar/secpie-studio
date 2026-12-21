import type { OpenEditorTab } from "../../lib/types";

interface EditorTabBarProps {
  tabs: OpenEditorTab[];
  activeRelPath: string | null;
  onSelectTab: (relPath: string) => void;
  onCloseTab: (relPath: string) => void;
}

export function EditorTabBar({
  tabs,
  activeRelPath,
  onSelectTab,
  onCloseTab,
}: EditorTabBarProps) {
  return (
    <div
      className="ide-tabbar"
      role="tablist"
      aria-label="Open Editor Tabs"
      data-testid="editor-tab-bar"
    >
      {tabs.length === 0 ? (
        <span className="muted text-xs mono" style={{ padding: "0 8px" }}>
          Welcome · Ready for offline editing &amp; scanning
        </span>
      ) : (
        tabs.map((tab) => {
          const isActive = tab.relPath === activeRelPath;
          const fileName = tab.relPath.split("/").pop() || tab.relPath;
          return (
            <div
              key={tab.relPath}
              role="tab"
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              data-testid={`editor-tab-${tab.relPath}`}
              className={`editor-tab ${isActive ? "is-active" : ""}`}
              onClick={() => onSelectTab(tab.relPath)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectTab(tab.relPath);
                }
              }}
              title={tab.relPath}
            >
              <span>{fileName}</span>
              {tab.dirty && (
                <span
                  className="dirty-dot"
                  data-testid="editor-tab-dirty"
                  title="Unsaved changes"
                  aria-label="Unsaved changes"
                />
              )}
              <button
                type="button"
                className="editor-tab-close"
                data-testid={`editor-tab-close-${tab.relPath}`}
                aria-label={`Close ${fileName}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.relPath);
                }}
              >
                ×
              </button>
            </div>
          );
        })
      )}
    </div>
  );
}
