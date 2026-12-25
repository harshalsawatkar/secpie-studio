import type { PendingFileEdit } from "../types";

interface PendingChangesBarProps {
  edits: PendingFileEdit[];
  onOpenDiff: (relPath: string) => void;
  onKeepFile: (relPath: string) => void;
  onRevertFile: (relPath: string) => void;
  onAcceptAll: () => void;
  onRejectAll: () => void;
}

export function PendingChangesBar(p: PendingChangesBarProps) {
  const pending = p.edits.filter((e) => e.status === "pending");
  if (pending.length === 0) return null;
  const totalAdd = pending.reduce((sum, e) => sum + e.additions, 0);
  const totalDel = pending.reduce((sum, e) => sum + e.deletions, 0);

  return (
    <section className="pending-bar" aria-label="Pending File Changes" data-testid="pending-changes-bar">
      <div className="row-between">
        <span className="row">
          <strong>{pending.length} file{pending.length === 1 ? "" : "s"} changed</strong>
          <span className="diff-add">+{totalAdd}</span>
          <span className="diff-del">-{totalDel}</span>
        </span>
        <div className="row">
          <button type="button" className="btn btn-primary btn-sm" data-testid="btn-accept-all" onClick={p.onAcceptAll}>
            Accept All
          </button>
          <button type="button" className="btn btn-ghost btn-sm" data-testid="btn-reject-all" onClick={p.onRejectAll}>
            Reject All
          </button>
        </div>
      </div>

      <div className="stack">
        {pending.map((edit, idx) => (
          <div key={edit.relPath} className="pending-file-row">
            <button
              type="button"
              className="btn btn-ghost btn-sm mono"
              data-testid={`pending-diff-btn-${idx}`}
              onClick={() => p.onOpenDiff(edit.relPath)}
            >
              <span>{edit.relPath}</span>
              <span className="diff-add">+{edit.additions}</span>
              <span className="diff-del">-{edit.deletions}</span>
            </button>
            <div className="row">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => p.onKeepFile(edit.relPath)}>Keep</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => p.onRevertFile(edit.relPath)}>Revert</button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
