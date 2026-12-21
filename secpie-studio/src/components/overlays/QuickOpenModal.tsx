import { useMemo, useRef, useState } from "preact/hooks";
import type { WorkspaceTreeEntry } from "../../lib/types";
import { useModalFocusTrap } from "./useModalFocusTrap";

interface QuickOpenModalProps {
  isOpen: boolean;
  entries: WorkspaceTreeEntry[];
  onSelectFile: (relPath: string) => void;
  onClose: () => void;
}

function QuickOpenResults({
  files,
  selectedIndex,
  onPick,
}: {
  files: WorkspaceTreeEntry[];
  selectedIndex: number;
  onPick: (relPath: string) => void;
}) {
  if (files.length === 0) {
    return (
      <div className="muted text-xs" style={{ padding: "12px", textAlign: "center" }}>
        No matching files in workspace.
      </div>
    );
  }
  return (
    <div className="stack-sm" style={{ maxHeight: "340px", overflowY: "auto" }}>
      {files.map((item, idx) => (
        <button
          key={item.relPath}
          type="button"
          className={`tree-row ${idx === selectedIndex ? "is-active" : ""}`}
          data-testid={`quick-open-item-${item.relPath}`}
          onClick={() => onPick(item.relPath)}
        >
          <span className="mono">{item.relPath}</span>
          <span className="pill">{item.language}</span>
        </button>
      ))}
    </div>
  );
}

export function QuickOpenModal({
  isOpen,
  entries,
  onSelectFile,
  onClose,
}: QuickOpenModalProps) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useModalFocusTrap(isOpen, dialogRef, onClose, inputRef);

  const files = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = entries.filter((e) => !e.isDir);
    if (!q) return list.slice(0, 60);
    return list
      .filter((e) => e.relPath.toLowerCase().includes(q) || e.name.toLowerCase().includes(q))
      .slice(0, 60);
  }, [entries, query]);

  if (!isOpen) return null;

  const pickItem = (relPath: string) => {
    setQuery("");
    setSelectedIndex(0);
    onSelectFile(relPath);
    onClose();
  };

  const handleInputKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIndex((idx) => Math.min(files.length - 1, idx + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex((idx) => Math.max(0, idx - 1));
    } else if (event.key === "Enter" && files.length > 0) {
      event.preventDefault();
      const target = files[Math.max(0, Math.min(selectedIndex, files.length - 1))];
      if (target) pickItem(target.relPath);
    }
  };

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        ref={dialogRef}
        className="quick-open-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-open-title"
        data-testid="quick-open-modal"
        tabIndex={-1}
      >
        <div className="row-between">
          <strong id="quick-open-title" className="text-sm">Quick Open File</strong>
          <button className="btn btn-ghost btn-sm" type="button" onClick={onClose}>Esc</button>
        </div>
        <input
          ref={inputRef}
          className="input mono"
          type="search"
          value={query}
          data-testid="quick-open-input"
          placeholder="Type file name or path..."
          aria-label="Search workspace files"
          onInput={(e) => {
            setQuery((e.currentTarget as HTMLInputElement).value);
            setSelectedIndex(0);
          }}
          onKeyDown={handleInputKeyDown}
        />
        <QuickOpenResults files={files} selectedIndex={selectedIndex} onPick={pickItem} />
      </div>
    </div>
  );
}
