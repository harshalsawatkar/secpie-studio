import type { WorkspaceTreeEntry } from "../../lib/types";

interface FileExplorerProps {
  collapsed: boolean;
  workspaceRoot: string;
  entries: WorkspaceTreeEntry[];
  activeRelPath: string | null;
  onOpenFolder: () => void;
  onOpenDemoSample: () => void;
  onSelectFile: (relPath: string) => void;
}

function FileTreeRow({
  entry,
  isActive,
  onSelectFile,
}: {
  entry: WorkspaceTreeEntry;
  isActive: boolean;
  onSelectFile: (relPath: string) => void;
}) {
  const depth = entry.relPath.split("/").length - 1;
  const indent = `${8 + depth * 12}px`;
  if (entry.isDir) {
    return (
      <div
        role="treeitem"
        aria-expanded="true"
        className="muted text-xs mono"
        style={{ padding: `4px 8px 4px ${indent}` }}
        data-testid={`file-tree-item-${entry.relPath}`}
      >
        {entry.name}/
      </div>
    );
  }
  return (
    <button
      type="button"
      role="treeitem"
      aria-selected={isActive}
      className={`tree-row mono ${isActive ? "is-active" : ""}`}
      style={{ paddingLeft: indent }}
      data-testid={`file-tree-item-${entry.relPath}`}
      onClick={() => onSelectFile(entry.relPath)}
    >
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {entry.name}
      </span>
      <span className="muted text-xs">{entry.language}</span>
    </button>
  );
}

export function FileExplorer({
  collapsed,
  workspaceRoot,
  entries,
  activeRelPath,
  onOpenFolder,
  onOpenDemoSample,
  onSelectFile,
}: FileExplorerProps) {
  return (
    <aside
      className={`ide-sidebar ${collapsed ? "is-collapsed" : ""}`}
      data-testid="sidebar-explorer"
      aria-label="Workspace File Explorer"
    >
      <div className="ide-sidebar-head">
        <span className="text-xs mono muted">EXPLORER</span>
        <div className="row" style={{ gap: "4px" }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            data-testid="btn-open-folder"
            onClick={onOpenFolder}
            title="Open Folder (Ctrl+O)"
          >
            Open
          </button>
          <button
            type="button"
            className="btn btn-cyan btn-sm"
            data-testid="btn-open-demo-sample"
            onClick={onOpenDemoSample}
          >
            Demo
          </button>
        </div>
      </div>

      <div className="ide-tree" role="tree" aria-label="Workspace Files">
        {entries.length === 0 ? (
          <div className="muted text-xs" style={{ padding: "12px" }}>
            {workspaceRoot
              ? "No files listed in this folder yet."
              : "Open a project folder or load the offline demo security sample."}
          </div>
        ) : (
          entries.map((entry) => (
            <FileTreeRow
              key={entry.relPath}
              entry={entry}
              isActive={entry.relPath === activeRelPath}
              onSelectFile={onSelectFile}
            />
          ))
        )}
      </div>
    </aside>
  );
}
